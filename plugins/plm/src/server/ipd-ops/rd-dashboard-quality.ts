import { calendarDay } from '../../shared/ipd/calendarDay';
import { PLAN_REVIEWS } from '../../shared/ipd/planCompletionRate';
import { parseJsonObject } from '../ipd/ipd-error';
import { days, label, percent, severe, type Dashboard, type Row } from './rd-dashboard-common';

const gateKey = (id: unknown, node: unknown) => JSON.stringify([String(id), node]);
const signatureKey = (row: Row) => JSON.stringify([String(row.project_id), row.node_key, Number(row.round_no)]);
const passed = (status: string) => ['passed', 'done', 'finished', 'completed', '已通过'].includes(status);
const upcoming = (today: string, date: string | null) => {
  const remaining = date && days(date, today);
  return typeof remaining === 'number' && remaining >= 0 && remaining <= 14;
};

function pendingReviewers(round: Row, items: Row[]) {
  const roles = parseJsonObject<Row>(round.snapshot_json)?.roleAssessments;
  const pending = new Set<string>();
  if (Array.isArray(roles) && roles.length) {
    for (const role of roles) {
      const votes = Array.isArray(role?.votes) ? role.votes : [];
      for (const id of Array.isArray(role?.reviewerIds) ? role.reviewerIds : []) {
        const vote = votes.find((v: Row) => String(v.reviewerUserId) === String(id));
        if ((vote?.decision ?? role.decision ?? 'pending') === 'pending') pending.add(String(id));
      }
    }
  } else {
    for (const item of items) if (item.verdict === 'pending') pending.add(String(item.reviewer_id));
  }
  return [...pending];
}

export function reviewMetrics(ctx: Dashboard, nodes: Row[], rounds: Row[], items: Row[]) {
  const latest = new Map<string, Row>();
  const signatures = new Map<string, Row[]>();
  for (const item of items) {
    const key = signatureKey(item);
    const group = signatures.get(key) ?? [];
    group.push(item);
    signatures.set(key, group);
  }
  const gates = new Map<string, Row>();
  const excluded = new Set<string>();
  for (const n of nodes) {
    const key = gateKey(n.project_work_item_id, n.node_key);
    if (n.is_tailored_out || n.status === 'skipped' || n.status === 'not_applicable') excluded.add(key);
    else if (n.node_type === 'gate' || n.lane_key === 'gate' || PLAN_REVIEWS.some(r => r.nodeKey === n.node_key)) {
      gates.set(key, n);
    }
  }
  const first = [];
  for (const r of rounds) {
    const key = gateKey(r.project_id, r.node_key);
    if (excluded.has(key)) continue;
    if (!gates.has(key)) gates.set(key, { project_work_item_id: r.project_id, node_key: r.node_key });
    if (Number(r.round_no) === 1 && ['passed', 'returned'].includes(r.status)) first.push(r);
    if (Number(r.round_no) > Number(latest.get(key)?.round_no ?? 0)) latest.set(key, r);
  }
  let pendingCount = 0, passedCount = 0;
  const signoffs = [];
  const upcomingGates = [];
  for (const [key, node] of gates) {
    const current = latest.get(key);
    const gate = { projectId: ctx.projects.get(String(node.project_work_item_id))!.projectId,
      nodeKey: label(node.node_key), plannedEnd: calendarDay(node.planned_end) };
    if (current?.status === 'pending') {
      const start = new Date(current.started_at).getTime();
      const hours = Number.isFinite(start) ? Math.max(0, (ctx.now - start) / 3600000) : 0;
      const overdue = hours > ctx.thresholds.reviewSignoffOverdueHours;
      const reviewers = pendingReviewers(current, signatures.get(signatureKey(current)) ?? [])
        .map(id => ({ reviewer: ctx.person(id), stayHours: Math.floor(hours * 100) / 100, overdue }));
      signoffs.push({ ...gate, roundNo: Number(current.round_no), reviewers, overdue: overdue && reviewers.length > 0 });
    } else if (passed(current?.status ?? node.status)) {
      passedCount++;
    } else {
      pendingCount++;
      if (upcoming(ctx.today, gate.plannedEnd)) upcomingGates.push(gate);
    }
  }
  return {
    summary: { pending: pendingCount, signing: signoffs.length, passed: passedCount,
      firstPassRate: percent(first.filter(r => r.status === 'passed').length, first.length) },
    signoffs, overdueReviews: signoffs.filter(r => r.overdue),
    upcomingGates: upcomingGates.sort((a, b) => a.plannedEnd!.localeCompare(b.plannedEnd!)),
  };
}

export function testingMetrics(ctx: Dashboard, plans: Row[], runs: Row[], issues: Row[], nodes: Row[]) {
  const gates = new Map(nodes.map(n => [gateKey(n.project_work_item_id, n.node_key), n]));
  const byId = new Map(issues.map(i => [String(i.id), i]));
  const byPlan = new Map<string, Row[]>();
  const defects = new Set<Row>();
  for (const run of runs) {
    const key = String(run.plan_id);
    const group = byPlan.get(key) ?? [];
    group.push(run);
    byPlan.set(key, group);
  }
  const results = plans.map(plan => {
    const cases = (byPlan.get(String(plan.id)) ?? []).filter(r => Number(r.round_no ?? 1) === Number(plan.current_round ?? 1));
    const blockers = new Set<Row>();
    for (const run of cases) {
      const issue = byId.get(String(run.linked_issue_id));
      if (!issue || String(issue.project_id) !== String(plan.project_id)) continue;
      defects.add(issue);
      if (severe(issue) && issue.status !== 'closed') blockers.add(issue);
    }
    const passedCases = cases.filter(r => r.result === 'pass').length;
    const gate = gates.get(gateKey(plan.project_id, plan.review_gate_key));
    const reviewDate = calendarDay(gate?.planned_end) ?? calendarDay(plan.planned_end);
    const meetsExit = cases.length > 0 && passedCases * 100 >= ctx.thresholds.testExitPassRatePct * cases.length
      && !blockers.size;
    return { projectId: ctx.projects.get(String(plan.project_id))!.projectId, planCode: label(plan.plan_code),
      stage: label(plan.stage), reviewDate, passedCases, cases: cases.length, passRate: percent(passedCases, cases.length),
      openCriticalMajor: blockers.size, meetsExit, nearReview: !gate?.is_tailored_out && !passed(gate?.status)
        && upcoming(ctx.today, reviewDate), status: label(plan.status) };
  });
  return {
    summary: { total: results.length, running: results.filter(r => r.status === 'running').length,
      passed: results.filter(r => r.status === 'completed' && r.meetsExit).length, detectedDefects: defects.size,
      defectClosureRate: percent([...defects].filter(d => d.status === 'closed').length, defects.size) },
    notReady: results.filter(r => r.nearReview && !r.meetsExit && !['cancelled', 'archived'].includes(r.status)),
    stages: ['EVT', 'DVT', 'PVT'].map(stage => {
      const subset = results.filter(r => r.stage === stage);
      return { stage, passRate: percent(subset.reduce((sum, r) => sum + r.passedCases, 0),
        subset.reduce((sum, r) => sum + r.cases, 0)) };
    }),
  };
}
