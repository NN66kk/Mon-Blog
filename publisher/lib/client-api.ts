import { IMAGE_NAME, UUID } from './management';
import { validCollection } from './content';

export function errorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return '操作未完成，请稍后重试。';
}

export type StudioState<Draft, Job> = {
  drafts: Draft[];
  publications: Job[];
  connection: { login: string } | null;
  credentialReady: boolean;
};

const invalid = '服务返回的数据不完整，请稍后重试。';

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function responseObject(result: Response) {
  const payload: unknown = await result.json().catch(() => null);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    throw new Error(invalid);
  const body = payload as Record<string, unknown>;
  if (!result.ok)
    throw new RequestError(result.status, errorMessage(body.error));
  return body;
}

const listFields: Record<string, string[]> = {
  state: ['drafts', 'publications'],
  articles: ['articles'],
  'article-details': ['articles'],
  'article-history': ['versions'],
  'blog-assets': ['assets'],
  templates: ['templates'],
  media: ['media'],
  trash: ['articles', 'drafts'],
  backup: ['drafts'],
  'publish-check': ['errors', 'warnings', 'topics'],
};

export async function api<T = unknown>(
  path: string,
  method = 'GET',
  data?: unknown,
): Promise<T> {
  const result = await fetch(`/api/${path}`, {
    method,
    redirect: 'error',
    cache: 'no-store',
    ...(data === undefined || method === 'GET' || method === 'HEAD'
      ? {}
      : data instanceof FormData
        ? { body: data }
        : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          }),
  });
  const body = await responseObject(result);
  const route = path.split('?')[0];
  const lists = route.endsWith('/history') ? ['versions'] : listFields[route];
  if (lists?.some((key) => !Array.isArray(body[key]))) throw new Error(invalid);

  // A successful HTTP status alone must never replace an editor snapshot.
  if (
    /^drafts\/[^/]+$/.test(path) ||
    ['import', 'restore-version', 'article-version'].includes(path)
  ) {
    const expected = path.startsWith('drafts/')
      ? path.slice(7)
      : path === 'restore-version'
        ? (data as { id: string }).id
        : null;
    if (
      typeof body.id !== 'string' ||
      !UUID.test(body.id) ||
      (expected && body.id !== expected) ||
      typeof body.title !== 'string' ||
      typeof body.body !== 'string' ||
      typeof body.metadata !== 'string' ||
      typeof body.collection !== 'string' ||
      !validCollection(body.collection) ||
      !Number.isSafeInteger(body.revision) ||
      Number(body.revision) < 1
    )
      throw new Error(invalid);
  }
  if (route === 'state') {
    const state = body;
    const drafts = state.drafts as Record<string, unknown>[];
    const jobs = state.publications as Record<string, unknown>[];
    if (
      typeof state.credentialReady !== 'boolean' ||
      (state.connection !== null &&
        typeof (state.connection as { login?: unknown })?.login !== 'string') ||
      drafts.some(
        (draft) =>
          !draft ||
          typeof draft.id !== 'string' ||
          !UUID.test(draft.id) ||
          typeof draft.title !== 'string' ||
          typeof draft.collection !== 'string' ||
          !validCollection(draft.collection) ||
          !Number.isSafeInteger(draft.revision) ||
          typeof draft.updated_at !== 'string',
      ) ||
      jobs.some(
        (job) =>
          !job || typeof job.id !== 'string' || typeof job.state !== 'string',
      )
    )
      throw new Error(invalid);
  }
  if (route === 'articles' || route === 'article-details') {
    const articles = body.articles as Record<string, unknown>[];
    if (
      articles.some(
        (item) =>
          !item ||
          typeof item.path !== 'string' ||
          (!(
            route === 'article-details' && typeof item.index_error === 'string'
          ) &&
            (typeof item.title !== 'string' ||
              !Array.isArray(item.tags) ||
              !item.tags.every((tag) => typeof tag === 'string') ||
              typeof item.indexed !== 'boolean' ||
              typeof item.sha !== 'string' ||
              (item.published_at != null &&
                typeof item.published_at !== 'string'))),
      )
    )
      throw new Error(invalid);
  }
  if (
    route === 'drafts' &&
    method === 'POST' &&
    !Number.isSafeInteger(body.revision)
  )
    throw new Error(invalid);
  if (
    (route === 'publish' ||
      route === 'article-operation' ||
      route.startsWith('publication/')) &&
    (typeof body.id !== 'string' || typeof body.state !== 'string')
  )
    throw new Error(invalid);
  return body as T;
}

export async function uploadImage(file: File) {
  const form = new FormData();
  form.append('file', file);
  const { url } = await api<{ url: unknown }>('upload', 'POST', form);
  const prefix = '/api/media/';
  if (
    typeof url !== 'string' ||
    !url.startsWith(prefix) ||
    !IMAGE_NAME.test(url.slice(prefix.length))
  )
    throw new Error('未收到有效的图片地址，请在图片库中确认上传结果。');
  return url;
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
const normalize = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200b\u200c\u200d]/g, '')
    .trim();

export function queryMatcher(query: string) {
  const words = [...new Set(normalize(query).split(/\s+/).filter(Boolean))];
  return (...fields: string[]) => {
    if (!words.length) return true;
    const text = normalize(fields.join(' '));
    return words.every((word) => text.includes(word));
  };
}
export function jobLabel(job: { state: string; action?: string }) {
  if (job.state === 'live')
    return job.action === 'delete'
      ? '已下线'
      : job.action === 'restore'
        ? '已恢复上线'
        : '已上线';
  return (
    (
      {
        preparing: '准备提交',
        verifying: '确认提交中',
        submitted: '等待部署',
        building: '部署中',
        built: '部署完成，核对页面中',
        failed: '操作未完成',
        cancelled: '构建已替代，核对中',
        superseded: '已由后续版本完成',
      } as Record<string, string>
    )[job.state] || job.state
  );
}
