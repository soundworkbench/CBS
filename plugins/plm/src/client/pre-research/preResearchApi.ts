import type { APIClientLike } from '@nocobase/client';
import { formatFileSize } from '../ui/formatFileSize';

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
  blockedP0Count?: number;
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
  filingWindow?: string;
  ftoSummary?: string;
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
  coreTotalBytes?: number;
  htmlCount?: number;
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
  rawCategory?: string;
  title: string;
  format: string;
  fileName?: string;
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
  rawCategory?: string;
  title: string;
  format: string;
  fileName?: string;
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

export const PRE_RESEARCH_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  design_doc: '核心设计书',
  html_explainer: '交互总书',
  patent_fto: '专利FTO',
  blind_review: '盲审裁决',
  sim_signoff: '仿真签核',
  engineering_pack: '工程包',
  manifest: '归档清单',
};

export function mapPreResearchCategoryLabel(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '原始资料';
  return PRE_RESEARCH_CATEGORY_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

export function getPreResearchCategoryPriority(rawCategory?: string): number {
  const label = mapPreResearchCategoryLabel(rawCategory);
  if (label === '可行性研究报告') return 0;
  if (label === '交互总书') return 1;
  if (label === '单品构想书') return 2;
  return 10;
}

export function sortPreResearchDocuments<T extends { category?: string }>(docs: readonly T[]): T[] {
  return [...docs].sort(
    (a, b) => getPreResearchCategoryPriority(a.category) - getPreResearchCategoryPriority(b.category),
  );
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
  return formatFileSize(bytes);
}

function decodeJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try { return JSON.parse(raw); } catch { return undefined; }
}

function normalizeMetrics(raw: unknown): PreResearchMetricItem[] {
  const value = decodeJson(raw);
  if (Array.isArray(value)) return value.map(normalizeMetric);
  if (!value || typeof value !== 'object') return [];
  const obj = value as Record<string, unknown>;
  if (Array.isArray(obj.metrics ?? obj.items)) return normalizeMetrics(obj.metrics ?? obj.items);
  if (obj.label || obj.name || obj.metric) return [normalizeMetric(obj)];
  return Object.entries(obj).flatMap(([label, item]) => {
    if (Array.isArray(item)) return item.map(normalizeMetric);
    return [normalizeMetric(item && typeof item === 'object' ? { label, ...item } : { label, value: item })];
  });
}

function normalizeMetric(raw: unknown): PreResearchMetricItem {
  if (typeof raw === 'string') {
    const parts = raw.split(/[:：]/);
    return { label: parts.shift()!.trim(), value: parts.join(':').trim() || '—' };
  }
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    label: asStr(obj.label ?? obj.name ?? obj.metric ?? obj.key, '关键指标'),
    value: asStr(obj.value ?? obj.measured ?? obj.actual ?? obj.current, '—'),
    target: asStr(obj.target ?? obj.spec ?? obj.boundary) || undefined,
    status: asStr(obj.status ?? obj.kind ?? obj.category) || undefined,
    statusLabel: asStr(obj.statusLabel ?? obj.status_label) || undefined,
    note: asStr(obj.note ?? obj.remark ?? obj.description) || undefined,
  };
}

export function normalizeRoadmapSteps(raw: unknown): PreResearchRoadmapStep[] {
  const value = decodeJson(raw);
  const steps = Array.isArray(value) ? value : value && typeof value === 'object'
    ? Object.values(value).flat() : [];
  return steps.map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const rawStatus = asStr(obj.status).trim().toLowerCase();
    const status: 'done' | 'current' | 'pending' =
      rawStatus === 'done' || rawStatus === 'completed' || rawStatus === '已完成'
        ? 'done'
        : rawStatus === 'current' || rawStatus === 'active' || rawStatus === 'in_progress' || rawStatus === 'in-progress' || rawStatus === '进行中'
          ? 'current'
          : 'pending';
    const numericStep = asNum(obj.step ?? obj.order);
    const stepText = typeof obj.step === 'string' && !Number.isFinite(Number(obj.step.trim()))
      ? obj.step.trim()
      : '';
    return {
      step: numericStep ?? idx + 1,
      label: asStr(
        typeof item === 'string'
          ? item
          : obj.label ?? obj.title ?? obj.name ?? obj.stage ?? (stepText || undefined),
        `阶段 ${idx + 1}`,
      ),
      status,
      note: asStr(obj.note ?? obj.detail ?? obj.summary ?? obj.description) || undefined,
    };
  });
}

function normalizeReview(raw: unknown, idx: number): PreResearchReviewItem {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const verdict = asStr(obj.verdict ?? obj.clearedStatus ?? obj.cleared_status ?? obj.conclusion ?? obj.status, '已收敛');
  const verdictTone: PreResearchReviewItem['verdictTone'] =
    verdict.includes('通过') || verdict.includes('收敛') || verdict.includes('达标')
      ? 'ok'
      : verdict.includes('风险') || verdict.includes('关注') || verdict.includes('补测')
        ? 'warn'
        : 'info';
  return {
    id: asStr(obj.reviewKey ?? obj.review_key ?? obj.id ?? obj.reviewId ?? obj.review_id, `rev-${idx + 1}`),
    topicKey: asStr(obj.topicKey ?? obj.topic_key),
    topicTitle: asStr(obj.topicTitle ?? obj.topic_title ?? obj.topicName) || undefined,
    title: asStr(obj.reviewTitle ?? obj.review_title ?? obj.title ?? obj.name, '盲审收敛记录'),
    panelLabel: asStr(obj.panelLabel ?? obj.panel_label ?? obj.seatSummary ?? obj.seat_summary ?? obj.seats ?? obj.reviewers) || undefined,
    blockedP0Count: asNum(obj.blockedP0Count ?? obj.blocked_p0_count),
    verdict,
    verdictTone,
    summary: asStr(obj.keyConclusions ?? obj.key_conclusions ?? obj.summary ?? obj.finding ?? obj.description),
    docKey: asStr(obj.linkedDocKey ?? obj.linked_doc_key ?? obj.docKey ?? obj.doc_key ?? obj.sourceDocKey ?? obj.source_doc_key) || undefined,
    reviewedAt: asStr(obj.reviewedAt ?? obj.reviewed_at ?? obj.date) || undefined,
  };
}

function normalizePatent(raw: unknown, idx: number): PreResearchPatentItem {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    id: asStr(obj.patentKey ?? obj.patent_key ?? obj.id ?? obj.patentId ?? obj.patent_id, `pat-${idx + 1}`),
    topicKey: asStr(obj.topicKey ?? obj.topic_key),
    topicTitle: asStr(obj.topicTitle ?? obj.topic_title ?? obj.topicName) || undefined,
    code: asStr(obj.code ?? obj.patentNo ?? obj.patent_no ?? obj.disclosureNo) || undefined,
    title: asStr(obj.title ?? obj.name, '核心专利卡位'),
    status: asStr(obj.status ?? obj.stage, '已卡位'),
    filingWindow: asStr(obj.filingWindow ?? obj.filing_window) || undefined,
    ftoSummary: asStr(obj.ftoSummary ?? obj.fto_summary) || undefined,
    claimFocus: asStr(obj.claimFocus ?? obj.claim_focus ?? obj.coreClaim ?? obj.summary) || undefined,
    avoidanceNote: asStr(obj.avoidanceNote ?? obj.avoidance_note ?? obj.defenseStrategy ?? obj.defense_strategy) || undefined,
    docKey: asStr(obj.linkedDocKey ?? obj.linked_doc_key ?? obj.docKey ?? obj.doc_key ?? obj.disclosureDocKey ?? obj.disclosure_doc_key) || undefined,
  };
}

function normalizeTopic(raw: unknown, idx: number): PreResearchTopicSummary {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const { domain, domainLabel } = normalizeDomain(obj.domain ?? obj.domainLabel ?? obj.domain_label ?? obj.category);
  const rawTrl = asStr(obj.trl ?? obj.trlStage ?? obj.trl_stage ?? obj.trlLevel ?? obj.trl_level);
  const trl = /^\d+$/.test(rawTrl) ? `TRL ${rawTrl}` : rawTrl || '—';
  const statusLabel = asStr(obj.statusLabel ?? obj.status_label ?? obj.statusBadge ?? obj.status_badge ?? obj.status, '推进中');
  const coreMetrics = normalizeMetrics(obj.metricsJson ?? obj.metrics_json ?? obj.coreMetrics ?? obj.core_metrics ?? obj.metrics);
  const docCount = asNum(obj.coreFileCount ?? obj.core_file_count ?? obj.docCount ?? obj.doc_count ?? obj.documentCount ?? obj.documents_count) ?? 0;
  const coreTotalBytes = asNum(obj.coreTotalBytes ?? obj.core_total_bytes);
  const htmlCount = asNum(obj.htmlCount ?? obj.html_count);
  const docSummary = [
    `原始资料 ${docCount} 份`,
    coreTotalBytes === undefined ? '' : formatFileSize(coreTotalBytes),
    htmlCount === undefined ? '' : `HTML ${htmlCount} 份`,
  ].filter(Boolean).join(' · ');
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
    docCount,
    coreTotalBytes,
    htmlCount,
    docSummary: asStr(obj.docSummary ?? obj.doc_summary) || docSummary,
    patentCount: asNum(obj.patentCount ?? obj.patent_count) ?? 0,
    patentSummary: asStr(obj.patentSummary ?? obj.patent_summary) || undefined,
    reviewSummary: asStr(obj.reviewSummary ?? obj.review_summary ?? obj.blindReviewSummary ?? obj.blind_review_summary) || undefined,
    roadmapSteps: normalizeRoadmapSteps(obj.stageStepsJson ?? obj.stage_steps_json ?? obj.roadmapSteps ?? obj.roadmap_steps ?? obj.maturitySteps ?? obj.maturity_steps),
    updatedAt: asStr(obj.updatedAt ?? obj.updated_at) || undefined,
  };
}

function normalizeDocument(raw: unknown, idx: number): PreResearchDocumentItem {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const format = asStr(obj.format ?? obj.fileFormat ?? obj.file_format ?? obj.ext, 'md').toLowerCase();
  const isInlineHtml = Boolean(obj.is_inline_html ?? obj.isInlineHtml ?? format === 'html');
  const isBinary = Boolean(obj.is_binary ?? obj.isBinary ?? (!isInlineHtml && BINARY_FORMATS.has(format)));
  const sizeBytes = asNum(obj.sizeBytes ?? obj.size_bytes ?? obj.fileSizeBytes ?? obj.file_size_bytes ?? obj.fileSize ?? obj.file_size);
  const rawCategory = asStr(obj.category ?? obj.categoryLabel ?? obj.category_label ?? obj.folder, '原始资料').trim() || '原始资料';
  return {
    docKey: asStr(obj.docKey ?? obj.doc_key ?? obj.key ?? obj.id, `doc-${idx + 1}`),
    topicKey: asStr(obj.topicKey ?? obj.topic_key),
    topicTitle: asStr(obj.topicTitle ?? obj.topic_title ?? obj.topicName, asStr(obj.topicKey ?? obj.topic_key, '未分组课题')),
    category: mapPreResearchCategoryLabel(rawCategory),
    rawCategory,
    title: asStr(obj.title ?? obj.name ?? obj.fileName ?? obj.file_name, '未命名资料'),
    format,
    fileName: asStr(obj.fileName ?? obj.file_name) || undefined,
    version: asStr(obj.version ?? obj.versionTag ?? obj.version_tag ?? obj.rev) || undefined,
    sizeBytes,
    sizeLabel: asStr(obj.sizeLabel ?? obj.size_label) || formatBytesCompact(sizeBytes),
    sha256: asStr(obj.sha256 ?? obj.checksum) || undefined,
    sha256Verified: obj.sha256Verified !== undefined
      ? Boolean(obj.sha256Verified)
      : obj.sha256_verified !== undefined
        ? Boolean(obj.sha256_verified)
        : Boolean(obj.sha256 ?? obj.checksum),
    updatedAt: asStr(obj.sourceUpdatedAt ?? obj.source_updated_at ?? obj.updatedAt ?? obj.updated_at) || undefined,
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
      url: `plmWorkbench:${action}`,
      method: 'get',
      ...(Object.keys(cleanParams).length > 0 ? { params: cleanParams } : {}),
    });
    return unwrapPayload(res) as T;
  }
  const qs = new URLSearchParams(cleanParams).toString();
  const url = `/api/plmWorkbench:${action}${qs ? `?${qs}` : ''}`;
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
  return sortPreResearchDocuments(rawDocs.map(normalizeDocument));
}

export async function fetchPreResearchTopicDetail(
  topicKey: string,
  apiClient?: APIClientLike | null,
): Promise<PreResearchTopicDetailData> {
  const data = await requestPreResearch<Record<string, unknown>>(apiClient, 'preResearchTopicDetail', { topicKey });
  const topicRaw = (data.topic && typeof data.topic === 'object' ? data.topic : data) as Record<string, unknown>;
  const topic = normalizeTopic(topicRaw, 0);
  const roadmapRaw = data.roadmapSteps ?? data.roadmap_steps ?? data.maturitySteps ?? data.maturity_steps ?? data.stageStepsJson ?? data.stage_steps_json;
  const roadmapSteps = roadmapRaw == null ? topic.roadmapSteps ?? [] : normalizeRoadmapSteps(roadmapRaw);
  const metricsRaw = data.metrics ?? data.metricMatrix ?? data.metric_matrix ?? data.metricsJson ?? data.metrics_json ?? topicRaw.metrics;
  const metrics = metricsRaw == null ? topic.coreMetrics : normalizeMetrics(metricsRaw);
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
    documents: Array.isArray(docsRaw) ? sortPreResearchDocuments(docsRaw.map(normalizeDocument)) : [],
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
  const document = (data.document && typeof data.document === 'object' ? data.document : data) as Record<string, unknown>;
  const topic = data.topic as Record<string, unknown> | undefined;
  const doc = normalizeDocument({
    ...document,
    docKey: document.docKey ?? document.doc_key ?? docKey,
    topicKey: document.topicKey ?? document.topic_key ?? topic?.topic_key ?? topic?.topicKey,
    topicTitle: document.topicTitle ?? document.topic_title ?? topic?.title,
  }, 0);
  return {
    ...doc,
    content: asStr(data.preview_markdown ?? data.previewMarkdown ?? document.preview_markdown ?? document.previewMarkdown
      ?? document.content ?? data.content ?? data.markdown ?? data.body ?? data.text) || undefined,
  };
}

// The host client attaches the active session's Bearer header. Never navigate to the protected URL.
export async function fetchDocumentBytes(
  client: APIClientLike | null | undefined,
  docKey: string,
  mode: 'html' | 'download',
  signal: AbortSignal,
) {
  if (!client?.request) throw new Error('当前登录状态不可用');
  const response = await client.request<string | Blob>({
    url: 'plmWorkbench:preResearchDocumentContent',
    method: 'get',
    params: { docKey, mode },
    responseType: mode === 'html' ? 'text' : 'blob',
    signal,
  });
  if (response.status && response.status !== 200) throw new Error('资料加载失败');
  return response.data;
}
