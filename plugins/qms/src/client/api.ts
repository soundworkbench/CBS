import type {
  QmsAudit, QmsAuditClause, QmsAuditFinding, QmsAuditReadOnlyPack, QmsAuditSummary, QmsControlledDoc, QmsDocumentMetadata,
} from '../shared/compliance';
import type { QmsSupplierFreeze, QmsSupplierScorecard } from '../shared/supplierQuality';
import type { QmsRmaCase, QmsRmaExternalReport, QmsRmaSyncEvent } from '../shared/rma';
import type { ShellPendingSummary, ShellSearchResult } from '../../../workbench-shell/src/shared/registration';
import type { QmsCapabilities } from '../shared/capabilities';
import type { QmsRuntimeSettings } from '../shared/runtimeSettings';
import type {
  QmsPartPlmContext,
  QmsCapaMode,
  QmsCapaRecord,
  QmsDashboardSummary,
  QmsDecisionProof,
  QmsDecisionType,
  QmsEcnStatus,
  QmsFirstLotTrack,
  QmsFirstLotVerdict,
  QmsInspectionAnalytics,
  QmsInspectionMode,
  QmsInspectionRecord,
  QmsInspectionStage,
  QmsInspectionSuggestion,
  QmsInspectionVerdict,
  QmsMeasurement,
  QmsMrbDecision,
  QmsMrbReviewRecord,
  QmsNcrRecord,
  QmsNcrSourceStage,
  QmsNcrStatus,
  QmsPaginatedResult,
  QmsProductLine,
  QmsProofVerification,
  QmsScarRecord,
  QmsSipItem,
  QmsSipStatus,
  QmsSipTemplate,
  QmsTrainingDocRecord,
  QmsTrainingDocSource,
  QmsTrainingEvidenceExport,
  QmsTrainingMatrixRow,
  QmsTrainingSubscriptionRecord,
  QmsTrainingTaskRecord,
  QmsTrustLevel,
} from '../shared/types';

export interface QmsAccessProfile {
  readonly userId: string;
  readonly roleLabel: string;
  readonly capabilities: QmsCapabilities;
  readonly canAccess: boolean;
}

export interface QmsBlueprintPayload {
  readonly html: string;
}

export class QmsClientApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'QmsClientApiError';
    this.status = status;
    this.code = code;
  }
}

async function parseErrorResponse(response: Response): Promise<QmsClientApiError> {
  try {
    const payload = (await response.json()) as {
      error?: { code?: string; message?: string };
      errors?: Array<{ code?: string; message?: string }>;
      code?: string;
      message?: string;
    };
    const error = payload?.error ?? payload?.errors?.[0];
    const code = String(error?.code ?? payload?.code ?? 'REQUEST_FAILED');
    const message = String(
      error?.message ?? payload?.message ?? '请求未能完成，请稍后重试',
    );
    return new QmsClientApiError(response.status, code, message);
  } catch {
    const fallback =
      response.status === 401
        ? '请先登录后再访问质量工作台'
        : response.status === 403
          ? '当前账号暂无访问该内容的权限'
          : '服务暂时不可用，请稍后重试';
    return new QmsClientApiError(response.status, 'REQUEST_FAILED', fallback);
  }
}

function hostAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const token = window.localStorage.getItem('NOCOBASE_TOKEN')?.trim();
    const authenticator = window.localStorage.getItem('NOCOBASE_AUTH')?.trim();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (authenticator) headers['X-Authenticator'] = authenticator;
  } catch {
    // Storage can be disabled. The host can still authenticate with cookies.
  }
  return headers;
}

async function requestJson<T>(
  url: string,
  options?: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal },
): Promise<T> {
  const method = options?.method ?? 'GET';
  const response = await fetch(url, {
    method,
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...hostAuthHeaders(),
      ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: options?.signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const payload: unknown = await response.json();
  if (payload && typeof payload === 'object' && Object.keys(payload).length === 1 &&
      'data' in payload && payload.data !== null && typeof payload.data === 'object' &&
      !Array.isArray(payload.data)) {
    return payload.data as T;
  }
  return payload as T;
}

function buildQuery(params?: Record<string, string | number | boolean | undefined | null>): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

export async function fetchQmsAccess(signal?: AbortSignal): Promise<QmsAccessProfile> {
  return requestJson<QmsAccessProfile>('/api/qmsWorkbench:access', { signal });
}

export async function fetchQmsRuntimeSettings(signal?: AbortSignal): Promise<QmsRuntimeSettings> {
  return requestJson<QmsRuntimeSettings>('/api/qmsWorkbench:runtimeSettings', { signal });
}

export async function fetchQmsSystemBlueprint(signal?: AbortSignal): Promise<QmsBlueprintPayload> {
  const data = await requestJson<QmsBlueprintPayload>('/api/qmsWorkbench:systemBlueprint', { signal });
  if (!data || typeof data.html !== 'string' || !data.html.trim()) {
    throw new QmsClientApiError(502, 'INVALID_BLUEPRINT', '系统蓝图返回内容为空，请稍后重试');
  }
  return data;
}

export async function fetchQmsDashboardSummary(signal?: AbortSignal): Promise<QmsDashboardSummary> {
  return requestJson<QmsDashboardSummary>('/api/qmsWorkbench:dashboardSummary', { signal });
}

export async function fetchQmsSearch(
  query: string,
  signal?: AbortSignal,
): Promise<ShellSearchResult[]> {
  const data = await requestJson<{ items: ShellSearchResult[] }>(
    `/api/qmsWorkbench:search${buildQuery({ q: query })}`,
    { signal },
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export async function fetchQmsPendingSummary(signal?: AbortSignal): Promise<ShellPendingSummary> {
  const data = await requestJson<ShellPendingSummary>('/api/qmsWorkbench:pendingSummary', { signal });
  return {
    count: Number(data?.count ?? 0),
    items: Array.isArray(data?.items) ? data.items : [],
  };
}

export interface QmsNcrListParams {
  search?: string;
  status?: string;
  sourceStage?: string;
  explosionProofOnly?: boolean;
  page?: number;
  pageSize?: number;
  limit?: number;
  offset?: number;
}

export async function fetchQmsNcrList(
  params?: QmsNcrListParams,
  signal?: AbortSignal,
): Promise<QmsPaginatedResult<QmsNcrRecord>> {
  return requestJson<QmsPaginatedResult<QmsNcrRecord>>(
    `/api/qmsWorkbench:listNcr${buildQuery(params as Record<string, string | number | boolean | undefined>)}`,
    { signal },
  );
}

export async function fetchQmsNcrDetail(
  id: number,
  signal?: AbortSignal,
): Promise<{ item: QmsNcrRecord; reviews: QmsMrbReviewRecord[]; linkedCapa: QmsCapaRecord | null }> {
  return requestJson(`/api/qmsWorkbench:getNcr${buildQuery({ id })}`, { signal });
}

export interface CreateNcrPayload {
  title: string;
  sourceStage: QmsNcrSourceStage;
  partCode: string;
  partName?: string;
  whereUsedSummary?: string;
  lotNo?: string;
  defectQty: number;
  isExplosionProof: boolean;
  quarantineLocation?: string;
  description?: string;
}

export async function createQmsNcr(payload: CreateNcrPayload): Promise<{ item: QmsNcrRecord }> {
  return requestJson('/api/qmsWorkbench:createNcr', { method: 'POST', body: payload });
}

export interface UpdateNcrPayload extends Partial<CreateNcrPayload> {
  id: number;
  expectedVersion?: number;
  status?: Exclude<QmsNcrStatus, 'voided'>;
}

export async function updateQmsNcr(payload: UpdateNcrPayload): Promise<{ item: QmsNcrRecord }> {
  return requestJson('/api/qmsWorkbench:updateNcr', { method: 'POST', body: payload });
}

export interface SubmitMrbReviewPayload {
  ncrId: number;
  expectedVersion?: number;
  decision: QmsMrbDecision;
  exDualSigned?: boolean;
  dualSignReason?: string;
  summary: string;
}

export async function submitQmsMrbReview(
  payload: SubmitMrbReviewPayload,
): Promise<{ review: QmsMrbReviewRecord; ncr: QmsNcrRecord }> {
  return requestJson('/api/qmsWorkbench:submitMrbReview', { method: 'POST', body: payload });
}

export async function voidQmsNcr(payload: {
  ncrId: number;
  reason: string;
  expectedVersion?: number;
}): Promise<{ item: QmsNcrRecord }> {
  return requestJson('/api/qmsWorkbench:voidNcr', { method: 'POST', body: payload });
}

export async function escalateQmsNcrToCapa(payload: {
  ncrId: number;
  mode?: QmsCapaMode;
  title?: string;
  requiresEcn?: boolean;
}): Promise<{ ncr: QmsNcrRecord; capa: QmsCapaRecord }> {
  return requestJson('/api/qmsWorkbench:escalateNcrToCapa', { method: 'POST', body: payload });
}

export interface QmsCapaListParams {
  search?: string;
  status?: string;
  mode?: string;
  pendingEcnOnly?: boolean;
  page?: number;
  pageSize?: number;
  limit?: number;
  offset?: number;
}

export async function fetchQmsCapaList(
  params?: QmsCapaListParams,
  signal?: AbortSignal,
): Promise<QmsPaginatedResult<QmsCapaRecord>> {
  return requestJson<QmsPaginatedResult<QmsCapaRecord>>(
    `/api/qmsWorkbench:listCapa${buildQuery(params as Record<string, string | number | boolean | undefined>)}`,
    { signal },
  );
}

export async function fetchQmsCapaDetail(
  id: number,
  signal?: AbortSignal,
): Promise<{ item: QmsCapaRecord; sourceNcr: QmsNcrRecord | null }> {
  return requestJson(`/api/qmsWorkbench:getCapa${buildQuery({ id })}`, { signal });
}

export interface CreateCapaPayload {
  title: string;
  mode: QmsCapaMode;
  currentStage?: number;
  sourceNcrId?: number | null;
  partCode?: string;
  lotNo?: string;
  occurrenceCause?: string;
  escapeCause?: string;
  permanentActions?: string;
  effectivenessNote?: string;
  requiresEcn: boolean;
  linkedEcnCode?: string;
  linkedEcnStatus?: QmsEcnStatus;
}

export async function createQmsCapa(payload: CreateCapaPayload): Promise<{ item: QmsCapaRecord }> {
  return requestJson('/api/qmsWorkbench:createCapa', { method: 'POST', body: payload });
}

export interface UpdateCapaPayload extends Partial<CreateCapaPayload> {
  id: number;
  expectedVersion?: number;
  status?: 'open' | 'in_progress' | 'verifying';
}

export async function updateQmsCapa(payload: UpdateCapaPayload): Promise<{ item: QmsCapaRecord }> {
  return requestJson('/api/qmsWorkbench:updateCapa', { method: 'POST', body: payload });
}

export async function closeQmsCapa(payload: {
  capaId: number;
  expectedVersion?: number;
}): Promise<{ item: QmsCapaRecord }> {
  return requestJson('/api/qmsWorkbench:closeCapa', { method: 'POST', body: payload });
}

export interface QmsScarListParams {
  search?: string;
  status?: string;
  overdueOnly?: boolean;
  page?: number;
  pageSize?: number;
  limit?: number;
  offset?: number;
}

export async function fetchQmsScarList(
  params?: QmsScarListParams,
  signal?: AbortSignal,
): Promise<QmsPaginatedResult<QmsScarRecord>> {
  return requestJson<QmsPaginatedResult<QmsScarRecord>>(
    `/api/qmsWorkbench:listScar${buildQuery(params as Record<string, string | number | boolean | undefined>)}`,
    { signal },
  );
}

export async function fetchQmsScarDetail(
  id: number,
  signal?: AbortSignal,
): Promise<{ item: QmsScarRecord; sourceNcr: QmsNcrRecord | null }> {
  return requestJson(`/api/qmsWorkbench:getScar${buildQuery({ id })}`, { signal });
}

export interface CreateScarPayload {
  title?: string;
  supplierName: string;
  supplierCode?: string;
  sourceNcrId?: number | null;
  partCode?: string;
  problemDescription?: string;
  dueAt?: string | null;
}

export async function createQmsScar(payload: CreateScarPayload): Promise<{ item: QmsScarRecord }> {
  return requestJson('/api/qmsWorkbench:createScar', { method: 'POST', body: payload });
}

export async function issueQmsScar(payload: {
  scarId: number;
  expectedVersion?: number;
  expiresInHours?: number;
}): Promise<{ item: QmsScarRecord; replyToken: string; tokenExpiresAt: string }> {
  return requestJson('/api/qmsWorkbench:issueScar', { method: 'POST', body: payload });
}

export interface RecordSupplierReplyPayload {
  scarId: number;
  expectedVersion?: number;
  replyToken?: string;
  containmentAction: string;
  rootCause: string;
  correctiveAction: string;
  preventiveAction: string;
}

export async function recordQmsSupplierReply(
  payload: RecordSupplierReplyPayload,
): Promise<{ item: QmsScarRecord }> {
  return requestJson('/api/qmsWorkbench:recordSupplierReply', { method: 'POST', body: payload });
}

export interface ReviewScarPayload {
  scarId: number;
  expectedVersion?: number;
  decision: 'approve' | 'reject';
  reviewNote: string;
}

export async function reviewQmsScar(payload: ReviewScarPayload): Promise<{ item: QmsScarRecord }> {
  return requestJson('/api/qmsWorkbench:reviewScar', { method: 'POST', body: payload });
}

export interface RecordScarLotResultPayload {
  scarId: number;
  expectedVersion?: number;
  passed: boolean;
  lotNo?: string;
  note?: string;
}

export async function recordQmsScarLotResult(
  payload: RecordScarLotResultPayload,
): Promise<{ item: QmsScarRecord }> {
  return requestJson('/api/qmsWorkbench:recordLotResult', { method: 'POST', body: payload });
}

export async function closeQmsScar(payload: {
  scarId: number;
  expectedVersion?: number;
}): Promise<{ item: QmsScarRecord }> {
  return requestJson('/api/qmsWorkbench:closeScar', { method: 'POST', body: payload });
}

export async function cancelQmsScar(payload: {
  scarId: number;
  reason: string;
  expectedVersion?: number;
}): Promise<{ item: QmsScarRecord }> {
  return requestJson('/api/qmsWorkbench:cancelScar', { method: 'POST', body: payload });
}

export interface QmsTrainingTaskListParams {
  scope?: 'mine' | 'all';
  status?: string;
  search?: string;
  docId?: number;
  page?: number;
  pageSize?: number;
}

export async function fetchQmsTrainingTasks(
  params?: QmsTrainingTaskListParams,
  signal?: AbortSignal,
): Promise<QmsPaginatedResult<QmsTrainingTaskRecord>> {
  return requestJson<QmsPaginatedResult<QmsTrainingTaskRecord>>(
    `/api/qmsWorkbench:listTrainingTasks${buildQuery(params as Record<string, string | number | boolean | undefined>)}`,
    { signal },
  );
}

export interface SignTrainingTaskPayload {
  taskId: number;
  expectedVersion?: number;
  ackNote?: string;
}

export async function signQmsTrainingTask(
  payload: SignTrainingTaskPayload,
): Promise<{ item: QmsTrainingTaskRecord; alreadySigned: boolean }> {
  return requestJson('/api/qmsWorkbench:signTrainingTask', { method: 'POST', body: payload });
}

export interface QmsTrainingMatrixParams {
  search?: string;
  source?: string;
  page?: number;
  pageSize?: number;
}

export async function fetchQmsTrainingMatrix(
  params?: QmsTrainingMatrixParams,
  signal?: AbortSignal,
): Promise<QmsPaginatedResult<QmsTrainingMatrixRow>> {
  return requestJson<QmsPaginatedResult<QmsTrainingMatrixRow>>(
    `/api/qmsWorkbench:trainingMatrix${buildQuery(params as Record<string, string | number | boolean | undefined>)}`,
    { signal },
  );
}

export interface PublishTrainingDocPayload {
  docCode: string;
  docName: string;
  docVersion: string;
  source: QmsTrainingDocSource;
  effectiveAt?: string;
  changeSummary?: string;
  dueInDays?: number;
  dueAt?: string;
  assigneeUserIds?: string[];
}

export async function publishQmsTrainingDoc(
  payload: PublishTrainingDocPayload,
): Promise<{ doc: QmsTrainingDocRecord; tasks: QmsTrainingTaskRecord[]; dispatchedCount: number }> {
  return requestJson('/api/qmsWorkbench:publishTrainingDoc', { method: 'POST', body: payload });
}

export async function fetchQmsTrainingSubscriptions(
  signal?: AbortSignal,
): Promise<{ items: QmsTrainingSubscriptionRecord[] }> {
  return requestJson('/api/qmsWorkbench:listTrainingSubscriptions', { signal });
}

export interface UpsertTrainingSubscriptionPayload {
  id?: number;
  expectedVersion?: number;
  docPattern: string;
  targetGroup: string;
  assigneeUserIds: string[];
  isActive: boolean;
}

export async function upsertQmsTrainingSubscription(
  payload: UpsertTrainingSubscriptionPayload,
): Promise<{ item: QmsTrainingSubscriptionRecord }> {
  return requestJson('/api/qmsWorkbench:upsertTrainingSubscription', { method: 'POST', body: payload });
}

export async function exportQmsTrainingEvidence(
  params?: { docId?: number; status?: string },
  signal?: AbortSignal,
): Promise<QmsTrainingEvidenceExport> {
  return requestJson<QmsTrainingEvidenceExport>(
    `/api/qmsWorkbench:exportTrainingEvidence${buildQuery(params as Record<string, string | number | boolean | undefined>)}`,
    { signal },
  );
}

export function lookupPartPlmContext(partCode: string, signal?: AbortSignal) {
  return requestJson<QmsPartPlmContext>(
    `/api/qmsWorkbench:lookupPartPlmContext${buildQuery({ partCode })}`, { signal },
  );
}

export function launchCapaEcr(payload: { capaId: number; expectedVersion: number }) {
  return requestJson<{ item: QmsCapaRecord; ecrNo: string; status?: string }>(
    '/api/qmsWorkbench:launchCapaEcr', { method: 'POST', body: payload },
  );
}

export function syncPlmDocReleases() {
  return requestJson<{ createdCount: number; dispatchedCount: number }>(
    '/api/qmsWorkbench:syncPlmDocReleases', { method: 'POST', body: {} },
  );
}

// ── Phase 2A-2: Inspection, SIP, First-Lot, Analytics & Decision Proofs ──────

export interface QmsInspectionListParams {
  keyword?: string;
  exProof?: boolean;
  partCode?: string;
  stage?: QmsInspectionStage | '';
  lotNo?: string;
  sipId?: number;
  verdict?: QmsInspectionVerdict | '';
  productLine?: QmsProductLine | '';
  inspectionCode?: string;
  page?: number;
  pageSize?: number;
}

export async function fetchQmsInspections(
  params?: QmsInspectionListParams,
  signal?: AbortSignal,
): Promise<QmsPaginatedResult<QmsInspectionRecord>> {
  return requestJson<QmsPaginatedResult<QmsInspectionRecord>>(
    `/api/qmsWorkbench:listInspections${buildQuery(params as Record<string, string | number | boolean | undefined>)}`,
    { signal },
  );
}

export async function fetchQmsInspectionDetail(
  params: { id?: number; inspectionCode?: string },
  signal?: AbortSignal,
): Promise<{ item: QmsInspectionRecord }> {
  return requestJson<{ item: QmsInspectionRecord }>(
    `/api/qmsWorkbench:getInspection${buildQuery(params)}`,
    { signal },
  );
}

export interface CreateInspectionPayload {
  partCode: string;
  stage: QmsInspectionStage;
  lotNo: string;
  sipId?: number | null;
  partName?: string;
  supplierName?: string;
  productLine?: QmsProductLine;
  sampleQty: number;
  defectQty?: number;
  defectCategory?: string;
  exProof?: boolean;
  ruleMode?: QmsInspectionMode;
  verdict?: QmsInspectionVerdict;
  measurementsJson?: Array<{
    name: string;
    spec?: string;
    actual: number | string;
    pass?: boolean;
  }>;
}

export async function createQmsInspection(
  payload: CreateInspectionPayload,
): Promise<{ item: QmsInspectionRecord }> {
  return requestJson('/api/qmsWorkbench:createInspection', { method: 'POST', body: payload });
}

export async function escalateQmsInspectionToNcr(payload: {
  id?: number;
  inspectionId?: number;
  inspectionCode?: string;
  expectedVersion?: number;
}): Promise<{ item: QmsInspectionRecord; ncr: QmsNcrRecord }> {
  return requestJson('/api/qmsWorkbench:escalateInspectionToNcr', { method: 'POST', body: payload });
}

export interface QmsSipListParams {
  keyword?: string;
  partCode?: string;
  stage?: QmsInspectionStage | '';
  status?: QmsSipStatus | '';
  sipCode?: string;
  page?: number;
  pageSize?: number;
}

export async function fetchQmsSipTemplates(
  params?: QmsSipListParams,
  signal?: AbortSignal,
): Promise<QmsPaginatedResult<QmsSipTemplate>> {
  return requestJson<QmsPaginatedResult<QmsSipTemplate>>(
    `/api/qmsWorkbench:listSipTemplates${buildQuery(params as Record<string, string | number | boolean | undefined>)}`,
    { signal },
  );
}

export interface SaveSipTemplatePayload {
  id?: number;
  expectedVersion?: number;
  partCode: string;
  partCategory?: string;
  stage: QmsInspectionStage;
  aqlLevel?: string;
  inspectionMode?: QmsInspectionMode;
  exProofRequired?: boolean;
  itemsJson: QmsSipItem[];
  status?: QmsSipStatus;
}

export async function createQmsSipTemplate(
  payload: SaveSipTemplatePayload,
): Promise<{ item: QmsSipTemplate }> {
  return requestJson('/api/qmsWorkbench:createSipTemplate', { method: 'POST', body: payload });
}

export async function updateQmsSipTemplate(
  payload: SaveSipTemplatePayload & { id: number; expectedVersion: number },
): Promise<{ item: QmsSipTemplate }> {
  return requestJson('/api/qmsWorkbench:updateSipTemplate', { method: 'POST', body: payload });
}

export async function fetchQmsInspectionSuggestion(
  params: { partCode?: string; stage?: QmsInspectionStage; sipId?: number; exProofRequired?: boolean },
  signal?: AbortSignal,
): Promise<QmsInspectionSuggestion> {
  return requestJson<QmsInspectionSuggestion>(
    `/api/qmsWorkbench:suggestInspectionMode${buildQuery(params)}`,
    { signal },
  );
}

export interface QmsFirstLotListParams {
  keyword?: string;
  partCode?: string;
  lotNo?: string;
  ecnCode?: string;
  capaId?: number;
  verdict?: QmsFirstLotVerdict | '';
  page?: number;
  pageSize?: number;
}

export async function fetchQmsFirstLotTracks(
  params?: QmsFirstLotListParams,
  signal?: AbortSignal,
): Promise<QmsPaginatedResult<QmsFirstLotTrack>> {
  return requestJson<QmsPaginatedResult<QmsFirstLotTrack>>(
    `/api/qmsWorkbench:listFirstLotTracks${buildQuery(params as Record<string, string | number | boolean | undefined>)}`,
    { signal },
  );
}

export interface CreateFirstLotTrackPayload {
  ecnCode: string;
  partCode: string;
  lotNo: string;
  capaId?: number | null;
  capaCode?: string | null;
  inspectionId?: number | null;
  inspectionCode?: string | null;
  notes?: string;
}

export async function createQmsFirstLotTrack(
  payload: CreateFirstLotTrackPayload,
): Promise<{ item: QmsFirstLotTrack }> {
  return requestJson('/api/qmsWorkbench:createFirstLotTrack', { method: 'POST', body: payload });
}

export interface VerifyFirstLotTrackPayload {
  id: number;
  expectedVersion?: number;
  inspectionId?: number;
  inspectionCode?: string;
  notes?: string;
}

export async function verifyQmsFirstLotTrack(
  payload: VerifyFirstLotTrackPayload,
): Promise<{ item: QmsFirstLotTrack }> {
  return requestJson('/api/qmsWorkbench:verifyFirstLotTrack', { method: 'POST', body: payload });
}

export async function fetchQmsInspectionAnalytics(
  signal?: AbortSignal,
): Promise<QmsInspectionAnalytics> {
  return requestJson<QmsInspectionAnalytics>('/api/qmsWorkbench:inspectionAnalytics', { signal });
}

export interface QmsDecisionProofListParams {
  decisionType?: QmsDecisionType | '';
  trustLevel?: QmsTrustLevel | '';
  keyword?: string;
  subjectType?: string;
  subjectCode?: string;
  subjectId?: number;
  proofCode?: string;
  page?: number;
  pageSize?: number;
}

export async function fetchQmsDecisionProofs(
  params?: QmsDecisionProofListParams,
  signal?: AbortSignal,
): Promise<QmsPaginatedResult<QmsDecisionProof>> {
  return requestJson<QmsPaginatedResult<QmsDecisionProof>>(
    `/api/qmsWorkbench:listDecisionProofs${buildQuery(params as Record<string, string | number | boolean | undefined>)}`,
    { signal },
  );
}

export async function fetchQmsDecisionProofDetail(
  params: { id?: number; proofCode?: string },
  signal?: AbortSignal,
): Promise<{ item: QmsDecisionProof }> {
  return requestJson<{ item: QmsDecisionProof }>(
    `/api/qmsWorkbench:getDecisionProof${buildQuery(params)}`,
    { signal },
  );
}

export async function verifyQmsDecisionProof(
  params: { id?: number; proofCode?: string },
  signal?: AbortSignal,
): Promise<QmsProofVerification> {
  return requestJson<QmsProofVerification>(
    `/api/qmsWorkbench:verifyDecisionProof${buildQuery(params)}`,
    { signal },
  );
}

export type { QmsMeasurement };

export type RmaListParams = {
  severity?: QmsRmaCase['severity'] | '';
  status?: QmsRmaCase['status'] | '';
  blameCategory?: QmsRmaCase['blameCategory'] | '';
  keyword?: string;
  page?: number;
  pageSize?: number;
};

export type RmaRegistration = Pick<QmsRmaCase,
  'title' | 'sourceChannel' | 'severity' | 'partCode' | 'serialNo' | 'lotNo' | 'customerRef'> &
  { partName?: string; linkedPlmIssueCode?: string };

type RmaVersion = Pick<QmsRmaCase, 'id' | 'rowVersion'>;
export type RmaAnalysis = Pick<QmsRmaCase, 'blameCategory' | 'status' | 'teardownNotes' | 'evidenceMediaJson'>;

export function listRmaCases(params: RmaListParams, signal?: AbortSignal) {
  return requestJson<QmsPaginatedResult<QmsRmaCase>>(
    `/api/qmsWorkbench:listRmaCases${buildQuery(params)}`, { signal },
  );
}

export function getRmaCase(id: number, signal?: AbortSignal) {
  return requestJson<{ item: QmsRmaCase; syncEvents: QmsRmaSyncEvent[] }>(
    `/api/qmsWorkbench:getRmaCase${buildQuery({ id })}`, { signal },
  );
}

export function createRmaCase(body: RmaRegistration) {
  return requestJson<{ item: QmsRmaCase }>('/api/qmsWorkbench:createRmaCase', { method: 'POST', body });
}

export function updateRmaTeardown(body: RmaVersion & RmaAnalysis) {
  return requestJson<{ item: QmsRmaCase }>('/api/qmsWorkbench:updateRmaTeardown', { method: 'POST', body });
}

export function escalateRmaToCapa(body: RmaVersion) {
  return requestJson<{ item: QmsRmaCase; capa: QmsCapaRecord }>(
    '/api/qmsWorkbench:escalateRmaToCapa', { method: 'POST', body },
  );
}

export function generateRmaExternalReport(body: RmaVersion & Pick<QmsRmaExternalReport, 'rootCauseSummary' | 'preventiveAction'>) {
  return requestJson<{ report: QmsRmaExternalReport; proofCode: string; proofId: number }>(
    '/api/qmsWorkbench:generateRmaExternalReport', { method: 'POST', body },
  );
}

export function recordRmaStatusSync(body: { id: number; summary: string }) {
  return requestJson<{ item: QmsRmaSyncEvent }>('/api/qmsWorkbench:recordRmaStatusSync', { method: 'POST', body });
}

export function syncPlmEscalatedIssues() {
  return requestJson<{ createdCount: number; deferred: boolean }>(
    '/api/qmsWorkbench:syncPlmEscalatedIssues', { method: 'POST', body: {} },
  );
}

export function backfillPlmQualityIssue(capaId: number) {
  return requestJson<{ deferred: boolean; idempotent?: boolean }>(
    '/api/qmsWorkbench:backfillPlmQualityIssue', { method: 'POST', body: { capaId } },
  );
}

type SupplierPage = { page?: number; pageSize?: number };

export function listSupplierScorecards(
  params: SupplierPage & Partial<Pick<QmsSupplierScorecard, 'periodKey' | 'grade' | 'supplierName' | 'supplierCode'>>,
  signal?: AbortSignal,
) {
  return requestJson<QmsPaginatedResult<QmsSupplierScorecard>>(
    `/api/qmsWorkbench:listSupplierScorecards${buildQuery(params)}`, { signal },
  );
}

export function getSupplierScorecard(id: number, signal?: AbortSignal) {
  return requestJson<{ item: QmsSupplierScorecard }>(
    `/api/qmsWorkbench:getSupplierScorecard${buildQuery({ id })}`, { signal },
  );
}

export function computeSupplierScorecards(body: { periodKey: string }) {
  return requestJson<{ periodKey: string; items: QmsSupplierScorecard[]; total: number }>(
    '/api/qmsWorkbench:computeSupplierScorecards', { method: 'POST', body },
  );
}

export function listSupplierFreezes(
  params: SupplierPage & Partial<Pick<QmsSupplierFreeze, 'status' | 'plmSyncStatus' | 'scorecardId' | 'supplierCode'>>,
  signal?: AbortSignal,
) {
  return requestJson<QmsPaginatedResult<QmsSupplierFreeze>>(
    `/api/qmsWorkbench:listSupplierFreezes${buildQuery(params)}`, { signal },
  );
}

export type SupplierFreezeRequest = Pick<QmsSupplierFreeze,
  'supplierCode' | 'supplierName' | 'reason' | 'targetRiskLevel' | 'freezePreferred'> &
  Partial<Pick<QmsSupplierFreeze, 'scorecardId' | 'partSapCode'>>;

export function createSupplierFreeze(body: SupplierFreezeRequest) {
  return requestJson<{ item: QmsSupplierFreeze }>('/api/qmsWorkbench:createSupplierFreeze', { method: 'POST', body });
}

export function decideSupplierFreeze(
  body: Pick<QmsSupplierFreeze, 'id' | 'rowVersion'> & { decision: 'approved' | 'rejected' },
) {
  return requestJson<{ item: QmsSupplierFreeze }>('/api/qmsWorkbench:decideSupplierFreeze', { method: 'POST', body });
}

export interface PlmSupplierRisk {
  id: number;
  supplierCode: string;
  partSapCode?: string | null;
  riskLevel: QmsSupplierScorecard['plmRiskLevel'];
  freezePreferred?: boolean;
  active?: boolean;
  reason?: string;
}

export function listPlmSupplierRisks(params: { supplierCode: string; activeOnly?: boolean }, signal?: AbortSignal) {
  return requestJson<{ items: PlmSupplierRisk[]; degraded: boolean }>(
    `/api/qmsWorkbench:listPlmSupplierRisks${buildQuery(params)}`, { signal },
  );
}

type CompliancePage = { page?: number; pageSize?: number };
export type DocumentRow = QmsDocumentMetadata & Partial<Pick<QmsControlledDoc, 'plmFileId' | 'plmDocRev'>>;
export type DocumentDetail =
  | { obsoleteBlocked: false; item: QmsControlledDoc }
  | { obsoleteBlocked: true; item: QmsDocumentMetadata;
      replacement: Pick<QmsControlledDoc, 'id' | 'docCode' | 'revision' | 'title'> | null };

export function listControlledDocs(params: CompliancePage & {
  docLevel?: QmsControlledDoc['docLevel'] | ''; status?: QmsControlledDoc['status'] | '';
  keyword?: string; dueReviewOnly?: boolean;
}, signal?: AbortSignal) {
  return requestJson<QmsPaginatedResult<DocumentRow>>(
    `/api/qmsWorkbench:listControlledDocs${buildQuery({ ...params, includeBaseline: true })}`, { signal },
  );
}

export function getControlledDoc(id: number, signal?: AbortSignal) {
  return requestJson<DocumentDetail>(`/api/qmsWorkbench:getControlledDoc${buildQuery({ id })}`, { signal });
}

export function createControlledDoc(body: Pick<QmsControlledDoc,
  'docCode' | 'revision' | 'title' | 'docLevel' | 'reviewCycleDays' | 'plmFileId' | 'plmDocRev' | 'contentSummary'>) {
  return requestJson<{ item: QmsControlledDoc }>('/api/qmsWorkbench:createControlledDoc', { method: 'POST', body });
}

export function publishControlledDoc(body: Pick<QmsControlledDoc, 'id' | 'rowVersion'> & { triggerTraining: boolean }) {
  return requestJson<{ item: QmsControlledDoc; training: { dispatchedCount: number } | null }>(
    '/api/qmsWorkbench:publishControlledDoc', { method: 'POST', body },
  );
}

export function listAudits(params: CompliancePage & { readOnlyPackEnabled?: boolean }, signal?: AbortSignal) {
  return requestJson<QmsPaginatedResult<QmsAuditSummary>>(`/api/qmsWorkbench:listAudits${buildQuery(params)}`, { signal });
}

export function getAudit(id: number, signal?: AbortSignal) {
  return requestJson<{ item: QmsAuditSummary; findings: QmsAuditFinding[] }>(
    `/api/qmsWorkbench:getAudit${buildQuery({ id })}`, { signal },
  );
}

export function createAudit(body: Pick<QmsAudit, 'title' | 'auditType' | 'standardSet' | 'plannedDate' | 'auditScope'>) {
  return requestJson<{ item: QmsAudit }>('/api/qmsWorkbench:createAudit', { method: 'POST', body });
}

export function updateAuditChecklist(body: Pick<QmsAudit, 'id' | 'rowVersion' | 'readOnlyPackEnabled' | 'packEvidenceCodesJson'>
  & { checklistJson?: QmsAuditClause[] }) {
  return requestJson<{ item: QmsAudit }>('/api/qmsWorkbench:updateAuditChecklist', { method: 'POST', body });
}

export function listAuditFindings(params: CompliancePage & { auditId?: number }, signal?: AbortSignal) {
  return requestJson<QmsPaginatedResult<QmsAuditFinding>>(
    `/api/qmsWorkbench:listAuditFindings${buildQuery(params)}`, { signal },
  );
}

export function createAuditFinding(body: Pick<QmsAuditFinding,
  'auditId' | 'clauseCode' | 'severity' | 'description' | 'evidenceSummary'> & { rowVersion: number }) {
  return requestJson<{ item: QmsAuditFinding }>('/api/qmsWorkbench:createAuditFinding', { method: 'POST', body });
}

export function escalateFindingToCapa(body: { findingId: number; rowVersion: number }) {
  return requestJson<{ item: QmsAuditFinding; capa: QmsCapaRecord }>(
    '/api/qmsWorkbench:escalateFindingToCapa', { method: 'POST', body },
  );
}

export function getAuditReadOnlyPack(id: number, signal?: AbortSignal) {
  return requestJson<QmsAuditReadOnlyPack>(`/api/qmsWorkbench:getAuditReadOnlyPack${buildQuery({ id })}`, { signal });
}
