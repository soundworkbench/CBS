import type { Database } from '@nocobase/database';
import {
  computeDfmeaRpn,
  DFMEA_HIGH_RISK_RPN_THRESHOLD,
  DFMEA_HIGH_RISK_SEVERITY_THRESHOLD,
  DfmeaConvertToTaskSchema,
  DfmeaCreateSchema,
  DfmeaDeleteSchema,
  DfmeaUpdateSchema,
  type DfmeaConvertedTaskSummary,
  type DfmeaConvertToTaskResult,
  type DfmeaItemRecord,
  type DfmeaListFilter,
  type DfmeaListResponse,
  type DfmeaProjectOption,
  type DfmeaStatus,
} from '../../shared/dfmea-lab/index';
import { mapDfmeaRow, summarizeDfmeaRows } from './dfmea-mapper';
import {
  assertCasAffectedOne,
  assertDfmeaDeleteAuthorized,
  assertDfmeaReadAuthorized,
  assertDfmeaWriteAuthorized,
  buildLockTxOpts,
  buildTxOpts,
  deriveCanonicalRoleLabel,
  DfmeaLabError,
  isUniqueConstraintError,
  nextSeqNumber,
  parseSafeBigIntId,
  resolveAndVerifyProject,
  runInTransaction,
  toPlain,
  type DfmeaLabActor,
} from './errors';

export { mapDfmeaRow };

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
const TASK_CODE_MAX_RETRIES = 3;

function getDfmeaModel(db: Database) {
  const col = db.getCollection('rd_plm_dfmea_items');
  if (!col?.model) throw new DfmeaLabError('DFMEA_COLLECTION_MISSING', 500, 'rd_plm_dfmea_items 数据表尚未注册');
  return col.model;
}

function getIpdTasksModel(db: Database) {
  const col = db.getCollection('rd_ipd_tasks');
  if (!col?.model) throw new DfmeaLabError('IPD_TASKS_COLLECTION_MISSING', 500, 'rd_ipd_tasks 研发任务表尚未注册');
  return col.model;
}

export async function listDfmeaProjectOptions(
  db: Database,
  actor?: DfmeaLabActor,
): Promise<DfmeaProjectOption[]> {
  if (actor) assertDfmeaReadAuthorized(actor);
  const col = db.getCollection('rd_projects');
  if (!col?.model) return [];
  const rows = await col.model.findAll({ order: [['id', 'ASC']] });
  const options: DfmeaProjectOption[] = [];
  for (const r of rows) {
    const p = toPlain(r);
    const numId = Number(p.id);
    if (!Number.isSafeInteger(numId) || numId <= 0) continue;
    const workItemId = String(p.work_item_id ?? '').trim() || String(numId);
    options.push({
      id: numId,
      work_item_id: workItemId,
      name: String(p.name ?? workItemId),
    });
  }
  return options;
}

export async function listDfmeaItems(
  db: Database,
  filter: DfmeaListFilter = {},
  actor?: DfmeaLabActor,
): Promise<DfmeaListResponse> {
  if (actor) assertDfmeaReadAuthorized(actor);
  const model = getDfmeaModel(db);
  const rawRows = await model.findAll({
    order: [
      ['rpn_initial', 'DESC'],
      ['severity_s', 'DESC'],
      ['id', 'DESC'],
    ],
  });

  const all = rawRows.map((r: unknown) => mapDfmeaRow(toPlain(r)));
  const q = (filter.q ?? '').trim().toLowerCase();
  const productSap = (filter.product_sap_code ?? '').trim().toLowerCase();
  const projectId = filter.project_id;
  const subsystem = filter.subsystem;
  const status = filter.status;
  const highRiskOnly = Boolean(filter.high_risk_only);
  const minRpn =
    typeof filter.min_rpn === 'number' && Number.isFinite(filter.min_rpn)
      ? filter.min_rpn
      : null;

  const filtered = all.filter((item) => {
    if (productSap && !item.product_sap_code.toLowerCase().includes(productSap)) return false;
    if (projectId !== undefined && item.project_id !== projectId) return false;
    if (subsystem && subsystem !== 'ALL' && item.subsystem !== subsystem) return false;
    if (status && status !== 'ALL' && item.status !== status) return false;
    if (highRiskOnly && !item.is_high_risk) return false;
    if (minRpn !== null && item.rpn_initial < minRpn) return false;
    if (q) {
      const hit =
        item.dfmea_code.toLowerCase().includes(q) ||
        item.product_sap_code.toLowerCase().includes(q) ||
        item.function_desc.toLowerCase().includes(q) ||
        item.failure_mode.toLowerCase().includes(q) ||
        item.failure_effect.toLowerCase().includes(q) ||
        item.failure_cause.toLowerCase().includes(q) ||
        item.recommended_action.toLowerCase().includes(q) ||
        item.owner_name.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (b.rpn_initial !== a.rpn_initial) return b.rpn_initial - a.rpn_initial;
    if (b.severity_s !== a.severity_s) return b.severity_s - a.severity_s;
    return b.id - a.id;
  });

  const page = Math.max(1, Math.trunc(filter.page ?? 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(filter.pageSize ?? DEFAULT_PAGE_SIZE)));
  const start = (page - 1) * pageSize;

  return {
    rows: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize,
    summary: summarizeDfmeaRows(filtered),
  };
}

export async function getDfmeaItem(
  db: Database,
  id: number,
  actor?: DfmeaLabActor,
): Promise<DfmeaItemRecord> {
  if (actor) assertDfmeaReadAuthorized(actor);
  const safeId = parseSafeBigIntId(id, 'id');
  const model = getDfmeaModel(db);
  const row = await model.findOne({ where: { id: safeId } });
  if (!row) {
    throw new DfmeaLabError('DFMEA_NOT_FOUND', 404, `DFMEA 条目 #${safeId} 不存在`);
  }
  return mapDfmeaRow(toPlain(row));
}

export async function createDfmeaItem(
  db: Database,
  input: unknown,
  actor: DfmeaLabActor,
  nowMs = Date.now(),
): Promise<DfmeaItemRecord> {
  assertDfmeaWriteAuthorized(actor, '新增 DFMEA 风险条目');

    const parsed = DfmeaCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new DfmeaLabError('INVALID_DFMEA_INPUT', 400, 'DFMEA 参数核验失败', { issues: parsed.error.issues.slice(0, 8) });
  }
  const data = parsed.data;

  // Deterministic server-side RPN computation — NEVER trust client-supplied RPN
  const rpn_initial = computeDfmeaRpn(data.severity_s, data.occurrence_o, data.detection_d);
  const post_s = data.post_s ?? null;
  const post_o = data.post_o ?? null;
  const post_d = data.post_d ?? null;
  const rpn_residual =
    post_s !== null && post_o !== null && post_d !== null
      ? computeDfmeaRpn(post_s, post_o, post_d)
      : null;

  const model = getDfmeaModel(db);
  const year = new Date(nowMs).toISOString().slice(0, 4);
  const nowIso = new Date(nowMs).toISOString();
  const actorRoleLabel = deriveCanonicalRoleLabel(actor.roles, '研发工程师');

  try {
    return await runInTransaction(db, async (tx) => {
      const txOpts = buildTxOpts(tx);
      let resolvedProjectId: number | null = null;
      if (data.project_id !== null && data.project_id !== undefined) {
        const proj = await resolveAndVerifyProject(db, data.project_id, txOpts);
        resolvedProjectId = proj.id;
      }

      let dfmeaCode = data.dfmea_code;
      if (!dfmeaCode) {
        const existing = await model.findAll(txOpts);
        const codes = existing.map((r: unknown) => String(toPlain(r).dfmea_code ?? ''));
        const seq = nextSeqNumber(codes, /^DFMEA-\d{4}-(\d+)$/);
        dfmeaCode = `DFMEA-${year}-${String(seq).padStart(3, '0')}`;
      } else {
        const dup = await model.findOne({ where: { dfmea_code: dfmeaCode }, ...txOpts });
        if (dup) {
          throw new DfmeaLabError('DUPLICATE_DFMEA_CODE', 409, `DFMEA 编号已存在：${dfmeaCode}`, {
            dfmea_code: dfmeaCode,
          });
        }
      }

      const created = await model.create(
        {
          dfmea_code: dfmeaCode,
          project_id: resolvedProjectId,
          product_sap_code: data.product_sap_code,
          subsystem: data.subsystem,
          function_desc: data.function_desc,
          failure_mode: data.failure_mode,
          failure_effect: data.failure_effect,
          failure_cause: data.failure_cause,
          severity_s: data.severity_s,
          occurrence_o: data.occurrence_o,
          detection_d: data.detection_d,
          rpn_initial,
          recommended_action: data.recommended_action,
          owner_name: data.owner_name,
          post_s,
          post_o,
          post_d,
          rpn_residual,
          status: data.status,
          linked_task_id: null,
          lock_version: 1,
          created_by_user_id: actor.numericUserId,
          created_by_name: actorRoleLabel,
          updated_by_user_id: actor.numericUserId,
          updated_by_name: actorRoleLabel,
          created_at: nowIso,
          updated_at: nowIso,
        },
        txOpts,
      );
      return mapDfmeaRow(toPlain(created));
    });
  } catch (err) {
    if (err instanceof DfmeaLabError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new DfmeaLabError('DUPLICATE_DFMEA_CODE', 409, 'DFMEA 编号唯一键冲突，请重试');
    }
    throw err;
  }
}

export async function updateDfmeaItem(
  db: Database,
  input: unknown,
  actor: DfmeaLabActor,
  nowMs = Date.now(),
): Promise<DfmeaItemRecord> {
  assertDfmeaWriteAuthorized(actor, '更新 DFMEA 风险条目');

  const parsed = DfmeaUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new DfmeaLabError('INVALID_DFMEA_INPUT', 400, 'DFMEA 更新参数核验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = getDfmeaModel(db);
  const nowIso = new Date(nowMs).toISOString();
  const actorRoleLabel = deriveCanonicalRoleLabel(actor.roles, '研发工程师');

  return runInTransaction(db, async (tx) => {
    const txOpts = buildTxOpts(tx);
    const locked = await model.findOne({ where: { id: data.id }, ...buildLockTxOpts(tx) });
    if (!locked) {
      throw new DfmeaLabError('DFMEA_NOT_FOUND', 404, `DFMEA 条目 #${data.id} 不存在`);
    }
    const current = mapDfmeaRow(toPlain(locked));
    if (current.lock_version !== data.expected_lock_version) {
      throw new DfmeaLabError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `DFMEA ${current.dfmea_code} 已被其他工程师并发修改，请刷新后重试`,
        { expected_lock_version: data.expected_lock_version, current_lock_version: current.lock_version },
      );
    }

    let nextProjectId = current.project_id;
    if (data.project_id !== undefined) {
      if (current.linked_task_id !== null && data.project_id !== current.project_id) {
        throw new DfmeaLabError(
          'LINKED_TASK_PROJECT_LOCKED',
          409,
          `DFMEA ${current.dfmea_code} 已关联研发任务 #${current.linked_task_id}，禁止修改其所属研发项目`,
          { linked_task_id: current.linked_task_id, current_project_id: current.project_id },
        );
      }
      nextProjectId =
        data.project_id === null
          ? null
          : (await resolveAndVerifyProject(db, data.project_id, txOpts)).id;
    }

    const nextS = data.severity_s ?? current.severity_s;
    const nextO = data.occurrence_o ?? current.occurrence_o;
    const nextD = data.detection_d ?? current.detection_d;
    const nextRpnInitial = computeDfmeaRpn(nextS, nextO, nextD);

    const nextPostS = data.post_s !== undefined ? data.post_s : current.post_s;
    const nextPostO = data.post_o !== undefined ? data.post_o : current.post_o;
    const nextPostD = data.post_d !== undefined ? data.post_d : current.post_d;
    const postDefinedCount = [nextPostS, nextPostO, nextPostD].filter((v) => v !== null).length;
    if (postDefinedCount !== 0 && postDefinedCount !== 3) {
      throw new DfmeaLabError(
        'INCOMPLETE_POST_SOD',
        400,
        '措施后评分 post_s / post_o / post_d 必须同时完整填写或同时清空',
      );
    }
    const nextRpnResidual =
      nextPostS !== null && nextPostO !== null && nextPostD !== null
        ? computeDfmeaRpn(nextPostS, nextPostO, nextPostD)
        : null;

    const patch: Record<string, unknown> = {
      project_id: nextProjectId,
      product_sap_code: data.product_sap_code ?? current.product_sap_code,
      subsystem: data.subsystem ?? current.subsystem,
      function_desc: data.function_desc ?? current.function_desc,
      failure_mode: data.failure_mode ?? current.failure_mode,
      failure_effect: data.failure_effect ?? current.failure_effect,
      failure_cause: data.failure_cause ?? current.failure_cause,
      severity_s: nextS,
      occurrence_o: nextO,
      detection_d: nextD,
      rpn_initial: nextRpnInitial,
      recommended_action: data.recommended_action ?? current.recommended_action,
      owner_name: data.owner_name ?? current.owner_name,
      post_s: nextPostS,
      post_o: nextPostO,
      post_d: nextPostD,
      rpn_residual: nextRpnResidual,
      status: data.status ?? current.status,
      lock_version: current.lock_version + 1,
      updated_by_user_id: actor.numericUserId,
      updated_by_name: actorRoleLabel,
      updated_at: nowIso,
    };

    const res = await model.update(patch, {
      where: { id: data.id, lock_version: data.expected_lock_version },
      ...txOpts,
    });
    assertCasAffectedOne(res, `DFMEA ${current.dfmea_code}`, data.expected_lock_version);

    const updated = await model.findOne({ where: { id: data.id }, ...txOpts });
    return mapDfmeaRow(toPlain(updated ?? { ...toPlain(locked), ...patch }));
  });
}

export async function deleteDfmeaItem(
  db: Database,
  input: unknown,
  actor: DfmeaLabActor,
): Promise<{ deletedId: number }> {
  assertDfmeaDeleteAuthorized(actor, '删除 DFMEA 风险条目');

  const parsed = DfmeaDeleteSchema.safeParse(input);
  if (!parsed.success) {
    throw new DfmeaLabError('INVALID_DFMEA_DELETE', 400, 'DFMEA 删除参数核验失败', {
      issues: parsed.error.issues.slice(0, 4),
    });
  }
  const { id, expected_lock_version } = parsed.data;
  const model = getDfmeaModel(db);

  return runInTransaction(db, async (tx) => {
    const locked = await model.findOne({ where: { id }, ...buildLockTxOpts(tx) });
    if (!locked) {
      throw new DfmeaLabError('DFMEA_NOT_FOUND', 404, `DFMEA 条目 #${id} 不存在`);
    }
    const current = mapDfmeaRow(toPlain(locked));
    if (current.lock_version !== expected_lock_version) {
      throw new DfmeaLabError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `DFMEA ${current.dfmea_code} 已被并发修改，拒绝删除`,
      );
    }
    const deletedCount = await model.destroy({
      where: { id, lock_version: expected_lock_version },
      ...buildTxOpts(tx),
    });
    assertCasAffectedOne(deletedCount, `DFMEA ${current.dfmea_code}`, expected_lock_version);
    return { deletedId: id };
  });
}

/**
 * One-click convert a DFMEA preventive action into an `rd_ipd_tasks` WBS task.
 * - Strictly requires a real `rd_projects` record (NEVER falls back to product SAP code).
 * - Uses `FOR UPDATE` + CAS (`lock_version` & `linked_task_id IS NULL`) to prevent duplicate tasks.
 * - Retries task_code unique constraint conflicts (23505) OUTSIDE the transaction up to 3 attempts
 *   so PostgreSQL never enters an aborted-transaction (25P02) state under concurrent conversions.
 */
export async function convertDfmeaToIpdTask(
  db: Database,
  input: unknown,
  actor: DfmeaLabActor,
  nowMs = Date.now(),
): Promise<DfmeaConvertToTaskResult> {
  assertDfmeaWriteAuthorized(actor, 'DFMEA 预防措施一键转研发任务');

  const parsed = DfmeaConvertToTaskSchema.safeParse(input);
  if (!parsed.success) {
    throw new DfmeaLabError('INVALID_CONVERT_INPUT', 400, '转研发任务参数核验失败', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const data = parsed.data;
  if (data.planned_start && data.planned_end && data.planned_start > data.planned_end) {
    throw new DfmeaLabError('INVALID_TASK_DATES', 400, '计划开始日期不能晚于计划完成日期');
  }

  const dfmeaModel = getDfmeaModel(db);
  const taskModel = getIpdTasksModel(db);
  const year = new Date(nowMs).toISOString().slice(0, 4);
  const nowIso = new Date(nowMs).toISOString();
  const actorRoleLabel = deriveCanonicalRoleLabel(actor.roles, '研发工程师');

  let lastAttemptedCode = '';
  for (let attempt = 0; attempt < TASK_CODE_MAX_RETRIES; attempt++) {
    try {
      return await runInTransaction(db, async (tx) => {
        const txOpts = buildTxOpts(tx);
        const locked = await dfmeaModel.findOne({
          where: { id: data.id },
          ...buildLockTxOpts(tx),
        });
        if (!locked) {
          throw new DfmeaLabError('DFMEA_NOT_FOUND', 404, `DFMEA 条目 #${data.id} 不存在`);
        }
        const current = mapDfmeaRow(toPlain(locked));

        if (current.linked_task_id !== null) {
          throw new DfmeaLabError(
            'DFMEA_TASK_ALREADY_LINKED',
            409,
            `DFMEA ${current.dfmea_code} 已关联研发任务 #${current.linked_task_id}，禁止重复建任务`,
            { dfmea_id: current.id, linked_task_id: current.linked_task_id },
          );
        }
        if (current.lock_version !== data.expected_lock_version) {
          throw new DfmeaLabError(
            'OPTIMISTIC_LOCK_CONFLICT',
            409,
            `DFMEA ${current.dfmea_code} 已被其他工程师并发修改，请刷新后再转任务`,
            { expected_lock_version: data.expected_lock_version, current_lock_version: current.lock_version },
          );
        }

        const actionText = current.recommended_action.trim();
        if (!actionText) {
          throw new DfmeaLabError(
            'RECOMMENDED_ACTION_REQUIRED',
            400,
            `DFMEA ${current.dfmea_code} 尚未填写建议预防措施，无法转为研发任务`,
          );
        }

        const targetProjectRef =
          data.project_id !== undefined ? data.project_id : current.project_id;
        if (targetProjectRef === null || targetProjectRef === undefined || targetProjectRef === '') {
          throw new DfmeaLabError(
            'PROJECT_REQUIRED',
            400,
            `DFMEA ${current.dfmea_code} 尚未绑定研发项目，请先选择真实 IPD 项目后再转 WBS 任务`,
          );
        }
        const verifiedProject = await resolveAndVerifyProject(db, targetProjectRef, txOpts);
        if (current.project_id !== null && verifiedProject.id !== current.project_id) {
          throw new DfmeaLabError(
            'PROJECT_MISMATCH',
            409,
            `DFMEA ${current.dfmea_code} 已绑定项目 #${current.project_id}，禁止转为其他项目（#${verifiedProject.id}）的 WBS 任务`,
            { dfmea_project_id: current.project_id, requested_project_id: verifiedProject.id },
          );
        }

        const existingTasks = await taskModel.findAll(txOpts);
        const existingCodes = existingTasks.map((r: unknown) => String(toPlain(r).task_code ?? ''));
        const nextSeq = nextSeqNumber(existingCodes, /^TSK-\d{4}-(\d+)$/) + attempt;
        const taskCode = `TSK-${year}-${String(nextSeq).padStart(3, '0')}`;
        lastAttemptedCode = taskCode;

        const priority: 'P0' | 'P1' | 'P2' =
          data.priority ??
          (current.rpn_initial >= DFMEA_HIGH_RISK_RPN_THRESHOLD ||
          current.severity_s >= DFMEA_HIGH_RISK_SEVERITY_THRESHOLD
            ? 'P0'
            : current.rpn_initial >= 50
              ? 'P1'
              : 'P2');

        const ownerRole = data.owner_role ?? current.owner_name ?? actorRoleLabel;
        const assigneeName = data.assignee_name ?? ownerRole;
        const title = `[DFMEA ${current.dfmea_code}] ${actionText.slice(0, 120)}`;

        const createdTaskRaw = await taskModel.create(
          {
            task_code: taskCode,
            parent_task_id: null,
            project_id: verifiedProject.work_item_id,
            phase: data.phase ?? '开发',
            title,
            task_type: 'review_action',
            priority,
            status: 'todo',
            owner_role: ownerRole,
            assignee_name: assigneeName,
            planned_start: data.planned_start ?? null,
            planned_end: data.planned_end ?? null,
            actual_end: null,
            lock_version: 1,
          },
          txOpts,
        );
        const createdTaskPlain = toPlain(createdTaskRaw);
        const createdTaskId = parseSafeBigIntId(createdTaskPlain.id, 'rd_ipd_tasks.id');

        const nextStatus: DfmeaStatus =
          current.status === 'open' ? 'action_assigned' : current.status;
        const updatePatch = {
          project_id: current.project_id ?? verifiedProject.id,
          linked_task_id: createdTaskId,
          status: nextStatus,
          lock_version: current.lock_version + 1,
          updated_by_user_id: actor.numericUserId,
          updated_by_name: actorRoleLabel,
          updated_at: nowIso,
        };

        const updateRes = await dfmeaModel.update(updatePatch, {
          where: {
            id: current.id,
            lock_version: data.expected_lock_version,
            linked_task_id: null,
          },
          ...txOpts,
        });
        assertCasAffectedOne(updateRes, `DFMEA ${current.dfmea_code}`, data.expected_lock_version);

    const refreshed = await dfmeaModel.findOne({ where: { id: current.id }, ...txOpts });
        const updatedDfmea = mapDfmeaRow(toPlain(refreshed ?? { ...toPlain(locked), ...updatePatch }));
        return {
          dfmea: updatedDfmea,
          task: {
            id: createdTaskId,
            task_code: String(createdTaskPlain.task_code ?? taskCode),
            project_id: String(createdTaskPlain.project_id ?? verifiedProject.work_item_id),
            phase: String(createdTaskPlain.phase ?? data.phase ?? '开发'),
            title: String(createdTaskPlain.title ?? title),
            task_type: String(createdTaskPlain.task_type ?? 'review_action'),
            priority,
            status: String(createdTaskPlain.status ?? 'todo'),
            owner_role: String(createdTaskPlain.owner_role ?? ownerRole),
            assignee_name: String(createdTaskPlain.assignee_name ?? assigneeName),
          } satisfies DfmeaConvertedTaskSummary,
        };
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        if (attempt < TASK_CODE_MAX_RETRIES - 1) continue;
        throw new DfmeaLabError(
          'DUPLICATE_TASK_CODE',
          409,
          `研发任务编号并发冲突（${lastAttemptedCode}），请重试`,
          { task_code: lastAttemptedCode },
        );
      }
      throw err;
    }
  }

  throw new DfmeaLabError('DUPLICATE_TASK_CODE', 409, '研发任务编号分配冲突，请重试');
}
