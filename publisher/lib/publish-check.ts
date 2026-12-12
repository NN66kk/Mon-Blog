import type { Nodes } from 'mdast';
import { unified } from 'unified';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { COLLECTION_TAGS, CONTENT_RULES } from './content';
import type { LocalDraft } from './draft-recovery';
import { metadataDocument, metadataProblem } from './editor-content';
import { privateImages } from './management';

export const IMAGE_COUNT_LIMIT = 12;
export const IMAGE_BYTE_LIMIT = 20 * 1024 * 1024;

export type PublishCheck = {
  errors: string[];
  warnings: string[];
  topics: string[];
  series: string;
  order: number | null;
  private_images: number;
  new_images: number | null;
  new_bytes: number | null;
  remote_checked: boolean;
  series_checked: boolean;
};
export type Reference = {
  kind: 'image' | 'wiki' | 'embed' | 'article';
  url: string;
  line: number;
};

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

// Inspect only actual Markdown links and prose. Examples in fenced blocks
// and inline code must not turn into missing images or Wiki Link warnings.
function referencesIn(body: string) {
  const references: Reference[] = [];
  const definitions = new Map<string, string>();
  const indirect: { id: string; line: number; image: boolean }[] = [];
  function visit(node: Nodes) {
    const line = node.position?.start.line ?? 1;
    if (node.type === 'definition') definitions.set(node.identifier, node.url);
    if (node.type === 'image' || node.type === 'link') {
      references.push({
        kind: node.type === 'image' ? 'image' : 'article',
        url: node.url,
        line,
      });
    } else if (
      node.type === 'imageReference' ||
      node.type === 'linkReference'
    ) {
      indirect.push({
        id: node.identifier,
        line,
        image: node.type === 'imageReference',
      });
    } else if (node.type === 'text') {
      const lines = node.value.split('\n');
      for (const [offset, text] of lines.entries()) {
        for (const match of text.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)) {
          const url = match[2].split(/[|#]/)[0].trim();
          if (url)
            references.push({
              kind: match[1] ? 'embed' : 'wiki',
              url,
              line: line + offset,
            });
        }
      }
    }
    if ('children' in node) node.children.forEach(visit);
  }
  visit(parser.parse(body));
  for (const item of indirect) {
    const url = definitions.get(item.id);
    if (url !== undefined)
      references.push({
        kind: item.image ? 'image' : 'article',
        url,
        line: item.line,
      });
  }
  return references;
}

export function seriesPosition(data: Record<string, unknown>) {
  const series = scalar(data.series);
  const value = data.series_order;
  const hasOrder = value != null && value !== '';
  const number = Number(scalar(value));
  const valid =
    (typeof value === 'string' || typeof value === 'number') &&
    /^\d+$/.test(String(value).trim()) &&
    Number.isSafeInteger(number) &&
    number > 0;
  return { series, order: valid ? number : null, hasOrder };
}

function scalar(value: unknown) {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';
}

export function inspectDraft(draft: LocalDraft) {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!draft.title.trim() || !draft.body.trim())
    errors.push('请填写文章标题和正文。');
  const problem = metadataProblem(draft.metadata);
  if (problem) errors.push(problem);
  const data = problem ? {} : metadataDocument(draft.metadata).toJSON();
  const { series, order, hasOrder } = seriesPosition(data);
  if (series && hasOrder && !order)
    errors.push('系列序号 series_order 必须为正整数。');
  if (!series && hasOrder) warnings.push('已填系列序号，缺少系列名称 series。');
  if (series && !hasOrder)
    warnings.push('未填系列序号，本篇会排在有序号的文章之后。');

  const genericTags = new Set(
    [COLLECTION_TAGS[draft.collection], ...CONTENT_RULES.generic_tags].map(
      (t) => t?.toLowerCase(),
    ),
  );
  const tags: unknown[] = Array.isArray(data.tags)
    ? data.tags
    : scalar(data.tags).split(/[,，]/);
  const topics = [
    ...new Set(
      tags
        .map((tag) => scalar(tag).replace(/^#+/, ''))
        .filter((tag) => tag && !genericTags.has(tag.toLowerCase())),
    ),
  ];
  if (!problem && !topics.length)
    warnings.push('还没有有效主题。添加栏目以外的标签，有助于推荐同主题文章。');
  if (!problem && !scalar(data.description) && !scalar(data.excerpt))
    warnings.push('未填摘要，将从正文自动提取。');

  const names = privateImages(draft.body);
  if (!draft.source_path && names.length > IMAGE_COUNT_LIMIT)
    errors.push('每次发布最多支持 12 张新图片。');
  if (
    draft.body
      .replace(/\/api\/media\/[a-f0-9-]{36}\.(?:png|jpg|webp|gif)/g, '')
      .includes('/api/media/')
  ) {
    errors.push('正文含无效的临时图片地址，请重新插入图片。');
  }
  let references: Reference[] = [];
  try {
    if (draft.body.includes('[')) references = referencesIn(draft.body);
  } catch {
    warnings.push('正文结构复杂，未能解析引用。请用最终页面预览核对。');
  }
  const local = references.filter(({ url, kind, line }) => {
    if (
      kind === 'image' &&
      (!url || /^(?:file:|[a-z]:[\\/]|\/Users\/|\/home\/)/i.test(url))
    ) {
      errors.push(`第 ${line} 行图片缺少可发布的地址，请重新上传。`);
      return false;
    }
    if (!url || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\/api\/media\/)/i.test(url))
      return false;
    return kind !== 'article' || /\.md(?:$|[?#])/i.test(url);
  });
  const report: PublishCheck = {
    errors,
    warnings,
    topics,
    series,
    order,
    private_images: names.length,
    new_images: draft.source_path && names.length ? null : names.length,
    new_bytes: names.length ? null : 0,
    remote_checked: false,
    series_checked: false,
  };
  return { report, references: local, names };
}
