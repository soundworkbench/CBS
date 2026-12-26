import type { Database } from '@nocobase/database';
import { z } from 'zod/v4';
import { calendarDay, shanghaiDay } from '../../shared/ipd/calendarDay';
import { reviewState, stageTemplateKey, summarizeStages, workflowStatus } from '../../shared/projectStages';
import { parseJsonArray, parseJsonObject } from '../ipd/ipd-error';
import { projectPlans } from '../ipd/stage-baseline-service';
import { safeDisplayName } from '../pii-guard';
import { canPlmAction } from '../rbac-policy';
import { mapIssueRow } from './issue-list';
import { label, type Row } from './rd-dashboard-common';
import {
  closed, lineCode, lineProjects, lineScope, parse, readMarks, readRows, relatedRows, scoped, settingsRow,
  standupLines, type Kind, type StandupViewer,
} from './standup-data';

export const standupQuery = z.strictObject({ lineCode: lineCode.optional() });

function stageBar(project: Row, nodes: Row[], template?: Row) {
  const key = stageTemplateKey({ templateKey: project.template_key, tpl: project.template_name || template?.name || '' });
  const progress = nodes.map(node => {
    const raw = parseJsonObject<Row>(node.raw_json) ?? {};
    return {
      ...workflowStatus(node.is_tailored_out ? 'skipped' : node.status || raw.s),
      k: node.node_key || raw.k, n: node.name || raw.n, st: node.stage_label || node.stage_key || raw.st || '',
      t: node.code ?? raw.t ?? '', g: node.node_type === 'gate' ? 1 : 0, bd: node.lane_key ?? raw.bd ?? 'eng',
      dl: Number(node.delay_days ?? raw.dl ?? 0), rf: Number(node.progress_done ?? raw.rf ?? 0),
    };
  });
  const summary = summarizeStages(progress, key);
  const phases = parseJsonArray<Row>(template?.phases_json).filter(p => label(p?.key) && label(p.label))
    .sort((a, b) => a.order - b.order);
  if (!phases.length) return summary;
  return phases.map(phase => {
    const stage = label(phase.label);
    const found = summary.find(s => s.key === phase.key);
    if (found?.total) return { ...found, stage };
    const group = progress.filter((n, i) => nodes[i].stage_key === phase.key || n.st === stage);
    const active = group.filter(n => n.s !== 'skipped');
    if (!active.length && found) return { ...found, stage };
    return { key: label(phase.key), stage, ...reviewState(active), total: active.length,
      done: active.filter(n => n.s === 'finished').length };
  });
}

function itemView(kind: Kind, row: Row, projectId: string, today: string, mark?: Row) {
  const isMustTalk = mark?.project_id === projectId && mark.is_must_talk === true;
  const passedToday = mark?.project_id === projectId && mark.passed_day === today;
  const isClosed = closed(kind, row);
  const dueDate = calendarDay(row.planned_end ?? row.due_date);
  const overdue = !isClosed && !!dueDate && dueDate < today;
  const reasons: string[] = [];
  if (isMustTalk) reasons.push('必聊');
  if (!isClosed) {
    if (overdue) reasons.push('逾期');
    if (dueDate === today) reasons.push('今日到期');
    if (row.status === 'blocked') reasons.push('阻塞');
    if (kind === 'risk' && row.risk_level === 'high') reasons.push('高风险');
    if (kind === 'issue' && ['S0', 'S1'].includes(row.severity)) reasons.push('严重问题');
    if (kind === 'review' && row.status === 'pre_review') reasons.push('待评审');
    if (kind === 'requirement' && row.status === 'pending_requester_acceptance') reasons.push('待验收');
  }
  const owner = kind === 'issue' ? mapIssueRow(row).ownerName : row.assignee_name || row.owner_name;
  return {
    entityType: kind, entityId: String(row.id), projectId, lockVersion: Number(row.lock_version ?? 1),
    title: row.source_type === 'customer_complaint' ? '客诉问题' : label(row.title || row.name), status: label(row.status), ownerName: safeDisplayName(String(owner || '')) ?? '未分配',
    dueDate, overdue, priority: label(row.priority), severity: label(row.severity), riskLevel: label(row.risk_level),
    isMustTalk, passedToday, isClosed, focusReasons: reasons,
    ...(kind === 'review' && { nodeKey: label(row.node_key), note: label(row.note) }),
  };
}

export async function getStandupBoard(source: Database, input: unknown, viewer: StandupViewer, now = Date.now()) {
  const db = scoped(source, viewer, 'ipd.read');
  const query = parse(standupQuery, input);
  const today = shanghaiDay(now);
  const { productLines, lineCode, projects } = await lineProjects(db, await standupLines(db), query.lineCode);
  const { managed, candidates, settings } = lineScope(projects, await settingsRow(db, lineCode), now);
  const keys = [...new Set([...managed.values()].map(p => p.template_key).filter(Boolean))];
  const [{ nodes, items }, marks, templates] = await Promise.all([
    relatedRows(db, managed), readMarks(db, [...managed.keys()]),
    keys.length ? readRows(db, 'rd_ipd_templates', 'template_key name phases_json', { template_key: keys }) : [],
  ]);
  const plans = await projectPlans(db, [...managed.values()], [...nodes.values()].flat(), now);
  const people = new Map<string, { ownerName: string; total: number; mustTalk: number; overdue: number; pending: number }>();
  const kpis = { projects: managed.size, red: 0, overdue: 0, mustTalk: 0, passed: 0, pending: 0 };
  const cards = candidates.filter(c => managed.has(c.projectId)).map(candidate => {
    const id = candidate.projectId;
    const project = managed.get(id)!;
    const plan = plans.get(id)!;
    const focusReasons = new Set<string>();
    let severity = plan.warningLevel === 'level1' ? 2 : plan.warningLevel === 'none' ? 0 : 1;
    if (severity) focusReasons.add('计划预警');
    const entries = (items.get(id) ?? []).flatMap(({ kind, row }) => {
      const item = itemView(kind, row, id, today, marks.get(kind + ':' + row.id));
      if (item.isClosed) return [];
      if (kind === 'risk') severity = Math.max(severity, item.riskLevel === 'high' ? 2 : item.riskLevel === 'medium' ? 1 : 0);
      const uid = row.assignee_user_id || row.owner_user_id;
      const personKey = uid ? 'id:' + uid : JSON.stringify([item.ownerName, row.assignee_department_name || row.owner_department_name]);
      const person = people.get(personKey) ?? { ownerName: item.ownerName, total: 0, mustTalk: 0, overdue: 0, pending: 0 };
      person.total++;
      if (item.isMustTalk) { person.mustTalk++; kpis.mustTalk++; }
      if (item.overdue) { person.overdue++; kpis.overdue++; }
      if (item.passedToday) kpis.passed++;
      else if (item.focusReasons.length) {
        person.pending++;
        kpis.pending++;
        item.focusReasons.forEach(reason => focusReasons.add(reason));
      }
      people.set(personKey, person);
      return [item];
    });
    const health = (['green', 'yellow', 'red'] as const)[severity];
    if (health === 'red') kpis.red++;
    const stages = stageBar(project, nodes.get(id) ?? [], templates.find(t => t.template_key === project.template_key));
    if (stages.some(stage => stage.status === 'blocked')) focusReasons.add('阶段卡点');
    return {
      ...candidate, stages, items: entries, health, planCompletionRate: plan.planCompletionRate,
      warningLevel: plan.warningLevel, focusReasons: [...focusReasons], collapsed: !severity && !focusReasons.size,
    };
  });
  cards.sort((a, b) => Number(b.managedStatus === 'pinned') - Number(a.managedStatus === 'pinned') ||
    Number(a.collapsed) - Number(b.collapsed) || a.projectId.localeCompare(b.projectId));
  return {
    today, lineCode, productLines, settings, candidates, projects: cards, kpis,
    people: [...people.values()].sort((a, b) => b.pending - a.pending),
    capabilities: {
      canWrite: canPlmAction('ipd.write', viewer.roles), canManageStandup: canPlmAction('mcp.governance', viewer.roles),
    },
  };
}
