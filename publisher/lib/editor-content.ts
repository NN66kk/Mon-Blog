import { parseMetadata, REPO, splitFrontMatter } from './content';

export function metadataDocument(source: string) {
  return parseMetadata(source).document;
}

export function inspectMetadata(source: string) {
  let data: Record<string, unknown> = {};
  let problem = '';
  try {
    data = parseMetadata(source).data;
    if (data.title != null && typeof data.title !== 'string')
      problem = 'title 请填写文字；纯数字标题请加引号。';
  } catch (error) {
    problem = (error as Error).message;
  }
  const dates = ['published_at', 'cdate', 'date'];
  const dateField =
    dates.find((field) => data[field]) ||
    dates.find((field) => Object.hasOwn(data, field)) ||
    'date';
  return {
    data,
    problem,
    fields: {
      title: fieldText(data.title),
      series: fieldText(data.series),
      seriesOrder: fieldText(data.series_order),
      date: fieldText(data[dateField]),
      dateField,
    },
    metadata: {
      tags: Array.isArray(data.tags)
        ? data.tags.map(fieldText).filter(Boolean).join('，')
        : fieldText(data.tags),
      description: fieldText(data.description),
    },
  };
}

export function metadataProblem(source: string) {
  return inspectMetadata(source).problem;
}

export function metadataFields(source: string) {
  return inspectMetadata(source).fields;
}

export function normalizeYamlInput(source: string) {
  const front = splitFrontMatter(source);
  return front && !front.body.trim() ? front.metadata + '\n' : source;
}

export function updateMetadata(source: string, field: string, value: string) {
  const document = metadataDocument(source);
  document.set(field, value);
  return document.toString();
}

function fieldText(value: unknown): string {
  return typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
    ? String(value)
    : '';
}

export function editorMetadata(source: string) {
  return inspectMetadata(source).metadata;
}

export function exportMarkdown(draft: {
  title: string;
  metadata: string;
  body: string;
}) {
  let front = draft.metadata;
  try {
    const document = metadataDocument(front);
    document.set('title', draft.title || '未命名文章');
    front = document.toString();
  } catch {
    /* Export must retain even invalid YAML so the user can recover their work. */
  }
  return `---\n${front}\n---\n${draft.body}`;
}

export function previewImageUrl(source: string, path: string): string | null {
  if (!source.trim()) return null;
  if (/^\/api\/media\/[a-f0-9-]{36}\.(png|jpg|webp|gif)$/.test(source))
    return source;
  try {
    const base = `https://raw.githubusercontent.com/${REPO}/main/${path.split('/').slice(0, -1).join('/')}/`;
    const url = new URL(source, base);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
