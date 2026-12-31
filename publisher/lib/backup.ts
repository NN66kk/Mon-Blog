import { exportMarkdown } from './editor-content';
import {
  portableImages,
  privateImages,
  rewritePrivateImages,
  UUID,
} from './management';
import { validCollection, validPath } from './content';
import { identifyImage, MAX_IMAGE_BYTES } from './media';

const encoder = new TextEncoder();
export const MAX_BACKUP_BYTES = 32 * 1024 * 1024;
export const MAX_BACKUP_DRAFTS = 100;
export const MAX_BACKUP_IMAGES = 1000;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let i = 0; i < 8; i++)
    crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});
export function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export function zipStored(entries: { path: string; data: Uint8Array }[]) {
  const parts: BlobPart[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  const paths = new Set<string>();
  for (const entry of entries) {
    if (
      entry.path.startsWith('/') ||
      entry.path.split('/').some((part) => part === '..') ||
      entry.path.includes('\\') ||
      paths.has(entry.path)
    )
      throw new Error('备份文件路径无效。');
    paths.add(entry.path);
    const name = encoder.encode(entry.path);
    const crc = crc32(entry.data);
    const header = new Uint8Array(30 + name.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x800, true);
    view.setUint16(12, 33, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, entry.data.length, true);
    view.setUint32(22, entry.data.length, true);
    view.setUint16(26, name.length, true);
    header.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x800, true);
    c.setUint16(14, 33, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, entry.data.length, true);
    c.setUint32(24, entry.data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.set(name, 46);
    parts.push(header, entry.data as Uint8Array<ArrayBuffer>);
    directory.push(central);
    offset += header.length + entry.data.length;
  }
  const size = directory.reduce((sum, x) => sum + x.length, 0);
  const end = new Uint8Array(22);
  const v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, entries.length, true);
  v.setUint16(10, entries.length, true);
  v.setUint32(12, size, true);
  v.setUint32(16, offset, true);
  return new Blob(
    [...parts, ...(directory as Uint8Array<ArrayBuffer>[]), end],
    { type: 'application/zip' },
  );
}
export type BackupDraft = {
  id: string;
  collection: string;
  title: string;
  body: string;
  metadata: string;
  source_path?: string | null;
  filename?: string | null;
  revision?: number;
  updated_at?: string;
  deleted_at?: string | null;
};

export function restorableDraft(input: unknown): input is BackupDraft {
  if (!input || typeof input !== 'object') return false;
  const draft = input as Record<string, unknown>;
  if (
    typeof draft.id !== 'string' ||
    !UUID.test(draft.id) ||
    typeof draft.collection !== 'string' ||
    !validCollection(draft.collection) ||
    (draft.source_path != null &&
      (typeof draft.source_path !== 'string' ||
        !validPath(draft.source_path))) ||
    (draft.deleted_at != null &&
      (typeof draft.deleted_at !== 'string' ||
        !Number.isFinite(Date.parse(draft.deleted_at))))
  )
    return false;
  // Historical imports may exceed individual field limits in the current editor.
  let size = 0;
  for (const text of [draft.title, draft.body, draft.metadata]) {
    if (typeof text !== 'string' || text.length > MAX_TEXT_BYTES) return false;
    size += encoder.encode(text).byteLength;
    if (size > MAX_TEXT_BYTES) return false;
  }
  return true;
}

export async function draftBackup(
  drafts: BackupDraft[],
  request: typeof fetch = fetch,
  progress: (value: string) => void = () => {},
) {
  if (!drafts.length || drafts.length > MAX_BACKUP_DRAFTS)
    throw new Error('单个备份需要 1 至 100 篇草稿，请在草稿箱分批选择导出。');
  if (
    !drafts.every(restorableDraft) ||
    new Set(drafts.map((d) => d.id)).size !== drafts.length
  )
    throw new Error(
      '草稿重复、字段无效或单篇文字超过 2 MiB，无法生成可恢复的备份。',
    );
  const sizeError = () =>
    new Error('备份超过 32 MB，请在草稿箱分批选择草稿导出。');
  // Account for the local header and central directory before requesting images
  // or allocating a single large ZIP. The end record is always 22 bytes.
  let total = 22;
  function reserve(size: number) {
    total += size;
    if (total > MAX_BACKUP_BYTES) throw sizeError();
  }
  const entrySize = (path: string) => 76 + 2 * encoder.encode(path).byteLength;
  const documents: { path: string; data: Uint8Array }[] = [];
  function textEntry(path: string, text: string) {
    const data = encoder.encode(text);
    reserve(entrySize(path) + data.byteLength);
    return { path, data };
  }
  // Serialize progressively so even very large legacy collections fail early.
  const rows: string[] = [];
  let manifestBytes = 0;
  for (const draft of drafts) {
    // An editor snapshot may also include private account and publication
    // fields from the database. Only persist fields the archive can use.
    const {
      id,
      title,
      collection,
      body,
      metadata,
      revision,
      source_path,
      filename,
      updated_at,
      deleted_at,
    } = draft;
    const record = {
      id,
      title,
      collection,
      body,
      metadata,
      revision,
      source_path,
      filename,
      updated_at,
      deleted_at,
    };
    const row =
      '    ' + JSON.stringify(record, null, 2).replaceAll('\n', '\n    ');
    manifestBytes += encoder.encode(row).byteLength;
    if (manifestBytes > MAX_BACKUP_BYTES) throw sizeError();
    rows.push(row);
  }
  const manifest = textEntry(
    'manifest.json',
    `{\n  "version": 1,\n  "exported_at": "${new Date().toISOString()}",\n  "drafts": [\n${rows.join(',\n')}\n  ]\n}`,
  );
  const readme = textEntry(
    'README.txt',
    'Mon 写作室备份\n草稿位于 drafts/，回收站草稿位于 trash/，私有图片位于 assets/。manifest.json 保留原始内容和元数据。可在写作室设置中选择「恢复 ZIP 备份」，预览后恢复为新的私人草稿；原有文章不会被覆盖，也不会自动发布。已发布文章及其原有图片另外保存在 GitHub 仓库。请保持 ZIP 原样，单次恢复最大 32 MB、100 篇草稿；较多内容可在草稿箱分批选择导出。\n',
  );
  const entries: { path: string; data: Uint8Array }[] = [];
  const names = [
    ...new Set(drafts.flatMap((draft) => privateImages(draft.body))),
  ];
  if (names.length > MAX_BACKUP_IMAGES)
    throw new Error('单个备份最多 1000 张私有图片，请分批选择草稿导出。');
  for (const draft of drafts) {
    const body = rewritePrivateImages(
      portableImages(draft.body, draft.source_path),
      (name) => `../assets/${name}`,
    );
    const folder = draft.deleted_at ? 'trash' : 'drafts';
    documents.push(
      textEntry(`${folder}/${draft.id}.md`, exportMarkdown({ ...draft, body })),
    );
  }
  for (const name of names) reserve(entrySize(`assets/${name}`));
  for (const [index, name] of names.entries()) {
    progress(`正在打包图片 ${index + 1}/${names.length}`);
    const result = await request(`/api/media/${name}`, { redirect: 'error' });
    const size = Number(result.headers.get('content-length'));
    const imageError = () =>
      new Error(`图片 ${name} 读取失败，备份已停止，请重试。`);
    if (
      !result.ok ||
      !result.body ||
      size > MAX_IMAGE_BYTES ||
      size + total > MAX_BACKUP_BYTES
    ) {
      await result.body?.cancel();
      if (size + total > MAX_BACKUP_BYTES) throw sizeError();
      throw imageError();
    }
    const reader = result.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_IMAGE_BYTES || length + total > MAX_BACKUP_BYTES) {
        await reader.cancel();
        if (length + total > MAX_BACKUP_BYTES) throw sizeError();
        throw imageError();
      }
      chunks.push(value);
    }
    reserve(length);
    const data = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.length;
    }
    const type = identifyImage(data);
    if (!type || !name.endsWith(`.${type.ext}`))
      throw new Error(`图片 ${name} 内容与格式不符，备份已停止，请检查图片。`);
    entries.push({ path: `assets/${name}`, data });
  }
  return zipStored([...entries, ...documents, manifest, readme]);
}
