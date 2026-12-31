import type { Definition, Image, ImageReference, Nodes } from 'mdast';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { articleUrl, splitMarkdown, validPath } from './content';
import { dateFromFilename, dateForInput } from './article-templates';
import legacyTitles from './legacy-titles.json';
import { metadataDocument, previewImageUrl } from './editor-content';

export const IMAGE_NAME = /^[a-f0-9-]{36}\.(png|jpg|webp|gif)$/;
export const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function managedPath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    validPath(path) &&
    !path.endsWith('/2024070515116.md')
  );
}
const fallbackTitles: Record<string, string> = legacyTitles;

function fallbackTitle(path: string, filename: string) {
  if (fallbackTitles[path]) return fallbackTitles[path];
  const name = filename.replace(/[-_]/g, ' ');
  return name === name.toLowerCase()
    ? name.charAt(0).toUpperCase() + name.slice(1)
    : name;
}

// Keep the same fence rules as hooks/post_metadata.py. A shorter delimiter
// inside a Markdown example is part of the example, not a closing fence.
export function firstHeading(body: string) {
  let fence = '';
  for (const [, marker, rest] of body.matchAll(
    /^ {0,3}(`{3,}|~{3,}|#[ \t]+)([^\r\n]*)/gm,
  )) {
    if (fence) {
      if (marker.startsWith(fence) && !rest.trim()) fence = '';
    } else if (marker[0] === '#') {
      if (rest.trim()) return rest.replace(/[ \t]+#+[ \t]*$/, '').trim();
    } else if (marker[0] !== '`' || !rest.includes('`')) {
      fence = marker;
    }
  }
  return '';
}

export function metadataForArticle(
  path: string,
  source: string | ReturnType<typeof splitMarkdown>,
) {
  const parsed = typeof source === 'string' ? splitMarkdown(source) : source;
  const data =
    parsed.data &&
    typeof parsed.data === 'object' &&
    !Array.isArray(parsed.data)
      ? parsed.data
      : {};
  const tags = Array.isArray(data.tags)
    ? data.tags.map(String)
    : typeof data.tags === 'string'
      ? data.tags
          .split(/[,，]/)
          .map((x: string) => x.trim())
          .filter(Boolean)
      : [];
  const text = (value: unknown) =>
    typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const filename = path.split('/').pop()!.replace(/\.md$/, '');
  const supplied = text(data.published_at || data.cdate || data.date);
  const date = dateForInput(supplied) ? supplied : dateFromFilename(filename);
  return {
    path,
    collection: path.split('/')[1],
    title:
      text(data.title) ||
      firstHeading(parsed.body) ||
      fallbackTitle(path, filename),
    tags,
    description: text(data.description),
    published_at: date,
    updated_at: text(data.updated_at),
    url: articleUrl(path),
  };
}
const mediaUrl = /\/api\/media\/([a-f0-9-]{36}\.(?:png|jpg|webp|gif))/g;
export function rewritePrivateImages(
  body: string,
  resolve: (name: string) => string,
) {
  return body.replace(mediaUrl, (_url, name: string) => resolve(name));
}
export function privateImages(body: string) {
  return [...new Set(Array.from(body.matchAll(mediaUrl), (m) => m[1]))];
}
export function duplicateMetadata(metadata: string) {
  let doc;
  try {
    doc = metadataDocument(metadata);
  } catch {
    // A copy of an unfinished draft must retain the original YAML for repair.
    return metadata;
  }
  for (const field of [
    'published_at',
    'updated_at',
    'cdate',
    'date',
    'status',
    'draft',
    'title',
  ])
    doc.delete(field);
  return doc.toString();
}
export function restoredContent(source: string, release: string) {
  return `${source.replace(/\n?<!-- publisher-release:[a-z0-9-]+ -->\n?/g, '').trimEnd()}\n\n<!-- publisher-release:${release} -->\n`;
}

const imageMarkdownParser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath);

function markdownImageText(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]]/g, '\\$&')
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;');
}

function portableImageMarkdown(
  image: Image | ImageReference,
  destination: Image | Definition,
  url: string,
) {
  const alt = markdownImageText(image.alt || '');
  // Encode destination delimiters so parentheses and escaped filenames remain
  // valid even when an original angle-bracket destination is serialized inline.
  const target = url
    .replace(
      /[()\\]/g,
      (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    )
    .replace(/&/g, '&amp;');
  const title =
    destination.title == null
      ? ''
      : ` "${markdownImageText(destination.title).replace(/"/g, '\\"')}"`;
  return `![${alt}](${target}${title})`;
}

// Copies and exports change the Markdown location; keep existing article images
// resolvable without rewriting Markdown examples or unrelated source formatting.
export function portableImages(body: string, sourcePath?: string | null) {
  if (!sourcePath) return body;
  const tree = imageMarkdownParser.parse(body);
  const definitions = new Map<string, Definition>();
  const images: (Image | ImageReference)[] = [];
  const collect = (node: Nodes) => {
    if (node.type === 'definition' && !definitions.has(node.identifier))
      definitions.set(node.identifier, node);
    if (node.type === 'image' || node.type === 'imageReference')
      images.push(node);
    if ('children' in node) node.children.forEach(collect);
  };
  collect(tree);

  // mdast traversal is in source order. Append unchanged spans once instead
  // of copying the full document for every image in a long article.
  const parts: string[] = [];
  let offset = 0;
  for (const image of images) {
    const destination =
      image.type === 'image' ? image : definitions.get(image.identifier);
    if (!destination || /^(?:https?:|\/api\/media\/|#)/i.test(destination.url))
      continue;
    const resolved = previewImageUrl(destination.url, sourcePath);
    const start = image.position?.start.offset;
    const end = image.position?.end.offset;
    if (!resolved || start == null || end == null) continue;
    // Inline only this image reference: a shared definition may also belong to
    // an ordinary link, whose destination must remain unchanged.
    parts.push(
      body.slice(offset, start),
      portableImageMarkdown(image, destination, resolved),
    );
    offset = end;
  }
  if (!parts.length) return body;
  parts.push(body.slice(offset));
  return parts.join('');
}
