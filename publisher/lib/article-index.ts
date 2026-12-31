import { articleUrl, REPO } from './content';
import {
  ApiError,
  gitObject,
  readRepositoryTree,
  type GitFile,
  type GitCall,
} from './github';
import { managedPath, metadataForArticle } from './management';

type ArticleReference = { path: string; sha: string };
type ArticleMetadata = ReturnType<typeof metadataForArticle>;
type ArticleCacheRecord = {
  id: string;
  owner: string;
  path: string;
  sha: string;
  title: string;
  tags: string;
  description: string;
  published_at: string | null;
  updated_at: string | null;
  synced_at: string;
};
type IndexDependencies = {
  db: Pick<D1Database, 'prepare'>;
  getAccount: (owner: string) => Promise<GitCall>;
};
type IndexResult =
  | { ok: true; metadata: ArticleMetadata }
  | { ok: false; reason: 'blob' | 'metadata' };

// Keep GitHub traffic bounded consistently for both web and MCP callers. A
// failed remote/DB request still rejects; only known content errors are partial.
async function inBatches<T>(
  articles: ArticleReference[],
  task: (article: ArticleReference) => Promise<T>,
) {
  const result: T[] = [];
  for (let start = 0; start < articles.length; start += 4) {
    result.push(
      ...(await Promise.all(articles.slice(start, start + 4).map(task))),
    );
  }
  return result;
}

export function createArticleIndex({ db, getAccount }: IndexDependencies) {
  // Read a whole request in one query. Invalid legacy tag data invalidates
  // only its own row and will be repaired by the next ordinary refresh.
  async function readCache(owner: string, paths?: string[]) {
    const sql = 'SELECT * FROM article_cache WHERE owner=?';
    const statement = paths
      ? db
          .prepare(sql + ' AND path IN (SELECT value FROM json_each(?))')
          .bind(owner, JSON.stringify(paths))
      : db.prepare(sql).bind(owner);
    const cached = await statement.all<ArticleCacheRecord>();
    const cache = new Map<
      string,
      Omit<ArticleCacheRecord, 'tags'> & { tags: string[] }
    >();
    for (const row of cached.results) {
      let tags: unknown;
      try {
        tags = JSON.parse(row.tags);
      } catch {
        continue;
      }
      if (Array.isArray(tags) && tags.every((tag) => typeof tag === 'string'))
        cache.set(row.path, { ...row, tags });
    }
    return cache;
  }

  async function readCatalog(owner: string) {
    const call = await getAccount(owner);
    const [tree, cache] = await Promise.all([
      readRepositoryTree(call),
      readCache(owner),
    ]);
    const articles = tree.filter(
      (item) => item.type === 'blob' && managedPath(item.path),
    );
    return {
      call,
      articles,
      cache,
    };
  }

  async function list(owner: string, collection?: string) {
    const { articles, cache } = await readCatalog(owner);
    return articles
      .filter((item) => !collection || item.path.split('/')[1] === collection)
      .map((item) => {
        const row = cache.get(item.path);
        return {
          ...metadataForArticle(item.path, ''),
          ...(row
            ? {
                title: row.title,
                tags: row.tags,
                description: row.description,
                published_at: row.published_at,
                updated_at: row.updated_at,
              }
            : {}),
          sha: item.sha,
          indexed: row?.sha === item.sha,
        };
      });
  }

  async function indexArticle(
    owner: string,
    call: GitCall,
    item: ArticleReference,
    requireContent: boolean,
  ): Promise<IndexResult> {
    const remote = gitObject<GitFile>(
      await call(`/repos/${REPO}/git/blobs/${item.sha}`),
    );
    // Web's existing empty-blob behavior differs from MCP: preserve it while
    // sharing all actual parsing and cache writes.
    if (
      remote.encoding !== 'base64' ||
      remote.size > 1000000 ||
      (requireContent && !remote.content)
    )
      return { ok: false, reason: 'blob' };
    let metadata: ArticleMetadata;
    try {
      metadata = metadataForArticle(
        item.path,
        Buffer.from(remote.content, 'base64').toString('utf8'),
      );
    } catch {
      return { ok: false, reason: 'metadata' };
    }
    await cacheMetadata(owner, item, metadata);
    return { ok: true, metadata };
  }

  async function cacheMetadata(
    owner: string,
    item: ArticleReference,
    metadata: ArticleMetadata,
  ) {
    await db
      .prepare(
        'INSERT INTO article_cache (id,owner,path,sha,title,tags,description,published_at,updated_at,synced_at) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,path) DO UPDATE SET sha=excluded.sha,title=excluded.title,tags=excluded.tags,description=excluded.description,published_at=excluded.published_at,updated_at=excluded.updated_at,synced_at=excluded.synced_at',
      )
      .bind(
        crypto.randomUUID(),
        owner,
        item.path,
        item.sha,
        metadata.title,
        JSON.stringify(metadata.tags),
        metadata.description,
        metadata.published_at,
        metadata.updated_at,
        new Date().toISOString(),
      )
      .run();
  }

  // Do not turn a successful commit into a failed publication if cache
  // storage is unavailable. list() checks the blob SHA and refresh() retries.
  async function committed(
    owner: string,
    path: string,
    sha: string,
    markdown: string,
  ) {
    try {
      await cacheMetadata(
        owner,
        { path, sha },
        metadataForArticle(path, markdown),
      );
    } catch {
      return false;
    }
    return true;
  }

  async function details(owner: string, articles: ArticleReference[]) {
    if (
      !Array.isArray(articles) ||
      articles.length > 12 ||
      articles.some(
        (item) =>
          !managedPath(item?.path) ||
          typeof item.sha !== 'string' ||
          !/^[a-f0-9]{40}$/.test(item.sha),
      )
    )
      throw new ApiError(400, '文章同步参数无效。');
    const call = await getAccount(owner);
    if (!articles.length) return [];
    const cache = await readCache(
      owner,
      articles.map((item) => item.path),
    );
    return inBatches(articles, async (item) => {
      const row = cache.get(item.path);
      if (row?.sha === item.sha) {
        // Preserve the web endpoint's full cached-row response shape.
        return {
          ...row,
          collection: item.path.split('/')[1],
          url: articleUrl(item.path),
          indexed: true,
        };
      }
      const result = await indexArticle(owner, call, item, false);
      if (!result.ok)
        return {
          path: item.path,
          index_error:
            result.reason === 'blob'
              ? '文章过大，暂未索引。'
              : '文章信息格式有误，可在 GitHub 修正。',
        };
      return { ...result.metadata, sha: item.sha, indexed: true };
    });
  }

  async function refresh(owner: string, options: { limit?: number } = {}) {
    const limit = options.limit ?? 12;
    if (!Number.isInteger(limit) || limit < 1 || limit > 12)
      throw new ApiError(400, '每次可同步 1 至 12 篇文章。');
    const { call, articles, cache } = await readCatalog(owner);
    const pending = articles.filter(
      (item) => cache.get(item.path)?.sha !== item.sha,
    );
    const errors: { path: string; error: string }[] = [];
    let indexed = 0;
    await inBatches(pending.slice(0, limit), async (item) => {
      const result = await indexArticle(owner, call, item, true);
      if (!result.ok)
        errors.push({
          path: item.path,
          error:
            result.reason === 'blob'
              ? '文章过大或格式无效，暂未索引。'
              : '文章信息中的 YAML 格式有误，暂未索引。',
        });
      else indexed++;
    });
    const remaining = pending.length - indexed;
    return { indexed, remaining, complete: remaining === 0, errors };
  }

  return { list, details, refresh, committed };
}
