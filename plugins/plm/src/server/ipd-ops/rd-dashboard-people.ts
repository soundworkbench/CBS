import { resolveDeptCodeFromLabel } from '../../shared/capacity-baseline';
import { calendarDay } from '../../shared/ipd/calendarDay';
import { roundHours } from './errors';
import { percent, round, type Dashboard, type Row } from './rd-dashboard-common';
import { openTask } from './rd-dashboard-work';
import { buildSixWeekBuckets, DEFAULT_WEEKLY_MEMBER_CAPACITY_HOURS, distributeTaskHoursAcrossWeeks } from './schedule-service';

export function capacityMetrics(ctx: Dashboard, tasks: Row[]) {
  const weeks = buildSixWeekBuckets(ctx.today).slice(0, 4);
  const people = new Map<string, { group: string; hours: number[]; projects: Set<string> }>();
  for (const task of tasks.filter(openTask)) {
    const member = ctx.person(task.assignee_user_id, task.assignee_name, task.assignee_department_name);
    if (!member) continue;
    const allocation = distributeTaskHoursAcrossWeeks(task, weeks);
    if (!allocation.size) continue;
    const group = resolveDeptCodeFromLabel(task.assignee_department_name) ??
      resolveDeptCodeFromLabel(task.dept_code ?? task.owner_role) ?? 'other';
    const person = people.get(member) ?? { group, hours: weeks.map(() => 0), projects: new Set<string>() };
    weeks.forEach((w, i) => {
      const hours = allocation.get(w.weekKey) ?? 0;
      person.hours[i] += hours;
      if (i === 0 && hours) person.projects.add(ctx.projects.get(String(task.project_id))!.projectId);
    });
    people.set(member, person);
  }
  const capacity = DEFAULT_WEEKLY_MEMBER_CAPACITY_HOURS;
  const loads = [...people].map(([member, p]) => ({
    member, loadPct: round(100 * p.hours[0] / capacity), projects: [...p.projects],
    overloaded: p.hours[0] > capacity, idle: p.hours[0] * 100 < ctx.thresholds.capacityIdlePct * capacity,
  })).sort((a, b) => b.loadPct - a.loadPct);
  const overloaded = loads.filter(p => p.overloaded);
  const groups = new Set([...people.values()].map(p => p.group));
  const matrix = [...groups].map(group => {
    const members = [...people.values()].filter(p => p.group === group);
    return { group, loads: weeks.map((week, i) => ({
      week: week.startDate, loadPct: percent(members.reduce((sum, p) => sum + p.hours[i], 0), members.length * capacity),
    })) };
  });
  return {
    summary: { participants: loads.length, averageLoadPct: loads.length
      ? round(loads.reduce((sum, p) => sum + p.loadPct, 0) / loads.length) : 0,
      overloaded: overloaded.length, idle: loads.filter(p => p.idle).length },
    overloaded, conflicts: loads.filter(p => p.projects.length > 1), matrix,
  };
}

// The weekly report includes today. Reminders use completed weekdays only.
export function reportingWindow(today: string) {
  const monday = buildSixWeekBuckets(today)[0].startDate;
  const dates = [];
  const completed = [];
  for (let ms = Date.parse(today); ms >= Date.parse(monday) || completed.length < 2; ms -= 86_400_000) {
    const date = new Date(ms);
    const day = date.toISOString().slice(0, 10);
    dates.push(day);
    if (day < today && date.getUTCDay() % 6 !== 0) completed.push(day);
  }
  return { monday, dates, completed };
}

export function timesheetMetrics(ctx: Dashboard, tasks: Row[], team: Row[], entries: Row[], owner?: string) {
  const { monday, completed, dates } = reportingWindow(ctx.today);
  const roster = new Set<string>();
  function include(value: unknown) {
    const id = String(value ?? '').trim();
    if (id && (!owner || id === owner)) roster.add(id);
  }
  for (const row of team) include(row.user_id);
  for (const row of tasks.filter(openTask)) include(row.assignee_user_id);
  const reports = new Map<string, Set<string>>();
  const submitted = new Set<string>();
  const projects = new Map<string, number>();
  const lines = new Map<string, number>();
  let total = 0;
  for (const entry of entries) {
    const day = calendarDay(entry.entry_date);
    const id = String(entry.submitted_by_user_id ?? '').trim();
    if (!day || !dates.includes(day) || !id || (owner && id !== owner)) continue;
    const hours = Number(entry.total_hours ?? (Number(entry.hours) + Number(entry.transit_hours ?? 0)));
    if (!Number.isFinite(hours) || hours <= 0) continue;
    const reported = reports.get(id) ?? new Set<string>();
    reported.add(day);
    reports.set(id, reported);
    if (day < monday) continue;
    include(id);
    submitted.add(id);
    const { projectId, productLine } = ctx.projects.get(String(entry.project_id))!;
    projects.set(projectId, (projects.get(projectId) ?? 0) + hours);
    lines.set(productLine, (lines.get(productLine) ?? 0) + hours);
    total += hours;
  }
  const shares = (map: Map<string, number>) => [...map].map(([group, hours]) =>
    ({ group, hours: roundHours(hours), sharePct: percent(hours, total) })).sort((a, b) => b.hours - a.hours);
  const missing = [...roster].filter(id => !reports.get(id)?.has(completed[0]));
  return {
    scope: owner ? 'self' : 'projects', weekStart: monday,
    summary: { expected: roster.size, submitted: submitted.size, coverageRate: percent(submitted.size, roster.size),
      totalHours: roundHours(total), missingCount: missing.length, dueDate: completed[0] },
    byProject: shares(projects), byProductLine: shares(lines),
    reminders: missing.filter(id => !reports.get(id)?.has(completed[1])).map(id => ({ member: ctx.person(id) })),
  };
}
