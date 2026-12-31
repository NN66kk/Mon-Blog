import { REPO, validPath } from './content';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function github(token: string, request: typeof fetch = fetch) {
  return async function call(
    path: string,
    method = 'GET',
    body?: unknown,
  ): Promise<unknown> {
    const response = await request(`https://api.github.com${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Mon-Blog-Publisher',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      if (response.status === 403 || response.status === 429) {
        const detail = (await response.json().catch(() => null)) as {
          message?: string;
        } | null;
        const message =
          typeof detail?.message === 'string' ? detail.message : '';
        if (
          response.status === 429 ||
          response.headers.get('x-ratelimit-remaining') === '0' ||
          response.headers.has('retry-after') ||
          /rate limit|abuse detection/i.test(message)
        ) {
          throw new ApiError(
            response.status,
            'GitHub 请求达到频率限制，请暂停操作，稍后再试。草稿已保留。',
          );
        }
        if (/resource not accessible|permission|read.only/i.test(message)) {
          throw new ApiError(
            403,
            path.includes('/actions/')
              ? 'GitHub 令牌缺少 Actions 的 Read-only 权限，暂时无法查询部署状态。'
              : 'GitHub 令牌不能执行此操作。请将仓库范围设为 Mon-Blog，并将 Contents 设为 Read and write，然后保存令牌设置。',
          );
        }
      }
      const messages: Record<number, string> = {
        401: 'GitHub 授权已过期，请重新连接。',
        403: 'GitHub 权限不足或请求受限，请检查仓库授权。',
        404: 'GitHub 中没有找到目标内容。',
        409: '仓库已有新修改，请重新载入后发布。',
        422: '仓库版本已变化或分支受到保护，请重新载入后发布。',
        429: 'GitHub 请求过于频繁，请稍后重试。',
      };
      throw new ApiError(
        response.status,
        messages[response.status] ||
          `GitHub 暂时不可用（${response.status}），草稿已保留。`,
      );
    }
    return response.status === 204 ? null : response.json();
  };
}

export type GitCall = ReturnType<typeof github>;
export type GitAsset = { path: string } & (
  | { base64: string }
  | { sha: string }
);
type TreeChange = { path: string; mode: '100644'; type: 'blob' } & (
  | { content: string }
  | { sha: string | null }
);
type TreeEntry = { type: string; path: string; sha: string; size?: number };
export type GitFile = {
  type: string;
  content: string;
  encoding: string;
  size: number;
};
type ArticleInput = {
  path: string;
  baseSha: string | null;
  markdown: string;
  title: string;
  release: string;
  assets: GitAsset[];
};

function invalidResponse() {
  return new ApiError(502, 'GitHub 返回的数据不完整，请稍后重试。');
}

export function gitObject<T extends object = Record<string, unknown>>(
  value: unknown,
) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw invalidResponse();
  return value as T;
}

function requireSha(value: unknown) {
  const { sha } = gitObject(value);
  if (typeof sha !== 'string' || !sha.trim()) throw invalidResponse();
  return sha;
}

export async function readRepositoryTree(call: GitCall) {
  const tree = gitObject(
    await call(`/repos/${REPO}/git/trees/main?recursive=1`),
  );
  if (tree.truncated)
    throw new ApiError(502, '仓库目录超出读取范围，请联系管理员。');
  if (!Array.isArray(tree.tree)) throw invalidResponse();
  for (const item of tree.tree) {
    const entry = gitObject(item);
    if (
      typeof entry.type !== 'string' ||
      typeof entry.path !== 'string' ||
      !entry.path
    )
      throw invalidResponse();
    if (entry.type === 'blob') requireSha(entry);
  }
  return tree.tree as TreeEntry[];
}

export async function readArticle(call: GitCall, path: string, ref = 'main') {
  if (!validPath(path)) throw new ApiError(400, '不能编辑此路径。');
  const file = await call(
    `/repos/${REPO}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`,
  );
  // A malformed success must not be treated as a missing article by the
  // optimistic write check. Only a real 404 can confirm a free path.
  requireSha(file);
  return file as GitFile & { sha: string };
}

async function headCommit(call: GitCall) {
  const head = gitObject(await call(`/repos/${REPO}/git/ref/heads/main`));
  return requireSha(head.object);
}

async function writeCommit(
  call: GitCall,
  parent: string,
  changes: TreeChange[],
  message: string,
  beforeAdvance: (sha: string) => Promise<void>,
) {
  const commit = gitObject(await call(`/repos/${REPO}/git/commits/${parent}`));
  const tree = gitObject(
    await call(`/repos/${REPO}/git/trees`, 'POST', {
      base_tree: requireSha(commit.tree),
      tree: changes,
    }),
  );
  const sha = requireSha(
    await call(`/repos/${REPO}/git/commits`, 'POST', {
      message,
      tree: requireSha(tree),
      parents: [parent],
    }),
  );
  await beforeAdvance(sha);
  await call(`/repos/${REPO}/git/refs/heads/main`, 'PATCH', {
    sha,
    force: false,
  });
  const blob = Array.isArray(tree.tree)
    ? tree.tree.find((item) => item?.path === changes[0].path)
    : undefined;
  return {
    commitSha: sha,
    blobSha: typeof blob?.sha === 'string' ? (blob.sha as string) : undefined,
  };
}

// A deletion is a normal non-forced commit; callers persist a recovery copy first.
export async function removeArticle(
  call: GitCall,
  path: string,
  expectedSha: string,
  title: string,
  release: string,
  beforeAdvance: (sha: string) => Promise<void>,
) {
  if (!validPath(path)) throw new ApiError(400, '文章路径无效。');
  const parent = await headCommit(call);
  const current = await readArticle(call, path, parent);
  if (current.sha !== expectedSha)
    throw new ApiError(409, '文章已被修改，请同步文章列表后重新确认删除。');
  const result = await writeCommit(
    call,
    parent,
    [{ path, mode: '100644', type: 'blob', sha: null }],
    `Unpublish: ${title.replace(/[\r\n]/g, ' ').slice(0, 100)}\n\nPublisher-Release: ${release}`,
    beforeAdvance,
  );
  return result.commitSha;
}

export async function commitArticle(
  call: GitCall,
  input: ArticleInput,
  beforeAdvance: (sha: string) => Promise<void>,
) {
  if (!validPath(input.path)) throw new ApiError(400, '文章路径无效。');
  const parent = await headCommit(call);
  let current: string | null = null;
  try {
    current = (await readArticle(call, input.path, parent)).sha;
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
  if (current !== input.baseSha)
    throw new ApiError(
      409,
      '这篇文章已在其他地方修改。当前草稿已保留，请重新导入最新文章再合并。',
    );
  const tree: TreeChange[] = [
    { path: input.path, mode: '100644', type: 'blob', content: input.markdown },
  ];
  for (const asset of input.assets) {
    if (
      !/^docs\/assets\/publisher\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(png|jpg|webp|gif)$/.test(
        asset.path,
      )
    )
      throw new ApiError(400, '图片路径无效。');
    const blob =
      'sha' in asset
        ? asset
        : await call(`/repos/${REPO}/git/blobs`, 'POST', {
            content: asset.base64,
            encoding: 'base64',
          });
    tree.push({
      path: asset.path,
      mode: '100644',
      type: 'blob',
      sha: requireSha(blob),
    });
  }
  return writeCommit(
    call,
    parent,
    tree,
    `Publish: ${input.title.replace(/[\r\n]/g, ' ').slice(0, 100)}\n\nPublisher-Release: ${input.release}`,
    beforeAdvance,
  );
}
