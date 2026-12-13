import type { Database } from '@nocobase/database';
import type {
  EcnDispositionRecord,
  EcnDispositionsListFilter,
  EcnDispositionsListResponse,
} from '../../shared/ecn-impact/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  assertCasAffectedOne,
  buildLockTxOpts,
  buildTxOpts,
  EcnImpactServiceError,
  runInTransaction,
  sanitizeEcnImpactActorName,
  toPlain,
} from './errors';
import { findActiveExCertsForDisposition } from './ex-policy';
import {
  DeleteDispositionInputSchema,
  mapDispositionRecord,
  UpsertDispositionInputSchema,
} from './schemas';

export {
  executeMassReplace,
  listMassReplaceJobs,
  runMassReplacePreview,
} from './mass-replace-service';

function getDispositionsModel(db: Database) {
  const col = db.getCollection('rd_plm_ecn_dispositions');
  if (!col?.model) {
    throw new EcnImpactServiceError(
      'COLLECTION_MISSING',
      500,
      '数据表 rd_plm_ecn_dispositions 尚未注册',
    );
  }
  return col.model;
}

export async function listEcnDispositions(
  db: Database,
  filter: EcnDispositionsListFilter = {},
): Promise<EcnDispositionsListResponse> {
  const model = getDispositionsModel(db);
  const where: Record<string, unknown> = {};
  if (filter.ecn_no?.trim()) where.ecn_no = filter.ecn_no.trim();
  if (filter.ecn_id !== undefined && Number.isInteger(filter.ecn_id)) where.ecn_id = filter.ecn_id;
  if (filter.affected_part_sap_code?.trim()) {
    where.affected_part_sap_code = filter.affected_part_sap_code.trim();
  }
  if (filter.affected_parent_sap_code?.trim()) {
    where.affected_parent_sap_code = filter.affected_parent_sap_code.trim();
  }
  if (filter.status) where.status = filter.status;

  const rows = await model.findAll({ where });
  const items = rows
    .map(mapDispositionRecord)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id);

  return { total: items.length, items };
}

export async function upsertEcnDisposition(
  db: Database,
  rawInput: unknown,
  actor: WorkbenchActor,
  actorRoles: readonly string[] = [],
): Promise<{ disposition: EcnDispositionRecord; created: boolean }> {
  const parsed = UpsertDispositionInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new EcnImpactServiceError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '四象限库存处置参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  const safeActorName = sanitizeEcnImpactActorName(actor.name, actorRoles);

  return runInTransaction(db, async (tx) => {
    const model = getDispositionsModel(db);

    let resolvedEcnId: number | null = null;
    const ecnCol = db.getCollection('rd_plm_ecns');
    if (input.ecn_id !== undefined && input.ecn_id !== null) {
      if (!ecnCol?.model) {
        throw new EcnImpactServiceError(
          'COLLECTION_MISSING',
          500,
          '数据表 rd_plm_ecns 尚未注册，无法核验 ecn_id 与 ecn_no 一致性',
        );
      }
      const ecnByIdRaw = await ecnCol.model.findOne({
        where: { id: input.ecn_id },
        ...buildTxOpts(tx),
      });
      if (!ecnByIdRaw) {
        throw new EcnImpactServiceError(
          'ECN_NOT_FOUND',
          404,
          `指定的 ECN 主键 ID=${input.ecn_id} 不存在`,
        );
      }
      const plainEcn = toPlain(ecnByIdRaw);
      const actualEcnNo = String(plainEcn.ecn_no ?? '').trim();
      if (actualEcnNo !== input.ecn_no) {
        throw new EcnImpactServiceError(
          'ECN_ID_NO_MISMATCH',
          400,
          `ecn_id (${input.ecn_id}) 对应单号为 ${actualEcnNo || '未知'}，与请求 ecn_no (${input.ecn_no}) 不一致`,
          { ecn_id: input.ecn_id, actual_ecn_no: actualEcnNo, requested_ecn_no: input.ecn_no },
        );
      }
      resolvedEcnId = input.ecn_id;
    } else if (ecnCol?.model) {
      const ecnRow = await ecnCol.model.findOne({
        where: { ecn_no: input.ecn_no },
        ...buildTxOpts(tx),
      });
      const plainEcn = ecnRow ? toPlain(ecnRow) : null;
      if (plainEcn && Number.isInteger(Number(plainEcn.id)) && Number(plainEcn.id) > 0) {
        resolvedEcnId = Number(plainEcn.id);
      }
    }

    const existingRaw = input.id
      ? await model.findOne({ where: { id: input.id }, ...buildLockTxOpts(tx) })
      : await model.findOne({
          where: {
            ecn_no: input.ecn_no,
            affected_part_sap_code: input.affected_part_sap_code,
            affected_parent_sap_code: input.affected_parent_sap_code,
          },
          ...buildLockTxOpts(tx),
        });

    if (input.id && !existingRaw) {
      throw new EcnImpactServiceError(
        'DISPOSITION_NOT_FOUND',
        404,
        `未找到 ID=${input.id} 的四象限库存处置记录`,
      );
    }

    const existingMapped = existingRaw ? mapDispositionRecord(existingRaw) : null;
    const effectiveNotes =
      input.notes !== undefined ? input.notes : (existingMapped?.notes ?? null);

    // Ex-proof guardrail: when impacted parent/part hits active Ex cert, use_as_is on WIP/Stock requires mandatory notes
    if (input.wip_action === 'use_as_is' || input.stock_action === 'use_as_is') {
      const exCertNos = await findActiveExCertsForDisposition(
        db,
        input.affected_part_sap_code,
        input.affected_parent_sap_code,
        tx,
      );
      if (exCertNos.length > 0 && (!effectiveNotes || effectiveNotes.trim().length === 0)) {
        throw new EcnImpactServiceError(
          'EX_DISPOSITION_NOTE_REQUIRED',
          400,
          `受影响整机 ${input.affected_parent_sap_code} 命中有效防爆认证证书（${exCertNos.join('、')}），在制(WIP)或库存(Stock)选择「按原样使用」时必须填写防爆安全评估说明`,
          { cert_nos: exCertNos },
        );
      }
    }

    const now = new Date();
    if (existingMapped) {
      const existing = existingMapped;
      if (existing.status === 'executed') {
        throw new EcnImpactServiceError(
          'DISPOSITION_ALREADY_EXECUTED',
          409,
          '已执行的库存处置记录已锁定归档，禁止直接修改',
        );
      }
      const expectedVersion = input.expected_lock_version ?? existing.lock_version;
      if (
        input.expected_lock_version !== undefined &&
        input.expected_lock_version !== existing.lock_version
      ) {
        throw new EcnImpactServiceError(
          'OPTIMISTIC_LOCK_CONFLICT',
          409,
          `库存处置记录 #${existing.id} 已被其他工程师并发修改，请刷新后重试`,
          {
            expectedLockVersion: input.expected_lock_version,
            currentLockVersion: existing.lock_version,
          },
        );
      }

      const nextStatus = input.status ?? existing.status;
      if (existing.status === 'draft' && nextStatus === 'executed') {
        throw new EcnImpactServiceError(
          'INVALID_STATUS_TRANSITION',
          400,
          '草稿状态的库存处置必须先确认（confirmed），再流转至已执行（executed）',
        );
      }

      const updateRes = await model.update(
        {
          // P1-8: Always bind ecn_id strictly to the freshly resolved ECN for input.ecn_no (never retain stale old ecn_id)
          ecn_id: resolvedEcnId,
          ecn_no: input.ecn_no,
          affected_part_sap_code: input.affected_part_sap_code,
          affected_parent_sap_code: input.affected_parent_sap_code,
          wip_action: input.wip_action,
          stock_action: input.stock_action,
          on_order_action: input.on_order_action,
          field_action: input.field_action,
          resulting_part_sap_code:
            input.resulting_part_sap_code !== undefined
              ? input.resulting_part_sap_code
              : existing.resulting_part_sap_code,
          notes: input.notes !== undefined ? input.notes : existing.notes,
          status: nextStatus,
          lock_version: existing.lock_version + 1,
          updated_by_name: safeActorName,
          updated_at: now,
        },
        {
          where: { id: existing.id, lock_version: expectedVersion },
          ...buildTxOpts(tx),
        },
      );
      assertCasAffectedOne(updateRes, `库存处置记录 #${existing.id}`, expectedVersion);

      const reloaded = await model.findOne({ where: { id: existing.id }, ...buildTxOpts(tx) });
      return { disposition: mapDispositionRecord(reloaded), created: false };
    }

    const created = await model.create(
      {
        ecn_id: resolvedEcnId,
        ecn_no: input.ecn_no,
        affected_part_sap_code: input.affected_part_sap_code,
        affected_parent_sap_code: input.affected_parent_sap_code,
        wip_action: input.wip_action,
        stock_action: input.stock_action,
        on_order_action: input.on_order_action,
        field_action: input.field_action,
        resulting_part_sap_code: input.resulting_part_sap_code ?? null,
        notes: input.notes ?? null,
        status: input.status === 'confirmed' ? 'confirmed' : 'draft',
        lock_version: 1,
        updated_by_name: safeActorName,
        created_at: now,
        updated_at: now,
      },
      buildTxOpts(tx),
    );
    return { disposition: mapDispositionRecord(created), created: true };
  });
}

export async function deleteEcnDisposition(
  db: Database,
  rawInput: unknown,
): Promise<{ deleted: EcnDispositionRecord }> {
  const parsed = DeleteDispositionInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new EcnImpactServiceError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '删除库存处置参数无效',
    );
  }
  const { id, expected_lock_version: expectedOpt } = parsed.data;

  return runInTransaction(db, async (tx) => {
    const model = getDispositionsModel(db);
    const foundRaw = await model.findOne({ where: { id }, ...buildLockTxOpts(tx) });
    if (!foundRaw) {
      throw new EcnImpactServiceError('DISPOSITION_NOT_FOUND', 404, `未找到 ID=${id} 的库存处置记录`);
    }
    const existing = mapDispositionRecord(foundRaw);
    if (existing.status !== 'draft') {
      throw new EcnImpactServiceError(
        'DISPOSITION_NOT_DRAFT',
        409,
        `仅草稿状态的处置记录允许删除（当前状态：${existing.status}）`,
      );
    }
    const expectedVersion = expectedOpt ?? existing.lock_version;
    if (expectedOpt !== undefined && expectedOpt !== existing.lock_version) {
      throw new EcnImpactServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `库存处置记录 #${id} 已被并发修改，请刷新后重试`,
      );
    }
    const removed = await model.destroy({
      where: { id, lock_version: expectedVersion },
      ...buildTxOpts(tx),
    });
    assertCasAffectedOne(removed, `库存处置记录 #${id}`, expectedVersion);
    return { deleted: existing };
  });
}
