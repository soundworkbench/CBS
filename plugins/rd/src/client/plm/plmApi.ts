import { requestAction } from '../api/workbenchApi';
import type { PlmTrReadinessResponse } from '../../shared/plm';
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
} from '../api/workbenchApi';

export async function fetchTrReadiness(params: {
  projectId: string; material?: string; nodeKey?: string; stage: string;
}) {
  const { data } = await requestAction<PlmTrReadinessResponse>({ action: 'trReadiness', params });
  return data;
}
