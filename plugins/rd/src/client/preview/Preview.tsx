import React, { useEffect, useState } from 'react';
import { dxfLimit, previewKind, type Board, type PreviewEntry, type PreviewMode, type Structure } from '../../shared/drawingPreview';
import { deferPanel } from '../deferPanel';
import { Overlay } from '../ui/Overlay';
import { VaultPreviewMedia } from '../plm/vault/vaultShared';
import { Canvas } from './Canvas';
import { parseDrawing } from './dxf';
import { styles } from './styles';

const Viewer = deferPanel(() => import('../plm/Plm3dViewerModal').then(m => m.Plm3dViewerModal));

type FileRef = { id: string; name: string; member?: string; size?: number };
type Props = {
  file: FileRef;
  siblings?: FileRef[];
  request: (id: string, query: URLSearchParams, signal: AbortSignal) => Promise<Response>;
  onClose: () => void;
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
        ? <button type="button" key={entry.name} title={entry.name} onClick={() => open(entry)}>{label}</button>
        : <span key={entry.name}>{label}{entry.layer && ' · ' + entry.layer}</span>;
    })}
  </>;
}

export function Pages({ data, pdfs, archives = [], open }: {
  data: Structure; pdfs: FileRef[]; archives?: FileRef[]; open: (file: FileRef) => void;
}) {
  const [search, setSearch] = useState('');
  const term = search.toLowerCase().trim();
  const matches = data.pages.filter(p => [p.name, ...p.refs].some(s => s.toLowerCase().includes(term)));
  return <>
    <div className="rd-pv-tools">
      <strong>原理图结构</strong>
      <span>{data.streams} 个数据流 · {data.pages.length} 项 · {data.pages.reduce((n, p) => n + p.refs.length, 0)} 个候选位号</span>
      {data.truncated && <small>仅展示部分结果</small>}
      <small>OrCAD .DSN 为专有二进制原理图格式，当前展示结构目录与候选位号；完整矢量图纸请查看同包 PDF 或压缩包。</small>
      {pdfs.map(p => <button type="button" key={p.member ?? p.id} onClick={() => open(p)}>打开配套 PDF · {p.name}</button>)}
      {archives.map(a => <button type="button" key={a.id} onClick={() => open(a)}>打开配套压缩包 · {a.name}</button>)}
    </div>
    <input aria-label="检索页名或位号" placeholder="检索页名或位号" value={search} onChange={e => setSearch(e.target.value)} />
    <div className="rd-pv-result">
      {!matches.length && '没有匹配的页或位号'}
      {matches.map(p => <article key={p.name}><strong>{p.name}</strong><div>{p.refs.join(' · ') || '未识别到位号'}</div></article>)}
    </div>
  </>;
}

async function load(request: Props['request'], file: FileRef, mode: PreviewMode, signal: AbortSignal) {
  const query = new URLSearchParams({ preview: mode });
  if (file.member) query.set('member', file.member);
  const response = await request(file.id, query, signal);
  if (!response.ok) throw Error('无法预览，请检查角色权限、会签状态、文件格式及大小');
  if (mode === 'file') return response;
  return (await response.json()).data;
}

function Content({ file, request, open, pdfs, archives, onClose }: Props & {
  file: Selection; open: (f: FileRef) => void; pdfs: FileRef[]; archives: FileRef[];
}) {
  const [error, fail] = useState('');
  const [board, setBoard] = useState<Board>();
  const [drawing, setDrawing] = useState<ReturnType<typeof parseDrawing>>();
  const [structure, setStructure] = useState<Structure>();
  const [url, setUrl] = useState('');
  const kind = previewKind(file.name);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    let objectUrl = '';
    async function start() {
      if (file.board || kind === 'structure') {
        const result = await load(request, file, file.board ? 'board' : 'structure', signal);
        if (!signal.aborted) file.board ? setBoard(result) : setStructure(result);
        return;
      }
      if (kind === 'dxf' && (file.size || 0) > dxfLimit) throw Error('DXF 预览上限为 10 MiB');
      const response: Response = await load(request, file, 'file', signal);
      const blob = await response.blob();
      if (signal.aborted) return;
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
  }, [file, request, kind]);
  if (error) return <div role="alert">{error}</div>;
  if (board || drawing) return <Canvas board={board} drawing={drawing} />;
  if (structure) return <Pages data={structure} open={open} pdfs={pdfs} archives={archives} />;
  if (!url) return <div role="status">正在校验并加载图档…</div>;
  if (kind === 'model') {
    const hasGlobalBase = typeof window !== 'undefined' &&
      typeof (window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__ === 'string' &&
      String((window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__).trim().length > 0;
    return <Viewer readOnly file={{ fileName: file.name, fileId: file.id, sapCode: '' }}
      assetBaseUrl={hasGlobalBase ? undefined : '/workbench-assets/occt/'} modelUrl={url} onClose={onClose} />;
  }
  return <VaultPreviewMedia image={kind === 'image'} blobUrl={url} fileName={file.name} />;
}

export function Preview({ file, request, siblings = [], onClose }: Props) {
  const [rootFile, setRootFile] = useState<FileRef>(file);
  const [returnFile, setReturnFile] = useState<FileRef | null>(null);
  const archive = previewKind(rootFile.name) === 'archive';
  const [entries, setEntries] = useState<PreviewEntry[]>();
  const [error, fail] = useState('');
  const [stack, navigate] = useState<Selection[]>(archive ? [] : [rootFile]);
  const current = stack.at(-1);
  const backTarget = stack.at(-2) ?? (archive && current ? rootFile : returnFile);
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
  useEffect(() => {
    if (!archive) return;
    const controller = new AbortController();
    load(request, rootFile, 'list', controller.signal)
      .then(items => { if (!controller.signal.aborted) setEntries(items); })
      .catch(e => { if (!controller.signal.aborted) fail(e.message); });
    return () => controller.abort();
  }, [archive, rootFile, request]);
  const member = (e: PreviewEntry): FileRef => ({ id: rootFile.id, name: e.name, member: e.name, size: e.size });
  const pdfs = (archive ? (entries || []).filter(e => !e.directory).map(member) : siblings)
    .filter(f => previewKind(f.name) === 'pdf');
  const archives = siblings.filter(f => f.id !== rootFile.id && previewKind(f.name) === 'archive');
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
  return <Overlay className="rd-preview" aria-label="受控图档预览" onRequestClose={close}>
    <style data-rd-preview-styles="">{styles}</style>
    <header>
      {backTarget && <button type="button" onClick={back}>
        {previewKind(backTarget.name) === 'archive' ? '返回压缩包' : '返回原理图'}
      </button>}
      <strong title={rootFile.name}>{current?.board ? '电路板叠层' : current?.name || rootFile.name}</strong>
      <button type="button" onClick={onClose}>关闭预览</button>
    </header>
    <div className="rd-pv-main">
      {entries && <nav className="rd-pv-tree" aria-label="压缩包目录">
        {entries.some(e => e.layer) && <button type="button" onClick={() => navigate([{ ...rootFile, board: true }])}>PCB 多层看图</button>}
        <Tree entries={entries} open={e => navigate([member(e)])} />
      </nav>}
      <section className="rd-pv-content">
        {error ? <div role="alert">{error}</div> : current
          ? <Content key={JSON.stringify(current)} file={current} request={request} onClose={close}
              open={openCompanion} pdfs={pdfs} archives={archives} />
          : entries ? <span>{entries.length ? '选择文件在线预览' : '压缩包为空'}</span> : '正在校验并读取目录…'}
      </section>
    </div>
  </Overlay>;
}
