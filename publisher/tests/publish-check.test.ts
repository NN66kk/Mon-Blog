import assert from 'node:assert/strict';
import test from 'node:test';
import { BLOG } from '../lib/content';
import type { DraftRecord } from '../lib/draft-store';
import { createRecoveryStore } from '../lib/draft-recovery';
import { inspectDraft } from '../lib/publish-check';
import { checkRemoteDraft } from '../lib/publish-check-server';
import type { GitCall } from '../lib/github';

const path = 'docs/D-Orginals/261211123000.md';
const other = 'docs/B-Notes/篇章.md';
const id = '12345678-1234-1234-1234-123456789abc';
const draft: DraftRecord = {
  owner: 'alice',
  id,
  title: '稿件',
  collection: 'D-Orginals',
  body: '正文',
  metadata: 'tags: 原创文章，zettelkasten',
  revision: 1,
  source_path: null,
  filename: '261211123000.md',
  base_sha: null,
  deleted_at: null,
  first_published_at: null,
  updated_at: '2026-12-11',
};

function tree(entries: Record<string, string>): GitCall {
  return async (url, method) => {
    assert.equal(method || 'GET', 'GET');
    assert.match(url, /git\/trees\/main/);
    return {
      tree: Object.entries(entries).map(([path, sha]) => ({
        type: 'blob',
        path,
        sha,
      })),
    };
  };
}

function check(
  patch: Partial<DraftRecord>,
  git: GitCall,
  head: (name: string) => Promise<{ size: number } | null> = async () => null,
  request: typeof fetch = async () => {
    throw new Error('offline');
  },
) {
  const article = { ...draft, ...patch };
  return checkRemoteDraft(
    article,
    path,
    inspectDraft(article),
    git,
    head,
    request,
  );
}

void test('local hints distinguish advisory metadata from invalid YAML, images and series order', () => {
  const { report } = inspectDraft(draft);
  assert.deepEqual(report.errors, []);
  assert.equal(report.warnings.length, 2);
  assert.deepEqual(report.topics, []);
  const good = inspectDraft({
    ...draft,
    metadata: 'tags: [原创文章, "#Git", AI 编程]\nexcerpt: 摘录',
  });
  assert.deepEqual(good.report.topics, ['Git', 'AI 编程']);
  assert.deepEqual(good.report.warnings, []);
  for (const metadata of [
    'tags: [',
    'series: 博客\nseries_order: 0',
    'series: 博客\nseries_order: 1.5',
  ]) {
    assert.equal(inspectDraft({ ...draft, metadata }).report.errors.length, 1);
  }
  assert.equal(
    inspectDraft({ ...draft, body: '![](file:///local.png)' }).report.errors
      .length,
    1,
  );
  assert.equal(
    inspectDraft({ ...draft, body: '![](/api/media/bad.jpg)' }).report.errors
      .length,
    1,
  );
});

void test('preflight finds broken references by line and ignores examples, anchors and external images', async () => {
  const body = [
    '[[篇章#章节|阅读]] · [[不存在]]',
    '![](../assets/ok.png) ![](missing.jpg)',
    '[文章](../B-Notes/篇章.md) [缺文](missing.md)',
    '~~~md',
    '[[代码]] ![](example.png)',
    '~~~',
    '`[[行内]]` ![](https://example.org/cover.png)',
    '![图片][pic]',
    '',
    '[pic]: ../assets/ok.png',
  ].join('\n');
  const report = await check(
    { body },
    tree({ [other]: 'one', 'docs/assets/ok.png': 'two' }),
  );
  assert.equal(report.remote_checked, true);
  assert.equal(report.errors.length, 1);
  assert.match(report.errors[0], /第 2 行.*missing.jpg/);
  assert.match(report.warnings.join(), /第 1 行.*不存在/);
  assert.match(report.warnings.join(), /第 3 行.*missing.md/);
  assert.doesNotMatch(report.warnings.join(), /行内|代码|篇章|example/);
});

void test('new private image limits exclude published blobs, deduplicate images and use exact sizes', async () => {
  const names = Array.from(
    { length: 13 },
    (_, i) => `${String(i).padStart(8, '0')}-1234-1234-1234-123456789abc.png`,
  );
  const body = [...names, names[0]]
    .map((name) => `![](/api/media/${name})`)
    .join('\n');
  const edits = { body, source_path: path, base_sha: 'base' };
  assert.match(inspectDraft({ ...draft, body }).report.errors.join(), /12 张/);
  const git = tree({
    [path]: 'base',
    [`docs/assets/publisher/${id}/${names[0]}`]: 'old',
  });
  const reads: string[] = [];
  const report = await check(edits, git, async (name) => {
    reads.push(name);
    return { size: 2 * 1024 * 1024 };
  });
  assert.equal(report.private_images, 13);
  assert.equal(report.new_images, 12);
  assert.deepEqual(reads, names.slice(1));
  assert.equal(report.new_bytes, 24 * 1024 * 1024);
  assert.match(report.errors.join(), /20 MB/);
  const missing = await check(
    { body: `![](/api/media/${names[0]})` },
    tree({}),
  );
  assert.match(missing.errors.join(), /第 1 行.*私有图片/);
  assert.equal(missing.new_bytes, null);
});

void test('series matching checks the public manifest against Git blobs, excludes self and never sends draft text', async () => {
  const metadata = 'series: Git 教程\nseries_order: "2"';
  const request: typeof fetch = async (url, options) => {
    assert.equal(url, BLOG + 'assets/series-posts.json');
    assert.equal(options?.body, undefined);
    return Response.json([
      { path, sha: 'base', series: 'Git 教程', order: 2 },
      { path: other, sha: 'before', series: 'git 教程', order: 2 },
    ]);
  };
  const edits = { metadata, source_path: path, base_sha: 'base' };
  const conflict = await check(
    edits,
    tree({ [path]: 'base', [other]: 'before' }),
    undefined,
    request,
  );
  assert.equal(conflict.series_checked, true);
  assert.match(conflict.errors.join(), /第 2 篇已被 docs\/B-Notes/);
  const revised = await check(
    edits,
    async (url) => {
      if (url.endsWith('/git/blobs/after')) {
        return {
          encoding: 'base64',
          content: Buffer.from(
            '---\nseries: Git 教程\nseries_order: 3\n---\n',
          ).toString('base64'),
        };
      }
      return tree({ [path]: 'base', [other]: 'after' })(url);
    },
    undefined,
    request,
  );
  assert.equal(revised.series_checked, true);
  assert.deepEqual(revised.errors, []);
});

void test('preflight reports a changed SHA, but unavailable indexes only add warnings', async () => {
  const conflict = await check(
    { source_path: path, base_sha: 'old' },
    tree({ [path]: 'new' }),
  );
  assert.match(conflict.errors.join(), /线上版本/);
  const offline = await check({}, async () => ({ truncated: true }));
  assert.equal(offline.remote_checked, false);
  assert.match(offline.warnings.join(), /目录暂不可用/);
  assert.deepEqual(offline.errors, []);
  const unavailable = await check(
    { metadata: 'series: 连载\nseries_order: 1' },
    tree({}),
  );
  assert.equal(unavailable.series_checked, false);
  assert.deepEqual(unavailable.errors, []);
  assert.match(unavailable.warnings.join(), /系列索引不可用/);
});

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
    clear: () => items.clear(),
  };
}

void test('two tabs and two drafts remain independent, including a stale confirmation and legacy recovery', () => {
  const storage = memoryStorage();
  const tabA = createRecoveryStore(storage, 'alice');
  const tabB = createRecoveryStore(storage, 'alice');
  const first = tabA.write({ ...draft, body: '离线初稿' });
  tabA.write({ ...draft, body: '离线新稿' });
  tabA.write({ ...draft, id: crypto.randomUUID(), body: '另一篇' });
  const saved = tabB.write({ ...draft, body: '已上传' });
  assert.notEqual(first.key, saved.key);
  assert.equal(createRecoveryStore(storage, 'bob').acknowledge(saved), false);
  assert.equal(tabA.acknowledge(first), false);
  assert.equal(tabB.acknowledge(saved), true);
  const reopened = createRecoveryStore(storage, 'alice');
  assert.deepEqual(
    reopened
      .list()
      .map((item) => item.draft.body)
      .sort(),
    ['另一篇', '离线新稿'].sort(),
  );
  assert.equal(createRecoveryStore(storage, 'bob').list().length, 0);
  assert.equal(createRecoveryStore(storage, null).list().length, 0);
  storage.setItem('mon-writer-recovery:alice', JSON.stringify(draft));
  assert.equal(reopened.list().length, 3);
  storage.setItem('mon-writer-recovery:alice', 'corrupted');
  assert.equal(reopened.list().length, 2);
});
