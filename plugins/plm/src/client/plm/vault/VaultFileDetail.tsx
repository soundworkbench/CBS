import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import type { PlmVaultFile } from '../../../shared/plm/vault';
import { parseVaultFileNote, vaultLevelLabel } from '../../../shared/plm/vault';
import { isTerminalEncryptedHeader, isTerminalEncryptedJsonPayload } from '../../../shared/drawingPreview';
import { useWorkbenchCapabilities } from '../../access-control/AccessControlContext';
import { OverlayHostContext } from '../../ui/Overlay';
import { deferPanel } from '../../deferPanel';
import { RdSelect } from '../../ui/RdSelect';
import { VaultSheet } from './VaultSheet';
import { getVaultPreviewBlockReason, requestPreview } from './VaultThumbnail';
import { formatBytes, renderVaultLifecycleBadge, templateNumber } from './vaultShared';
import type { VaultFilesTableProps } from './VaultFilesTable';
import type { DrawingDiffSummaryPayload, DrawingDiffKind } from '../../../shared/drawing-diff/types';

const Preview = deferPanel(() => import('../../preview/Preview').then(m => m.Preview));

function drawingKind(file: PlmVaultFile): DrawingDiffKind | undefined {
  if (/\.pdf$/i.test(file.fileName)) return 'pdf_2d';
  if (/\.dxf$/i.test(file.fileName)) return 'dxf_2d';
  if (file.fileCategory === 'ecad_sch' || file.fileCategory === 'ecad_pcb') return file.fileCategory;
}

type Comparison = { base: PlmVaultFile; file: PlmVaultFile; canWrite: boolean };
const DrawingDiffWorkbench = deferPanel<Comparison>(() => import('../../drawing-diff/index.js').then(m =>
  function RevisionPair({ base, file, canWrite }: Comparison) {
    const api = m.useDrawingDiffApi(null);
    const [summary, setSummary] = useState<DrawingDiffSummaryPayload>();
    const [urls, setUrls] = useState<string[]>([]);
    const [error, setError] = useState('');
    const kind = drawingKind(file);
    useEffect(() => {
      if (!kind || kind !== drawingKind(base)) return;
      let active = true;
      const objects: string[] = [];
      void api.analyzeDiff({ base_file_id: base.id, compare_file_id: file.id, drawing_kind: kind, save_session: false })
        .then(async ({ summary }) => {
          if (!active) return;
          setSummary(summary);
          if (canWrite || !summary.has_visual_preview) return;
          const blobs = await Promise.all([base, file].map(f => api.fetchPreviewBlob(f.id)));
          if (!active) return;
          for (const { blob } of blobs) objects.push(URL.createObjectURL(blob));
          setUrls(objects);
        }).catch(() => { if (active) setError('当前版本暂无法进行图形比对，请检查文件格式与查看权限。'); });
      return () => {
        active = false;
        objects.forEach(url => URL.revokeObjectURL(url));
      };
    }, [api, base, file, kind, canWrite]);

    return <section style={{ overflowWrap: 'anywhere' }}>
      {[base, file].map(f => <p key={f.fileId}>{f.version} · {formatBytes(f.sizeBytes)} · {f.uploadedAt} · {f.sha256}</p>)}
      {error || (!kind || kind !== drawingKind(base) ? '此格式支持版本、大小与指纹比对。'
        : !summary ? '正在比对…' : canWrite
          ? <m.DrawingDiffWorkbench initialDrawingKind={kind} initialSummary={summary}
              initialCandidates={[summary.base_file, summary.compare_file].map((snapshot, i) => ({
                ...snapshot, drawing_kind: kind, accessible: true,
                uploaded_at: i ? file.uploadedAt : base.uploadedAt,
                preview_url: i ? summary.compare_preview_url : summary.base_preview_url,
              }))} />
          : <m.DrawingOverlayCanvas baseLabel={base.fileName} compareLabel={file.fileName}
            baseImageUrl={urls[0]} compareImageUrl={urls[1]} diffSummary={summary} pageNumber={1} markups={[]} />)}
    </section>;
  }));

export function controlledPath(file: PlmVaultFile) {
  const meta = file.metadata ?? parseVaultFileNote(file.note, file.fileName);
  return meta.archivePath || [file.docMasterId, file.fileName].filter(Boolean).join('/');
}

const fileRef = (f: PlmVaultFile) => ({ id: f.fileId, name: f.fileName, size: f.sizeBytes, version: f.version });

export function VaultFileDetail({ file, table, close, isolated, onEncrypted }: {
  file: PlmVaultFile; table: VaultFilesTableProps; close: () => void;
  isolated: boolean; onEncrypted: (id: string) => void;
}) {
  const { capabilities: { canDownloadVault, canManageVault } } = useWorkbenchCapabilities();
  const { library, historyMap, historyLoadingMaster, onDownloadFile, onOpenUploadDrawer } = table;
  const { canWrite, branch, members, directory } = library!;
  const [full, setFull] = useState(false);
  const [compare, setCompare] = useState(false);
  const [baseId, setBaseId] = useState<number>();
  const revisions = historyMap[file.docMasterId]?.items ?? [];
  const position = revisions.findIndex(rev => rev.fileId === file.fileId);
  const others = revisions.filter(f => f.id !== file.id);
  const base = others.find(f => f.id === baseId) ?? revisions[position - 1] ?? others[0];
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const meta = file.metadata ?? parseVaultFileNote(file.note, file.fileName);
  const path = controlledPath(file);
  const locked = branch?.rows.find(row => row.path === path)?.lock;
  const code = members?.get(file.fileId);
  const pkg = directory?.items.find(p => p.package_code === code || (meta.archivePath && meta.archivePath.split('/').includes(p.package_code)));
  const template = templateNumber(file.note);
  const canRevise = canManageVault && file.isLatest && file.lifecycle !== '已作废';
  const revise = () => { close(); onOpenUploadDrawer(file); };
  const replacement = revisions.find(rev => rev.isLatest && rev.lifecycle !== '已作废');
  const request = useCallback(async (id: string, query: URLSearchParams, signal: AbortSignal) => {
    const res = await requestPreview(id, query, signal);
    if (id === file.fileId && !query.has('member') && res.ok && !signal.aborted) {
      if (res.headers.get('X-RD-Preview-Encrypted') === 'terminal-lock') onEncrypted(id);
      else if (query.get('preview') === 'file' && res.body) {
        const reader = res.clone().body?.getReader();
        const first = await reader?.read();
        void reader?.cancel();
        if (first?.value && !signal.aborted && (isTerminalEncryptedHeader(first.value) ||
            isTerminalEncryptedJsonPayload(first.value))) onEncrypted(id);
      }
    }
    return res;
  }, [file.fileId, onEncrypted]);
  const previewBlock = getVaultPreviewBlockReason(file, pkg);
  const canFullPreview = !previewBlock;
  return <VaultSheet
    title={file.fileName}
    code={file.sapCode || file.docMasterId}
    status={renderVaultLifecycleBadge(file.lifecycle)}
    wide={full || compare}
    onClose={close}
    onOpenFullDetail={!compare && canFullPreview ? () => setFull(!full) : undefined}
    fullDetailLabel={full ? '返回详情' : '完整看图'}
    tools={compare ? <Button size="sm" variant="ghost" onClick={() => setCompare(false)}>返回详情</Button> : undefined}>
    {compare && base ? <>
      <RdSelect aria-label="历史版本" value={base.id} onValueChange={v => setBaseId(Number(v))}
        options={others.map(f => ({ value: f.id, label: f.version }))} />
      <DrawingDiffWorkbench key={base.id} base={base} file={file} canWrite={canWrite} />
    </> : <>
      <style>{previewStyle}</style>
      <div className="plm-preview-host" data-plm-vault-preview={file.fileId} ref={setHost}
        style={{ height: full ? 'calc(100dvh - 84px)' : 'clamp(310px, 47dvh, 580px)' }}>
        {isolated ? <div className="plm-empty" data-rd-pv-encrypted="true">
          <strong>密文隔离 · 待明文替换</strong>
          <p>文件受终端加密保护，请在授权终端导出明文受控版后重传。</p>
          {canManageVault && (canRevise || replacement) && <button type="button" className="cs-btn cs-btn--secondary"
            onClick={() => { close(); onOpenUploadDrawer(canRevise ? file : replacement); }}>明文重传</button>}
          {!canManageVault && canWrite && branch && <button type="button" className="cs-btn cs-btn--secondary"
            disabled={branch.busy || !!branch.error} onClick={() => { close(); branch.upload(path); }}>在设计分支重传明文</button>}
        </div> : previewBlock ? <div className="plm-empty" data-plm-vault-preview-blocked={previewBlock.code}
          style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, height: '100%', padding: 24, textAlign: 'center' }}>
          <strong>{previewBlock.title}</strong>
          <p style={{ margin: 0 }}>{previewBlock.message}</p>
        </div> :
          host && <OverlayHostContext.Provider value={host}>
            <Preview file={fileRef(file)} request={request}
              siblings={table.filteredFiles.filter(f => file.sapCode && f.sapCode === file.sapCode).map(fileRef)}
              onClose={full ? () => setFull(false) : close} />
          </OverlayHostContext.Provider>}
      </div>
      {!full && <div style={{ overflowWrap: 'anywhere', wordBreak: 'break-all', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, paddingTop: 14 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {canWrite && <button type="button" className="cs-btn cs-btn--secondary"
            disabled={!branch || branch.busy || !!branch.error} onClick={() => branch?.toggleLock(path)}>
            {locked ? '释放独占锁' : '独占检出'}</button>}
          <button type="button" className="cs-btn cs-btn--secondary" disabled={!base || isolated}
            onClick={() => setCompare(true)}>与历史版本比对</button>
          {canRevise && !isolated && <button type="button" className="cs-btn cs-btn--secondary" onClick={revise}>升版上传</button>}
          {canManageVault && file.lifecycle === 'WIP' && file.isLatest && !file.supersededByFileId &&
            <button type="button" className="cs-btn cs-btn--secondary" disabled={!!table.busyFileId}
              onClick={() => { close(); table.onReleaseAction(file, 'release'); }}>发布受控</button>}
          {canManageVault && file.lifecycle === '已发布' &&
            <button type="button" className="cs-btn cs-btn--secondary" disabled={!!table.busyFileId}
              onClick={() => { close(); table.onReleaseAction(file, 'obsolete'); }}>作废</button>}
          {canDownloadVault && <button type="button" className="cs-btn cs-btn--secondary" onClick={() => onDownloadFile(file)}>安全下载原件</button>}
        </div>
        <strong>版本链历史</strong>
        {historyLoadingMaster === file.docMasterId ? '正在读取版本链…' : !revisions.length ? '暂无版本记录' :
          revisions.map(rev => <div key={rev.fileId}>{rev.version} · {rev.uploadedAt.slice(0, 10)} · {rev.uploadedBy} {renderVaultLifecycleBadge(rev.lifecycle)}
            {canDownloadVault && <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs" onClick={() => onDownloadFile(rev)}>下载该版</button>}
          </div>)}
        {Object.entries({
          图纸包: pkg?.package_name ?? code, 料号: file.sapCode, 受控模板编号: template,
          版本: file.version, 密级: meta.confidentiality && vaultLevelLabel[meta.confidentiality],
          用途: meta.purpose, 来源: meta.source, 归档路径: meta.archivePath,
          物理锁: file.lifecycle === '已发布' ? '0444 · 只读' : '—', 'SHA-256': file.sha256,
        }).map(([label, value]) => <div key={label} style={{ display: 'grid', gridTemplateColumns: '100px minmax(0,1fr)' }}>
          <span className="plm-muted">{label}</span><span>{value || '—'}</span>
        </div>)}
      </div>}
    </>}
  </VaultSheet>;
}

const previewStyle = `
.plm-preview-host {position:relative;isolation:isolate;overflow:hidden;background:var(--muted);border-radius:10px}
.plm-preview-host .rd-preview {position:absolute;inset:0;padding:0;backdrop-filter:none}
.plm-preview-host .rd-pv-shell {box-shadow:none;max-width:none}
.plm-preview-host .rd-pv-h-right,.plm-preview-host .rd-pv-fname,.plm-preview-host .rd-pv-ver {display:none}
.plm-preview-host .rd-pv-header {grid-template-columns:auto minmax(0,1fr);overflow:auto}
.plm-preview-host .rd-pv-header:not(:has(.rd-pv-tools,.rd-pv-seg)) {display:none}
.plm-preview-host .rd-pv-tree {flex-basis:min(32%,240px);min-width:0}
.plm-preview-host .plm-vault-preview-frame,.plm-preview-host .plm-vault-preview-pdf {height:100%;width:100%}
`;
