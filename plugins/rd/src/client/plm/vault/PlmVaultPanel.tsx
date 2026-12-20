import { Folder } from 'lucide-react';
import { directoryNodes, domainOf, packageFiles, type Domain, type Directory } from './directory';
import type { BranchLibrary } from './GitVaultWorkbenchLazy';
import type { PlmVaultSubTab } from './routes';
import { errorText } from '../../api/feedback';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchPlmReleasePkgFileBlob,
  fetchPlmVaultFileBlob,
  fetchPlmVaultFiles,
  fetchAllPlmVaultFiles,
  fetchPlmVaultHistory,
  PlmApiError,
  releasePlmVaultFile,
} from '../plmApi.js';
import type {
  PlmReleasePackage,
  PlmVaultFile,
  PlmVaultFileCategory,
  PlmVaultFileLifecycle,
  PlmVaultHistoryResponse,
} from '../../../shared/plm/index.js';
import { triggerBlobDownload } from './vaultShared.js';
import { VaultFilesTable } from './VaultFilesTable.js';
import { ReleasePackagesPanel } from './ReleasePackagesPanel.js';
import { CadBridgePanel } from './CadBridgePanel.js';

export {
  VAULT_CATEGORY_LABELS,
  formatBytes,
  isPreviewableFile,
} from './vaultShared.js';
export {
  PlmVaultUploadDrawer,
  PlmVaultPreviewDrawer,
  type PlmVaultUploadDrawerProps,
  type PlmVaultPreviewDrawerProps,
} from './VaultUploadDrawer.js';
export {
  PlmReleasePkgCreateDrawer,
  PlmReleasePkgDetailDrawer,
  type PlmReleasePkgCreateDrawerProps,
  type PlmReleasePkgDetailDrawerProps,
} from './ReleasePackagesPanel.js';

export type PlmVaultPanelMode = 'vault' | 'packages' | 'bridge';

export const VAULT_PAGE_SIZE = 50;

export interface PlmVaultPanelProps {
  mode: PlmVaultPanelMode;
  directory?: Directory;
  initialSection?: PlmVaultSubTab;
  onTemplates?: () => void;
  canWrite?: boolean;
  vaultFiles: PlmVaultFile[];
  vaultTotal?: number;
  vaultRefreshVersion?: number;
  onVaultTotalChange?: (total: number) => void;
  releasePkgs: PlmReleasePackage[];
  searchQuery: string;
  onSearchChange?: (query: string) => void;
  fileActions?: React.ReactNode;
  loading?: boolean;
  onRefreshVault: () => void;
  onFileUpdated: (file: PlmVaultFile) => void;
  onOpenUploadDrawer: (reviseTarget?: PlmVaultFile) => void;
  onOpenPreviewDrawer: (file: PlmVaultFile) => void;
  onOpen3dViewer?: (file: PlmVaultFile) => void;
  onOpenCreatePkgDrawer: () => void;
  onSelectPkg: (pkg: PlmReleasePackage) => void;
  onOpenCadImport: () => void;
  onToast?: (msg: string) => void;
}

export function PlmVaultPanel({
  mode, directory, initialSection, onTemplates, canWrite = false,
  vaultFiles,
  vaultTotal,
  vaultRefreshVersion,
  onVaultTotalChange,
  releasePkgs,
  searchQuery,
  onSearchChange,
  fileActions,
  loading = false,
  onRefreshVault,
  onFileUpdated,
  onOpenUploadDrawer,
  onOpenPreviewDrawer,
  onOpen3dViewer,
  onOpenCreatePkgDrawer,
  onSelectPkg,
  onOpenCadImport,
  onToast,
}: PlmVaultPanelProps) {
  const [byPackage, setByPackage] = useState(initialSection === 'drawing_packages');
  const [nodeKey, setNodeKey] = useState<string>();
  const [domain, setDomain] = useState<Domain>(initialSection === 'doc_templates' ? '文档' : '全部');
  const [branch, setBranch] = useState<BranchLibrary>();
  const [snapshot, setSnapshot] = useState(initialSection === 'version_space');
  const branchOnly = !!branch && (branch.name !== 'main' || snapshot);
  const nodes = useMemo(() => directoryNodes(directory?.items ?? [], byPackage), [directory, byPackage]);
  const node = nodeKey ? nodes.get(nodeKey) : undefined;
  const scoped = !!node || domain !== '全部';
  const [scopeFiles, setScopeFiles] = useState<Awaited<ReturnType<typeof packageFiles>>>();
  const [scopeError, setScopeError] = useState('');
  const [catFilter, setCatFilter] = useState<'ALL' | PlmVaultFileCategory>('ALL');
  const [lcFilter, setLcFilter] = useState<'ALL' | PlmVaultFileLifecycle>('ALL');
  const [page, setPage] = useState<number>(1);
  const [debouncedQuery, setDebouncedQuery] = useState<string>(() => searchQuery.trim());
  const [serverPage, setServerPage] = useState<{
    items: PlmVaultFile[];
    total: number;
    totalAll: number;
    page: number;
    pageSize: number;
    totalPages: number;
  } | null>(null);
  const [pageLoading, setPageLoading] = useState<boolean>(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const requestSeqRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);
  const cancelledInFlightRef = useRef<boolean>(false);
  const hasInteractedRef = useRef<boolean>(false);
  const prevSearchRef = useRef<string>(searchQuery.trim());
  const prevRefreshVersionRef = useRef<number>(vaultRefreshVersion ?? 0);
  const onVaultTotalChangeRef = useRef(onVaultTotalChange);
  onVaultTotalChangeRef.current = onVaultTotalChange;

  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [busyPkgNo, setBusyPkgNo] = useState<string | null>(null);
  const [expandedHistoryFileId, setExpandedHistoryFileId] = useState<string | null>(null);
  const [historyMap, setHistoryMap] = useState<Record<string, PlmVaultHistoryResponse>>({});
  const [historyLoadingMaster, setHistoryLoadingMaster] = useState<string | null>(null);
  const [sodReleaseTarget, setSodReleaseTarget] = useState<{
    file: PlmVaultFile;
    message: string;
  } | null>(null);
  const [sodOverrideReason, setSodOverrideReason] = useState('');

  const trimmedSearch = searchQuery.trim();
  const query = trimmedSearch.toLowerCase();

  useEffect(() => {
    if (trimmedSearch === prevSearchRef.current) {
      if (cancelledInFlightRef.current) {
        cancelledInFlightRef.current = false;
        setReloadNonce((n) => n + 1);
      }
      return;
    }
    // Immediately invalidate any in-flight request so it cannot land during the 250ms debounce window.
    // Do NOT clear `pageError` here so a quick revert before 250ms preserves the failed page's retry banner.
    if (inFlightRef.current) {
      inFlightRef.current = false;
      cancelledInFlightRef.current = true;
      setPageLoading(false);
    }
    requestSeqRef.current += 1;
    const timer = window.setTimeout(() => {
      cancelledInFlightRef.current = false;
      prevSearchRef.current = trimmedSearch;
      hasInteractedRef.current = true;
      setDebouncedQuery(trimmedSearch);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [trimmedSearch]);

  useEffect(() => {
    const nextVer = vaultRefreshVersion ?? 0;
    if (nextVer === prevRefreshVersionRef.current) return;
    prevRefreshVersionRef.current = nextVer;
    if (hasInteractedRef.current) {
      setReloadNonce((n) => n + 1);
    }
  }, [vaultRefreshVersion]);

  const selectNode = (key?: string, showSnapshot = false) => {
    setNodeKey(key);
    setSnapshot(showSnapshot);
    setPage(1);
  };
  const activeBranch = branch?.name ?? 'main';
  useEffect(() => {
    setPage(1);
    if (activeBranch !== 'main') setSnapshot(false);
  }, [activeBranch]);

  useEffect(() => {
    setScopeFiles(undefined);
    setScopeError('');
    if (!scoped || branchOnly) return;
    const controller = new AbortController();
    const { signal } = controller;
    const request = node ? packageFiles(node.codes, signal)
      : fetchAllPlmVaultFiles().then(({ items }) => ({ items, members: new Map<string, string>() }));
    void request.then(data => {
      if (!signal.aborted) setScopeFiles(data);
    }).catch(err => {
      if (!signal.aborted) setScopeError(errorText(err, '目录加载失败'));
    });
    return () => controller.abort();
  }, [scoped, node, branchOnly, vaultRefreshVersion, reloadNonce]);

  const shouldFetchServerPage =
    mode === 'vault' && !scoped && !branchOnly &&
    (hasInteractedRef.current ||
      page > 1 ||
      catFilter !== 'ALL' ||
      lcFilter !== 'ALL' ||
      debouncedQuery.length > 0 ||
      reloadNonce > 0);

  useEffect(() => {
    if (!shouldFetchServerPage) return;
    const seq = ++requestSeqRef.current;
    inFlightRef.current = true;
    setPageLoading(true);
    setPageError(null);
    fetchPlmVaultFiles({
      page,
      pageSize: VAULT_PAGE_SIZE,
      fileCategory: catFilter !== 'ALL' ? catFilter : undefined,
      lifecycle: lcFilter !== 'ALL' ? lcFilter : undefined,
      q: debouncedQuery || undefined,
    })
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        const items = res.items ?? res.files ?? [];
        const total = typeof res.total === 'number' ? res.total : items.length;
        const totalAll = typeof res.totalAll === 'number' ? res.totalAll : total;
        const resPageSize = res.pageSize ?? VAULT_PAGE_SIZE;
        const totalPages = Math.max(1, res.totalPages ?? Math.ceil(total / resPageSize));
        setServerPage({
          items,
          total,
          totalAll,
          page: res.page ?? page,
          pageSize: resPageSize,
          totalPages,
        });
        setPageError(null);
        onVaultTotalChangeRef.current?.(totalAll);
      })
      .catch((err) => {
        if (seq !== requestSeqRef.current) return;
        setPageError(errorText(err, '受控电子仓检索失败，请重试'));
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          inFlightRef.current = false;
          setPageLoading(false);
        }
      });
    return () => {
      requestSeqRef.current += 1;
      inFlightRef.current = false;
      setPageLoading(false);
    };
  }, [shouldFetchServerPage, page, catFilter, lcFilter, debouncedQuery, reloadNonce]);

  const term = debouncedQuery.toLowerCase();
  const matchingFiles = useMemo(() => scopeFiles?.items.filter(f =>
    (catFilter === 'ALL' || f.fileCategory === catFilter) &&
    (lcFilter === 'ALL' || f.lifecycle === lcFilter) &&
    (domain === '全部' || domainOf(f.fileName, f.fileCategory) === domain) &&
    (!term || [f.fileName, f.fileId, f.sapCode, f.docMasterId, f.note, f.metadata?.archivePath,
      scopeFiles.members.get(f.fileId)].join(' ').toLowerCase().includes(term))) ?? [],
    [scopeFiles, domain, catFilter, lcFilter, term]);
  const paths = branchOnly ? branch.rows.filter(row =>
    (domain === '全部' || domainOf(row.path) === domain) && row.path.toLowerCase().includes(term)) : [];
  const local = branchOnly || scoped;
  const localCount = branchOnly ? paths.length : matchingFiles.length;
  const localPages = Math.max(1, Math.ceil(localCount / VAULT_PAGE_SIZE));
  const localPage = Math.min(page, localPages);
  const start = (localPage - 1) * VAULT_PAGE_SIZE;
  const filteredFiles = local ? matchingFiles.slice(start, start + VAULT_PAGE_SIZE) : serverPage ? serverPage.items : vaultFiles;
  const effectiveTotal = local ? localCount : serverPage
    ? serverPage.total
    : typeof vaultTotal === 'number' && vaultTotal >= vaultFiles.length
      ? vaultTotal
      : vaultFiles.length;
  const effectivePageSize = local ? VAULT_PAGE_SIZE : serverPage?.pageSize ?? VAULT_PAGE_SIZE;
  const effectiveCurrentPage = local ? localPage : serverPage?.page ?? page;
  const effectiveTotalPages = local ? localPages : serverPage
    ? serverPage.totalPages
    : Math.max(1, Math.ceil(effectiveTotal / effectivePageSize));

  const handleCatFilterChange = (next: 'ALL' | PlmVaultFileCategory) => {
    requestSeqRef.current += 1;
    hasInteractedRef.current = true;
    setPageError(null);
    setCatFilter(next);
    setPage(1);
  };

  const handleLcFilterChange = (next: 'ALL' | PlmVaultFileLifecycle) => {
    requestSeqRef.current += 1;
    hasInteractedRef.current = true;
    setPageError(null);
    setLcFilter(next);
    setPage(1);
  };

  const handlePrevPage = () => {
    requestSeqRef.current += 1;
    hasInteractedRef.current = true;
    setPageError(null);
    setPage((prev) => Math.max(1, prev - 1));
  };

  const handleNextPage = () => {
    requestSeqRef.current += 1;
    hasInteractedRef.current = true;
    setPageError(null);
    setPage((prev) => Math.min(effectiveTotalPages, prev + 1));
  };

  const handleRetryPage = () => {
    hasInteractedRef.current = true;
    setPageError(null);
    setReloadNonce((n) => n + 1);
  };

  const filteredPkgs = useMemo(
    () =>
      releasePkgs.filter((p) => {
        if (!query) return true;
        const hay =
          `${p.pkgNo} ${p.supplierName} ${p.watermarkText} ${p.sapCodes.join(' ')}`.toLowerCase();
        return hay.includes(query);
      }),
    [releasePkgs, query],
  );

  const vaultFileById = useMemo(
    () => new Map(vaultFiles.map((f) => [f.fileId, f])),
    [vaultFiles],
  );

  const handleToggleHistory = async (fileId: string, docMasterId: string) => {
    if (expandedHistoryFileId === fileId) {
      setExpandedHistoryFileId(null);
      return;
    }
    setExpandedHistoryFileId(fileId);
    setHistoryLoadingMaster(docMasterId);
    try {
      const res = await fetchPlmVaultHistory(docMasterId);
      setHistoryMap((prev) => ({ ...prev, [docMasterId]: res }));
    } catch (err) {
      onToast?.(errorText(err, '加载版本链历史失败'));
    } finally {
      setHistoryLoadingMaster(null);
    }
  };

  const handleDownloadFile = async (file: PlmVaultFile) => {
    setBusyFileId(file.fileId);
    try {
      const { blob } = await fetchPlmVaultFileBlob(file.fileId, false);
      triggerBlobDownload(blob, file.fileName);
    } catch (err) {
      onToast?.(errorText(err, '文件下载失败'));
    } finally {
      setBusyFileId(null);
    }
  };

  const handleQuickPkgWatermarkedDownload = async (pkg: PlmReleasePackage) => {
    const targetId =
      pkg.fileIds.find((id) => /\.pdf$/i.test(vaultFileById.get(id)?.fileName ?? '')) ??
      pkg.fileIds[0];
    if (!targetId) {
      onToast?.('该外发包内暂无可下载文件');
      return;
    }
    const fallbackName = vaultFileById.get(targetId)?.fileName ?? `${pkg.pkgNo}_${targetId}`;
    setBusyPkgNo(pkg.pkgNo);
    try {
      const { blob, watermarked, fileName } = await fetchPlmReleasePkgFileBlob(pkg.pkgNo, targetId);
      const outName = fileName || fallbackName;
      triggerBlobDownload(blob, outName);
      onRefreshVault();
      onToast?.(
        watermarked
          ? `已动态加盖像素水印并下载 ${outName}`
          : `已完成完整性核验并下载受控文件 ${outName}`,
      );
    } catch (err) {
      onToast?.(errorText(err, '下载水印受控文件失败'));
    } finally {
      setBusyPkgNo(null);
    }
  };

  const handleReleaseAction = async (
    file: PlmVaultFile,
    action: 'release' | 'obsolete',
    overrideReason?: string,
  ) => {
    setBusyFileId(file.fileId);
    try {
      const res = await releasePlmVaultFile({
        fileId: file.fileId,
        action,
        overrideReason: overrideReason?.trim() || undefined,
      });
      onFileUpdated(res.file);
      setServerPage((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((x) => (x.fileId === res.file.fileId ? res.file : x)),
            }
          : prev,
      );
      onRefreshVault();
      if (expandedHistoryFileId) {
        fetchPlmVaultHistory(file.docMasterId)
          .then((hist) => setHistoryMap((prev) => ({ ...prev, [file.docMasterId]: hist })))
          .catch(() => {});
      }
      setSodReleaseTarget(null);
      setSodOverrideReason('');
      onToast?.(
        action === 'release'
          ? `${file.fileName} (${res.file.version}) 已发布受控并物理只读锁定，可加入外发包`
          : `${file.fileName} 已标记作废`,
      );
    } catch (err) {
      if (err instanceof PlmApiError && err.status === 403 && err.code === 'SOD_VIOLATION') {
        setSodReleaseTarget({ file, message: err.message });
      } else {
        onToast?.(errorText(err, '状态切换失败'));
      }
    } finally {
      setBusyFileId(null);
    }
  };

  if (mode === 'vault') {
    return (
      <div className="plm-library">
        <style>{libraryStyle}</style>
        <nav aria-label="图档目录" className="plm-catalog">
          <div className="plm-seg-inline">
            {['产品树', '图纸包'].map((name, i) =>
              <button key={name} type="button" className="plm-seg-btn" aria-pressed={byPackage === Boolean(i)}
                onClick={() => { setByPackage(Boolean(i)); selectNode(); }}>{name}</button>)}
          </div>
          <button type="button" aria-pressed={!node && !branchOnly} disabled={branchOnly && !snapshot}
            onClick={() => selectNode()}><Folder size={14} /><span className="plm-node-label">全部图档</span><span className="plm-node-count">{(vaultTotal ?? vaultFiles.length).toLocaleString('zh-CN')}</span></button>
          {branch && (branch.rows.length > 0 || branchOnly) && <button type="button" aria-pressed={branchOnly}
            onClick={() => selectNode(undefined, branch.name === 'main')}>
            <Folder size={14} /><span className="plm-node-label">{branch.name === 'main' ? '主线快照' : '分支文件'}</span><span className="plm-node-count">{branch.rows.length}</span>
          </button>}
          {directory?.error && <small>{directory.error}</small>}
          {[...nodes].map(([key, item]) => <button type="button" key={key} disabled={branchOnly && !snapshot}
            aria-pressed={!branchOnly && nodeKey === key} onClick={() => selectNode(key)} title={item.label}>
            <Folder size={14} /><span className="plm-node-label">{item.label}</span><span className="plm-node-count">{item.count}</span>
          </button>)}
        </nav>
        <div style={{ minWidth: 0 }}>
          <VaultFilesTable
            library={{
              canWrite, branch, setBranch, onToast, onTemplates, domain, directory,
              product: node?.product, packageCode: byPackage ? nodeKey : undefined, members: scopeFiles?.members,
              paths: branchOnly ? paths.slice(start, start + VAULT_PAGE_SIZE) : undefined,
              onDomainChange: value => { setDomain(value); setPage(1); },
            }}
            searchQuery={searchQuery}
            onSearchChange={onSearchChange}
            actions={fileActions}
            loading={branchOnly ? !!branch.busy : scoped ? !scopeFiles && !scopeError : loading || pageLoading}
            errorMsg={branchOnly ? branch.error : scoped ? scopeError : pageError}
            onRetry={handleRetryPage}
            filteredFiles={filteredFiles}
            totalCount={effectiveTotal}
            currentPage={effectiveCurrentPage}
            pageSize={effectivePageSize}
            totalPages={effectiveTotalPages}
            catFilter={catFilter}
            lcFilter={lcFilter}
            busyFileId={busyFileId}
            expandedHistoryFileId={expandedHistoryFileId}
            historyMap={historyMap}
            historyLoadingMaster={historyLoadingMaster}
            sodReleaseTarget={sodReleaseTarget}
            sodOverrideReason={sodOverrideReason}
            onCatFilterChange={handleCatFilterChange}
            onLcFilterChange={handleLcFilterChange}
            onPrevPage={handlePrevPage}
            onNextPage={handleNextPage}
            onSodOverrideReasonChange={setSodOverrideReason}
            onCancelSodPrompt={() => {
              setSodReleaseTarget(null);
              setSodOverrideReason('');
            }}
            onOpenUploadDrawer={onOpenUploadDrawer}
            onOpenPreviewDrawer={onOpenPreviewDrawer}
            onOpen3dViewer={onOpen3dViewer}
            onToggleHistory={(fileId, docMasterId) => void handleToggleHistory(fileId, docMasterId)}
            onDownloadFile={(file) => void handleDownloadFile(file)}
            onReleaseAction={(file, action, reason) => void handleReleaseAction(file, action, reason)}
          />
        </div>
      </div>
    );
  }

  if (mode === 'packages') {
    return (
      <ReleasePackagesPanel
        loading={loading}
        filteredPkgs={filteredPkgs}
        busyPkgNo={busyPkgNo}
        onOpenCreatePkgDrawer={onOpenCreatePkgDrawer}
        onSelectPkg={onSelectPkg}
        onQuickWatermarkedDownload={(pkg) => void handleQuickPkgWatermarkedDownload(pkg)}
      />
    );
  }

  return <CadBridgePanel onOpenCadImport={onOpenCadImport} onToast={onToast} />;
}

const libraryStyle = `
.plm-library {display:grid;grid-template-columns:clamp(168px,16%,240px) minmax(0,1fr);align-items:start}
.plm-catalog {padding:12px;display:grid;grid-template-columns:minmax(0,1fr);gap:4px;max-height:74vh;overflow:auto}
.plm-catalog>button {display:flex;align-items:center;gap:6px;width:100%;min-width:0;text-align:left;padding:8px;border:0;border-radius:6px;color:inherit;background:transparent;cursor:pointer;font-size:13px}
.plm-catalog>button>.plm-node-label {min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.plm-catalog>button>span:last-child,.plm-catalog>button>.plm-node-count {margin-left:auto;white-space:nowrap;flex-shrink:0;font-variant-numeric:tabular-nums;color:var(--muted-foreground)}
.plm-catalog>button:hover,.plm-library button[aria-pressed=true] {background:var(--muted);color:var(--primary)}
.plm-catalog svg {flex-shrink:0}
.plm-node-label {white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.plm-library-tools {display:flex;align-items:center;gap:8px;overflow-x:auto;white-space:nowrap;padding:12px}
.plm-library-tools>* {flex-shrink:0}
.plm-library-tools input {min-width:120px;flex:1 0 120px}
.plm-file-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,max(204px,calc(25% - 10px))),1fr));gap:12px;padding:12px}
.plm-file-grid>button {min-width:0;border:1px solid var(--border);border-radius:10px;padding:0;overflow:hidden;background:var(--card);color:inherit;text-align:left;cursor:pointer}
.plm-file-grid>button:hover {border-color:var(--primary)}
@media(max-width:760px){.plm-library{grid-template-columns:minmax(0,1fr)}.plm-catalog{max-height:156px}}
`;
