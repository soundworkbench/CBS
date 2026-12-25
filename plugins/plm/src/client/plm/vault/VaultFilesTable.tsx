import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionDisplayMode,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  StatusPill,
} from '@soundworkbench/workbench-kit/patterns';
import { useWorkbenchCapabilities } from '../../access-control/AccessControlContext';
import { parseVaultFileNote, vaultLevelLabel } from '../../../shared/plm/vault';
import { ensureKitRecordsStyles } from '../../ui/WorkbenchDensity';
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
  sidebar?: React.ReactNode;
  sidebarTitle?: string;
  sidebarActiveLabel?: string;
  sidebarActive?: boolean;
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
  onPageChange?: (page: number) => void;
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

const VAULT_LIFECYCLE_OPTIONS = [
  { value: 'WIP', label: '设计中' },
  { value: '已发布', label: '已发布' },
  { value: '已作废', label: '已作废' },
] as const;

const VAULT_FILTERS: readonly CollectionFilterDef<PlmVaultFile>[] = [
  {
    key: 'fileCategory',
    label: '文件类别',
    pinned: true,
    searchable: true,
    options: VAULT_CATEGORIES.map((c) => ({ value: c, label: VAULT_CATEGORY_LABELS[c] })),
  },
  {
    key: 'lifecycle',
    label: '受控状态',
    pinned: true,
    options: VAULT_LIFECYCLE_OPTIONS,
  },
];

const DISPLAY_MODES: readonly [CollectionDisplayMode, ...CollectionDisplayMode[]] = ['list', 'cards'];
const VAULT_COLUMN_KEYS = [
  'fileName',
  'fileCategory',
  'sapCode',
  'version',
  'sizeBytes',
  'lifecycle',
  'actions',
] as const;
const BRANCH_COLUMN_KEYS = ['path', 'version', 'lock'] as const;

export function VaultFilesTable(props: VaultFilesTableProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const {
    library,
    sidebar,
    sidebarTitle = '图档目录',
    sidebarActiveLabel,
    sidebarActive,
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
    catFilter,
    lcFilter,
    busyFileId,
    expandedHistoryFileId,
    sodReleaseTarget,
    sodOverrideReason,
    onCatFilterChange,
    onLcFilterChange,
    onPageChange,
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
  const [menuFile, setMenuFile] = useState<string>();
  const [preview, select] = useState<PlmVaultFile>();
  const [displayMode, setDisplayMode] = useState<CollectionDisplayMode>('list');
  const [vaultVisibleColumns, setVaultVisibleColumns] = useState<readonly string[]>(() => [...VAULT_COLUMN_KEYS]);
  const [branchVisibleColumns, setBranchVisibleColumns] = useState<readonly string[]>(() => [...BRANCH_COLUMN_KEYS]);
  const [path, setPath] = useState<string>();
  const [encrypted, setEncrypted] = useState(() => new Set<string>());
  const markEncrypted = useCallback((id: string) => setEncrypted((prev) =>
    prev.has(id) ? prev : new Set([...prev, id])), []);
  const isolated = useCallback(
    (file: PlmVaultFile) => encrypted.has(file.fileId) || encryptedHint(file),
    [encrypted],
  );

  const branch = library?.branch;
  const paths = library?.paths;
  const pathRow = paths?.find((row) => row.path === path);
  const activePreview = !paths && preview && filteredFiles.find((file) => file.fileId === preview.fileId);

  const open = useCallback((file: PlmVaultFile) => {
    if (!library) return (onRowClick ?? onOpenPreviewDrawer)(file);
    select(file);
    if (expandedHistoryFileId !== file.fileId) onToggleHistory(file.fileId, file.docMasterId);
  }, [library, onRowClick, onOpenPreviewDrawer, expandedHistoryFileId, onToggleHistory]);

  const locks = useMemo(
    () => new Set(branch?.rows.filter((row) => row.lock).map((row) => row.path)),
    [branch?.rows],
  );
  const locked = useCallback((file: PlmVaultFile) => locks.has(controlledPath(file)), [locks]);

  const canUpload = library?.canWrite;
  const upload = useCallback(() => {
    if (!paths && canManageVault) onOpenUploadDrawer();
    else branch?.upload();
  }, [paths, canManageVault, onOpenUploadDrawer, branch]);

  const products = useMemo(
    () => new Set(library?.directory?.items.map((pkg) => spaceName(pkg.product_name))),
    [library?.directory?.items],
  );
  const product = library?.product ?? (products.size === 1 ? [...products][0] : '全部产品');
  const resolvedTotal = typeof totalCount === 'number' ? totalCount : (paths?.length ?? filteredFiles.length);
  const offset = Math.max(0, (currentPage - 1) * pageSize);

  const skipSearchOffsetResetRef = useRef(false);

  const handleSearchInputChange = useCallback((next: string) => {
    skipSearchOffsetResetRef.current = true;
    onSearchChange?.(next);
    queueMicrotask(() => {
      skipSearchOffsetResetRef.current = false;
    });
  }, [onSearchChange]);

  const handleOffsetChange = useCallback((nextOffset: number) => {
    if (skipSearchOffsetResetRef.current && nextOffset === 0) {
      skipSearchOffsetResetRef.current = false;
      return;
    }
    const nextPage = Math.floor(nextOffset / Math.max(1, pageSize)) + 1;
    if (onPageChange) onPageChange(nextPage);
    else if (nextPage < currentPage) onPrevPage?.();
    else if (nextPage > currentPage) onNextPage?.();
  }, [pageSize, currentPage, onPageChange, onPrevPage, onNextPage]);

  const filterValues = useMemo<CollectionFilterValues>(() => {
    const next: Record<string, readonly string[]> = {};
    if (catFilter !== 'ALL') next.fileCategory = [catFilter];
    if (lcFilter !== 'ALL') next.lifecycle = [lcFilter];
    return next;
  }, [catFilter, lcFilter]);

  const handleFilterValuesChange = useCallback((next: CollectionFilterValues) => {
    const nextCats = next.fileCategory ?? [];
    const nextCat = (nextCats.length > 0 ? nextCats[nextCats.length - 1] : 'ALL') as 'ALL' | PlmVaultFileCategory;
    if (nextCat !== catFilter) onCatFilterChange(nextCat);

    const nextLcs = next.lifecycle ?? [];
    const nextLc = (nextLcs.length > 0 ? nextLcs[nextLcs.length - 1] : 'ALL') as 'ALL' | PlmVaultFileLifecycle;
    if (nextLc !== lcFilter) onLcFilterChange(nextLc);
  }, [catFilter, lcFilter, onCatFilterChange, onLcFilterChange]);

  const handleClearAllFilters = useCallback(() => {
    library?.onDomainChange('全部');
    onSearchChange?.('');
    onCatFilterChange('ALL');
    onLcFilterChange('ALL');
  }, [library, onSearchChange, onCatFilterChange, onLcFilterChange]);

  const contextBar = useMemo(() => {
    const hasLibraryControls = Boolean(library);
    const hasSodAlert = Boolean(canManageVault && sodReleaseTarget);
    if (!hasLibraryControls && !hasSodAlert) return undefined;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {library && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong className="plm-node-label" style={{ maxWidth: 160 }} title={product}>{product}</strong>
            <GitVaultWorkbenchLazy
              mode="version_space"
              canWrite={library.canWrite}
              onToast={library.onToast}
              defaultPackageCode={library.packageCode}
              onLibraryChange={library.setBranch}
            />
            <RdSelect
              aria-label="大类筛选"
              value={library.domain}
              options={domains.map((value) => ({ value, label: value === '全部' ? '全部大类' : value }))}
              onValueChange={(v) => {
                library.onDomainChange(v as Domain);
                onCatFilterChange('ALL');
              }}
            />
            {library.domain === '文档' && canUpload && (
              <Button size="sm" variant="outline" type="button" onClick={library.onTemplates}>
                模板编号
              </Button>
            )}
            {branch?.error && !paths && <small role="status" style={{ color: 'var(--muted-foreground)' }}>设计分支暂不可用</small>}
          </div>
        )}
        {canManageVault && sodReleaseTarget && (
          <div className="cs-alert cs-alert--warning" style={{ margin: 0 }}>
            <div>{sodReleaseTarget.message}</div>
            <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' }}>
              <input
                type="text"
                className="plm-input"
                placeholder="试点自审特批原因（至少 4 个字，记入受控备注）"
                value={sodOverrideReason}
                onChange={(e) => onSodOverrideReasonChange(e.target.value)}
              />
              <Button
                size="sm"
                variant="outline"
                type="button"
                disabled={
                  busyFileId === sodReleaseTarget.file.fileId || sodOverrideReason.trim().length < 4
                }
                onClick={() => onReleaseAction(sodReleaseTarget.file, 'release', sodOverrideReason)}
              >
                特批发布
              </Button>
              <Button size="sm" variant="ghost" type="button" onClick={onCancelSodPrompt}>
                取消
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  }, [
    library,
    product,
    canUpload,
    branch?.error,
    paths,
    canManageVault,
    sodReleaseTarget,
    sodOverrideReason,
    busyFileId,
    onCatFilterChange,
    onSodOverrideReasonChange,
    onReleaseAction,
    onCancelSodPrompt,
  ]);

  const toolbarActions = useMemo(() => (
    <>
      {actions}
      {canUpload && (
        <Button
          size="sm"
          type="button"
          data-plm-vault-upload-btn="true"
          disabled={!!(paths || !canManageVault) && (!branch || branch.busy || !!branch.error)}
          onClick={upload}
        >
          上传新版
        </Button>
      )}
    </>
  ), [actions, canUpload, paths, canManageVault, branch, upload]);

  const vaultColumns = useMemo<readonly CollectionColumnOption<PlmVaultFile>[]>(() => [
    {
      key: 'fileName',
      label: '受控文件',
      primary: true,
      pinned: 'left',
      locked: true,
      filter: true,
      filterValueGetter: (f) => {
        const { confidentiality } = f.metadata ?? parseVaultFileNote(f.note, f.fileName);
        return `${f.fileName} ${confidentiality ? vaultLevelLabel[confidentiality] : ''}`.trim();
      },
      render: (f) => {
        const { confidentiality } = f.metadata ?? parseVaultFileNote(f.note, f.fileName);
        return (
          <div className="rd-col-nowrap" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <VaultThumbnail small name={f.fileName} file={f} isolated={isolated(f)} onEncrypted={markEncrypted} />
            {locked(f) && <Lock size={13} aria-label="已检出" />}
            <span
              className="plm-file-name"
              title={f.fileName}
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                maxWidth: 240,
                whiteSpace: 'nowrap',
                wordBreak: 'normal',
                fontFamily: 'inherit',
                fontSize: 'inherit',
              }}
            >
              {f.fileName}
            </span>
            {confidentiality && <StatusPill tone="info">{vaultLevelLabel[confidentiality]}</StatusPill>}
          </div>
        );
      },
    },
    {
      key: 'fileCategory',
      label: '文件类别',
      filter: true,
      filterValueGetter: (f) => vaultCategoryLabel(f.fileCategory),
      render: (f) => <span className="rd-col-nowrap">{vaultCategoryLabel(f.fileCategory)}</span>,
    },
    {
      key: 'sapCode',
      label: '归属 SAP 料号',
      filter: true,
      filterValueGetter: (f) => f.sapCode ?? '',
      render: (f) =>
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
        ),
    },
    {
      key: 'version',
      label: '版本',
      filter: true,
      filterValueGetter: (f) => f.version ?? '',
      render: (f) => (
        <span
          className="rd-col-nowrap"
          style={{ fontVariantNumeric: 'tabular-nums', color: f.version ? undefined : 'var(--muted-foreground)' }}
        >
          {f.version || '—'}
        </span>
      ),
    },
    {
      key: 'sizeBytes',
      label: '文件大小',
      align: 'right',
      filter: true,
      filterValueGetter: (f) => formatBytes(f.sizeBytes),
      render: (f) => <span className="rd-col-nowrap rd-align-right">{formatBytes(f.sizeBytes)}</span>,
    },
    {
      key: 'lifecycle',
      label: '受控状态',
      filter: true,
      filterValueGetter: (f) => (f.lifecycle === 'WIP' ? '设计中' : f.lifecycle),
      render: (f) => <span className="rd-col-nowrap">{renderVaultLifecycleBadge(f.lifecycle)}</span>,
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      locked: true,
      render: (f) => (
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
          <Popover open={menuFile === f.fileId} onOpenChange={(isOpen) => setMenuFile(isOpen ? f.fileId : undefined)}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="cs-btn cs-btn--secondary plm-btn-xs"
                style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
              >
                更多
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              style={{ display: 'grid', gap: 4, width: 132, padding: 6 }}
              onClick={() => setMenuFile(undefined)}
            >
              <button
                type="button"
                className="cs-btn cs-btn--secondary plm-btn-xs"
                onClick={() => open(f)}
              >
                文件详情
              </button>
              {canDownloadVault && (
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-xs"
                  disabled={busyFileId === f.fileId}
                  onClick={() => onDownloadFile(f)}
                >
                  下载
                </button>
              )}
              {canManageVault && f.isLatest && f.lifecycle !== '已作废' && (
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-xs"
                  data-plm-drawer-trigger="true"
                  data-plm-vault-revise-btn={f.fileId}
                  onClick={() => onOpenUploadDrawer(f)}
                >
                  升版上传
                </button>
              )}
              {canManageVault && f.lifecycle === 'WIP' && f.isLatest && !f.supersededByFileId && (
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-xs"
                  disabled={busyFileId === f.fileId}
                  onClick={() => onReleaseAction(f, 'release')}
                >
                  发布受控
                </button>
              )}
              {canManageVault && f.lifecycle === '已发布' && (
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-xs"
                  disabled={busyFileId === f.fileId}
                  onClick={() => onReleaseAction(f, 'obsolete')}
                >
                  作废
                </button>
              )}
            </PopoverContent>
          </Popover>
        </div>
      ),
    },
  ], [
    isolated,
    markEncrypted,
    locked,
    onOpen3dViewer,
    menuFile,
    open,
    canDownloadVault,
    busyFileId,
    onDownloadFile,
    canManageVault,
    onOpenUploadDrawer,
    onReleaseAction,
  ]);

  const branchColumns = useMemo<readonly CollectionColumnOption<TreeFileRow>[]>(() => [
    {
      key: 'path',
      label: '文件名',
      primary: true,
      pinned: 'left',
      locked: true,
      width: 320,
      minWidth: 220,
      filter: true,
      render: (row) => (
        <span style={{ display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 }}>
          <VaultThumbnail small name={row.path} />
          <span
            style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 280 }}
            title={row.path}
          >
            {row.path}
          </span>
        </span>
      ),
    },
    {
      key: 'version',
      label: '版本',
      locked: true,
      width: 112,
      minWidth: 92,
      filter: true,
      filterValueGetter: (row) => row.versionLabel,
      render: (row) => (
        <span className="rd-col-nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {row.versionLabel}
        </span>
      ),
    },
    {
      key: 'lock',
      label: '检出状态',
      locked: true,
      width: 116,
      minWidth: 96,
      filter: true,
      filterValueGetter: (row) => (row.lock ? '已检出' : '可检出'),
      render: (row) => <StatusPill tone={row.lock ? 'warn' : 'quiet'}>{row.lock ? '已检出' : '可检出'}</StatusPill>,
    },
  ], []);

  const branchRowByPath = useMemo(
    () => new Map((paths ?? []).map((row) => [row.path, row])),
    [paths],
  );

  const handleBranchRowClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          'button, a, input, select, textarea, label, [role="button"], [role="columnheader"], .ag-header, .sw-cv-toolbar',
        )
      ) {
        return;
      }
      const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
      if (!rowId) return;
      const matched = branchRowByPath.get(rowId);
      if (!matched) return;
      setPath(matched.path);
    },
    [branchRowByPath],
  );

  const renderVaultCards = useCallback((items: readonly PlmVaultFile[]) => (
    <div className="plm-file-grid" data-plm-vault-grid="true">
      {items.map((f) => (
        <button type="button" key={f.fileId} onClick={() => open(f)}>
          <VaultThumbnail name={f.fileName} file={f} isolated={isolated(f)} onEncrypted={markEncrypted} />
          <span style={{ display: 'grid', padding: 12, gap: 8 }}>
            <strong className="plm-node-label" title={f.fileName}>{f.fileName}</strong>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {f.version} {locked(f) && <Lock size={13} aria-label="已检出" />}
              <span style={{ marginLeft: 'auto' }}>{renderVaultLifecycleBadge(f.lifecycle)}</span>
            </span>
          </span>
        </button>
      ))}
    </div>
  ), [open, isolated, markEncrypted, locked]);

  const renderBranchCards = useCallback((items: readonly TreeFileRow[]) => (
    <div className="plm-file-grid" data-plm-vault-grid="true">
      {items.map((row) => (
        <button type="button" key={row.path} onClick={() => setPath(row.path)}>
          <VaultThumbnail name={row.path} />
          <span style={{ display: 'grid', padding: 12, gap: 8 }}>
            <strong className="plm-node-label" title={row.path}>{row.path}</strong>
            <span>{row.versionLabel} · {row.lock ? '已检出' : '可检出'}</span>
          </span>
        </button>
      ))}
    </div>
  ), []);

  return (
    <div data-plm-vault-files="true" data-plm-table="vault-files">
      {activePreview && (
        <VaultFileDetail
          key={activePreview.fileId}
          table={props}
          file={activePreview}
          isolated={isolated(activePreview)}
          onEncrypted={markEncrypted}
          close={() => select(undefined)}
        />
      )}
      {pathRow && branch && (
        <VaultSheet
          title={pathRow.path}
          code={pathRow.versionLabel}
          status={<StatusPill tone={pathRow.lock ? 'warn' : 'quiet'}>{pathRow.lock ? '已检出' : '可检出'}</StatusPill>}
          onClose={() => setPath(undefined)}
        >
          <VaultThumbnail name={pathRow.path} />
          <p style={{ marginTop: 12 }}>{pathRow.versionLabel} · {pathRow.lock ? '已检出' : '可检出'}</p>
          {canUpload && (
            <div style={{ display: 'flex', gap: 8 }}>
              <Button
                size="sm"
                variant="outline"
                type="button"
                disabled={branch.busy}
                onClick={() => branch.toggleLock(pathRow.path)}
              >
                {pathRow.lock ? '释放独占锁' : '独占检出'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                type="button"
                onClick={() => {
                  setPath(undefined);
                  branch.upload(pathRow.path);
                }}
              >
                上传新版
              </Button>
            </div>
          )}
        </VaultSheet>
      )}

      <div onClick={paths ? handleBranchRowClick : undefined}>
        {paths ? (
          <CollectionView<TreeFileRow>
            label="分支文件"
            manual
            items={paths}
            getItemId={(row) => row.path}
            totalCount={resolvedTotal}
            pageSize={pageSize}
            offset={offset}
            onPageChange={handleOffsetChange}
            sidebar={sidebar}
            sidebarCollapsible={Boolean(sidebar)}
            sidebarTitle={sidebarTitle}
            sidebarActiveLabel={sidebarActiveLabel}
            sidebarActive={sidebarActive}
            contextBar={contextBar}
            searchable={Boolean(onSearchChange)}
            search={searchQuery}
            onSearchChange={handleSearchInputChange}
            searchPlaceholder="搜索文件或料号"
            columns={branchColumns}
            visibleColumns={branchVisibleColumns}
            onVisibleColumnsChange={setBranchVisibleColumns}
            modes={DISPLAY_MODES}
            displayMode={displayMode}
            onDisplayModeChange={setDisplayMode}
            renderers={{ cards: renderBranchCards }}
            activeId={pathRow?.path ?? null}
            loading={loading}
            loadingMessage="正在加载分支文件…"
            error={errorMsg}
            onRetry={onRetry}
            emptyTitle="当前分支暂无文件"
            actions={toolbarActions}
            density="compact"
            tableEngine="grid"
            exportable
          />
        ) : (
          <CollectionView<PlmVaultFile>
            label="受控电子仓"
            manual
            items={filteredFiles}
            getItemId={(file) => file.fileId}
            totalCount={resolvedTotal}
            pageSize={pageSize}
            offset={offset}
            onPageChange={handleOffsetChange}
            sidebar={sidebar}
            sidebarCollapsible={Boolean(sidebar)}
            sidebarTitle={sidebarTitle}
            sidebarActiveLabel={sidebarActiveLabel}
            sidebarActive={sidebarActive}
            contextBar={contextBar}
            searchable={Boolean(onSearchChange)}
            search={searchQuery}
            onSearchChange={handleSearchInputChange}
            searchPlaceholder="搜索文件或料号"
            filters={VAULT_FILTERS}
            filterValues={filterValues}
            onFilterValuesChange={handleFilterValuesChange}
            onClearAllFilters={handleClearAllFilters}
            columns={vaultColumns}
            visibleColumns={vaultVisibleColumns}
            onVisibleColumnsChange={setVaultVisibleColumns}
            modes={DISPLAY_MODES}
            displayMode={displayMode}
            onDisplayModeChange={setDisplayMode}
            renderers={{ cards: renderVaultCards }}
            activeId={activePreview ? activePreview.fileId : null}
            onActiveIdChange={(id) => {
              if (!id) {
                select(undefined);
                return;
              }
              const target = filteredFiles.find((f) => f.fileId === id);
              if (target) open(target);
            }}
            loading={loading}
            loadingMessage="正在加载受控电子仓…"
            error={errorMsg}
            onRetry={onRetry}
            emptyTitle="当前筛选条件下暂无受控文件"
            emptyDescription="可切换左侧目录、调整搜索关键词或清空筛选条件"
            actions={toolbarActions}
            density="compact"
            tableEngine="grid"
            exportable
          />
        )}
      </div>
    </div>
  );
}
