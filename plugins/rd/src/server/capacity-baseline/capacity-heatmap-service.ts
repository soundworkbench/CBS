import type { Database } from '@nocobase/database';
import {
  buildConsecutiveMonths,
  CAPACITY_DEPT_CODES,
  CAPACITY_DEPT_META,
  CapacityBudgetUpsertSchema,
  classifyUtilizationBand,
  DEFAULT_HEATMAP_MONTHS,
  DEFAULT_HOURS_PER_TASK_WORKDAY,
  formatYearMonth,
  normalizeIsoDate,
  resolveDeptCodeFromLabel,
  roundTo1,
  roundTo2,
  YEAR_MONTH_REGEX,
  type CapacityBudgetsListResponse,
  type CapacityDeptCode,
  type CapacityHeatmapCell,
  type CapacityHeatmapDepartmentRow,
  type CapacityHeatmapResponse,
  type CapacityProjectAllocation,
  type DeptCapacityBudgetRecord,
} from '../../shared/capacity-baseline/index';
import {
  assertNoContactPii,
  CapacityBaselineError,
  isUniqueConstraintError,
  normalizePersistedRoleTitle,
  readCollectionRowsSafe,
  requireCapacityCollection,
  resolveRoleDisplayTitle,
  runInCapacityTransaction,
  sanitizePlainText,
  toIsoTimestamp,
  toPlainRow,
  type CapacityBaselineActor,
} from './errors';

const UNCONFIGURED_BUDGET_HINT = '未配置月度产能预算，请点击配置 FTE 产能池';
const COMPLETED_TASK_STATUSES = new Set(['done', 'cancelled', 'closed']);

export function mapCapacityBudgetRow(raw: Record<string, any>): DeptCapacityBudgetRecord {
  const deptCode = (
    CAPACITY_DEPT_CODES.includes(raw.dept_code) ? raw.dept_code : 'software'
  ) as CapacityDeptCode;
  const meta = CAPACITY_DEPT_META[deptCode];
  return {
    id: Number(raw.id ?? 0),
    deptCode,
    deptName: String(raw.dept_name || meta.name),
    yearMonth: String(raw.year_month ?? ''),
    headcountFte: roundTo2(Number(raw.headcount_fte ?? 0)),
    availableHours: roundTo2(Number(raw.available_hours ?? 0)),
    lockVersion: Number(raw.lock_version ?? 1),
    updatedByName: normalizePersistedRoleTitle(raw.updated_by_name, 'PMO管理员'),
    createdAt: toIsoTimestamp(raw.created_at ?? raw.createdAt),
    updatedAt: toIsoTimestamp(raw.updated_at ?? raw.updatedAt),
  };
}

/**
 * Distributes an uncompleted IPD task's planned workload across YYYY-MM buckets
 * intersecting the requested heatmap window.
 */
export function distributeTaskPlannedHoursByMonth(
  task: Record<string, any>,
  targetMonthsSet: ReadonlySet<string>,
): Map<string, number> {
  const out = new Map<string, number>();
  const status = String(task.status ?? 'todo').trim().toLowerCase();
  if (COMPLETED_TASK_STATUSES.has(status)) return out;

  const rawEstimated = Number(task.estimated_hours ?? task.planned_hours ?? NaN);
  const explicitHours =
    Number.isFinite(rawEstimated) && rawEstimated > 0 ? roundTo2(rawEstimated) : null;

  const startDate = normalizeIsoDate(task.planned_start ?? task.plannedStart);
  const endDate = normalizeIsoDate(task.planned_end ?? task.plannedEnd);

  if (!startDate && !endDate) {
    return out;
  }

  // Single-date fallback (only start or only end specified)
  if (!startDate || !endDate) {
    const anchor = (endDate ?? startDate)!;
    const ym = anchor.slice(0, 7);
    if (targetMonthsSet.has(ym)) {
      out.set(ym, explicitHours ?? DEFAULT_HOURS_PER_TASK_WORKDAY * 2);
    }
    return out;
  }

  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  let cursorMs = Date.UTC(sy, sm - 1, sd);
  let endMs = Date.UTC(ey, em - 1, ed);
  if (endMs < cursorMs) {
    const tmp = cursorMs;
    cursorMs = endMs;
    endMs = tmp;
  }

  // Clamp iteration to at most 730 days to defend against malformed far-future dates
  const maxEndMs = cursorMs + 730 * 86_400_000;
  if (endMs > maxEndMs) endMs = maxEndMs;

  const workdaysByMonth = new Map<string, number>();
  let totalWorkdays = 0;

  for (let ms = cursorMs; ms <= endMs; ms += 86_400_000) {
    const dt = new Date(ms);
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const ym = formatYearMonth(dt);
    workdaysByMonth.set(ym, (workdaysByMonth.get(ym) ?? 0) + 1);
    totalWorkdays += 1;
  }

  // Weekend-only task fallback: assign minimum 1 workday to endDate's month
  if (totalWorkdays === 0) {
    const ym = endDate.slice(0, 7);
    if (targetMonthsSet.has(ym)) {
      out.set(ym, explicitHours ?? DEFAULT_HOURS_PER_TASK_WORKDAY);
    }
    return out;
  }

  for (const [ym, workdays] of workdaysByMonth.entries()) {
    if (!targetMonthsSet.has(ym)) continue;
    const hours =
      explicitHours !== null
        ? roundTo2((explicitHours * workdays) / totalWorkdays)
        : roundTo2(workdays * DEFAULT_HOURS_PER_TASK_WORKDAY);
    if (hours > 0) {
      out.set(ym, hours);
    }
  }

  return out;
}

export async function listCapacityBudgets(
  db: Database,
  filter: { startMonth?: string; months?: number; deptCode?: string } = {},
): Promise<CapacityBudgetsListResponse> {
  const col = requireCapacityCollection(db, 'rd_dept_capacity_budgets');
  const rows = (await col.model.findAll()).map(toPlainRow).map(mapCapacityBudgetRow);

  let monthsSet: Set<string> | null = null;
  if (filter.startMonth && YEAR_MONTH_REGEX.test(filter.startMonth.trim())) {
    const count = filter.months ?? DEFAULT_HEATMAP_MONTHS;
    monthsSet = new Set(buildConsecutiveMonths(filter.startMonth.trim(), count));
  }

  const deptFilter = filter.deptCode?.trim();
  const filtered = rows
    .filter((item) => {
      if (deptFilter && item.deptCode !== deptFilter) return false;
      if (monthsSet && !monthsSet.has(item.yearMonth)) return false;
      return true;
    })
    .sort((a, b) =>
      a.yearMonth !== b.yearMonth
        ? a.yearMonth.localeCompare(b.yearMonth)
        : CAPACITY_DEPT_CODES.indexOf(a.deptCode) - CAPACITY_DEPT_CODES.indexOf(b.deptCode),
    );

  return { items: filtered, total: filtered.length };
}

export async function upsertCapacityBudget(
  db: Database,
  rawInput: unknown,
  actor: CapacityBaselineActor,
): Promise<DeptCapacityBudgetRecord> {
  const parsed = CapacityBudgetUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new CapacityBaselineError(
      'INVALID_CAPACITY_BUDGET',
      400,
      firstIssue?.message || '产能预算参数校验失败',
      { issues: parsed.error.issues },
    );
  }

  const input = parsed.data;
  const meta = CAPACITY_DEPT_META[input.deptCode];
  const deptName = sanitizePlainText(input.deptName || meta.name) || meta.name;
  assertNoContactPii(deptName, '专业组名称');

  const headcountFte = roundTo2(input.headcountFte);
  const availableHours = roundTo2(
    input.availableHours ?? headcountFte * meta.defaultHoursPerFte,
  );
  if (headcountFte <= 0 || availableHours <= 0) {
    throw new CapacityBaselineError(
      'INVALID_CAPACITY_BUDGET',
      400,
      'FTE 人力数与月度可用工时必须大于 0',
    );
  }

  const safeRoleTitle = resolveRoleDisplayTitle(actor.roles);
  const col = requireCapacityCollection(db, 'rd_dept_capacity_budgets');

  try {
    return await runInCapacityTransaction(db, async (transaction) => {
      const txOpt = transaction ? { transaction } : {};
      const existingRaw = await col.model.findOne({
        where: { dept_code: input.deptCode, year_month: input.yearMonth },
        ...txOpt,
      });

      const now = new Date();
      if (existingRaw) {
        const existing = toPlainRow(existingRaw);
        const currentVersion = Number(existing.lock_version ?? 1);
        if (input.lockVersion !== undefined && input.lockVersion !== currentVersion) {
          throw new CapacityBaselineError(
            'CAPACITY_VERSION_CONFLICT',
            409,
            `产能配置已被他人更新（当前版本 v${currentVersion}，提交版本 v${input.lockVersion}），请刷新后重试`,
            { currentVersion, expectedVersion: input.lockVersion },
          );
        }

        const nextVersion = currentVersion + 1;
        const updateRes = await col.model.update(
          {
            dept_name: deptName,
            headcount_fte: headcountFte,
            available_hours: availableHours,
            lock_version: nextVersion,
            updated_by_name: safeRoleTitle,
            updated_at: now,
          },
          {
            where: { id: existing.id, lock_version: currentVersion },
            ...txOpt,
          },
        );
        const affectedRows = Array.isArray(updateRes)
          ? Number(updateRes[0] ?? 0)
          : Number(updateRes ?? 0);
        if (!Number.isFinite(affectedRows) || affectedRows <= 0) {
          throw new CapacityBaselineError(
            'CAPACITY_VERSION_CONFLICT',
            409,
            `产能配置并发更新冲突（原版本 v${currentVersion} 已被其他请求修改），请刷新后重试`,
            { expectedVersion: currentVersion },
          );
        }

        const refreshed = await col.model.findOne({
          where: { id: existing.id },
          ...txOpt,
        });
        return mapCapacityBudgetRow(
          toPlainRow(
            refreshed ?? {
              ...existing,
              dept_name: deptName,
              headcount_fte: headcountFte,
              available_hours: availableHours,
              lock_version: nextVersion,
              updated_by_name: safeRoleTitle,
              updated_at: now,
            },
          ),
        );
      }

      const created = await col.model.create(
        {
          dept_code: input.deptCode,
          dept_name: deptName,
          year_month: input.yearMonth,
          headcount_fte: headcountFte,
          available_hours: availableHours,
          lock_version: 1,
          updated_by_name: safeRoleTitle,
          created_at: now,
          updated_at: now,
        },
        txOpt,
      );
      return mapCapacityBudgetRow(toPlainRow(created));
    });
  } catch (err) {
    if (err instanceof CapacityBaselineError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new CapacityBaselineError(
        'CAPACITY_BUDGET_CONFLICT',
        409,
        '同专业组同月份产能预算并发写入冲突，请刷新后重试',
      );
    }
    throw err;
  }
}

interface CellDemandAccumulator {
  loggedHours: number;
  plannedHours: number;
  byProject: Map<string, { projectId: string; projectName: string; loggedHours: number; plannedHours: number }>;
}

function getOrCreateAcc(
  map: Map<string, CellDemandAccumulator>,
  deptCode: CapacityDeptCode,
  yearMonth: string,
): CellDemandAccumulator {
  const key = `${deptCode}::${yearMonth}`;
  let acc = map.get(key);
  if (!acc) {
    acc = { loggedHours: 0, plannedHours: 0, byProject: new Map() };
    map.set(key, acc);
  }
  return acc;
}

export async function getCapacityHeatmap(
  db: Database,
  params: { startMonth?: string; months?: number; projectId?: string } = {},
): Promise<CapacityHeatmapResponse> {
  const startMonth =
    params.startMonth && YEAR_MONTH_REGEX.test(params.startMonth.trim())
      ? params.startMonth.trim()
      : formatYearMonth(new Date());
  const months = buildConsecutiveMonths(startMonth, params.months ?? DEFAULT_HEATMAP_MONTHS);
  const monthsSet = new Set(months);
  const projectFilter = params.projectId?.trim() || '';
  const degradedSources: string[] = [];

  const [budgetRows, timesheetRows, taskRows, projectRows] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_dept_capacity_budgets', degradedSources),
    readCollectionRowsSafe(db, 'rd_ipd_timesheets', degradedSources),
    readCollectionRowsSafe(db, 'rd_ipd_tasks', degradedSources),
    readCollectionRowsSafe(db, 'rd_projects'),
  ]);

  const projectNameById = new Map<string, string>();
  for (const proj of projectRows) {
    const name = String(proj.name ?? '').trim();
    if (!name) continue;
    if (proj.id !== undefined && proj.id !== null) {
      projectNameById.set(String(proj.id), name);
    }
    if (proj.work_item_id) {
      projectNameById.set(String(proj.work_item_id), name);
    }
  }

  const budgetsByKey = new Map<string, DeptCapacityBudgetRecord>();
  for (const row of budgetRows) {
    const mapped = mapCapacityBudgetRow(row);
    if (!monthsSet.has(mapped.yearMonth)) continue;
    budgetsByKey.set(`${mapped.deptCode}::${mapped.yearMonth}`, mapped);
  }

  const demandByKey = new Map<string, CellDemandAccumulator>();

  // 1. Aggregate actual logged hours from rd_ipd_timesheets
  for (const ts of timesheetRows) {
    const entryDate = normalizeIsoDate(ts.entry_date ?? ts.entryDate);
    if (!entryDate) continue;
    const ym = entryDate.slice(0, 7);
    if (!monthsSet.has(ym)) continue;

    const projId = String(ts.project_id ?? ts.projectId ?? '').trim() || 'UNASSIGNED';
    if (projectFilter && projId !== projectFilter) continue;

    const deptCode = resolveDeptCodeFromLabel(ts.dept_code ?? ts.department);
    if (!deptCode) continue;

    const rawHours = Number(ts.total_hours ?? ts.totalHours ?? ts.hours ?? 0);
    if (!Number.isFinite(rawHours) || rawHours <= 0) continue;

    const projName =
      String(ts.project_name ?? ts.projectName ?? '').trim() ||
      projectNameById.get(projId) ||
      `项目 ${projId}`;

    const acc = getOrCreateAcc(demandByKey, deptCode, ym);
    acc.loggedHours = roundTo2(acc.loggedHours + rawHours);
    const pAcc = acc.byProject.get(projId) ?? {
      projectId: projId,
      projectName: projName,
      loggedHours: 0,
      plannedHours: 0,
    };
    pAcc.loggedHours = roundTo2(pAcc.loggedHours + rawHours);
    acc.byProject.set(projId, pAcc);
  }

  // 2. Aggregate uncompleted planned task hours from rd_ipd_tasks
  for (const task of taskRows) {
    const projId = String(task.project_id ?? task.projectId ?? '').trim() || 'UNASSIGNED';
    if (projectFilter && projId !== projectFilter) continue;

    const deptCode = resolveDeptCodeFromLabel(
      task.dept_code ?? task.department ?? task.owner_role ?? task.ownerRole,
    );
    if (!deptCode) continue;

    const monthlyHours = distributeTaskPlannedHoursByMonth(task, monthsSet);
    if (monthlyHours.size === 0) continue;

    const projName = projectNameById.get(projId) || `项目 ${projId}`;
    for (const [ym, hours] of monthlyHours.entries()) {
      const acc = getOrCreateAcc(demandByKey, deptCode, ym);
      acc.plannedHours = roundTo2(acc.plannedHours + hours);
      const pAcc = acc.byProject.get(projId) ?? {
        projectId: projId,
        projectName: projName,
        loggedHours: 0,
        plannedHours: 0,
      };
      pAcc.plannedHours = roundTo2(pAcc.plannedHours + hours);
      acc.byProject.set(projId, pAcc);
    }
  }

  // 3. Build canonical 7-dept x N-month heatmap matrix
  let configuredCells = 0;
  let unconfiguredCells = 0;
  let overloadedCells = 0;
  let severeOverloadedCells = 0;
  let peakRawUtilizationPct = -1;
  let peakCell: CapacityHeatmapResponse['summary']['peakCell'] = null;

  const departments: CapacityHeatmapDepartmentRow[] = CAPACITY_DEPT_CODES.map((deptCode) => {
    const meta = CAPACITY_DEPT_META[deptCode];
    let deptUtilSum = 0;
    let deptUtilCount = 0;
    let overloadedMonthCount = 0;
    let unconfiguredMonthCount = 0;

    const cells: CapacityHeatmapCell[] = months.map((yearMonth) => {
      const key = `${deptCode}::${yearMonth}`;
      const budget = budgetsByKey.get(key);
      const acc = demandByKey.get(key);

      const loggedHours = roundTo2(acc?.loggedHours ?? 0);
      const plannedHours = roundTo2(acc?.plannedHours ?? 0);
      const totalDemandHours = roundTo2(loggedHours + plannedHours);
      const availableHours =
        budget && Number.isFinite(budget.availableHours) && budget.availableHours > 0
          ? roundTo2(budget.availableHours)
          : 0;
      const budgetConfigured = availableHours > 0;

      // Zero-division guard & unrounded threshold evaluation (> 105% strictly before display rounding)
      const rawUtilizationPct = budgetConfigured
        ? (totalDemandHours / availableHours) * 100
        : null;
      const utilizationPct =
        rawUtilizationPct !== null && Number.isFinite(rawUtilizationPct)
          ? roundTo1(rawUtilizationPct)
          : null;
      const band =
        rawUtilizationPct !== null ? classifyUtilizationBand(rawUtilizationPct) : 'under_70';
      const isOverloaded = rawUtilizationPct !== null && rawUtilizationPct > 105;

      if (budgetConfigured && rawUtilizationPct !== null && utilizationPct !== null) {
        configuredCells += 1;
        deptUtilSum += rawUtilizationPct;
        deptUtilCount += 1;
        if (isOverloaded) {
          overloadedCells += 1;
          severeOverloadedCells += 1;
          overloadedMonthCount += 1;
        }
        if (!peakCell || rawUtilizationPct > peakRawUtilizationPct) {
          peakRawUtilizationPct = rawUtilizationPct;
          peakCell = {
            deptCode,
            deptName: budget?.deptName || meta.name,
            yearMonth,
            utilizationPct,
          };
        }
      } else {
        unconfiguredCells += 1;
        unconfiguredMonthCount += 1;
      }

      const topProjects: CapacityProjectAllocation[] = acc
        ? Array.from(acc.byProject.values())
            .map((p) => {
              const total = roundTo2(p.loggedHours + p.plannedHours);
              const sharePct =
                totalDemandHours > 0 ? roundTo1((total / totalDemandHours) * 100) : 0;
              return {
                projectId: p.projectId,
                projectName: p.projectName,
                loggedHours: roundTo2(p.loggedHours),
                plannedHours: roundTo2(p.plannedHours),
                totalHours: total,
                sharePct,
              };
            })
            .filter((p) => p.totalHours > 0)
            .sort((a, b) => b.totalHours - a.totalHours)
            .slice(0, 5)
        : [];

      return {
        deptCode,
        deptName: budget?.deptName || meta.name,
        yearMonth,
        budgetId: budget?.id ?? null,
        budgetLockVersion: budget?.lockVersion ?? null,
        budgetConfigured,
        headcountFte: budget?.headcountFte ?? 0,
        availableHours,
        loggedHours,
        plannedHours,
        totalDemandHours,
        utilizationPct,
        band,
        isOverloaded,
        configHint: budgetConfigured ? null : UNCONFIGURED_BUDGET_HINT,
        topProjects,
      };
    });

    return {
      deptCode,
      deptName: meta.name,
      cells,
      avgUtilizationPct: deptUtilCount > 0 ? roundTo1(deptUtilSum / deptUtilCount) : null,
      overloadedMonthCount,
      unconfiguredMonthCount,
    };
  });

  return {
    startMonth,
    months,
    departments,
    summary: {
      totalDepartments: CAPACITY_DEPT_CODES.length,
      totalCells: CAPACITY_DEPT_CODES.length * months.length,
      configuredCells,
      unconfiguredCells,
      overloadedCells,
      severeOverloadedCells,
      peakUtilizationPct: peakCell ? (peakCell as { utilizationPct: number }).utilizationPct : null,
      peakCell,
      degradedSources,
    },
  };
}
