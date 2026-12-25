import { getProjectStagesForTemplate, stageTemplateKey } from '../../shared/projectStages';
import { editableProjectLines } from '../../shared/product-lines';
import { readPlatformLines } from '../platform-lines';
import { readSelectableDirectory } from './employee-directory-service';
import { optionCode, optionGuard } from '../admin-config/runtime';
import { projectScope } from '../project-scope';
import { weeklyFields } from '../../shared/weekly';
import { captureWeekly, weeklyColumns } from '../weekly';
import { channelOf, enqueueEdits } from '../meegle-writeback/enqueue';
import type { Database } from '@nocobase/database';
import {
  UpdateIpdProjectInputSchema,
  type IpdActor,
  type IpdNodeAuditLog,
  type IpdProjectRecord,
  type UpdateIpdProjectInput,
} from '../../shared/ipd/index';
import { mergeLocalEditedFields, parseLocalEditedFields } from '../../shared/local-edit-fields';
import {
  IpdServiceError,
  assertZeroPiiPayload,
  buildLockTxOpts,
  parseJsonObject,
  requireCollection,
  runInTransaction,
  toPlainRow,
} from './ipd-error';
import { mapAuditRow, mapProjectRow, normalizeProjectCategory } from './ipd-mappers';

export * from './workflow-node-service';
export * from './ipd-project-create';

export {
  addNodeComment,
  bindNodeDeliverable,
  togglePreReviewItem,
  type AddNodeCommentResult,
  type BindNodeDeliverableResult,
  type TogglePreReviewItemResult,
} from './ipd-node-collab-service';

export interface UpdateIpdProjectResult {
  project: IpdProjectRecord;
  auditLog: IpdNodeAuditLog;
  changedFields: string[];
}

/**
 * Updates core project metadata on BOTH native and Feishu-synced (`meegle`) projects
 * with strict Zod allowlist, Zero-PII check, row-level LOCK.UPDATE + optimistic CAS
 * (`expectedLockVersion`), immutable audit logging in the same transaction, and
 * `local_edited_fields` tracking + `raw_json` mirroring for synced projects so
 * inbound Meegle syncs preserve every locally edited column.
 */
export async function updateIpdProject(
  db: Database,
  rawInput: UpdateIpdProjectInput,
  actor: IpdActor & { sourceChannel?: 'mcp' | 'workbench' },
  nowMs = Date.now(),
): Promise<UpdateIpdProjectResult> {
  const parsed = UpdateIpdProjectInputSchema.extend({
    projectCategory: UpdateIpdProjectInputSchema.shape.projectCategory.or(optionCode),
  }).safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `更新研发项目参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  const checkCategory = await optionGuard(db, 'project_category', input.projectCategory);
  await projectScope(db)?.requireProject(input.projectId);
  const actorUserId = typeof actor.userId === 'string' ? actor.userId.trim() : '';
  if (!actorUserId) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHENTICATED',
      403,
      '更新研发项目需要有效的已认证内部用户标识（userId 不可为空）',
    );
  }

  if (input.productLine !== undefined) {
    if (input.lineName !== undefined && input.lineName !== input.productLine) {
      throw new IpdServiceError('INVALID_INPUT', 400, '产品线参数不一致');
    }
    input.lineName = input.productLine;
  }
  if (input.projectLevel !== undefined) {
    const keyProject = input.projectLevel === 'company';
    if (input.isKeyProject !== undefined && input.isKeyProject !== keyProject) {
      throw new IpdServiceError('INVALID_INPUT', 400, '项目等级参数不一致');
    }
    input.isKeyProject = keyProject;
  }
  if (input.lpdtRoleCode) {
    const { entries } = await readSelectableDirectory(db);
    const matches = entries.filter(person => person.userId === input.lpdtRoleCode || person.name === input.lpdtRoleCode);
    if (matches.length !== 1) {
      assertZeroPiiPayload(input.lpdtRoleCode, '项目负责人');
      throw new IpdServiceError('INVALID_INPUT', 400, '请从组织目录选择唯一的项目负责人');
    }
    input.lpdtRoleCode = matches[0].name;
  }

  assertZeroPiiPayload(
    {
      name: input.name,
      stage: input.stage,
      lineName: input.lineName,
      lpdtRoleCode: input.lpdtRoleCode,
      planningProductCode: input.planningProductCode,
      weekly: input.weekly,
    },
    '研发项目更新内容',
  );

  if (input.lineName && !editableProjectLines(await readPlatformLines(db)).includes(input.lineName)) {
    const prior = await requireCollection(db, 'rd_projects').model.findAll({
      attributes: ['line_name'], where: { line_name: input.lineName }, limit: 1,
    });
    if (!prior.length) throw new IpdServiceError('INVALID_INPUT', 400, '请选择有效的产品线');
  }

  return runInTransaction(db, async (transaction) => {
    const txOpts = { transaction };
    const lockOpts = buildLockTxOpts(transaction);
    const projCol = requireCollection(db, 'rd_projects');
    const auditCol = requireCollection(db, 'rd_node_audit_logs');

    const projRow = await projCol.model.findOne({
      where: { work_item_id: input.projectId },
      ...lockOpts,
    });
    if (!projRow) {
      throw new IpdServiceError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${input.projectId}`, {
        projectId: input.projectId,
      });
    }
    const existing = toPlainRow(projRow);

    const currentLockVersion = Number(existing.lock_version ?? 1);
    if (currentLockVersion !== input.expectedLockVersion) {
      throw new IpdServiceError(
        'VERSION_CONFLICT',
        409,
        `项目 ${input.projectId} 已被其他成员更新（期望 v${input.expectedLockVersion}，当前 v${currentLockVersion}），请刷新后重试`,
        {
          projectId: input.projectId,
          expectedLockVersion: input.expectedLockVersion,
          actualLockVersion: currentLockVersion,
        },
      );
    }

    const rawJson = parseJsonObject<Record<string, any>>(existing.raw_json) ?? {};
    if (input.stage) {
      const template = stageTemplateKey({
        templateKey: String(existing.template_key ?? rawJson.templateKey ?? rawJson.project?.templateKey ?? '').trim(),
        tpl: String(existing.template_name ?? rawJson.project?.tpl ?? ''),
      });
      if (!getProjectStagesForTemplate(template).some(s => s.shortLabel === input.stage || s.label === input.stage)) {
        throw new IpdServiceError('INVALID_INPUT', 400, '所选阶段不属于当前项目流程');
      }
    }

    const patch: Record<string, unknown> = {};
    const beforeSnapshot: Record<string, unknown> = {};
    const afterSnapshot: Record<string, unknown> = {};
    const isSynced = String(existing.source ?? 'meegle') !== 'native' && existing.data_source !== 'native';
    const changedFields: string[] = [];

    const applyField = (col: string, nextVal: unknown, currentVal: unknown) => {
      if (nextVal === undefined) return;
      const curNorm = currentVal === undefined ? null : currentVal;
      // Pinning the upstream value is itself a change, even when the dates coincide.
      const pinDate = col === 'planned_release_date' && isSynced && nextVal !== null
        && !parseLocalEditedFields(existing.local_edited_fields).has(col);
      // A workflow node may currently mask the stored stage.
      const pinStage = col === 'stage' && input.localOnly && !parseLocalEditedFields(existing.local_edited_fields).has(col);
      if (nextVal === curNorm && !pinDate && !pinStage) return;
      patch[col] = nextVal;
      beforeSnapshot[col] = curNorm;
      afterSnapshot[col] = nextVal;
      changedFields.push(col);
    };

    for (const { key, column } of weeklyFields) {
      applyField(column, input.weekly?.[key], existing[column]);
    }
    applyField('name', input.name, existing.name ?? '');
    applyField('stage', input.stage, existing.stage ?? '');
    applyField('status', input.status, existing.status ?? 'open');
    applyField('line_name', input.lineName, existing.line_name ?? '');
    applyField(
      'planned_release_date',
      input.plannedReleaseDate,
      existing.planned_release_date ?? null,
    );
    applyField('pvt_date', input.pvtDate, existing.pvt_date ?? null);
    applyField('lpdt_role_code', input.lpdtRoleCode, existing.lpdt_role_code ?? null);
    if (input.projectMembers && JSON.stringify(input.projectMembers) !== JSON.stringify(existing.project_members ?? [])) {
      applyField('project_members', input.projectMembers, existing.project_members ?? []);
    }
    const wasKey = Boolean(existing.is_key_project) || (isSynced && rawJson.project?.lv === '公司级'
      && !parseLocalEditedFields(existing.local_edited_fields).has('is_key_project'));
    applyField('is_key_project', input.isKeyProject, wasKey);
    const currentCategory = normalizeProjectCategory(
      (typeof existing.project_category === 'string' && existing.project_category.trim()) ||
        rawJson.project?.category,
      existing.status,
      rawJson.project?.fin,
    );
    checkCategory(currentCategory);
    applyField('project_category', input.projectCategory, currentCategory);
    applyField('grade', input.grade, existing.grade ?? 'A');
    applyField(
      'planning_product_code',
      input.planningProductCode,
      existing.planning_product_code ?? null,
    );

    if (changedFields.length === 0) {
      throw new IpdServiceError('NO_CHANGES', 400, '未检测到任何字段变更');
    }

    const nowDate = new Date(nowMs);
    if (isSynced || (input.localOnly && 'stage' in patch)) {
      patch.local_edited_fields = mergeLocalEditedFields(existing.local_edited_fields, changedFields);
      patch.local_edited_at = nowDate;
      patch.local_edited_by = actorUserId;
    }

    // Mirror edited metadata into raw_json.project & raw_json.roadmap so snapshot projection stays 100% consistent
    let rawJsonTouched = false;
    const nextRawJson: Record<string, any> = { ...rawJson };
    if (isSynced && 'stage' in patch) {
      nextRawJson.localStageOverride = Boolean(input.localOnly);
      rawJsonTouched = true;
    }
    if (rawJson.project !== null && (rawJson.project || 'stage' in patch || 'is_key_project' in patch)) {
      const nextProj = { ...rawJson.project };
      if ('project_members' in patch) nextProj.projectMembers = patch.project_members;
      if ('name' in patch) nextProj.n = patch.name;
      if ('stage' in patch) nextProj.st = patch.stage;
      if ('status' in patch) nextProj.fin = patch.status === 'done' || patch.status === 'archived' ? 1 : 0;
      if ('line_name' in patch) nextProj.ln = patch.line_name;
      if ('is_key_project' in patch) nextProj.lv = patch.is_key_project ? '公司级' : '部门级';
      if ('project_category' in patch) nextProj.category = patch.project_category;
      if ('planned_release_date' in patch) nextProj.rel = patch.planned_release_date;
      if ('lpdt_role_code' in patch) nextProj.lpdtRoleCode = patch.lpdt_role_code;
      nextRawJson.project = nextProj;
      rawJsonTouched = true;
    }
    if (rawJson.roadmap && typeof rawJson.roadmap === 'object') {
      const nextRm = { ...rawJson.roadmap };
      if ('name' in patch) nextRm.n = patch.name;
      if ('stage' in patch) nextRm.st = patch.stage;
      if ('line_name' in patch) nextRm.ln = patch.line_name;
      if ('is_key_project' in patch) nextRm.lv = patch.is_key_project ? '公司级' : '部门级';
      if ('planned_release_date' in patch) nextRm.rel = patch.planned_release_date;
      if ('pvt_date' in patch) nextRm.pvt = patch.pvt_date;
      if ('lpdt_role_code' in patch) nextRm.owner = patch.lpdt_role_code ?? undefined;
      nextRawJson.roadmap = nextRm;
      rawJsonTouched = true;
    }
    if (rawJsonTouched) {
      patch.raw_json = nextRawJson;
    }

    const nextLockVersion = currentLockVersion + 1;
    patch.lock_version = nextLockVersion;

    const updateRes = await projCol.model.update(patch, {
      where: {
        work_item_id: input.projectId,
        lock_version: currentLockVersion,
      },
      ...txOpts,
    });
    const affected = Array.isArray(updateRes) ? Number(updateRes[0] ?? 0) : Number(updateRes ?? 0);
    if (affected !== 1) {
      throw new IpdServiceError(
        'VERSION_CONFLICT',
        409,
        `项目 ${input.projectId} 已被其他会话并发更新，请刷新后重试`,
        {
          projectId: input.projectId,
          expectedLockVersion: input.expectedLockVersion,
        },
      );
    }

    const createdAudit = await auditCol.model.create(
      {
        project_work_item_id: input.projectId,
        node_key: '__project__',
        action: 'project_updated',
        actor_user_id: actorUserId,
        actor_role: actor.role,
        source_channel: channelOf(actor),
        before_json: { ...beforeSnapshot, lock_version: currentLockVersion },
        after_json: {
          ...afterSnapshot,
          lock_version: nextLockVersion,
          changedFields,
          ...(isSynced ? { localEditedFields: patch.local_edited_fields } : {}),
        },
        idempotency_key: null,
      },
      txOpts,
    );

    if (weeklyColumns.some(column => column in patch)) {
      await captureWeekly(db, transaction, input.projectId, nowDate);
    }
    if (isSynced && !input.localOnly) await enqueueEdits(db, transaction, actor, [{ kind: 'project', row: existing, patch }]);
    const refreshed = await projCol.model.findOne({
      where: { work_item_id: input.projectId },
      ...txOpts,
    });

    return {
      project: mapProjectRow(refreshed ? toPlainRow(refreshed) : { ...existing, ...patch }),
      auditLog: mapAuditRow(toPlainRow(createdAudit)),
      changedFields,
    };
  });
}
