import { BLOG, CONTENT_RULES, REPO, splitMarkdown } from './content';
import type { GitCall } from './github';
import { managedPath } from './management';
import type { DraftRecord } from './draft-store';
import {
  inspectDraft,
  seriesPosition,
  IMAGE_BYTE_LIMIT,
  IMAGE_COUNT_LIMIT,
  type PublishCheck,
  type Reference,
} from './publish-check';

type TreeItem = { type: string; path: string; sha: string };
type SeriesEntry = {
  path: string;
  series: string;
  order: number | null;
  sha?: string | null;
};
type ImageSize = (name: string) => Promise<{ size: number } | null>;
type Files = Map<string, string>;

function checkReferences(
  files: Files,
  path: string,
  refs: Reference[],
  report: PublishCheck,
) {
  const docs = [...files.keys()]
    .filter((p) => p.startsWith('docs/'))
    .map((p) => p.slice(5));
  docs.push(path.slice(5));
  const wikiTargets = new Map<string, number>();
  for (const doc of new Set(docs)) {
    const segments = doc.replace(/\.md$/i, '').split('/');
    for (let i = 0; i < segments.length; i++) {
      const target = segments.slice(i).join('/').toLowerCase();
      wikiTargets.set(target, (wikiTargets.get(target) || 0) + 1);
    }
  }
  for (const { url, line, kind } of refs) {
    if (kind === 'wiki' || kind === 'embed') {
      const target = url
        .replace(/^\/?(?:docs\/)?/, '')
        .replace(/\.md$/i, '')
        .toLowerCase();
      const count = wikiTargets.get(target) ?? 0;
      if (count !== 1)
        report.warnings.push(
          `第 ${line} 行 Wiki Link「${url}」${count ? '匹配多篇，请补全路径' : '找不到目标，请确认别名或路径'}。`,
        );
      continue;
    }
    if (url.startsWith('/')) {
      report.warnings.push(
        `第 ${line} 行使用了根路径「${url}」，请核对博客子路径。`,
      );
      continue;
    }
    let target: string;
    try {
      target = decodeURIComponent(
        new URL(url, 'https://local.invalid/' + path).pathname,
      ).slice(1);
    } catch {
      report.warnings.push(`第 ${line} 行无法解析「${url}」。`);
      continue;
    }
    if (target === path || files.has(target)) continue;
    if (kind === 'image')
      report.errors.push(
        `第 ${line} 行缺少图片「${url}」。请上传或修正相对路径。`,
      );
    else report.warnings.push(`第 ${line} 行站内文章「${url}」未找到。`);
  }
}

async function checkImages(
  draft: DraftRecord,
  files: Files,
  report: PublishCheck,
  names: string[],
  imageSize: ImageSize,
) {
  const pending = names.filter(
    (name) =>
      !draft.source_path ||
      !files.has(`docs/assets/publisher/${draft.id}/${name}`),
  );
  report.new_images = pending.length;
  if (pending.length > IMAGE_COUNT_LIMIT) {
    report.errors.push('每次发布最多支持 12 张新图片。');
    return;
  }
  let total = 0;
  let missing = false;
  for (const name of pending) {
    const image = await imageSize(name);
    if (!image) {
      const line = draft.body
        .slice(0, draft.body.indexOf('/api/media/' + name))
        .split('\n').length;
      report.errors.push(`第 ${line} 行的私有图片未上传完成，请重新插入。`);
      missing = true;
    } else total += image.size;
  }
  report.new_bytes = missing ? null : total;
  if (total > IMAGE_BYTE_LIMIT)
    report.errors.push('本次新图片总大小超过 20 MB，请压缩后发布。');
}

async function checkSeries(
  report: PublishCheck,
  files: Files,
  path: string,
  call: GitCall,
  request: typeof fetch,
) {
  if (!report.series || !report.order) return;
  try {
    // Only read the public manifest. Neither draft text nor series names
    // are sent to the website. Revalidate changed blobs against main.
    const response = await request(BLOG + 'assets/series-posts.json', {
      signal: AbortSignal.timeout(4500),
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!response.ok) throw new Error();
    const data: SeriesEntry[] = await response.json();
    if (!Array.isArray(data) || !data.length) throw new Error();
    const manifest = new Map(data.map((entry) => [entry.path, entry]));
    const match = (entry: Pick<SeriesEntry, 'series' | 'order'>) =>
      entry.series?.trim().toLowerCase() === report.series.toLowerCase() &&
      entry.order === report.order;
    const changed: string[] = [];
    for (const [key, sha] of files) {
      if (key === path || !managedPath(key)) continue;
      const entry = manifest.get(key);
      if (!entry || entry.sha !== sha) {
        if (entry && match(entry)) changed.unshift(key);
        else changed.push(key);
      } else if (match(entry)) {
        report.errors.push(
          `系列「${report.series}」第 ${report.order} 篇已被 ${key} 使用。`,
        );
        report.series_checked = true;
        return;
      }
    }
    // Bound requests for old/incomplete indexes. If we cannot prove a
    // duplicate, report partial coverage instead of blocking publication.
    const matchesCurrent = async (key: string) => {
      const blob = await call(`/repos/${REPO}/git/blobs/${files.get(key)}`);
      if (blob.encoding !== 'base64' || !blob.content || blob.size > 1000000)
        throw new Error();
      const { data } = splitMarkdown(
        Buffer.from(blob.content, 'base64').toString('utf8'),
      );
      const status = String(
        data.status || (data.draft === true ? 'draft' : ''),
      ).toLowerCase();
      return (
        !CONTENT_RULES.unlisted_statuses.includes(status) &&
        match(seriesPosition(data))
      );
    };
    let incomplete = changed.length > 6;
    for (let i = 0; i < Math.min(6, changed.length); i += 3) {
      const batch = changed.slice(i, i + 3);
      const results = await Promise.allSettled(batch.map(matchesCurrent));
      if (results.some((result) => result.status === 'rejected'))
        incomplete = true;
      const index = results.findIndex(
        (result) => result.status === 'fulfilled' && result.value,
      );
      if (index !== -1) {
        report.errors.push(
          `系列「${report.series}」第 ${report.order} 篇已被 ${batch[index]} 使用。`,
        );
        report.series_checked = true;
        return;
      }
    }
    if (incomplete) throw new Error();
    report.series_checked = true;
  } catch {
    report.warnings.push(
      '系列索引不可用或未完全同步，无法核对所有序号，请用最终页面预览复核。',
    );
  }
}

export async function checkRemoteDraft(
  draft: DraftRecord,
  path: string,
  local: ReturnType<typeof inspectDraft>,
  call: GitCall,
  imageSize: ImageSize | null,
  request: typeof fetch,
) {
  const { report, names, references } = local;
  let files: Files;
  try {
    const tree = await call(`/repos/${REPO}/git/trees/main?recursive=1`);
    if (tree.truncated || !Array.isArray(tree.tree)) throw new Error();
    files = new Map(
      (tree.tree as TreeItem[])
        .filter((item) => item.type === 'blob')
        .map((item) => [item.path, item.sha]),
    );
  } catch {
    report.warnings.push(
      '仓库目录暂不可用，未核对线上版本、引用及图片。发布时仍会检查版本和上传图片。',
    );
    return report;
  }
  report.remote_checked = true;
  if ((files.get(path) ?? null) !== draft.base_sha) {
    report.errors.push(
      '线上版本已经变化。请保留当前草稿，重新导入最新文章并合并修改。',
    );
    return report;
  }
  if (references.length) checkReferences(files, path, references, report);
  try {
    if (imageSize) await checkImages(draft, files, report, names, imageSize);
  } catch {
    report.warnings.push('暂时无法核对私有图片大小，正式发布时会再次检查。');
  }
  await checkSeries(report, files, path, call, request);
  return report;
}
