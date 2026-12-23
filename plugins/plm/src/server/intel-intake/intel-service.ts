import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  computeWeightedScore,
  INTEL_CATEGORIES,
  INTEL_PRODUCT_LINES,
  INTEL_SOURCE_CHANNELS,
  INTEL_STATUSES,
  type IntelCategory,
  type IntelProductLine,
  type IntelSignalListFilter,
  type IntelSignalListResponse,
  type IntelSignalRecord,
  type IntelSourceChannel,
  type IntelStatus,
} from '../../shared/intel-intake/index';
import {
  assertCasAffectedOne,
  assertIntelWriteAuthorized,
  buildLockTxOpts,
  buildTxOpts,
  IntelIntakeError,
  runInTransaction,
  toIsoString,
  toPlain,
  type IntelIntakeActor,
} from './errors';
import {
  assertNoIntelFormulaInjection,
  assertNoIntelPii,
  validateSafeSourceUrl,
} from './insight-adapter';

export { convertIntelSignal, syncFromInsightCenter } from './intel-convert-sync';

const ScoreIntSchema = z.number().int().min(1).max(5);

const UpsertSignalSchema = z.object({
  id: z.number().int().positive().optional(),
  signal_code: z.string().trim().min(1).max(128).optional(),
  external_uid: z.string().trim().max(255).nullable().optional(),
  source_channel: z.enum(INTEL_SOURCE_CHANNELS),
  product_line: z.enum(INTEL_PRODUCT_LINES),
  category: z.enum(INTEL_CATEGORIES),
  title: z.string().trim().min(1).max(255),
  summary: z.string().max(4000).optional().default(''),
  source_url: z.string().max(1024).nullable().optional(),
  score_strategic: ScoreIntSchema.optional().default(3),
  score_revenue: ScoreIntSchema.optional().default(3),
  score_urgency: ScoreIntSchema.optional().default(3),
  score_effort: ScoreIntSchema.optional().default(3),
  status: z.enum(INTEL_STATUSES).optional(),
  expected_lock_version: z.number().int().positive().optional(),
});

const ScoreSignalSchema = z.object({
  id: z.number().int().positive(),
  score_strategic: ScoreIntSchema,
  score_revenue: ScoreIntSchema,
  score_urgency: ScoreIntSchema,
  score_effort: ScoreIntSchema,
  status: z.enum(['new', 'triaging', 'shortlisted', 'parked']).optional(),
  expected_lock_version: z.number().int().positive(),
});

export const CONVERTED_STATUSES = new Set<IntelStatus>(['converted_req', 'converted_project']);

export function getSignalsModel(db: Database) {
  const col = db.getCollection('rd_intel_signals');
  if (!col?.model) {
    throw new IntelIntakeError('COLLECTION_NOT_READY', 500, 'rd_intel_signals 数据表尚未注册');
  }
  return col.model;
}

export function getRequirementsModel(db: Database) {
  const col = db.getCollection('rd_plm_requirements');
  if (!col?.model) {
    throw new IntelIntakeError('COLLECTION_NOT_READY', 500, 'rd_plm_requirements 需求表尚未注册');
  }
  return col.model;
}

export function mapIntelSignalRow(raw: Record<string, any>): IntelSignalRecord {
  const s = Number(raw.score_strategic ?? 3);
  const r = Number(raw.score_revenue ?? 3);
  const u = Number(raw.score_urgency ?? 3);
  const e = Number(raw.score_effort ?? 3);
  const weighted =
    raw.weighted_score !== undefined &&
    raw.weighted_score !== null &&
    Number.isFinite(Number(raw.weighted_score))
      ? Math.round(Number(raw.weighted_score) * 10) / 10
      : computeWeightedScore({
          score_strategic: s,
          score_revenue: r,
          score_urgency: u,
          score_effort: e,
        });

  return {
    id: Number(raw.id),
    signal_code: String(raw.signal_code ?? ''),
    external_uid: raw.external_uid ? String(raw.external_uid) : null,
    source_channel: (raw.source_channel ?? 'internal_idea') as IntelSourceChannel,
    product_line: (raw.product_line ?? 'SHARED') as IntelProductLine,
    category: (raw.category ?? 'customer_pain') as IntelCategory,
    title: String(raw.title ?? ''),
    summary: String(raw.summary ?? ''),
    source_url: raw.source_url ? String(raw.source_url) : null,
    score_strategic: s,
    score_revenue: r,
    score_urgency: u,
    score_effort: e,
    weighted_score: weighted,
    status: (raw.status ?? 'new') as IntelStatus,
    linked_requirement_id:
      raw.linked_requirement_id !== undefined && raw.linked_requirement_id !== null
        ? Number(raw.linked_requirement_id)
        : null,
    linked_project_id:
      raw.linked_project_id !== undefined && raw.linked_project_id !== null
        ? Number(raw.linked_project_id)
        : null,
    lock_version: Number(raw.lock_version ?? 1),
    created_by_name: String(raw.created_by_name ?? '研发工程师'),
    created_at: toIsoString(raw.created_at ?? raw.createdAt),
    updated_at: toIsoString(raw.updated_at ?? raw.updatedAt),
  };
}

export function nextSequenceCode(existingCodes: string[], prefix: string): string {
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  let maxSeq = 0;
  for (const code of existingCodes) {
    const m = re.exec(code.trim());
    if (m) {
      const n = Number.parseInt(m[1]!, 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}-${String(maxSeq + 1).padStart(3, '0')}`;
}

function assertRawPayloadSafe(rawInput: unknown, contextLabel: string): void {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new IntelIntakeError('INVALID_INPUT', 400, `${contextLabel}请求体必须为 JSON 对象`);
  }
  const obj = rawInput as Record<string, unknown>;
  assertNoIntelFormulaInjection([], [obj], contextLabel);
  assertNoIntelPii([], [obj], contextLabel);
}

export async function listIntelSignals(
  db: Database,
  filter: IntelSignalListFilter = {},
): Promise<IntelSignalListResponse> {
  const model = getSignalsModel(db);
  const rawRows = await model.findAll({
    order: [
      ['weighted_score', 'DESC'],
      ['id', 'DESC'],
    ],
  });

  const allMapped = rawRows.map((r) => mapIntelSignalRow(toPlain(r)));

  const countsByStatus: Record<IntelStatus, number> = {
    new: 0,
    triaging: 0,
    shortlisted: 0,
    converted_req: 0,
    converted_project: 0,
    parked: 0,
  };
  const countsByProductLine: Record<IntelProductLine, number> = {
    EL: 0,
    IM: 0,
    DA: 0,
    SHARED: 0,
  };

  for (const item of allMapped) {
    if (item.status in countsByStatus) countsByStatus[item.status] += 1;
    if (item.product_line in countsByProductLine) countsByProductLine[item.product_line] += 1;
  }

  const q = (filter.q ?? '').trim().toLowerCase();
  const filtered = allMapped
    .filter((item) => {
      if (filter.product_line && filter.product_line !== 'ALL' && item.product_line !== filter.product_line) {
        return false;
      }
      if (
        filter.source_channel &&
        filter.source_channel !== 'ALL' &&
        item.source_channel !== filter.source_channel
      ) {
        return false;
      }
      if (filter.category && filter.category !== 'ALL' && item.category !== filter.category) {
        return false;
      }
      if (filter.status && filter.status !== 'ALL' && item.status !== filter.status) {
        return false;
      }
      if (q) {
        const hit =
          item.signal_code.toLowerCase().includes(q) ||
          item.title.toLowerCase().includes(q) ||
          item.summary.toLowerCase().includes(q) ||
          (item.external_uid ?? '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    })
    .sort((a, b) => b.weighted_score - a.weighted_score || b.id - a.id);

  const total = filtered.length;
  const pageSize = Math.min(Math.max(Number(filter.pageSize ?? 50) || 50, 1), 200);
  const page = Math.max(Number(filter.page ?? 1) || 1, 1);
  const start = (page - 1) * pageSize;
  const rows = filtered.slice(start, start + pageSize);
  const avgWeightedScore =
    total > 0
      ? Math.round((filtered.reduce((acc, r) => acc + r.weighted_score, 0) / total) * 10) / 10
      : 0;

  return {
    rows,
    total,
    page,
    pageSize,
    avgWeightedScore,
    countsByStatus,
    countsByProductLine,
  };
}

export async function upsertIntelSignal(
  db: Database,
  rawInput: unknown,
  actor: IntelIntakeActor,
): Promise<IntelSignalRecord> {
  assertIntelWriteAuthorized(actor, '录入/编辑情报与创意');
  assertRawPayloadSafe(rawInput, '情报录入');

  const parsed = UpsertSignalSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IntelIntakeError('INVALID_INTEL_INPUT', 400, '情报/创意参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const safeUrl = validateSafeSourceUrl(data.source_url);
  const weightedScore = computeWeightedScore({
    score_strategic: data.score_strategic,
    score_revenue: data.score_revenue,
    score_urgency: data.score_urgency,
    score_effort: data.score_effort,
  });

  const model = getSignalsModel(db);

  return runInTransaction(db, async (tx) => {
    const now = new Date();
    if (data.id !== undefined) {
      const existing = await model.findOne({ where: { id: data.id }, ...buildLockTxOpts(tx) });
      if (!existing) {
        throw new IntelIntakeError('INTEL_NOT_FOUND', 404, `未找到情报记录 #${data.id}`);
      }
      const plain = toPlain(existing);
      const currentLock = Number(plain.lock_version ?? 1);
      const expectedLock = data.expected_lock_version ?? currentLock;
      if (expectedLock !== currentLock) {
        throw new IntelIntakeError(
          'OPTIMISTIC_LOCK_CONFLICT',
          409,
          `情报 ${plain.signal_code} 已被并发修改，请刷新后重试`,
          { expectedLockVersion: expectedLock, actualLockVersion: currentLock },
        );
      }
      const currentStatus = String(plain.status ?? 'new') as IntelStatus;
      const nextStatus: IntelStatus = data.status ?? currentStatus;
      if (CONVERTED_STATUSES.has(currentStatus) && nextStatus !== currentStatus) {
        throw new IntelIntakeError(
          'INTEL_ALREADY_CONVERTED',
          409,
          `情报 ${plain.signal_code} 已完成转化，禁止回退流转状态`,
        );
      }
      if (!CONVERTED_STATUSES.has(currentStatus) && CONVERTED_STATUSES.has(nextStatus)) {
        throw new IntelIntakeError(
          'USE_CONVERT_ACTION',
          409,
          '请通过一键转化接口（intelSignalConvert）执行转需求或转立项池',
        );
      }

      const updateRes = await model.update(
        {
          source_channel: data.source_channel,
          product_line: data.product_line,
          category: data.category,
          title: data.title,
          summary: data.summary.trim(),
          source_url: safeUrl,
          score_strategic: data.score_strategic,
          score_revenue: data.score_revenue,
          score_urgency: data.score_urgency,
          score_effort: data.score_effort,
          weighted_score: weightedScore,
          status: nextStatus,
          lock_version: currentLock + 1,
          updated_at: now,
        },
        { where: { id: data.id, lock_version: currentLock }, ...buildTxOpts(tx) },
      );
      assertCasAffectedOne(updateRes, `情报 ${plain.signal_code}`, currentLock);
      const updated = await model.findOne({ where: { id: data.id }, ...buildTxOpts(tx) });
      return mapIntelSignalRow(toPlain(updated));
    }

    const initialStatus: IntelStatus = data.status ?? 'new';
    if (CONVERTED_STATUSES.has(initialStatus)) {
      throw new IntelIntakeError(
        'USE_CONVERT_ACTION',
        409,
        '新录入情报不可直接设为已转化状态，请先保存后再执行一键转化',
      );
    }

    const allExisting = await model.findAll(buildTxOpts(tx));
    const existingCodes = allExisting.map((r) => String(toPlain(r).signal_code ?? ''));
    const signalCode = data.signal_code || nextSequenceCode(existingCodes, 'INT');

    const created = await model.create(
      {
        signal_code: signalCode,
        external_uid: data.external_uid || null,
        source_channel: data.source_channel,
        product_line: data.product_line,
        category: data.category,
        title: data.title,
        summary: data.summary.trim(),
        source_url: safeUrl,
        score_strategic: data.score_strategic,
        score_revenue: data.score_revenue,
        score_urgency: data.score_urgency,
        score_effort: data.score_effort,
        weighted_score: weightedScore,
        status: initialStatus,
        linked_requirement_id: null,
        linked_project_id: null,
        lock_version: 1,
        created_by_name: actor.name,
        created_at: now,
        updated_at: now,
      },
      buildTxOpts(tx),
    );
    return mapIntelSignalRow(toPlain(created));
  });
}

export async function scoreIntelSignal(
  db: Database,
  rawInput: unknown,
  actor: IntelIntakeActor,
): Promise<IntelSignalRecord> {
  assertIntelWriteAuthorized(actor, '情报价值评分卡打分');

  const parsed = ScoreSignalSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IntelIntakeError(
      'INVALID_SCORE_INPUT',
      400,
      '价值评分参数无效（各维度须为 1..5 整数）',
      { issues: parsed.error.issues.slice(0, 8) },
    );
  }
  const data = parsed.data;
  const weightedScore = computeWeightedScore({
    score_strategic: data.score_strategic,
    score_revenue: data.score_revenue,
    score_urgency: data.score_urgency,
    score_effort: data.score_effort,
  });

  const model = getSignalsModel(db);

  return runInTransaction(db, async (tx) => {
    const existing = await model.findOne({ where: { id: data.id }, ...buildLockTxOpts(tx) });
    if (!existing) {
      throw new IntelIntakeError('INTEL_NOT_FOUND', 404, `未找到情报记录 #${data.id}`);
    }
    const plain = toPlain(existing);
    const currentLock = Number(plain.lock_version ?? 1);
    if (data.expected_lock_version !== currentLock) {
      throw new IntelIntakeError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `情报 ${plain.signal_code} 评分已被并发更新，请刷新后重试`,
        { expectedLockVersion: data.expected_lock_version, actualLockVersion: currentLock },
      );
    }

    const currentStatus = String(plain.status ?? 'new') as IntelStatus;
    let nextStatus: IntelStatus = currentStatus;
    if (CONVERTED_STATUSES.has(currentStatus)) {
      if (data.status && data.status !== currentStatus) {
        throw new IntelIntakeError(
          'INTEL_ALREADY_CONVERTED',
          409,
          `情报 ${plain.signal_code} 已完成转化，不可变更流转状态`,
        );
      }
    } else if (data.status) {
      nextStatus = data.status;
    } else if (currentStatus === 'new') {
      nextStatus = weightedScore >= 75 ? 'shortlisted' : 'triaging';
    }

    const updateRes = await model.update(
      {
        score_strategic: data.score_strategic,
        score_revenue: data.score_revenue,
        score_urgency: data.score_urgency,
        score_effort: data.score_effort,
        weighted_score: weightedScore,
        status: nextStatus,
        lock_version: currentLock + 1,
        updated_at: new Date(),
      },
      { where: { id: data.id, lock_version: currentLock }, ...buildTxOpts(tx) },
    );
    assertCasAffectedOne(updateRes, `情报 ${plain.signal_code}`, currentLock);
    const updated = await model.findOne({ where: { id: data.id }, ...buildTxOpts(tx) });
    return mapIntelSignalRow(toPlain(updated));
  });
}
