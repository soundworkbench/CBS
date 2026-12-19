import type { NavKey } from './Sidebar';
import { useViewer } from '../viewer';
import { canceled, errorText } from '../api/feedback';
import { cachedOverview, refreshPlanning, refreshSnapshot, routeData } from '../api/overviewCache';
import { isOverlayTop, requestOverlayDismiss } from '../ui/overlayStack';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  PlanningBundleResponse,
  RdProject,
  RdSnapshotResponse,
} from '../../shared/types';
import { injectAllWorkbenchApiClients } from '../api/injectAllApiClients';
import {
  fetchInsightsList,
  fetchProjectRefreshStatus,
  PlmApiError,
  triggerProjectRefresh,
} from '../api/workbenchApi';
import {
  buildSigninRedirectUrl,
  shouldSilentRedirectToSignin,
} from './useWorkbenchRouter';

export interface UseWorkbenchDataArgs {
  apiClient: APIClientLike | null;
  nav: NavKey;
  createWizardOpen?: boolean;
  skipInsightsBadge?: boolean;
  onDefaultProjectId: (pid: string) => void;
  showToast: (msg: string) => void;
}

export function useWorkbenchData({
  apiClient,
  nav,
  createWizardOpen,
  skipInsightsBadge = false,
  onDefaultProjectId,
  showToast,
}: UseWorkbenchDataArgs) {
  const viewer = useViewer();
  const { view, planning: needsPlan } = routeData(nav);
  const wantPlanning = needsPlan || Boolean(createWizardOpen);
  const [full, setFull] = useState<RdSnapshotResponse | null>(() => cachedOverview(viewer)?.snapshot ?? null);
  const [projects, setProjects] = useState<RdSnapshotResponse | null>(() => cachedOverview(viewer, 'projects')?.snapshot ?? null);
  const setSnapshot = useCallback((next: RdSnapshotResponse) => {
    setFull(next);
    setProjects(next);
  }, []);
  const [planning, setPlanning] = useState<PlanningBundleResponse | null>(() => cachedOverview(viewer)?.planning ?? null);
  const local = view === 'projects' ? projects : full;
  const snapshot = view ? cachedOverview(viewer, view)?.snapshot ?? local : null;
  const [insightsBadgeCount, setInsightsBadgeCount] = useState(0);
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const [revision, retry] = useState(0);
  const lastSnapshotRevisionRef = useRef(0);
  const lastPlanRevisionRef = useRef(0);
  const loadData = useCallback(() => retry(n => n + 1), []);
  const loadError = failure && (failure.key === view || (wantPlanning && failure.key === 'planning'))
    ? failure.message : null;
  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [redirectingAuth] = useState<boolean>(() =>
    !viewer && shouldSilentRedirectToSignin(apiClient),
  );
  const [refreshingProject, setRefreshingProject] = useState<boolean>(false);
  const pollTimerRef = useRef<number | null>(null);

  const failed = useCallback((key: string, err: unknown) => {
    if (viewer?.isCurrent() === false) return;
    if (err instanceof PlmApiError && (err.status === 401 || err.status === 403)) {
      setAuthRequired(true);
      return;
    }
    const message = canceled(err) ? '请求已取消，请重试' : errorText(err, '数据加载失败');
    setFailure({ key, message });
  }, [viewer]);

  useLayoutEffect(() => {
    if (redirectingAuth) {
      if (typeof window !== 'undefined') window.location.replace(buildSigninRedirectUrl());
      return;
    }
    injectAllWorkbenchApiClients(apiClient);
    if (!view) return;
    const forceRetry = revision !== lastSnapshotRevisionRef.current;
    lastSnapshotRevisionRef.current = revision;
    let active = true;
    setFailure(previous => previous?.key === view ? undefined : previous);
    void refreshSnapshot(viewer, apiClient, false, view, { force: forceRetry }).then(next => {
      if (!active || viewer?.isCurrent() === false) return;
      if (view === 'projects') {
        setProjects(next);
        return;
      }
      setSnapshot(next);
      const first = next.projects.find(p => p.hasWf === 1 && next.workflows[p.id]);
      if (first && !next.workflows['7000538562']) onDefaultProjectId(first.id);
    }).catch(err => { if (active) failed(view, err); });
    return () => { active = false; };
  }, [apiClient, viewer, view, revision, redirectingAuth, onDefaultProjectId, failed, setSnapshot]);

  useEffect(() => {
    if (!wantPlanning || redirectingAuth) return;
    const forceRetry = revision !== lastPlanRevisionRef.current;
    lastPlanRevisionRef.current = revision;
    let active = true;
    setFailure(previous => previous?.key === 'planning' ? undefined : previous);
    void refreshPlanning(viewer, apiClient, forceRetry).then(next => {
      if (active && viewer?.isCurrent() !== false) setPlanning(next);
    }).catch(err => { if (active) failed('planning', err); });
    return () => { active = false; };
  }, [apiClient, viewer, wantPlanning, revision, redirectingAuth, failed]);

  useEffect(() => {
    if (redirectingAuth || skipInsightsBadge) return;
    let active = true;
    void fetchInsightsList({ includeLiveAlerts: false }).then(ins => {
      if (active && viewer?.isCurrent() !== false) setInsightsBadgeCount(ins.summary.openP0P1);
    }).catch(() => { /* Optional badge, independent of the active panel. */ });
    return () => {
      active = false;
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    };
  }, [viewer, apiClient, redirectingAuth, skipInsightsBadge]);

  const refreshSnapshotOnly = useCallback(async () => {
    try {
      setSnapshot(await refreshSnapshot(viewer, apiClient, true));
    } catch (err) {
      failed(view ?? 'full', err);
    }
  }, [viewer, apiClient, failed, setSnapshot, view]);

  const refreshCurrentProject = useCallback(
    async (currentProject: RdProject | undefined) => {
      if (!currentProject || refreshingProject) return;
      const targetId = currentProject.id;
      if (currentProject.source === 'native' || targetId.startsWith('NAT-')) {
        setRefreshingProject(true);
        try {
          setSnapshot(await refreshSnapshot(viewer, apiClient, true));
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
              setSnapshot(await refreshSnapshot(viewer, apiClient, true));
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
    [refreshingProject, showToast, viewer, apiClient],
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
  '#detailSheet, [data-ipd-drawer], [data-ipd-create-project], [data-cmdk-trigger], [data-command-palette], [role="dialog"], .rm-item, .rm-unsched-btn, .rm-m-card, .ipd-matrix td, [data-open-proj], .waist-node, .ptree-prod, .ttree-card, .ttree-plat, [data-plm-bom-row], [data-plm-part-row], [data-plm-ecn-card], [data-plm-ecr-card], [data-plm-new-ecn], [data-plm-drawer-trigger], #btnTopNewEcn, [data-plm-cad-row], [data-plm-vault-row], [data-plm-pkg-row], [data-plm-quality-row], [data-plm-cert-row], [data-plm-req-row], [data-cbb-row], [data-insight-row], [data-insight-new-btn]';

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
