import type { Database } from '@nocobase/database';
import type { BomSubstituteRecord } from '../../shared/bom-substitute/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  filterDomainEdgesForCycleCheck,
  hasPathInSubstituteGraph,
  validateEffectiveRange,
} from './bom-graph-helpers';
import {
  assertCasAffectedOne,
  BomSubstituteServiceError,
  buildLockTxOpts,
  buildTxOpts,
  runInTransaction,
  sanitizeBomSubstituteActorName,
} from './errors';
import { evaluateExGuard, recordSubstituteAudit } from './ex-guard-evaluator';
import {
  AddSubstituteInputSchema,
  mapSubstituteRecord,
  RemoveSubstituteInputSchema,
  toPlain,
  UpdateSubstituteInputSchema,
} from './schemas';

export { listBomSubstitutes } from './substitute-query-service';

class InternalExBlockedRollbackError extends Error {
  readonly details: Record<string, unknown>;
  readonly reason: string;
  readonly context?: {
    parent_sap_code: string | null;
    primary_sap_code: string;
    substitute_sap_code: string;
  };

  constructor(
    reason: string,
    details: Record<string, unknown>,
    context?: {
      parent_sap_code: string | null;
      primary_sap_code: string;
      substitute_sap_code: string;
    },
  ) {
    super(reason);
    this.reason = reason;
    this.details = details;
    this.context = context;
  }
}

function getSubstitutesModel(db: Database) {
  const col = db.getCollection('rd_plm_bom_substitutes');
  if (!col?.model) {
    throw new BomSubstituteServiceError(
      'COLLECTION_MISSING',
      500,
      '数据表 rd_plm_bom_substitutes 尚未注册',
    );
  }
  return col.model;
}

async function assertSubstitutePartNotFrozen(
  db: Database,
  substituteSapCode: string,
  transaction?: unknown,
): Promise<void> {
  const partsCol = db.getCollection('rd_plm_parts');
  if (!partsCol?.model) return;
  const found = await partsCol.model.findOne({
    where: { sap_code: substituteSapCode },
    ...buildTxOpts(transaction),
  });
  if (!found) return;
  const plain = toPlain(found);
  const isDeletedFlag =
    Boolean(plain.is_marked_for_deletion) || Boolean(plain.sap_deletion_flag);
  const lifecycle = String(plain.lifecycle ?? '').trim();
  const preferredGrade = String(plain.preferred_grade ?? '').trim();

  if (
    isDeletedFlag ||
    lifecycle === '已停用/冻结' ||
    lifecycle === '已停用' ||
    preferredGrade === '停产禁选'
  ) {
    throw new BomSubstituteServiceError(
      'SUBSTITUTE_PART_FROZEN',
      409,
      `替代料号 ${substituteSapCode} 已标记删除/冻结停用，禁止作为 BOM 替代料`,
      {
        substitute_sap_code: substituteSapCode,
        is_marked_for_deletion: Boolean(plain.is_marked_for_deletion),
        sap_deletion_flag: Boolean(plain.sap_deletion_flag),
        lifecycle: lifecycle || null,
        preferred_grade: preferredGrade || null,
      },
    );
  }
}

export async function addBomSubstitute(
  db: Database,
  rawInput: unknown,
  actor: WorkbenchActor,
  actorRoles: readonly string[] = [],
  transaction?: unknown,
): Promise<BomSubstituteRecord> {
  const parsed = AddSubstituteInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new BomSubstituteServiceError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '替代料参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  if (input.scope === 'local_row' && !input.parent_sap_code) {
    throw new BomSubstituteServiceError(
      'PARENT_SAP_REQUIRED',
      400,
      'BOM 行级局部替代（local_row）必须指定整机/父件料号 parent_sap_code',
    );
  }
  if (input.scope === 'global_part' && (input.parent_sap_code || input.bom_row_id !== null)) {
    throw new BomSubstituteServiceError(
      'GLOBAL_SCOPE_FORBIDS_PARENT',
      400,
      '全库全局替代（global_part）不得绑定 parent_sap_code 或 bom_row_id',
    );
  }
  if (input.primary_sap_code === input.substitute_sap_code) {
    throw new BomSubstituteServiceError(
      'SELF_SUBSTITUTION_FORBIDDEN',
      400,
      `禁止主料 ${input.primary_sap_code} 指向自身作为替代料`,
    );
  }
  validateEffectiveRange(input.effective_from, input.effective_to);

  try {
    const create = async (tx: unknown) => {
      await assertSubstitutePartNotFrozen(db, input.substitute_sap_code, tx);

      const locksCol = db.getCollection('rd_plm_ex_guard_locks');
      if (locksCol?.model) {
        await locksCol.model.findAll({
          where: { part_sap_code: input.primary_sap_code },
          ...buildLockTxOpts(tx),
        });
      }

      const exEval = await evaluateExGuard(
        db,
        {
          scope: input.scope,
          parentSapCode: input.parent_sap_code,
          primarySapCode: input.primary_sap_code,
          substituteSapCode: input.substitute_sap_code,
          approvalEcrNo: input.approval_ecr_no,
        },
        { transaction: tx },
      );

      if (exEval.blocked) {
        throw new InternalExBlockedRollbackError(
          exEval.reason ?? '命中防爆/安规关键件禁替隔离护栏，操作已拦截',
          {
            source: exEval.source,
            guard_type: exEval.guard_type,
            cert_no: exEval.cert_no,
            allow_substitute_with_ecr: exEval.allow_substitute_with_ecr,
            matched_lock_ids: exEval.matched_lock_ids,
          },
        );
      }

      const model = getSubstitutesModel(db);
      const existing = (await model.findAll({ where: {}, ...buildLockTxOpts(tx) })).map(
        mapSubstituteRecord,
      );

      const duplicate = existing.find(
        (row) =>
          row.status !== 'retired' &&
          row.scope === input.scope &&
          row.parent_sap_code === input.parent_sap_code &&
          row.bom_row_id === input.bom_row_id &&
          row.primary_sap_code === input.primary_sap_code &&
          row.substitute_sap_code === input.substitute_sap_code,
      );
      if (duplicate) {
        throw new BomSubstituteServiceError(
          'DUPLICATE_SUBSTITUTE',
          409,
          `已存在相同的替代料关系（${input.primary_sap_code} → ${input.substitute_sap_code}）`,
          { existingId: duplicate.id },
        );
      }

      const domainEdges = filterDomainEdgesForCycleCheck(
        existing,
        input.scope,
        input.parent_sap_code,
      );
      if (hasPathInSubstituteGraph(domainEdges, input.substitute_sap_code, input.primary_sap_code)) {
        throw new BomSubstituteServiceError(
          'CIRCULAR_SUBSTITUTION_DETECTED',
          409,
          `检测到循环替代链路（${input.primary_sap_code} ⇄ ${input.substitute_sap_code}），拒绝创建`,
          {
            primary_sap_code: input.primary_sap_code,
            substitute_sap_code: input.substitute_sap_code,
          },
        );
      }

      const now = new Date();
      const created = await model.create(
        {
          scope: input.scope,
          parent_sap_code: input.parent_sap_code,
          bom_row_id: input.bom_row_id,
          primary_sap_code: input.primary_sap_code,
          substitute_sap_code: input.substitute_sap_code,
          priority: input.priority,
          qty_ratio: input.qty_ratio,
          effective_from: input.effective_from ? new Date(input.effective_from) : null,
          effective_to: input.effective_to ? new Date(input.effective_to) : null,
          status: 'active',
          approval_ecr_no: input.approval_ecr_no,
          reason: input.reason,
          lock_version: 1,
          created_by_name: sanitizeBomSubstituteActorName(actor.name, actorRoles),
          created_at: now,
          updated_at: now,
        },
        buildTxOpts(tx),
      );

      await recordSubstituteAudit(
        db,
        {
          action: 'add_substitute',
          parent_sap_code: input.parent_sap_code,
          primary_sap_code: input.primary_sap_code,
          substitute_sap_code: input.substitute_sap_code,
          result: 'allowed',
          block_reason: exEval.triggered ? exEval.reason : input.reason,
          actor,
          actorRoles,
        },
        tx,
      );

      return mapSubstituteRecord(created);
    };
    return await (transaction ? create(transaction) : runInTransaction(db, create));
  } catch (err) {
    if (err instanceof InternalExBlockedRollbackError) {
      await recordSubstituteAudit(db, {
        action: 'blocked_by_ex_guard',
        parent_sap_code: input.parent_sap_code,
        primary_sap_code: input.primary_sap_code,
        substitute_sap_code: input.substitute_sap_code,
        result: 'blocked',
        block_reason: err.reason,
        actor,
        actorRoles,
      }, transaction);
      throw new BomSubstituteServiceError(
        'EX_PROOF_SUBSTITUTION_BLOCKED',
        409,
        err.reason,
        err.details,
      );
    }
    throw err;
  }
}

export async function updateBomSubstitute(
  db: Database,
  id: number,
  rawPatch: unknown,
  actor: WorkbenchActor,
  actorRoles: readonly string[] = [],
): Promise<BomSubstituteRecord> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new BomSubstituteServiceError('INVALID_ID', 400, '替代料记录 ID 无效');
  }
  const parsed = UpdateSubstituteInputSchema.safeParse(rawPatch);
  if (!parsed.success) {
    throw new BomSubstituteServiceError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '替代料更新参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const patch = parsed.data;
  const expectedLock = patch.expected_lock_version ?? patch.expectedLockVersion;

  try {
    return await runInTransaction(db, async (tx) => {
      const model = getSubstitutesModel(db);
      const found = await model.findOne({ where: { id }, ...buildLockTxOpts(tx) });
      if (!found) {
        throw new BomSubstituteServiceError('SUBSTITUTE_NOT_FOUND', 404, `未找到替代料记录 #${id}`);
      }
      const current = mapSubstituteRecord(found);

      // P1-3: `retired` is a terminal state; disallow mutation or reactivation to prevent duplicate active pairs
      if (current.status === 'retired') {
        throw new BomSubstituteServiceError(
          'SUBSTITUTE_ALREADY_RETIRED',
          409,
          `替代料记录 #${id} 已停用归档，禁止修改或重新激活，请重新创建替代料关系`,
          { id, status: current.status },
        );
      }

      if (expectedLock !== undefined && expectedLock !== current.lock_version) {
        throw new BomSubstituteServiceError(
          'OPTIMISTIC_LOCK_CONFLICT',
          409,
          `替代料记录 #${id} 版本已变更（期望 v${expectedLock}，当前 v${current.lock_version}），请刷新后重试`,
          { expected: expectedLock, actual: current.lock_version },
        );
      }

      const nextStatus = patch.status ?? current.status;
      const nextFrom =
        patch.effective_from !== undefined ? patch.effective_from : current.effective_from;
      const nextTo = patch.effective_to !== undefined ? patch.effective_to : current.effective_to;
      const nextEcrNo =
        patch.approval_ecr_no !== undefined ? patch.approval_ecr_no : current.approval_ecr_no;
      validateEffectiveRange(nextFrom, nextTo);

      if (nextStatus === 'active') {
        await assertSubstitutePartNotFrozen(db, current.substitute_sap_code, tx);

        // P1-3: Acquire FOR UPDATE lock on Ex guard rows before evaluating to prevent write-skew
        const locksCol = db.getCollection('rd_plm_ex_guard_locks');
        if (locksCol?.model) {
          await locksCol.model.findAll({
            where: { part_sap_code: current.primary_sap_code },
            ...buildLockTxOpts(tx),
          });
        }

        const exEval = await evaluateExGuard(
          db,
          {
            scope: current.scope,
            parentSapCode: current.parent_sap_code,
            primarySapCode: current.primary_sap_code,
            substituteSapCode: current.substitute_sap_code,
            approvalEcrNo: nextEcrNo,
          },
          { transaction: tx },
        );
        if (exEval.blocked) {
          throw new InternalExBlockedRollbackError(
            exEval.reason ?? '命中防爆/安规禁替隔离护栏，无法重新激活替代料',
            {
              source: exEval.source,
              guard_type: exEval.guard_type,
              cert_no: exEval.cert_no,
              allow_substitute_with_ecr: exEval.allow_substitute_with_ecr,
              matched_lock_ids: exEval.matched_lock_ids,
            },
            {
              parent_sap_code: current.parent_sap_code,
              primary_sap_code: current.primary_sap_code,
              substitute_sap_code: current.substitute_sap_code,
            },
          );
        }

        const allRows = (await model.findAll({ where: {}, ...buildLockTxOpts(tx) })).map(
          mapSubstituteRecord,
        );
        const duplicate = allRows.find(
          (row) =>
            row.id !== current.id &&
            row.status !== 'retired' &&
            row.scope === current.scope &&
            row.parent_sap_code === current.parent_sap_code &&
            row.bom_row_id === current.bom_row_id &&
            row.primary_sap_code === current.primary_sap_code &&
            row.substitute_sap_code === current.substitute_sap_code,
        );
        if (duplicate) {
          throw new BomSubstituteServiceError(
            'DUPLICATE_SUBSTITUTE',
            409,
            `已存在相同的生效替代料关系（${current.primary_sap_code} → ${current.substitute_sap_code}）`,
            { existingId: duplicate.id },
          );
        }

        const edges = filterDomainEdgesForCycleCheck(
          allRows,
          current.scope,
          current.parent_sap_code,
          current.id,
        );
        if (hasPathInSubstituteGraph(edges, current.substitute_sap_code, current.primary_sap_code)) {
          throw new BomSubstituteServiceError(
            'CIRCULAR_SUBSTITUTION_DETECTED',
            409,
            `重新激活将形成循环替代链路（${current.primary_sap_code} ⇄ ${current.substitute_sap_code}）`,
          );
        }
      }

      const nextLock = current.lock_version + 1;
      const res = await model.update(
        {
          priority: patch.priority ?? current.priority,
          qty_ratio: patch.qty_ratio ?? current.qty_ratio,
          effective_from: nextFrom ? new Date(nextFrom) : null,
          effective_to: nextTo ? new Date(nextTo) : null,
          status: nextStatus,
          approval_ecr_no: nextEcrNo,
          reason: patch.reason !== undefined ? patch.reason : current.reason,
          lock_version: nextLock,
          updated_at: new Date(),
        },
        {
          where: { id, lock_version: current.lock_version },
          ...buildTxOpts(tx),
        },
      );
      assertCasAffectedOne(res, `替代料记录 #${id}`, current.lock_version);

      await recordSubstituteAudit(
        db,
        {
          action: 'update_substitute',
          parent_sap_code: current.parent_sap_code,
          primary_sap_code: current.primary_sap_code,
          substitute_sap_code: current.substitute_sap_code,
          result: 'allowed',
          block_reason: patch.reason ?? null,
          actor,
          actorRoles,
        },
        tx,
      );

      const updated = await model.findOne({ where: { id }, ...buildTxOpts(tx) });
      return mapSubstituteRecord(updated);
    });
  } catch (err) {
    if (err instanceof InternalExBlockedRollbackError && err.context) {
      await recordSubstituteAudit(db, {
        action: 'blocked_by_ex_guard',
        parent_sap_code: err.context.parent_sap_code,
        primary_sap_code: err.context.primary_sap_code,
        substitute_sap_code: err.context.substitute_sap_code,
        result: 'blocked',
        block_reason: err.reason,
        actor,
        actorRoles,
      });
      throw new BomSubstituteServiceError(
        'EX_PROOF_SUBSTITUTION_BLOCKED',
        409,
        err.reason,
        err.details,
      );
    }
    throw err;
  }
}

export async function removeBomSubstitute(
  db: Database,
  id: number,
  rawOptions: unknown,
  actor: WorkbenchActor,
  actorRoles: readonly string[] = [],
): Promise<{ retired: BomSubstituteRecord }> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new BomSubstituteServiceError('INVALID_ID', 400, '替代料记录 ID 无效');
  }
  const parsed = RemoveSubstituteInputSchema.safeParse(rawOptions ?? {});
  if (!parsed.success) {
    throw new BomSubstituteServiceError('INVALID_INPUT', 400, '移除替代料参数校验失败');
  }
  const opts = parsed.data;
  const expectedLock = opts.expected_lock_version ?? opts.expectedLockVersion;

  return runInTransaction(db, async (tx) => {
    const model = getSubstitutesModel(db);
    const found = await model.findOne({ where: { id }, ...buildLockTxOpts(tx) });
    if (!found) {
      throw new BomSubstituteServiceError('SUBSTITUTE_NOT_FOUND', 404, `未找到替代料记录 #${id}`);
    }
    const current = mapSubstituteRecord(found);
    if (expectedLock !== undefined && expectedLock !== current.lock_version) {
      throw new BomSubstituteServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `替代料记录 #${id} 版本已变更（期望 v${expectedLock}，当前 v${current.lock_version}），请刷新后重试`,
        { expected: expectedLock, actual: current.lock_version },
      );
    }
    const nextLock = current.lock_version + 1;
    const res = await model.update(
      {
        status: 'retired',
        reason: opts.reason ?? current.reason,
        lock_version: nextLock,
        updated_at: new Date(),
      },
      {
        where: { id, lock_version: current.lock_version },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(res, `替代料记录 #${id}`, current.lock_version);

    await recordSubstituteAudit(
      db,
      {
        action: 'remove_substitute',
        parent_sap_code: current.parent_sap_code,
        primary_sap_code: current.primary_sap_code,
        substitute_sap_code: current.substitute_sap_code,
        result: 'allowed',
        block_reason: opts.reason ?? '工程师移除替代关系',
        actor,
        actorRoles,
      },
      tx,
    );

    const updated = await model.findOne({ where: { id }, ...buildTxOpts(tx) });
    return { retired: mapSubstituteRecord(updated) };
  });
}
