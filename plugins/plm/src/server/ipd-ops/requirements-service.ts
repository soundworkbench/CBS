import { enqueueItem, trackItem, markWritable } from '../meegle-writeback/item-edits';
import { acceptanceTransition, canAccept, type AcceptanceViewer } from './requirement-acceptance';
import { allocationCodes, projectScope } from '../project-scope';
import type { Database } from '@nocobase/database';
import {
  pendingAcceptance,
  IPD_REQ_LAYERS,
  IPD_REQ_PRIORITIES,
  IPD_REQ_SOURCES,
  IPD_REQ_STATUSES,
  IPD_SOURCE_SYSTEMS,
  IpdRequirementCreateSchema,
  IpdRequirementUpdateSchema,
  type IpdReqLayer,
  type IpdReqPriority,
  type IpdReqSource,
  type IpdReqStatus,
  type IpdRequirementFacets,
  type IpdRequirementListFilter,
  type IpdRequirementListResponse,
  type IpdRequirementRecord,
  type IpdSourceSystem,
} from '../../shared/ipd-ops/wave2a';
import type { WorkbenchActor } from '../auth-helpers';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import {
  IpdOpsServiceError,
  isUniqueConstraintError,
  nextSeqNumber,
  runInIpdOpsTransaction,
  toIso,
  toPlain,
} from './errors';
import { assertZeroPiiWorkItemPayload } from './pii-check';

const MAX_REQ_DEPTH = 8;

function getRequirementsModel(db: Database) {
  const col = db.getCollection('rd_ipd_requirements');
  if (!col?.model) {
    throw new IpdOpsServiceError(
      'IPD_REQUIREMENTS_COLLECTION_MISSING',
      500,
      'rd_ipd_requirements 数据表尚未注册',
    );
  }
  return col.model;
}

export function mapRequirementRow(raw: Record<string, any>, viewer: AcceptanceViewer = {}): IpdRequirementRecord {
  return {
    id: Number(raw.id ?? 0),
    canAccept: canAccept(raw, viewer),
    returnReason: raw.return_reason ?? undefined,
    reqCode: String(raw.req_code ?? ''),
    parentReqId:
      raw.parent_req_id !== null && raw.parent_req_id !== undefined
        ? Number(raw.parent_req_id)
        : null,
    projectId: raw.project_id ? String(raw.project_id) : null,
    title: String(raw.title ?? ''),
    description: String(raw.description ?? ''),
    targetVersion: String(raw.target_version ?? ''),
    reqLayer: (raw.req_layer || 'product') as IpdReqLayer,
    source: (raw.source || '内部优化') as IpdReqSource,
    priority: (raw.priority || 'P1') as IpdReqPriority,
    status: (raw.status || '待评审') as IpdReqStatus,
    ownerName: String(raw.owner_name ?? ''),
    linkedTaskCount: Number(raw.linked_task_count ?? 0),
    sourceSystem: (raw.source_system === 'meegle' ? 'meegle' : 'native') as IpdSourceSystem,
    externalWorkItemId: raw.external_work_item_id ? String(raw.external_work_item_id) : null,
    externalItemType: raw.external_item_type ? String(raw.external_item_type) : null,
    lockVersion: Number(raw.lock_version ?? 1),
    syncedAt: raw.synced_at ? toIso(raw.synced_at) : null,
    createdAt: toIso(raw.createdAt ?? raw.created_at),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at),
  };
}

function createZeroFacets(): IpdRequirementFacets {
  const byLayer = {} as Record<IpdReqLayer, number>;
  for (const v of IPD_REQ_LAYERS) byLayer[v] = 0;
  const bySource = {} as Record<IpdReqSource, number>;
  for (const v of IPD_REQ_SOURCES) bySource[v] = 0;
  const byPriority = {} as Record<IpdReqPriority, number>;
  for (const v of IPD_REQ_PRIORITIES) byPriority[v] = 0;
  const byStatus = {} as Record<IpdReqStatus, number>;
  for (const v of IPD_REQ_STATUSES) byStatus[v] = 0;
  const bySourceSystem = {} as Record<IpdSourceSystem, number>;
  for (const v of IPD_SOURCE_SYSTEMS) bySourceSystem[v] = 0;
  return { byLayer, bySource, byPriority, byStatus, bySourceSystem };
}

function assertNoReqCycle(
  byId: Map<number, Pick<IpdRequirementRecord, 'id' | 'parentReqId'>>,
  reqId: number,
  proposedParentId: number | null,
): void {
  if (proposedParentId === null) return;
  if (proposedParentId === reqId) {
    throw new IpdOpsServiceError('REQ_CYCLE_DETECTED', 400, `需求 #${reqId} 不能将自身设为父需求`, {
      reqId,
      proposedParentId,
    });
  }
  const visited = new Set<number>([reqId]);
  let cursor: number | null = proposedParentId;
  let hops = 0;
  while (cursor !== null) {
    if (visited.has(cursor)) {
      throw new IpdOpsServiceError(
        'REQ_CYCLE_DETECTED',
        400,
        `检测到需求父子循环依赖（需求 #${reqId} -> 父需求 #${proposedParentId}）`,
        { reqId, proposedParentId, cycleNodeId: cursor },
      );
    }
    visited.add(cursor);
    hops += 1;
    if (hops > MAX_REQ_DEPTH) {
      throw new IpdOpsServiceError(
        'REQ_DEPTH_EXCEEDED',
        400,
        `需求层级超过最大限制（${MAX_REQ_DEPTH} 层）`,
        { reqId, proposedParentId, maxDepth: MAX_REQ_DEPTH },
      );
    }
    const parent = byId.get(cursor);
    cursor = parent ? parent.parentReqId : null;
  }
}

async function loadTaskCountsByRequirementRef(
  db: Database,
  projectId: string,
): Promise<Map<string, number>> {
  const countsByKey = new Map<string, number>();
  const taskCol = db.getCollection('rd_ipd_tasks');
  if (!taskCol?.model) return countsByKey;

  if (!projectScope(db) && isPostgresDb(db)) {
    try {
      const sql = projectId
        ? `SELECT requirement_id, COUNT(*)::int AS cnt
           FROM rd_ipd_tasks
           WHERE deleted_at IS NULL AND project_id = $1 AND requirement_id IS NOT NULL AND btrim(requirement_id) <> ''
           GROUP BY requirement_id`
        : `SELECT requirement_id, COUNT(*)::int AS cnt
           FROM rd_ipd_tasks
           WHERE deleted_at IS NULL AND requirement_id IS NOT NULL AND btrim(requirement_id) <> ''
           GROUP BY requirement_id`;
      const rows = await runPgSelect<{ requirement_id: string; cnt: number }>(
        db,
        sql,
        projectId ? [projectId] : [],
      );
      for (const r of rows) {
        const ref = String(r.requirement_id ?? '').trim();
        if (ref) countsByKey.set(ref, Number(r.cnt ?? 0));
      }
      return countsByKey;
    } catch {
      // Fall back to ORM scan when running against mock or unmigrated DB
    }
  }

  try {
    const taskRows = await taskCol.model.findAll(
      projectId ? { where: { project_id: projectId } } : {},
    );
    for (const tr of taskRows) {
      const plain = toPlain(tr);
      const reqRef = plain.requirement_id ? String(plain.requirement_id).trim() : '';
      if (!reqRef) continue;
      countsByKey.set(reqRef, (countsByKey.get(reqRef) ?? 0) + 1);
    }
  } catch {
    // Fall back to persisted linked_task_count
  }
  return countsByKey;
}

export async function listIpdRequirements(
  db: Database,
  filter: IpdRequirementListFilter = {},
  viewer: AcceptanceViewer = {},
): Promise<IpdRequirementListResponse> {
  const reqLayer = (filter.reqLayer ?? '').trim();
  const source = (filter.source ?? '').trim();
  const priority = (filter.priority ?? '').trim();
  const status = (filter.status ?? '').trim();
  const projectId = (filter.projectId ?? '').trim();
  const sourceSystem = (filter.sourceSystem ?? '').trim();
  const parentReqId = filter.parentReqId;
  const keyword = (filter.search ?? filter.q ?? '').trim().toLowerCase();

  const col = db.getCollection('rd_ipd_requirements');
  const [rows, countsByKey] = await Promise.all([
    col
      ? col.model.findAll({
          ...(projectId ? { where: { project_id: projectId } } : {}),
          order: [['id', 'DESC']],
        })
      : Promise.resolve([]),
    loadTaskCountsByRequirementRef(db, projectId),
  ]);
  let all = rows.map((r: any) => mapRequirementRow(toPlain(r), viewer));
  await markWritable(db, all);

  if (countsByKey.size > 0 && all.length > 0) {
    all = all.map((req) => {
      const byIdCount = countsByKey.get(String(req.id)) ?? 0;
      const byCodeCount = countsByKey.get(req.reqCode) ?? 0;
      const dynamicCount = byIdCount + byCodeCount;
      return dynamicCount > 0
        ? { ...req, linkedTaskCount: Math.max(req.linkedTaskCount, dynamicCount) }
        : req;
    });
  }

  const baseScoped = all.filter((item) => {
    if (projectId && item.projectId !== projectId) return false;
    if (parentReqId !== undefined && item.parentReqId !== parentReqId) return false;
    if (keyword) {
      const hit =
        item.reqCode.toLowerCase().includes(keyword) ||
        item.title.toLowerCase().includes(keyword) ||
        item.description.toLowerCase().includes(keyword) ||
        item.ownerName.toLowerCase().includes(keyword) ||
        (item.projectId ?? '').toLowerCase().includes(keyword);
      if (!hit) return false;
    }
    return true;
  });

  const facets = createZeroFacets();
  for (const item of baseScoped) {
    if (item.reqLayer in facets.byLayer) facets.byLayer[item.reqLayer] += 1;
    if (item.source in facets.bySource) facets.bySource[item.source] += 1;
    if (item.priority in facets.byPriority) facets.byPriority[item.priority] += 1;
    if (item.status in facets.byStatus) facets.byStatus[item.status] += 1;
    if (item.sourceSystem in facets.bySourceSystem) facets.bySourceSystem[item.sourceSystem] += 1;
  }

  const items = baseScoped.filter((item) => {
    if (reqLayer && reqLayer !== 'ALL' && item.reqLayer !== reqLayer) return false;
    if (source && source !== 'ALL' && item.source !== source) return false;
    if (priority && priority !== 'ALL' && item.priority !== priority) return false;
    if (status && status !== 'ALL' && item.status !== status) return false;
    if (sourceSystem && sourceSystem !== 'ALL' && item.sourceSystem !== sourceSystem) return false;
    return true;
  });

  return {
    total: items.length,
    facets,
    items,
  };
}

export async function createIpdRequirement(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<IpdRequirementRecord> {
  assertZeroPiiWorkItemPayload(input, '研发需求');

  const parsed = IpdRequirementCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_IPD_REQUIREMENT', 400, '研发需求参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = getRequirementsModel(db);
  if (data.status === '已发布' || data.status === pendingAcceptance) {
    throw new IpdOpsServiceError('INVALID_ACCEPTANCE_TRANSITION', 400, '新建需求不能直接进入验收或已发布状态');
  }
  const year = new Date(nowMs).toISOString().slice(0, 4);

  for (let attempt = 0; attempt < 3; attempt++) {
    let lastCode = data.reqCode ?? '';
    try {
      return await runInIpdOpsTransaction(db, 'rd_ipd_requirements:create', async (transaction) => {
        const txOpts = transaction ? { transaction } : {};
        const existingRows = (await model.findAll({
          ...txOpts, raw: true, attributes: ['id', 'req_code', 'parent_req_id', 'project_id'],
        })).map((r: any) => mapRequirementRow(toPlain(r)));

        if (data.parentReqId !== null && data.parentReqId !== undefined) {
          await projectScope(db)?.requireRecord('rd_ipd_requirements', data.parentReqId);
          const parent = existingRows.find((r) => r.id === data.parentReqId);
          if (!parent) {
            throw new IpdOpsServiceError(
              'REQ_PARENT_NOT_FOUND',
              404,
              `指定的父需求 #${data.parentReqId} 不存在`,
              { parentReqId: data.parentReqId },
            );
          }
        }

        const reqCode =
          data.reqCode ??
          `REQ-${year}-${String(
            nextSeqNumber(
              projectScope(db) ? await allocationCodes(db, 'rd_ipd_requirements', 'req_code', txOpts) : existingRows.map((r) => r.reqCode),
              /^REQ-\d{4}-(\d+)$/,
            ),
          ).padStart(3, '0')}`;
        lastCode = reqCode;

        if (existingRows.some((r) => r.reqCode === reqCode)) {
          throw new IpdOpsServiceError('DUPLICATE_REQ_CODE', 409, `需求编号已存在：${reqCode}`, {
            reqCode,
          });
        }

        const now = new Date(nowMs);
        const created = await model.create(
          {
            req_code: reqCode,
            parent_req_id: data.parentReqId ?? null,
            project_id: data.projectId ?? null,
            title: data.title,
            description: data.description,
            target_version: data.targetVersion ?? '',
            req_layer: data.reqLayer,
            source: data.source,
            priority: data.priority,
            status: data.status,
            requester_user_id: actor.userId || null,
            owner_name: data.ownerName?.trim() || actor.name,
            linked_task_count: data.linkedTaskCount ?? 0,
            source_system: 'native',
            external_work_item_id: null,
            external_item_type: null,
            lock_version: 1,
            synced_at: null,
            created_at: now,
            updated_at: now,
          },
          txOpts,
        );
        return mapRequirementRow(toPlain(created));
      });
    } catch (err) {
      const isConflict =
        isUniqueConstraintError(err) ||
        (err instanceof IpdOpsServiceError && err.code === 'DUPLICATE_REQ_CODE');
      if (!data.reqCode && isConflict && attempt < 2) {
        continue;
      }
      if (isUniqueConstraintError(err)) {
        throw new IpdOpsServiceError('DUPLICATE_REQ_CODE', 409, `需求编号已存在：${lastCode}`, {
          reqCode: lastCode,
        });
      }
      throw err;
    }
  }

  throw new IpdOpsServiceError('DUPLICATE_REQ_CODE', 409, '需求编号分配冲突，请重试');
}

export async function updateIpdRequirement(
  db: Database,
  id: number,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
  verifiedRoles: readonly string[] = [],
  outer?: unknown,
): Promise<IpdRequirementRecord> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new IpdOpsServiceError('INVALID_REQ_ID', 400, '需求 ID 无效');
  }
  assertZeroPiiWorkItemPayload(input, '研发需求');

  const parsed = IpdRequirementUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_IPD_REQUIREMENT_UPDATE', 400, '更新研发需求参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = getRequirementsModel(db);

  return runInIpdOpsTransaction(db, `rd_ipd_requirements:${id}`, async (transaction) => {
    const txOpts = transaction ? { transaction } : {};
    const row = await model.findOne({ where: { id }, ...txOpts, lock: !!transaction });
    if (!row) {
      throw new IpdOpsServiceError('REQUIREMENT_NOT_FOUND', 404, `未找到研发需求 #${id}`);
    }
    const original = toPlain(row);
    const viewer = { userId: actor.userId, verifiedRoles };
    const existing = mapRequirementRow(original, viewer);

    if (existing.lockVersion !== data.lockVersion) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `需求 ${existing.reqCode} 已被其他成员更新（当前版本 v${existing.lockVersion}，提交版本 v${data.lockVersion}），请刷新后重试`,
        {
          reqId: id,
          reqCode: existing.reqCode,
          currentLockVersion: existing.lockVersion,
          expectedLockVersion: data.lockVersion,
        },
      );
    }

    const nextParentReqId =
      data.parentReqId !== undefined ? data.parentReqId : existing.parentReqId;
    if (nextParentReqId !== existing.parentReqId && nextParentReqId !== null) {
      const allRows = (await model.findAll(txOpts)).map((r: any) => mapRequirementRow(toPlain(r)));
      const byId = new Map<number, IpdRequirementRecord>(allRows.map((r) => [r.id, r]));
      await projectScope(db)?.requireRecord('rd_ipd_requirements', nextParentReqId);
      if (!byId.has(nextParentReqId)) {
        throw new IpdOpsServiceError(
          'REQ_PARENT_NOT_FOUND',
          404,
          `指定的父需求 #${nextParentReqId} 不存在`,
          { parentReqId: nextParentReqId },
        );
      }
      assertNoReqCycle(byId, id, nextParentReqId);
    }

    const now = new Date(nowMs);
    const transition = acceptanceTransition(original, data, viewer, now);
    const updates = transition ? {
      ...transition.patch, lock_version: existing.lockVersion + 1, updated_at: now,
    } : {
      parent_req_id: nextParentReqId,
      project_id: data.projectId !== undefined ? data.projectId : existing.projectId,
      title: data.title ?? existing.title,
      description: data.description ?? existing.description,
      target_version: data.targetVersion ?? existing.targetVersion,
      req_layer: data.reqLayer ?? existing.reqLayer,
      source: data.source ?? existing.source,
      priority: data.priority ?? existing.priority,
      status: data.status ?? existing.status,
      owner_name: data.ownerName ?? existing.ownerName,
      linked_task_count: data.linkedTaskCount ?? existing.linkedTaskCount,
      lock_version: existing.lockVersion + 1,
      updated_at: now,
    };

    if (!transition) trackItem('requirement', original, updates, actor);
    const hint = transition ? undefined : await enqueueItem(db, transaction, actor, 'requirement', original, updates);
    const updateRes = await model.update(updates, {
      where: { id, lock_version: data.lockVersion },
      ...txOpts,
    });
    const affected = Array.isArray(updateRes) ? Number(updateRes[0]) : Number(updateRes ?? 0);
    if (affected === 0) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `需求 ${existing.reqCode} 发生并发更新冲突，请刷新后重试`,
        { reqId: id, expectedLockVersion: data.lockVersion },
      );
    }

    await transition?.audit(db, transaction);
    const refreshed = await model.findOne({ where: { id }, ...txOpts });
    const result = mapRequirementRow(refreshed ? toPlain(refreshed) : { ...original, ...updates }, viewer);
    return { ...result, ...hint };
  }, outer);
}

export async function deleteIpdRequirement(
  db: Database,
  id: number,
  options: { expectedLockVersion?: number } = {},
): Promise<{ deletedId: number }> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new IpdOpsServiceError('INVALID_REQ_ID', 400, '需求 ID 无效');
  }
  const model = getRequirementsModel(db);

  return runInIpdOpsTransaction(db, `rd_ipd_requirements:${id}`, async (transaction) => {
    const txOpts = transaction ? { transaction } : {};
    const allRows = (await model.findAll(txOpts)).map((r: any) => mapRequirementRow(toPlain(r)));
    await projectScope(db)?.requireRecord('rd_ipd_requirements', id);
    const existing = allRows.find((r) => r.id === id);
    if (!existing) {
      throw new IpdOpsServiceError('REQUIREMENT_NOT_FOUND', 404, `未找到研发需求 #${id}`);
    }

    if (existing.status === pendingAcceptance) {
      throw new IpdOpsServiceError('ACCEPTANCE_PENDING', 409, '待验收的需求不能删除');
    }
    if (existing.sourceSystem === 'meegle') {
      throw new IpdOpsServiceError(
        'MEEGLE_RECORD_READONLY',
        409,
        `需求 ${existing.reqCode} 来自飞书项目只读同步，禁止删除`,
        { reqId: id, reqCode: existing.reqCode, sourceSystem: existing.sourceSystem },
      );
    }

    if (
      options.expectedLockVersion !== undefined &&
      existing.lockVersion !== options.expectedLockVersion
    ) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `需求 ${existing.reqCode} 版本已变更（当前 v${existing.lockVersion}），请刷新后再删除`,
        {
          reqId: id,
          currentLockVersion: existing.lockVersion,
          expectedLockVersion: options.expectedLockVersion,
        },
      );
    }

    const children = allRows.filter((r) => r.parentReqId === id);
    if (children.length > 0) {
      throw new IpdOpsServiceError(
        'REQUIREMENT_HAS_CHILDREN',
        409,
        `需求 ${existing.reqCode} 下存在 ${children.length} 条子需求，请先解除或删除子需求`,
        { reqId: id, childCount: children.length },
      );
    }

    const destroyWhere: Record<string, unknown> = {
      id,
      source_system: 'native',
    };
    if (options.expectedLockVersion !== undefined) {
      destroyWhere.lock_version = options.expectedLockVersion;
    }
    const deletedCount = await model.destroy({ where: destroyWhere, ...txOpts });
    if (Number(deletedCount ?? 0) === 0) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `需求 ${existing.reqCode} 发生并发变更冲突，请刷新后再删除`,
        { reqId: id, expectedLockVersion: options.expectedLockVersion },
      );
    }
    return { deletedId: id };
  });
}
