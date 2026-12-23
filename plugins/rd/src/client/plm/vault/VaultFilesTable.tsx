import { useWorkbenchCapabilities } from '../../access-control/AccessControlContext';
import { parseVaultFileNote, vaultLevelLabel } from '../../../shared/plm/vault';
import { SingleFacet, useVisibleColumns } from '../../ui/tableFilters';
import { PlmServerTable } from '../PlmServerTable';
import { Popover, PopoverContent, PopoverTrigger, StatusPill, type WorkbenchColumn } from '@soundworkbench/workbench-kit/patterns';
import React from 'react';
import { LayoutGrid, ListChecks, Lock } from 'lucide-react';
import { RdSelect } from '../../ui/RdSelect';
import { domains, spaceName, type Directory, type Domain } from './directory';
import { controlledPath, VaultFileDetail } from './VaultFileDetail';
import { VaultThumbnail, encryptedHint } from './VaultThumbnail';
import { GitVaultWorkbenchLazy } from './lazy';
import { VaultSheet } from './VaultSheet';
import type { BranchLibrary, TreeFileRow } from './GitVaultWorkbenchLazy';
import { is3dViewableFileName } from '../viewer3d/fileTypes';
import type {
  PlmVaultFile,
  PlmVaultFileCategory,
  PlmVaultFileLifecycle,
  PlmVaultHistoryResponse,
} from '../../../shared/plm/index.js';
import {
  formatBytes,
  renderVaultLifecycleBadge,
  vaultCategoryLabel,
  VAULT_CATEGORIES,
  VAULT_CATEGORY_LABELS,
} from './vaultShared.js';

export interface VaultFilesTableProps {
  library?: {
    canWrite: boolean;
    branch?: BranchLibrary;
    setBranch: (state: BranchLibrary) => void;
    onToast?: (message: string) => void;
    onTemplates?: () => void;
    domain: Domain;
    directory?: Directory;
    product?: string;
    packageCode?: string;
    members?: Map<string, string>;
    paths?: TreeFileRow[];
    onDomainChange: (next: Domain) => void;
  };
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  actions?: React.ReactNode;
  loading: boolean;
  errorMsg?: string | null;
  onRetry?: () => void;
  filteredFiles: PlmVaultFile[];
  totalCount?: number;
  currentPage?: number;
  pageSize?: number;
  totalPages?: number;
  catFilter: 'ALL' | PlmVaultFileCategory;
  lcFilter: 'ALL' | PlmVaultFileLifecycle;
  busyFileId: string | null;
  expandedHistoryFileId: string | null;
  historyMap: Record<string, PlmVaultHistoryResponse>;
  historyLoadingMaster: string | null;
  sodReleaseTarget: { file: PlmVaultFile; message: string } | null;
  sodOverrideReason: string;
  onCatFilterChange: (next: 'ALL' | PlmVaultFileCategory) => void;
  onLcFilterChange: (next: 'ALL' | PlmVaultFileLifecycle) => void;
  onPrevPage?: () => void;
  onNextPage?: () => void;
  onSodOverrideReasonChange: (val: string) => void;
  onCancelSodPrompt: () => void;
  onOpenUploadDrawer: (reviseTarget?: PlmVaultFile) => void;
  onOpenPreviewDrawer: (file: PlmVaultFile) => void;
  onRowClick?: (file: PlmVaultFile) => void;
  onOpen3dViewer?: (file: PlmVaultFile) => void;
  onToggleHistory: (fileId: string, docMasterId: string) => void;
  onDownloadFile: (file: PlmVaultFile) => void;
  onReleaseAction: (
    file: PlmVaultFile,
    action: 'release' | 'obsolete',
    overrideReason?: string,
  ) => void;
}

function formatCount(n: number): string {
  return n.toLocaleString('zh-CN');
}

export function VaultFilesTable(props: VaultFilesTableProps) {
  const {
    library,
    searchQuery = '',
    onSearchChange,
    actions,
    loading,
    errorMsg = null,
    onRetry,
    filteredFiles,
    totalCount,
    currentPage = 1,
    pageSize = 50,
    totalPages,
    catFilter,
    lcFilter,
    busyFileId,
    expandedHistoryFileId,
    sodReleaseTarget,
    sodOverrideReason,
    onCatFilterChange,
    onLcFilterChange,
    onPrevPage,
    onNextPage,
    onSodOverrideReasonChange,
    onCancelSodPrompt,
    onOpenUploadDrawer,
    onOpenPreviewDrawer,
    onRowClick,
    onOpen3dViewer,
    onToggleHistory,
    onDownloadFile,
    onReleaseAction,
  } = props;
  const { capabilities: { canManageVault, canDownloadVault } } = useWorkbenchCapabilities();
  const [menuFile, setMenuFile] = React.useState<string>();
  const [preview, select] = React.useState<PlmVaultFile>();
  const [grid, setGrid] = React.useState(false);
  const [path, setPath] = React.useState<string>();
  const [encrypted, setEncrypted] = React.useState(new Set<string>());
  const markEncrypted = React.useCallback((id: string) => setEncrypted(prev =>
    prev.has(id) ? prev : new Set([...prev, id])), []);
  const isolated = (file: PlmVaultFile) => encrypted.has(file.fileId) || encryptedHint(file);
  const branch = library?.branch;
  const paths = library?.paths;
  const pathRow = paths?.find(row => row.path === path);
  const activePreview = !paths && preview && filteredFiles.find(file => file.fileId === preview.fileId);
  const open = (file: PlmVaultFile) => {
    if (!library) return (onRowClick ?? onOpenPreviewDrawer)(file);
    select(file);
    if (expandedHistoryFileId !== file.fileId) onToggleHistory(file.fileId, file.docMasterId);
  };
  const locks = React.useMemo(() => new Set(branch?.rows.filter(row => row.lock).map(row => row.path)), [branch?.rows]);
  const locked = (file: PlmVaultFile) => locks.has(controlledPath(file));
  const canUpload = library?.canWrite;
  const upload = () => {
    if (!paths && canManageVault) onOpenUploadDrawer();
    else branch?.upload();
  };
  const products = new Set(library?.directory?.items.map(pkg => spaceName(pkg.product_name)));
  const product = library?.product ?? (products.size === 1 ? [...products][0] : '全部产品');
  const itemCount = paths?.length ?? filteredFiles.length;
  const display = useVisibleColumns({
    fileCategory: '文件类别', sapCode: '归属 SAP 料号', version: '版本',
    sizeBytes: '文件大小', lifecycle: '受控状态',
  });
  const resolvedTotal = typeof totalCount === 'number' ? totalCount : filteredFiles.length;
  const resolvedTotalPages = Math.max(
    1,
    typeof totalPages === 'number' ? totalPages : Math.ceil(resolvedTotal / Math.max(1, pageSize)),
  );
  const pageStart = resolvedTotal === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const pageEnd =
    resolvedTotal === 0
      ? 0
      : Math.min(resolvedTotal, (currentPage - 1) * pageSize + itemCount);

  return (
    <div data-plm-vault-files="true">
      {activePreview && <VaultFileDetail key={activePreview.fileId} table={props} file={activePreview}
        isolated={isolated(activePreview)} onEncrypted={markEncrypted} close={() => select(undefined)} />}
      {pathRow && branch && <VaultSheet title={pathRow.path} onClose={() => setPath(undefined)}>
        <VaultThumbnail name={pathRow.path} />
        <p>{pathRow.versionLabel} · {pathRow.lock ? '已检出' : '可检出'}</p>
        {canUpload && <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="cs-btn cs-btn--secondary" disabled={branch.busy}
            onClick={() => branch.toggleLock(pathRow.path)}>{pathRow.lock ? '释放独占锁' : '独占检出'}</button>
          <button type="button" className="cs-btn cs-btn--secondary"
            onClick={() => { setPath(undefined); branch.upload(pathRow.path); }}>上传新版</button>
        </div>}
      </VaultSheet>}
      <div className="plm-library-tools">
        {library && <>
          <strong className="plm-node-label" style={{ maxWidth: 150 }} title={product}>{product}</strong>
          <GitVaultWorkbenchLazy mode="version_space" canWrite={library.canWrite} onToast={library.onToast}
            defaultPackageCode={library.packageCode} onLibraryChange={library.setBranch} />
          <RdSelect aria-label="大类筛选" value={library.domain}
            options={domains.map(value => ({ value, label: value === '全部' ? '全部大类' : value }))}
            onValueChange={v => { library.onDomainChange(v as Domain); onCatFilterChange('ALL'); }} />
          {library.domain === '文档' && canUpload && <button type="button" className="cs-btn cs-btn--secondary"
            onClick={library.onTemplates}>模板编号</button>}
        </>}
        {!paths && <>
          <SingleFacet<PlmVaultFileCategory>
            title="文件类别"
            value={catFilter}
            onChange={onCatFilterChange}
            options={VAULT_CATEGORIES.map((c) => ({ value: c, label: VAULT_CATEGORY_LABELS[c] }))}
          />
          <SingleFacet<PlmVaultFileLifecycle> title="受控状态" value={lcFilter} onChange={onLcFilterChange}
            options={[
              { value: 'WIP', label: '设计中' },
              { value: '已发布', label: '已发布' },
              { value: '已作废', label: '已作废' },
            ]} />
          {!grid && display.toggle}
        </>}
        <div className="plm-seg-inline" aria-label="视图">
          <button type="button" title="网格" aria-label="网格" className="plm-seg-btn" aria-pressed={grid} onClick={() => setGrid(true)}><LayoutGrid size={16} /></button>
          <button type="button" title="列表" aria-label="列表" className="plm-seg-btn" aria-pressed={!grid} onClick={() => setGrid(false)}><ListChecks size={16} /></button>
        </div>
        {onSearchChange && <input id="plmVaultSearch" type="search" className="plm-inline-search" placeholder="搜索文件或料号"
          aria-label="搜索图档与外发仓" value={searchQuery} onChange={e => onSearchChange(e.target.value)} />}
        {actions}
        {canUpload && <button className="cs-btn cs-btn--primary" type="button" data-plm-vault-upload-btn="true"
          disabled={!!(paths || !canManageVault) && (!branch || branch.busy || !!branch.error)} style={{ position: 'sticky', right: 0 }} onClick={upload}>上传新版</button>}
      </div>
      {branch?.error && !paths && <small role="status">设计分支暂不可用</small>}

      {errorMsg && (
        <div
          className="cs-alert cs-alert--danger"
          role="alert"
          data-plm-vault-error="true"
          style={{
            margin: '0 16px 12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span>受控电子仓加载失败：{errorMsg}</span>
          {onRetry && (
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              data-plm-vault-retry="true"
              onClick={onRetry}
            >
              重试
            </button>
          )}
        </div>
      )}

      {canManageVault && sodReleaseTarget && (
        <div className="cs-alert cs-alert--warning" style={{ margin: '0 16px 12px' }}>
          <div>{sodReleaseTarget.message}</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' }}>
            <input
              type="text"
              className="plm-input"
              placeholder="试点自审特批原因（至少 4 个字，记入受控备注）"
              value={sodOverrideReason}
              onChange={(e) => onSodOverrideReasonChange(e.target.value)}
            />
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              disabled={
                busyFileId === sodReleaseTarget.file.fileId || sodOverrideReason.trim().length < 4
              }
              onClick={() => onReleaseAction(sodReleaseTarget.file, 'release', sodOverrideReason)}
            >
              特批发布
            </button>
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              onClick={onCancelSodPrompt}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {grid ? <div className="plm-file-grid" data-plm-vault-grid="true">
        {paths ? paths.map(row => <button type="button" key={row.path} onClick={() => setPath(row.path)}>
          <VaultThumbnail name={row.path} />
          <span style={{ display: 'grid', padding: 12, gap: 8 }}>
            <strong className="plm-node-label" title={row.path}>{row.path}</strong>
            {row.versionLabel} · {row.lock ? '已检出' : '可检出'}
          </span>
        </button>) : filteredFiles.map(f => <button type="button" key={f.fileId} onClick={() => open(f)}>
          <VaultThumbnail name={f.fileName} file={f} isolated={isolated(f)} onEncrypted={markEncrypted} />
          <span style={{ display: 'grid', padding: 12, gap: 8 }}>
            <strong className="plm-node-label" title={f.fileName}>{f.fileName}</strong>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {f.version} {locked(f) && <Lock size={13} aria-label="已检出" />}
              <span style={{ marginLeft: 'auto' }}>{renderVaultLifecycleBadge(f.lifecycle)}</span>
            </span>
          </span>
        </button>)}
        {!itemCount && <div className="plm-empty">{loading ? '正在加载…' : '暂无匹配图档'}</div>}
      </div> : paths ? <PlmServerTable<TreeFileRow> name="vault-files" label="分支文件" rows={paths}
        rowKey={row => row.path} loading={loading} empty={loading ? '正在加载…' : '当前分支暂无文件'}
        onSelect={row => setPath(row.path)} columns={[
          { key: 'path', header: '文件名', cell: row => <span style={{ display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 }}>
            <VaultThumbnail small name={row.path} />
            <span
              style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 280 }}
              title={row.path}
            >
              {row.path}
            </span>
          </span> },
          { key: 'version', header: '版本', cell: row => <span className="rd-col-nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>{row.versionLabel}</span> },
          { key: 'lock', header: '检出状态', cell: row => <StatusPill tone={row.lock ? 'warn' : 'quiet'}>{row.lock ? '已检出' : '可检出'}</StatusPill> },
        ]} /> : <PlmServerTable<PlmVaultFile>
        name="vault-files" label="受控电子仓文件" rows={filteredFiles} rowKey={file => file.fileId}
        loading={loading} empty={loading ? '正在加载受控电子仓…' : '当前筛选条件下暂无受控文件'}
        onSelect={open}
        columns={([
          { key: 'fileName', header: '受控文件', cell: f => {
            const { confidentiality } = f.metadata ?? parseVaultFileNote(f.note, f.fileName);
            return <div className="rd-col-nowrap" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <VaultThumbnail small name={f.fileName} file={f} isolated={isolated(f)} onEncrypted={markEncrypted} />
              {locked(f) && <Lock size={13} aria-label="已检出" />}
              <span className="plm-file-name" title={f.fileName}
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: 240,
                  whiteSpace: 'nowrap',
                  wordBreak: 'normal',
                  fontFamily: 'inherit',
                  fontSize: 'inherit',
                }}>
                {f.fileName}
              </span>
              {confidentiality && <StatusPill tone="info">{vaultLevelLabel[confidentiality]}</StatusPill>}
            </div>;
          } },
          { key: 'fileCategory', header: '文件类别', cell: f => (
            <span className="rd-col-nowrap">{vaultCategoryLabel(f.fileCategory)}</span>
          ) },
          { key: 'sapCode', header: '归属 SAP 料号', cell: f => (
            f.sapCode ? (
              <span
                className="rd-col-nowrap"
                style={{
                  display: 'inline-block',
                  maxWidth: 180,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  fontVariantNumeric: 'tabular-nums',
                }}
                title={f.sapCode}
              >
                {f.sapCode}
              </span>
            ) : (
              <span style={{ color: 'var(--muted-foreground)' }}>—</span>
            )
          ) },
          { key: 'version', header: '版本', cell: f => (
            <div className="rd-col-nowrap" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap' }}>
              <span style={{ fontVariantNumeric: 'tabular-nums', color: f.version ? undefined : 'var(--muted-foreground)' }}>
                {f.version || '—'}
              </span>
            </div>
          ) },
          { key: 'sizeBytes', header: <span className="rd-align-right">文件大小</span>, cell: f => (
            <span className="rd-col-nowrap rd-align-right">{formatBytes(f.sizeBytes)}</span>
          ) },
          { key: 'lifecycle', header: '受控状态', cell: f => <span className="rd-col-nowrap">{renderVaultLifecycleBadge(f.lifecycle)}</span> },
          { key: 'actions', header: <span className="rd-col-nowrap">操作</span>, cell: f => (
            <div
              className="plm-row-actions"
              data-plm-vault-actions="true"
              style={{ flexWrap: 'nowrap', whiteSpace: 'nowrap', justifyContent: 'flex-end' }}
              onClick={(e) => e.stopPropagation()}
            >
              {!isolated(f) && is3dViewableFileName(f.fileName) && onOpen3dViewer && (
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-xs"
                  data-plm-3d-open={f.fileId}
                  style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                  onClick={() => onOpen3dViewer(f)}
                >
                  3D 看图
                </button>
              )}
              <Popover open={menuFile === f.fileId} onOpenChange={open => setMenuFile(open ? f.fileId : undefined)}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="cs-btn cs-btn--secondary plm-btn-xs"
                    style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                  >
                    更多
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" style={{ display: 'grid', gap: 4, width: 132, padding: 6 }}
                  onClick={() => setMenuFile(undefined)}>
                  <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                    onClick={() => open(f)}>文件详情</button>
                  {canDownloadVault && <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                    disabled={busyFileId === f.fileId} onClick={() => onDownloadFile(f)}>下载</button>}
                  {canManageVault && f.isLatest && f.lifecycle !== '已作废' && (
                    <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                      data-plm-drawer-trigger="true" data-plm-vault-revise-btn={f.fileId}
                      onClick={() => onOpenUploadDrawer(f)}>升版上传</button>
                  )}
                  {canManageVault && f.lifecycle === 'WIP' && f.isLatest && !f.supersededByFileId && (
                    <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                      disabled={busyFileId === f.fileId} onClick={() => onReleaseAction(f, 'release')}>发布受控</button>
                  )}
                  {canManageVault && f.lifecycle === '已发布' && (
                    <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                      disabled={busyFileId === f.fileId} onClick={() => onReleaseAction(f, 'obsolete')}>作废</button>
                  )}
                </PopoverContent>
              </Popover>
            </div>
          ) },
        ] satisfies WorkbenchColumn<PlmVaultFile>[]).filter(c => display.visible(c.key))}
      />}
      {!loading && !errorMsg && !itemCount && (
        <div style={{ textAlign: 'center', paddingBottom: 12 }}>
          <button type="button" className="cs-btn cs-btn--secondary plm-btn-sm"
            onClick={() => {
              library?.onDomainChange('全部');
              onSearchChange?.('');
              onCatFilterChange('ALL');
              onLcFilterChange('ALL');
            }}>
            重置筛选
          </button>
        </div>
      )}
      <div
        className="plm-table-footer"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 12,
          padding: '10px 16px',
          borderTop: '1px solid var(--border)',
        }}
      >
        <div className="plm-pagination-controls" data-plm-vault-pagination="true">
          <span className="plm-muted" style={{ fontSize: 12 }} data-plm-vault-total-count="true">
            {resolvedTotal > 0
              ? `第 ${formatCount(pageStart)}–${formatCount(pageEnd)} / ${formatCount(resolvedTotal)} 份`
              : `共 ${formatCount(resolvedTotal)} 份`}
          </span>
          <span>每页 {pageSize} 条</span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-vault-page-prev="true"
            disabled={currentPage <= 1 || loading || !onPrevPage}
            onClick={onPrevPage}
          >
            上一页
          </button>
          <span className="plm-pagination-page" data-plm-vault-page-info="true">
            第 {formatCount(currentPage)} / {formatCount(resolvedTotalPages)} 页
          </span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-vault-page-next="true"
            disabled={currentPage >= resolvedTotalPages || loading || !onNextPage}
            onClick={onNextPage}
          >
            下一页
          </button>
        </div>
      </div>
    </div>
  );
}
