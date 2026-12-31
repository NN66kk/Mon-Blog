import type { DraftInput } from './draft-store';
import { validCollection } from './content';
import { portableImages } from './management';

export type LocalDraft = DraftInput & {
  source_path?: string | null;
  filename?: string | null;
  base_sha?: string | null;
};
// A copy is always a new private document. Never carry through a live
// article path, publication baseline, or filename when recovering edits.
export function independentDraft(source: LocalDraft): LocalDraft {
  return {
    id: crypto.randomUUID(),
    revision: 0,
    title: source.title,
    collection: source.collection,
    metadata: source.metadata,
    body: portableImages(source.body, source.source_path),
  };
}

export type Recovery = {
  draft: LocalDraft;
  key: string;
  raw: string;
  savedAt: number;
};

// A fresh page ID is intentional. Browsers may copy sessionStorage when a
// tab is duplicated. Neither tab may clear the other's unconfirmed edits.
export function createRecoveryStore(storage: Storage, owner: string | null) {
  const prefix = `mon-writer-recovery-v2:${JSON.stringify(owner)}:`;
  const page = crypto.randomUUID();
  const legacy = `mon-writer-recovery:${owner || 'local'}`;
  const keyFor = (id: string) => `${prefix}${id}:${page}`;

  function list() {
    const results: Recovery[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || (key !== legacy && !key.startsWith(prefix))) continue;
      const raw = storage.getItem(key);
      if (!raw) continue;
      try {
        const data = JSON.parse(raw);
        const draft = key === legacy ? data : data.draft;
        if (
          !draft ||
          !/^[a-f0-9-]{36}$/.test(draft.id) ||
          !validCollection(draft.collection) ||
          !Number.isInteger(draft.revision) ||
          ![draft.title, draft.metadata, draft.body].every(
            (x) => typeof x === 'string',
          )
        )
          continue;
        results.push({ key, raw, draft, savedAt: Number(data.savedAt) || 0 });
      } catch {
        // A malformed legacy item must not hide any other recoverable draft.
      }
    }
    return results.sort((a, b) => b.savedAt - a.savedAt);
  }

  function write(draft: LocalDraft) {
    const item = { draft, savedAt: Date.now() };
    const key = keyFor(draft.id);
    const raw = JSON.stringify(item);
    storage.setItem(key, raw);
    return { ...item, key, raw };
  }

  function acknowledge(item: Recovery) {
    if (item.key !== legacy && !item.key.startsWith(prefix)) return false;
    if (storage.getItem(item.key) !== item.raw) return false;
    storage.removeItem(item.key);
    return true;
  }
  return { list, write, acknowledge };
}
