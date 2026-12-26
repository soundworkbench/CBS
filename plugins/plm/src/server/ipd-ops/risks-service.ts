import { optionGuard } from '../admin-config/runtime';
import { buildLocalEditTrackingPatch, parseLocalEditedFields } from '../../shared/local-edit-fields';
import { guardNativeCreate, enqueueItem, enqueueRiskUpdate, markWritable } from '../meegle-writeback/item-edits';
import { allocationCodes, projectScope } from '../project-scope';
import type { Database } from '@nocobase/database';
import {
  IPD_RISK_LEVELS,
  IPD_RISK_STATUSES,
  IPD_SOURCE_SYSTEMS,
  IpdRiskCreateSchema,
  IpdRiskUpdateSchema,
  type IpdRiskFacets,
  type IpdRiskLevel,
  type IpdRiskListFilter,
  type IpdRiskListResponse,
  type IpdRiskRecord,
  type IpdRiskStatus,
  type IpdSourceSystem,
} from '../../shared/ipd-ops/wave2a';
import type { WorkbenchActor } from '../auth-helpers';
import { assertLinksClosed } from './entity-links';
import {
  IpdOpsServiceError,
  isUniqueConstraintError,
  nextSeqNumber,
  runInIpdOpsTransaction,
  toIso,
  toPlain,
} from './errors';
import { itemAssignment } from './responsible-person';
import { recordWorkItem } from './work-item-history';
import { notifyAssignees } from './work-item-notices';
import { assertZeroPiiWorkItemPayload } from './pii-check';

function getRisksModel(db: Database) {
  const col = db.getCollection('rd_ipd_risks');
  if (!col?.model) {
    throw new IpdOpsServiceError('IPD_RISKS_COLLECTION_MISSING', 500, 'rd_ipd_risks 数据表尚未注册');
  }
  return col.model;
}

export function mapRiskRow(raw: Record<string, any>): IpdRiskRecord {
  return {
    id: Number(raw.id ?? 0),
    localEditedFields: [...parseLocalEditedFields(raw.local_edited_fields)].sort(),
    riskCode: String(raw.risk_code ?? ''),
    probability: IPD_RISK_LEVELS.includes(raw.probability) ? raw.probability : null,
    impact: IPD_RISK_LEVELS.includes(raw.impact) ? raw.impact : null,
    linkedTaskId: raw.linked_task_id ? Number(raw.linked_task_id) : null,
    linkedTaskCode: raw.linked_task_code ?? null,
    projectId: raw.project_id ? String(raw.project_id) : null,
    title: String(raw.title ?? ''),
    description: String(raw.description ?? ''),
    riskType: raw.risk_type ?? undefined,
    riskLevel: (raw.risk_level || 'medium') as IpdRiskLevel,
    mitigationPlan: String(raw.mitigation_plan ?? ''),
    ownerRole: String(raw.owner_role ?? ''),
    verificationNode: raw.verification_node ?? null,
    ownerUserId: raw.owner_user_id ?? null,
    ownerName: String(raw.owner_name ?? ''),
    ownerDepartmentName: raw.owner_department_name ?? undefined,
    dueDate: raw.due_date ? String(raw.due_date) : null,
    status: (raw.status || 'monitoring') as IpdRiskStatus,
    sourceSystem: (raw.source_system === 'meegle' ? 'meegle' : 'native') as IpdSourceSystem,
    externalWorkItemId: raw.external_work_item_id ? String(raw.external_work_item_id) : null,
    externalItemType: raw.external_item_type ? String(raw.external_item_type) : null,
    lockVersion: Number(raw.lock_version ?? 1),
    syncedAt: raw.synced_at ? toIso(raw.synced_at) : null,
    createdAt: toIso(raw.createdAt ?? raw.created_at),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at),
  };
}

function createZeroFacets(): IpdRiskFacets {
  const byLevel = {} as Record<IpdRiskLevel, number>;
  for (const v of IPD_RISK_LEVELS) byLevel[v] = 0;
  const byStatus = {} as Record<IpdRiskStatus, number>;
  for (const v of IPD_RISK_STATUSES) byStatus[v] = 0;
  const bySourceSystem = {} as Record<IpdSourceSystem, number>;
  for (const v of IPD_SOURCE_SYSTEMS) bySourceSystem[v] = 0;
  return { byLevel, byStatus, bySourceSystem };
}

export async function listIpdRisks(
  db: Database,
  filter: IpdRiskListFilter = {},
): Promise<IpdRiskListResponse> {
  const riskLevel = (filter.riskLevel ?? '').trim();
  const status = (filter.status ?? '').trim();
  const projectId = (filter.projectId ?? '').trim();
  const sourceSystem = (filter.sourceSystem ?? '').trim();
  const keyword = (filter.search ?? filter.q ?? '').trim().toLowerCase();

  const col = db.getCollection('rd_ipd_risks');
  const rows = col
    ? await col.model.findAll({
        ...(projectId ? { where: { project_id: projectId } } : {}),
        order: [['id', 'DESC']],
      })
    : [];
  const all = rows.filter(r => !toPlain(r).deleted_at).map((r: any) => mapRiskRow(toPlain(r)));

  const baseScoped = all.filter((item) => {
    if (projectId && item.projectId !== projectId) return false;
    if (keyword) {
      const hit =
        item.riskCode.toLowerCase().includes(keyword) ||
        item.title.toLowerCase().includes(keyword) ||
        item.description.toLowerCase().includes(keyword) ||
        item.mitigationPlan.toLowerCase().includes(keyword) ||
        item.ownerName.toLowerCase().includes(keyword) ||
        (item.projectId ?? '').toLowerCase().includes(keyword);
      if (!hit) return false;
    }
    return true;
  });

  const facets = createZeroFacets();
  for (const item of baseScoped) {
    if (item.riskLevel in facets.byLevel) facets.byLevel[item.riskLevel] += 1;
    if (item.status in facets.byStatus) facets.byStatus[item.status] += 1;
    if (item.sourceSystem in facets.bySourceSystem) facets.bySourceSystem[item.sourceSystem] += 1;
  }

  const items = baseScoped.filter((item) => {
    if (riskLevel && riskLevel !== 'ALL' && item.riskLevel !== riskLevel) return false;
    if (status && status !== 'ALL' && item.status !== status) return false;
    if (sourceSystem && sourceSystem !== 'ALL' && item.sourceSystem !== sourceSystem) return false;
    return true;
  });

  const openCount = items.filter((r) => r.status !== 'closed').length;
  const highRiskCount = items.filter((r) => r.status !== 'closed' && r.riskLevel === 'high').length;
  await markWritable(db, items.filter(item => !item.localEditedFields?.includes('project_id')));

  return {
    total: items.length,
    openCount,
    highRiskCount,
    facets,
    items,
  };
}

export async function createIpdRisk(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
  // A caller that owns the transaction also holds the creation lock and retries number conflicts.
  outer?: unknown,
  // Derived records stay local and are never queued for Meegle creation.
  localOnly = false,
): Promise<IpdRiskRecord> {
  assertZeroPiiWorkItemPayload(input, '项目风险');

  const parsed = IpdRiskCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_IPD_RISK', 400, '项目风险参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  (await optionGuard(db, 'risk_type', data.riskType, outer))();
  const model = getRisksModel(db);
  const year = new Date(nowMs).toISOString().slice(0, 4);
  const insert = (fn: (transaction?: unknown) => Promise<IpdRiskRecord>) =>
    outer ? fn(outer) : runInIpdOpsTransaction(db, 'rd_ipd_risks:create', fn);

  for (let attempt = 0; attempt < 3; attempt++) {
    let lastCode = data.riskCode ?? '';
    try {
      return await insert(async (transaction) => {
        const txOpts = transaction ? { transaction } : {};
        const existingRows = (await model.findAll({
          ...txOpts, raw: true, attributes: ['risk_code'],
        })).map((r: any) => mapRiskRow(toPlain(r)));

        const riskCode =
          data.riskCode ??
          `RSK-${year}-${String(
            nextSeqNumber(
              projectScope(db) || model.unscoped ? await allocationCodes(db, 'rd_ipd_risks', 'risk_code', txOpts) : existingRows.map((r) => r.riskCode),
              /^RSK-\d{4}-(\d+)$/,
            ),
          ).padStart(3, '0')}`;
        lastCode = riskCode;

        if (existingRows.some((r) => r.riskCode === riskCode)) {
          throw new IpdOpsServiceError('DUPLICATE_RISK_CODE', 409, `风险编号已存在：${riskCode}`, {
            riskCode,
          });
        }

        const now = new Date(nowMs);
        const created = await model.create(
          {
            risk_code: riskCode,
            project_id: data.projectId ?? null,
            title: data.title,
            description: data.description,
            ...(data.riskType && { risk_type: data.riskType }),
            risk_level: data.riskLevel,
            probability: data.probability ?? null,
            impact: data.impact ?? null,
            mitigation_plan: data.mitigationPlan,
            owner_role: data.ownerRole ?? null,
            verification_node: data.verificationNode ?? null,
            ...await itemAssignment(db, transaction, data, actor),
            due_date: data.dueDate ?? null,
            status: data.status,
            source_system: 'native',
            created_by_user_id: actor.userId,
            external_work_item_id: null,
            external_item_type: null,
            lock_version: 1,
            synced_at: null,
            created_at: now,
            updated_at: now,
          },
          txOpts,
        );
        const saved = toPlain(created);
        if (!localOnly) await enqueueItem(db, transaction, actor, 'risk', saved);
        await recordWorkItem(db, transaction, 'risk', actor, undefined, saved);
        notifyAssignees(db, transaction, 'risk', actor, [{ after: saved }]);
        return mapRiskRow(saved);
      });
    } catch (err) {
      const isConflict =
        isUniqueConstraintError(err) ||
        (err instanceof IpdOpsServiceError && err.code === 'DUPLICATE_RISK_CODE');
      if (!outer && !data.riskCode && isConflict && attempt < 2) {
        continue;
      }
      if (isUniqueConstraintError(err)) {
        throw new IpdOpsServiceError('DUPLICATE_RISK_CODE', 409, `风险编号已存在：${lastCode}`, {
          riskCode: lastCode,
        });
      }
      throw err;
    }
  }

  throw new IpdOpsServiceError('DUPLICATE_RISK_CODE', 409, '风险编号分配冲突，请重试');
}

export async function updateIpdRisk(
  db: Database,
  id: number,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
  outer?: unknown,
): Promise<IpdRiskRecord> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new IpdOpsServiceError('INVALID_RISK_ID', 400, '风险 ID 无效');
  }
  assertZeroPiiWorkItemPayload(input, '项目风险');

  const parsed = IpdRiskUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_IPD_RISK_UPDATE', 400, '更新项目风险参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const checkType = await optionGuard(db, 'risk_type', data.riskType, outer);
  const model = getRisksModel(db);

  return runInIpdOpsTransaction(db, `rd_ipd_risks:${id}`, async (transaction) => {
    const txOpts = transaction ? { transaction } : {};
    const row = await model.findOne({ where: { id }, ...txOpts, lock: !!transaction });
    if (!row) {
      throw new IpdOpsServiceError('RISK_NOT_FOUND', 404, `未找到项目风险 #${id}`);
    }
    const before = toPlain(row);
    const existing = mapRiskRow(before);
    const moving = data.projectId !== undefined && data.projectId !== existing.projectId;
    if (moving) {
      await projectScope(db)?.requireProject(existing.projectId);
      await projectScope(db)?.requireProject(data.projectId);
      if (existing.linkedTaskId) throw new IpdOpsServiceError('RISK_TASK_PROJECT_LOCKED', 409, '已关联处置任务，不能更换风险所属项目');
    }
    checkType(existing.riskType);

    if (existing.lockVersion !== data.lockVersion) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `风险 ${existing.riskCode} 已被其他成员更新（当前版本 v${existing.lockVersion}，提交版本 v${data.lockVersion}），请刷新后重试`,
        {
          riskId: id,
          riskCode: existing.riskCode,
          currentLockVersion: existing.lockVersion,
          expectedLockVersion: data.lockVersion,
        },
      );
    }

    if (data.status === 'closed' && existing.status !== 'closed' && !data.forceClose) {
      await assertLinksClosed(db, 'risk', id, transaction);
    }

    const now = new Date(nowMs);
    const updates = {
      ...(data.projectId !== undefined && { project_id: data.projectId }),
      ...(data.title !== undefined && { title: data.title }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.riskType && { risk_type: data.riskType }),
      ...(data.probability !== undefined && { probability: data.probability }),
      ...(data.impact !== undefined && { impact: data.impact }),
      ...(data.riskLevel !== undefined && { risk_level: data.riskLevel }),
      ...(data.mitigationPlan !== undefined && { mitigation_plan: data.mitigationPlan }),
      ...(data.ownerRole !== undefined && { owner_role: data.ownerRole }),
      ...(data.verificationNode !== undefined && { verification_node: data.verificationNode }),
      ...await itemAssignment(db, transaction, data),
      ...(data.dueDate !== undefined && { due_date: data.dueDate }),
      ...(data.status !== undefined && { status: data.status }),
      lock_version: existing.lockVersion + 1,
      updated_at: now,
    };

    let hint;
    if (existing.sourceSystem === 'meegle') {
      const original = toPlain(row);
      Object.assign(updates, buildLocalEditTrackingPatch(original, updates, [
        'project_id', 'title', 'description', 'risk_type', 'risk_level', 'probability', 'impact', 'mitigation_plan',
        'owner_name', 'owner_user_id', 'owner_department_name', 'due_date', 'status',
      ], actor.userId ?? '', nowMs));
      if (!moving) hint = await enqueueRiskUpdate(db, transaction, actor, original, updates);
    } else {
      await guardNativeCreate(db, transaction, 'risk', String(id));
    }
    const updateRes = await model.update(updates, {
      where: { id, lock_version: data.lockVersion },
      ...txOpts,
    });
    const affected = Array.isArray(updateRes) ? Number(updateRes[0]) : Number(updateRes ?? 0);
    if (affected === 0) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `风险 ${existing.riskCode} 发生并发更新冲突，请刷新后重试`,
        { riskId: id, expectedLockVersion: data.lockVersion },
      );
    }

    const after = { ...before, ...updates };
    await recordWorkItem(db, transaction, 'risk', actor, before, after);
    notifyAssignees(db, transaction, 'risk', actor, [{ before, after }]);
    const refreshed = await model.findOne({ where: { id }, ...txOpts });
    const result = mapRiskRow(refreshed ? toPlain(refreshed) : after);
    return { ...result, ...hint };
  }, outer);
}

export { deleteIpdRisk } from './soft-delete';
