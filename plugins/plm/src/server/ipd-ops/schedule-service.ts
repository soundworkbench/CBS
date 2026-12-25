import type { Database } from '@nocobase/database';
import {
  CAPACITY_DEPT_CODES,
  CAPACITY_DEPT_META,
  DEFAULT_HOURS_PER_TASK_WORKDAY,
  formatYearMonth,
  normalizeIsoDate,
  resolveDeptCodeFromLabel,
  roundTo1,
  roundTo2,
  type CapacityDeptCode,
} from '../../shared/capacity-baseline/index';
import type {
  IpdScheduleCellTask,
  IpdScheduleLoadLevel,
  IpdScheduleRow,
  IpdScheduleWeekBucket,
  IpdScheduleWeeklyCell,
  IpdScheduleWeeklyLoadFilter,
  IpdScheduleWeeklyLoadResponse,
} from '../../shared/ipd-ops/wave2a';
import { toPlain } from './errors';

const COMPLETED_TASK_STATUSES = new Set(['done', 'cancelled', 'closed']);
export const DEFAULT_WEEKLY_MEMBER_CAPACITY_HOURS = 40;
const WEEKS_WINDOW_COUNT = 6;
const WEEKS_PER_MONTH = 4.2;

function formatIsoDateUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getIsoWeekKey(monday: Date): string {
  const temp = new Date(
    Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate()),
  );
  // Thursday in current week decides the ISO year.
  temp.setUTCDate(temp.getUTCDate() + 3);
  const yearStart = new Date(Date.UTC(temp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((temp.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${temp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function buildSixWeekBuckets(startDateRaw?: string, nowMs = Date.now()): IpdScheduleWeekBucket[] {
  const normalized = normalizeIsoDate(startDateRaw);
  const anchor = normalized ? new Date(`${normalized}T00:00:00.000Z`) : new Date(nowMs);
  const utcAnchor = new Date(
    Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate()),
  );
  const dow = utcAnchor.getUTCDay();
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  const firstMonday = new Date(utcAnchor.getTime() + diffToMonday * 86_400_000);

  const buckets: IpdScheduleWeekBucket[] = [];
  for (let i = 0; i < WEEKS_WINDOW_COUNT; i++) {
    const start = new Date(firstMonday.getTime() + i * 7 * 86_400_000);
    const end = new Date(start.getTime() + 6 * 86_400_000);
    const startIso = formatIsoDateUtc(start);
    const endIso = formatIsoDateUtc(end);
    const weekKey = getIsoWeekKey(start);
    buckets.push({
      weekKey,
      label: `${startIso.slice(5)}~${endIso.slice(5)}`,
      startDate: startIso,
      endDate: endIso,
      workdays: 5,
    });
  }
  return buckets;
}

export function classifyWeeklyLoadLevel(utilizationPct: number): IpdScheduleLoadLevel {
  if (!Number.isFinite(utilizationPct) || utilizationPct <= 85) return 'normal';
  if (utilizationPct <= 100) return 'full';
  return 'overload';
}

export function distributeTaskHoursAcrossWeeks(
  task: Record<string, any>,
  weeks: readonly IpdScheduleWeekBucket[],
): Map<string, number> {
  const out = new Map<string, number>();
  const status = String(task.status ?? 'todo').trim().toLowerCase();
  if (COMPLETED_TASK_STATUSES.has(status)) return out;

  const rawEstimated = Number(task.estimated_hours ?? task.planned_hours ?? NaN);
  const explicitHours =
    Number.isFinite(rawEstimated) && rawEstimated > 0 ? roundTo2(rawEstimated) : null;

  const startDate = normalizeIsoDate(task.planned_start ?? task.plannedStart);
  const endDate = normalizeIsoDate(task.planned_end ?? task.plannedEnd);
  if (!startDate && !endDate) return out;

  const findBucketKey = (isoDate: string): string | null => {
    for (const w of weeks) {
      if (isoDate >= w.startDate && isoDate <= w.endDate) return w.weekKey;
    }
    return null;
  };

  if (!startDate || !endDate) {
    const anchor = (endDate ?? startDate)!;
    const weekKey = findBucketKey(anchor);
    if (weekKey) {
      out.set(weekKey, explicitHours ?? DEFAULT_HOURS_PER_TASK_WORKDAY * 2);
    }
    return out;
  }

  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  let cursorMs = Date.UTC(sy!, sm! - 1, sd!);
  let endMs = Date.UTC(ey!, em! - 1, ed!);
  if (endMs < cursorMs) {
    const tmp = cursorMs;
    cursorMs = endMs;
    endMs = tmp;
  }

  const maxEndMs = cursorMs + 365 * 86_400_000;
  if (endMs > maxEndMs) endMs = maxEndMs;

  const workdaysByWeek = new Map<string, number>();
  let totalWorkdays = 0;

  for (let ms = cursorMs; ms <= endMs; ms += 86_400_000) {
    const dt = new Date(ms);
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    totalWorkdays += 1;
    const wk = findBucketKey(formatIsoDateUtc(dt));
    if (wk) {
      workdaysByWeek.set(wk, (workdaysByWeek.get(wk) ?? 0) + 1);
    }
  }

  if (totalWorkdays === 0) {
    const wk = findBucketKey(endDate);
    if (wk) {
      out.set(wk, explicitHours ?? DEFAULT_HOURS_PER_TASK_WORKDAY);
    }
    return out;
  }

  for (const [wk, workdays] of workdaysByWeek.entries()) {
    const hours =
      explicitHours !== null
        ? roundTo2((explicitHours * workdays) / totalWorkdays)
        : roundTo2(workdays * DEFAULT_HOURS_PER_TASK_WORKDAY);
    if (hours > 0) {
      out.set(wk, hours);
    }
  }

  return out;
}

async function readRowsSafe(db: Database, name: string): Promise<Array<Record<string, any>>> {
  const col = db.getCollection(name);
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  try {
    const rows = await col.model.findAll({});
    return Array.isArray(rows) ? rows.map((r: any) => toPlain(r)) : [];
  } catch {
    return [];
  }
}

/**
 * Projects a 6-week member or team schedule & workload heatmap (`normal` 正常 / `full` 满载 /
 * `overload` 超载) from active `rd_ipd_tasks` + `rd_dept_capacity_budgets`, including
 * per-cell task breakdowns for the right-hand detail drawer.
 */
export async function getIpdScheduleWeeklyLoad(
  db: Database,
  filter: IpdScheduleWeeklyLoadFilter = {},
  nowMs = Date.now(),
): Promise<IpdScheduleWeeklyLoadResponse> {
  const groupBy: 'member' | 'team' = filter.groupBy === 'team' ? 'team' : 'member';
  const weeks = buildSixWeekBuckets(filter.startDate, nowMs);
  const startDate = weeks[0]!.startDate;
  const projectFilter = (filter.projectId ?? '').trim();
  const deptFilter = (filter.deptCode ?? '').trim();
  const keyword = (filter.search ?? filter.q ?? '').trim().toLowerCase();

  const [taskRows, budgetRows, projectRows] = await Promise.all([
    readRowsSafe(db, 'rd_ipd_tasks'),
    readRowsSafe(db, 'rd_dept_capacity_budgets'),
    readRowsSafe(db, 'rd_projects'),
  ]);

  const projectNameById = new Map<string, string>();
  for (const proj of projectRows) {
    const name = String(proj.name ?? '').trim();
    if (!name) continue;
    if (proj.work_item_id) projectNameById.set(String(proj.work_item_id), name);
    if (proj.id !== undefined && proj.id !== null) projectNameById.set(String(proj.id), name);
  }

  // Map dept_code::YYYY-MM -> weekly available hours from rd_dept_capacity_budgets
  const weeklyBudgetByDeptMonth = new Map<string, number>();
  for (const b of budgetRows) {
    const code = String(b.dept_code ?? '').trim();
    const ym = String(b.year_month ?? '').trim();
    const avail = Number(b.available_hours ?? 0);
    const fte = Number(b.headcount_fte ?? 0);
    if (!code || !ym) continue;
    const weekly =
      Number.isFinite(avail) && avail > 0
        ? roundTo2(avail / WEEKS_PER_MONTH)
        : Number.isFinite(fte) && fte > 0
          ? roundTo2(fte * DEFAULT_WEEKLY_MEMBER_CAPACITY_HOURS)
          : 0;
    if (weekly > 0) {
      weeklyBudgetByDeptMonth.set(`${code}::${ym}`, weekly);
    }
  }

  interface RowAccumulator {
    rowKey: string;
    rowType: 'member' | 'team';
    label: string;
    deptCode: CapacityDeptCode | null;
    deptName: string;
    weekTasks: Map<string, IpdScheduleCellTask[]>;
  }

  const rowMap = new Map<string, RowAccumulator>();
  const ensureRow = (
    rowKey: string,
    rowType: 'member' | 'team',
    label: string,
    deptCode: CapacityDeptCode | null,
    deptName: string,
  ): RowAccumulator => {
    let existing = rowMap.get(rowKey);
    if (!existing) {
      existing = {
        rowKey,
        rowType,
        label,
        deptCode,
        deptName,
        weekTasks: new Map(weeks.map((w) => [w.weekKey, []])),
      };
      rowMap.set(rowKey, existing);
    }
    return existing;
  };

  if (groupBy === 'team') {
    for (const code of CAPACITY_DEPT_CODES) {
      if (deptFilter && deptFilter !== 'ALL' && code !== deptFilter) continue;
      ensureRow(code, 'team', CAPACITY_DEPT_META[code].name, code, CAPACITY_DEPT_META[code].name);
    }
  }

  for (const task of taskRows) {
    const status = String(task.status ?? 'todo').trim().toLowerCase();
    if (COMPLETED_TASK_STATUSES.has(status)) continue;

    const projectId = String(task.project_id ?? '').trim() || 'UNASSIGNED';
    if (projectFilter && projectId !== projectFilter) continue;

    const deptCode = resolveDeptCodeFromLabel(
      task.dept_code ?? task.department ?? task.owner_role ?? task.assignee_name,
    );
    if (deptFilter && deptFilter !== 'ALL' && deptCode !== deptFilter) continue;

    const weeklyAlloc = distributeTaskHoursAcrossWeeks(task, weeks);
    if (weeklyAlloc.size === 0) continue;

    const projectName = projectNameById.get(projectId) || `项目 ${projectId}`;
    const assigneeName = String(task.assignee_name ?? '').trim();
    const assigneeUserId = String(task.assignee_user_id ?? '').trim();
    const ownerRole = String(task.owner_role ?? '研发工程师').trim() || '研发工程师';

    let acc: RowAccumulator;
    if (groupBy === 'team') {
      const effectiveDept: CapacityDeptCode = deptCode ?? 'software';
      const meta = CAPACITY_DEPT_META[effectiveDept];
      acc = ensureRow(effectiveDept, 'team', meta.name, effectiveDept, meta.name);
    } else {
      const label = assigneeName || ownerRole;
      const rowKey = assigneeUserId ? `user:${assigneeUserId}` : `role:${label}`;
      const deptName = deptCode ? CAPACITY_DEPT_META[deptCode].name : ownerRole;
      acc = ensureRow(rowKey, 'member', label, deptCode, deptName);
    }

    for (const [weekKey, allocatedHours] of weeklyAlloc.entries()) {
      const list = acc.weekTasks.get(weekKey);
      if (!list) continue;
      list.push({
        id: Number(task.id ?? 0),
        taskCode: String(task.task_code ?? ''),
        title: String(task.title ?? ''),
        projectId,
        projectName,
        status: String(task.status ?? 'todo'),
        priority: String(task.priority ?? 'P1'),
        allocatedHours: roundTo2(allocatedHours),
        plannedStart: normalizeIsoDate(task.planned_start),
        plannedEnd: normalizeIsoDate(task.planned_end),
      });
    }
  }

  let normalCells = 0;
  let fullCells = 0;
  let overloadCells = 0;
  let globalPeakUtil = 0;

  const rows: IpdScheduleRow[] = [];
  for (const acc of rowMap.values()) {
    if (keyword) {
      const hitLabel =
        acc.label.toLowerCase().includes(keyword) || acc.deptName.toLowerCase().includes(keyword);
      const hitTask = Array.from(acc.weekTasks.values()).some((tasks) =>
        tasks.some(
          (t) =>
            t.title.toLowerCase().includes(keyword) ||
            t.taskCode.toLowerCase().includes(keyword) ||
            t.projectName.toLowerCase().includes(keyword),
        ),
      );
      if (!hitLabel && !hitTask) continue;
    }

    let totalAllocatedHours = 0;
    let peakUtilizationPct = 0;
    let overloadWeekCount = 0;
    let budgetConfigured = false;
    let representativeCapacity = DEFAULT_WEEKLY_MEMBER_CAPACITY_HOURS;

    const cells: IpdScheduleWeeklyCell[] = weeks.map((w) => {
      const tasks = (acc.weekTasks.get(w.weekKey) ?? [])
        .slice()
        .sort((a, b) => b.allocatedHours - a.allocatedHours);
      const allocatedHours = roundTo2(tasks.reduce((sum, t) => sum + t.allocatedHours, 0));

      let capacityHours = DEFAULT_WEEKLY_MEMBER_CAPACITY_HOURS;
      if (groupBy === 'team' && acc.deptCode) {
        const ym = formatYearMonth(new Date(`${w.startDate}T00:00:00.000Z`));
        const budgeted = weeklyBudgetByDeptMonth.get(`${acc.deptCode}::${ym}`);
        if (budgeted && budgeted > 0) {
          capacityHours = budgeted;
          budgetConfigured = true;
          representativeCapacity = budgeted;
        }
      } else {
        budgetConfigured = true;
      }

      const rawUtil = capacityHours > 0 ? (allocatedHours / capacityHours) * 100 : 0;
      const utilizationPct = roundTo1(rawUtil);
      const loadLevel = classifyWeeklyLoadLevel(rawUtil);

      totalAllocatedHours = roundTo2(totalAllocatedHours + allocatedHours);
      if (utilizationPct > peakUtilizationPct) peakUtilizationPct = utilizationPct;
      if (utilizationPct > globalPeakUtil) globalPeakUtil = utilizationPct;

      if (loadLevel === 'overload') {
        overloadCells += 1;
        overloadWeekCount += 1;
      } else if (loadLevel === 'full') {
        fullCells += 1;
      } else {
        normalCells += 1;
      }

      return {
        weekKey: w.weekKey,
        allocatedHours,
        capacityHours,
        utilizationPct,
        loadLevel,
        taskCount: tasks.length,
        tasks,
      };
    });

    rows.push({
      rowKey: acc.rowKey,
      rowType: acc.rowType,
      label: acc.label,
      deptCode: acc.deptCode,
      deptName: acc.deptName,
      budgetConfigured,
      weeklyCapacityHours: representativeCapacity,
      totalAllocatedHours,
      peakUtilizationPct,
      overloadWeekCount,
      cells,
    });
  }

  rows.sort((a, b) => {
    if (b.overloadWeekCount !== a.overloadWeekCount) return b.overloadWeekCount - a.overloadWeekCount;
    if (b.peakUtilizationPct !== a.peakUtilizationPct) {
      return b.peakUtilizationPct - a.peakUtilizationPct;
    }
    return a.label.localeCompare(b.label);
  });

  return {
    startDate,
    groupBy,
    weeks,
    rows,
    summary: {
      totalRows: rows.length,
      normalCells,
      fullCells,
      overloadCells,
      peakUtilizationPct: roundTo1(globalPeakUtil),
    },
  };
}
