import { invalidateMembership, projectScope } from './project-scope';
import { captureWeekly, weeklyColumns, weeklyObservation } from './weekly';
import { isNodeSpace } from './meegle-writeback/node-space';
import { localFields, type Row } from './meegle-writeback/contract';
import { activeRoute } from './meegle-writeback/enqueue';
import { consumeEcho, projectObservation } from './meegle-writeback/echo';
import type { SunsetState } from '../shared/wave4-readiness/sunset';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import type { PlmHubSummaryCounters } from '../shared/plm/index';
import type {
  HubRdSummary,
  RdProject,
  RdSnapshotPayload,
  RefreshRequestRecord,
  RefreshRequestStatus,
  RoadmapItem,
  WorkflowNode,
} from '../shared/types';
import { parseLocalEditedFields } from '../shared/local-edit-fields';
import { parseJsonObject } from './ipd/ipd-error';
import { scanMeegleSyncPii, scanZeroPiiStrict } from './pii-guard';
import { findProjectDownstreamReference } from './rd-project-archive-guard';
import { buildFeishuProjectUrl } from './seed';

import { PROJECT_STAGES, normalizeProjectStage, isLocalFlowTemplate } from '../shared/projectStages';
import { MeegleSyncBodySchema, RefreshCompleteBodySchema } from './snapshot-schemas';
import { computeWorkflowSummary, deriveTodayIso, toIso, toPlain } from './project-snapshot';

export * from './snapshot-schemas';
export { buildSnapshotFromDb, computeWorkflowSummary } from './project-snapshot';

export const REFRESH_DEBOUNCE_SECONDS = 60;

export class RdServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RdServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function mapProjectOwner(
  project: RdProject | null, roadmap: RoadmapItem | null,
  projectOwner: string | null | undefined, roadmapOwner: string | undefined,
) {
  const owner = projectOwner || (roadmapOwner ?? projectOwner);
  // Keep weekly data in the dedicated columns only, including when local edits win a merge.
  if (project?.weekly) {
    const { weekly, ...base } = project;
    project = base;
  }
  if (owner === undefined) return { columns: {}, project, roadmap };
  return {
    columns: { lpdt_role_code: owner },
    project: project && { ...project, lpdtRoleCode: owner },
    roadmap: roadmap && { ...roadmap, owner: owner || undefined },
  };
}

function observedWeekly(project: RdProject | null | undefined, existing: Record<string, any> | null | undefined, at: Date): Record<string, unknown> {
  if (!project?.weekly) return {};
  if (!Number.isFinite(at.getTime())) throw new RdServiceError('INVALID_SYNC_PAYLOAD', 400, '周会同步时间无效');
  if (existing?.weekly_synced_at && new Date(existing.weekly_synced_at) > at) return {};
  return { ...weeklyObservation(project.weekly), weekly_synced_at: at };
}

// Rematch and rollback write both the dedicated column and a raw snapshot fallback.
function hasLocalWorkflow(project: Row | null | undefined): boolean {
  if (!project) return false;
  return isLocalFlowTemplate(project.template_key) ||
    !!parseJsonObject(project.rematch_rollback_json)?.legacySnapshotId ||
    !!parseJsonObject(parseJsonObject(project.raw_json)?.rematchRollback)?.legacySnapshotId;
}

function isArchivedNode(row: Row): boolean {
  const raw = parseJsonObject(row.raw_json);
  return row.archived === true || !!row.legacy_snapshot_id ||
    String(row.node_key).startsWith('archived::') || !!raw?.archivedOriginalNodeKey ||
    !!raw?.legacySnapshotId || !!raw?.rollbackSnapshotId;
}

// Only release local overrides when the upstream payload actually supplied the derived field.
function mergeSyncedProject(existing: Record<string, any>, incoming: Record<string, any>,
  observed: Record<string, any>, writeback: boolean) {
  const localWorkflow = hasLocalWorkflow(existing);
  const localStage = parseJsonObject(existing.raw_json)?.localStageOverride === true;
  if (localWorkflow || localStage) delete observed.stage;
  const echo = consumeEcho(existing, observed);
  const edited = parseLocalEditedFields(echo.local_edited_fields ?? existing.local_edited_fields);
  const count = edited.size;
  if (writeback) {
    for (const key of ['stage', 'status', 'pvt_date']) {
      if (observed[key] !== undefined) edited.delete(key);
    }
  }
  const merged = applyProjectLocalEditMerge({ ...existing, local_edited_fields: edited }, incoming);
  if (localStage && merged.raw_json) merged.raw_json.localStageOverride = true;
  if (localWorkflow) {
    // The upstream snapshot replaces raw_json as a whole. Keep the local flow and
    // rollback metadata while still accepting new members, owners and weekly data.
    const local = parseJsonObject<Row>(existing.raw_json) ?? {};
    const raw = merged.raw_json;
    delete merged.stage;
    delete merged.template_name;
    delete merged.missing_deliverables_count;
    merged.raw_json = {
      ...local,
      snapshotToday: raw.snapshotToday,
      project: raw.project && {
        ...raw.project, st: existing.stage, tpl: existing.template_name,
        hasWf: 1, ws: local.project?.ws ?? null, rt: local.project?.rt,
      },
      roadmap: raw.roadmap && {
        ...raw.roadmap, st: existing.stage, hasWf: 1,
        doing: local.roadmap?.doing ?? [], rt: local.roadmap?.rt ?? 0,
      },
    };
  }
  if (weeklyColumns.some(k => Object.hasOwn(merged, k) && merged[k] !== (existing[k] ?? null))) {
    merged.lock_version = Number(existing.lock_version ?? 1) + 1;
  }
  return { ...merged, ...echo, ...(count !== edited.size && { local_edited_fields: [...edited].sort() }) };
}

function applyProjectLocalEditMerge<T extends Record<string, any>>(
  existing: Record<string, any> | null | undefined,
  incomingRow: T,
): T {
  if (!existing) return incomingRow;
  const edited = parseLocalEditedFields(existing.local_edited_fields);
  if (edited.size === 0) return incomingRow;

  const merged: Record<string, any> = { ...incomingRow };
  for (const col of edited) {
    if (Object.prototype.hasOwnProperty.call(existing, col)) {
      merged[col] = existing[col];
    }
  }
  // Never reset local edit audit columns or optimistic lock version on inbound sync
  delete merged.local_edited_fields;
  delete merged.local_edited_at;
  delete merged.local_edited_by;
  delete merged.lock_version;

  if (merged.raw_json && typeof merged.raw_json === 'object') {
    const nextRawJson: Record<string, any> = { ...merged.raw_json };
    if (nextRawJson.project && typeof nextRawJson.project === 'object') {
      const nextProj = { ...nextRawJson.project };
      if (edited.has('project_members')) nextProj.projectMembers = merged.project_members;
      if (edited.has('name')) nextProj.n = merged.name;
      if (edited.has('stage')) nextProj.st = merged.stage;
      if (edited.has('status')) {
        nextProj.fin = merged.status === 'done' || merged.status === 'archived' ? 1 : 0;
      }
      if (edited.has('line_name')) nextProj.ln = merged.line_name;
      if (edited.has('is_key_project')) {
        nextProj.lv = merged.is_key_project ? '公司级' : '部门级';
      }
      if (edited.has('project_category')) nextProj.category = merged.project_category;
      if (edited.has('planned_release_date')) nextProj.rel = merged.planned_release_date;
      if (edited.has('lpdt_role_code')) nextProj.lpdtRoleCode = merged.lpdt_role_code;
      nextRawJson.project = nextProj;
    }
    if (nextRawJson.roadmap && typeof nextRawJson.roadmap === 'object') {
      const nextRm = { ...nextRawJson.roadmap };
      if (edited.has('name')) nextRm.n = merged.name;
      if (edited.has('stage')) nextRm.st = merged.stage;
      if (edited.has('line_name')) nextRm.ln = merged.line_name;
      if (edited.has('is_key_project')) {
        nextRm.lv = merged.is_key_project ? '公司级' : '部门级';
      }
      if (edited.has('planned_release_date')) nextRm.rel = merged.planned_release_date;
      if (edited.has('pvt_date')) nextRm.pvt = merged.pvt_date;
      if (edited.has('lpdt_role_code')) nextRm.owner = merged.lpdt_role_code ?? undefined;
      nextRawJson.roadmap = nextRm;
    }
    merged.raw_json = nextRawJson;
  }

  return merged as T;
}

function mapRefreshRow(rawRow: Record<string, any>): RefreshRequestRecord {
  return {
    id: String(rawRow.request_id ?? rawRow.id),
    workItemId: String(rawRow.work_item_id),
    status: rawRow.status as RefreshRequestStatus,
    requestedBy: String(rawRow.requested_by),
    requestedAt: toIso(rawRow.requested_at),
    completedAt: rawRow.completed_at ? toIso(rawRow.completed_at) : null,
    errorMessage: rawRow.error_message ? String(rawRow.error_message) : null,
  };
}

// Preserve the local row identity used by queued writes. Both snapshot paths lock
// the parent first, then these rows, in the same order as the node editor.
async function mergeWorkflow(
  db: Database, transaction: unknown, projectId: string, nodes: WorkflowNode[], echoEnabled: boolean,
) {
  const model = db.getCollection('rd_workflow_nodes')!.model;
  const where = { project_work_item_id: projectId };
  const current = await model.findAll({ where, transaction, lock: true });
  const remaining = new Map<string, Row>();
  const archivedKeys = new Set<string>();
  for (const record of current) {
    const row = toPlain(record);
    if (isArchivedNode(row)) {
      archivedKeys.add(row.node_key);
      const original = parseJsonObject(row.raw_json)?.archivedOriginalNodeKey;
      if (typeof original === 'string') archivedKeys.add(original);
    } else remaining.set(row.node_key, row);
  }
  const additions: Row[] = [];
  for (const [index, node] of nodes.entries()) {
    const old = remaining.get(node.k);
    if ((!old && archivedKeys.has(node.k)) || node.k.startsWith('archived::')) continue;
    remaining.delete(node.k);
    if (old?.source === 'native') continue;
    const observed: Row = {
      planned_start: node.es, planned_end: node.ef, status: node.s,
      ...(node.note !== undefined && { note: node.note }),
    };
    const echo = old && echoEnabled ? consumeEcho(old, observed) : {};
    const dirty = parseLocalEditedFields(echo.local_edited_fields ?? old?.local_edited_fields);
    const values: Row = { note: old?.note ?? null, ...observed };
    for (const key of localFields.node) {
      if (dirty.has(key)) values[key] = old?.[key] ?? null;
    }
    const raw = { ...node, es: values.planned_start, ef: values.planned_end, s: values.status,
      ...(values.note != null && { note: values.note }) };
    const fields: Row = {
      ...where, node_key: node.k, stage_key: node.st, stage_label: node.st,
      lane_key: node.bd, node_type: node.g === 1 ? 'gate' : 'activity',
      name: node.n, code: node.t || '', source: 'meegle', owner_role: node.rl,
      owner_name: node.ow.join('、'), delay_days: node.dl, sync_order: index,
      progress_done: dirty.has('progress_done') ? old?.progress_done : node.rf,
      progress_total: dirty.has('progress_total') ? old?.progress_total : node.rc,
      raw_json: raw, ...values, ...echo,
    };
    if (!old) {
      additions.push({ ...fields, lock_version: 1 });
    } else {
      const changed = [...localFields.node, 'node_type'].some(k => (old[k] ?? null) !== fields[k]);
      fields.lock_version = Number(old.lock_version ?? 1) + Number(changed);
      await model.update(fields, { where: { ...where, node_key: node.k }, transaction });
    }
  }
  for (const [node_key, row] of remaining) {
    if (row.source !== 'native' && !parseLocalEditedFields(row.local_edited_fields).size) {
      await model.destroy({ where: { ...where, node_key }, transaction });
    }
  }
  if (additions.length) await model.bulkCreate(additions, { transaction });
}

// ==================== Meegle Sync (Zero-PII + Atomic Tx) ====================

export async function syncMeegleToDb(
  db: Database,
  body: unknown,
  nowMs = Date.now(),
  policy?: Pick<SunsetState['flags'], 'legacySync' | 'nativeOnly'>,
): Promise<{
  ok: true;
  mode: 'full' | 'workflow_patch';
  fetchedAt: string;
  projectsCount: number;
  workflowNodesCount: number;
  archivedCount?: number;
  skippedDeleted: number;
}> {
  const piiViolations = scanMeegleSyncPii(body);
  if (piiViolations.length > 0) {
    throw new RdServiceError(
      'PII_DETECTED',
      422,
      '同步载荷包含禁止的敏感 PII 字段或格式（邮箱/手机号/个人 ID）',
      { violations: piiViolations.slice(0, 10) },
    );
  }

  const parsed = MeegleSyncBodySchema.safeParse(body);
  if (!parsed.success) {
    throw new RdServiceError('INVALID_SYNC_PAYLOAD', 400, '同步载荷格式校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }

  if (policy && !policy.legacySync) {
    throw new RdServiceError('SYNC_PAUSED', 409, '存量项目同步已暂停');
  }
  const payload = parsed.data;
  const projModel = db.getCollection('rd_projects')!.model;
  const nodeModel = db.getCollection('rd_workflow_nodes')!.model;
  const allProjects: typeof projModel = projModel.unscoped?.() ?? projModel;
  const skippedDeleted = new Set<string>();

  if (payload.mode === 'workflow_patch') {
    let workflowNodesCount = 0;
    const syncedAt = new Date(payload.fetchedAt || nowMs);
    const summary = computeWorkflowSummary(payload.workflow);
    const missingDeliverables = Math.max(0, (summary?.req_t ?? 0) - (summary?.req_f ?? 0));

    await db.sequelize.transaction(async (transaction: unknown) => {
      const txOpts = { transaction };
      const existingRaw = await allProjects.findOne({
        where: { work_item_id: payload.workItemId },
        lock: true,
        ...txOpts,
      });
      const existing = existingRaw ? toPlain(existingRaw) : null;
      if (existing?.deleted_at != null) {
        skippedDeleted.add(payload.workItemId);
        return;
      }
      // P1-3 Protection: NEVER overwrite or wipe workflow nodes of a native IPD project via Meegle workflow_patch
      if (
        (existing && (existing.source === 'native' || existing.data_source === 'native')) ||
        String(payload.workItemId).startsWith('NAT-')
      ) {
        throw new RdServiceError(
          'NATIVE_PROJECT_PROTECTED',
          409,
          `项目 ${payload.workItemId} 为原生 IPD 项目，禁止被飞书 workflow_patch 覆盖或重置节点`,
          { workItemId: payload.workItemId },
        );
      }
      if (!existing && policy?.nativeOnly) {
        throw new RdServiceError('NATIVE_ONLY', 409, '新项目须在研发工作台创建');
      }
      const existingJson = (existing?.raw_json ?? {}) as Record<string, any>;

      const nextProject: RdProject = payload.projectPatch ?? {
        ...(existingJson.project ?? {
          id: payload.workItemId,
          n: existing?.name ?? payload.workItemId,
          tpl: existing?.template_name ?? '产品开发流程',
          st: existing?.stage ?? '开发',
          fin: existing?.status === 'done' ? 1 : 0,
          ln: existing?.line_name ?? '光测产品线',
          lv: existing?.is_key_project ? '公司级' : '产品线级',
          rt: 0,
          up: payload.fetchedAt.slice(0, 10),
          tst: existing?.is_test ? 1 : 0,
          rel: existing?.planned_release_date ?? null,
          od: existing?.overdue_days ?? 0,
        }),
        hasWf: 1,
        ws: summary,
      };
      const nextRoadmap = payload.roadmapPatch ?? existingJson.roadmap ?? null;
      const mapped = mapProjectOwner(nextProject, nextRoadmap,
        payload.projectPatch?.lpdtRoleCode, payload.roadmapPatch?.owner);

      if (payload.projectPatch?.weekly && payload.projectPatch.id !== payload.workItemId) {
        throw new RdServiceError('INVALID_SYNC_PAYLOAD', 400, '周会项目编号不匹配');
      }
      const weekly = observedWeekly(payload.projectPatch, existing, syncedAt);
      const projectRow = {
        ...weekly,
        work_item_id: payload.workItemId,
        ...mapped.columns,
        ...(nextProject.projectMembers && { project_members: nextProject.projectMembers }),
        name: nextProject.n,
        line_name: nextProject.ln,
        template_name: nextProject.tpl,
        stage: nextProject.st,
        status: nextProject.fin === 1 ? 'done' : 'open',
        is_key_project: nextProject.lv === '公司级',
        is_test: nextProject.tst === 1,
        planned_release_date: nextProject.rel ?? nextRoadmap?.rel ?? null,
        pvt_date: nextRoadmap?.pvt ?? existing?.pvt_date ?? null,
        overdue_days: nextProject.od ?? 0,
        missing_deliverables_count: missingDeliverables,
        feishu_url: buildFeishuProjectUrl(payload.workItemId),
        data_source: 'live',
        raw_json: {
          project: mapped.project,
          roadmap: mapped.roadmap,
          workflowMeta: {
            stages: payload.workflow.stages,
            hidden_dummy: payload.workflow.hidden_dummy ?? 0,
          },
          snapshotToday: deriveTodayIso(nowMs),
        },
        synced_at: syncedAt,
      };

      const route = await activeRoute(db, transaction);
      if (existing) {
        const observed = { ...projectObservation(payload.projectPatch, payload.roadmapPatch), ...weekly };
        const mergedProjectRow = mergeSyncedProject(existing, projectRow, observed, !!route);
        await projModel.update(mergedProjectRow, {
          where: { work_item_id: payload.workItemId },
          ...txOpts,
        });
      } else {
        await projModel.create({ ...projectRow, source: 'meegle', lock_version: 1 }, txOpts);
      }

      if (weekly.weekly_synced_at) await captureWeekly(db, transaction, payload.workItemId, syncedAt);

      if (!hasLocalWorkflow(existing)) {
        await mergeWorkflow(db, transaction, payload.workItemId, payload.workflow.nodes,
          !!route && isNodeSpace(route.space));
        workflowNodesCount = payload.workflow.nodes.length;
      }
    });
    invalidateMembership();

    return {
      ok: true,
      mode: 'workflow_patch',
      fetchedAt: payload.fetchedAt,
      projectsCount: 1 - skippedDeleted.size,
      skippedDeleted: skippedDeleted.size,
      workflowNodesCount,
    };
  }

  // Full snapshot upsert (atomic transaction)
  const syncedAt = new Date(payload.fetchedAt || nowMs);
  const today = payload.today || deriveTodayIso(nowMs);
  const roadmapById = new Map(payload.roadmap.map((r) => [r.id, r]));
  let totalNodes = 0;
  let archivedCount = 0;

  await db.sequelize.transaction(async (transaction: unknown) => {
    const txOpts = { transaction };
    const route = await activeRoute(db, transaction);
    const writeback = !!route;
    const existingRowsRaw = await allProjects.findAll({ ...txOpts, lock: true, order: [['work_item_id', 'ASC']] });
    const existingById = new Map<string, Record<string, any>>();
    for (const r of existingRowsRaw) {
      const plain = toPlain(r);
      existingById.set(String(plain.work_item_id), plain);
    }

    const incomingIds = new Set<string>();
    const toProcess: Array<{ id: string; project: RdProject | null; roadmap: RoadmapItem | null }> = [];
    for (const p of payload.projects) {
      incomingIds.add(p.id);
      toProcess.push({ id: p.id, project: p, roadmap: roadmapById.get(p.id) ?? null });
    }
    for (const rm of payload.roadmap) {
      if (incomingIds.has(rm.id)) continue;
      incomingIds.add(rm.id);
      toProcess.push({ id: rm.id, project: null, roadmap: rm });
    }

    if (policy?.nativeOnly && [...incomingIds, ...Object.keys(payload.workflows)].some(id => !existingById.has(id))) {
      throw new RdServiceError('NATIVE_ONLY', 409, '同步包含新外部项目，请仅同步存量项目');
    }

    // Remove stale seed/Meegle records not in full snapshot (NEVER delete native IPD projects
    // or projects referenced by frozen baselines / business cases / PLR / roadmap deps / AI runs / pilot / DFMEA!)
    for (const [oldId, oldRow] of existingById.entries()) {
      if (oldRow.deleted_at != null) continue;
      if (oldRow?.source === 'native' || oldRow?.data_source === 'native' || hasLocalWorkflow(oldRow)) continue;
      if (!incomingIds.has(oldId)) {
        const keepHistory = parseLocalEditedFields(oldRow?.local_edited_fields).size > 0 || !!oldRow.weekly_synced_at
          || weeklyColumns.some(column => oldRow[column] != null) ||
          (await nodeModel.findAll({ where: { project_work_item_id: oldId }, ...txOpts, lock: true }))
            .some(record => {
              const row = toPlain(record);
              return isArchivedNode(row) || parseLocalEditedFields(row.local_edited_fields).size > 0;
            });
        if (keepHistory || (await findProjectDownstreamReference(db, oldId, oldRow, txOpts)).referenced) {
          await projModel.update(
            { status: 'archived', synced_at: syncedAt },
            { where: { work_item_id: oldId }, ...txOpts },
          );
          archivedCount += 1;
        } else {
          await projModel.destroy({ where: { work_item_id: oldId }, ...txOpts });
          await nodeModel.destroy({ where: { project_work_item_id: oldId }, ...txOpts });
        }
      }
    }

    for (const item of toProcess) {
      const existingRow = existingById.get(item.id);
      if (existingRow?.deleted_at != null) {
        skippedDeleted.add(item.id);
        continue;
      }
      if (existingRow?.source === 'native' || existingRow?.data_source === 'native') {
        continue;
      }
      const p = item.project;
      const rm = item.roadmap;
      const mapped = mapProjectOwner(p, rm, p?.lpdtRoleCode, rm?.owner);
      const wf = payload.workflows[item.id] ?? null;
      const ws = wf ? computeWorkflowSummary(wf) : (p?.ws ?? null);
      const missingDeliverables = ws ? Math.max(0, ws.req_t - ws.req_f) : 0;

      const weekly = observedWeekly(p, existingRow, syncedAt);
      const row = {
        ...weekly,
        work_item_id: item.id,
        project_members: p?.projectMembers ?? [],
        name: p?.n ?? rm?.n ?? item.id,
        ...mapped.columns,
        line_name: p?.ln ?? rm?.ln ?? '',
        template_name: p?.tpl ?? '产品开发流程',
        stage: p?.st ?? rm?.st ?? '开发',
        status: p?.fin === 1 ? 'done' : 'open',
        is_key_project: (p?.lv ?? rm?.lv) === '公司级',
        is_test: p?.tst === 1,
        planned_release_date: p?.rel ?? rm?.rel ?? null,
        pvt_date: rm?.pvt ?? null,
        overdue_days: p?.od ?? rm?.od ?? 0,
        missing_deliverables_count: missingDeliverables,
        feishu_url: buildFeishuProjectUrl(item.id),
        data_source: 'live',
        source: 'meegle',
        raw_json: {
          project: mapped.project,
          roadmap: mapped.roadmap,
          workflowMeta: wf
            ? { stages: wf.stages, hidden_dummy: wf.hidden_dummy ?? 0 }
            : null,
          snapshotToday: today,
        },
        synced_at: syncedAt,
      };

      if (existingRow) {
        const mergedRow = mergeSyncedProject(existingRow, row, { ...projectObservation(p, rm), ...weekly }, writeback);
        await projModel.update(mergedRow, { where: { work_item_id: item.id }, ...txOpts });
      } else {
        await projModel.create({ ...row, lock_version: 1 }, txOpts);
      }
      if (weekly.weekly_synced_at) await captureWeekly(db, transaction, item.id, syncedAt);
    }

    for (const [projId, wf] of Object.entries(payload.workflows)) {
      const existingRow = existingById.get(projId);
      if (existingRow?.deleted_at != null) {
        skippedDeleted.add(projId);
        continue;
      }
      if (existingRow?.source === 'native' || existingRow?.data_source === 'native' || hasLocalWorkflow(existingRow)) continue;
      await mergeWorkflow(db, transaction, projId, wf.nodes, !!route && isNodeSpace(route.space));
      totalNodes += wf.nodes.length;
    }
  });
  invalidateMembership();

  return {
    ok: true,
    mode: 'full',
    fetchedAt: payload.fetchedAt,
    projectsCount: payload.projects.filter(project => !skippedDeleted.has(project.id)).length,
    skippedDeleted: skippedDeleted.size,
    workflowNodesCount: totalNodes,
    archivedCount,
  };
}

// ==================== Single-Project Refresh Queue ====================

export async function enqueueProjectRefresh(
  db: Database,
  workItemId: string,
  requestedBy: string,
  nowMs = Date.now(),
  afterRestore = false,
): Promise<RefreshRequestRecord> {
  const cleanId = workItemId.trim();
  if (!cleanId) {
    throw new RdServiceError('INVALID_WORK_ITEM_ID', 400, '缺少有效的项目工作项 ID');
  }

  // P1-3 Protection: Reject Meegle refresh queue requests targeting native IPD projects
  const projCol = db.getCollection('rd_projects');
  if (cleanId.startsWith('NAT-')) {
    throw new RdServiceError(
      'NATIVE_PROJECT_PROTECTED',
      409,
      `项目 ${cleanId} 为原生 IPD 项目，无需加入飞书刷新队列`,
      { workItemId: cleanId },
    );
  }
  await projectScope(db)?.requireProject(cleanId);
  return db.sequelize.transaction(async transaction => {
    if (projCol) {
      const projects = (projectScope(db)?.source ?? db).getCollection('rd_projects')!.model;
      const model = projects.unscoped?.() ?? projects;
      const existingProjRaw = await model.findOne({ where: { work_item_id: cleanId }, transaction, lock: true });
      const existingProj = existingProjRaw ? toPlain(existingProjRaw) : null;
      if (existingProj?.deleted_at != null) {
        throw new RdServiceError('PROJECT_DELETED', 409, '该项目已删除，无法刷新');
      }
      if (existingProj && (existingProj.source === 'native' || existingProj.data_source === 'native')) {
        throw new RdServiceError(
          'NATIVE_PROJECT_PROTECTED',
          409,
          `项目 ${cleanId} 为原生 IPD 项目，无需加入飞书刷新队列`,
          { workItemId: cleanId },
        );
      }
    }

    const refreshModel = db.getCollection('rd_refresh_requests')!.model;
    const recentRows = await refreshModel.findAll({
      where: { work_item_id: cleanId },
      order: [['requested_at', 'DESC']],
      limit: 5, transaction,
    });

    const cutoffMs = nowMs - REFRESH_DEBOUNCE_SECONDS * 1000;
    for (const r of recentRows) {
      const plain = toPlain(r);
      const reqTs = Date.parse(toIso(plain.requested_at));
      if (afterRestore && plain.status !== 'pending') continue;
      if (!Number.isNaN(reqTs) && reqTs >= cutoffMs) {
        return { ...mapRefreshRow(plain), debounced: true };
      }
    }

    const requestId = `ref_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const created = await refreshModel.create({
      request_id: requestId,
      work_item_id: cleanId,
      status: 'pending',
      requested_by: requestedBy,
      requested_at: new Date(nowMs),
      completed_at: null,
      error_message: null,
    }, { transaction });

    return { ...mapRefreshRow(toPlain(created)), debounced: false };
  });
}

export async function getLatestProjectRefreshStatus(
  db: Database,
  workItemId: string,
): Promise<RefreshRequestRecord | null> {
  const cleanId = workItemId.trim();
  if (!cleanId) return null;
  const refreshModel = db.getCollection('rd_refresh_requests')!.model;
  const rows = await refreshModel.findAll({
    where: { work_item_id: cleanId },
    order: [['requested_at', 'DESC']],
    limit: 1,
  });
  return rows[0] ? mapRefreshRow(toPlain(rows[0])) : null;
}

export async function claimPendingRefreshJobs(
  db: Database,
  limit = 10,
  claim = true,
): Promise<RefreshRequestRecord[]> {
  const safeLimit = Math.max(1, Math.min(50, limit));
  const refreshModel = db.getCollection('rd_refresh_requests')!.model;

  return db.sequelize.transaction(async (transaction: any) => {
    const lockOpt = claim && transaction?.LOCK?.UPDATE ? { lock: transaction.LOCK.UPDATE } : {};
    const pendingRows = await refreshModel.findAll({
      where: { status: 'pending' },
      order: [['requested_at', 'ASC']],
      limit: safeLimit,
      transaction,
      ...lockOpt,
    });

    const claimed: RefreshRequestRecord[] = [];
    for (const r of pendingRows) {
      const plain = toPlain(r);
      if (claim) {
        await refreshModel.update(
          { status: 'running' },
          { where: { request_id: plain.request_id }, transaction },
        );
        plain.status = 'running';
      }
      claimed.push(mapRefreshRow(plain));
    }
    return claimed;
  });
}

export async function completeRefreshJob(
  db: Database,
  requestId: string,
  body: unknown,
  nowMs = Date.now(),
  policy?: Pick<SunsetState['flags'], 'legacySync' | 'nativeOnly'>,
): Promise<RefreshRequestRecord | null> {
  const piiViolations = scanMeegleSyncPii(body);
  if (piiViolations.length > 0) {
    throw new RdServiceError(
      'PII_DETECTED',
      422,
      '刷新回传载荷包含禁止的敏感 PII 字段或格式',
      { violations: piiViolations.slice(0, 10) },
    );
  }

  const parsed = RefreshCompleteBodySchema.safeParse(body);
  if (!parsed.success) {
    throw new RdServiceError('INVALID_REFRESH_COMPLETE_BODY', 400, '刷新回传参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const input = parsed.data;
  const refreshModel = db.getCollection('rd_refresh_requests')!.model;

  const existingRaw = await refreshModel.findOne({ where: { request_id: requestId.trim() } });
  if (!existingRaw) return null;
  const existing = toPlain(existingRaw);

  if (existing.status !== 'running' && existing.status !== 'pending') {
    throw new RdServiceError(
      'INVALID_REFRESH_STATE',
      409,
      `刷新任务 ${existing.request_id} 当前状态为「${existing.status}」，仅 running/pending 状态允许回传完成`,
    );
  }

  const completedAt = new Date(nowMs);

  // Apply workflow_patch BEFORE marking the refresh job as 'done' so failed patches never leave a false 'done' status
  if (input.status === 'done' && input.workflow) {
    await syncMeegleToDb(
      db,
      {
        mode: 'workflow_patch',
        fetchedAt: input.fetchedAt ?? completedAt.toISOString(),
        workItemId: String(existing.work_item_id),
        workflow: input.workflow,
        // Keep the original weekly and membership keys for strict revalidation in syncMeegleToDb.
        ...(input.projectPatch ? { projectPatch: (body as Record<string, unknown>).projectPatch } : {}),
        ...(input.roadmapPatch ? { roadmapPatch: input.roadmapPatch } : {}),
      },
      nowMs, policy,
    );
  }

  await refreshModel.update(
    {
      status: input.status,
      completed_at: completedAt,
      error_message: input.errorMessage ?? null,
    },
    { where: { request_id: existing.request_id } },
  );

  return mapRefreshRow({
    ...existing,
    status: input.status,
    completed_at: completedAt,
    error_message: input.errorMessage ?? null,
  });
}

// ==================== Zero-PII Hub Summary ====================

export function buildZeroPiiHubSummary(
  snapshot: RdSnapshotPayload,
  appBaseUrl: string,
  plm?: PlmHubSummaryCounters,
): HubRdSummary {
  const realProjects = snapshot.projects.filter((p) => p.tst === 0);
  const formalPdpOpen = realProjects.filter(
    (p) =>
      p.fin === 0 &&
      (p.tpl === '产品开发流程' ||
        p.tpl.includes('产品开发') ||
        p.tpl.toUpperCase().includes('PDP')),
  );

  const stageCounts = new Map<string, number>();
  for (const { label: st } of PROJECT_STAGES) {
    stageCounts.set(st, 0);
  }
  for (const p of formalPdpOpen) {
    const stage = normalizeProjectStage(p.st).label;
    stageCounts.set(stage, (stageCounts.get(stage) ?? 0) + 1);
  }

  const stageDistribution = Array.from(stageCounts.entries()).map(([stage, count]) => ({
    stage,
    count,
  }));

  const overdueMilestoneCount = snapshot.roadmap.filter((r) => r.od > 0).length;
  const missingDeliverableProjects = realProjects.filter(
    (p) => p.ws !== null && p.ws.req_t > p.ws.req_f,
  ).length;

  const summary: HubRdSummary = {
    asOf: snapshot.fetchedAt,
    totalProjects: realProjects.length,
    formalPdpInProgress: formalPdpOpen.length,
    stageDistribution,
    overdueMilestoneCount,
    missingDeliverableProjects,
    linkUrl: appBaseUrl,
    ...(plm ? { plm } : {}),
  };

  const violations = scanZeroPiiStrict(summary);
  if (violations.length > 0) {
    throw new RdServiceError(
      'HUB_SUMMARY_PII_VIOLATION',
      500,
      `经营汇总零 PII 校验失败: ${violations[0]?.path}`,
    );
  }

  return summary;
}
