import React, { useEffect, useMemo, useState } from 'react';
import {
  classifyArchiveView,
  cleanStructure,
  dxfLimit,
  isRawGerberLayerFile,
  isSchematicCompanionPdf,
  isTerminalEncryptedHeader,
  isTerminalEncryptedJsonPayload,
  pickSchematicCompanionPdf,
  previewKind,
  type Board,
  type PreviewEntry,
  type PreviewMode,
  type Structure,
} from '../../shared/drawingPreview';
import { deferPanel } from '../deferPanel';
import { Overlay } from '../ui/Overlay';
import { VaultPreviewMedia } from '../plm/vault/vaultShared';
import { Canvas } from './Canvas';
import { parseDrawing } from './dxf';
import { styles } from './styles';

const Viewer = deferPanel(() => import('../plm/Plm3dViewerModal').then(m => m.Plm3dViewerModal));

type FileRef = { id: string; name: string; member?: string; size?: number; version?: string };
const EMPTY_SIBLINGS: FileRef[] = [];
type Props = {
  file: FileRef;
  siblings?: FileRef[];
  request: (id: string, query: URLSearchParams, signal: AbortSignal) => Promise<Response>;
  onClose: () => void;
  onDownload?: () => void;
};
type Selection = FileRef & { board?: boolean };

export function Tree({ entries, open, prefix = '' }: {
  entries: PreviewEntry[]; open: (e: PreviewEntry) => void; prefix?: string;
}) {
  const dirs = new Set<string>();
  const files: PreviewEntry[] = [];
  for (const e of entries) {
    if (!e.name.startsWith(prefix)) continue;
    const parts = e.name.slice(prefix.length).split('/');
    if (parts.length > 1 || e.directory) dirs.add(parts[0]);
    else files.push(e);
  }
  return <>
    {[...dirs].sort().map(dir => <details key={dir} open>
      <summary>{dir}</summary>
      <Tree entries={entries} open={open} prefix={prefix + dir + '/'} />
    </details>)}
    {files.map(entry => {
      const label = entry.name.slice(prefix.length);
      const kind = previewKind(label);
      return kind && kind !== 'archive'
        ? <button type="button" className="rd-pv-tree-btn" key={entry.name} title={entry.name} onClick={() => open(entry)}>{label}</button>
        : <span className="rd-pv-tree-lbl" key={entry.name}>{label}{entry.layer && ' · ' + entry.layer}</span>;
    })}
  </>;
}

function RenderedPreviewSlot({ file, request }: { file?: FileRef; request: Props['request'] }) {
  const [imgUrl, setImgUrl] = useState('');
  useEffect(() => {
    if (!file) { setImgUrl(''); return; }
    const controller = new AbortController();
    let url = '';
    load(request, file, 'file', controller.signal)
      .then(async (res: Response) => {
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setImgUrl(url);
      })
      .catch(() => { /* optional offline preview */ });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, request]);

  if (!file || !imgUrl) return null;
  return (
    <div className="rd-pv-rendered-slot" data-rd-pv-rendered-slot="true">
      <div className="rd-pv-card-head">
        <strong>离线渲染预览图</strong>
        <small>自动转换预览，签审以原件为准</small>
      </div>
      <img src={imgUrl} alt={file.name} />
    </div>
  );
}

export function Pages({ data, pdfs, archives = [], open, hasCompanionPdf, onDownload, renderedImage, request }: {
  data: Structure;
  pdfs: FileRef[];
  archives?: FileRef[];
  open: (file: FileRef) => void;
  hasCompanionPdf?: boolean;
  onDownload?: () => void;
  renderedImage?: FileRef;
  request?: Props['request'];
}) {
  const [search, setSearch] = useState('');
  const cleaned = useMemo(() => cleanStructure(data), [data]);
  const term = search.toLowerCase().trim();
  const matches = cleaned.pages.filter(p => [p.name, ...p.refs].some(s => s.toLowerCase().includes(term)));
  const totalRefs = cleaned.pages.reduce((n, p) => n + p.refs.length, 0);
  return (
    <div className="rd-pv-dsn-wrap">
      {!hasCompanionPdf && (
        <div className="rd-pv-card" data-rd-pv-dsn-guide="true">
          <div className="rd-pv-card-head">
            <strong>同包暂无关联原理图 PDF</strong>
            <small>自动转换预览，签审以原件为准</small>
          </div>
          <p>OrCAD .DSN 为专有二进制原理图格式，当前同图纸包内未检索到配套原理图 PDF。下方为清洗后的有效元器件位号索引，也可直接跳转同包 Gerber 预览或下载原件查看。</p>
          <div className="rd-pv-card-actions">
            {archives.map(a => (
              <button type="button" className="rd-pv-btn-pri" key={a.id} onClick={() => open(a)}>
                跳转 Gerber 预览 · {a.name}
              </button>
            ))}
            {onDownload && (
              <button type="button" className="rd-pv-tool-btn" onClick={onDownload}>
                下载原件
              </button>
            )}
          </div>
        </div>
      )}
      {renderedImage && request && <RenderedPreviewSlot file={renderedImage} request={request} />}
      <div className="rd-pv-card">
        <div className="rd-pv-card-head">
          <strong>原理图源文件位号索引</strong>
          <small>{cleaned.pages.length} 页 · {totalRefs} 个有效位号{cleaned.truncated ? ' · 仅展示部分结果' : ''}</small>
        </div>
        {hasCompanionPdf && (
          <div className="rd-pv-card-actions">
            {pdfs.map(p => (
              <button type="button" className="rd-pv-tool-btn" key={p.member ?? p.id} onClick={() => open(p)}>
                打开配套 PDF · {p.name}
              </button>
            ))}
            {archives.map(a => (
              <button type="button" className="rd-pv-tool-btn" key={a.id} onClick={() => open(a)}>
                打开配套压缩包 · {a.name}
              </button>
            ))}
          </div>
        )}
        <input
          className="rd-pv-search"
          aria-label="检索页名或位号"
          placeholder="检索页名或有效位号（已自动过滤内部缓存与符号 ID）"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <div className="rd-pv-result">
          {!matches.length && <small>没有匹配的页或有效位号</small>}
          {matches.map(p => (
            <article key={p.name}>
              <strong>{p.name}</strong>
              <div>{p.refs.join(' · ') || '未识别到有效位号'}</div>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}

async function readPreviewErrorPayload(response: Response): Promise<{ code: string; message: string }> {
  try {
    const text = await response.text();
    const trimmed = text.trim();
    if (trimmed.startsWith('{')) {
      const data = JSON.parse(trimmed);
      const code = String(data?.error?.code ?? data?.code ?? '').trim().toUpperCase();
      const message = String(
        data?.error?.message ?? data?.message ?? data?.errors?.[0]?.message ?? '',
      ).trim();
      return { code, message };
    }
  } catch {
    // ignore malformed or non-JSON error body
  }
  return { code: '', message: '' };
}

function formatPreviewFailure(status: number, code: string, message: string): string {
  switch (code) {
    case 'VAULT_INTEGRITY_MISMATCH':
      return '图档完整性校验异常，已阻断在线预览，请联系归档人或管理员核查';
    case 'PREVIEW_UNVERIFIED':
      return '缺少可校验的图档原件，暂无法在线预览';
    case 'VAULT_BLOB_MISSING':
    case 'VAULT_FILE_NOT_FOUND':
    case 'FILE_NOT_FOUND':
    case 'PACKAGE_NOT_FOUND':
      return '图档原件暂不可用（文件未就绪或已迁移），请联系管理员核查';
    case 'SIGNOFF_REQUIRED_BEFORE_DOWNLOAD':
    case 'SIGNOFF_REQUIRED':
    case 'PACKAGE_NOT_RELEASED':
      return '该图档尚未完成会签签发，暂不可在线预览';
    case 'PREVIEW_DENIED':
    case 'VAULT_PREVIEW_DENIED':
    case 'VAULT_DOWNLOAD_DENIED':
    case 'FORBIDDEN':
    case 'UNAUTHORIZED':
      return '当前账号权限或密级不足，无法预览该图档';
    case 'PREVIEW_SIZE':
      return '文件超过在线预览大小上限，请下载原件后使用本地软件查看';
    case 'ECAD_PREVIEW_INVALID_ENTRY':
      return '压缩包内包含无效条目，暂不支持在线预览';
    case 'INVALID_PREVIEW':
      return '文件格式暂不支持、内容损坏或解析超时，请下载原件后使用本地软件查看';
    case 'PREVIEW_BUSY':
      return '在线预览服务繁忙，请稍后重试';
    case 'INVALID_STORAGE_KEY':
    case 'PATH_TRAVERSAL_BLOCKED':
      return '图档索引信息异常，请联系管理员核查';
  }
  if (message) {
    if (/会签|先签后下|未签发|未发布/.test(message)) {
      return '该图档尚未完成会签签发，暂不可在线预览';
    }
    if (/无权|权限|密级/.test(message)) {
      return '当前账号权限或密级不足，无法预览该图档';
    }
    if (/完整性|SHA-256|校验失败/.test(message)) {
      return '图档完整性校验异常，已阻断在线预览，请联系归档人或管理员核查';
    }
    if (/实体缺失|未找到|不存在/.test(message)) {
      return '图档原件暂不可用（文件未就绪或已迁移），请联系管理员核查';
    }
    if (/过大|上限|大小/.test(message)) {
      return '文件超过在线预览大小上限，请下载原件后使用本地软件查看';
    }
    if (/超时/.test(message)) {
      return '图档解析超时，请稍后重试或下载原件查看';
    }
    if (/格式不支持|损坏/.test(message)) {
      return '文件格式暂不支持、内容损坏或解析超时，请下载原件后使用本地软件查看';
    }
  }
  if (status === 401) return '登录状态已失效，请重新登录后再预览图档';
  if (status === 403) return '当前账号权限不足或图档尚未完成会签，无法在线预览';
  if (status === 404) return '图档原件暂不可用（文件未找到或暂未就绪），请联系管理员核查';
  if (status === 408 || status === 504) return '图档解析超时，请稍后重试或下载原件查看';
  if (status === 409) return '图档状态或完整性校验异常，暂无法在线预览';
  if (status === 413) return '文件超过在线预览大小上限，请下载原件后使用本地软件查看';
  if (status === 415 || status === 422) return '文件格式暂不支持或解析失败，请下载原件后使用本地软件查看';
  if (status === 429 || status === 503) return '在线预览服务繁忙，请稍后重试';
  return '图档预览暂时不可用，请稍后重试或下载原件查看';
}

async function load(request: Props['request'], file: FileRef, mode: PreviewMode, signal: AbortSignal) {
  const query = new URLSearchParams({ preview: mode });
  if (file.member) query.set('member', file.member);
  const response = await request(file.id, query, signal);
  if (!response.ok) {
    const { code, message } = await readPreviewErrorPayload(response);
    throw Error(formatPreviewFailure(response.status, code, message));
  }
  if (mode === 'file') return response;
  return (await response.json()).data;
}

function EncryptedModelCard({ onClose, onDownload }: { onClose: () => void; onDownload?: () => void }) {
  return (
    <div className="rd-pv-center-box" data-rd-pv-encrypted="true">
      <div className="rd-pv-encrypt-card">
        <strong>该文件受终端加密保护，浏览器无法直接解析</strong>
        <p>受控原件内容完好，因文件头包含终端加密封装，浏览器无法直接解析三维几何。请在已授权终端下载原件后使用本地 CAD 软件打开，或联系归档人上传解密版本。</p>
        <div className="rd-pv-card-actions">
          {onDownload && (
            <button type="button" className="rd-pv-btn-pri" onClick={onDownload}>下载原件</button>
          )}
          <button type="button" className="rd-pv-tool-btn" onClick={onClose}>返回图档仓</button>
        </div>
      </div>
    </div>
  );
}

function Content({
  file, request, open, pdfs, archives, onClose, onDownload, toolbarSlot, layersSlot, hasCompanionPdf, renderedImage,
}: Props & {
  file: Selection;
  open: (f: FileRef) => void;
  pdfs: FileRef[];
  archives: FileRef[];
  toolbarSlot?: HTMLElement | null;
  layersSlot?: HTMLElement | null;
  hasCompanionPdf?: boolean;
  renderedImage?: FileRef;
}) {
  const [error, fail] = useState('');
  const [encrypted, setEncrypted] = useState(false);
  const [board, setBoard] = useState<Board>();
  const [drawing, setDrawing] = useState<ReturnType<typeof parseDrawing>>();
  const [structure, setStructure] = useState<Structure>();
  const [url, setUrl] = useState('');
  const kind = previewKind(file.name);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    let objectUrl = '';
    setEncrypted(false);
    fail('');
    async function start() {
      if (file.board || kind === 'structure') {
        const result = await load(request, file, file.board ? 'board' : 'structure', signal);
        if (!signal.aborted) file.board ? setBoard(result) : setStructure(result);
        return;
      }
      if (kind === 'dxf' && (file.size || 0) > dxfLimit) throw Error('DXF 预览上限为 10 MiB');
      const response: Response = await load(request, file, 'file', signal);
      if (response.headers.get('X-RD-Preview-Encrypted') === 'terminal-lock') {
        if (!signal.aborted) setEncrypted(true);
        return;
      }
      const blob = await response.blob();
      if (signal.aborted) return;
      if (kind === 'model' || blob.size <= 512) {
        const head = await blob.slice(0, 512).arrayBuffer();
        if (signal.aborted) return;
        if (isTerminalEncryptedHeader(head) || isTerminalEncryptedJsonPayload(head)) {
          setEncrypted(true);
          return;
        }
      }
      if (kind === 'dxf') {
        if (blob.size > dxfLimit) throw Error('DXF 预览上限为 10 MiB');
        const text = await blob.text();
        if (!signal.aborted) setDrawing(parseDrawing(text));
      } else {
        if ((kind === 'pdf' && blob.type !== 'application/pdf') ||
            (kind === 'image' && !/^image\/(png|jpeg|gif|webp|bmp)$/.test(blob.type))) throw Error('文件格式不符');
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      }
    }
    start().catch(e => { if (!signal.aborted) fail(e.message || '文件解析失败'); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file.id, file.member, file.name, file.size, file.board, request, kind]);
  if (encrypted) return <EncryptedModelCard onClose={onClose} onDownload={onDownload} />;
  if (error) return <div className="rd-pv-center-box"><div role="alert">{error}</div></div>;
  if (board || drawing) return <Canvas board={board} drawing={drawing} toolbarSlot={toolbarSlot} layersSlot={layersSlot} />;
  if (structure) {
    return (
      <Pages
        data={structure}
        open={open}
        pdfs={pdfs}
        archives={archives}
        hasCompanionPdf={hasCompanionPdf}
        onDownload={onDownload}
        renderedImage={renderedImage}
        request={request}
      />
    );
  }
  if (!url) return <div className="rd-pv-center-box"><div role="status">正在校验并加载图档…</div></div>;
  if (kind === 'model') {
    const hasGlobalBase = typeof window !== 'undefined' &&
      typeof (window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__ === 'string' &&
      String((window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__).trim().length > 0;
    return <Viewer embedded readOnly file={{ fileName: file.name, fileId: file.id, sapCode: '', version: file.version }}
      assetBaseUrl={hasGlobalBase ? undefined : '/workbench-assets/occt/'} modelUrl={url}
      onClose={onClose} onDownload={onDownload} />;
  }
  return <VaultPreviewMedia image={kind === 'image'} blobUrl={url} fileName={file.name} />;
}

export function Preview({ file, request, siblings = EMPTY_SIBLINGS, onClose, onDownload }: Props) {
  const [rootFile, setRootFile] = useState<FileRef>(file);
  const [returnFile, setReturnFile] = useState<FileRef | null>(null);
  const archive = previewKind(rootFile.name) === 'archive';
  const [entries, setEntries] = useState<PreviewEntry[]>();
  const [error, fail] = useState('');
  const [stack, navigate] = useState<Selection[]>(archive ? [] : [rootFile]);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const [layersSlot, setLayersSlot] = useState<HTMLDivElement | null>(null);
  const current = stack.at(-1);
  const backTarget = stack.at(-2) ?? (archive && current && !current.board ? rootFile : returnFile);

  const member = (e: PreviewEntry): FileRef => ({ id: rootFile.id, name: e.name, member: e.name, size: e.size });
  const hasGerber = Boolean(entries?.some(e => e.layer));

  useEffect(() => {
    if (!archive) return;
    const controller = new AbortController();
    load(request, rootFile, 'list', controller.signal)
      .then((items: PreviewEntry[]) => {
        if (controller.signal.aborted) return;
        setEntries(items);
        if (items.some(e => e.layer)) {
          navigate(prev => (prev.length === 0 ? [{ ...rootFile, board: true }] : prev));
        }
      })
      .catch(e => { if (!controller.signal.aborted) fail(e.message); });
    return () => controller.abort();
  }, [archive, rootFile, request]);

  const rawCandidates = useMemo(
    () => (archive ? (entries || []).filter(e => !e.directory).map(member) : siblings),
    [archive, entries, siblings, rootFile.id],
  );
  const pdfs = useMemo(
    () => rawCandidates.filter(f => isSchematicCompanionPdf(f.name)),
    [rawCandidates],
  );
  const renderedImage = useMemo(() => {
    if (!current || previewKind(current.name) !== 'structure') return undefined;
    const stem = (current.name.split('/').pop() ?? '').replace(/\.dsn$/i, '').toLowerCase();
    return rawCandidates.find(f => {
      if (previewKind(f.name) !== 'image') return false;
      const base = (f.name.split('/').pop() ?? '').toLowerCase();
      return (stem && base.includes(stem)) || /(?:sch|schematic|preview|render|原理图)/i.test(base);
    });
  }, [current, rawCandidates]);

  const isDsnActive = Boolean(current && !current.board && previewKind(current.name) === 'structure');
  const companionPdf = useMemo(
    () => (isDsnActive ? pickSchematicCompanionPdf(pdfs, current?.name) : undefined),
    [isDsnActive, pdfs, current?.name],
  );
  const [dsnOverride, setDsnOverride] = useState<{ key: string; mode: 'pdf' | 'index' } | null>(null);
  const dsnKey = isDsnActive && current ? `${current.id}:${current.member ?? ''}` : '';
  const dsnMode: 'pdf' | 'index' = companionPdf
    ? (dsnOverride && dsnOverride.key === dsnKey ? dsnOverride.mode : 'pdf')
    : 'index';
  const setDsnMode = (mode: 'pdf' | 'index') => setDsnOverride({ key: dsnKey, mode });

  const effectiveFile: Selection | undefined = isDsnActive && companionPdf && dsnMode === 'pdf'
    ? companionPdf
    : current;

  const archives = siblings.filter(f => f.id !== rootFile.id && previewKind(f.name) === 'archive');

  const gerberViews = useMemo(() => {
    if (!hasGerber || !entries) return [];
    return entries
      .filter(e => !e.directory && !isRawGerberLayerFile(e))
      .map(entry => ({ entry, view: classifyArchiveView(entry) }))
      .filter((item): item is { entry: PreviewEntry; view: NonNullable<ReturnType<typeof classifyArchiveView>> } => Boolean(item.view))
      .sort((a, b) => a.view.group - b.view.group || a.view.label.localeCompare(b.view.label));
  }, [hasGerber, entries]);

  const rawLayerEntries = useMemo(
    () => (hasGerber && entries ? entries.filter(e => !e.directory && isRawGerberLayerFile(e)) : []),
    [hasGerber, entries],
  );

  const restoreRoot = () => {
    if (!returnFile) return;
    setRootFile(returnFile);
    setReturnFile(null);
    setEntries(undefined);
    fail('');
    navigate(previewKind(returnFile.name) === 'archive' ? [] : [returnFile]);
  };
  const back = () => {
    if (stack.length > (archive ? 0 : 1)) {
      navigate(list => list.slice(0, -1));
    } else if (returnFile) {
      restoreRoot();
    }
  };
  const close = backTarget ? back : onClose;

  const openCompanion = (target: FileRef) => {
    if (previewKind(target.name) === 'archive') {
      setReturnFile(prev => prev ?? rootFile);
      setRootFile(target);
      setEntries(undefined);
      fail('');
      navigate([]);
      return;
    }
    navigate([...stack, target]);
  };

  const displayTitle = current?.board ? rootFile.name : current?.name || rootFile.name;
  const displayVersion = current?.version ?? rootFile.version;
  const backLabel = backTarget
    ? (previewKind(backTarget.name) === 'archive' ? '← 返回压缩包' : '← 返回原理图')
    : '← 返回图档仓';
  const isFlush = Boolean(effectiveFile && (previewKind(effectiveFile.name) === 'pdf' || previewKind(effectiveFile.name) === 'model'));

  return (
    <Overlay className="rd-preview" aria-label="受控图档预览" onRequestClose={close}>
      <style data-rd-preview-styles="">{styles}</style>
      <div className="rd-pv-shell" data-rd-pv-shell="true">
        <header className="rd-pv-header" data-rd-pv-header="true">
          <div className="rd-pv-h-left">
            <button
              type="button"
              className="rd-pv-ghost"
              data-rd-pv-back="true"
              onClick={backTarget ? back : onClose}
            >
              {backLabel}
            </button>
            <strong className="rd-pv-fname" title={displayTitle}>{displayTitle}</strong>
            {displayVersion && <span className="rd-pv-ver">{displayVersion}</span>}
          </div>

          <div className="rd-pv-h-center">
            {isDsnActive && companionPdf ? (
              <div className="rd-pv-seg" role="tablist" aria-label="原理图预览模式" data-rd-pv-dsn-switch="true">
                <button
                  type="button"
                  role="tab"
                  aria-selected={dsnMode === 'pdf'}
                  className={dsnMode === 'pdf' ? 'is-active' : ''}
                  onClick={() => setDsnMode('pdf')}
                >
                  关联原理图 PDF
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={dsnMode === 'index'}
                  className={dsnMode === 'index' ? 'is-active' : ''}
                  onClick={() => setDsnMode('index')}
                >
                  源文件索引
                </button>
              </div>
            ) : (
              <div ref={setToolbarSlot} className="rd-pv-h-center" />
            )}
          </div>

          <div className="rd-pv-h-right">
            {onDownload && (
              <>
                <button type="button" className="rd-pv-ghost" data-rd-pv-download="true" onClick={onDownload}>
                  下载原件
                </button>
                <span className="rd-pv-vsep" aria-hidden="true" />
              </>
            )}
            <button
              type="button"
              className="rd-pv-close"
              data-rd-pv-close="true"
              aria-label="关闭预览"
              title="关闭预览 (Esc)"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>

        <div className="rd-pv-main">
          {entries && (
            <nav className="rd-pv-tree" aria-label={hasGerber ? 'Gerber 视图与图层' : '压缩包目录'}>
              {hasGerber ? (
                <>
                  <div className="rd-pv-views" data-rd-pv-section="views">
                    <div className="rd-pv-sec-head"><span>可预览视图</span></div>
                    <button
                      type="button"
                      className={`rd-pv-view-btn${current?.board ? ' is-active' : ''}`}
                      onClick={() => navigate([{ ...rootFile, board: true }])}
                    >
                      <span>PCB 多层合成图</span>
                    </button>
                    {gerberViews.map(({ entry, view }) =>
                      view.previewable ? (
                        <button
                          type="button"
                          key={entry.name}
                          title={entry.name}
                          className={`rd-pv-view-btn${current?.member === entry.name ? ' is-active' : ''}`}
                          onClick={() => navigate([member(entry)])}
                        >
                          <span>{view.label}</span>
                        </button>
                      ) : (
                        <div key={entry.name} className="rd-pv-view-muted" title={`${entry.name}（请下载原件查看）`}>
                          <span>{view.label}</span>
                          <small>原件</small>
                        </div>
                      ),
                    )}
                  </div>

                  <div ref={setLayersSlot} data-rd-pv-section="layers" />

                  <details className="rd-pv-raw-layers" data-rd-pv-section="raw-layers">
                    <summary>原始层文件 ({rawLayerEntries.length})</summary>
                    <div className="rd-pv-raw-list">
                      {rawLayerEntries.map(entry => (
                        <div key={entry.name} className="rd-pv-raw-item" title={entry.name}>
                          <span>{entry.name.split('/').pop()}</span>
                          {entry.layer && <small>{entry.layer}</small>}
                        </div>
                      ))}
                    </div>
                  </details>
                </>
              ) : (
                <Tree entries={entries} open={e => navigate([member(e)])} />
              )}
            </nav>
          )}

          <section className={`rd-pv-content${isFlush ? ' is-flush' : ''}`}>
            {error ? (
              <div className="rd-pv-center-box"><div role="alert">{error}</div></div>
            ) : effectiveFile ? (
              <Content
                key={JSON.stringify(effectiveFile)}
                file={effectiveFile}
                request={request}
                onClose={onClose}
                onDownload={onDownload}
                open={openCompanion}
                pdfs={pdfs}
                archives={archives}
                toolbarSlot={toolbarSlot}
                layersSlot={hasGerber && current?.board ? layersSlot : null}
                hasCompanionPdf={Boolean(companionPdf)}
                renderedImage={renderedImage}
              />
            ) : entries ? (
              <div className="rd-pv-center-box">
                <span>{entries.length ? '选择文件在线预览' : '压缩包为空'}</span>
              </div>
            ) : (
              <div className="rd-pv-center-box">
                <span role="status">正在校验并读取目录…</span>
              </div>
            )}
          </section>
        </div>
      </div>
    </Overlay>
  );
}
