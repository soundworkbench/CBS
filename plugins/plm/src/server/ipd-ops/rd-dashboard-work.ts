import { calendarDay } from '../../shared/ipd/calendarDay';
import type { ProjectPlanFields } from '../../shared/ipd/planCompletionRate';
import { PRODUCT_DEV_FLOW_STAGES } from '../../shared/projectStages';
import { parseJsonObject } from '../ipd/ipd-error';
import { days, distribution, elapsed, label, percent, round, severe, type Dashboard, type Row } from './rd-dashboard-common';

export function issueMetrics(ctx: Dashboard, issues: Row[], history: Row[]) {
  const { today, thresholds, person, projects } = ctx;
  const entered = new Map<string, string>();
  for (const event of history) {
    if (event.action !== 'work_item_status') continue;
    const data = parseJsonObject<Row>(event.after_json);
    const changes = Array.isArray(data?.changes) ? data.changes : [];
    const status = changes.find(change => change?.field === 'status')?.after;
    const date = calendarDay(data?.at ?? event.createdAt ?? event.created_at);
    const key = JSON.stringify([event.project_work_item_id, event.node_key, status]);
    if (date && date > (entered.get(key) ?? '')) entered.set(key, date);
  }
  const open = issues.filter(i => i.status !== 'closed');
  const serious = issues.filter(severe);
  const ranked = open.filter(severe).map(i => {
    const key = JSON.stringify([i.project_id, 'work_item:issue:' + i.id, i.status]);
    // Non-status edits must not reset the clock. Imported records can lack local history.
    const created = i.createdAt ?? i.created_at;
    const since = entered.get(key) ?? i.status_changed_at ??
      (i.status === 'open' ? created : i.updatedAt ?? i.updated_at) ?? created;
    const stayDays = elapsed(today, since);
    const threshold = i.severity === 'S0' ? thresholds.criticalIssueStayDays : thresholds.majorIssueStayDays;
    return { projectId: projects.get(String(i.project_id))!.projectId, issueCode: label(i.issue_code),
      severity: label(i.severity), status: label(i.status), stayDays,
      exceededEscalationThreshold: stayDays >= threshold };
  }).sort((a, b) => b.stayDays - a.stayDays);
  const closure = (rows: Row[]) => {
    const closed = rows.filter(i => i.status === 'closed').length;
    return { total: rows.length, closed, open: rows.length - closed, closureRate: percent(closed, rows.length) };
  };
  return {
    summary: { ...closure(issues), inProgress: open.length, criticalMajor: closure(serious),
      critical: closure(issues.filter(i => i.severity === 'S0')), major: closure(issues.filter(i => i.severity === 'S1')) },
    stayRanking: ranked,
    openByProject: distribution(open, i => projects.get(String(i.project_id))!.projectId),
    openByOwner: distribution(open, i => person(i.owner_user_id, i.owner_name, i.owner_department_name) ?? '未分配'),
  };
}

export function overviewMetrics(ctx: Dashboard, plans: Map<string, ProjectPlanFields>,
  issues: ReturnType<typeof issueMetrics>) {
  const projects = [...ctx.projects.values()];
  const keyProjects = projects.filter(p => p.projectGradeLabel === '公司级');
  const scores = [...plans].flatMap(([id, plan]) => {
    if (plan.planCompletionRate === null) return [];
    const { items, baseRate, changeCount, changeFactor } = plan.planCompletionSummary;
    const current = items.find(i => i.isCurrent);
    const delayed = items.filter(i => i.score !== null && i.score < 100)
      .sort((a, b) => a.score! - b.score!)[0];
    return [{ ...ctx.projects.get(id)!, rate: plan.planCompletionRate, baseRate, changeCount, changeFactor,
      warningLevel: plan.warningLevel,
      currentReview: current?.label ?? null, overdueDays: elapsed(ctx.today, current?.plannedEnd),
      mainDelayedReview: delayed ? { nodeKey: delayed.nodeKey, label: delayed.label,
        overdueDays: elapsed(delayed.end!, delayed.plannedEnd) } : null }];
  }).sort((a, b) => a.rate - b.rate);
  const average = (rows: typeof scores) => rows.length
    ? round(rows.reduce((sum, row) => sum + row.rate, 0) / rows.length) : null;
  const warnings = scores.filter(p => p.warningLevel !== 'none');
  const count = (category: string) => keyProjects.filter(p => p.category === category).length;
  return {
    keyProjects: {
      total: keyProjects.length, inProgress: count('进行中'), maintenance: count('维护中'),
      paused: count('已暂停'), closed: count('已结项'),
      stages: PRODUCT_DEV_FLOW_STAGES.map(({ key, label }) => {
        const rows = keyProjects.filter(p => p.stage === key);
        return { key, label, count: rows.length, projects: rows };
      }),
    },
    planCompletion: {
      overallAvgRate: average(scores),
      companyGradeAvgRate: average(scores.filter(p => p.projectGradeLabel === '公司级')),
      departmentGradeAvgRate: average(scores.filter(p => p.projectGradeLabel === '部门级')),
      lowestProjects: scores.slice(0, 8),
    },
    warnings: {
      level1: warnings.filter(p => p.warningLevel === 'level1').length,
      level2: warnings.filter(p => p.warningLevel === 'level2').length,
      level3: warnings.filter(p => p.warningLevel === 'level3').length,
      projects: warnings,
    },
    issues: { ...issues.summary, topStays: issues.stayRanking.filter(i => i.exceededEscalationThreshold).slice(0, 8) },
  };
}

export const openTask = (task: Row) => !['done', 'closed', 'cancelled'].includes(task.status);

export function taskMetrics(ctx: Dashboard, tasks: Row[]) {
  const active = tasks.filter(openTask);
  const list = active.flatMap(task => {
    const due = calendarDay(task.planned_end);
    if (!due) return [];
    const remaining = days(due, ctx.today)!;
    if (remaining > 3) return [];
    return [{ projectId: ctx.projects.get(String(task.project_id))!.projectId, taskCode: label(task.task_code),
      priority: label(task.priority), phase: label(task.phase), plannedEnd: due, remainingDays: remaining,
      responsible: ctx.person(task.assignee_user_id, task.assignee_name, task.assignee_department_name) }];
  }).sort((a, b) => a.remainingDays - b.remainingDays);
  const overdue = list.filter(t => t.remainingDays < 0);
  const dueSoon = list.filter(t => t.remainingDays >= 0);
  const keyTask = (t: typeof list[number]) => ['P0', 'P1'].includes(t.priority);
  return {
    summary: { total: tasks.length, inProgress: active.filter(t => t.status === 'in_progress').length,
      completed: tasks.filter(t => t.status === 'done').length, blocked: active.filter(t => t.status === 'blocked').length,
      overdueCount: overdue.length, dueSoonCount: dueSoon.length },
    overdue: overdue.filter(keyTask), dueSoon: dueSoon.filter(keyTask),
    topByResponsible: distribution(active, t =>
      ctx.person(t.assignee_user_id, t.assignee_name, t.assignee_department_name) ?? '未分配').slice(0, 8),
    topByStage: distribution(active, t => label(t.phase) || '未分配').slice(0, 8),
  };
}

export function riskMetrics(ctx: Dashboard, risks: Row[]) {
  const exposed = risks.filter(r => !['closed', 'mitigated'].includes(r.status));
  const high = exposed.filter(r => r.risk_level === 'high').map(r => {
    const created = r.created_at ?? r.createdAt;
    const staleDays = elapsed(ctx.today, r.updated_at ?? r.updatedAt ?? created);
    return { projectId: ctx.projects.get(String(r.project_id))!.projectId, riskCode: label(r.risk_code),
      exposureDays: elapsed(ctx.today, created), staleDays, overdue: staleDays > ctx.thresholds.riskStaleDays };
  }).sort((a, b) => b.staleDays - a.staleDays);
  return {
    summary: { total: risks.length, exposed: exposed.length, mitigated: risks.length - exposed.length, openHigh: high.length },
    highRisks: high,
    byLevelAndStage: ['high', 'medium', 'low'].map(level => ({
      level, stages: distribution(risks.filter(r => r.risk_level === level),
        r => ctx.projects.get(String(r.project_id))!.stage),
    })),
  };
}
