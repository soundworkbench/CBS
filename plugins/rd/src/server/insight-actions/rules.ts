import { createHash } from 'node:crypto';
import type {
  InsightEvidenceItem,
  InsightProductLine,
  InsightRecPriority,
  InsightRecType,
} from '../../shared/insight-actions/index';
import { RMA_ROOT_CAUSE_CATEGORIES } from '../../shared/doc-rma-pilot/types';
import { hasPublicEvidenceUrl, readSourceId } from './evidence-locators';
import { safeDate } from './payload-guards';
import { projectEvidence, type RecommendationContext } from './recommendation-projection';
import {
  CERTIFICATIONS,
  readCertification,
  isProductUpgradeSignal,
  readMetricCode,
  readMetricValue,
  readModelCode,
  readProductLine,
  readScenario,
  SCENARIOS,
  TECHNOLOGIES,
  type CertificationCode,
  type ScenarioCode,
  type StructuredInsightSignal,
  type TechnologyCode,
} from './structured-signals';

export interface CandidateRecommendation {
  dedup_key: string;
  rec_type: InsightRecType;
  priority: InsightRecPriority;
  product_line: InsightProductLine;
  target_model_or_sap: string | null;
  confidence_score: number;
  signal_count: number;
  evidence_json: InsightEvidenceItem[];
  comparison_json: RecommendationContext;
}

export interface LocalDbSnapshots {
  signals: Array<Record<string, any>>;
  parts: Array<Record<string, any>>;
  projects: Array<Record<string, any>>;
  rmas: Array<Record<string, any>>;
  certs: Array<Record<string, any>>;
  trls: Array<Record<string, any>>;
  params?: Array<Record<string, any>>;
}

export function makeDedupKey(recType: InsightRecType, discriminator: string, caseSensitive = false): string {
  const norm = discriminator.trim().replace(/\s+/g, ' ');
  const key = caseSensitive ? norm : norm.toLowerCase();
  const digest = createHash('sha256').update(`${recType}::${key}`).digest('hex').slice(0, 16);
  return `${recType}:${digest}`;
}

function hasPortfolioCoverage(domain: string, local: LocalDbSnapshots): boolean {
  const tokens = domain.toLowerCase().split(/[\s/·,，、_-]+/).filter((token) => token.length >= 2);
  if (tokens.length === 0) return false;
  return local.parts.some((part) => ['FERT'].includes(String(part.product_type).toUpperCase()) &&
    tokens.every((token) => `${part.name ?? ''} ${part.spec ?? ''} ${part.category ?? ''}`.toLowerCase().includes(token))) ||
    local.projects.some((project) => project.status !== 'archived' &&
      tokens.every((token) => `${project.name ?? ''} ${project.line_name ?? ''}`.toLowerCase().includes(token)));
}

function sourceEvidence(signal: StructuredInsightSignal): InsightEvidenceItem {
  return {
    section: signal.section,
    entityId: signal.source_id,
    url: signal.source_url,
    title: '',
    publishedAt: signal.published_at,
  };
}

function localEvidence(raw: Record<string, unknown>): InsightEvidenceItem | null {
  const entityId = readSourceId(raw.signal_code, 'rd_intel_signals') ?? readSourceId(raw.id, 'rd_intel_signals');
  return entityId && hasPublicEvidenceUrl(raw.source_url) ? {
    section: 'rd_intel_signals', entityId, url: null, title: '', publishedAt: safeDate(raw.created_at),
  } : null;
}

function scopedCode(value: unknown): string | null {
  return readModelCode(value)?.toLowerCase() ?? null;
}

function partCodes(part: Record<string, unknown>): string[] {
  return [part.sap_code, part.model, part.name].flatMap((value) => {
    const code = scopedCode(value);
    return code ? [code] : [];
  });
}

function comparableLocalProduct(product: StructuredInsightSignal, local: LocalDbSnapshots) {
  const lookup = scopedCode(product.target_code);
  const part = lookup ? local.parts.find((row) => partCodes(row).includes(lookup)) : null;
  const sapCode = part ? readModelCode(part.sap_code) : null;
  const metrics = sapCode ? product.metrics.flatMap((metric) => {
    const baseline = local.params?.find((row) =>
      scopedCode(row.sap_code) === scopedCode(sapCode) && readMetricCode(row.param_key) === metric.metric);
    const localValue = baseline ? readMetricValue(metric.metric, baseline.raw_display_value) : null;
    return localValue && localValue.unit === metric.competitor.unit
      ? [{ ...metric, reference: localValue }] : [];
  }) : [];
  return { sapCode, metrics };
}

interface EvidenceBucket {
  productLine: InsightProductLine;
  evidence: InsightEvidenceItem[];
}

function addEvidence(bucket: EvidenceBucket, item: InsightEvidenceItem): void {
  if (!bucket.evidence.some((current) => current.section === item.section && current.entityId === item.entityId)) {
    bucket.evidence.push(item);
  }
}

function confidence(value: number): number {
  return Math.max(10, Math.min(100, Math.round(value)));
}

function localTechnologies(row: Record<string, unknown>): TechnologyCode[] {
  const text = `${row.title ?? ''} ${row.summary ?? ''}`.toLowerCase();
  return (Object.keys(TECHNOLOGIES) as TechnologyCode[]).filter((code) =>
    TECHNOLOGIES[code].aliases.some((alias) => text.includes(alias)));
}

function charterCandidates(
  upstream: StructuredInsightSignal[], local: LocalDbSnapshots,
): CandidateRecommendation[] {
  const groups = new Map<ScenarioCode, EvidenceBucket & { maxBudget: number }>();
  for (const signal of upstream) {
    const code = signal.scenario;
    if (!code || (signal.section !== 'tenders' && signal.section !== 'products')) continue;
    const bucket = groups.get(code) ?? { productLine: signal.product_line, evidence: [], maxBudget: 0 };
    addEvidence(bucket, sourceEvidence(signal));
    bucket.maxBudget = Math.max(bucket.maxBudget, signal.budget_wan ?? 0);
    groups.set(code, bucket);
  }
  const candidates: CandidateRecommendation[] = [];
  for (const [scenario, group] of groups) {
    const count = group.evidence.length;
    const label = SCENARIOS[scenario].label;
    if (count < 2 || hasPortfolioCoverage(label, local)) continue;
    candidates.push({
      dedup_key: makeDedupKey('new_charter', label),
      rec_type: 'new_charter',
      priority: count >= 3 || group.maxBudget >= 300 ? 'P0' : 'P1',
      product_line: group.productLine,
      target_model_or_sap: null,
      confidence_score: confidence(68 + count * 8),
      signal_count: count,
      evidence_json: group.evidence,
      comparison_json: { scenario },
    });
  }
  for (const row of local.signals) {
    const evidence = localEvidence(row);
    const score = Number(row.weighted_score);
    if (!evidence || !Number.isFinite(score) || ['converted_project', 'parked'].includes(row.status) ||
        (score < 75 && row.category !== 'competitor_move')) continue;
    const scenario = readScenario(row.scenario ?? row.application ?? row.industry);
    if (scenario && hasPortfolioCoverage(SCENARIOS[scenario].label, local)) continue;
    candidates.push({
      dedup_key: makeDedupKey('new_charter', `local-sig-${evidence.entityId}`),
      rec_type: 'new_charter',
      priority: score >= 85 ? 'P0' : 'P1',
      product_line: readProductLine(row.product_line) ?? 'SHARED',
      target_model_or_sap: null,
      confidence_score: confidence(score),
      signal_count: 1,
      evidence_json: [evidence],
      comparison_json: scenario ? { scenario } : {},
    });
  }
  return candidates;
}

function modelProductLine(model: string): InsightProductLine {
  if (/^GRID/i.test(model)) return 'IM';
  if (/^KIT/i.test(model)) return 'EL';
  if (/^NODE/i.test(model)) return 'DA';
  return 'SHARED';
}

function productCandidates(
  upstream: StructuredInsightSignal[], local: LocalDbSnapshots,
): CandidateRecommendation[] {
  const candidates = upstream.filter(isProductUpgradeSignal).map((signal): CandidateRecommendation => {
    const { sapCode, metrics } = comparableLocalProduct(signal, local);
    return {
      dedup_key: makeDedupKey('product_upgrade', `products:${signal.source_id}`, true),
      rec_type: 'product_upgrade',
      priority: metrics.length >= 2 ? 'P1' : 'P2',
      product_line: signal.product_line,
      target_model_or_sap: sapCode,
      confidence_score: metrics.length ? 78 : 65,
      signal_count: 1,
      evidence_json: [sourceEvidence(signal)],
      comparison_json: { gapMetrics: metrics },
    };
  });
  const byProduct = new Map<string, Array<{ evidence: InsightEvidenceItem; category: string; severe: boolean; model: string | null }>>();
  for (const row of local.rmas) {
    const key = readModelCode(row.product_sap_code);
    const entityId = readSourceId(row.id, 'internal_rma');
    if (!key || !entityId || row.status === 'closed') continue;
    const category = RMA_ROOT_CAUSE_CATEGORIES.find((code) => code === row.root_cause_category) ?? 'unclassified';
    const rows = byProduct.get(key) ?? [];
    rows.push({
      evidence: { section: 'internal_rma', entityId, title: '', url: null, publishedAt: safeDate(row.reported_at ?? row.created_at) },
      category,
      model: readModelCode(row.product_model),
      severe: ['safety', 'critical'].includes(row.severity),
    });
    byProduct.set(key, rows);
  }
  for (const [key, rows] of byProduct) {
    const severe = rows.some((row) => row.severe);
    if (rows.length < 2 && !severe) continue;
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.category, (counts.get(row.category) ?? 0) + 1);
    candidates.push({
      dedup_key: makeDedupKey('product_upgrade', `rma:${key}`),
      rec_type: 'product_upgrade',
      priority: severe || rows.length >= 3 ? 'P0' : 'P1',
      product_line: modelProductLine(rows[0]!.model ?? key),
      target_model_or_sap: key,
      confidence_score: confidence(80 + rows.length * 4),
      signal_count: rows.length,
      evidence_json: rows.map((row) => row.evidence),
      comparison_json: { rmaCategories: Object.fromEntries(counts) },
    });
  }
  return candidates;
}

function technologyCandidates(
  upstream: StructuredInsightSignal[], local: LocalDbSnapshots,
): CandidateRecommendation[] {
  const buckets = new Map<TechnologyCode, EvidenceBucket>();
  const register = (codes: TechnologyCode[], productLine: InsightProductLine, evidence: InsightEvidenceItem) => {
    for (const code of codes) {
      const bucket = buckets.get(code) ?? { productLine, evidence: [] };
      addEvidence(bucket, evidence);
      buckets.set(code, bucket);
    }
  };
  for (const signal of upstream) {
    if (['products', 'news', 'exhibitions'].includes(signal.section)) {
      register(signal.tech_codes, signal.product_line, sourceEvidence(signal));
    }
  }
  for (const row of local.signals) {
    const evidence = localEvidence(row);
    if (evidence && row.category === 'tech_trend') {
      register(localTechnologies(row), readProductLine(row.product_line) ?? 'SHARED', evidence);
    }
  }
  const candidates: CandidateRecommendation[] = [];
  for (const [technology, bucket] of buckets) {
    const label = TECHNOLOGIES[technology].label.toLowerCase();
    const matched = local.trls.find((row) =>
      `${row.tech_name ?? ''} ${row.tech_code ?? ''} ${row.evidence_summary ?? ''}`.toLowerCase().includes(label));
    const trl = matched ? Number(matched.current_trl) : undefined;
    if (trl !== undefined && trl >= 4) continue;
    candidates.push({
      dedup_key: makeDedupKey('tech_preresearch', technology),
      rec_type: 'tech_preresearch',
      priority: bucket.evidence.length >= 2 ? 'P1' : 'P2',
      product_line: bucket.productLine,
      target_model_or_sap: readModelCode(matched?.tech_code),
      confidence_score: confidence(66 + bucket.evidence.length * 8),
      signal_count: bucket.evidence.length,
      evidence_json: bucket.evidence,
      comparison_json: { technology, trl },
    });
  }
  return candidates;
}

interface CertificateBucket extends EvidenceBucket {
  certification: CertificationCode;
  scope: string | null;
}

function applicableCertificates(bucket: CertificateBucket, local: LocalDbSnapshots) {
  const applicableCodes = new Set([bucket.scope]);
  if (bucket.scope) {
    for (const part of local.parts) {
      const codes = partCodes(part);
      if (codes.includes(bucket.scope)) for (const code of codes) applicableCodes.add(code);
    }
  }
  return local.certs.filter((cert) => {
    if (readCertification(cert.cert_type) !== bucket.certification) return false;
    const line = readProductLine(cert.product_line);
    if (line && line !== bucket.productLine && bucket.productLine !== 'SHARED') return false;
    const models = [cert.material, cert.product_name, cert.product_model];
    if (bucket.scope) return models.some((value) => {
      const code = scopedCode(value);
      return code && applicableCodes.has(code);
    });
    return models.every((value) => !value) && line === bucket.productLine && line !== 'SHARED';
  });
}

function complianceCandidates(
  upstream: StructuredInsightSignal[], local: LocalDbSnapshots, now: Date,
): CandidateRecommendation[] {
  const buckets = new Map<string, CertificateBucket>();
  const register = (codes: CertificationCode[], productLine: InsightProductLine,
    target: unknown, evidence: InsightEvidenceItem) => {
    const scope = scopedCode(target);
    for (const certification of codes) {
      const key = `${certification}:${productLine}:${scope ?? 'unspecified'}`;
      const bucket = buckets.get(key) ?? { certification, productLine, scope, evidence: [] };
      addEvidence(bucket, evidence);
      buckets.set(key, bucket);
    }
  };
  for (const signal of upstream) {
    if (signal.section === 'tenders' && signal.cert_codes_origin === 'upstream_structured') {
      register(signal.cert_codes, signal.product_line, signal.target_code, sourceEvidence(signal));
    }
  }
  const soonCutoff = now.getTime() + 90 * 86_400_000;
  const candidates: CandidateRecommendation[] = [];
  for (const [key, bucket] of buckets) {
    const matched = applicableCertificates(bucket, local);
    if (matched.some((cert) => cert.status === 'valid' &&
        (!cert.expires_at || Date.parse(safeDate(cert.expires_at) ?? '') > soonCutoff))) continue;
    const certificateExpiring = matched.some((cert) => ['expired', 'expiring_soon', 'valid'].includes(cert.status));
    candidates.push({
      dedup_key: makeDedupKey('tender_compliance', key),
      rec_type: 'tender_compliance',
      priority: CERTIFICATIONS[bucket.certification].safetyCritical || certificateExpiring ? 'P0' : 'P1',
      product_line: bucket.productLine,
      target_model_or_sap: bucket.scope,
      confidence_score: confidence(82 + bucket.evidence.length * 4),
      signal_count: bucket.evidence.length,
      evidence_json: bucket.evidence,
      comparison_json: { certification: bucket.certification, certificateExpiring },
    });
  }
  return candidates;
}

export function evaluateDeterministicRecommendations(
  upstream: StructuredInsightSignal[], local: LocalDbSnapshots, now = new Date(),
): CandidateRecommendation[] {
  const ordered = [...upstream].sort((a, b) =>
    a.section.localeCompare(b.section) || a.source_id.localeCompare(b.source_id));
  return [
    ...charterCandidates(ordered, local),
    ...productCandidates(ordered, local),
    ...technologyCandidates(ordered, local),
    ...complianceCandidates(ordered, local, now),
  ].map((candidate) => ({ ...candidate, evidence_json: projectEvidence(candidate.evidence_json) }))
    .filter((candidate) => candidate.evidence_json.length > 0);
}
