import { guardNativeCreate, enqueueItem, markWritable, trackItem } from '../meegle-writeback/item-edits';
import { projectScope } from '../project-scope';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  IpdTimesheetCreateSchema,
  IpdTimesheetUpdateSchema,
  type IpdTimesheetCategory,
  type IpdTimesheetDepartmentSummary,
  type IpdTimesheetListFilter,
  type IpdTimesheetListResponse,
  type IpdTimesheetOnsiteType,
  type IpdTimesheetProjectSummary,
  type IpdTimesheetRecord,
  type IpdTimesheetSummaryFilter,
  type IpdTimesheetSummaryResponse,
  type IpdTimesheetWorkType,
} from '../../shared/ipd-ops/index';

const IpdTimesheetCreateServerSchema = IpdTimesheetCreateSchema.extend({
  taskId: z.number().int().positive().nullable().optional(),
  taskCode: z
    .union([z.string().trim().max(64), z.null()])
    .optional()
    .transform((v) => (v === '' || v === undefined ? null : v)),
}).strict();

const IpdTimesheetUpdateServerSchema = IpdTimesheetUpdateSchema.extend({
  taskId: z.number().int().positive().nullable().optional(),
  taskCode: z
    .union([z.string().trim().max(64), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === '' ? null : v)),
}).strict();
import type { WorkbenchActor } from '../auth-helpers';
import {
  IpdOpsServiceError,
  isAdminRoles,
  roundHours,
  runInIpdOpsTransaction,
  toIso,
  toPlain,
} from './errors';

export const MAX_DAILY_TIMESHEET_HOURS = 24;

function getTimesheetsModel(db: Database) {
  const col = db.getCollection('rd_ipd_timesheets');
  if (!col?.model) {
    throw new IpdOpsServiceError(
      'IPD_TIMESHEETS_COLLECTION_MISSING',
      500,
      'rd_ipd_timesheets 数据表尚未注册',
    );
  }
  return col.model;
}

export function mapTimesheetRow(raw: Record<string, any>): IpdTimesheetRecord {
  const hours = roundHours(Number(raw.hours ?? 0));
  const transitHours = roundHours(Number(raw.transit_hours ?? 0));
  const totalHours =
    raw.total_hours !== undefined && raw.total_hours !== null
      ? roundHours(Number(raw.total_hours))
      : roundHours(hours + transitHours);

  return {
    id: Number(raw.id ?? 0),
    ...(raw.source_system === 'meegle' && {
      sourceSystem: 'meegle' as const, externalItemType: raw.external_item_type,
      externalWorkItemId: raw.external_work_item_id,
    }),
    entryDate: String(raw.entry_date ?? ''),
    projectId: String(raw.project_id ?? ''),
    projectName: String(raw.project_name ?? ''),
    department: String(raw.department ?? ''),
    workType: (raw.work_type || 'design') as IpdTimesheetWorkType,
    category: (raw.category || 'normal') as IpdTimesheetCategory,
    hours,
    onsiteType: (raw.onsite_type || 'none') as IpdTimesheetOnsiteType,
    transitHours,
    onsiteAllowanceEligible: Boolean(raw.onsite_allowance_eligible),
    totalHours,
    summary: String(raw.summary ?? ''),
    submittedByUserId: String(raw.submitted_by_user_id ?? ''),
    taskId: raw.task_id !== null && raw.task_id !== undefined ? Number(raw.task_id) : null,
    taskCode: raw.task_code ? String(raw.task_code) : null,
    lockVersion: Number(raw.lock_version ?? 1),
    createdAt: toIso(raw.createdAt ?? raw.created_at),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at),
  };
}

/**
 * Self-declared onsite subsidy claim flag (subject to finance/HR payroll verification).
 * Always forced to false when onsiteType === 'none'.
 */
function resolveOnsiteAllowance(
  onsiteType: IpdTimesheetOnsiteType,
  requested?: boolean,
): boolean {
  if (onsiteType === 'none') return false;
  return requested !== undefined ? Boolean(requested) : true;
}

function assertHoursWithinLimit(params: {
  hours: number;
  transitHours: number;
  entryDate: string;
  existingDailyTotal: number;
}): number {
  const hours = roundHours(params.hours);
  const transitHours = roundHours(params.transitHours);
  const totalHours = roundHours(hours + transitHours);

  if (hours < 0.5 || hours > MAX_DAILY_TIMESHEET_HOURS) {
    throw new IpdOpsServiceError(
      'HOURS_LIMIT_EXCEEDED',
      400,
      `单笔实际工时必须在 0.5 ~ ${MAX_DAILY_TIMESHEET_HOURS} 小时之间（当前提交 ${hours} 小时）`,
      { hours, maxDailyHours: MAX_DAILY_TIMESHEET_HOURS },
    );
  }
  if (transitHours < 0 || transitHours > MAX_DAILY_TIMESHEET_HOURS) {
    throw new IpdOpsServiceError(
      'HOURS_LIMIT_EXCEEDED',
      400,
      `单笔在途时长必须在 0 ~ ${MAX_DAILY_TIMESHEET_HOURS} 小时之间（当前提交 ${transitHours} 小时）`,
      { transitHours, maxDailyHours: MAX_DAILY_TIMESHEET_HOURS },
    );
  }
  if (totalHours > MAX_DAILY_TIMESHEET_HOURS) {
    throw new IpdOpsServiceError(
      'HOURS_LIMIT_EXCEEDED',
      400,
      `单笔总时长（工时 ${hours}h + 在途 ${transitHours}h = ${totalHours}h）超过单日上限 ${MAX_DAILY_TIMESHEET_HOURS} 小时`,
      { hours, transitHours, totalHours, maxDailyHours: MAX_DAILY_TIMESHEET_HOURS },
    );
  }

  const projectedDailyTotal = roundHours(params.existingDailyTotal + totalHours);
  if (projectedDailyTotal > MAX_DAILY_TIMESHEET_HOURS) {
    throw new IpdOpsServiceError(
      'HOURS_LIMIT_EXCEEDED',
      400,
      `${params.entryDate} 当日累计工时将达 ${projectedDailyTotal} 小时（已填 ${roundHours(params.existingDailyTotal)}h + 本次 ${totalHours}h），超过单日上限 ${MAX_DAILY_TIMESHEET_HOURS} 小时`,
      {
        entryDate: params.entryDate,
        existingTotalHours: roundHours(params.existingDailyTotal),
        requestedTotalHours: totalHours,
        projectedDailyTotal,
        maxDailyHours: MAX_DAILY_TIMESHEET_HOURS,
      },
    );
  }

  return totalHours;
}

function assertActorAuthenticated(actor: WorkbenchActor): string {
  const userId = actor.userId?.trim();
  if (!userId) {
    throw new IpdOpsServiceError('UNAUTHORIZED', 401, '请先登录后再访问或填报工时');
  }
  return userId;
}

function assertOwnerOrAdmin(
  record: IpdTimesheetRecord,
  actor: WorkbenchActor,
  actorRoles: readonly string[] = [],
  actionLabel: string,
): void {
  const userId = assertActorAuthenticated(actor);
  if (record.submittedByUserId !== userId && !isAdminRoles(actorRoles)) {
    throw new IpdOpsServiceError(
      'FORBIDDEN',
      403,
      `无权${actionLabel}其他成员填报的工时记录（仅本人或管理员可操作）`,
      {
        recordId: record.id,
        ownerUserId: record.submittedByUserId,
        actorUserId: userId,
      },
    );
  }
}

/**
 * P1-6: Enforces read isolation so non-admin users can only read their own timesheet
 * entries and summaries, while admins can query organization/project rollups.
 */
function resolveReadScopedUserId(
  requestedUserId: string | undefined,
  actor?: WorkbenchActor,
  actorRoles: readonly string[] = [],
): string {
  const requested = (requestedUserId ?? '').trim();
  if (!actor) return requested;

  const actorUserId = assertActorAuthenticated(actor);
  if (isAdminRoles(actorRoles)) {
    return requested;
  }
  if (requested && requested !== actorUserId) {
    throw new IpdOpsServiceError(
      'FORBIDDEN',
      403,
      '无权查看其他成员的工时明细或统计汇总（仅本人或管理员可查询）',
      { requestedUserId: requested, actorUserId },
    );
  }
  return actorUserId;
}

export async function listIpdTimesheets(
  db: Database,
  filter: IpdTimesheetListFilter = {},
  actor?: WorkbenchActor,
  actorRoles: readonly string[] = [],
): Promise<IpdTimesheetListResponse> {
  const scopedUserId = resolveReadScopedUserId(filter.submittedByUserId, actor, actorRoles);

  const startDate = (filter.startDate ?? '').trim();
  const endDate = (filter.endDate ?? '').trim();
  const projectId = (filter.projectId ?? '').trim();
  const department = (filter.department ?? '').trim();
  const workType = (filter.workType ?? '').trim();
  const category = (filter.category ?? '').trim();
  const onsiteType = (filter.onsiteType ?? '').trim();
  const q = (filter.q ?? '').trim().toLowerCase();

  const where: Record<string, unknown> = {};
  if (scopedUserId) where.submitted_by_user_id = scopedUserId;
  if (projectId) where.project_id = projectId;

  const col = db.getCollection('rd_ipd_timesheets');
  const rows = col
    ? await col.model.findAll({
        ...(Object.keys(where).length > 0 ? { where } : {}),
        order: [['entry_date', 'DESC'], ['id', 'DESC']],
      })
    : [];
  const all = rows.map((r: any) => mapTimesheetRow(toPlain(r)));

  const items = all.filter((entry) => {
    if (startDate && entry.entryDate < startDate) return false;
    if (endDate && entry.entryDate > endDate) return false;
    if (projectId && entry.projectId !== projectId) return false;
    if (department && entry.department !== department) return false;
    if (workType && workType !== 'ALL' && entry.workType !== workType) return false;
    if (category && category !== 'ALL' && entry.category !== category) return false;
    if (onsiteType && onsiteType !== 'ALL' && entry.onsiteType !== onsiteType) return false;
    if (scopedUserId && entry.submittedByUserId !== scopedUserId) return false;
    if (q) {
      const hit =
        entry.projectName.toLowerCase().includes(q) ||
        entry.projectId.toLowerCase().includes(q) ||
        entry.department.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.entryDate.includes(q);
      if (!hit) return false;
    }
    return true;
  });

  await markWritable(db, items);
  let workHours = 0;
  let transitHours = 0;
  let totalHours = 0;
  let onsiteEligibleCount = 0;
  for (const item of items) {
    workHours += item.hours;
    transitHours += item.transitHours;
    totalHours += item.totalHours;
    if (item.onsiteAllowanceEligible) onsiteEligibleCount += 1;
  }

  return {
    scope: scopedUserId ? 'self' : 'all',
    total: items.length,
    totalHours: roundHours(totalHours),
    workHours: roundHours(workHours),
    transitHours: roundHours(transitHours),
    onsiteEligibleCount,
    items,
  };
}

export async function createIpdTimesheet(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
): Promise<IpdTimesheetRecord> {
  const userId = assertActorAuthenticated(actor);

  if (input && typeof input === 'object') {
    const raw = input as Record<string, unknown>;
    const rawHours = typeof raw.hours === 'number' ? raw.hours : NaN;
    const rawTransit = typeof raw.transitHours === 'number' ? raw.transitHours : 0;
    if (
      Number.isFinite(rawHours) &&
      (rawHours > MAX_DAILY_TIMESHEET_HOURS ||
        rawTransit > MAX_DAILY_TIMESHEET_HOURS ||
        rawHours + rawTransit > MAX_DAILY_TIMESHEET_HOURS)
    ) {
      throw new IpdOpsServiceError(
        'HOURS_LIMIT_EXCEEDED',
        400,
        `单笔工时与在途总时长不能超过 ${MAX_DAILY_TIMESHEET_HOURS} 小时`,
        { hours: rawHours, transitHours: rawTransit, maxDailyHours: MAX_DAILY_TIMESHEET_HOURS },
      );
    }
  }

  const parsed = IpdTimesheetCreateServerSchema.safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_TIMESHEET_ENTRY', 400, '工时填报参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = getTimesheetsModel(db);

  // P1-3: Serialize per (userId, entryDate) inside a transaction so concurrent submits cannot exceed 24h.
  return runInIpdOpsTransaction(
    db,
    `rd_ipd_timesheets:${userId}:${data.entryDate}`,
    async (transaction) => {
      const txOpts = transaction ? { transaction } : {};
      const sameDayRows = (
        // The daily cap includes the caller's historical hours even after a project revokes access.
        await getTimesheetsModel(projectScope(db)?.source ?? db).findAll({
          attributes: ['id', 'hours', 'transit_hours', 'total_hours'],
          where: {
            submitted_by_user_id: userId,
            entry_date: data.entryDate,
          },
          ...txOpts,
        })
      ).map((r: any) => mapTimesheetRow(toPlain(r)));

      const existingDailyTotal = sameDayRows.reduce(
        (sum: number, item: IpdTimesheetRecord) => sum + item.totalHours,
        0,
      );
      const totalHours = assertHoursWithinLimit({
        hours: data.hours,
        transitHours: data.transitHours,
        entryDate: data.entryDate,
        existingDailyTotal,
      });
      const onsiteAllowanceEligible = resolveOnsiteAllowance(
        data.onsiteType,
        data.onsiteAllowanceEligible,
      );

      const created = await model.create(
        {
          entry_date: data.entryDate,
          project_id: data.projectId,
          project_name: data.projectName,
          department: data.department,
          work_type: data.workType,
          category: data.category,
          hours: roundHours(data.hours),
          onsite_type: data.onsiteType,
          transit_hours: roundHours(data.transitHours),
          onsite_allowance_eligible: onsiteAllowanceEligible,
          total_hours: totalHours,
          summary: data.summary,
          submitted_by_user_id: userId,
          task_id: data.taskId ?? null,
          task_code: data.taskCode ?? null,
          lock_version: 1,
        },
        txOpts,
      );

      await enqueueItem(db, transaction, actor, 'timesheet', toPlain(created));
      return mapTimesheetRow(toPlain(created));
    },
  );
}

export async function updateIpdTimesheet(
  db: Database,
  id: number,
  input: unknown,
  actor: WorkbenchActor,
  actorRoles: readonly string[] = [],
): Promise<IpdTimesheetRecord> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new IpdOpsServiceError('INVALID_TIMESHEET_ID', 400, '工时记录 ID 无效');
  }
  const model = getTimesheetsModel(db);
  const preRow = await model.findOne({ where: { id } });
  if (!preRow) {
    throw new IpdOpsServiceError('TIMESHEET_NOT_FOUND', 404, `未找到工时记录 #${id}`);
  }
  const preExisting = mapTimesheetRow(toPlain(preRow));
  assertOwnerOrAdmin(preExisting, actor, actorRoles, '修改');

  if (input && typeof input === 'object') {
    const raw = input as Record<string, unknown>;
    const nextRawHours = typeof raw.hours === 'number' ? raw.hours : preExisting.hours;
    const nextRawTransit =
      typeof raw.transitHours === 'number' ? raw.transitHours : preExisting.transitHours;
    if (
      Number.isFinite(nextRawHours) &&
      (nextRawHours > MAX_DAILY_TIMESHEET_HOURS ||
        nextRawTransit > MAX_DAILY_TIMESHEET_HOURS ||
        nextRawHours + nextRawTransit > MAX_DAILY_TIMESHEET_HOURS)
    ) {
      throw new IpdOpsServiceError(
        'HOURS_LIMIT_EXCEEDED',
        400,
        `单笔工时与在途总时长不能超过 ${MAX_DAILY_TIMESHEET_HOURS} 小时`,
        {
          hours: nextRawHours,
          transitHours: nextRawTransit,
          maxDailyHours: MAX_DAILY_TIMESHEET_HOURS,
        },
      );
    }
  }

  const parsed = IpdTimesheetUpdateServerSchema.safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_TIMESHEET_UPDATE', 400, '更新工时参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const targetDate = data.entryDate ?? preExisting.entryDate;

  // P1-3 + P2-5: Transaction-serialized daily cap + optimistic lock_version check.
  return runInIpdOpsTransaction(
    db,
    `rd_ipd_timesheets:${preExisting.submittedByUserId}:${targetDate}`,
    async (transaction) => {
      const txOpts = transaction ? { transaction } : {};
      const row = await model.findOne({ where: { id }, ...txOpts, lock: !!transaction });
      if (!row) {
        throw new IpdOpsServiceError('TIMESHEET_NOT_FOUND', 404, `未找到工时记录 #${id}`);
      }
      const existing = mapTimesheetRow(toPlain(row));
      assertOwnerOrAdmin(existing, actor, actorRoles, '修改');

      if (data.lockVersion !== undefined && existing.lockVersion !== data.lockVersion) {
        throw new IpdOpsServiceError(
          'VERSION_CONFLICT',
          409,
          `工时记录 #${id} 已被更新（当前版本 v${existing.lockVersion}，提交版本 v${data.lockVersion}），请刷新后重试`,
          {
            recordId: id,
            currentLockVersion: existing.lockVersion,
            expectedLockVersion: data.lockVersion,
          },
        );
      }

      const nextEntryDate = data.entryDate ?? existing.entryDate;
      const nextHours = data.hours ?? existing.hours;
      const nextTransitHours = data.transitHours ?? existing.transitHours;
      const nextOnsiteType = data.onsiteType ?? existing.onsiteType;
      const nextOnsiteAllowance = resolveOnsiteAllowance(
        nextOnsiteType,
        data.onsiteAllowanceEligible !== undefined
          ? data.onsiteAllowanceEligible
          : nextOnsiteType === existing.onsiteType
            ? existing.onsiteAllowanceEligible
            : undefined,
      );

      const sameDayRows = (
        // The daily cap includes the caller's historical hours even after a project revokes access.
        await getTimesheetsModel(projectScope(db)?.source ?? db).findAll({
          attributes: ['id', 'hours', 'transit_hours', 'total_hours'],
          where: {
            submitted_by_user_id: existing.submittedByUserId,
            entry_date: nextEntryDate,
          },
          ...txOpts,
        })
      )
        .map((r: any) => mapTimesheetRow(toPlain(r)))
        .filter((item: IpdTimesheetRecord) => item.id !== id);

      const existingDailyTotal = sameDayRows.reduce(
        (sum: number, item: IpdTimesheetRecord) => sum + item.totalHours,
        0,
      );
      const totalHours = assertHoursWithinLimit({
        hours: nextHours,
        transitHours: nextTransitHours,
        entryDate: nextEntryDate,
        existingDailyTotal,
      });

      const expectedLock = data.lockVersion ?? existing.lockVersion;
      const updates = {
        entry_date: nextEntryDate,
        project_id: data.projectId ?? existing.projectId,
        project_name: data.projectName ?? existing.projectName,
        department: data.department ?? existing.department,
        work_type: data.workType ?? existing.workType,
        category: data.category ?? existing.category,
        hours: roundHours(nextHours),
        onsite_type: nextOnsiteType,
        transit_hours: roundHours(nextTransitHours),
        onsite_allowance_eligible: nextOnsiteAllowance,
        total_hours: totalHours,
        summary: data.summary ?? existing.summary,
        task_id: data.taskId !== undefined ? data.taskId : (existing.taskId ?? null),
        task_code: data.taskCode !== undefined ? data.taskCode : (existing.taskCode ?? null),
        lock_version: existing.lockVersion + 1,
      };

      trackItem('timesheet', toPlain(row), updates, actor);
      const hint = await enqueueItem(db, transaction, actor, 'timesheet', toPlain(row), updates);
      const updateRes = await model.update(updates, {
        where: { id, lock_version: expectedLock },
        ...txOpts,
      });
      const affected = Array.isArray(updateRes) ? Number(updateRes[0]) : Number(updateRes ?? 0);
      if (affected === 0) {
        throw new IpdOpsServiceError(
          'VERSION_CONFLICT',
          409,
          `工时记录 #${id} 发生并发更新冲突，请刷新后重试`,
          { recordId: id },
        );
      }

      const refreshed = await model.findOne({ where: { id }, ...txOpts });
      const result = mapTimesheetRow(refreshed ? toPlain(refreshed) : { ...toPlain(row), ...updates });
      return { ...result, ...hint };
    },
  );
}

export async function deleteIpdTimesheet(
  db: Database,
  id: number,
  actor: WorkbenchActor,
  actorRoles: readonly string[] = [],
): Promise<{ deletedId: number }> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new IpdOpsServiceError('INVALID_TIMESHEET_ID', 400, '工时记录 ID 无效');
  }
  const model = getTimesheetsModel(db);
  return runInIpdOpsTransaction(db, `rd_ipd_timesheets:delete:${id}`, async transaction => {
    const row = await model.findOne({ where: { id }, transaction, lock: !!transaction });
    if (!row) {
      throw new IpdOpsServiceError('TIMESHEET_NOT_FOUND', 404, `未找到工时记录 #${id}`);
    }
    const existing = mapTimesheetRow(toPlain(row));
    assertOwnerOrAdmin(existing, actor, actorRoles, '删除');

    if (existing.sourceSystem === 'meegle') {
      throw new IpdOpsServiceError('MEEGLE_RECORD_READONLY', 409, '已绑定的飞书工时不可删除');
    }
    await guardNativeCreate(db, transaction, 'timesheet', String(id));
    const affected = await model.destroy({ transaction, where: { id, lock_version: existing.lockVersion } });
    if (!affected) throw new IpdOpsServiceError('VERSION_CONFLICT', 409, '工时记录已变更，请刷新后重试');
    return { deletedId: id };
  });
}

function formatDateUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function resolvePeriodRange(
  filter: IpdTimesheetSummaryFilter,
  nowMs = Date.now(),
): { period: 'week' | 'month' | 'custom'; startDate: string; endDate: string } {
  if (filter.startDate && filter.endDate) {
    return {
      period: filter.period ?? 'custom',
      startDate: filter.startDate,
      endDate: filter.endDate,
    };
  }
  const period = filter.period === 'month' ? 'month' : 'week';
  const anchor = filter.anchorDate ? new Date(`${filter.anchorDate}T00:00:00.000Z`) : new Date(nowMs);
  const validAnchor = Number.isNaN(anchor.getTime()) ? new Date(nowMs) : anchor;

  if (period === 'month') {
    const start = new Date(Date.UTC(validAnchor.getUTCFullYear(), validAnchor.getUTCMonth(), 1));
    const end = new Date(Date.UTC(validAnchor.getUTCFullYear(), validAnchor.getUTCMonth() + 1, 0));
    return { period: 'month', startDate: formatDateUtc(start), endDate: formatDateUtc(end) };
  }

  const dayOfWeek = validAnchor.getUTCDay();
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const start = new Date(
    Date.UTC(
      validAnchor.getUTCFullYear(),
      validAnchor.getUTCMonth(),
      validAnchor.getUTCDate() + diffToMonday,
    ),
  );
  const end = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + 6),
  );
  return { period: 'week', startDate: formatDateUtc(start), endDate: formatDateUtc(end) };
}

export async function summarizeIpdTimesheets(
  db: Database,
  filter: IpdTimesheetSummaryFilter = {},
  nowMs = Date.now(),
  actor?: WorkbenchActor,
  actorRoles: readonly string[] = [],
): Promise<IpdTimesheetSummaryResponse> {
  const { period, startDate, endDate } = resolvePeriodRange(filter, nowMs);
  const list = await listIpdTimesheets(
    db,
    {
      startDate,
      endDate,
      projectId: filter.projectId,
      department: filter.department,
      submittedByUserId: filter.submittedByUserId,
    },
    actor,
    actorRoles,
  );

  const globalAllowanceDays = new Set<string>();
  const projectMap = new Map<
    string,
    {
      projectId: string;
      projectName: string;
      totalHours: number;
      workHours: number;
      transitHours: number;
      onsiteDayKeys: Set<string>;
      allowanceDayKeys: Set<string>;
      entryCount: number;
    }
  >();
  const deptMap = new Map<
    string,
    {
      department: string;
      totalHours: number;
      workHours: number;
      transitHours: number;
      onsiteDayKeys: Set<string>;
      allowanceDayKeys: Set<string>;
      entryCount: number;
    }
  >();

  for (const item of list.items) {
    const userDayKey = `${item.submittedByUserId}::${item.entryDate}`;
    if (item.onsiteAllowanceEligible) {
      globalAllowanceDays.add(userDayKey);
    }

    let proj = projectMap.get(item.projectId);
    if (!proj) {
      proj = {
        projectId: item.projectId,
        projectName: item.projectName,
        totalHours: 0,
        workHours: 0,
        transitHours: 0,
        onsiteDayKeys: new Set(),
        allowanceDayKeys: new Set(),
        entryCount: 0,
      };
      projectMap.set(item.projectId, proj);
    }
    proj.totalHours += item.totalHours;
    proj.workHours += item.hours;
    proj.transitHours += item.transitHours;
    proj.entryCount += 1;
    if (item.onsiteType !== 'none') proj.onsiteDayKeys.add(userDayKey);
    if (item.onsiteAllowanceEligible) proj.allowanceDayKeys.add(userDayKey);

    let dept = deptMap.get(item.department);
    if (!dept) {
      dept = {
        department: item.department,
        totalHours: 0,
        workHours: 0,
        transitHours: 0,
        onsiteDayKeys: new Set(),
        allowanceDayKeys: new Set(),
        entryCount: 0,
      };
      deptMap.set(item.department, dept);
    }
    dept.totalHours += item.totalHours;
    dept.workHours += item.hours;
    dept.transitHours += item.transitHours;
    dept.entryCount += 1;
    if (item.onsiteType !== 'none') dept.onsiteDayKeys.add(userDayKey);
    if (item.onsiteAllowanceEligible) dept.allowanceDayKeys.add(userDayKey);
  }

  const byProject: IpdTimesheetProjectSummary[] = Array.from(projectMap.values())
    .map((p) => ({
      projectId: p.projectId,
      projectName: p.projectName,
      totalHours: roundHours(p.totalHours),
      workHours: roundHours(p.workHours),
      transitHours: roundHours(p.transitHours),
      onsiteDays: p.onsiteDayKeys.size,
      allowanceEligibleDays: p.allowanceDayKeys.size,
      entryCount: p.entryCount,
    }))
    .sort((a, b) => b.totalHours - a.totalHours);

  const byDepartment: IpdTimesheetDepartmentSummary[] = Array.from(deptMap.values())
    .map((d) => ({
      department: d.department,
      totalHours: roundHours(d.totalHours),
      workHours: roundHours(d.workHours),
      transitHours: roundHours(d.transitHours),
      onsiteDays: d.onsiteDayKeys.size,
      allowanceEligibleDays: d.allowanceDayKeys.size,
      entryCount: d.entryCount,
    }))
    .sort((a, b) => b.totalHours - a.totalHours);

  return {
    period,
    startDate,
    endDate,
    scope: list.scope,
    totalHours: list.totalHours,
    workHours: list.workHours,
    transitHours: list.transitHours,
    onsiteEligibleCount: list.onsiteEligibleCount,
    onsiteEligibleDays: globalAllowanceDays.size,
    byProject,
    byDepartment,
  };
}

// Restrict the accounting query to the requested days and the server-derived owner.
export async function accountingEntries(db: Database, month: string, owner?: string, extraDay?: string) {
  const days = new Date(Date.parse(month + '-01T00:00:00Z'));
  const dates: string[] = [];
  while (formatDateUtc(days).startsWith(month)) {
    dates.push(formatDateUtc(days));
    days.setUTCDate(days.getUTCDate() + 1);
  }
  if (extraDay && !dates.includes(extraDay)) dates.push(extraDay);
  const rows = await getTimesheetsModel(db).findAll({
    where: { entry_date: dates, ...(owner ? { submitted_by_user_id: owner } : {}) },
    order: [['entry_date', 'DESC'], ['id', 'DESC']],
  });
  return (rows as unknown[]).map(row => mapTimesheetRow(toPlain(row)))
    .filter(row => dates.includes(row.entryDate) && (!owner || row.submittedByUserId === owner));
}

export {
  extractViewerDepartmentHint,
  listIpdTimesheetDepartments,
  type ListIpdTimesheetDepartmentsOptions,
} from './timesheet-departments';
