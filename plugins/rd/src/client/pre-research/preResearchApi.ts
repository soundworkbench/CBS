import type { APIClientLike } from '@nocobase/client';

export type PreResearchDomainKey = 'all' | 'chip' | 'sensor' | 'system';

export interface PreResearchAccessResponse {
  allowed: boolean;
  reason?: string;
  scopeLabel?: string;
}

export interface PreResearchMetricItem {
  label: string;
  value: string;
  target?: string;
  status?: 'measured' | 'signoff' | 'concept' | 'passed' | 'warning' | string;
  statusLabel?: string;
  note?: string;
}

export interface PreResearchRoadmapStep {
  step: number;
  label: string;
  status: 'done' | 'current' | 'pending';
  note?: string;
}

export interface PreResearchReviewItem {
  id: string;
  topicKey: string;
  topicTitle?: string;
  title: string;
  panelLabel?: string;
  verdict?: string;
  verdictTone?: 'ok' | 'warn' | 'info' | 'brand';
  summary: string;
  docKey?: string;
  reviewedAt?: string;
}

export interface PreResearchPatentItem {
  id: string;
  topicKey: string;
  topicTitle?: string;
  code?: string;
  title: string;
  status?: string;
  claimFocus?: string;
  avoidanceNote?: string;
  docKey?: string;
}

export interface PreResearchTopicSummary {
  topicKey: string;
  title: string;
  domain: 'chip' | 'sensor' | 'system';
  domainLabel: string;
  trl: string;
  stage?: string;
  statusLabel: string;
  statusTone: 'ok' | 'warn' | 'muted';
  positioning: string;
  coreMetrics: PreResearchMetricItem[];
  docCount: number;
  docSummary?: string;
  patentCount: number;
  patentSummary?: string;
  reviewSummary?: string;
  roadmapSteps?: PreResearchRoadmapStep[];
  updatedAt?: string;
}

export interface PreResearchDocumentItem {
  docKey: string;
  topicKey: string;
  topicTitle: string;
  category: string;
  title: string;
  format: string;
  version?: string;
  sizeBytes?: number;
  sizeLabel?: string;
  sha256?: string;
  sha256Verified?: boolean;
  updatedAt?: string;
  isInlineHtml: boolean;
  isBinary: boolean;
  summary?: string;
  archiveScope?: string;
}

export interface PreResearchOverviewData {
  topics: PreResearchTopicSummary[];
  reviews: PreResearchReviewItem[];
  patents: PreResearchPatentItem[];
}

export interface PreResearchTopicDetailData {
  topic: PreResearchTopicSummary;
  roadmapSteps: PreResearchRoadmapStep[];
  metrics: PreResearchMetricItem[];
  documents: PreResearchDocumentItem[];
  reviews: PreResearchReviewItem[];
  patents: PreResearchPatentItem[];
}

export interface PreResearchDocumentMeta {
  docKey: string;
  topicKey?: string;
  topicTitle?: string;
  category?: string;
  title: string;
  format: string;
  version?: string;
  sizeBytes?: number;
  sizeLabel?: string;
  sha256?: string;
  sha256Verified?: boolean;
  updatedAt?: string;
  isInlineHtml: boolean;
  isBinary: boolean;
  content?: string;
  summary?: string;
  archiveScope?: string;
}

export const PRE_RESEARCH_DOMAIN_LABELS: Record<PreResearchDomainKey, string> = {
  all: '全部',
  chip: '自研芯片',
  sensor: '传感器件',
  system: '前沿系统',
};

const BINARY_FORMATS = new Set(['gds', 'gdsii', 'zip', 'tar', 'gz', 'tgz', 'bin', 'oas', 'step', 'stp', '7z', 'rar']);

function unwrapPayload(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
    const inner = obj.data as Record<string, unknown>;
    if (inner.data && typeof inner.data === 'object' && !Array.isArray(inner.data)) {
      return inner.data as Record<string, unknown>;
    }
    return inner;
  }
  return obj;
}

function asStr(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return fallback;
}

function asNum(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function normalizeDomain(raw: unknown): { domain: 'chip' | 'sensor' | 'system'; domainLabel: string } {
  const s = asStr(raw).trim().toLowerCase();
  if (s === 'chip' || s.includes('芯片') || s.includes('asic') || s.includes('ic')) {
    return { domain: 'chip', domainLabel: '自研芯片' };
  }
  if (s === 'sensor' || s.includes('传感') || s.includes('器件') || s.includes('mems')) {
    return { domain: 'sensor', domainLabel: '传感器件' };
  }
  return { domain: 'system', domainLabel: '前沿系统' };
}

function normalizeStatusTone(raw: string): 'ok' | 'warn' | 'muted' {
  const s = raw.toLowerCase();
  if (s.includes('风险') || s.includes('阻塞') || s.includes('待') || s.includes('warn')) return 'warn';
  if (s.includes('归档') || s.includes('暂停') || s.includes('关闭')) return 'muted';
  return 'ok';
}

export function formatBytesCompact(bytes?: number, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback;
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function normalizeMetric(raw: unknown): PreResearchMetricItem {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    label: asStr(obj.label ?? obj.name ?? obj.metric, '关键指标'),
    value: asStr(obj.value ?? obj.measured ?? obj.actual, '—'),
    target: asStr(obj.target ?? obj.spec ?? obj.boundary) || undefined,
    status: asStr(obj.status ?? obj.kind ?? obj.category) || undefined,
    statusLabel: asStr(obj.statusLabel ?? obj.status_label) || undefined,
    note: asStr(obj.note ?? obj.remark ?? obj.description) || undefined,
  };
}

function normalizeRoadmapSteps(raw: unknown): PreResearchRoadmapStep[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const rawStatus = asStr(obj.status).toLowerCase();
    const status: 'done' | 'current' | 'pending' =
      rawStatus === 'done' || rawStatus === 'completed' || rawStatus === '已完成'
        ? 'done'
        : rawStatus === 'current' || rawStatus === 'active' || rawStatus === '进行中'
          ? 'current'
          : 'pending';
    return {
      step: asNum(obj.step ?? obj.order) ?? idx + 1,
      label: asStr(obj.label ?? obj.title ?? obj.name, `阶段 ${idx + 1}`),
      status,
      note: asStr(obj.note ?? obj.summary ?? obj.description) || undefined,
    };
  });
}

function normalizeReview(raw: unknown, idx: number): PreResearchReviewItem {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const verdict = asStr(obj.verdict ?? obj.conclusion ?? obj.status, '已收敛');
  const verdictTone: PreResearchReviewItem['verdictTone'] =
    verdict.includes('通过') || verdict.includes('收敛') || verdict.includes('达标')
      ? 'ok'
      : verdict.includes('风险') || verdict.includes('关注') || verdict.includes('补测')
        ? 'warn'
        : 'info';
  return {
    id: asStr(obj.id ?? obj.reviewId ?? obj.review_id, `rev-${idx + 1}`),
    topicKey: asStr(obj.topicKey ?? obj.topic_key),
    topicTitle: asStr(obj.topicTitle ?? obj.topic_title ?? obj.topicName) || undefined,
    title: asStr(obj.title ?? obj.name, '盲审收敛记录'),
    panelLabel: asStr(obj.panelLabel ?? obj.panel_label ?? obj.seats ?? obj.reviewers) || undefined,
    verdict,
    verdictTone,
    summary: asStr(obj.summary ?? obj.finding ?? obj.description),
    docKey: asStr(obj.docKey ?? obj.doc_key ?? obj.sourceDocKey ?? obj.source_doc_key) || undefined,
    reviewedAt: asStr(obj.reviewedAt ?? obj.reviewed_at ?? obj.date) || undefined,
  };
}

function normalizePatent(raw: unknown, idx: number): PreResearchPatentItem {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    id: asStr(obj.id ?? obj.patentId ?? obj.patent_id, `pat-${idx + 1}`),
    topicKey: asStr(obj.topicKey ?? obj.topic_key),
    topicTitle: asStr(obj.topicTitle ?? obj.topic_title ?? obj.topicName) || undefined,
    code: asStr(obj.code ?? obj.patentNo ?? obj.patent_no ?? obj.disclosureNo) || undefined,
    title: asStr(obj.title ?? obj.name, '核心专利卡位'),
    status: asStr(obj.status ?? obj.stage, '已卡位'),
    claimFocus: asStr(obj.claimFocus ?? obj.claim_focus ?? obj.coreClaim ?? obj.summary) || undefined,
    avoidanceNote: asStr(obj.avoidanceNote ?? obj.avoidance_note ?? obj.defenseStrategy ?? obj.defense_strategy) || undefined,
    docKey: asStr(obj.docKey ?? obj.doc_key ?? obj.disclosureDocKey ?? obj.disclosure_doc_key) || undefined,
  };
}

function normalizeTopic(raw: unknown, idx: number): PreResearchTopicSummary {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const { domain, domainLabel } = normalizeDomain(obj.domain ?? obj.domainLabel ?? obj.domain_label ?? obj.category);
  const rawTrl = obj.trl ?? obj.trlLevel ?? obj.trl_level;
  const trl = typeof rawTrl === 'number' ? `TRL ${rawTrl}` : asStr(rawTrl, 'TRL 3');
  const statusLabel = asStr(obj.statusLabel ?? obj.status_label ?? obj.status, '推进中');
  const metricsRaw = obj.coreMetrics ?? obj.core_metrics ?? obj.metrics;
  const coreMetrics = Array.isArray(metricsRaw) ? metricsRaw.map(normalizeMetric) : [];
  return {
    topicKey: asStr(obj.topicKey ?? obj.topic_key ?? obj.key ?? obj.id, `topic-${idx + 1}`),
    title: asStr(obj.title ?? obj.name, '预研课题'),
    domain,
    domainLabel: asStr(obj.domainLabel ?? obj.domain_label, domainLabel),
    trl,
    stage: asStr(obj.stage ?? obj.phase) || undefined,
    statusLabel,
    statusTone: normalizeStatusTone(statusLabel),
    positioning: asStr(obj.positioning ?? obj.oneLiner ?? obj.one_liner ?? obj.summary),
    coreMetrics,
    docCount: asNum(obj.docCount ?? obj.doc_count ?? obj.documentCount ?? obj.documents_count) ?? 0,
    docSummary: asStr(obj.docSummary ?? obj.doc_summary) || undefined,
    patentCount: asNum(obj.patentCount ?? obj.patent_count) ?? 0,
    patentSummary: asStr(obj.patentSummary ?? obj.patent_summary) || undefined,
    reviewSummary: asStr(obj.reviewSummary ?? obj.review_summary ?? obj.blindReviewSummary ?? obj.blind_review_summary) || undefined,
    roadmapSteps: normalizeRoadmapSteps(obj.roadmapSteps ?? obj.roadmap_steps ?? obj.maturitySteps ?? obj.maturity_steps),
    updatedAt: asStr(obj.updatedAt ?? obj.updated_at) || undefined,
  };
}

function normalizeDocument(raw: unknown, idx: number): PreResearchDocumentItem {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const format = asStr(obj.format ?? obj.fileFormat ?? obj.file_format ?? obj.ext, 'md').toLowerCase();
  const isInlineHtml = Boolean(obj.is_inline_html ?? obj.isInlineHtml ?? format === 'html');
  const isBinary = Boolean(obj.is_binary ?? obj.isBinary ?? (!isInlineHtml && BINARY_FORMATS.has(format)));
  const sizeBytes = asNum(obj.sizeBytes ?? obj.size_bytes ?? obj.fileSize ?? obj.file_size);
  return {
    docKey: asStr(obj.docKey ?? obj.doc_key ?? obj.key ?? obj.id, `doc-${idx + 1}`),
    topicKey: asStr(obj.topicKey ?? obj.topic_key),
    topicTitle: asStr(obj.topicTitle ?? obj.topic_title ?? obj.topicName, '未分组课题'),
    category: asStr(obj.category ?? obj.categoryLabel ?? obj.category_label ?? obj.folder, '原始资料'),
    title: asStr(obj.title ?? obj.name ?? obj.fileName ?? obj.file_name, '未命名资料'),
    format,
    version: asStr(obj.version ?? obj.rev) || undefined,
    sizeBytes,
    sizeLabel: asStr(obj.sizeLabel ?? obj.size_label) || formatBytesCompact(sizeBytes),
    sha256: asStr(obj.sha256 ?? obj.checksum) || undefined,
    sha256Verified: obj.sha256Verified !== undefined
      ? Boolean(obj.sha256Verified)
      : obj.sha256_verified !== undefined
        ? Boolean(obj.sha256_verified)
        : Boolean(obj.sha256 ?? obj.checksum),
    updatedAt: asStr(obj.updatedAt ?? obj.updated_at) || undefined,
    isInlineHtml,
    isBinary,
    summary: asStr(obj.summary ?? obj.description) || undefined,
    archiveScope: asStr(obj.archiveScope ?? obj.archive_scope) || undefined,
  };
}

async function requestPreResearch<T = Record<string, unknown>>(
  apiClient: APIClientLike | null | undefined,
  action: string,
  params?: Record<string, string | undefined>,
): Promise<T> {
  const cleanParams: Record<string, string> = {};
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') cleanParams[k] = v;
    }
  }
  if (apiClient && typeof apiClient.request === 'function') {
    const res = await apiClient.request({
      url: `rdWorkbench:${action}`,
      method: 'get',
      ...(Object.keys(cleanParams).length > 0 ? { params: cleanParams } : {}),
    });
    return unwrapPayload(res) as T;
  }
  const qs = new URLSearchParams(cleanParams).toString();
  const url = `/api/rdWorkbench:${action}${qs ? `?${qs}` : ''}`;
  const resp = await fetch(url, { credentials: 'same-origin' });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }
  const json = await resp.json();
  return unwrapPayload(json) as T;
}

export async function fetchPreResearchAccess(
  apiClient?: APIClientLike | null,
): Promise<PreResearchAccessResponse> {
  try {
    const data = await requestPreResearch<Record<string, unknown>>(apiClient, 'preResearchAccess');
    return {
      allowed: data.allowed === true,
      reason: asStr(data.reason) || undefined,
      scopeLabel: asStr(data.scopeLabel ?? data.scope_label) || undefined,
    };
  } catch {
    return { allowed: false };
  }
}

export async function fetchPreResearchOverview(
  apiClient?: APIClientLike | null,
): Promise<PreResearchOverviewData> {
  const data = await requestPreResearch<Record<string, unknown>>(apiClient, 'preResearchOverview');
  const rawTopics = Array.isArray(data.topics) ? data.topics : Array.isArray(data.items) ? data.items : [];
  const rawReviews = Array.isArray(data.reviews)
    ? data.reviews
    : Array.isArray(data.blindReviews)
      ? data.blindReviews
      : Array.isArray(data.blind_reviews)
        ? data.blind_reviews
        : [];
  const rawPatents = Array.isArray(data.patents)
    ? data.patents
    : Array.isArray(data.patentItems)
      ? data.patentItems
      : Array.isArray(data.patent_items)
        ? data.patent_items
        : [];
  return {
    topics: rawTopics.map(normalizeTopic),
    reviews: rawReviews.map(normalizeReview),
    patents: rawPatents.map(normalizePatent),
  };
}

export async function fetchPreResearchDocuments(
  apiClient?: APIClientLike | null,
  params?: { topicKey?: string; category?: string; format?: string; q?: string },
): Promise<PreResearchDocumentItem[]> {
  const data = await requestPreResearch<Record<string, unknown>>(apiClient, 'preResearchDocuments', params);
  const rawDocs = Array.isArray(data.documents)
    ? data.documents
    : Array.isArray(data.items)
      ? data.items
      : [];
  return rawDocs.map(normalizeDocument);
}

export async function fetchPreResearchTopicDetail(
  topicKey: string,
  apiClient?: APIClientLike | null,
): Promise<PreResearchTopicDetailData> {
  const data = await requestPreResearch<Record<string, unknown>>(apiClient, 'preResearchTopicDetail', { topicKey });
  const topicRaw = (data.topic && typeof data.topic === 'object' ? data.topic : data) as Record<string, unknown>;
  const topic = normalizeTopic(topicRaw, 0);
  const roadmapRaw = data.roadmapSteps ?? data.roadmap_steps ?? data.maturitySteps ?? data.maturity_steps ?? topicRaw.roadmapSteps ?? topicRaw.roadmap_steps;
  const roadmapSteps = normalizeRoadmapSteps(roadmapRaw);
  const metricsRaw = data.metrics ?? data.metricMatrix ?? data.metric_matrix ?? topicRaw.metrics ?? topicRaw.coreMetrics;
  const metrics = Array.isArray(metricsRaw) ? metricsRaw.map(normalizeMetric) : topic.coreMetrics;
  const docsRaw = data.documents ?? data.docs ?? [];
  const reviewsRaw = data.reviews ?? data.blindReviews ?? data.blind_reviews ?? [];
  const patentsRaw = data.patents ?? data.patentCards ?? data.patent_cards ?? [];
  return {
    topic,
    roadmapSteps: roadmapSteps.length > 0 ? roadmapSteps : [
      { step: 1, label: '机理验证', status: 'done' },
      { step: 2, label: '仿真边界', status: 'done' },
      { step: 3, label: '工程流片/打样', status: 'current' },
      { step: 4, label: '实测签核', status: 'pending' },
      { step: 5, label: '货架移交', status: 'pending' },
    ],
    metrics,
    documents: Array.isArray(docsRaw) ? docsRaw.map(normalizeDocument) : [],
    reviews: Array.isArray(reviewsRaw) ? reviewsRaw.map(normalizeReview) : [],
    patents: Array.isArray(patentsRaw) ? patentsRaw.map(normalizePatent) : [],
  };
}

export async function fetchPreResearchDocumentMeta(
  docKey: string,
  apiClient?: APIClientLike | null,
): Promise<PreResearchDocumentMeta> {
  const data = await requestPreResearch<Record<string, unknown>>(apiClient, 'preResearchDocumentContent', {
    docKey,
    mode: 'meta',
  });
  const doc = normalizeDocument(data, 0);
  return {
    docKey: doc.docKey || docKey,
    topicKey: doc.topicKey || undefined,
    topicTitle: doc.topicTitle || undefined,
    category: doc.category || undefined,
    title: doc.title,
    format: doc.format,
    version: doc.version,
    sizeBytes: doc.sizeBytes,
    sizeLabel: doc.sizeLabel,
    sha256: doc.sha256,
    sha256Verified: doc.sha256Verified,
    updatedAt: doc.updatedAt,
    isInlineHtml: doc.isInlineHtml,
    isBinary: doc.isBinary,
    content: asStr(data.content ?? data.markdown ?? data.body ?? data.text) || undefined,
    summary: doc.summary,
    archiveScope: doc.archiveScope,
  };
}

export function buildPreResearchHtmlUrl(docKey: string): string {
  return `/api/rdWorkbench:preResearchDocumentContent?docKey=${encodeURIComponent(docKey)}&mode=html`;
}

export function buildPreResearchDownloadUrl(docKey: string): string {
  return `/api/rdWorkbench:preResearchDocumentContent?docKey=${encodeURIComponent(docKey)}&mode=download`;
}
