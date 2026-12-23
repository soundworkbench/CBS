import { isDeepStrictEqual } from 'node:util';
import type { Database } from '@nocobase/database';
import {
  INSIGHT_REC_PRIORITIES,
  INSIGHT_REC_STATUSES,
  INSIGHT_REC_TYPES,
  type InsightRecGenerateInput,
  type InsightRecGenerateResponse,
  type InsightRecListFilter,
  type InsightRecListResponse,
  type InsightRecommendationRecord,
  type InsightRecPriority,
  type InsightRecStatsResponse,
  type InsightRecStatus,
  type InsightRecType,
} from '../../shared/insight-actions/index';
import {
  fetchInsightDataBundle,
  upsertSyncWatermark,
  type DataApiClientDeps,
} from './data-api-client';
import {
  assertCasAffectedOne,
  assertInsightWriteAuthorized,
  buildLockTxOpts,
  buildTxOpts,
  InsightActionsError,
  runInTransactionWithUniqueRetry,
  toPlainRow,
  type InsightActionsActor,
} from './errors';
import {
  effectiveRecommendationStatus,
  mapRecommendationRow,
  projectEvidence,
  projectRecommendationContent,
} from './recommendation-projection';
import {
  evaluateDeterministicRecommendations,
  makeDedupKey,
  type CandidateRecommendation,
  type LocalDbSnapshots,
} from './rules';

export {
  evaluateDeterministicRecommendations,
  makeDedupKey,
  type CandidateRecommendation,
  type LocalDbSnapshots,
};

export { mapRecommendationRow };

const scanQueue = new WeakMap<Database, Promise<void>>();

async function runSerializedScan<T>(db: Database, scan: (tx: unknown) => Promise<T>): Promise<T> {
  const previous = scanQueue.get(db) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  scanQueue.set(db, current);
  await previous;
  try {
    return await runInTransactionWithUniqueRetry(db, async (tx) => {
      if (db.sequelize.getDialect() === 'postgres') {
        await db.sequelize.query('SELECT pg_advisory_xact_lock(173281945, 1)', buildTxOpts(tx));
      }
      return scan(tx);
    });
  } finally {
    release();
    if (scanQueue.get(db) === current) scanQueue.delete(db);
  }
}

const localFields = {
  rd_intel_signals: ['id', 'signal_code', 'created_at', 'title', 'summary', 'weighted_score', 'status',
    'category', 'scenario', 'application', 'industry', 'product_line'],
  rd_plm_parts: ['sap_code', 'model', 'name', 'product_type', 'spec', 'category'],
  rd_projects: ['name', 'line_name', 'status'],
  rd_rma_feedbacks: ['id', 'product_sap_code', 'status', 'root_cause_category', 'reported_at',
    'created_at', 'product_model', 'severity'],
  rd_plm_compliance_certs: ['cert_type', 'product_line', 'material', 'product_name', 'product_model', 'status', 'expires_at'],
  rd_tech_trl_assessments: ['tech_name', 'tech_code', 'evidence_summary', 'current_trl'],
  rd_plm_part_params: ['sap_code', 'param_key', 'raw_display_value'],
};

async function readLocalRows(db: Database, collectionName: keyof typeof localFields, tx: unknown): Promise<Array<Record<string, any>>> {
  const col = db.getCollection(collectionName);
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  const fields = localFields[collectionName];
  const modelFields = col.model.rawAttributes;
  const attributes = modelFields ? fields.filter(key => Object.hasOwn(modelFields, key)) : fields;
  const rows = await col.model.findAll({ order: [['id', 'ASC']], raw: true, attributes, ...buildTxOpts(tx) });
  return rows.map(toPlainRow);
}

function nextRecCode(existingCodes: string[]): string {
  let maxNum = 0;
  for (const code of existingCodes) {
    const m = /^REC-(\d+)$/i.exec(code.trim());
    if (m) {
      const n = Number.parseInt(m[1]!, 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `REC-${String(maxNum + 1).padStart(3, '0')}`;
}

export async function generateRecommendations(
  db: Database,
  input: InsightRecGenerateInput = {},
  actor: InsightActionsActor,
  deps: DataApiClientDeps = {},
): Promise<InsightRecGenerateResponse> {
  assertInsightWriteAuthorized(actor, '扫描生成洞察行动建议');
  const recCol = db.getCollection('rd_insight_recommendations');
  if (!recCol?.model) {
    throw new InsightActionsError('COLLECTION_NOT_READY', 500, 'rd_insight_recommendations 表尚未注册');
  }

  return runSerializedScan(db, async (tx) => {
    const fetched = await fetchInsightDataBundle(db, input, deps, tx);
    const [signals, parts, projects, rmas, certs, trls, params] = await Promise.all([
      readLocalRows(db, 'rd_intel_signals', tx),
      readLocalRows(db, 'rd_plm_parts', tx),
      readLocalRows(db, 'rd_projects', tx),
      readLocalRows(db, 'rd_rma_feedbacks', tx),
      readLocalRows(db, 'rd_plm_compliance_certs', tx),
      readLocalRows(db, 'rd_tech_trl_assessments', tx),
      readLocalRows(db, 'rd_plm_part_params', tx),
    ]);
    const now = new Date();
    const candidates = evaluateDeterministicRecommendations(
      fetched.data,
      { signals, parts, projects, rmas, certs, trls, params },
      now,
    );
    const existingRows = (await recCol.model.findAll({
      raw: true, attributes: ['id', 'rec_code', 'dedup_key', 'rec_type', 'evidence_json'], ...buildTxOpts(tx),
    })).map(toPlainRow);
    const existingCodes = existingRows.map((row) => String(row.rec_code));
    const byDedup = new Map(existingRows.map((row) => [legacyDedupKey(row.dedup_key), row]));
    const legacyBySource = new Map(existingRows.flatMap((row) => {
      if (row.rec_type !== 'product_upgrade') return [];
      return projectEvidence(row.evidence_json)
        .filter((evidence) => evidence.section === 'products')
        .map((evidence) => [evidence.entityId, row] as const);
    }));
    let created = 0;
    let updated = 0;
    let skipped = 0;
    let reopened = 0;
    const recommendations: InsightRecommendationRecord[] = [];

    for (const candidate of candidates) {
      const source = candidate.evidence_json[0];
      const legacyProduct = candidate.rec_type === 'product_upgrade' && source?.section === 'products'
        ? legacyBySource.get(source.entityId)
        : undefined;
      const match = byDedup.get(candidate.dedup_key) ?? legacyProduct;
      const row = match && await recCol.model.findOne({ where: { id: match.id }, ...buildLockTxOpts(tx) });
      const { content } = projectRecommendationContent({ ...candidate });
      if (row) {
        const existing = toPlainRow(row);
        const status = effectiveRecommendationStatus(existing, now);
        const expired = status === 'open' && existing.status === 'snoozed';
        const unchanged = Object.entries(content).every(([key, value]) => isDeepStrictEqual(existing[key], value));
        if (status !== 'open' || (unchanged && !expired)) {
          recommendations.push(mapRecommendationRow(existing, now));
          skipped += 1;
          continue;
        }
        const version = Number(existing.lock_version);
        const patch = {
          ...content,
          status: 'open',
          snooze_until: null,
          lock_version: version + 1,
          updated_at: now,
        };
        const result = await recCol.model.update(patch, {
          where: { id: existing.id, lock_version: version },
          ...buildTxOpts(tx),
        });
        assertCasAffectedOne(result, '建议卡', version);
        recommendations.push(mapRecommendationRow({ ...existing, ...patch }, now));
        if (expired) reopened += 1;
        else updated += 1;
        continue;
      }

      const recCode = nextRecCode(existingCodes);
      existingCodes.push(recCode);
      const inserted = await recCol.model.create({
        ...content,
        rec_code: recCode,
        dedup_key: candidate.dedup_key,
        rec_type: candidate.rec_type,
        status: 'open',
        lock_version: 1,
        created_at: now,
        updated_at: now,
      }, buildTxOpts(tx));
      const plain = toPlainRow(inserted);
      byDedup.set(candidate.dedup_key, plain);
      recommendations.push(mapRecommendationRow(plain, now));
      created += 1;
    }

    // The same transaction commits cards and checkpoints, including terminal null cursors.
    for (const watermark of fetched.watermarks) await upsertSyncWatermark(db, watermark, tx);
    return {
      configured: fetched.configured,
      mode: fetched.mode,
      endpoint_host: fetched.endpointHost,
      created,
      updated,
      skipped,
      reopened,
      totalGenerated: recommendations.length,
      recommendations,
      message: `${fetched.message}；本次扫描生成 ${recommendations.length} 条建议（新增 ${created}、刷新 ${updated}、到期重开 ${reopened}、跳过 ${skipped}）`,
    };
  });
}

function legacyDedupKey(value: unknown): string {
  const match = typeof value === 'string' && /^([^:]+):(?:.*:)?([a-f0-9]{16})$/.exec(value);
  return match ? `${match[1]}:${match[2]}` : '';
}

const PRIO_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2 };

export async function listRecommendations(
  db: Database,
  filter: InsightRecListFilter = {},
): Promise<InsightRecListResponse> {
  const recCol = db.getCollection('rd_insight_recommendations');
  if (!recCol?.model) {
    throw new InsightActionsError('COLLECTION_NOT_READY', 500, 'rd_insight_recommendations 表尚未注册');
  }

  const now = new Date();
  const fields = ['id', 'rec_code', 'dedup_key', 'rec_type', 'priority', 'product_line', 'target_model_or_sap',
    'confidence_score', 'signal_count', 'evidence_json', 'comparison_json', 'status', 'snooze_until', 'decision_reason',
    'converted_target_type', 'converted_target_id', 'converted_target_code', 'lock_version', 'decided_by_name',
    'created_at', 'updated_at', 'createdAt', 'updatedAt'];
  const modelFields = recCol.model.rawAttributes;
  const allRows = (await recCol.model.findAll({
    raw: true, attributes: modelFields ? fields.filter(key => Object.hasOwn(modelFields, key)) : fields,
  })).map((r) => mapRecommendationRow(toPlainRow(r), now));
  const countsByType: Record<InsightRecType, number> = {
    new_charter: 0,
    product_upgrade: 0,
    tech_preresearch: 0,
    tender_compliance: 0,
  };
  const countsByStatus: Record<InsightRecStatus, number> = {
    open: 0,
    adopted: 0,
    snoozed: 0,
    dismissed: 0,
  };
  for (const row of allRows) {
    if (INSIGHT_REC_TYPES.includes(row.rec_type)) countsByType[row.rec_type] += 1;
    if (INSIGHT_REC_STATUSES.includes(row.status)) countsByStatus[row.status] += 1;
  }

  let filtered = allRows;
  if (filter.rec_type && filter.rec_type !== 'ALL') filtered = filtered.filter((r) => r.rec_type === filter.rec_type);
  if (filter.status && filter.status !== 'ALL') filtered = filtered.filter((r) => r.status === filter.status);
  if (filter.priority && filter.priority !== 'ALL') filtered = filtered.filter((r) => r.priority === filter.priority);
  if (filter.product_line && filter.product_line !== 'ALL') {
    filtered = filtered.filter((r) => r.product_line === filter.product_line);
  }
  if (filter.q && filter.q.trim()) {
    const q = filter.q.trim().toLowerCase();
    filtered = filtered.filter((r) =>
      `${r.rec_code} ${r.title} ${r.rationale} ${r.recommended_action} ${r.target_model_or_sap ?? ''}`
        .toLowerCase()
        .includes(q),
    );
  }

  filtered.sort((a, b) => {
    const pDiff = (PRIO_RANK[a.priority] ?? 9) - (PRIO_RANK[b.priority] ?? 9);
    if (pDiff !== 0) return pDiff;
    if (b.confidence_score !== a.confidence_score) return b.confidence_score - a.confidence_score;
    return b.id - a.id;
  });

  const page = Math.max(1, Math.floor(filter.page ?? 1));
  const pageSize = Math.max(1, Math.min(100, Math.floor(filter.pageSize ?? 50)));
  const start = (page - 1) * pageSize;

  return {
    rows: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize,
    countsByType,
    countsByStatus,
  };
}

export async function getRecommendationStats(db: Database): Promise<InsightRecStatsResponse> {
  const recCol = db.getCollection('rd_insight_recommendations');
  if (!recCol?.model) {
    throw new InsightActionsError('COLLECTION_NOT_READY', 500, 'rd_insight_recommendations 表尚未注册');
  }
  const now = new Date();
  const allRows = (await recCol.model.findAll({
    raw: true, attributes: ['rec_type', 'priority', 'status', 'snooze_until'],
  })).map((row) => {
    const raw = toPlainRow(row);
    return {
      rec_type: INSIGHT_REC_TYPES.find(type => type === raw.rec_type) ?? 'new_charter',
      priority: INSIGHT_REC_PRIORITIES.find(priority => priority === raw.priority) ?? 'P1',
      status: effectiveRecommendationStatus(raw, now),
    };
  });
  const countsByType: Record<InsightRecType, number> = {
    new_charter: 0,
    product_upgrade: 0,
    tech_preresearch: 0,
    tender_compliance: 0,
  };
  const countsByStatus: Record<InsightRecStatus, number> = {
    open: 0,
    adopted: 0,
    snoozed: 0,
    dismissed: 0,
  };
  const countsByPriority: Record<InsightRecPriority, number> = { P0: 0, P1: 0, P2: 0 };
  let p0OpenCount = 0;

  for (const r of allRows) {
    if (INSIGHT_REC_TYPES.includes(r.rec_type)) countsByType[r.rec_type] += 1;
    if (INSIGHT_REC_STATUSES.includes(r.status)) countsByStatus[r.status] += 1;
    if (INSIGHT_REC_PRIORITIES.includes(r.priority)) countsByPriority[r.priority] += 1;
    if (r.status === 'open' && r.priority === 'P0') p0OpenCount += 1;
  }

  const decidedTotal = countsByStatus.adopted + countsByStatus.dismissed;
  const adoptionRatePct =
    decidedTotal > 0 ? Math.round((countsByStatus.adopted / decidedTotal) * 1000) / 10 : 0;

  return {
    total: allRows.length,
    openCount: countsByStatus.open,
    adoptedCount: countsByStatus.adopted,
    snoozedCount: countsByStatus.snoozed,
    dismissedCount: countsByStatus.dismissed,
    p0OpenCount,
    adoptionRatePct,
    countsByType,
    countsByStatus,
    countsByPriority,
  };
}
