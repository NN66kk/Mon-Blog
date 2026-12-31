import assert from 'node:assert/strict';
import test from 'node:test';
import type { Image, Nodes } from 'mdast';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { composeMarkdown, splitMarkdown } from '../lib/content';
import { metadataForArticle, portableImages } from '../lib/management';
import { BLOG, REPO, COLLECTIONS, validPath, articleUrl } from '../lib/content';
import contract from '../lib/blog-contract.json';
import legacyTitles from '../lib/legacy-titles.json';
import pathCases from './fixtures/path-cases.json';

void test('publisher mirrors shared routes, collections and publishing boundaries', () => {
  assert.equal(BLOG, contract.site_url);
  assert.equal(REPO, contract.repo_name);
  assert.deepEqual(COLLECTIONS.map(value => value.id), contract.extra.collection_order.map(key => contract.extra.collections[key as keyof typeof contract.extra.collections].source_dir));
  for (const fixture of pathCases) {
    assert.equal(validPath(fixture.path), fixture.valid, fixture.path);
  }
  for (const invalid of [undefined, null, 42, {}, []]) {
    assert.equal(validPath(invalid as string), false);
  }
  assert.equal(articleUrl('docs/D-Orginals/中文 名称.md'), BLOG + 'D-Orginals/%E4%B8%AD%E6%96%87%20%E5%90%8D%E7%A7%B0/');
});

const articlePath = 'docs/D-Orginals/article.md';
const assetRoot =
  'https://raw.githubusercontent.com/NN66kk/Mon-Blog/main/docs/assets/';

function parsedImages(source: string) {
  const images: Image[] = [];
  const visit = (node: Nodes) => {
    if (node.type === 'image') images.push(node);
    if ('children' in node) node.children.forEach(visit);
  };
  visit(unified().use(remarkParse).parse(source));
  return images;
}

void test('publishing preserves spaces in one tag and agrees with article management', () => {
  for (const [metadata, expected] of [
    ['tags: Claude Code\n', ['Claude Code']],
    ['tags: " Claude Code， AI "\n', ['Claude Code', 'AI']],
    ['tags: [Claude Code, AI]\n', ['Claude Code', 'AI']],
    ['tags: ""\n', []],
  ] as const) {
    const markdown = composeMarkdown(
      { title: 'Article', metadata, body: 'Content' },
      'tag-regression',
      '2026-09-22T00:00:00Z',
    );
    assert.deepEqual(splitMarkdown(markdown).data.tags, expected);
    assert.deepEqual(metadataForArticle(articlePath, markdown).tags, expected);
  }
});

void test('portable images leave code samples, escapes, HTML and CRLF untouched', () => {
  const examples = [
    '```markdown',
    '![fenced](../assets/fenced.png)',
    '```',
    '',
    '~~~markdown',
    '![tilde](../assets/tilde.png)',
    '~~~',
    '',
    '    ![indented](../assets/indented.png)',
    '',
    '`![inline](../assets/inline.png)`',
    '\\![escaped](../assets/escaped.png)',
    '',
    '<!-- ![comment](../assets/comment.png) -->',
    '',
    '<pre>',
    '![html](../assets/html.png)',
    '</pre>',
    '',
  ].join('\r\n');
  const original = `${examples}![real](../assets/real.png "说明")\r\n`;
  assert.equal(
    portableImages(original, articlePath),
    `${examples}![real](${assetRoot}real.png "说明")\r\n`,
  );
});

void test('portable image destinations preserve angle paths, balanced parentheses, alt text and titles', () => {
  const source = [
    '![photo](<../assets/old photo.png> "说明")',
    "![nested [label]](../assets/photo(1).png 'parentheses')",
    '![escaped \\[label\\] &amp;copy;](../assets/photo\\(2\\).png "A \\"quote\\" &amp;copy;")',
    '![query](../assets/query.png?literal=&amp;copy; "line',
    'break")',
  ].join('\n');
  const before = parsedImages(source);
  const after = parsedImages(portableImages(source, articlePath));
  assert.equal(before.length, 4);
  assert.equal(after.length, before.length);
  after.forEach((image, index) => {
    assert.equal(image.alt, before[index].alt);
    assert.equal(image.title, before[index].title);
    assert.equal(
      image.url,
      new URL(
        before[index].url,
        'https://raw.githubusercontent.com/NN66kk/Mon-Blog/main/docs/D-Orginals/',
      ).href.replace(/[()]/g, (character) =>
        character === '(' ? '%28' : '%29',
      ),
    );
  });
});

void test('portable reference images keep shared link definitions and resolve all reference forms', () => {
  const source = [
    '[ordinary link][Shared]',
    '![first][shared]',
    '![Shared][]',
    '![Shared]',
    '',
    '[Shared]: <../assets/shared photo.png> "shared title"',
    '[unused]: ../assets/unused.png',
    '',
  ].join('\r\n');
  const result = portableImages(source, articlePath);
  assert.match(result, /^\[ordinary link\]\[Shared\]\r\n/);
  assert.ok(
    result.endsWith(
      '[Shared]: <../assets/shared photo.png> "shared title"\r\n[unused]: ../assets/unused.png\r\n',
    ),
  );
  const images = parsedImages(result);
  assert.deepEqual(
    images.map((image) => image.alt),
    ['first', 'Shared', 'Shared'],
  );
  for (const image of images) {
    assert.equal(image.url, `${assetRoot}shared%20photo.png`);
    assert.equal(image.title, 'shared title');
  }
});

void test('portable images keep external, private, fragment and unsupported URLs unchanged', () => {
  const source = [
    '![remote](https://example.com/photo.png)',
    '![private](/api/media/12345678-1234-1234-1234-123456789abc.png)',
    '![fragment](#image)',
    '![unsupported](data:image/png;base64,AAAA)',
    '![reference][remote]',
    '',
    '[remote]: https://example.com/remote.png',
  ].join('\n');
  assert.equal(portableImages(source, articlePath), source);
  assert.equal(
    portableImages('![relative](image.png)'),
    '![relative](image.png)',
  );
});

void test('article titles follow editorial labels only when an author did not supply a name', () => {
  for (const [path, title] of Object.entries(legacyTitles)) {
    assert.equal(metadataForArticle(path, '正文').title, title);
    assert.equal(metadataForArticle(path, '# 手写标题\n').title, '手写标题');
    assert.equal(metadataForArticle(path, '---\ntitle: 作者标题\n---\n# 手写标题').title, '作者标题');
  }
  assert.equal(metadataForArticle('docs/B-Notes/engage词义辨析.md', '').title, 'Engage词义辨析');
  assert.equal(metadataForArticle('docs/A-Life/reading-list_notes.md', '').title, 'Reading list notes');
  assert.equal(metadataForArticle('docs/A-Life/MacBook-Pro.md', '').title, 'MacBook Pro');
});

void test('metadata titles skip comments in indented and nested fenced samples', () => {
  const path = 'docs/A-Life/some-notes.md';
  const code = [
    '````markdown', '```python', '# title in a sample', '```',
    '```` still in the sample', '# another comment', '`````',
    '    # indented code', '~~~sh', '# shell comment', '~~~', '',
  ].join('\n');
  assert.equal(metadataForArticle(path, code).title, 'Some notes');
  assert.equal(metadataForArticle(path, code + '  # 实际标题 ###\n').title, '实际标题');
});

void test('empty YAML and trailing spaces do not consume Markdown sections', () => {
  const body = '正文\r\n\r\n---\r\n下一段';
  for (const front of ['---\n---\n', '\uFEFF--- \r\n---  \r\n', '---\n\n---\n']) {
    const parsed = splitMarkdown(front + body);
    assert.equal(parsed.body, body);
    assert.deepEqual(parsed.data, {});
  }
  assert.equal(splitMarkdown('---\n正文').body, '---\n正文');
  assert.equal(splitMarkdown('---\ntitle: 标题\n---').data.title, '标题');
});
