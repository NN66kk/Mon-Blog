import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { compileFunction } from 'node:vm';
import {
  api,
  errorMessage,
  queryMatcher,
  RequestError,
  uploadImage,
} from '../lib/client-api';
import { createDraftTransition } from '../lib/draft-transition';
import {
  createRecoveryStore,
  independentDraft,
  type LocalDraft,
  type Recovery,
} from '../lib/draft-recovery';

// Exercise the component's own async handlers with controlled network timing.
// No browser, live API, or duplicate implementation of the handlers is needed.
function componentSource(file: string) {
  return ts.createSourceFile(
    file,
    readFileSync(new URL(`../app/${file}`, import.meta.url), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}
const writer = componentSource('writer.tsx');
const manager = componentSource('manager.tsx');

function findNode(
  source: ts.SourceFile,
  predicate: (node: ts.Node) => boolean,
) {
  let found: ts.Node | undefined;
  function visit(node: ts.Node) {
    if (found) return;
    if (predicate(node)) found = node;
    else ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(found, 'production handler must exist');
  return found.getText(source);
}

function compile(source: string, bindings: Record<string, unknown>) {
  const javascript = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  bindings = { errorMessage, ...bindings };
  return compileFunction(
    javascript,
    Object.keys(bindings),
  )(...Object.values(bindings));
}

function writerHandlers(bindings: Record<string, unknown>) {
  const names = ['openVersions', 'moveToDraft', 'restoreHistory'];
  const functions = names.map((name) =>
    findNode(
      writer,
      (node) => ts.isFunctionDeclaration(node) && node.name?.text === name,
    ),
  );
  return compile(`${functions.join('\n')}\nreturn { ${names.join(',')} };`, {
    transition: createDraftTransition(),
    publishing: false,
    uploading: false,
    opening: false,
    conflict: null,
    setConflict() {},
    user: {},
    dirtyRef: { current: false },
    pending: { current: null },
    setSwitching() {},
    setDraft() {},
    setDirty() {},
    setLibrary() {},
    window: { history: { replaceState() {} } },
    ...bindings,
  }) as {
    openVersions(): Promise<void>;
    moveToDraft(
      loadNext: () => Promise<{ id: string; revision: number }>,
    ): Promise<boolean>;
    restoreHistory(): Promise<void>;
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function recoveryFixture() {
  const items = new Map<string, string>();
  const storage: Storage = {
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
  const effect = findNode(
    writer,
    (node) =>
      ts.isCallExpression(node) &&
      node.expression.getText(writer) === 'useEffect' &&
      node.getText(writer).includes('recoveryStore.current.write(draft)'),
  );
  const names = ['save', 'moveToDraft', 'restoreDraft', 'saveConflictCopy'];
  const functions = names.map((name) =>
    findNode(
      writer,
      (node) => ts.isFunctionDeclaration(node) && node.name?.text === name,
    ),
  );
  const key = findNode(
    writer,
    (node) =>
      ts.isVariableStatement(node) &&
      node.getText(writer).startsWith('const contentKey ='),
  );
  const source = `${key}
    let conflict = null;
    function setConflict(value) { conflict = value; }
    ${functions.join('\n')}
    function edit(draft) { ${effect} }
    return { edit, save, restoreDraft, saveConflictCopy };`;
  const id = crypto.randomUUID();
  const saves: LocalDraft[] = [];
  function tab(
    body: string,
    offline = false,
    reply?: (draft: LocalDraft) => unknown,
  ) {
    const latest = {
      current: {
        id,
        revision: 3,
        title: '原文',
        body,
        collection: 'D-Orginals',
        metadata: '',
      } as LocalDraft,
    };
    const handlers = compile(source, {
      latest,
      recoveryStore: { current: createRecoveryStore(storage, 'alice') },
      localCopy: { current: null },
      restoring: { current: null },
      dirtyRef: { current: Boolean(body) },
      pending: { current: null },
      transition: createDraftTransition(),
      historyRequest: { current: 0 },
      user: { id: 'alice' },
      publishing: false,
      uploading: false,
      switching: false,
      dirty: true,
      error: '',
      setTimeout() {},
      useEffect: (run: () => void) => run(),
      setSwitching() {},
      setVersionHistory() {},
      setRestoreVersion() {},
      setVersionsOpen() {},
      setLibrary() {},
      setSaving() {},
      setDirty() {},
      setDraft() {},
      setDrafts() {},
      setRecoveries() {},
      setNotice() {},
      setError() {},
      setLocalWarning() {},
      updateRecoveryWarning() {},
      window: { history: { replaceState() {} } },
      independentDraft,
      RequestError,
      opening: false,
      api: async (path: string, method: string, draft: LocalDraft) => {
        assert.deepEqual([path, method], ['drafts', 'POST']);
        if (offline) throw new Error('offline');
        if (reply) return reply(draft);
        saves.push(draft);
        return { revision: draft.revision + 1 };
      },
    }) as {
      edit(draft: LocalDraft): void;
      save(): Promise<LocalDraft>;
      restoreDraft(item: Recovery): Promise<void>;
      saveConflictCopy(): Promise<void>;
    };
    if (body) handlers.edit(latest.current);
    return { ...handlers, latest };
  }
  return { tab, storage, items, saves, id };
}

void test('writer effects preserve tab A after a failed save while tab B saves, and recover A to a separate cloud draft', async () => {
  const { tab, storage, items, saves, id } = recoveryFixture();
  const offline = tab('A 断网编写', true);
  await assert.rejects(offline.save(), /offline/);
  await tab('B 云端编辑').save();
  const [copy] = createRecoveryStore(storage, 'alice').list();
  assert.equal(items.size, 1);
  assert.equal(copy.draft.body, 'A 断网编写');
  const reopened = tab('');
  await reopened.restoreDraft(copy);
  reopened.edit(reopened.latest.current);
  assert.equal(
    items.size,
    2,
    'the source stays available until the new private copy is saved',
  );
  await reopened.save();
  assert.equal(items.size, 0);
  assert.equal(saves[0].body, 'B 云端编辑');
  assert.equal(saves[1].body, 'A 断网编写');
  assert.equal(saves[1].revision, 0);
  assert.notEqual(saves[1].id, id);
});

void test('save conflicts can fork current edits without overwriting the original or clearing another tab', async () => {
  const { tab, storage, id } = recoveryFixture();
  tab('另一个窗口的修改');
  const requests: LocalDraft[] = [];
  const current = tab('未同步的修改', false, (draft) => {
    requests.push(draft);
    if (draft.id === id) throw new RequestError(409, '版本冲突');
    if (requests.length === 2) throw new Error('断网');
    if (requests.length === 3) return { revision: 2 };
    return { revision: 1, filename: 'copy.md' };
  });
  const copies = () => createRecoveryStore(storage, 'alice').list();
  await current.saveConflictCopy();
  assert.equal(requests.length, 0, 'no conflict means no copy');
  await assert.rejects(current.save(), /版本冲突/);
  current.latest.current = {
    ...current.latest.current,
    body: '最后的编辑\n![原图](../assets/old.png)',
    source_path: 'docs/D-Orginals/old.md',
    filename: 'old.md',
    base_sha: 'prior version',
  };
  current.edit(current.latest.current);
  for (let i = 0; i < 2; i++) {
    await current.saveConflictCopy();
    assert.equal(current.latest.current.id, id);
    assert.equal(copies().length, 2);
  }
  await current.saveConflictCopy();
  const copy = current.latest.current;
  assert.notEqual(copy.id, id);
  assert.equal(copy.revision, 1);
  assert.equal(copy.filename, 'copy.md');
  assert.equal(copy.source_path, undefined);
  assert.equal(copy.base_sha, undefined);
  assert.match(copy.body, /^最后的编辑\n!\[原图\]\(https:\/\//);
  assert.equal(requests.filter((row) => row.id === id).length, 1);
  assert.ok(
    requests
      .slice(1)
      .every((row) => !row.revision && !row.filename && !row.source_path),
  );
  assert.deepEqual(
    copies().map((item) => item.draft.body),
    ['另一个窗口的修改'],
  );
});

void test('a transient failure does not allow bypassing the current draft save', async () => {
  const { tab, storage, id } = recoveryFixture();
  let calls = 0;
  const current = tab('暂未同步', false, () => {
    calls++;
    throw new RequestError(503, '服务不可用');
  });
  await assert.rejects(current.save(), /服务不可用/);
  await current.saveConflictCopy();
  assert.equal(calls, 1);
  assert.equal(current.latest.current.id, id);
  assert.equal(createRecoveryStore(storage, 'alice').list().length, 1);
});

void test('an empty, stale or mismatched save receipt never acknowledges browser recovery', async () => {
  for (const result of [
    {},
    { revision: 3 },
    { revision: 5 },
    { revision: '4' },
  ]) {
    const { tab, storage } = recoveryFixture();
    const current = tab('未确认的内容', false, () => result);
    await assert.rejects(current.save(), /保存版本/);
    assert.equal(current.latest.current.revision, 3);
    assert.equal(
      createRecoveryStore(storage, 'alice').list()[0].draft.body,
      '未确认的内容',
    );
  }
});

void test('a delayed save must not discard text typed before its acknowledgement', async () => {
  const { tab, storage } = recoveryFixture();
  const receipt = deferred<{ revision: number }>();
  const current = tab('第一版', false, () => receipt.promise);
  const saving = current.save();
  current.latest.current = {
    ...current.latest.current,
    body: '刚刚输入的正文',
  };
  current.edit(current.latest.current);
  receipt.resolve({ revision: 4 });
  await saving;
  assert.equal(current.latest.current.revision, 4);
  assert.equal(current.latest.current.body, '刚刚输入的正文');
  assert.equal(
    createRecoveryStore(storage, 'alice').list()[0].draft.body,
    '刚刚输入的正文',
  );
});

void test('editor rejects malformed successful responses, different draft IDs and invalid image links', async (t) => {
  const id = crypto.randomUUID();
  const draft = {
    id,
    revision: 1,
    title: '草稿',
    body: '正文',
    metadata: '',
    collection: 'D-Orginals',
  };
  let reply = new Response();
  t.mock.method(globalThis, 'fetch', async () => reply);
  for (const payload of [
    '<html>login</html>',
    'null',
    '[]',
    '{}',
    JSON.stringify({ ...draft, id: crypto.randomUUID() }),
  ]) {
    reply = new Response(payload);
    await assert.rejects(api(`drafts/${id}`), /不完整/);
  }
  reply = Response.json(draft);
  assert.deepEqual(await api(`drafts/${id}`), draft);
  for (const row of [null, {}, { ...draft, title: {} }]) {
    reply = Response.json({
      drafts: [row],
      publications: [],
      credentialReady: true,
      connection: null,
    });
    await assert.rejects(api('state'), /不完整/);
    reply = Response.json({ articles: [row] });
    await assert.rejects(api('articles'), /不完整/);
  }
  const partial = {
    articles: [{ path: 'docs/B-Notes/test.md', index_error: '未完成' }],
  };
  reply = Response.json(partial);
  assert.deepEqual(await api('article-details', 'POST', {}), partial);
  reply = Response.json({ error: '请先登录' }, { status: 401 });
  await assert.rejects(api('state'), /请先登录/);
  reply = Response.json({ url: 'https://example.test/private.png' });
  await assert.rejects(uploadImage(new File(['demo'], 'test.png')), /图片地址/);
  reply = Response.json({ url: `/api/media/${id}.png` });
  assert.equal(
    await uploadImage(new File(['demo'], 'test.png')),
    `/api/media/${id}.png`,
  );
});

void test('editing a restored copy before its first save keeps the unsaved original recoverable', async () => {
  const { tab, storage, saves } = recoveryFixture();
  tab('尚未进云端历史的文字', true);
  const [copy] = createRecoveryStore(storage, 'alice').list();
  const reopened = tab('');
  await reopened.restoreDraft(copy);
  reopened.edit(reopened.latest.current);
  reopened.latest.current = {
    ...reopened.latest.current,
    body: '只留下这一句',
  };
  reopened.edit(reopened.latest.current);
  await reopened.save();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].body, '只留下这一句');
  assert.deepEqual(createRecoveryStore(storage, 'alice').list(), [copy]);
});

void test('the publish handler refuses an outdated report or any blocking error', async () => {
  const handler = findNode(
    writer,
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'publish',
  );
  for (const [revision, errors] of [
    [1, []],
    [2, ['缺图']],
    [2, []],
  ] as const) {
    const calls: string[] = [];
    const run = compile(`${handler}\nreturn publish;`, {
      latest: { current: { id: 'A', revision: 2 } },
      dirtyRef: { current: false },
      preflight: { id: 'A', revision, report: { errors } },
      publishing: false,
      transition: createDraftTransition(),
      labels: {},
      setPreflight() {},
      setError() {},
      setPublishing() {},
      setJobs() {},
      setNotice() {},
      api: async (path: string) => {
        calls.push(path);
        return {};
      },
    }) as () => Promise<void>;
    await run();
    assert.deepEqual(
      calls,
      revision === 2 && !errors.length ? ['publish', 'drafts/A'] : [],
    );
  }
});

function historyFixture(api: (...args: unknown[]) => Promise<unknown>) {
  const latest = { current: { id: 'A', revision: 3 } };
  const state = { open: false, error: '', history: null as unknown };
  const bindings = {
    latest,
    historyRequest: { current: 0 },
    versionHistory: { draftId: 'A', versions: [{ revision: 1 }] },
    restoreVersion: 1,
    setPanelBusy() {},
    setError(value: string) {
      state.error = value;
    },
    save: async () => ({ ...latest.current }),
    api,
    setVersionHistory(value: unknown) {
      state.history = value;
    },
    setRestoreVersion() {},
    setVersionsOpen(value: boolean) {
      state.open = value;
    },
    setNotice() {},
    reload: async () => {},
  };
  return { latest, state, bindings, handlers: writerHandlers(bindings) };
}

void test('history responses are discarded after switching, including switching back to the original draft', async () => {
  for (const switchBack of [false, true]) {
    const response = deferred<{ versions: { revision: number }[] }>();
    const fixture = historyFixture(async () => response.promise);
    const opening = fixture.handlers.openVersions();
    await Promise.resolve();
    await fixture.handlers.moveToDraft(async () => ({ id: 'B', revision: 4 }));
    if (switchBack)
      await fixture.handlers.moveToDraft(async () => ({
        id: 'A',
        revision: 3,
      }));
    response.resolve({ versions: [{ revision: 1 }] });
    await opening;
    assert.equal(fixture.state.open, false);
    assert.equal(fixture.state.history, null);
  }
});

void test('history stays bound to its draft and stale restore actions never reach the API', async () => {
  const requests: unknown[][] = [];
  const fixture = historyFixture(async (...args) => {
    requests.push(args);
    return { versions: [{ revision: 1 }] };
  });
  await fixture.handlers.openVersions();
  assert.equal(fixture.state.open, true);
  assert.deepEqual(fixture.state.history, {
    draftId: 'A',
    versions: [{ revision: 1 }],
  });
  await fixture.handlers.moveToDraft(async () => ({ id: 'B', revision: 4 }));
  await fixture.handlers.restoreHistory();
  assert.deepEqual(requests, [['drafts/A/history']]);
  assert.equal(fixture.state.open, false);
});

void test('history restoration saves current edits before restoring the captured draft with its latest revision', async () => {
  const requests: unknown[][] = [];
  const fixture = historyFixture(async (...args) => {
    requests.push(args);
    return { id: 'A', revision: 5 };
  });
  const save = deferred<{ id: string; revision: number }>();
  const handlers = writerHandlers({
    ...fixture.bindings,
    dirtyRef: { current: true },
    save: async () => {
      const result = await save.promise;
      fixture.latest.current = result;
      return result;
    },
  });
  const restoring = handlers.restoreHistory();
  await Promise.resolve();
  assert.deepEqual(requests, []);
  assert.equal(
    await handlers.moveToDraft(async () => ({ id: 'B', revision: 4 })),
    false,
  );
  save.resolve({ id: 'A', revision: 4 });
  await restoring;
  assert.deepEqual(requests, [
    ['restore-version', 'POST', { id: 'A', version: 1, revision: 4 }],
  ]);
  assert.deepEqual(fixture.latest.current, { id: 'A', revision: 5 });
});

void test('errors from an obsolete history request do not overwrite the current draft status', async () => {
  const response = deferred<never>();
  const fixture = historyFixture(async () => response.promise);
  const opening = fixture.handlers.openVersions();
  await Promise.resolve();
  await fixture.handlers.moveToDraft(async () => ({ id: 'B', revision: 4 }));
  response.reject(new Error('obsolete request failed'));
  await opening;
  assert.equal(fixture.state.error, '');
});

void test('manager rotates publication checks across effect restarts while earlier jobs remain pending', async () => {
  const effect = findNode(
    manager,
    (node) =>
      ts.isCallExpression(node) &&
      node.expression.getText(manager) === 'useEffect' &&
      node.getText(manager).includes('needsPublicationCheck(job.state)'),
  );
  let jobs = Array.from({ length: 6 }, (_, index) => ({
    id: String(index + 1),
    state: 'cancelled',
  }));
  const pollOffset = { current: 0 };
  const pollLock = { current: false };
  const batches: string[][] = [];
  for (let render = 0; render < 3; render++) {
    let tick!: () => Promise<void>;
    const requests: string[] = [];
    compile(`${effect};`, {
      useEffect: (callback: () => void) => callback(),
      user: {},
      jobs,
      pollOffset,
      pollLock,
      mounted: { current: true },
      needsPublicationCheck: (state: string) =>
        !['live', 'failed', 'superseded'].includes(state),
      api: async (path: string) => {
        const id = path.split('/').pop()!;
        requests.push(id);
        return jobs.find((job) => job.id === id);
      },
      setJobs: (update: (previous: typeof jobs) => typeof jobs) => {
        jobs = update(jobs);
      },
      setInterval: (callback: () => Promise<void>) => {
        tick = callback;
        return 1;
      },
      clearInterval() {},
    });
    await tick();
    batches.push(requests);
  }
  assert.deepEqual(batches, [
    ['1', '2', '3', '4'],
    ['5', '6', '1', '2'],
    ['3', '4', '5', '6'],
  ]);
});

void test('studio queries match all terms across fields regardless of width, case or invisible separators', () => {
  const match = queryMatcher('  读书  Ｇｉｔ   git ');
  assert.equal(match('读\u200b书计划', 'Git'), true);
  assert.equal(match('GIT 工具'), false);
  assert.equal(queryMatcher(' \t ')(''), true);
});

void test('preview recovery never reloads while saving fails, newer edits exist or the active draft changes', async () => {
  const handler = findNode(
    writer,
    (node) =>
      ts.isFunctionDeclaration(node) && node.name?.text === 'reloadPreview',
  );
  const calls: string[] = [];
  const latest = { current: { id: 'original' } };
  const dirtyRef = { current: true };
  const compileReload = (save: () => Promise<{ id: string }>) =>
    compile(`${handler}\nreturn reloadPreview;`, {
      latest,
      dirtyRef,
      save,
      pending: { current: null },
      transition: { busy: false },
      user: {},
      opening: false,
      publishing: false,
      uploading: false,
      conflict: null,
      setError(message: string) {
        calls.push(message);
      },
      window: {
        history: {
          replaceState(_state: unknown, _name: string, url: string) {
            calls.push(url);
          },
        },
        location: {
          reload() {
            calls.push('reload');
          },
        },
      },
    }) as () => Promise<void>;
  await compileReload(async () => {
    throw new Error('保存失败');
  })();
  const reload = compileReload(async () => ({ id: 'original' }));
  await reload();
  dirtyRef.current = false;
  latest.current.id = 'changed';
  await reload();
  assert.deepEqual(calls, ['保存失败']);
  latest.current.id = 'original';
  await reload();
  assert.deepEqual(calls, [
    '保存失败',
    '/write?draft=original#preview',
    'reload',
  ]);
});
