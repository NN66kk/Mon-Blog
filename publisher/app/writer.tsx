'use client';

import {
  Component,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowUpRight,
  Bold,
  BookOpen,
  Check,
  Cloud,
  Code2,
  Download,
  FileText,
  ImagePlus,
  Link2,
  LoaderCircle,
  Menu,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  X,
  History,
  Images,
  ArrowLeft,
  LayoutTemplate,
  Eye,
} from 'lucide-react';
import { DocumentLink, PreviewImage } from '@/components/studio-elements';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { BLOG, COLLECTIONS, REPO } from '@/lib/content';
import { createDraftTransition } from '@/lib/draft-transition';
import {
  createRecoveryStore,
  independentDraft,
  type Recovery,
} from '@/lib/draft-recovery';
import { UUID } from '@/lib/management';
import type { PublishCheck } from '@/lib/publish-check';
import { DraftHints, PublishReport } from './publish-report';
import { needsPublicationCheck } from '@/lib/publication';
import {
  editorMetadata,
  exportMarkdown,
  updateMetadata,
  inspectMetadata,
  metadataProblem,
  normalizeYamlInput,
} from '@/lib/editor-content';
import {
  BUILTIN_TEMPLATES,
  COLLECTION_TAGS,
  dateForInput,
  materializeTemplate,
  standardArticle,
  syncHeading,
  type ArticleTemplate,
} from '@/lib/article-templates';
import {
  api,
  download,
  errorMessage,
  jobLabel,
  queryMatcher,
  RequestError,
  uploadImage,
  type StudioState,
} from '@/lib/client-api';
import { draftBackup } from '@/lib/backup';

type Draft = {
  id: string;
  title: string;
  collection: string;
  body: string;
  metadata: string;
  revision: number;
  updated_at?: string;
  source_path?: string | null;
  filename?: string | null;
  base_sha?: string | null;
};
type Job = {
  id: string;
  state: string;
  url: string;
  error?: string;
  created_at: string;
  draft_id: string;
  revision: number;
  action?: string;
};
const labels: Record<string, string> = {
  preparing: '准备发布',
  verifying: '正在确认提交',
  submitted: '已提交，等待构建',
  building: '博客正在构建',
  built: '构建完成，等待上线',
  live: '文章已上线',
  failed: '发布未完成',
  cancelled: '构建已替代，等待上线',
  superseded: '较新版本已上线',
};
const fresh = (): Draft => ({
  id: crypto.randomUUID(),
  collection: 'D-Orginals',
  ...standardArticle(),
  revision: 0,
});
const contentKey = (d: Draft) =>
  JSON.stringify([d.id, d.title, d.collection, d.body, d.metadata]);
type DraftSummary = Pick<
  Draft,
  'id' | 'title' | 'collection' | 'revision' | 'updated_at' | 'source_path'
>;
type DraftReceipt = Pick<Draft, 'revision' | 'updated_at' | 'filename'>;

// Isolate both module loads and Markdown rendering from the active draft.
type PreviewRenderer = typeof import('@/components/markdown-preview').default;
class InstantPreview extends Component<{
  body: string;
  path: string;
  onReload?: () => void;
  disabled: boolean;
  onBack: () => void;
}> {
  state: { failed: boolean; Renderer: PreviewRenderer | null } = {
    failed: false,
    Renderer: null,
  };

  componentDidMount() {
    this.load();
  }

  load() {
    void import('@/components/markdown-preview').then(
      ({ default: Renderer }) => this.setState({ Renderer, failed: false }),
      () => this.setState({ failed: true }),
    );
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    const { failed, Renderer } = this.state;
    if (failed)
      return (
        <div className="recovery-banner" role="alert">
          <span>即时预览暂时不可用，正文仍可编辑。</span>
          <Button variant="outline" onClick={this.props.onBack}>
            返回写作
          </Button>
          {this.props.onReload && (
            <Button
              variant="outline"
              disabled={this.props.disabled}
              onClick={this.props.onReload}
            >
              保存并重新加载
            </Button>
          )}
        </div>
      );
    return Renderer ? (
      <Renderer body={this.props.body} path={this.props.path} />
    ) : (
      <output>正在加载即时预览…</output>
    );
  }
}

export default function Writer({
  user,
}: {
  user: { name: string; id: string } | null;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({
    id: '',
    title: '',
    collection: 'D-Orginals',
    body: '',
    metadata: '',
    revision: 0,
  }));
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [connected, setConnected] = useState(false);
  const [keyReady, setKeyReady] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [preflight, setPreflight] = useState<{
    id: string;
    revision: number;
    report: PublishCheck;
  } | null>(null);
  const [switching, setSwitching] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [mode, setMode] = useState('write');
  const [fieldsExpanded, setFieldsExpanded] = useState(false);
  const [finalPreviewOpen, setFinalPreviewOpen] = useState(false);
  const [previewExporting, setPreviewExporting] = useState(false);
  const [previewFilename, setPreviewFilename] = useState('');
  const [previewMessage, setPreviewMessage] = useState('');
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templates, setTemplates] =
    useState<ArticleTemplate[]>(BUILTIN_TEMPLATES);
  const [selectedTemplate, setSelectedTemplate] = useState(
    BUILTIN_TEMPLATES[0].path,
  );
  const [templateBusy, setTemplateBusy] = useState(false);
  const [templateMessage, setTemplateMessage] = useState(
    '当前为随写作室保存的博客模板。连接博客后可同步最新版本。',
  );
  const [query, setQuery] = useState('');
  const [library, setLibrary] = useState(false);
  const [settings, setSettings] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [articles, setArticles] = useState<{ path: string; title: string }[]>(
    [],
  );
  const [importQuery, setImportQuery] = useState('');
  const [importLoading, setImportLoading] = useState(false);
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<{
    id: string;
    reason: string;
  } | null>(null);
  const [recoveries, setRecoveries] = useState<Recovery[]>([]);
  const [localWarning, setLocalWarning] = useState(false);
  const recoveryStore = useRef<ReturnType<typeof createRecoveryStore> | null>(
    null,
  );
  const localCopy = useRef<Recovery | null>(null);
  const restoring = useRef<{
    id: string;
    initialContent: string;
    item: Recovery;
  } | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versionHistory, setVersionHistory] = useState<{
    draftId: string;
    versions: {
      revision: number;
      title: string;
      created_at: string;
      characters: number;
    }[];
  } | null>(null);
  const [restoreVersion, setRestoreVersion] = useState<number | null>(null);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [mediaItems, setMediaItems] = useState<
    { name: string; filename: string; url: string; archived_at?: string }[]
  >([]);
  const [mediaCursor, setMediaCursor] = useState<string | null>(null);
  const [panelBusy, setPanelBusy] = useState(false);
  const [opening, setOpening] = useState(true);
  const editor = useRef<HTMLTextAreaElement>(null);
  const libraryTrigger = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const latest = useRef(draft);
  const pending = useRef<Promise<Draft> | null>(null);
  const pollOffset = useRef(0);
  const historyRequest = useRef(0);
  const [transition] = useState(() => createDraftTransition<Draft>());
  const pollLock = useRef(false);
  const uploadingRef = useRef(false);
  const dirtyRef = useRef(false);
  function change(update: Partial<Draft>) {
    if (transition.busy || opening) return;
    latest.current = { ...latest.current, ...update };
    dirtyRef.current = true;
    setDraft(latest.current);
    setDirty(true);
    setError('');
  }
  async function reload() {
    const state = await api<StudioState<DraftSummary, Job>>('state');
    setDrafts(state.drafts);
    setJobs(state.publications);
    setConnected(Boolean(state.connection));
    setKeyReady(state.credentialReady);
    return state;
  }
  const ownerId = user?.id;
  useEffect(() => {
    let active = true;
    // Generate the date and ID in the browser only. Skip the abandoned
    // mount when React replays setup during development.
    queueMicrotask(() => {
      if (!active) return;
      latest.current = fresh();
      setDraft(latest.current);
      try {
        recoveryStore.current = createRecoveryStore(
          localStorage,
          ownerId ?? null,
        );
        setRecoveries(recoveryStore.current.list());
      } catch {
        recoveryStore.current = null;
        setLocalWarning(true);
      }
      if (!ownerId) {
        setOpening(false);
        return;
      }
      void reload()
        .then(async () => {
          if (!active) return;
          const id = new URLSearchParams(window.location.search).get('draft');
          if (id && UUID.test(id)) {
            const saved = await api<Draft>(`drafts/${id}`);
            if (active && !dirtyRef.current) {
              latest.current = saved;
              setDraft(saved);
              if (window.location.hash === '#preview') setMode('preview');
            }
          }
        })
        .catch((e) => {
          if (active) setError(errorMessage(e));
        })
        .finally(() => {
          if (active) setOpening(false);
        });
    });
    return () => {
      active = false;
    };
  }, [ownerId]);
  useEffect(() => {
    // A second tab may still be editing a copy visible at startup. Drop
    // stale entries as soon as that tab changes or confirms its snapshot.
    function onStorage(event: StorageEvent) {
      if (!event.key?.startsWith('mon-writer-recovery')) return;
      setRecoveries((items) =>
        items.some((item) => item.key === event.key)
          ? items.filter((item) => item.key !== event.key)
          : items,
      );
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  async function openVersions() {
    const draftId = latest.current.id;
    const request = ++historyRequest.current;
    const isCurrent = () =>
      request === historyRequest.current && latest.current.id === draftId;
    setPanelBusy(true);
    setError('');
    try {
      const saved = await save();
      if (!isCurrent() || saved.id !== draftId) return;
      const result = await api<
        Pick<NonNullable<typeof versionHistory>, 'versions'>
      >(`drafts/${draftId}/history`);
      if (!isCurrent()) return;
      setVersionHistory({ draftId, versions: result.versions });
      setRestoreVersion(null);
      setVersionsOpen(true);
    } catch (error) {
      if (isCurrent()) setError(errorMessage(error));
    } finally {
      setPanelBusy(false);
    }
  }
  async function browseMedia(more = false) {
    setPanelBusy(true);
    setError('');
    try {
      const result = await api<{
        media: typeof mediaItems;
        cursor: string | null;
      }>(
        `media${more && mediaCursor ? `?cursor=${encodeURIComponent(mediaCursor)}` : ''}`,
      );
      setMediaItems((items) =>
        more ? [...items, ...result.media] : result.media,
      );
      setMediaCursor(result.cursor);
      setMediaOpen(true);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPanelBusy(false);
    }
  }
  async function backupCurrent() {
    setPanelBusy(true);
    setError('');
    try {
      const snapshot = { ...latest.current };
      const blob = await draftBackup([snapshot], fetch, setNotice);
      download(blob, `${snapshot.title || '草稿'}-含图片.zip`);
      setNotice('文章和私有图片已打包下载。');
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPanelBusy(false);
    }
  }

  async function exportFinalPreview() {
    if (opening || switching || uploading || publishing || previewExporting)
      return;
    const snapshot = { ...latest.current };
    const problem = metadataProblem(snapshot.metadata);
    if (!snapshot.id || problem) {
      setPreviewMessage(problem || '编辑器正在准备，请稍后重试。');
      return;
    }
    setPreviewExporting(true);
    setPreviewFilename('');
    setPreviewMessage('正在导出当前编辑内容…');
    try {
      const blob = await draftBackup([snapshot], fetch, setPreviewMessage);
      const filename = `mon-preview-${snapshot.id}.zip`;
      download(blob, filename);
      setPreviewFilename(filename);
      setPreviewMessage(
        `已下载“${snapshot.title || '未命名文章'}”的编辑内容和私有图片，包括点击导出时尚未保存的修改。`,
      );
    } catch (error) {
      setPreviewMessage(errorMessage(error));
    } finally {
      setPreviewExporting(false);
    }
  }

  async function save(force = false): Promise<Draft> {
    if (!user) throw new Error('请先登录，即可将草稿保存到云端。');
    if (pending.current) {
      await pending.current;
      if (dirtyRef.current) return save();
      return latest.current;
    }
    const snapshot = { ...latest.current };
    if (!snapshot.id) throw new Error('编辑器正在准备，请稍后重试。');
    if (
      !dirtyRef.current &&
      snapshot.revision > 0 &&
      (snapshot.filename || snapshot.source_path) &&
      !force
    )
      return snapshot;
    setError('');
    setSaving(true);
    const work = api<DraftReceipt>('drafts', 'POST', snapshot).then(
      (result) => {
        if (result.revision !== snapshot.revision + 1)
          throw new Error('没有收到正确的保存版本，请核对草稿后再试。');
        const saved = {
          ...snapshot,
          revision: result.revision,
          updated_at: result.updated_at,
          filename: result.filename,
        };
        if (latest.current.id === snapshot.id) {
          setConflict(null);
          const savedContent = contentKey(snapshot);
          const same = contentKey(latest.current) === savedContent;
          latest.current = {
            ...latest.current,
            revision: result.revision,
            updated_at: result.updated_at,
            filename: result.filename,
          };
          setDraft(latest.current);
          try {
            window.history.replaceState(
              null,
              '',
              `/write?draft=${snapshot.id}`,
            );
          } catch {
            setNotice('草稿已保存，当前地址无法更新。可从草稿箱重新打开。');
          }
          setDirty(!same);
          dirtyRef.current = !same;
          try {
            if (same && localCopy.current?.draft.id === snapshot.id) {
              recoveryStore.current?.acknowledge(localCopy.current);
              localCopy.current = null;
            }
            if (restoring.current?.id === snapshot.id) {
              // Edits before the first autosave are not in cloud history yet.
              // Only retire the source if the original content itself was saved.
              if (restoring.current.initialContent === savedContent) {
                recoveryStore.current?.acknowledge(restoring.current.item);
              }
              restoring.current = null;
            }
          } catch {
            setLocalWarning(true);
          }
        }
        setDrafts((items) => [
          saved,
          ...items.filter((d) => d.id !== snapshot.id),
        ]);
        return saved;
      },
    );
    pending.current = work;
    try {
      return await work;
    } catch (error) {
      if (
        error instanceof RequestError &&
        error.status === 409 &&
        latest.current.id === snapshot.id
      )
        setConflict({ id: snapshot.id, reason: error.message });
      throw error;
    } finally {
      pending.current = null;
      setSaving(false);
    }
  }
  // Browsers can cache a failed module request for this document's lifetime.
  // Only reload after the exact active revision has been acknowledged.
  async function reloadPreview() {
    if (
      !user ||
      transition.busy ||
      opening ||
      publishing ||
      uploading ||
      conflict
    )
      return;
    try {
      const saved = await save();
      if (
        latest.current.id !== saved.id ||
        dirtyRef.current ||
        pending.current ||
        transition.busy
      )
        return;
      window.history.replaceState(null, '', `/write?draft=${saved.id}#preview`);
      window.location.reload();
    } catch (error) {
      setError(errorMessage(error));
    }
  }
  async function moveToDraft(
    loadNext: () => Promise<Draft>,
    mode: 'open' | 'recover' | 'save-copy' = 'open',
  ) {
    if (opening || publishing || uploading) return;
    const recovered = mode === 'recover';
    if (
      mode === 'save-copy' &&
      (!user || pending.current || conflict?.id !== latest.current.id)
    )
      return;
    try {
      return await transition.run({
        onBusyChange: setSwitching,
        saveCurrent: async () => {
          // Only an explicit conflict copy may bypass saving the old ID.
          // loadNext must save the new ID before we can leave the editor.
          if (mode === 'save-copy') return;
          if ((dirtyRef.current || pending.current) && user) await save();
          if (
            dirtyRef.current &&
            !user &&
            (latest.current.body ||
              latest.current.title ||
              latest.current.metadata)
          ) {
            throw new Error('请先导出当前文章，或登录保存后再切换。');
          }
        },
        loadNext,
        activate: (loaded) => {
          historyRequest.current++;
          setVersionHistory(null);
          setRestoreVersion(null);
          setVersionsOpen(false);
          latest.current = loaded;
          setDraft(loaded);
          setDirty(recovered);
          dirtyRef.current = recovered;
          setLibrary(false);
          setError('');
          setConflict(null);
          try {
            window.history.replaceState(
              null,
              '',
              loaded.revision ? `/write?draft=${loaded.id}` : '/write',
            );
          } catch {
            setNotice('当前地址无法更新，请从草稿箱重新打开已保存的文章。');
          }
        },
      });
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  async function switchDraft(next?: DraftSummary) {
    await moveToDraft(() =>
      next ? api<Draft>(`drafts/${next.id}`) : Promise.resolve(fresh()),
    );
  }
  async function restoreHistory() {
    const draftId = versionHistory?.draftId;
    const version = restoreVersion;
    if (!draftId || version === null || latest.current.id !== draftId) return;
    const restored = await moveToDraft(() =>
      api<Draft>('restore-version', 'POST', {
        id: draftId,
        version,
        revision: latest.current.revision,
      }),
    );
    if (restored) {
      setNotice('历史内容已恢复为新的草稿版本。');
      await reload();
    }
  }
  async function restoreDraft(item: Recovery) {
    const recovered = independentDraft(item.draft);
    const restored = await moveToDraft(async () => recovered, 'recover');
    if (restored) {
      const id = recovered.id;
      restoring.current = {
        id,
        item,
        initialContent: contentKey(latest.current),
      };
      setRecoveries((items) => items.filter((entry) => entry !== item));
      setNotice(
        '已恢复为独立草稿，原稿不变。更新旧文时请将修改合并到原编辑稿。',
      );
    }
  }
  async function saveConflictCopy() {
    const original = latest.current;
    const moved = await moveToDraft(async () => {
      const copy = independentDraft(original);
      const receipt = await api<DraftReceipt>('drafts', 'POST', copy);
      if (receipt.revision !== 1)
        throw new Error('没有收到正确的副本版本，请先核对草稿箱。');
      return {
        ...copy,
        revision: 1,
        filename: receipt.filename,
        updated_at: receipt.updated_at,
      };
    }, 'save-copy');
    if (!moved) return;
    const saved = latest.current;
    setDrafts((items) => [
      saved,
      ...items.filter((item) => item.id !== saved.id),
    ]);
    try {
      const previous = localCopy.current;
      if (previous && contentKey(previous.draft) === contentKey(original))
        recoveryStore.current?.acknowledge(previous);
      localCopy.current = null;
    } catch {
      setLocalWarning(true);
    }
    setNotice('当前修改已另存为新草稿。原稿保留，可从草稿箱打开核对。');
  }
  function insert(before: string, after = '') {
    const element = editor.current;
    const start = element?.selectionStart ?? latest.current.body.length;
    const end = element?.selectionEnd ?? start;
    const text = latest.current.body;
    change({
      body:
        text.slice(0, start) +
        before +
        text.slice(start, end) +
        after +
        text.slice(end),
    });
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + before.length, end + before.length);
    });
  }
  async function upload(file: File) {
    if (transition.busy || publishing || opening || uploadingRef.current)
      return;
    if (!user) {
      setError('请先登录再上传图片。');
      return;
    }
    uploadingRef.current = true;
    setUploading(true);
    setError('');
    const selectedDraft = latest.current.id;
    try {
      let prepared = file;
      if (file.type !== 'image/gif' && file.size > 1024 * 1024) {
        try {
          const bitmap = await createImageBitmap(file);
          const scale = Math.min(
            1,
            2200 / Math.max(bitmap.width, bitmap.height),
          );
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(bitmap.width * scale);
          canvas.height = Math.round(bitmap.height * scale);
          canvas
            .getContext('2d')!
            .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          bitmap.close();
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/webp', 0.86),
          );
          if (blob && blob.size < file.size)
            prepared = new File([blob], 'image.webp', { type: 'image/webp' });
        } catch {
          /* The server will validate the original image. */
        }
      }
      const url = await uploadImage(prepared);
      if (latest.current.id !== selectedDraft)
        throw new Error('图片已上传，但文章已切换，请回到原草稿重新插入。');
      insert(
        `\n![${file.name.replace(/[[\]\\\r\n]/g, '').replace(/\.[^.]+$/, '')}](${url})\n`,
      );
      setNotice('图片已插入，发布前仅自己可见。');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  }
  function setMeta(field: string, value: string) {
    try {
      change({
        metadata: updateMetadata(latest.current.metadata, field, value),
      });
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  function setTitle(title: string) {
    try {
      change({
        title,
        metadata: updateMetadata(latest.current.metadata, 'title', title),
        body: syncHeading(latest.current.body, latest.current.title, title),
      });
    } catch (error) {
      setError(errorMessage(error));
    }
  }
  function setYaml(value: string) {
    const source = normalizeYamlInput(value);
    const update: Partial<Draft> = { metadata: source };
    const { data, problem } = inspectMetadata(source);
    if (!problem && Object.hasOwn(data, 'title')) {
      update.title = typeof data.title === 'string' ? data.title : '';
      update.body = syncHeading(
        latest.current.body,
        latest.current.title,
        update.title,
      );
    }
    change(update);
  }
  function setCollection(value: string) {
    try {
      const current = latest.current;
      const tags = editorMetadata(current.metadata).tags;
      const nextTags =
        tags === COLLECTION_TAGS[current.collection]
          ? COLLECTION_TAGS[value]
          : tags;
      change({
        collection: value,
        ...(tags !== nextTags
          ? { metadata: updateMetadata(current.metadata, 'tags', nextTags) }
          : {}),
      });
    } catch (error) {
      setError(errorMessage(error));
    }
  }
  async function syncTemplates() {
    setTemplateBusy(true);
    try {
      const result = await api<{ templates: ArticleTemplate[] }>('templates');
      setTemplates(result.templates);
      setSelectedTemplate(result.templates[0]?.path || '');
      setTemplateMessage(
        result.templates.length
          ? '已同步博客仓库中的模板。'
          : '仓库模板目录暂时没有 Markdown 文件。',
      );
    } catch (error) {
      setTemplateMessage(
        `同步未完成：${errorMessage(error)} 当前模板仍可使用。`,
      );
    } finally {
      setTemplateBusy(false);
    }
  }
  async function applyTemplate(template: ArticleTemplate) {
    try {
      if (template.kind === 'snippet') {
        insert(`\n\n${template.source}\n`);
        setMode('write');
        setTemplatesOpen(false);
        setNotice('模板片段已插入正文。');
      } else {
        const content = materializeTemplate(
          template,
          latest.current.collection,
        );
        const next = {
          ...fresh(),
          collection: latest.current.collection,
          ...content,
        };
        const moved = await moveToDraft(async () => next, 'recover');
        if (moved) {
          setTemplatesOpen(false);
          setMode('write');
          setNotice('已按模板新建草稿。');
        }
      }
    } catch (error) {
      setTemplateMessage(errorMessage(error));
    }
  }
  const {
    metadata,
    fields,
    problem: yamlError,
  } = useMemo(() => inspectMetadata(draft.metadata), [draft.metadata]);
  const inputDate = dateForInput(fields.date);
  const articleFilename = draft.source_path?.split('/').pop() || draft.filename;
  const activeTemplate = templates.find(
    (item) => item.path === selectedTemplate,
  );
  const templatePreview = useMemo(() => {
    if (activeTemplate?.kind === 'article') {
      try {
        return exportMarkdown(
          materializeTemplate(activeTemplate, draft.collection),
        );
      } catch {
        // Keep the original source visible when the template needs correction.
      }
    }
    return activeTemplate?.source || '';
  }, [activeTemplate, draft.collection]);
  async function preparePublish() {
    if (transition.busy || publishing) return;
    const problem = metadataProblem(latest.current.metadata);
    if (problem) {
      setError(problem);
      setMode('yaml');
      return;
    }
    if (!connected) {
      setSettings(true);
      return;
    }
    setPublishing(true);
    setChecking(true);
    setError('');
    try {
      const retry = jobs.some(
        (j) =>
          j.draft_id === latest.current.id &&
          j.revision === latest.current.revision &&
          ['failed', 'cancelled'].includes(j.state),
      );
      const saved = await save(retry);
      const payload = { id: saved.id, revision: saved.revision };
      const report = await api<PublishCheck>('publish-check', 'POST', payload);
      setPreflight({ ...payload, report });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setChecking(false);
      setPublishing(false);
    }
  }
  async function publish() {
    if (
      !preflight ||
      preflight.report.errors.length ||
      transition.busy ||
      publishing
    )
      return;
    const { id, revision } = preflight;
    setPreflight(null);
    if (
      dirtyRef.current ||
      latest.current.id !== id ||
      latest.current.revision !== revision
    ) {
      setError('草稿已变化，请重新检查后发布。');
      return;
    }
    setPublishing(true);
    setError('');
    try {
      const job = await api<Job>('publish', 'POST', { id, revision });
      setJobs((items) => [job, ...items.filter((j) => j.id !== job.id)]);
      setNotice(labels[job.state] || '发布任务已创建');
      const updated = await api<Draft>(`drafts/${id}`);
      if (latest.current.id === updated.id) {
        latest.current = {
          ...latest.current,
          source_path: updated.source_path,
          base_sha: updated.base_sha,
          filename: updated.filename,
        };
        setDraft(latest.current);
      }
      if (job.error) setError(job.error);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPublishing(false);
    }
  }
  async function checkJobs() {
    if (pollLock.current) return;
    const waiting = jobs.filter((j) => needsPublicationCheck(j.state));
    if (!waiting.length) return;
    const start = pollOffset.current % waiting.length;
    const active = [...waiting.slice(start), ...waiting.slice(0, start)].slice(
      0,
      5,
    );
    pollOffset.current = start + active.length;
    pollLock.current = true;
    try {
      const updates = await Promise.all(
        active.map((j) => api<Job>(`publication/${j.id}`).catch(() => j)),
      );
      setJobs((items) =>
        items.map((j) => {
          const index = active.indexOf(j);
          return index >= 0 && updates[index]?.id === j.id ? updates[index] : j;
        }),
      );
    } finally {
      pollLock.current = false;
    }
  }
  async function connect() {
    setConnecting(true);
    setError('');
    try {
      await api('connection', 'POST', { token });
      setToken('');
      setConnected(true);
      setSettings(false);
      setNotice('博客已连接，可以发布文章了。');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setConnecting(false);
    }
  }
  async function openImport() {
    setLibrary(false);
    if (!connected) {
      setSettings(true);
      return;
    }
    setImportOpen(true);
    setImportLoading(true);
    try {
      setArticles(
        (await api<{ articles: typeof articles }>('articles')).articles,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setImportLoading(false);
    }
  }
  async function importArticle(path: string) {
    if (transition.busy) return;
    setImportLoading(true);
    try {
      const imported = await moveToDraft(() =>
        api<Draft>('import', 'POST', { path }),
      );
      if (imported) {
        setImportOpen(false);
        await reload();
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setImportLoading(false);
    }
  }
  function exportArticle() {
    const blob = new Blob([exportMarkdown(draft)], {
      type: 'text/markdown;charset=utf-8',
    });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = articleFilename || '未保存草稿.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setNotice(
      draft.body.includes('/api/media/')
        ? '已导出 Markdown。文件包含图片引用，未包含上传的图片附件。'
        : '已导出 Markdown。',
    );
  }
  const updateRecoveryWarning = useEffectEvent((warning: boolean) => {
    if (warning !== localWarning) setLocalWarning(warning);
  });
  const saveFromEffect = useEffectEvent((manual: boolean) => {
    if (!user || opening || publishing || switching || transition.busy) return;
    if (!manual && conflict) return;
    void save()
      .then(() => {
        if (manual) setNotice('草稿已保存。');
      })
      .catch((e) => setError(errorMessage(e)));
  });
  const pollJobs = useEffectEvent(() => {
    void checkJobs();
  });
  useEffect(() => {
    if (dirty && draft.id) {
      try {
        if (recoveryStore.current) {
          localCopy.current = recoveryStore.current.write(draft);
          queueMicrotask(() => updateRecoveryWarning(false));
        }
      } catch {
        queueMicrotask(() => updateRecoveryWarning(true));
      }
    }
    if (
      !dirty ||
      !user ||
      !draft.id ||
      publishing ||
      switching ||
      error ||
      conflict
    )
      return;
    const timer = setTimeout(() => {
      saveFromEffect(false);
    }, 1400);
    return () => clearTimeout(timer);
  }, [draft, dirty, publishing, switching, error, conflict, user]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current || pending.current) {
        event.preventDefault();
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  useEffect(() => {
    if (!user || !jobs.some((j) => needsPublicationCheck(j.state))) return;
    const timer = setInterval(() => {
      pollJobs();
    }, 12000);
    return () => clearInterval(timer);
  }, [jobs, user]);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 721px)');
    const closeOnDesktop = () => {
      if (desktop.matches) setLibrary(false);
    };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveFromEffect(true);
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  const activeJob = jobs.find((j) => j.draft_id === draft.id);
  const collection = COLLECTIONS.find((c) => c.id === draft.collection)!;
  const visibleDrafts = useMemo(() => {
    const match = queryMatcher(query);
    return drafts.filter((draft) => match(draft.title));
  }, [drafts, query]);

  const libraryContents = (
    <>
      <div className="library-heading">
        <span>
          <BookOpen size={18} />
          我的文章
        </span>
        <Button
          className="mobile-close"
          variant="ghost"
          size="icon"
          onClick={() => setLibrary(false)}
          aria-label="关闭文章列表"
        >
          <X />
        </Button>
      </div>
      <DocumentLink className="writer-back-link" href="/">
        <ArrowLeft size={16} />
        返回文章管理
      </DocumentLink>
      <Button
        className="new-draft"
        onClick={() => switchDraft()}
        disabled={opening || publishing || uploading || switching}
      >
        <Plus size={19} />
        写一篇新文章
      </Button>
      <div className="search-box">
        <Search size={17} />
        <Input
          aria-label="搜索草稿"
          placeholder="找一篇草稿…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="list-label">
        <span>草稿箱</span>
        <span>{drafts.length}</span>
      </div>
      <div className="draft-list">
        {visibleDrafts.length ? (
          visibleDrafts.map((item) => (
            <button
              className={`draft-card ${item.id === draft.id ? 'selected' : ''}`}
              key={item.id}
              onClick={() => switchDraft(item)}
              disabled={opening || publishing || uploading || switching}
            >
              <span className="draft-category">
                <FileText size={14} />
                {COLLECTIONS.find((c) => c.id === item.collection)?.name}
              </span>
              <strong>{item.title || '未命名文章'}</strong>
              <span className="draft-date">
                {item.source_path ? '编辑稿' : '草稿'}
                <span>·</span>
                {item.updated_at
                  ? new Date(item.updated_at).toLocaleDateString('zh-CN')
                  : '刚刚'}
              </span>
            </button>
          ))
        ) : (
          <div className="empty-drafts">
            <span className="empty-icon">
              <FileText size={25} />
            </span>
            <p>{query ? '没有找到这篇草稿' : '还没有草稿'}</p>
            <small>
              {user
                ? '写下的每一段，都会保存在这里。'
                : '登录后，在另一台设备接着写。'}
            </small>
          </div>
        )}
      </div>
      <Button
        variant="outline"
        className="import-button"
        onClick={openImport}
        disabled={opening || publishing || uploading || switching}
      >
        <BookOpen size={17} />
        从博客打开文章
        <ArrowUpRight size={15} />
      </Button>
      <div className="account-row">
        <span className="avatar">Mon</span>
        <div>
          <strong>{user ? '私人写作空间' : '本地试写'}</strong>
          <small>{user ? user.name : '登录开启云端保存'}</small>
        </div>
        {user ? (
          <DocumentLink href="/signout-with-chatgpt?return_to=/" target="_top">
            退出
          </DocumentLink>
        ) : (
          <DocumentLink href="/signin-with-chatgpt?return_to=/" target="_top">
            登录
          </DocumentLink>
        )}
      </div>
    </>
  );

  return (
    <div className="writer-app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-seal" aria-hidden="true">
            文
          </span>
          <div>
            <strong>Mon 的写作室</strong>
            <span>我的数字花园</span>
          </div>
        </div>
        <div className="top-actions">
          <a className="blog-link" href={BLOG} target="_blank" rel="noreferrer">
            去博客看看 <ArrowUpRight size={16} />
          </a>
          <Button
            variant="outline"
            className="connection-button"
            onClick={() => setSettings(true)}
          >
            <span className={`connection-dot ${connected ? 'on' : ''}`} />
            {connected ? '博客已连接' : '连接我的博客'}
          </Button>
        </div>
      </header>
      <div className="workspace">
        <aside className="library">{libraryContents}</aside>
        <Sheet open={library} onOpenChange={setLibrary}>
          <SheetContent
            className="library-sheet"
            side="left"
            showCloseButton={false}
            finalFocus={settings || importOpen ? false : libraryTrigger}
          >
            <SheetTitle className="sr-only">我的文章</SheetTitle>
            {libraryContents}
          </SheetContent>
        </Sheet>
        <main className="writing-space">
          <div className="editor-topline">
            <div className="document-location">
              <Button
                ref={libraryTrigger}
                className="mobile-menu"
                variant="ghost"
                size="icon"
                onClick={() => setLibrary(true)}
                aria-label="打开文章列表"
              >
                <Menu />
              </Button>
              <span className="location-parent">草稿箱</span>
              <span className="location-separator">/</span>
              <h1>{draft.title || '未命名草稿'}</h1>
            </div>
            <div className="editor-actions">
              <Button
                variant="outline"
                aria-label="最终页面预览"
                onClick={() => {
                  if (!previewExporting) {
                    setPreviewFilename('');
                    setPreviewMessage('');
                  }
                  setFinalPreviewOpen(true);
                }}
                disabled={opening || switching || publishing || uploading}
              >
                <Eye size={17} />
                <span>
                  <span className="optional-label">最终</span>页面预览
                </span>
              </Button>
              <Button
                variant="outline"
                onClick={() => setTemplatesOpen(true)}
                disabled={opening || switching || publishing}
              >
                <LayoutTemplate size={17} />
                模板
              </Button>
              <Button
                variant="ghost"
                title="草稿历史版本"
                aria-label="草稿历史版本"
                disabled={
                  !user || opening || panelBusy || switching || publishing
                }
                onClick={() => void openVersions()}
              >
                <History size={17} />
                历史
              </Button>
              <Button
                variant="outline"
                className="writer-settings-button"
                onClick={() => setInspectorOpen(true)}
              >
                <Settings2 size={17} />
                文章设置
              </Button>
              <Button
                variant="ghost"
                disabled={opening || switching}
                onClick={exportArticle}
                title="导出 Markdown"
              >
                <Download size={17} />
                导出
              </Button>
              <Button
                className="publish-button"
                onClick={preparePublish}
                disabled={
                  publishing ||
                  switching ||
                  uploading ||
                  opening ||
                  Boolean(conflict) ||
                  !draft.title.trim() ||
                  !draft.body.trim() ||
                  Boolean(yamlError) ||
                  !user
                }
              >
                {publishing ? (
                  <LoaderCircle className="spin" />
                ) : (
                  <Send size={17} />
                )}
                {checking ? '检查中…' : publishing ? '发布中…' : '发布文章'}
              </Button>
            </div>
          </div>
          {!user && (
            <div className="login-banner">
              <span>登录后，草稿会自动同步到其他设备。</span>
              <DocumentLink
                href="/signin-with-chatgpt?return_to=/"
                target="_top"
              >
                使用 ChatGPT 登录 <ArrowUpRight size={16} />
              </DocumentLink>
            </div>
          )}
          {localWarning && (
            <div className="message error" role="alert">
              本机恢复副本不可用。请确认云端保存状态，离开前可先导出 Markdown。
            </div>
          )}
          {recoveries.length > 0 && (
            <div className="recovery-banner">
              <details className="local-copies">
                <summary>本机有 {recoveries.length} 份未确认保存的内容</summary>
                <p>
                  可能包括其他标签页正在编辑的内容。恢复会新建私人草稿，原稿保留。
                </p>
                {recoveries.map((item) => (
                  <div key={item.key}>
                    <span>
                      {item.draft.title || '未命名文章'} ·{' '}
                      {item.draft.body.length} 字
                      {item.savedAt > 0 &&
                        ' · ' + new Date(item.savedAt).toLocaleString('zh-CN')}
                    </span>
                    <Button
                      variant="outline"
                      onClick={() => void restoreDraft(item)}
                      disabled={opening || publishing || uploading || switching}
                    >
                      恢复为副本
                    </Button>
                  </div>
                ))}
              </details>
              <Button variant="ghost" onClick={() => setRecoveries([])}>
                稍后
              </Button>
            </div>
          )}
          {conflict?.id === draft.id && (
            <div className="recovery-banner" role="alert">
              <span>{conflict.reason} 可另存当前修改，原稿会保留。</span>
              <Button
                variant="outline"
                disabled={
                  !user || saving || switching || uploading || publishing
                }
                onClick={() => void saveConflictCopy()}
              >
                另存为新草稿
              </Button>
            </div>
          )}
          {error && error !== conflict?.reason && (
            <div className="message error" role="alert">
              {error}
              <button onClick={() => setError('')} aria-label="关闭提示">
                <X size={17} />
              </button>
            </div>
          )}
          {notice && !error && (
            <output className="message">
              {notice}
              <button onClick={() => setNotice('')} aria-label="关闭提示">
                <X size={17} />
              </button>
            </output>
          )}
          <div className="editor-layout">
            <section className="manuscript" aria-label="文章编辑区">
              <div className="paper-heading">
                <span className="article-category">
                  <span className="collection-stamp">{collection.mark}</span>
                  {collection.name}
                </span>
                <output className="save-state">
                  {saving ? (
                    <LoaderCircle className="spin" size={15} />
                  ) : dirty ? (
                    <Cloud size={15} />
                  ) : (
                    <Check size={15} />
                  )}
                  <span>
                    {opening
                      ? '正在打开草稿'
                      : switching
                        ? '正在切换草稿'
                        : saving
                          ? '正在保存'
                          : localWarning && !user
                            ? '尚未保存'
                            : !user
                              ? '仅保存在本机'
                              : dirty
                                ? '等待保存'
                                : draft.revision
                                  ? '已保存'
                                  : '新草稿'}
                  </span>
                </output>
              </div>
              <div className="paper-title">
                <label className="frontmatter-caption" htmlFor="article-title">
                  文章标题 · YAML title
                </label>
                <Input
                  id="article-title"
                  className="title-input"
                  aria-label="文章标题"
                  placeholder="写下你的标题…"
                  maxLength={300}
                  value={draft.title}
                  disabled={
                    publishing || switching || opening || Boolean(yamlError)
                  }
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="frontmatter-toggle"
                aria-controls="draft-fields"
                aria-expanded={fieldsExpanded}
                onClick={() => setFieldsExpanded((shown) => !shown)}
              >
                {fieldsExpanded ? '收起文章信息' : '栏目、日期、标签与摘要'}
              </button>
              <section
                id="draft-fields"
                className="frontmatter-form"
                aria-label="YAML 逐项填写"
              >
                <div className="frontmatter-file">
                  <span>文章文件名</span>
                  <code>
                    {articleFilename || '首次保存后自动生成 12 位时间编号.md'}
                  </code>
                  <small>
                    {draft.source_path
                      ? '沿用原文件名，修改标题不会改变链接。'
                      : '按北京时间生成；标题和日期修改后，编号保持不变。'}
                  </small>
                </div>
                <div className="frontmatter-field">
                  <label htmlFor="yaml-collection">收录栏目</label>
                  <NativeSelect
                    id="yaml-collection"
                    value={draft.collection}
                    disabled={
                      Boolean(draft.source_path) ||
                      publishing ||
                      switching ||
                      opening ||
                      Boolean(yamlError)
                    }
                    onChange={(e) => setCollection(e.target.value)}
                  >
                    {COLLECTIONS.map((c) => (
                      <NativeSelectOption key={c.id} value={c.id}>
                        {c.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
                <div className="frontmatter-field">
                  <label htmlFor="yaml-date">
                    文章日期 · {fields.dateField} <small>北京时间</small>
                  </label>
                  <Input
                    id="yaml-date"
                    type="datetime-local"
                    step="1"
                    value={inputDate}
                    disabled={
                      publishing || switching || opening || Boolean(yamlError)
                    }
                    onChange={(e) =>
                      setMeta(
                        fields.dateField,
                        e.target.value ? `${e.target.value}+08:00` : '',
                      )
                    }
                  />
                  {fields.date && !inputDate && (
                    <small>
                      原日期：{fields.date}。可在 YAML 中查看和修改。
                    </small>
                  )}
                </div>
                <div className="frontmatter-field frontmatter-wide">
                  <label htmlFor="yaml-tags">文章标签 · tags</label>
                  <Input
                    id="yaml-tags"
                    placeholder="原创文章，AI，工具"
                    value={metadata.tags}
                    onChange={(e) => setMeta('tags', e.target.value)}
                    disabled={
                      publishing || switching || opening || Boolean(yamlError)
                    }
                  />
                  <small>多个标签用逗号分隔；默认使用该栏目的标签。</small>
                </div>
                <div className="frontmatter-field frontmatter-wide">
                  <label htmlFor="yaml-description">
                    文章摘要 · description
                  </label>
                  <Textarea
                    id="yaml-description"
                    placeholder="用一两句话概括文章内容。"
                    value={metadata.description}
                    onChange={(e) => setMeta('description', e.target.value)}
                    disabled={
                      publishing || switching || opening || Boolean(yamlError)
                    }
                  />
                </div>
                <details className="frontmatter-wide series-settings">
                  <summary>
                    系列与阅读顺序
                    {fields.series &&
                      ` · ${fields.series}${fields.seriesOrder ? ' / ' + fields.seriesOrder : ''}`}
                  </summary>
                  <div className="frontmatter-field">
                    <label htmlFor="yaml-series">系列名称</label>
                    <Input
                      id="yaml-series"
                      value={fields.series}
                      onChange={(e) => setMeta('series', e.target.value)}
                      disabled={
                        publishing || switching || opening || Boolean(yamlError)
                      }
                    />
                    <label htmlFor="yaml-series-order">系列序号</label>
                    <Input
                      id="yaml-series-order"
                      inputMode="numeric"
                      value={fields.seriesOrder}
                      onChange={(e) => setMeta('series_order', e.target.value)}
                      disabled={
                        publishing || switching || opening || Boolean(yamlError)
                      }
                    />
                    <small>填写正整数。留空时，排在有序号的文章之后。</small>
                  </div>
                </details>
                <div className="frontmatter-help">
                  <span>逐项填写会同步到 YAML，其他原有字段会保留。</span>
                  <Button
                    variant="ghost"
                    onClick={() => setMode(mode === 'yaml' ? 'write' : 'yaml')}
                  >
                    {mode === 'yaml' ? '返回正文' : '编辑完整 YAML'}
                  </Button>
                </div>
              </section>
              {yamlError && (
                <p className="frontmatter-error" role="alert">
                  {yamlError} 内容仍可保存和导出，请在 YAML 中修正后再发布。
                </p>
              )}
              <DraftHints key={draft.id} draft={draft} />
              <div className="editor-toolbar">
                <div className="format-tools">
                  <Button
                    variant="ghost"
                    size="icon"
                    title="从图片库插入"
                    aria-label="从图片库插入"
                    disabled={
                      !user || opening || panelBusy || switching || publishing
                    }
                    onClick={() => void browseMedia()}
                  >
                    <Images size={18} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="加粗"
                    title="加粗"
                    onClick={() => insert('**', '**')}
                    disabled={publishing || switching || mode !== 'write'}
                  >
                    <Bold />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="插入二级标题"
                    title="标题"
                    onClick={() => insert('\n## ')}
                    disabled={publishing || switching || mode !== 'write'}
                  >
                    <span className="heading-icon">H₂</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="插入链接"
                    title="链接"
                    onClick={() => insert('[', '](https://)')}
                    disabled={publishing || switching || mode !== 'write'}
                  >
                    <Link2 />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="插入代码块"
                    title="代码块"
                    onClick={() => insert('\n```\n', '\n```\n')}
                    disabled={publishing || switching || mode !== 'write'}
                  >
                    <Code2 />
                  </Button>
                  <span className="toolbar-divider" />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="上传图片"
                    title="上传图片"
                    onClick={() => fileInput.current?.click()}
                    disabled={uploading || publishing || switching}
                  >
                    {uploading ? (
                      <LoaderCircle className="spin" />
                    ) : (
                      <ImagePlus />
                    )}
                  </Button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void upload(f);
                      e.target.value = '';
                    }}
                  />
                </div>
                <Tabs
                  value={mode}
                  onValueChange={(value) => setMode(String(value))}
                >
                  <TabsList>
                    <TabsTrigger value="write">写作</TabsTrigger>
                    <TabsTrigger value="yaml">YAML</TabsTrigger>
                    <TabsTrigger value="preview">即时预览</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
              {mode === 'yaml' ? (
                <div className="yaml-editor-panel">
                  <p>
                    填写字段和内容即可，无需手写两端的 <code>---</code>。修改
                    title 会同步上方标题。
                  </p>
                  <Textarea
                    aria-label="完整 YAML"
                    className="yaml-editor"
                    value={draft.metadata}
                    onChange={(e) => setYaml(e.target.value)}
                    disabled={publishing || switching || opening}
                    spellCheck={false}
                  />
                </div>
              ) : mode === 'write' ? (
                <Textarea
                  ref={editor}
                  className="body-editor"
                  aria-label="文章正文"
                  placeholder={
                    '今天，想写些什么？\n\n把一个念头慢慢写成一篇文章。'
                  }
                  value={draft.body}
                  disabled={publishing || switching || opening}
                  onChange={(e) => change({ body: e.target.value })}
                  onPaste={(e) => {
                    const image = Array.from(e.clipboardData.files).find((f) =>
                      f.type.startsWith('image/'),
                    );
                    if (image) {
                      e.preventDefault();
                      void upload(image);
                    }
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const image = Array.from(e.dataTransfer.files).find((f) =>
                      f.type.startsWith('image/'),
                    );
                    if (image) void upload(image);
                  }}
                />
              ) : (
                <div className="preview-pane">
                  <p className="preview-note">
                    即时预览用于边写边看。Wiki
                    Link、提示块和整页样式可通过“最终页面预览”在本机构建核验。
                  </p>
                  <InstantPreview
                    key={draft.id}
                    body={draft.body}
                    onBack={() => setMode('write')}
                    disabled={
                      saving || switching || uploading || publishing || opening
                    }
                    onReload={
                      user && !conflict ? () => void reloadPreview() : undefined
                    }
                    path={
                      draft.source_path || `docs/${draft.collection}/new.md`
                    }
                  />
                </div>
              )}
              <div className="editor-foot">
                <span>
                  {draft.body.replace(/\s/g, '').length.toLocaleString()} 字
                  <span className="foot-dot">·</span>约{' '}
                  {Math.max(1, Math.ceil(draft.body.length / 500))} 分钟阅读
                </span>
                <Button
                  variant="ghost"
                  onClick={() =>
                    save()
                      .then(() => setNotice('草稿已保存。'))
                      .catch((e) => setError(errorMessage(e)))
                  }
                  disabled={
                    !user || opening || saving || publishing || switching
                  }
                >
                  <Cloud size={16} />
                  保存草稿
                </Button>
              </div>
            </section>
            <Sheet open={inspectorOpen} onOpenChange={setInspectorOpen}>
              <SheetContent className="writer-inspector-sheet">
                <SheetTitle>文章设置与发布状态</SheetTitle>
                <aside
                  className="article-inspector"
                  aria-label="文章设置和发布状态"
                >
                  <details className="properties-panel" open>
                    <summary>
                      <span>
                        <Settings2 size={17} />
                        文章设置
                      </span>
                      <span className="details-chevron">⌄</span>
                    </summary>
                    <div className="article-meta">
                      <label htmlFor="collection">收录栏目</label>
                      <NativeSelect
                        id="collection"
                        value={draft.collection}
                        disabled={
                          Boolean(draft.source_path) || publishing || switching
                        }
                        onChange={(e) => setCollection(e.target.value)}
                      >
                        {COLLECTIONS.map((c) => (
                          <NativeSelectOption key={c.id} value={c.id}>
                            {c.name}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                      <label htmlFor="article-tags">文章标签</label>
                      <Input
                        id="article-tags"
                        placeholder="技术，生活，随想"
                        value={metadata.tags}
                        onChange={(e) => setMeta('tags', e.target.value)}
                        disabled={publishing || switching}
                      />
                      <small>多个标签用逗号分隔</small>
                      <label htmlFor="article-description">
                        文章摘要<span>选填</span>
                      </label>
                      <Textarea
                        id="article-description"
                        placeholder="留空时，博客会从正文提取摘要。"
                        value={metadata.description}
                        onChange={(e) => setMeta('description', e.target.value)}
                        disabled={publishing || switching}
                      />
                    </div>
                    <details className="advanced">
                      <summary>
                        更多文章信息<span>＋</span>
                      </summary>
                      <p>其他原有字段会保留，可在这里修改 YAML。</p>
                      <Textarea
                        aria-label="YAML 文章信息"
                        value={draft.metadata}
                        onChange={(e) => setYaml(e.target.value)}
                        disabled={publishing || switching}
                      />
                    </details>
                  </details>
                  <div className="draft-context">
                    <Cloud size={19} />
                    <div>
                      <strong>
                        {draft.source_path
                          ? '正在修改已发布文章'
                          : '这是一篇私人草稿'}
                      </strong>
                      <p>
                        {draft.source_path
                          ? '点击发布后，博客才会更新。'
                          : '发布之前，内容仅自己可见。'}
                      </p>
                    </div>
                  </div>
                  {activeJob && (
                    <div
                      className={`publication-status ${activeJob.state === 'live' ? 'is-live' : ''}`}
                    >
                      <div>
                        <strong>{labels[activeJob.state]}</strong>
                        <p>
                          {activeJob.error ||
                            (activeJob.state === 'live'
                              ? '已在博客中确认本次发布。'
                              : '离开页面后，仍可回来查看结果。')}
                        </p>
                      </div>
                      <div>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="刷新发布状态"
                          onClick={() => checkJobs()}
                        >
                          <RefreshCw size={16} />
                        </Button>
                        <a
                          href={activeJob.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          打开文章 <ArrowUpRight size={16} />
                        </a>
                      </div>
                    </div>
                  )}
                  {jobs.length > 0 && (
                    <details className="history">
                      <summary>
                        最近发布<span>{jobs.length}</span>
                      </summary>
                      {jobs.map((j) => (
                        <div key={j.id}>
                          <span>
                            {new Date(j.created_at).toLocaleString('zh-CN')}
                            <br />
                            {jobLabel(j)}
                          </span>
                          <a
                            href={j.url}
                            target="_blank"
                            rel="noreferrer"
                            aria-label="查看已发布文章"
                          >
                            <ArrowUpRight size={17} />
                          </a>
                        </div>
                      ))}
                      <a
                        href={`https://github.com/${REPO}/actions`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        查看构建详情 ↗
                      </a>
                    </details>
                  )}
                  <Button
                    variant="outline"
                    disabled={panelBusy}
                    onClick={() => void backupCurrent()}
                  >
                    <Download size={17} />
                    导出文章与图片
                  </Button>
                  <DocumentLink className="manager-text-link" href="/#activity">
                    查看全部发布记录 <ArrowUpRight size={15} />
                  </DocumentLink>
                </aside>
              </SheetContent>
            </Sheet>
          </div>
        </main>
      </div>
      <Dialog
        open={Boolean(preflight)}
        onOpenChange={(open) => {
          if (!open) setPreflight(null);
        }}
      >
        <DialogContent className="template-dialog">
          <DialogHeader>
            <DialogTitle>发布前检查</DialogTitle>
            <DialogDescription>
              《{draft.title}》第 {preflight?.revision} 版 · {collection.name}
              。确认发布后才会提交到公开博客。
            </DialogDescription>
          </DialogHeader>
          {preflight && <PublishReport report={preflight.report} />}
          <div className="publish-check-actions">
            <Button variant="outline" onClick={() => setPreflight(null)}>
              返回修改
            </Button>
            <Button
              disabled={
                publishing ||
                !preflight ||
                Boolean(preflight.report.errors.length)
              }
              onClick={publish}
            >
              确认发布
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={versionsOpen} onOpenChange={setVersionsOpen}>
        <DialogContent className="manager-history-dialog">
          <DialogHeader>
            <DialogTitle>草稿历史版本</DialogTitle>
            <DialogDescription>
              恢复会生成一个新版本，已有历史继续保留。博客内容需要再次发布才会更新。
            </DialogDescription>
          </DialogHeader>
          <div className="manager-version-list">
            {versionHistory?.versions.map((version) => (
              <article key={version.revision}>
                <div>
                  <strong>
                    版本 {version.revision} · {version.title || '未命名文章'}
                  </strong>
                  <small>
                    {new Date(version.created_at).toLocaleString('zh-CN')} ·{' '}
                    {version.characters} 字
                  </small>
                </div>
                <Button
                  variant="outline"
                  disabled={switching || version.revision === draft.revision}
                  onClick={() => setRestoreVersion(version.revision)}
                >
                  选择恢复
                </Button>
              </article>
            ))}
          </div>
          {restoreVersion !== null && (
            <div className="manager-check-result">
              <p>确认恢复到版本 {restoreVersion}？当前内容会先保存。</p>
              <Button
                disabled={switching || versionHistory?.draftId !== draft.id}
                onClick={() => void restoreHistory()}
              >
                确认恢复
              </Button>
            </div>
          )}
          {error && (
            <p className="manager-warning" role="alert">
              {error}
            </p>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={mediaOpen} onOpenChange={setMediaOpen}>
        <DialogContent className="manager-history-dialog">
          <DialogHeader>
            <DialogTitle>插入图片</DialogTitle>
            <DialogDescription>
              选择一张已上传的图片，插入当前文章。
            </DialogDescription>
          </DialogHeader>
          <div className="writer-media-picker">
            {mediaItems
              .filter((item) => !item.archived_at)
              .map((item) => (
                <button
                  key={item.name}
                  disabled={switching || publishing}
                  onClick={() => {
                    insert(
                      `\n![${item.filename.replace(/[[\]\\\r\n]/g, '')}](${item.url})\n`,
                    );
                    setMediaOpen(false);
                  }}
                >
                  <PreviewImage
                    src={item.url}
                    alt={item.filename}
                    loading="lazy"
                  />
                  <span>{item.filename}</span>
                </button>
              ))}
          </div>
          {!mediaItems.length && (
            <p>图片库为空。使用工具栏的上传按钮添加图片。</p>
          )}
          {mediaCursor && (
            <Button
              variant="outline"
              disabled={panelBusy}
              onClick={() => void browseMedia(true)}
            >
              加载更多
            </Button>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={settings}
        onOpenChange={(value) => {
          setSettings(value);
          if (!value) setToken('');
        }}
      >
        <DialogContent className="connection-dialog">
          <DialogHeader>
            <span className="dialog-icon">
              <Link2 size={22} />
            </span>
            <DialogTitle>连接你的数字花园</DialogTitle>
            <DialogDescription>
              配置一次，就可以在手机和电脑上写作、发布。
            </DialogDescription>
          </DialogHeader>
          <div className="repo-card">
            <BookOpen size={23} />
            <div>
              <strong>Mon&apos;s Digital Garden</strong>
              <span>{REPO}</span>
            </div>
          </div>
          {!user ? (
            <DocumentLink
              className="login-action"
              href="/signin-with-chatgpt?return_to=/"
              target="_top"
            >
              使用 ChatGPT 登录
            </DocumentLink>
          ) : (
            <>
              <ol className="connection-steps">
                <li>在 GitHub 创建细粒度访问令牌。</li>
                <li>
                  仓库仅选择 <strong>Mon-Blog</strong>。
                </li>
                <li>
                  Contents 设为 <strong>Read and write</strong>；Actions 设为{' '}
                  <strong>Read-only</strong>。
                </li>
              </ol>
              <a
                className="text-link"
                href="https://github.com/settings/personal-access-tokens/new"
                target="_blank"
                rel="noreferrer"
              >
                前往 GitHub 创建令牌 <ArrowUpRight size={16} />
              </a>
              <label className="token-label" htmlFor="writer-github-token">
                GitHub 访问令牌
                <Input
                  id="writer-github-token"
                  type="password"
                  autoComplete="off"
                  placeholder="github_pat_…"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
              </label>
              <p className="security-note">
                令牌加密保存在私有服务端，用于向你的博客提交文章。
              </p>
              {!keyReady && (
                <p className="configuration-note">
                  管理员需先配置写作室的加密密钥。你可以先保存草稿。
                </p>
              )}
              <Button
                className="connect-submit"
                onClick={connect}
                disabled={connecting || !token || !keyReady}
              >
                {connecting ? <LoaderCircle className="spin" /> : <Link2 />}
                {connected ? '更新连接' : '连接博客'}
              </Button>
              {error && (
                <p className="dialog-error" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={finalPreviewOpen} onOpenChange={setFinalPreviewOpen}>
        <DialogContent className="template-dialog">
          <DialogHeader>
            <DialogTitle>最终页面预览</DialogTitle>
            <DialogDescription>
              导出当前编辑内容，在本机使用博客的 MkDocs
              主题、链接规则与扩展构建完整页面。
            </DialogDescription>
          </DialogHeader>
          <p>
            预览包包含点击导出时的正文、YAML
            和私有图片，包括尚未保存的修改。它是该时刻的快照；继续编辑后需重新导出。
          </p>
          <Button
            onClick={() => void exportFinalPreview()}
            disabled={
              previewExporting ||
              opening ||
              switching ||
              publishing ||
              uploading
            }
          >
            {previewExporting ? (
              <LoaderCircle className="spin" />
            ) : (
              <Download size={17} />
            )}
            {previewExporting ? '正在打包…' : '导出当前内容的预览包'}
          </Button>
          {previewMessage && (
            <output className="block">{previewMessage}</output>
          )}
          <p>
            在已安装博客 Python 依赖的本机仓库目录运行以下命令，将 ZIP
            路径改为实际下载位置：
          </p>
          <pre className="template-preview">
            {`.venv/bin/python scripts/preview_draft.py ~/Downloads/${previewFilename || 'mon-preview-草稿ID.zip'}`}
          </pre>
          <p>
            构建通过后，打开终端显示的本机链接。副本仅在临时目录生成，原笔记与发布状态保持不变，预览仅允许本机访问。
          </p>
          <small>
            页面使用本机仓库当前版本，核验当前正文和主题排版。尚未分配文件名的新草稿使用临时链接，正式链接、首发与修订时间以之后的保存、发布结果为准。
          </small>
          <small>
            本机已安装写作室依赖时，公式和图表可离线预览。外链图片仍需联网。预览包和临时副本含私有内容，请保存在自己的设备上。
          </small>
        </DialogContent>
      </Dialog>
      <Dialog open={templatesOpen} onOpenChange={setTemplatesOpen}>
        <DialogContent className="template-dialog">
          <DialogHeader>
            <DialogTitle>博客文章模板</DialogTitle>
            <DialogDescription>
              来自你的博客模板目录。文章模板会新建草稿；正文片段插入当前文章。
            </DialogDescription>
          </DialogHeader>
          <div className="template-sync">
            <output className="block">{templateMessage}</output>
            <Button
              variant="outline"
              disabled={!user || !connected || templateBusy || switching}
              onClick={() => void syncTemplates()}
            >
              <RefreshCw size={16} className={templateBusy ? 'spin' : ''} />
              同步仓库模板
            </Button>
          </div>
          <label htmlFor="article-template">选择模板</label>
          <NativeSelect
            id="article-template"
            value={selectedTemplate}
            onChange={(e) => setSelectedTemplate(e.target.value)}
            disabled={templateBusy || switching}
          >
            {templates.map((item) => (
              <NativeSelectOption key={item.path} value={item.path}>
                {item.name === 'yaml'
                  ? '标准文章 · YAML 与一级标题'
                  : item.name}{' '}
                {item.kind === 'snippet'
                  ? '· 正文片段'
                  : item.kind === 'unsupported'
                    ? '· 需转换脚本'
                    : ''}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {activeTemplate && (
            <>
              <small className="template-path">{activeTemplate.path}</small>
              <pre className="template-preview">{templatePreview}</pre>
              {activeTemplate.kind === 'unsupported' && (
                <p role="alert">
                  此模板包含尚不支持的 Obsidian 脚本。请在仓库中另存为普通
                  Markdown 后同步。
                </p>
              )}
              <Button
                disabled={
                  activeTemplate.kind === 'unsupported' ||
                  switching ||
                  publishing ||
                  opening ||
                  uploading ||
                  templateBusy
                }
                onClick={() => void applyTemplate(activeTemplate)}
              >
                {activeTemplate.kind === 'snippet'
                  ? '插入当前正文'
                  : '保存当前文章并按模板新建'}
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="import-dialog">
          <DialogHeader>
            <DialogTitle>从博客打开文章</DialogTitle>
            <DialogDescription>
              选择一篇文章，创建私有编辑稿。发布前不会改变博客。
            </DialogDescription>
          </DialogHeader>
          <Input
            aria-label="搜索已有文章"
            placeholder="搜索文章文件名或目录…"
            value={importQuery}
            onChange={(e) => setImportQuery(e.target.value)}
          />
          <div className="import-list">
            {importLoading ? (
              <p>
                <LoaderCircle className="spin" />
                正在读取文章…
              </p>
            ) : (
              articles
                .filter((a) =>
                  a.path.toLowerCase().includes(importQuery.toLowerCase()),
                )
                .map((a) => (
                  <button key={a.path} onClick={() => importArticle(a.path)}>
                    <FileText size={19} />
                    <div>
                      <strong>{a.title}</strong>
                      <small>{a.path}</small>
                    </div>
                    <ArrowUpRight size={17} />
                  </button>
                ))
            )}
          </div>
          {error && <p className="dialog-error">{error}</p>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
