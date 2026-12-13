import { isOverlayTop, requestOverlayDismiss } from '../ui/overlayStack';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  PlanningBundleResponse,
  RdProject,
  RdSnapshotResponse,
} from '../../shared/types';
import { injectAllWorkbenchApiClients } from '../api/injectAllApiClients';
import {
  fetchInsightsList,
  fetchPlanningBundle,
  fetchProjectRefreshStatus,
  fetchRdSnapshot,
  PlmApiError,
  triggerProjectRefresh,
} from '../api/workbenchApi';
import {
  buildSigninRedirectUrl,
  shouldSilentRedirectToSignin,
} from './useWorkbenchRouter';

export interface UseWorkbenchDataArgs {
  apiClient: APIClientLike | null;
  onDefaultProjectId: (pid: string) => void;
  showToast: (msg: string) => void;
}

export function useWorkbenchData({
  apiClient,
  onDefaultProjectId,
  showToast,
}: UseWorkbenchDataArgs) {
  const [snapshot, setSnapshot] = useState<RdSnapshotResponse | null>(null);
  const [planning, setPlanning] = useState<PlanningBundleResponse | null>(null);
  const [insightsBadgeCount, setInsightsBadgeCount] = useState<number>(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [redirectingAuth, setRedirectingAuth] = useState<boolean>(() =>
    shouldSilentRedirectToSignin(apiClient as any),
  );
  const [refreshingProject, setRefreshingProject] = useState<boolean>(false);
  const pollTimerRef = useRef<number | null>(null);

  const loadData = useCallback(async () => {
    setLoadError(null);
    setAuthRequired(false);
    if (shouldSilentRedirectToSignin(apiClient as any)) {
      setRedirectingAuth(true);
      if (typeof window !== 'undefined') {
        window.location.replace(buildSigninRedirectUrl());
      }
      return;
    }
    setRedirectingAuth(false);
    try {
      injectAllWorkbenchApiClients(apiClient);
      const [rdSnap, planBundle] = await Promise.all([
        fetchRdSnapshot(),
        fetchPlanningBundle(),
      ]);
      setSnapshot(rdSnap);
      setPlanning(planBundle);
      fetchInsightsList({ includeLiveAlerts: false })
        .then((ins) => setInsightsBadgeCount(ins.summary.openP0P1))
        .catch(() => {});
      const rich = rdSnap.projects.filter((p) => p.hasWf === 1 && rdSnap.workflows[p.id]);
      if (rich.length > 0 && !rdSnap.workflows['7000538562']) {
        onDefaultProjectId(rich[0]!.id);
      }
    } catch (err) {
      if (err instanceof PlmApiError && (err.status === 401 || err.status === 403)) {
        setAuthRequired(true);
      } else {
        setLoadError(err instanceof Error ? err.message : '数据加载失败');
      }
    }
  }, [apiClient, onDefaultProjectId]);

  useEffect(() => {
    void loadData();
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    };
  }, [loadData]);

  const refreshSnapshotOnly = useCallback(async () => {
    try {
      setSnapshot(await fetchRdSnapshot());
    } catch {
      // non-fatal background refresh
    }
  }, []);

  const refreshCurrentProject = useCallback(
    async (currentProject: RdProject | undefined) => {
      if (!currentProject || refreshingProject) return;
      const targetId = currentProject.id;
      if (currentProject.source === 'native' || targetId.startsWith('NAT-')) {
        setRefreshingProject(true);
        try {
          setSnapshot(await fetchRdSnapshot());
          showToast('已刷新原生 IPD 项目最新状态');
        } catch {
          showToast('刷新原生项目状态失败，请稍后重试');
        } finally {
          setRefreshingProject(false);
        }
        return;
      }
      setRefreshingProject(true);
      try {
        const res = await triggerProjectRefresh(targetId);
        showToast(
          res.request.debounced
            ? '60 秒内已提交刷新请求，正在等待最新流程回传'
            : `已提交「${currentProject.n}」流程刷新请求`,
        );
        let attempts = 0;
        const poll = async () => {
          attempts++;
          try {
            const st = await fetchProjectRefreshStatus(targetId);
            if (st.request?.status === 'done') {
              setSnapshot(await fetchRdSnapshot());
              setRefreshingProject(false);
              showToast('当前项目流程已同步最新状态');
              return;
            }
            if (st.request?.status === 'failed') {
              setRefreshingProject(false);
              showToast(st.request.errorMessage || '刷新任务执行失败，请稍后重试');
              return;
            }
          } catch {
            // ignore transient poll error
          }
          if (attempts < 4) pollTimerRef.current = window.setTimeout(poll, 1500);
          else setRefreshingProject(false);
        };
        pollTimerRef.current = window.setTimeout(poll, 1200);
      } catch {
        setRefreshingProject(false);
        showToast('提交刷新请求失败，请稍后重试');
      }
    },
    [refreshingProject, showToast],
  );

  return {
    snapshot,
    planning,
    insightsBadgeCount,
    setInsightsBadgeCount,
    loadError,
    authRequired,
    redirectingAuth,
    refreshingProject,
    loadData,
    refreshSnapshotOnly,
    refreshCurrentProject,
  };
}

const SHEET_CLICK_KEEP_SELECTOR =
  '#detailSheet, [data-ipd-drawer], [data-ipd-create-project], [data-cmdk-trigger], [data-command-palette], [role="dialog"], .rm-item, .rm-unsched-btn, .rm-m-card, .ipd-l2-card, .ipd-gate-btn, [data-open-proj], .waist-node, .ptree-prod, .ttree-card, .ttree-plat, [data-plm-bom-row], [data-plm-part-row], [data-plm-ecn-card], [data-plm-ecr-card], [data-plm-new-ecn], [data-plm-drawer-trigger], #btnTopNewEcn, [data-plm-cad-row], [data-plm-vault-row], [data-plm-pkg-row], [data-plm-quality-row], [data-plm-cert-row], [data-plm-req-row], [data-cbb-row], [data-insight-row], [data-insight-new-btn]';

export function useWorkbenchDismissListeners(args: {
  sheetOpen: boolean;
  onEscapeExtra: () => void;
}): void {
  const { sheetOpen, onEscapeExtra } = args;
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const sheet = document.getElementById('detailSheet');
      if (!sheet || !sheetOpen || !isOverlayTop(sheet)) return;
      if ((e.target as HTMLElement | null)?.closest(SHEET_CLICK_KEEP_SELECTOR)) return;
      requestOverlayDismiss(sheet);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && e.key === 'Escape') {
        onEscapeExtra();
      }
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [sheetOpen, onEscapeExtra]);
}
