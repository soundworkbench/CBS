import { useViewer } from '../viewer';
import { pages, defaultBom, bomTree, bomIdentity, getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { errorText } from '../api/feedback';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  PlmBomResponse,
  PlmCadFile,
  PlmCcbDepartment,
  PlmCreateEcnInput,
  PlmEcn,
  PlmEcnAction,
  PlmEcr,
  PlmEcrAction,
  PlmEcrCreateInput,
  PlmBomOverviewResponse,
  PlmPart,
  PlmReleasePackage,
  PlmSapSyncJob,
  PlmSapSyncMode,
  PlmSapSyncTargetType,
  PlmSyncHealthResponse,
  PlmSystemBoundaryItem,
  PlmVaultFile,
  PlmWhereUsedResult,
} from '../../shared/plm/index.js';
import {
  createPlmEcn,
  createPlmEcr,
  updatePlmEcr,
  dispatchPlmEcrNotify,
  fetchPlmBom,
  fetchPlmEcns,
  fetchPlmEcrs,
  fetchPlmBomOverview,
  fetchPlmPartDetail,
  fetchPlmParts,
  fetchPlmReleasePkgs,
  fetchPlmSapSyncQueue,
  fetchPlmSyncHealth,
  fetchPlmVaultFiles,
  PlmApiError,
  runPlmSapSync,
  signoffPlmEcn,
  signoffPlmEcrNode,
  togglePlmCadLock,
  transitionPlmEcn,
  transitionPlmEcr,
  verifyClosePlmEcn,
} from './plmApi.js';
import type { PlmBomViewMode } from './PlmBomTree.js';
import type { PlmVaultSubTab, PlmVaultView } from './PlmCadVault.js';
import { PLM_EBOM_MODE_OPTIONS, type PlmEbomSourceMode } from './PlmEbomModeSection.js';
import type { PlmSapSubTab } from './PlmSapBoundary.js';
import { usePlmTabLoader } from './usePlmTabLoader.js';
import type { ClientPlmBomSelection } from './plmClientTypes.js';
import { bumpMinorRev } from './revision';
import type { PlmDrawerPayload } from './PlmDetailContent.js';
import type { PlmChangeSubTab } from './PlmEcnBoard.js';
import type { PlmQualitySubTab } from './PlmQualityComplianceView.js';
import type { Plm3dViewerFileRef } from './Plm3dViewerModal.js';

type BomLoad =
  | { key: string; status: 'loading' }
  | { key: string; status: 'loaded'; response: PlmBomResponse }
  | { key: string; status: 'error'; message: string };

export type PlmTabKey = 'parts' | 'bom' | 'ecn' | 'cad' | 'quality' | 'sap';

const CHANGE_SUBTABS = ['ecn', 'ecr', 'impact'] as const;
const VAULT_SUBTABS = ['vault', 'drawing_packages', 'packages', 'bridge', 'drawing_diff', 'doc_templates'] as const;
const QUALITY_SUBTABS = ['quality', 'rtm', 'certs', 'rma_pilot', 'dfmea_lab'] as const;
const SAP_SUBTABS = ['boundary', 'readiness'] as const;

function matchingSubTab<T extends string>(options: readonly T[], requested: string | undefined): T | undefined {
  return options.find((option) => option === requested);
}

type WorkspaceData = 'bom-overview' | 'ecn' | 'ecr' | 'vault-files' | 'cad-locks' | 'packages' | 'sap-queue' | 'sync-health';

export type ActiveDrawerKind =
  | {
      kind: 'part';
      sap: string;
      part?: PlmPart;
      whereUsed?: PlmWhereUsedResult | null;
      hasSubBom?: boolean;
      engineeringOnly?: boolean;
    }
  | { kind: 'ecn'; id: string }
  | { kind: 'new_ecn' }
  | { kind: 'ecr'; ecrNo: string }
  | { kind: 'ecr_notify'; ecrNo: string }
  | { kind: 'new_ecr' }
  | { kind: 'part_request' }
  | { kind: 'baseline'; mode: 'freeze' | 'diff' }
  | { kind: 'cad_import' }
  | { kind: 'vault_upload'; reviseTarget?: PlmVaultFile }
  | { kind: 'vault_preview'; file: PlmVaultFile }
  | { kind: 'pkg_create' }
  | { kind: 'pkg_detail'; pkgNo: string }
  | null;

export interface UsePlmWorkspaceStateArgs {
  initialTab: PlmTabKey;
  initialSubTab?: string;
  initialProductId?: string;
  drawerOpen?: boolean;
  onOpenDrawer: (content: PlmDrawerPayload | null, immediate?: boolean) => void;
  onTabChange?: (nextTab: PlmTabKey) => void;
  onToast?: (message: string) => void;
}

export function usePlmWorkspaceState({
  initialTab,
  initialSubTab,
  initialProductId,
  drawerOpen,
  onOpenDrawer,
  onTabChange,
  onToast,
}: UsePlmWorkspaceStateArgs) {
  const [tab, setTabState] = useState<PlmTabKey>(initialTab);
  const tabRef = useRef<PlmTabKey>(initialTab);
  const onTabChangeRef = useRef(onTabChange);
  onTabChangeRef.current = onTabChange;

  const setTab = useCallback((nextTab: PlmTabKey) => {
    if (tabRef.current !== nextTab) {
      tabRef.current = nextTab;
      setSearchQuery('');
    }
    setTabState(nextTab);
    onTabChangeRef.current?.(nextTab);
  }, []);
  const [bomViewMode, setBomViewMode] = useState<PlmBomViewMode>('tree');
  const [changeSubTab, setChangeSubTab] = useState<PlmChangeSubTab>(() => matchingSubTab(CHANGE_SUBTABS, initialSubTab) ?? 'ecn');
  const [vaultSubTab, setVaultSubTab] = useState<PlmVaultSubTab>(() => matchingSubTab(VAULT_SUBTABS, initialSubTab) ?? 'vault');
  const [vaultView, setVaultView] = useState<PlmVaultView>('files');
  const [qualitySubTab, setQualitySubTab] = useState<PlmQualitySubTab>(() => matchingSubTab(QUALITY_SUBTABS, initialSubTab) ?? 'quality');
  const [sapSubTab, setSapSubTab] = useState<PlmSapSubTab>(() => matchingSubTab(SAP_SUBTABS, initialSubTab) ?? 'boundary');
  const [ebomSourceMode, setEbomSourceMode] = useState<PlmEbomSourceMode>(
    () => PLM_EBOM_MODE_OPTIONS.find(({ key }) => key === initialSubTab)?.key ?? 'sap',
  );
  const viewer = useViewer();
  const swrScopeKey = useSwrScopeKey();
  const warmVault = pages.vault.get(viewer);
  const warmBom = pages.bom.get(viewer);
  const cachedEcns = getCached<{ items: PlmEcn[] }>(swrScopeKey, 'plm:ecns');
  const cachedEcrs = getCached<{ items: PlmEcr[] }>(swrScopeKey, 'plm:ecrs');
  const cachedPkgs = getCached<{ items: PlmReleasePackage[] }>(swrScopeKey, 'plm:packages');
  const cachedBomOverview = getCached<PlmBomOverviewResponse>(swrScopeKey, 'plm:bom-overview');
  const initialBomOverview = warmBom ?? cachedBomOverview ?? null;
  const [selected, setBomSelection] = useState<ClientPlmBomSelection>({ productId: initialProductId?.trim() ?? '' });
  const bomSelection = selected.productId || selected.bomKey ? selected : defaultBom(initialBomOverview ?? undefined) ?? selected;
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Domain state
  const [overview, setOverview] = useState<PlmBomOverviewResponse | null>(initialBomOverview);
  const [parts, setParts] = useState<PlmPart[]>([]);
  const [bomLoad, setBomLoad] = useState<BomLoad | null>(null);
  const [bomRetry, setBomRetry] = useState(0);
  const loadedBom = useRef<{ key: string; attempt: number } | null>(null);
  const { productId, bomKey, plant } = bomSelection;
  const selectedBomKey = bomIdentity(bomSelection);
  const warmTree = viewer && bomTree.get(viewer, selectedBomKey);
  const currentBom = bomLoad?.key === selectedBomKey ? bomLoad : null;
  const bomResponse = currentBom?.status === 'loaded' ? currentBom.response
    : currentBom?.status === 'error' ? null : warmTree ?? null;
  const bomError = currentBom?.status === 'error' ? currentBom.message : null;
  const hasBomTarget = Boolean(productId.trim() || bomKey?.trim());
  const bomLoading = !bomResponse && hasBomTarget && (!currentBom || currentBom.status === 'loading');
  const retryBom = useCallback(() => setBomRetry((attempt) => attempt + 1), []);
  const [ecns, setEcns] = useState<PlmEcn[]>(cachedEcns?.items ?? []);
  const [ecrs, setEcrs] = useState<PlmEcr[]>(cachedEcrs?.items ?? []);
  const [autoNotifyEnabled, setAutoNotifyEnabled] = useState<boolean>(false);
  const [vaultFiles, setVaultFiles] = useState<PlmVaultFile[]>(warmVault?.items ?? warmVault?.files ?? []);
  const [vaultTotal, setVaultTotal] = useState<number>(warmVault?.totalAll ?? warmVault?.total ?? warmVault?.items?.length ?? 0);
  const [vaultRefreshVersion, setVaultRefreshVersion] = useState<number>(0);
  const [releasePkgs, setReleasePkgs] = useState<PlmReleasePackage[]>(cachedPkgs?.items ?? []);
  const [sapJobs, setSapJobs] = useState<PlmSapSyncJob[]>([]);
  const [boundaries, setBoundaries] = useState<PlmSystemBoundaryItem[]>([]);
  const [syncHealth, setSyncHealth] = useState<PlmSyncHealthResponse | null>(null);
  const [latestSapJob, setLatestSapJob] = useState<PlmSapSyncJob | null>(null);

  // Loading & busy states
  const { load, states } = usePlmTabLoader<WorkspaceData>();
  const [busyFileKey, setBusyFileKey] = useState<string | null>(null);
  const [transitioningEcn, setTransitioningEcn] = useState<boolean>(false);
  const [signingDept, setSigningDept] = useState<PlmCcbDepartment | null>(null);
  const [verifyingClose, setVerifyingClose] = useState<boolean>(false);
  const [creatingEcn, setCreatingEcn] = useState<boolean>(false);
  const [transitioningEcr, setTransitioningEcr] = useState<boolean>(false);
  const [signingEcrNode, setSigningEcrNode] = useState<boolean>(false);
  const [dispatchingEcrNotify, setDispatchingEcrNotify] = useState<boolean>(false);
  const [creatingEcr, setCreatingEcr] = useState<boolean>(false);
  const [updatingEcr, setUpdatingEcr] = useState<boolean>(false);
  const [runningSapSync, setRunningSapSync] = useState<boolean>(false);
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawerKind>(null);
  const [previousDrawerOpen, setPreviousDrawerOpen] = useState(drawerOpen);
  if (drawerOpen !== previousDrawerOpen) {
    setPreviousDrawerOpen(drawerOpen);
    // Clear the selection before the payload sync effect can publish a dismissed drawer again.
    if (drawerOpen === false) setActiveDrawer(null);
  }
  const activeDrawerRef = useRef<ActiveDrawerKind>(null);
  activeDrawerRef.current = activeDrawer;
  const [active3dFile, setActive3dFile] = useState<Plm3dViewerFileRef | null>(null);

  useLayoutEffect(() => {
    if (tabRef.current !== initialTab) {
      tabRef.current = initialTab;
      setSearchQuery('');
    }
    setTabState(initialTab);
  }, [initialTab]);

  useLayoutEffect(() => {
    const change = matchingSubTab(CHANGE_SUBTABS, initialSubTab);
    const vault = matchingSubTab(VAULT_SUBTABS, initialSubTab);
    const quality = matchingSubTab(QUALITY_SUBTABS, initialSubTab);
    const sap = matchingSubTab(SAP_SUBTABS, initialSubTab);
    const ebom = PLM_EBOM_MODE_OPTIONS.find(({ key }) => key === initialSubTab)?.key;
    if (change) setChangeSubTab(change);
    if (vault) setVaultSubTab(vault);
    if (quality) setQualitySubTab(quality);
    if (sap) setSapSubTab(sap);
    if (ebom) setEbomSourceMode(ebom);
  }, [initialSubTab]);

  const userSelectedBomRef = useRef(false);

  useLayoutEffect(() => {
    const clean = initialProductId?.trim();
    if (clean) {
      userSelectedBomRef.current = true;
      setBomSelection({ productId: clean });
    }
  }, [initialProductId]);

  const loadWorkspaceData = useCallback((key: WorkspaceData, refresh: boolean) => {
    switch (key) {
      case 'bom-overview':
        return load(key, () => (
          viewer
            ? pages.bom.refresh(viewer, fetchPlmBomOverview, { force: refresh })
            : swrFetch(swrScopeKey, 'plm:bom-overview', () => fetchPlmBomOverview(), { forceRefresh: refresh })
        ), (overviewData) => {
          setOverview(overviewData);
          if (userSelectedBomRef.current) return;
          const selection = defaultBom(overviewData);
          if (selection) setBomSelection((prev) => prev.productId || prev.bomKey ? prev : selection);
        }, refresh);
      case 'ecn':
        return load(key, () => swrFetch(swrScopeKey, 'plm:ecns', () => fetchPlmEcns(), { forceRefresh: refresh }), (data) => setEcns(data.items ?? []), refresh);
      case 'ecr':
        return load(key, () => swrFetch(swrScopeKey, 'plm:ecrs', () => fetchPlmEcrs(), { forceRefresh: refresh }), (data) => {
          setEcrs(data.items ?? []);
          if (typeof data.autoNotifyEnabled === 'boolean') {
            setAutoNotifyEnabled(data.autoNotifyEnabled);
          }
        }, refresh);
      case 'vault-files':
        return load(key, () => pages.vault.refresh(viewer, () => fetchPlmVaultFiles({ page: 1, pageSize: 50 }), { force: refresh }), (data) => {
          const items = data.items ?? data.files ?? [];
          setVaultFiles(items);
          setVaultTotal(data.totalAll ?? data.total ?? items.length);
          if (refresh) setVaultRefreshVersion((version) => version + 1);
        }, refresh);
      case 'cad-locks':
        return load(key, () => fetchPlmParts({ page: 1, pageSize: 100 }), (data) => setParts(data.items ?? []), refresh);
      case 'packages':
        return load(key, () => swrFetch(swrScopeKey, 'plm:packages', () => fetchPlmReleasePkgs(), { forceRefresh: refresh }), (data) => setReleasePkgs(data.items ?? []), refresh);
      case 'sap-queue':
        return load(key, fetchPlmSapSyncQueue, (data) => {
          setSapJobs(data.jobs ?? []);
          setBoundaries(data.systemBoundaries ?? []);
        }, refresh);
      case 'sync-health':
        return load(key, fetchPlmSyncHealth, setSyncHealth, refresh);
    }
  }, [load, swrScopeKey, viewer]);

  const pageResources = useMemo<WorkspaceData[]>(() => {
    if (tab === 'bom') return ['bom-overview'];
    if (tab === 'ecn' && changeSubTab !== 'impact') return [changeSubTab];
    if (tab === 'cad') {
      if (vaultSubTab === 'vault') return [vaultView === 'files' ? 'vault-files' : 'cad-locks'];
      if (vaultSubTab === 'packages') return ['packages'];
    }
    if (tab === 'sap' && sapSubTab === 'boundary') return ['bom-overview', 'ecn', 'sap-queue', 'sync-health'];
    return [];
  }, [tab, changeSubTab, vaultSubTab, vaultView, sapSubTab]);

  useEffect(() => {
    for (const key of pageResources) void loadWorkspaceData(key, false);
  }, [pageResources, loadWorkspaceData]);

  const loadAll = useCallback(async () => {
    invalidateSwr('plm:');
    await Promise.all(pageResources.map((key) => loadWorkspaceData(key, true)));
  }, [pageResources, loadWorkspaceData]);
  const loadVaultData = useCallback(() => {
    pages.vault.invalidate(viewer);
    return loadWorkspaceData('vault-files', true);
  }, [loadWorkspaceData, viewer]);
  const loading = pageResources.some(key => {
    if (key === 'vault-files' && warmVault) return false;
    if (key === 'bom-overview' && initialBomOverview) return false;
    if (key === 'ecn' && cachedEcns) return false;
    if (key === 'ecr' && cachedEcrs) return false;
    if (key === 'packages' && cachedPkgs) return false;
    return !states[key] || states[key]?.status === 'loading';
  });
  const error = pageResources.map((key) => states[key]).find((state) => state?.status === 'error');
  const errorMsg = error?.status === 'error' ? error.message : null;

  const needsChangeParts = activeDrawer?.kind === 'new_ecn' || activeDrawer?.kind === 'new_ecr';
  useEffect(() => {
    if (!needsChangeParts) return;
    let active = true;
    fetchPlmParts({ page: 1, pageSize: 100 }).then((data) => {
      if (active) setParts(data.items ?? []);
    }).catch(() => { if (active) onToast?.('物料加载失败，请重新打开表单'); });
    return () => { active = false; };
  }, [needsChangeParts, onToast]);

  const drawerPartSap = activeDrawer?.kind === 'part' && !activeDrawer.engineeringOnly ? activeDrawer.sap : undefined;
  useEffect(() => {
    if (!drawerPartSap || tab === 'cad') return;
    let active = true;
    fetchPlmVaultFiles({ sapCode: drawerPartSap, page: 1, pageSize: 50 }).then((data) => {
      if (active) setVaultFiles((previous) => [
        ...previous.filter((file) => file.sapCode !== drawerPartSap), ...(data.items ?? data.files ?? []),
      ]);
    }).catch(() => {});
    return () => { active = false; };
  }, [drawerPartSap, tab]);

  useEffect(() => {
    if (tab !== 'bom' || ebomSourceMode !== 'sap' || !hasBomTarget) return;
    if (loadedBom.current?.key === selectedBomKey && loadedBom.current.attempt === bomRetry) return;
    loadedBom.current = null;
    let active = true;
    setBomLoad({ key: selectedBomKey, status: 'loading' });
    fetchPlmBom(productId, { plant, bomKey, maxDepth: 6 })
      .then((response) => {
        if (!active) return;
        if ((bomKey && response.bom.bomKey !== bomKey) || (plant && response.bom.plant !== plant)) {
          setBomLoad({ key: selectedBomKey, status: 'error', message: '返回的 EBOM 与所选版本或工厂不符' });
          return;
        }
        loadedBom.current = { key: selectedBomKey, attempt: bomRetry };
        setBomLoad({ key: selectedBomKey, status: 'loaded', response });
      })
      .catch((err) => {
        if (active) setBomLoad({
          key: selectedBomKey,
          status: 'error',
          message: errorText(err, '读取 EBOM 失败'),
        });
      });
    return () => { active = false; };
  }, [tab, ebomSourceMode, selectedBomKey, hasBomTarget, productId, plant, bomKey, bomRetry]);

  const handleSelectBom = useCallback(
    (nextSelection: ClientPlmBomSelection) => {
      userSelectedBomRef.current = true;
      setBomSelection(nextSelection);
      setTab('bom');
      setBomViewMode('tree');
      setEbomSourceMode('sap');
      setActiveDrawer(null);
      onOpenDrawer(null, true);
    },
    [onOpenDrawer, setTab],
  );

  const handleToggleCadLock = useCallback(
    async (part: PlmPart, file: PlmCadFile) => {
      const key = `${part.sap}:${file.fileName}`;
      const isCheckedOut = file.lockState === 'checked_out';
      setBusyFileKey(key);
      try {
        const res = await togglePlmCadLock({
          sap: part.sap,
          fileName: file.fileName,
          action: isCheckedOut ? 'checkin' : 'checkout',
          nextRev: isCheckedOut ? bumpMinorRev(file.rev) : undefined,
          note: isCheckedOut ? '受控检入并升版' : '检出编辑锁定',
        });

        setParts((prev) => prev.map((p) => (p.sap === res.part.sap ? res.part : p)));
        setBomLoad((prev) => {
          if (prev?.status !== 'loaded') return prev;
          const refreshPart = (row: PlmBomResponse['rows'][number]) =>
            row.sap === res.part.sap ? { ...row, part: res.part } : row;
          const { response } = prev;
          return {
            ...prev,
            response: {
              ...response,
              rows: response.rows.map(refreshPart),
              diffSummary: {
                ...response.diffSummary,
                rows: response.diffSummary.rows.map(refreshPart),
              },
            },
          };
        });
        setActiveDrawer((prev) =>
          prev && prev.kind === 'part' && prev.sap === res.part.sap
            ? { ...prev, part: res.part }
            : prev,
        );
        onToast?.(
          isCheckedOut
            ? `${file.fileName} 已检入升版至 ${res.file.rev}`
            : `${file.fileName} 已检出锁定`,
        );
      } catch (err) {
        if (err instanceof PlmApiError && err.status === 409) {
          onToast?.(`检出冲突：${err.message}`);
        } else {
          onToast?.(errorText(err, '图档锁定操作失败'));
        }
      } finally {
        setBusyFileKey(null);
      }
    },
    [onToast],
  );

  const handleTransitionEcn = useCallback(
    async (
      ecn: PlmEcn,
      action: PlmEcnAction,
      comment?: string,
      overrideReason?: string,
    ) => {
      setTransitioningEcn(true);
      try {
        const res = await transitionPlmEcn(ecn.id, { action, comment, overrideReason });
        setEcns((prev) => prev.map((item) => (item.id === res.ecn.id ? res.ecn : item)));
        if (res.updatedParts.length > 0) {
          const patchMap = new Map(res.updatedParts.map((p) => [p.sap, p]));
          setParts((prev) => prev.map((p) => patchMap.get(p.sap) ?? p));
        }
        if (res.sapJob) {
          setSapJobs((prev) => [res.sapJob!, ...prev]);
          setLatestSapJob(res.sapJob);
        }
        retryBom();

        const actionLabel =
          action === 'submit'
            ? '已提交 CCB 会签'
            : action === 'approve'
              ? '已审批通过，可推送 SAP'
              : action === 'reject'
                ? '已退回修改'
                : '已加入 SAP 抛转队列';
        onToast?.(`${res.ecn.id} ${actionLabel}`);
      } catch (err) {
        if (err instanceof PlmApiError && err.status === 403 && err.code === 'SOD_VIOLATION') {
          throw err;
        }
        onToast?.(errorText(err, 'ECN 状态流转失败'));
      } finally {
        setTransitioningEcn(false);
      }
    },
    [retryBom, onToast],
  );

  const handleSignoffEcn = useCallback(
    async (
      ecn: PlmEcn,
      dept: PlmCcbDepartment,
      decision: 'approved' | 'rejected',
      comment?: string,
    ) => {
      setSigningDept(dept);
      try {
        const res = await signoffPlmEcn({ ecnId: ecn.id, dept, decision, comment });
        setEcns((prev) => prev.map((item) => (item.id === res.ecn.id ? res.ecn : item)));
        onToast?.(
          decision === 'approved'
            ? `${dept} 已同意会签${res.allApproved ? '（四部门全部通过）' : ''}`
            : `${dept} 已驳回会签`,
        );
      } catch (err) {
        onToast?.(errorText(err, 'CCB 会签失败'));
      } finally {
        setSigningDept(null);
      }
    },
    [onToast],
  );

  const handleVerifyCloseEcn = useCallback(
    async (ecn: PlmEcn, effectiveBatchOrWo: string, note?: string) => {
      setVerifyingClose(true);
      try {
        const res = await verifyClosePlmEcn({ ecnId: ecn.id, effectiveBatchOrWo, note });
        setEcns((prev) => prev.map((item) => (item.id === res.ecn.id ? res.ecn : item)));
        onToast?.(`${res.ecn.id} 已完成生效批次核验闭环（${effectiveBatchOrWo}）`);
      } catch (err) {
        onToast?.(errorText(err, '批次核验闭环失败'));
      } finally {
        setVerifyingClose(false);
      }
    },
    [onToast],
  );

  const handleCreateEcn = useCallback(
    async (input: PlmCreateEcnInput) => {
      setCreatingEcn(true);
      try {
        const res = await createPlmEcn(input);
        setEcns((prev) => [res.ecn, ...prev]);
        setTab('ecn');
        setChangeSubTab('ecn');
        setActiveDrawer({ kind: 'ecn', id: res.ecn.id });
        onToast?.(`已创建工程变更单 ${res.ecn.id}`);
      } finally {
        setCreatingEcn(false);
      }
    },
    [onToast, setTab],
  );

  const handleCreateEcr = useCallback(
    async (input: PlmEcrCreateInput) => {
      setCreatingEcr(true);
      try {
        const res = await createPlmEcr(input);
        setEcrs((prev) => [res.ecr, ...prev]);
        setTab('ecn');
        setChangeSubTab('ecr');
        setActiveDrawer({ kind: 'ecr', ecrNo: res.ecr.ecrNo });
        onToast?.(
          res.ecr.status === 'draft'
            ? `已保存草稿 ${res.ecr.ecrNo}`
            : `已发起变更申请 ${res.ecr.ecrNo}`,
        );
      } finally {
        setCreatingEcr(false);
      }
    },
    [onToast, setTab],
  );

  const handleUpdateEcr = useCallback(
    async (ecrNo: string, input: PlmEcrCreateInput) => {
      setUpdatingEcr(true);
      try {
        const res = await updatePlmEcr({ ecrNo, ...input });
        setEcrs((prev) => prev.map((x) => (x.ecrNo === res.ecr.ecrNo ? res.ecr : x)));
        setActiveDrawer({ kind: 'ecr', ecrNo: res.ecr.ecrNo });
        onToast?.(
          res.ecr.status === 'draft'
            ? `已保存草稿 ${res.ecr.ecrNo}`
            : `已提交并发起会签 ${res.ecr.ecrNo}`,
        );
      } finally {
        setUpdatingEcr(false);
      }
    },
    [onToast],
  );

  const handleTransitionEcr = useCallback(
    async (
      ecr: PlmEcr,
      action: PlmEcrAction,
      opts?: { evalNote?: string; switchMode?: string; overrideReason?: string },
    ) => {
      setTransitioningEcr(true);
      try {
        const res = await transitionPlmEcr({
          ecrNo: ecr.ecrNo,
          action,
          evalNote: opts?.evalNote,
          switchMode: opts?.switchMode,
          overrideReason: opts?.overrideReason,
        });
        setEcrs((prev) => prev.map((x) => (x.ecrNo === res.ecr.ecrNo ? res.ecr : x)));
        if (res.createdEcn) {
          setEcns((prev) => [res.createdEcn!, ...prev]);
          setChangeSubTab('ecn');
          setActiveDrawer({ kind: 'ecn', id: res.createdEcn.id });
          onToast?.(`已将 ${res.ecr.ecrNo} 转为正式变更单 ${res.createdEcn.id}`);
        } else {
          onToast?.(
            action === 'submit'
              ? `${res.ecr.ecrNo} 已提交评估`
              : action === 'approve'
                ? `${res.ecr.ecrNo} 已批准，可点击「转为正式 ECN」`
                : `${res.ecr.ecrNo} 已驳回`,
          );
        }
      } catch (err) {
        if (err instanceof PlmApiError && err.status === 403 && err.code === 'SOD_VIOLATION') {
          throw err;
        }
        onToast?.(errorText(err, 'ECR 流转失败'));
      } finally {
        setTransitioningEcr(false);
      }
    },
    [onToast],
  );

  const handleSignoffEcrNode = useCallback(
    async (
      ecr: PlmEcr,
      nodeId: string,
      decision: 'approved' | 'rejected',
      comment?: string,
    ) => {
      setSigningEcrNode(true);
      try {
        const res = await signoffPlmEcrNode({
          ecrNo: ecr.ecrNo,
          nodeId,
          decision,
          comment,
        });
        setEcrs((prev) => prev.map((x) => (x.ecrNo === res.ecr.ecrNo ? res.ecr : x)));
        onToast?.(
          decision === 'rejected'
            ? `${res.ecr.ecrNo} 已签批「不予变更」`
            : res.allRequiredApproved
              ? `${res.ecr.ecrNo} 全部必签节点已通过，流转至「评审通过待通告」`
              : `${res.ecr.ecrNo} 节点「${res.signedNode.roleLabel}」已同意变更`,
        );
      } finally {
        setSigningEcrNode(false);
      }
    },
    [onToast],
  );

  const handleDispatchEcrNotify = useCallback(
    async (ecr: PlmEcr, mode: 'dry_run' | 'mark_notified', note?: string) => {
      setDispatchingEcrNotify(true);
      try {
        const res = await dispatchPlmEcrNotify({ ecrNo: ecr.ecrNo, mode, note });
        setEcrs((prev) => prev.map((x) => (x.ecrNo === res.ecr.ecrNo ? res.ecr : x)));
        onToast?.(
          mode === 'mark_notified'
            ? `${res.ecr.ecrNo} 已标记通知并归档`
            : `${res.ecr.ecrNo} 通告干跑预演完成`,
        );
        return res;
      } finally {
        setDispatchingEcrNotify(false);
      }
    },
    [onToast],
  );

  const handleRunSapSync = useCallback(
    async (
      targetType: PlmSapSyncTargetType,
      targetId: string,
      mode: PlmSapSyncMode,
    ) => {
      setRunningSapSync(true);
      try {
        const res = await runPlmSapSync({ targetType, targetId, mode });
        setLatestSapJob(res.job);
        setSapJobs((prev) => [res.job, ...prev.filter((j) => j.id !== res.job.id)]);
        if (res.validationPassed) {
          onToast?.(
            mode === 'dry_run'
              ? `预检通过：${res.job.targetLabel}`
              : `已加入 SAP 抛转队列：${res.job.targetLabel}`,
          );
        } else {
          onToast?.(`校验未通过：${res.job.message}`);
        }
      } catch (err) {
        onToast?.(errorText(err, 'SAP 校验失败'));
      } finally {
        setRunningSapSync(false);
      }
    },
    [onToast],
  );

  // Hydrate part detail from server when opened by SAP code alone
  useEffect(() => {
    if (!activeDrawer || activeDrawer.kind !== 'part' || activeDrawer.part) return;
    const localMatch = parts.find((p) => p.sap === activeDrawer.sap);
    if (localMatch) {
      setActiveDrawer((prev) =>
        prev && prev.kind === 'part' && prev.sap === localMatch.sap
          ? { ...prev, part: localMatch }
          : prev,
      );
      return;
    }
    let cancelled = false;
    fetchPlmPartDetail(activeDrawer.sap)
      .then((detail) => {
        if (cancelled) return;
        setActiveDrawer((prev) =>
          prev && prev.kind === 'part' && prev.sap === detail.part.sap
            ? { ...prev, part: detail.part, whereUsed: detail.whereUsed }
            : prev,
        );
      })
      .catch((err) => {
        if (!cancelled) {
          onToast?.(errorText(err, `未找到物料 ${activeDrawer.sap}`));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeDrawer, parts, onToast]);

  const openPartDrawer = useCallback(
    (part: PlmPart, opts?: { hasSubBom?: boolean }) => {
      if (drawerOpen !== false && activeDrawer?.kind === 'part' && activeDrawer.sap === part.sap) {
        setActiveDrawer(null);
        onOpenDrawer(null);
        return;
      }
      setActiveDrawer({
        kind: 'part',
        sap: part.sap,
        part,
        hasSubBom: opts?.hasSubBom ?? Boolean(part.hasBom),
      });
    },
    [drawerOpen, activeDrawer, onOpenDrawer],
  );

  const openPartSapDrawer = useCallback(
    (sap: string, opts?: { hasSubBom?: boolean }) => {
      if (drawerOpen !== false && activeDrawer?.kind === 'part' && activeDrawer.sap === sap) {
        setActiveDrawer(null);
        onOpenDrawer(null);
        return;
      }
      setActiveDrawer({
        kind: 'part',
        sap,
        hasSubBom: opts?.hasSubBom,
      });
    },
    [drawerOpen, activeDrawer, onOpenDrawer],
  );

  const openEcnDrawer = useCallback(
    (ecn: PlmEcn) => {
      if (drawerOpen !== false && activeDrawer?.kind === 'ecn' && activeDrawer.id === ecn.id) {
        setActiveDrawer(null);
        onOpenDrawer(null);
        return;
      }
      setActiveDrawer({ kind: 'ecn', id: ecn.id });
    },
    [drawerOpen, activeDrawer, onOpenDrawer],
  );

  const openEcrDrawer = useCallback(
    (ecr: PlmEcr) => {
      if (drawerOpen !== false && activeDrawer?.kind === 'ecr' && activeDrawer.ecrNo === ecr.ecrNo) {
        setActiveDrawer(null);
        onOpenDrawer(null);
        return;
      }
      setActiveDrawer({ kind: 'ecr', ecrNo: ecr.ecrNo });
    },
    [drawerOpen, activeDrawer, onOpenDrawer],
  );

  const openEcrNotifyDrawer = useCallback(
    (ecr: PlmEcr) => {
      if (drawerOpen !== false && activeDrawer?.kind === 'ecr_notify' && activeDrawer.ecrNo === ecr.ecrNo) {
        setActiveDrawer(null);
        onOpenDrawer(null);
        return;
      }
      setActiveDrawer({ kind: 'ecr_notify', ecrNo: ecr.ecrNo });
    },
    [drawerOpen, activeDrawer, onOpenDrawer],
  );

  const openNewEcnDrawer = useCallback(() => {
    setActiveDrawer({ kind: 'new_ecn' });
  }, []);

  const openNewEcrDrawer = useCallback(() => {
    setActiveDrawer({ kind: 'new_ecr' });
  }, []);

  const handleSelectTab = useCallback(
    (nextTab: PlmTabKey) => {
      setTab(nextTab);
      setActiveDrawer(null);
      onOpenDrawer(null, true);
    },
    [onOpenDrawer, setTab],
  );

  return {
    tab,
    setTab,
    bomViewMode,
    setBomViewMode,
    changeSubTab,
    setChangeSubTab,
    vaultSubTab,
    setVaultSubTab,
    vaultView,
    setVaultView,
    sapSubTab,
    setSapSubTab,
    ebomSourceMode,
    setEbomSourceMode,
    qualitySubTab,
    setQualitySubTab,
    bomSelection,
    searchQuery,
    setSearchQuery,
    overview: overview ?? warmBom ?? null,
    parts,
    bomResponse,
    ecns,
    ecrs,
    setEcrs,
    autoNotifyEnabled,
    vaultFiles: states['vault-files']?.status === 'loaded' ? vaultFiles : warmVault?.items ?? warmVault?.files ?? vaultFiles,
    setVaultFiles,
    vaultTotal: states['vault-files']?.status === 'loaded' ? vaultTotal : warmVault?.totalAll ?? warmVault?.total ?? vaultTotal,
    setVaultTotal,
    vaultRefreshVersion,
    releasePkgs,
    setReleasePkgs,
    sapJobs,
    boundaries,
    syncHealth,
    latestSapJob,
    loading,
    bomLoading,
    bomError,
    retryBom,
    errorMsg,
    busyFileKey,
    transitioningEcn,
    signingDept,
    verifyingClose,
    creatingEcn,
    transitioningEcr,
    signingEcrNode,
    dispatchingEcrNotify,
    creatingEcr,
    updatingEcr,
    runningSapSync,
    activeDrawer,
    setActiveDrawer,
    activeDrawerRef,
    active3dFile,
    setActive3dFile,
    loadAll,
    loadVaultData,
    handleSelectBom,
    handleToggleCadLock,
    handleTransitionEcn,
    handleSignoffEcn,
    handleVerifyCloseEcn,
    handleCreateEcn,
    handleCreateEcr,
    handleUpdateEcr,
    handleTransitionEcr,
    handleSignoffEcrNode,
    handleDispatchEcrNotify,
    handleRunSapSync,
    openPartDrawer,
    openPartSapDrawer,
    openEcnDrawer,
    openEcrDrawer,
    openEcrNotifyDrawer,
    openNewEcnDrawer,
    openNewEcrDrawer,
    handleSelectTab,
  };
}
