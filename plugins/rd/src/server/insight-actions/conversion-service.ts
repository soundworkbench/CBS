import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  INSIGHT_CONVERT_TARGET_TYPES,
  INSIGHT_PRODUCT_LINES,
  INSIGHT_REC_DEFAULT_TARGET,
  type InsightConvertTargetType,
  type InsightProductLine,
  type InsightRecAdoptConvertResponse,
  type InsightRecommendationRecord,
} from '../../shared/insight-actions/index';
import { assertNoFormulaInjection, hasPayloadPii, safeBusinessId } from './payload-guards';
import {
  assertCasAffectedOne,
  assertInsightWriteAuthorized,
  buildLockTxOpts,
  buildTxOpts,
  InsightActionsError,
  runInTransaction,
  runInTransactionWithUniqueRetry,
  resolveCanonicalRoleTitle,
  toPlainRow,
  type InsightActionsActor,
} from './errors';
import { mapRecommendationRow, projectDecisionReason } from './recommendation-projection';
import { createConvertedTargetRecord, requireCollectionModel } from './target-creators';

const businessCode = (max: number) => z.string().trim().max(max)
  .refine((code) => safeBusinessId(code, max) !== null, '业务编号格式无效');

const AdoptConvertSchema = z.object({
  id: z.number().int().positive(),
  expected_lock_version: z.number().int().positive(),
  target_type: z.enum(INSIGHT_CONVERT_TARGET_TYPES).optional(),
  project_id: z.union([businessCode(120), z.number().int().positive().safe()]).nullable().optional(),
  project_code: businessCode(64).optional(),
  product_line: z.enum(INSIGHT_PRODUCT_LINES).optional(),
  product_id: businessCode(120).optional(),
  tech_domain: z
    .enum(['signal', 'imaging', 'daq_sensor', 'embedded_ai', 'ex_safety'])
    .optional(),
  decision_reason: z.string().trim().max(1000).optional(),
  note: z.string().trim().max(1000).optional(),
});

const SnoozeSchema = z.object({
  id: z.number().int().positive(),
  expected_lock_version: z.number().int().positive(),
  days: z.number().int().min(1).max(180).optional(),
  decision_reason: z.string().trim().max(1000).optional(),
});

const DismissSchema = z.object({
  id: z.number().int().positive(),
  expected_lock_version: z.number().int().positive(),
  decision_reason: z.string().trim().min(2, '忽略建议必须填写至少 2 字的原因说明').max(1000),
});

const ReopenSchema = z.object({
  id: z.number().int().positive(),
  expected_lock_version: z.number().int().positive(),
  decision_reason: z.string().trim().max(1000).optional(),
});

function assertCleanDecisionPayload(raw: unknown, label: string): void {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new InsightActionsError('INVALID_INPUT', 400, `${label}参数必须为 JSON 对象`);
  }
  if (hasPayloadPii(raw)) {
    throw new InsightActionsError('PII_VIOLATION_BLOCKED', 400, `${label}拦截个人隐私信息`);
  }
  assertNoFormulaInjection(raw, label);
}

function decisionAudit(actor: InsightActionsActor) {
  return {
    decided_by_user_id: safeBusinessId(actor.numericUserId),
    decided_by_name: resolveCanonicalRoleTitle(actor.roles),
  };
}

/**
 * Atomically adopts a recommendation and creates its downstream IPD/PLM target record
 * within a single DB transaction with row lock + CAS `lock_version` protection.
 */
export async function adoptAndConvertRecommendation(
  db: Database,
  rawInput: unknown,
  actor: InsightActionsActor,
): Promise<InsightRecAdoptConvertResponse> {
  assertInsightWriteAuthorized(actor, '采纳并一键转化研发建议');
  assertCleanDecisionPayload(rawInput, '采纳转化');

  const parsed = AdoptConvertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new InsightActionsError('INVALID_CONVERT_INPUT', 400, '采纳转化参数无效');
  }
  const input = parsed.data;
  const recModel = requireCollectionModel(db, 'rd_insight_recommendations');

  return runInTransactionWithUniqueRetry(db, async (tx) => {
    const existing = await recModel.findOne({
      where: { id: input.id },
      ...buildLockTxOpts(tx),
    });
    if (!existing) {
      throw new InsightActionsError('REC_NOT_FOUND', 404, `未找到研发建议卡 #${input.id}`);
    }
    const rec = mapRecommendationRow(toPlainRow(existing));

    if (
      rec.status === 'adopted' ||
      rec.converted_target_id !== null ||
      rec.converted_target_type !== null
    ) {
      throw new InsightActionsError(
        'REC_ALREADY_ADOPTED',
        409,
        `建议卡 ${rec.rec_code} 已完成采纳转化（${rec.converted_target_code ?? rec.converted_target_type ?? ''}），禁止重复建单`,
        {
          id: rec.id,
          status: rec.status,
          converted_target_type: rec.converted_target_type,
          converted_target_id: rec.converted_target_id,
          converted_target_code: rec.converted_target_code,
        },
      );
    }

    if (rec.status === 'dismissed') {
      throw new InsightActionsError(
        'INVALID_STATUS_TRANSITION',
        409,
        `建议卡 ${rec.rec_code} 当前为已忽略状态，请先重新打开后再采纳转化`,
      );
    }

    if (input.expected_lock_version !== rec.lock_version) {
      throw new InsightActionsError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `建议卡 ${rec.rec_code} 已被其他成员并发更新，请刷新后重试`,
        { expectedLockVersion: input.expected_lock_version, actualLockVersion: rec.lock_version },
      );
    }

    const expectedTarget = INSIGHT_REC_DEFAULT_TARGET[rec.rec_type];
    const targetType: InsightConvertTargetType = input.target_type ?? expectedTarget;
    if (targetType !== expectedTarget) {
      throw new InsightActionsError(
        'INVALID_TARGET_TYPE',
        400,
        `建议类型 ${rec.rec_type} 应转化为 ${expectedTarget}，不支持直接转化为 ${targetType}`,
      );
    }

    const now = new Date();
    const productLine: InsightProductLine = input.product_line ?? rec.product_line;
    const { targetId, targetCode, targetRecord } = await createConvertedTargetRecord(db, tx, {
      targetType,
      rec,
      productLine,
      project_id: input.project_id,
      project_code: input.project_code,
      product_id: input.product_id,
      tech_domain: input.tech_domain,
      actor,
      now,
    });

    const decisionReason = projectDecisionReason(input.decision_reason) ?? '已采纳并一键转化';

    const updRes = await recModel.update(
      {
        status: 'adopted',
        snooze_until: null,
        decision_reason: decisionReason,
        converted_target_type: targetType,
        converted_target_id: targetId,
        converted_target_code: targetCode,
        ...decisionAudit(actor),
        lock_version: rec.lock_version + 1,
        updated_at: now,
      },
      {
        where: { id: rec.id, lock_version: rec.lock_version, status: toPlainRow(existing).status },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(updRes, `建议卡 ${rec.rec_code}`, rec.lock_version);

    const refreshed = await recModel.findOne({ where: { id: rec.id }, ...buildTxOpts(tx) });
    return {
      recommendation: mapRecommendationRow(toPlainRow(refreshed)),
      target_type: targetType,
      target_id: targetId,
      target_code: targetCode,
      target_record: targetRecord,
    };
  });
}

export async function snoozeRecommendation(
  db: Database,
  rawInput: unknown,
  actor: InsightActionsActor,
): Promise<InsightRecommendationRecord> {
  assertInsightWriteAuthorized(actor, '暂缓研发建议');
  assertCleanDecisionPayload(rawInput, '暂缓建议');

  const parsed = SnoozeSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new InsightActionsError('INVALID_SNOOZE_INPUT', 400, '暂缓参数无效');
  }
  const input = parsed.data;
  const days = input.days ?? 30;
  const recModel = requireCollectionModel(db, 'rd_insight_recommendations');

  return runInTransaction(db, async (tx) => {
    const existing = await recModel.findOne({ where: { id: input.id }, ...buildLockTxOpts(tx) });
    if (!existing) {
      throw new InsightActionsError('REC_NOT_FOUND', 404, `未找到研发建议卡 #${input.id}`);
    }
    const rec = mapRecommendationRow(toPlainRow(existing));
    if (rec.status === 'adopted') {
      throw new InsightActionsError(
        'REC_ALREADY_ADOPTED',
        409,
        `建议卡 ${rec.rec_code} 已采纳闭环，无法暂缓`,
      );
    }
    if (rec.status === 'dismissed') {
      throw new InsightActionsError(
        'INVALID_STATUS_TRANSITION', 409, '建议卡已忽略，请先重新打开后再暂缓',
      );
    }
    if (input.expected_lock_version !== rec.lock_version) {
      throw new InsightActionsError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `建议卡 ${rec.rec_code} 已被并发修改，请刷新后重试`,
        { expectedLockVersion: input.expected_lock_version, actualLockVersion: rec.lock_version },
      );
    }

    const now = new Date();
    const snoozeUntil = new Date(now.getTime() + days * 86_400_000);
    const updRes = await recModel.update(
      {
        status: 'snoozed',
        snooze_until: snoozeUntil,
        decision_reason: projectDecisionReason(input.decision_reason) ?? `暂缓 ${days} 天复审`,
        ...decisionAudit(actor),
        lock_version: rec.lock_version + 1,
        updated_at: now,
      },
      { where: { id: rec.id, lock_version: rec.lock_version }, ...buildTxOpts(tx) },
    );
    assertCasAffectedOne(updRes, `建议卡 ${rec.rec_code}`, rec.lock_version);
    const refreshed = await recModel.findOne({ where: { id: rec.id }, ...buildTxOpts(tx) });
    return mapRecommendationRow(toPlainRow(refreshed));
  });
}

export async function dismissRecommendation(
  db: Database,
  rawInput: unknown,
  actor: InsightActionsActor,
): Promise<InsightRecommendationRecord> {
  assertInsightWriteAuthorized(actor, '忽略研发建议');
  assertCleanDecisionPayload(rawInput, '忽略建议');

  const parsed = DismissSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new InsightActionsError(
      'DISMISS_REASON_REQUIRED',
      400,
      '忽略建议必须填写有效原因',
    );
  }
  const input = parsed.data;
  const recModel = requireCollectionModel(db, 'rd_insight_recommendations');

  return runInTransaction(db, async (tx) => {
    const existing = await recModel.findOne({ where: { id: input.id }, ...buildLockTxOpts(tx) });
    if (!existing) {
      throw new InsightActionsError('REC_NOT_FOUND', 404, `未找到研发建议卡 #${input.id}`);
    }
    const rec = mapRecommendationRow(toPlainRow(existing));
    if (rec.status === 'adopted') {
      throw new InsightActionsError(
        'REC_ALREADY_ADOPTED',
        409,
        `建议卡 ${rec.rec_code} 已采纳闭环，无法忽略`,
      );
    }
    if (input.expected_lock_version !== rec.lock_version) {
      throw new InsightActionsError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `建议卡 ${rec.rec_code} 已被并发修改，请刷新后重试`,
        { expectedLockVersion: input.expected_lock_version, actualLockVersion: rec.lock_version },
      );
    }

    const now = new Date();
    const updRes = await recModel.update(
      {
        status: 'dismissed',
        snooze_until: null,
        decision_reason: projectDecisionReason(input.decision_reason) ?? '已忽略，待后续评估',
        ...decisionAudit(actor),
        lock_version: rec.lock_version + 1,
        updated_at: now,
      },
      { where: { id: rec.id, lock_version: rec.lock_version }, ...buildTxOpts(tx) },
    );
    assertCasAffectedOne(updRes, `建议卡 ${rec.rec_code}`, rec.lock_version);
    const refreshed = await recModel.findOne({ where: { id: rec.id }, ...buildTxOpts(tx) });
    return mapRecommendationRow(toPlainRow(refreshed));
  });
}

export async function reopenRecommendation(
  db: Database,
  rawInput: unknown,
  actor: InsightActionsActor,
): Promise<InsightRecommendationRecord> {
  assertInsightWriteAuthorized(actor, '重新打开研发建议');
  assertCleanDecisionPayload(rawInput, '重新打开建议');

  const parsed = ReopenSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new InsightActionsError('INVALID_REOPEN_INPUT', 400, '重新打开参数无效');
  }
  const input = parsed.data;
  const recModel = requireCollectionModel(db, 'rd_insight_recommendations');

  return runInTransaction(db, async (tx) => {
    const existing = await recModel.findOne({ where: { id: input.id }, ...buildLockTxOpts(tx) });
    if (!existing) {
      throw new InsightActionsError('REC_NOT_FOUND', 404, `未找到研发建议卡 #${input.id}`);
    }
    const rec = mapRecommendationRow(toPlainRow(existing));
    if (rec.status === 'adopted') {
      throw new InsightActionsError(
        'REC_ALREADY_ADOPTED',
        409,
        `建议卡 ${rec.rec_code} 已采纳闭环，不可重新打开`,
      );
    }
    if (rec.status === 'open') {
      throw new InsightActionsError(
        'ALREADY_OPEN',
        409,
        `建议卡 ${rec.rec_code} 当前已处于待决策状态`,
      );
    }
    if (input.expected_lock_version !== rec.lock_version) {
      throw new InsightActionsError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `建议卡 ${rec.rec_code} 已被并发修改，请刷新后重试`,
        { expectedLockVersion: input.expected_lock_version, actualLockVersion: rec.lock_version },
      );
    }

    const now = new Date();
    const updRes = await recModel.update(
      {
        status: 'open',
        snooze_until: null,
        decision_reason: projectDecisionReason(input.decision_reason) ?? '人工重新打开进入待决策队列',
        ...decisionAudit(actor),
        lock_version: rec.lock_version + 1,
        updated_at: now,
      },
      { where: { id: rec.id, lock_version: rec.lock_version }, ...buildTxOpts(tx) },
    );
    assertCasAffectedOne(updRes, `建议卡 ${rec.rec_code}`, rec.lock_version);
    const refreshed = await recModel.findOne({ where: { id: rec.id }, ...buildTxOpts(tx) });
    return mapRecommendationRow(toPlainRow(refreshed));
  });
}
