import type { Database } from '@nocobase/database';
import type {
  BomSubstituteAuditsListFilter,
  BomSubstituteAuditsListResponse,
  ExGuardLockRecord,
  ExGuardLocksListFilter,
  ExGuardLocksListResponse,
} from '../../shared/bom-substitute/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  assertCasAffectedOne,
  BomSubstituteServiceError,
  buildLockTxOpts,
  buildTxOpts,
  runInTransaction,
  sanitizeBomSubstituteActorName,
} from './errors';
import { recordSubstituteAudit } from './ex-guard-evaluator';
import {
  mapExGuardLockRecord,
  mapSubstituteAuditRecord,
  normalizeOptionalString,
  UpsertExGuardLockInputSchema,
} from './schemas';

function getExGuardLocksModel(db: Database) {
  const col = db.getCollection('rd_plm_ex_guard_locks');
  if (!col?.model) {
    throw new BomSubstituteServiceError(
      'COLLECTION_MISSING',
      500,
      '数据表 rd_plm_ex_guard_locks 尚未注册',
    );
  }
  return col.model;
}

function getAuditsModel(db: Database) {
  const col = db.getCollection('rd_plm_substitute_audits');
  if (!col?.model) {
    throw new BomSubstituteServiceError(
      'COLLECTION_MISSING',
      500,
      '数据表 rd_plm_substitute_audits 尚未注册',
    );
  }
  return col.model;
}

export async function listExGuardLocks(
  db: Database,
  filter: ExGuardLocksListFilter = {},
): Promise<ExGuardLocksListResponse> {
  const model = getExGuardLocksModel(db);
  const parentFilter = normalizeOptionalString(filter.parent_sap_code, 80);
  const partFilter = normalizeOptionalString(filter.part_sap_code, 80);

  const all = (await model.findAll({ where: {} })).map(mapExGuardLockRecord);
  const filtered = all.filter((item) => {
    if (parentFilter && item.parent_sap_code !== null && item.parent_sap_code !== parentFilter) {
      return false;
    }
    if (partFilter && item.part_sap_code !== partFilter) return false;
    if (filter.guard_type && item.guard_type !== filter.guard_type) return false;
    if (filter.status && item.status !== filter.status) return false;
    return true;
  });

  filtered.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'locked' ? -1 : 1;
    return b.id - a.id;
  });

  return {
    total: filtered.length,
    items: filtered,
  };
}

export async function upsertExGuardLock(
  db: Database,
  rawInput: unknown,
  actor: WorkbenchActor,
  actorRoles: readonly string[] = [],
): Promise<{ lock: ExGuardLockRecord; created: boolean }> {
  const parsed = UpsertExGuardLockInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new BomSubstituteServiceError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '防爆禁替锁配置参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  const expectedLock = input.expected_lock_version ?? input.expectedLockVersion;

  return runInTransaction(db, async (tx) => {
    const model = getExGuardLocksModel(db);
    let existingRaw: unknown = null;

    if (input.id) {
      existingRaw = await model.findOne({
        where: { id: input.id },
        ...buildLockTxOpts(tx),
      });
      if (!existingRaw) {
        throw new BomSubstituteServiceError(
          'EX_GUARD_LOCK_NOT_FOUND',
          404,
          `未找到防爆禁替锁记录 #${input.id}`,
        );
      }
    } else {
      const candidates = await model.findAll({
        where: { part_sap_code: input.part_sap_code },
        ...buildLockTxOpts(tx),
      });
      existingRaw =
        candidates.find((row: unknown) => {
          const mapped = mapExGuardLockRecord(row);
          return mapped.parent_sap_code === input.parent_sap_code;
        }) ?? null;
    }

    const now = new Date();
    const actorName = sanitizeBomSubstituteActorName(actor.name, actorRoles, '安规工程师');

    if (!existingRaw) {
      const created = await model.create(
        {
          parent_sap_code: input.parent_sap_code,
          part_sap_code: input.part_sap_code,
          guard_type: input.guard_type,
          cert_no: input.cert_no,
          allow_substitute_with_ecr: input.allow_substitute_with_ecr,
          reason: input.reason,
          status: input.status,
          lock_version: 1,
          created_by_name: actorName,
          created_at: now,
          updated_at: now,
        },
        buildTxOpts(tx),
      );
      const record = mapExGuardLockRecord(created);
      await recordSubstituteAudit(
        db,
        {
          action: record.status === 'released' ? 'lock_released' : 'lock_created',
          parent_sap_code: record.parent_sap_code,
          primary_sap_code: record.part_sap_code,
          substitute_sap_code: null,
          result: 'allowed',
          block_reason: record.reason ?? `配置防爆/安规禁替锁 (${record.guard_type})`,
          actor,
          actorRoles,
        },
        tx,
      );
      return { lock: record, created: true };
    }

    const current = mapExGuardLockRecord(existingRaw);
    if (expectedLock !== undefined && expectedLock !== current.lock_version) {
      throw new BomSubstituteServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `防爆禁替锁 #${current.id} 版本已变更（期望 v${expectedLock}，当前 v${current.lock_version}），请刷新后重试`,
        { expected: expectedLock, actual: current.lock_version },
      );
    }

    const nextLock = current.lock_version + 1;
    const res = await model.update(
      {
        parent_sap_code: input.parent_sap_code,
        part_sap_code: input.part_sap_code,
        guard_type: input.guard_type,
        cert_no: input.cert_no,
        allow_substitute_with_ecr: input.allow_substitute_with_ecr,
        reason: input.reason,
        status: input.status,
        lock_version: nextLock,
        updated_at: now,
      },
      {
        where: { id: current.id, lock_version: current.lock_version },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(res, `防爆禁替锁 #${current.id}`, current.lock_version);

    const updated = mapExGuardLockRecord(
      await model.findOne({ where: { id: current.id }, ...buildTxOpts(tx) }),
    );
    await recordSubstituteAudit(
      db,
      {
        action: updated.status === 'released' ? 'lock_released' : 'lock_created',
        parent_sap_code: updated.parent_sap_code,
        primary_sap_code: updated.part_sap_code,
        substitute_sap_code: null,
        result: 'allowed',
        block_reason:
          updated.reason ??
          (updated.status === 'released' ? '管理员解除防爆禁替锁' : '管理员更新防爆禁替锁'),
        actor,
        actorRoles,
      },
      tx,
    );

    return { lock: updated, created: false };
  });
}

export async function listBomSubstituteAudits(
  db: Database,
  filter: BomSubstituteAuditsListFilter = {},
): Promise<BomSubstituteAuditsListResponse> {
  const model = getAuditsModel(db);
  const parentFilter = normalizeOptionalString(filter.parent_sap_code, 80);
  const primaryFilter = normalizeOptionalString(filter.primary_sap_code, 80);
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  const offset = Math.max(filter.offset ?? 0, 0);

  const all = (await model.findAll({ where: {} })).map(mapSubstituteAuditRecord);
  const filtered = all.filter((item) => {
    if (parentFilter && item.parent_sap_code !== parentFilter) return false;
    if (primaryFilter && item.primary_sap_code !== primaryFilter) return false;
    if (filter.action && item.action !== filter.action) return false;
    if (filter.result && item.result !== filter.result) return false;
    return true;
  });

  filtered.sort((a, b) => {
    const timeDiff = Date.parse(b.created_at) - Date.parse(a.created_at);
    if (!Number.isNaN(timeDiff) && timeDiff !== 0) return timeDiff;
    return b.id - a.id;
  });

  return {
    total: filtered.length,
    items: filtered.slice(offset, offset + limit),
  };
}
