import { incomingAssignments } from './responsible-person';
import { invalidateMembership } from '../project-scope';
import { deferRead, lockIncoming, mergeIncoming, skipIncoming, syncTimesheets } from '../meegle-writeback/item-sync';
import { consumeEcho, taskObservation } from '../meegle-writeback/echo';
import type { Database } from '@nocobase/database';
import {
  MAX_MEEGLE_WORK_ITEMS_PER_STREAM,
  MAX_MEEGLE_WORK_ITEMS_TOTAL,
  MeegleWorkItemsSyncPayloadSchema,
  type MeegleStreamSyncCounts,
  type MeegleWorkItemsSyncResponse,
} from '../../shared/ipd-ops/wave2a';
import { parseLocalEditedFields } from '../../shared/local-edit-fields';
import { IpdOpsServiceError, runInIpdOpsTransaction, toPlain } from './errors';
import { assertZeroPiiWorkItemPayload } from './pii-check';
import { assertNoTaskCycle, mapTaskRow } from './tasks-service';

const ISSUE_TYPE_TO_SOURCE: Record<'06' | '10' | '11', 'software_bug' | 'hardware_dvt' | 'customer_complaint'> = {
  '06': 'software_bug',
  '10': 'hardware_dvt',
  '11': 'customer_complaint',
};

function isProtectedProject(
  projectId: string | null | undefined,
  protectedProjects: ReadonlySet<string>,
): boolean {
  const clean = (projectId ?? '').trim();
  if (!clean) return false;
  if (clean.toUpperCase().startsWith('NAT-')) return true;
  return protectedProjects.has(clean);
}

function isNativeCode(code: string | null | undefined): boolean {
  return /^NAT-/i.test((code ?? '').trim());
}

function makeCode(prefix: string, externalId: string, maxLen = 60): string {
  const safe = externalId.replace(/[^A-Za-z0-9_-]/g, '_');
  return `${prefix}-${safe}`.slice(0, maxLen);
}

async function loadProtectedProjects(
  db: Database,
  txOpts: Record<string, unknown>,
): Promise<Set<string>> {
  const out = new Set<string>();
  const col = db.getCollection('rd_projects');
  if (!col?.model || typeof col.model.findAll !== 'function') return out;
  // A concurrent delete must wait until the incoming links commit and become visible to its blockers.
  const model = col.model.unscoped?.() ?? col.model;
  const rows = await model.findAll({
    ...txOpts, attributes: ['id', 'work_item_id', 'source', 'data_source', 'deleted_at'],
    order: [['work_item_id', 'ASC']], lock: txOpts.transaction ? 'SHARE' : false,
  });
  for (const r of rows) {
    const p = toPlain(r);
    if (p.deleted_at == null && p.source !== 'native' && p.data_source !== 'native') continue;
    if (p.work_item_id) out.add(String(p.work_item_id).trim());
    if (p.id != null) out.add(String(p.id).trim());
  }
  return out;
}

function hasReqCycle(
  parentMap: Map<number, number | null>,
  nodeId: number,
  proposedParentId: number,
): boolean {
  if (nodeId === proposedParentId) return true;
  const visited = new Set<number>([nodeId]);
  let cursor: number | null = proposedParentId;
  let hops = 0;
  while (cursor !== null) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    hops += 1;
    if (hops > 16) return true;
    cursor = parentMap.get(cursor) ?? null;
  }
  return false;
}

/**
 * Zero-PII, non-destructive, incremental batched external work-item sync receiver.
 * Upserts Meegle work-item streams (`02` requirements, `03` risks, `04`+`12` parent/child tasks,
 * `06`/`10`/`11` 3-in-1 issues, `05` bound timesheets) strictly read-only toward upstream with hard native protection.
 */
export async function syncMeegleWorkItemsToDb(
  db: Database,
  rawBody: unknown,
  nowMs = Date.now(),
): Promise<MeegleWorkItemsSyncResponse> {
  // 1. Hard Zero-PII Gate BEFORE schema parsing (400 PII_REJECTED)
  assertZeroPiiWorkItemPayload(rawBody, '飞书工作项同步载荷');

  // 2. Pre-check batch caps cleanly before full schema validation
  if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    const raw = rawBody as Record<string, unknown>;
    const reqLen = Array.isArray(raw.requirements) ? raw.requirements.length : 0;
    const riskLen = Array.isArray(raw.risks) ? raw.risks.length : 0;
    const taskLen = Array.isArray(raw.tasks) ? raw.tasks.length : 0;
    const sheetLen = Array.isArray(raw.timesheets) ? raw.timesheets.length : 0;
    const issueLen = Array.isArray(raw.issues) ? raw.issues.length : 0;
    if (
      reqLen > MAX_MEEGLE_WORK_ITEMS_PER_STREAM ||
      riskLen > MAX_MEEGLE_WORK_ITEMS_PER_STREAM ||
      taskLen > MAX_MEEGLE_WORK_ITEMS_PER_STREAM ||
      sheetLen > MAX_MEEGLE_WORK_ITEMS_PER_STREAM ||
      issueLen > MAX_MEEGLE_WORK_ITEMS_PER_STREAM
    ) {
      throw new IpdOpsServiceError(
        'BATCH_LIMIT_EXCEEDED',
        400,
        `单流单次同步条数不能超过 ${MAX_MEEGLE_WORK_ITEMS_PER_STREAM} 条`,
        {
          maxPerStream: MAX_MEEGLE_WORK_ITEMS_PER_STREAM,
          counts: { requirements: reqLen, risks: riskLen, tasks: taskLen, issues: issueLen, timesheets: sheetLen },
        },
      );
    }
    const totalLen = reqLen + riskLen + taskLen + issueLen + sheetLen;
    if (totalLen > MAX_MEEGLE_WORK_ITEMS_TOTAL) {
      throw new IpdOpsServiceError(
        'BATCH_LIMIT_EXCEEDED',
        400,
        `单次同步总条数（${totalLen}）超过上限 ${MAX_MEEGLE_WORK_ITEMS_TOTAL} 条`,
        {
          maxTotal: MAX_MEEGLE_WORK_ITEMS_TOTAL,
          total: totalLen,
        },
      );
    }
  }

  // 3. Strict Zod validation (rejects unknown keys on payload & all stream items, incl. 11/10)
  const parsed = MeegleWorkItemsSyncPayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new IpdOpsServiceError(
      'INVALID_SYNC_PAYLOAD',
      400,
      '工作项同步载荷格式校验失败（存在非法字段或未在白名单内的属性）',
      { issues: parsed.error.issues.slice(0, 10) },
    );
  }
  const payload = parsed.data;
  const fetchedAt = payload.fetchedAt ?? new Date(nowMs).toISOString();
  const syncedAt = new Date(Date.parse(fetchedAt) || nowMs);

  const reqCounts: MeegleStreamSyncCounts = { inserted: 0, updated: 0, skipped: 0 };
  const riskCounts: MeegleStreamSyncCounts = { inserted: 0, updated: 0, skipped: 0 };
  const taskCounts: MeegleStreamSyncCounts & { linkedParents: number } = {
    inserted: 0,
    updated: 0,
    skipped: 0,
    linkedParents: 0,
  };
  let sheetCounts = { inserted: 0, updated: 0, skipped: 0 };
  const issueCounts: MeegleStreamSyncCounts = { inserted: 0, updated: 0, skipped: 0 };

  await runInIpdOpsTransaction(db, 'sync_meegle_work_items', async (transaction) => {
    const txOpts = transaction ? { transaction } : {};
    // Keep omitted assignment fields undefined on updates. Only inserts need a default name.
    const assignment = incomingAssignments(db, transaction);
    const protectedProjects = await loadProtectedProjects(db, txOpts);

    // ---- Stream 1: Requirements (02) ----
    if (payload.requirements && payload.requirements.length > 0) {
      const reqCol = db.getCollection('rd_ipd_requirements');
      if (!reqCol?.model) {
        throw new IpdOpsServiceError(
          'IPD_REQUIREMENTS_COLLECTION_MISSING',
          500,
          'rd_ipd_requirements 数据表尚未注册',
        );
      }
      const reqModel = reqCol.model;
      const deferred = await lockIncoming(db, transaction, 'requirements', payload.requirements);
      const existingRaw = (await reqModel.findAll(txOpts)).map((r: any) => toPlain(r));
      const byExtId = new Map<string, Record<string, any>>();
      const byCode = new Map<string, Record<string, any>>();
      const parentMap = new Map<number, number | null>();

      for (const row of existingRaw) {
        const id = Number(row.id);
        parentMap.set(id, row.parent_req_id ? Number(row.parent_req_id) : null);
        if (row.req_code) byCode.set(String(row.req_code), row);
        if (row.source_system === 'meegle' && row.external_work_item_id) {
          byExtId.set(String(row.external_work_item_id), row);
        }
      }

      const pendingParentLinks: Array<{
        id: number;
        projectId: string | null;
        parentExtId: string;
        childExtId: string;
      }> = [];

      for (const [index, item] of payload.requirements.entries()) {
        const existingMeegle = byExtId.get(item.externalWorkItemId);
        if (isProtectedProject(item.projectId, protectedProjects) ||
            isProtectedProject(existingMeegle?.project_id, protectedProjects) || isNativeCode(item.reqCode)) {
          reqCounts.skipped += 1;
          continue;
        }
        const reqCode =
          existingMeegle?.req_code ||
          item.reqCode ||
          makeCode('REQ-MG', item.externalWorkItemId);

        if (isNativeCode(reqCode)) {
          reqCounts.skipped += 1;
          continue;
        }

        const codeCollision = byCode.get(reqCode);
        if (
          codeCollision &&
          (!existingMeegle || Number(codeCollision.id) !== Number(existingMeegle.id))
        ) {
          // Never overwrite native records or unrelated existing records sharing the same code
          reqCounts.skipped += 1;
          continue;
        }
        if (skipIncoming(existingMeegle, item, deferred, reqCounts)) {
          reqCounts.skipped += 1;
          continue;
        }

        const shouldClearParent = existingMeegle?.parent_req_id != null &&
          (item.parentExternalWorkItemId === null ||
            (item.projectId !== undefined && item.projectId !== existingMeegle.project_id));

        const values = {
          req_code: reqCode,
          project_id: item.projectId ?? null,
          title: item.title,
          description: item.description,
          target_version: item.targetVersion ?? '',
          req_layer: item.reqLayer,
          source: item.source,
          priority: item.priority,
          status: item.status,
          owner_name: item.ownerName,
          linked_task_count: item.linkedTaskCount ?? existingMeegle?.linked_task_count ?? 0,
          source_system: 'meegle',
          external_work_item_id: item.externalWorkItemId,
          external_item_type: item.externalItemType,
          synced_at: syncedAt,
          updated_at: syncedAt,
          ...(shouldClearParent ? { parent_req_id: null } : {}),
        };

        let savedRow: Record<string, any>;
        if (existingMeegle) {
          mergeIncoming(existingMeegle, values, (rawBody as { requirements: Record<string, unknown>[] }).requirements[index]);
          const nextLock = Number(existingMeegle.lock_version ?? 1) + 1;
          await reqModel.update(
            { ...values, lock_version: nextLock },
            { where: { id: existingMeegle.id }, ...txOpts },
          );
          savedRow = { ...existingMeegle, ...values, lock_version: nextLock };
          reqCounts.updated += 1;
        } else {
          const created = await reqModel.create(
            { ...values, parent_req_id: null, lock_version: 1, created_at: syncedAt },
            txOpts,
          );
          savedRow = toPlain(created);
          reqCounts.inserted += 1;
        }

        byExtId.set(item.externalWorkItemId, savedRow);
        byCode.set(reqCode, savedRow);
        parentMap.set(
          Number(savedRow.id),
          savedRow.parent_req_id ? Number(savedRow.parent_req_id) : null,
        );

        if (item.parentExternalWorkItemId) {
          pendingParentLinks.push({
            id: Number(savedRow.id),
            projectId: savedRow.project_id ? String(savedRow.project_id) : null,
            parentExtId: item.parentExternalWorkItemId,
            childExtId: item.externalWorkItemId,
          });
        }
      }

      // Pass 2: Resolve requirement parent hierarchy safely (cross-batch, same-project & cycle-safe)
      for (const link of pendingParentLinks) {
        const parentRow = byExtId.get(link.parentExtId);
        const parentProjectId = parentRow?.project_id ? String(parentRow.project_id) : null;
        if (!parentRow) {
          deferRead(reqCounts, link.childExtId);
          continue;
        }
        const invalidOrCrossProject =
          parentRow.source_system === 'native' ||
          parentProjectId !== link.projectId;
        if (invalidOrCrossProject) {
          if (parentMap.get(link.id) !== null) {
            await reqModel.update(
              { parent_req_id: null, updated_at: syncedAt },
              { where: { id: link.id }, ...txOpts },
            );
            parentMap.set(link.id, null);
          }
          continue;
        }
        const parentId = Number(parentRow.id);
        if (hasReqCycle(parentMap, link.id, parentId)) continue;
        if (parentMap.get(link.id) !== parentId) {
          await reqModel.update(
            { parent_req_id: parentId, updated_at: syncedAt },
            { where: { id: link.id }, ...txOpts },
          );
          parentMap.set(link.id, parentId);
        }
      }
    }

    // ---- Stream 2: Risks (03) ----
    if (payload.risks && payload.risks.length > 0) {
      const riskCol = db.getCollection('rd_ipd_risks');
      if (!riskCol?.model) {
        throw new IpdOpsServiceError(
          'IPD_RISKS_COLLECTION_MISSING',
          500,
          'rd_ipd_risks 数据表尚未注册',
        );
      }
      const riskModel = riskCol.model;
      const deferred = await lockIncoming(db, transaction, 'risks', payload.risks);
      const existingRaw = (await riskModel.findAll(txOpts)).map((r: any) => toPlain(r));
      const byExtId = new Map<string, Record<string, any>>();
      const byCode = new Map<string, Record<string, any>>();
      for (const row of existingRaw) {
        if (row.risk_code) byCode.set(String(row.risk_code), row);
        if (row.source_system === 'meegle' && row.external_work_item_id) {
          byExtId.set(String(row.external_work_item_id), row);
        }
      }

      for (const [index, item] of payload.risks.entries()) {
        const existingMeegle = byExtId.get(item.externalWorkItemId);
        if (isProtectedProject(item.projectId, protectedProjects) ||
            isProtectedProject(existingMeegle?.project_id, protectedProjects) || isNativeCode(item.riskCode)) {
          riskCounts.skipped += 1;
          continue;
        }
        const riskCode =
          existingMeegle?.risk_code ||
          item.riskCode ||
          makeCode('RSK-MG', item.externalWorkItemId);

        if (isNativeCode(riskCode)) {
          riskCounts.skipped += 1;
          continue;
        }

        const codeCollision = byCode.get(riskCode);
        if (
          codeCollision &&
          (!existingMeegle || Number(codeCollision.id) !== Number(existingMeegle.id))
        ) {
          riskCounts.skipped += 1;
          continue;
        }
        if (skipIncoming(existingMeegle, item, deferred, riskCounts)) {
          riskCounts.skipped += 1;
          continue;
        }

        const values = {
          risk_code: riskCode,
          project_id: item.projectId ?? null,
          title: item.title,
          description: item.description,
          ...(item.riskType !== undefined && { risk_type: item.riskType }),
          risk_level: item.riskLevel,
          mitigation_plan: item.mitigationPlan,
          ...(!existingMeegle && { owner_name: '' }),
          ...await assignment(item, existingMeegle),
          due_date: item.dueDate ?? null,
          status: item.status,
          source_system: 'meegle',
          external_work_item_id: item.externalWorkItemId,
          external_item_type: item.externalItemType,
          synced_at: syncedAt,
          updated_at: syncedAt,
        };

        let savedRow: Record<string, any>;
        if (existingMeegle) {
          if (existingMeegle.linked_task_id) values.project_id = existingMeegle.project_id;
          mergeIncoming(existingMeegle, values, (rawBody as { risks: Record<string, unknown>[] }).risks[index]);
          const nextLock = Number(existingMeegle.lock_version ?? 1) + 1;
          await riskModel.update(
            { ...values, lock_version: nextLock },
            { where: { id: existingMeegle.id }, ...txOpts },
          );
          savedRow = { ...existingMeegle, ...values, lock_version: nextLock };
          riskCounts.updated += 1;
        } else {
          const created = await riskModel.create(
            { ...values, lock_version: 1, created_at: syncedAt },
            txOpts,
          );
          savedRow = toPlain(created);
          riskCounts.inserted += 1;
        }
        byExtId.set(item.externalWorkItemId, savedRow);
        byCode.set(riskCode, savedRow);
      }
    }

    // ---- Stream 3: Tasks (04 parent + 12 subtask) — Two-Pass Cross-Batch Upsert ----
    if (payload.tasks && payload.tasks.length > 0) {
      const taskCol = db.getCollection('rd_ipd_tasks');
      if (!taskCol?.model) {
        throw new IpdOpsServiceError(
          'IPD_TASKS_COLLECTION_MISSING',
          500,
          'rd_ipd_tasks 数据表尚未注册',
        );
      }
      const taskModel = taskCol.model;
      const deferredParents = new Set<string>();
      if (db.sequelize?.getDialect?.() === 'postgres') {
        const ids = payload.tasks.map(t => t.externalWorkItemId);
        // Only serialize affected targets, not every native WBS row in the workspace.
        await db.sequelize.query(`SELECT id FROM rd_ipd_tasks WHERE source_system='meegle'
          AND (external_work_item_id=ANY($1::text[]) OR external_parent_work_item_id=ANY($1::text[]))
          ORDER BY id FOR UPDATE`, { ...txOpts, bind: [ids] });
        if (payload.tasks.some(t => t.externalItemType === '12')) {
          // A remote create may be observed before its ACK binds the original local child.
          const [inFlight] = await db.sequelize.query(`SELECT parent_external_id FROM rd_meegle_writeback_outbox
            WHERE operation='create_subtask' AND status='claimed'`, txOpts);
          for (const job of inFlight) deferredParents.add(job.parent_external_id);
        }
      }
      const existingRaw = (await taskModel.findAll(txOpts)).map((r: any) => toPlain(r));
      // Keep wire presence through the parent-first sort. Zod defaults are not observations.
      const rawTasks = (rawBody as { tasks: Record<string, unknown>[] }).tasks;
      const wire = new Map(payload.tasks.map((item, index) => [item, rawTasks[index]]));
      const byExtId = new Map<string, Record<string, any>>();
      const byCode = new Map<string, Record<string, any>>();
      const byId = new Map<number, { id: number; parentTaskId: number | null; projectId: string }>();

      for (const row of existingRaw) {
        const mapped = mapTaskRow(row);
        byId.set(mapped.id, {
          id: mapped.id,
          parentTaskId: mapped.parentTaskId,
          projectId: mapped.projectId,
        });
        if (row.task_code) byCode.set(String(row.task_code), row);
        if (row.source_system === 'meegle' && row.external_work_item_id) {
          byExtId.set(String(row.external_work_item_id), row);
        }
      }

      // Pass 1: Process '04' parents before '12' subtasks
      const orderedTasks = [...payload.tasks].sort((a, b) =>
        a.externalItemType === b.externalItemType ? 0 : a.externalItemType === '04' ? -1 : 1,
      );
      const upsertedInBatchExtIds = new Set<string>();
      const candidateLinkRows: Record<string, any>[] = [];

      for (const item of orderedTasks) {
        const existingMeegle = byExtId.get(item.externalWorkItemId);
        if (isProtectedProject(item.projectId, protectedProjects) ||
            isProtectedProject(existingMeegle?.project_id, protectedProjects) || isNativeCode(item.taskCode)) {
          taskCounts.skipped += 1;
          continue;
        }
        if (!existingMeegle && item.externalItemType === '12' &&
            deferredParents.has(item.externalParentWorkItemId ?? '')) {
          deferRead(taskCounts, item.externalWorkItemId);
          taskCounts.skipped += 1;
          continue;
        }
        if (existingMeegle?.external_item_type && existingMeegle.external_item_type !== item.externalItemType) {
          taskCounts.skipped += 1;
          continue;
        }
        const taskCode =
          existingMeegle?.task_code ||
          item.taskCode ||
          makeCode(`TSK-MG${item.externalItemType}`, item.externalWorkItemId);

        if (isNativeCode(taskCode)) {
          taskCounts.skipped += 1;
          continue;
        }

        const codeCollision = byCode.get(taskCode);
        if (
          codeCollision &&
          (!existingMeegle || Number(codeCollision.id) !== Number(existingMeegle.id))
        ) {
          taskCounts.skipped += 1;
          continue;
        }
        if (existingMeegle && existingMeegle.source_system === 'native') {
          taskCounts.skipped += 1;
          continue;
        }

        const editedFields = parseLocalEditedFields(existingMeegle?.local_edited_fields);
        const nextExtParentId = item.externalParentWorkItemId ?? null;
        const shouldClearParentInPass1 =
          Boolean(existingMeegle) &&
          !editedFields.has('parent_task_id') &&
          !editedFields.has('project_id') &&
          existingMeegle?.parent_task_id !== null &&
          existingMeegle?.parent_task_id !== undefined &&
          (!nextExtParentId || String(existingMeegle?.project_id ?? '') !== item.projectId);

        const values: Record<string, unknown> = {
          task_code: taskCode,
          project_id: item.projectId,
          phase: item.phase,
          title: item.title,
          // Incremental payloads can omit either field. Only explicit null/empty clears it.
          ...(item.description !== undefined && { description: item.description }),
          ...(item.progress !== undefined && { progress: item.progress }),
          task_type: item.taskType,
          priority: item.priority,
          status: item.status,
          owner_role: wire.get(item)!.ownerRole || !existingMeegle ? item.ownerRole : existingMeegle.owner_role,
          ...(!existingMeegle && { assignee_name: '' }),
          ...await assignment(item, existingMeegle, true),
          requirement_id: item.requirementId ?? null,
          planned_start: item.plannedStart ?? null,
          planned_end: item.plannedEnd ?? null,
          actual_end: item.actualEnd ?? null,
          estimated_hours: item.estimatedHours ?? null,
          logged_hours: item.loggedHours ?? null,
          source_system: 'meegle',
          external_work_item_id: item.externalWorkItemId,
          external_parent_work_item_id: nextExtParentId,
          external_item_type: item.externalItemType,
          synced_at: syncedAt,
          ...(shouldClearParentInPass1 ? { parent_task_id: null } : {}),
        };

        const echo = existingMeegle && existingMeegle.external_item_type === item.externalItemType
          ? consumeEcho(existingMeegle, taskObservation(wire.get(item)!, values)) : {};
        if (existingMeegle && editedFields.size > 0) {
          for (const col of editedFields) {
            if (Object.prototype.hasOwnProperty.call(existingMeegle, col)) {
              values[col] = existingMeegle[col];
            }
          }
          // If status was locally edited, also preserve actual_end so sync doesn't clobber local completion date
          if (
            editedFields.has('status') &&
            Object.prototype.hasOwnProperty.call(existingMeegle, 'actual_end')
          ) {
            values.actual_end = existingMeegle.actual_end;
          }
          // Never overwrite local edit tracking metadata during sync
          delete values.local_edited_fields;
          delete values.local_edited_at;
          delete values.local_edited_by;
        }

        let savedRow: Record<string, any>;
        if (existingMeegle) {
          Object.assign(values, echo);
          const nextLock = Number(existingMeegle.lock_version ?? 1) + 1;
          await taskModel.update(
            { ...values, lock_version: nextLock },
            { where: { id: existingMeegle.id }, ...txOpts },
          );
          savedRow = { ...existingMeegle, ...values, lock_version: nextLock };
          taskCounts.updated += 1;
        } else {
          const created = await taskModel.create(
            { ...values, parent_task_id: null, lock_version: 1 },
            txOpts,
          );
          savedRow = toPlain(created);
          taskCounts.inserted += 1;
        }

        byExtId.set(item.externalWorkItemId, savedRow);
        byCode.set(taskCode, savedRow);
        byId.set(Number(savedRow.id), {
          id: Number(savedRow.id),
          parentTaskId: savedRow.parent_task_id ? Number(savedRow.parent_task_id) : null,
          projectId: String(savedRow.project_id),
        });
        upsertedInBatchExtIds.add(item.externalWorkItemId);

        if (savedRow.external_parent_work_item_id) {
          candidateLinkRows.push(savedRow);
        }
      }

      // Also pick up pre-existing DB meegle subtasks whose parent was upserted in THIS batch
      // (both unlinked subtasks awaiting parent arrival AND linked subtasks whose parent moved projects)
      for (const existingRow of existingRaw) {
        if (existingRow.source_system !== 'meegle' || isProtectedProject(existingRow.project_id, protectedProjects)) continue;
        const extId = existingRow.external_work_item_id
          ? String(existingRow.external_work_item_id)
          : '';
        const extParentId = existingRow.external_parent_work_item_id
          ? String(existingRow.external_parent_work_item_id)
          : '';
        if (!extParentId || upsertedInBatchExtIds.has(extId)) continue;
        if (upsertedInBatchExtIds.has(extParentId)) {
          candidateLinkRows.push(existingRow);
        }
      }

      // Pass 2: Cross-batch parent-child resolution with stale/cross-project cleanup & cycle prevention
      for (const childRow of candidateLinkRows) {
        const childEdited = parseLocalEditedFields(childRow.local_edited_fields);
        if (childEdited.has('parent_task_id')) continue;
        const childId = Number(childRow.id);
        const parentExtId = String(childRow.external_parent_work_item_id ?? '').trim();
        if (!parentExtId) continue;

        const parentRow = byExtId.get(parentExtId);
        const currentParentId = byId.get(childId)?.parentTaskId ?? null;
        const isInvalidParent =
          !parentRow ||
          parentRow.source_system === 'native' ||
          Number(parentRow.id) === childId ||
          String(parentRow.project_id) !== String(childRow.project_id);

        if (isInvalidParent) {
          if (currentParentId !== null) {
            await taskModel.update(
              { parent_task_id: null },
              { where: { id: childId }, ...txOpts },
            );
            byId.set(childId, {
              id: childId,
              parentTaskId: null,
              projectId: String(childRow.project_id),
            });
          }
          continue;
        }

        const parentId = Number(parentRow.id);
        if (currentParentId === parentId) continue;

        try {
          assertNoTaskCycle(byId, childId, parentId);
        } catch {
          // Cycle or excessive depth detected -> skip linking to preserve acyclic WBS tree
          continue;
        }

        await taskModel.update({ parent_task_id: parentId }, { where: { id: childId }, ...txOpts });
        byId.set(childId, {
          id: childId,
          parentTaskId: parentId,
          projectId: String(childRow.project_id),
        });
        taskCounts.linkedParents += 1;
      }
    }

    // ---- Stream 4: Issues (06 software_bug / 10 hardware_dvt / 11 customer_complaint) ----
    if (payload.issues && payload.issues.length > 0) {
      const issueCol = db.getCollection('rd_ipd_issues');
      if (!issueCol?.model) {
        throw new IpdOpsServiceError(
          'IPD_ISSUES_COLLECTION_MISSING',
          500,
          'rd_ipd_issues 数据表尚未注册',
        );
      }
      const issueModel = issueCol.model;
      const deferred = await lockIncoming(db, transaction, 'issues', payload.issues);
      const existingRaw = (await issueModel.findAll(txOpts)).map((r: any) => toPlain(r));
      const byExtId = new Map<string, Record<string, any>>();
      const byCode = new Map<string, Record<string, any>>();
      for (const row of existingRaw) {
        if (row.issue_code) byCode.set(String(row.issue_code), row);
        if (row.source_system === 'meegle' && row.external_work_item_id) {
          byExtId.set(String(row.external_work_item_id), row);
        }
      }

      for (const [index, item] of payload.issues.entries()) {
        const existingMeegle = byExtId.get(item.externalWorkItemId);
        if (isProtectedProject(item.projectId, protectedProjects) ||
            isProtectedProject(existingMeegle?.project_id, protectedProjects) || isNativeCode(item.issueCode)) {
          issueCounts.skipped += 1;
          continue;
        }
        const issueCode =
          existingMeegle?.issue_code ||
          item.issueCode ||
          makeCode(`ISS-MG${item.externalItemType}`, item.externalWorkItemId);

        if (isNativeCode(issueCode)) {
          issueCounts.skipped += 1;
          continue;
        }

        const codeCollision = byCode.get(issueCode);
        if (
          codeCollision &&
          (!existingMeegle || Number(codeCollision.id) !== Number(existingMeegle.id))
        ) {
          issueCounts.skipped += 1;
          continue;
        }
        if (skipIncoming(existingMeegle, item, deferred, issueCounts)) {
          issueCounts.skipped += 1;
          continue;
        }

        const mappedSourceType = item.sourceType ?? ISSUE_TYPE_TO_SOURCE[item.externalItemType];
        const values = {
          issue_code: issueCode,
          source_type: mappedSourceType,
          severity: item.severity,
          priority: item.priority,
          project_id: item.projectId,
          product_code: item.productCode,
          title: item.title,
          repro_steps: item.reproSteps,
          root_cause: item.rootCause,
          status: item.status,
          ...(!existingMeegle && { owner_name: '' }),
          ...await assignment.forIssue(item, existingMeegle, mappedSourceType),
          source_system: 'meegle',
          external_work_item_id: item.externalWorkItemId,
          external_item_type: item.externalItemType,
          synced_at: syncedAt,
        };

        let savedRow: Record<string, any>;
        if (existingMeegle) {
          mergeIncoming(existingMeegle, values, (rawBody as { issues: Record<string, unknown>[] }).issues[index]);
          const nextLock = Number(existingMeegle.lock_version ?? 1) + 1;
          await issueModel.update(
            { ...values, lock_version: nextLock },
            { where: { id: existingMeegle.id }, ...txOpts },
          );
          savedRow = { ...existingMeegle, ...values, lock_version: nextLock };
          issueCounts.updated += 1;
        } else {
          const created = await issueModel.create(
            { ...values, linked_ecr_no: null, lock_version: 1 },
            txOpts,
          );
          savedRow = toPlain(created);
          issueCounts.inserted += 1;
        }
        byExtId.set(item.externalWorkItemId, savedRow);
        byCode.set(issueCode, savedRow);
      }
    }
    if (payload.timesheets?.length) {
      const sheets = payload.timesheets.filter(item => !isProtectedProject(item.projectId, protectedProjects));
      if (sheets.length) sheetCounts = await syncTimesheets(db, transaction, sheets, syncedAt, protectedProjects);
      sheetCounts.skipped += payload.timesheets.length - sheets.length;
    }
  });
  invalidateMembership();

  return {
    ok: true,
    fetchedAt,
    ...(payload.batchId !== undefined ? { batchId: payload.batchId } : {}),
    ...(payload.watermark !== undefined ? { watermark: payload.watermark } : {}),
    streams: {
      requirements: reqCounts,
      risks: riskCounts,
      tasks: taskCounts,
      issues: issueCounts,
      ...(payload.timesheets && { timesheets: sheetCounts }),
    },
    totals: {
      inserted: reqCounts.inserted + riskCounts.inserted + taskCounts.inserted + issueCounts.inserted + sheetCounts.inserted,
      updated: reqCounts.updated + riskCounts.updated + taskCounts.updated + issueCounts.updated + sheetCounts.updated,
      skipped: reqCounts.skipped + riskCounts.skipped + taskCounts.skipped + issueCounts.skipped + sheetCounts.skipped,
    },
  };
}
