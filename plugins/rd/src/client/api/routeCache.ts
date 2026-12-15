import type { FeishuSunsetReadinessReport } from '../../shared/wave4-readiness';
import type { APIClientLike } from '@nocobase/client';
import { createViewerCache } from '@soundworkbench/workbench-kit/viewer';
import type { RdViewer } from '../../shared/shell-domain';
import type { GtmLaunchPlanListResponse } from '../../shared/gtm';
import type { InsightsListResponse } from '../../shared/types';
import type { IpdIssueListResponse, IpdTaskListResponse, IpdTimesheetListResponse } from '../../shared/ipd-ops';
import type { PlmBomOverviewResponse, PlmBomResponse, PlmPartsListResponse, PlmVaultFilesListResponse } from '../../shared/plm';
import type { ClientPlmBomSelection } from '../plm/plmClientTypes';
import { requestAction } from './workbenchApi';

// Only the default, unfiltered page can be reused on entry. A filtered request
// must never populate this slot, even if it finishes after a menu change.
function page<T>(path: string, action: string, params?: (viewer: RdViewer) => Record<string, unknown>) {
  const cache = createViewerCache<T>();
  function refresh(viewer: RdViewer | undefined, load: (signal?: AbortSignal) => Promise<T>) {
    if (!viewer || !viewer.permissions.includes(path)) return load();
    return cache.refresh(viewer, path, load).catch(error => {
      if (error?.status === 401 || error?.status === 403) cache.clear(viewer);
      throw error;
    });
  }
  return {
    path, refresh,
    get: (viewer?: RdViewer) => viewer?.permissions.includes(path) ? cache.get(viewer, path) : undefined,
    prefetch: (viewer: RdViewer, client: APIClientLike) => refresh(viewer, async signal =>
      (await requestAction<T>({ client, signal, action, params: params?.(viewer) })).data),
  };
}

const firstPage = () => ({ page: 1, pageSize: 50 });
export const pages = {
  sunset: page<FeishuSunsetReadinessReport>('/rd/sunset', 'feishuSunsetReadiness'),
  insights: page<InsightsListResponse>('/rd/insights', 'insightsList'),
  tasks: page<IpdTaskListResponse>('/rd/ipd/tasks', 'ipdTasksList'),
  issues: page<IpdIssueListResponse>('/rd/ipd/issues', 'ipdIssuesList', () => ({ excludeRisk: true })),
  timesheet: page<IpdTimesheetListResponse>('/rd/ipd/timesheet', 'ipdTimesheetList',
    viewer => ({ submittedByUserId: viewer.viewerKey })),
  launch: page<GtmLaunchPlanListResponse>('/rd/gtm/gtm-launch', 'gtmLaunchList'),
  parts: page<PlmPartsListResponse>('/rd/plm/parts', 'plmParts', firstPage),
  vault: page<PlmVaultFilesListResponse>('/rd/plm/cad', 'plmVaultFiles', firstPage),
  bom: page<PlmBomOverviewResponse>('/rd/plm/bom', 'plmOverview', () => ({ scope: 'bom' })),
};

export function defaultBom(data?: PlmBomOverviewResponse): ClientPlmBomSelection | undefined {
  const sap = data?.defaultSapBom;
  const first = data?.bomSummaries?.[0];
  return sap ? {
    mode: 'sap', bomKey: sap.bomKey, productId: sap.material, material: sap.material,
    plant: sap.plant || undefined, label: sap.materialName,
  } : first ? {
    mode: first.dataSource === 'seed' ? 'seed' : 'sap',
    bomKey: first.bomKey, productId: first.material || first.id,
    material: first.material, plant: first.plant, label: first.productName,
  } : undefined;
}

export const bomTree = createViewerCache<PlmBomResponse>();
export const bomIdentity = ({ productId, bomKey, plant }: ClientPlmBomSelection) =>
  JSON.stringify([productId, bomKey, plant]);

export async function prefetchPage(path: string, viewer: RdViewer, client: APIClientLike) {
  const target = Object.values(pages).find(entry => entry.path === path);
  if (!target || !viewer.permissions.includes(path)) return;
  if (target !== pages.bom) return target.prefetch(viewer, client);
  const selection = defaultBom(await pages.bom.prefetch(viewer, client));
  if (!selection || !selection.productId && !selection.bomKey) return;
  const { productId, bomKey, plant } = selection;
  await bomTree.refresh(viewer, bomIdentity(selection), async signal => {
    const { data } = await requestAction<PlmBomResponse>({
      action: 'plmBom', params: { productId, bomKey, plant, maxDepth: 6 }, client, signal,
    });
    if ((bomKey && data.bom.bomKey !== bomKey) || (plant && data.bom.plant !== plant)) {
      throw new Error('返回的 EBOM 与所选版本或工厂不符');
    }
    return data;
  });
}
