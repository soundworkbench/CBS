import type { APIClientLike } from '@nocobase/client';
import { requestAction } from '../api/workbenchApi';
import type { PlmTrReadinessResponse } from '../../shared/plm';
import type {
  PlmBomCatalogFilter,
  PlmBomCatalogTree,
} from '../../shared/plm/bom-catalog';
import type {
  PlmPartsCatalogTree,
  PlmPartsUnifiedInput,
  PlmPartsUnifiedResponse,
} from '../../shared/plm/parts-catalog';
import { injectPlmUiStyles } from './plm-ui.theme';

injectPlmUiStyles();

export {
  PlmApiError,
  fetchPlmOverview,
  fetchPlmBomOverview,
  fetchPlmParts,
  searchPlmBoms,
  fetchPlmPartDetail,
  fetchPlmWhereUsed,
  fetchPlmBom,
  fetchPlmBomDiff,
  fetchPlmEcns,
  createPlmEcn,
  transitionPlmEcn,
  togglePlmCadLock,
  fetchPlmSapSyncQueue,
  runPlmSapSync,
  // P2-C
  fetchPlmPartSimilar,
  fetchPlmPartRequests,
  createPlmPartRequest,
  reviewPlmPartRequest,
  // P2-D
  fetchPlmBaselines,
  freezePlmBaseline,
  fetchPlmBaselineDiff,
  // P2-E
  fetchPlmEcrs,
  createPlmEcr,
  updatePlmEcr,
  transitionPlmEcr,
  signoffPlmEcrNode,
  fetchPlmEcrNotifyPreview,
  dispatchPlmEcrNotify,
  importPlmHistoricalEcrs,
  searchPlmEmployeeDirectory,
  signoffPlmEcn,
  verifyClosePlmEcn,
  // P2-F
  fetchAllPlmVaultFiles,
  fetchPlmVaultFiles,
  fetchPlmVaultHistory,
  uploadPlmVaultFile,
  initPlmVaultChunkUpload,
  uploadPlmVaultChunk,
  completePlmVaultChunkUpload,
  getPlmVaultDownloadUrl,
  fetchPlmVaultFileBlob,
  fetchPlmVaultFileArrayBuffer,
  releasePlmVaultFile,
  fetchPlmReleasePkgs,
  createPlmReleasePkg,
  downloadPlmReleasePkg,
  getPlmReleasePkgFileDownloadUrl,
  fetchPlmReleasePkgFileBlob,
  revokePlmReleasePkg,
  // 3D Viewer Markups
  fetchPlmFileMarkups,
  createPlmFileMarkup,
  updatePlmFileMarkup,
  convertPlmFileMarkupToIssue,
  deletePlmFileMarkup,
  // P3-A
  fetchPlmQualityIssues,
  createPlmQualityIssue,
  updatePlmQualityIssue,
  convertPlmQualityToEcr,
  // P3-B
  fetchPlmCerts,
  createPlmCert,
  updatePlmCert,
  // P3-C
  fetchPlmRequirements,
  createPlmRequirement,
  updatePlmRequirement,
  approvePlmAvlQual,
  // P3-E
  exportPlmCadBridge,
  importPlmCadBom,
  // P2-G
  fetchPlmSyncHealth,
  // SAP Rectification
  fetchSapRectificationList,
  triggerSapRectificationScan,
  type SapRectificationListParams,
} from '../api/workbenchApi';

export async function fetchTrReadiness(params: {
  projectId: string; material?: string; nodeKey?: string; stage: string;
}) {
  const { data } = await requestAction<PlmTrReadinessResponse>({ action: 'trReadiness', params });
  return data;
}

export async function fetchPlmBomCatalogTree(
  params?: PlmBomCatalogFilter,
  options?: { client?: APIClientLike | null; signal?: AbortSignal },
): Promise<PlmBomCatalogTree> {
  const { data } = await requestAction<PlmBomCatalogTree>({
    action: 'plmBomCatalogTree',
    method: 'GET',
    params: params as Record<string, unknown> | undefined,
    client: options?.client,
    signal: options?.signal,
  });
  return data;
}

export async function fetchPlmPartsCatalogTree(
  params?: Record<string, unknown>,
  options?: { client?: APIClientLike | null; signal?: AbortSignal },
): Promise<PlmPartsCatalogTree> {
  const { data } = await requestAction<PlmPartsCatalogTree>({
    action: 'plmPartsCatalogTree',
    method: 'GET',
    params,
    client: options?.client,
    signal: options?.signal,
  });
  return data;
}

export async function queryPlmPartsUnified(
  input: PlmPartsUnifiedInput,
  options?: { client?: APIClientLike | null; signal?: AbortSignal },
): Promise<PlmPartsUnifiedResponse> {
  const { data } = await requestAction<PlmPartsUnifiedResponse>({
    action: 'plmPartsUnifiedQuery',
    method: 'POST',
    data: input,
    client: options?.client,
    signal: options?.signal,
  });
  return data;
}
