import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { projectScope } from '../project-scope';
import { caseValues, checkLinks, projectRequirements } from './case-import';
import {
  assertTestMgmtWriteAccess, assertTestMgmtZeroPii, auditTestWrite, requireModel,
  runInTestTx, TestMgmtError, toPlainRow, txOpts, type TestMgmtActor,
} from './errors';
import { readPlan, roundPct } from './rounds-service';
import { TestCaseCreateSchema, type TestCaseStep } from './types';

const id = z.number().int().positive().safe();
const target = z.object({ projectId: z.string().trim().min(1).max(128).nullish(), suiteId: id.nullish() }).strict();
const reviewInput = target.extend({ planId: id.optional() });
const draftSchema = TestCaseCreateSchema.omit({ caseCode: true, status: true, stepsJson: true }).extend({
  steps: z.array(TestCaseCreateSchema.shape.steps.unwrap().element).min(1).max(100),
});
const findingSchema = z.object({
  kind: z.enum(['coverage', 'boundary', 'recovery', 'firmware', 'preconditions', 'expected']),
  severity: z.enum(['high', 'medium', 'low']), message: z.string().max(600), draft: draftSchema,
}).strict();
type Finding = z.infer<typeof findingSchema>;
type Row = Record<string, any>;
const adoptInput = target.extend({ items: z.array(z.union([findingSchema, draftSchema])).min(1).max(500) });

function vague(text: string | undefined) {
  return !text?.trim() || /^(正常|正常工作|符合预期|无异常|成功|通过|待定|同上|ok|pass|tbd|无)$/i.test(text.trim());
}

export async function runTestCaseAiReview(db: Database, input: unknown) {
  const parsed = reviewInput.safeParse(input);
  if (!parsed.success) throw new TestMgmtError('INVALID_REVIEW', 400, '评审范围无效');
  const { projectId, suiteId, planId } = parsed.data;
  const plan = planId ? await readPlan(db, planId) : undefined;
  if (plan && projectId && projectId !== plan.project_id) throw new TestMgmtError('PROJECT_MISMATCH', 400, '计划与项目不符');
  const project = plan?.project_id ?? projectId;
  await projectScope(db)?.requireProject(project);
  const runRows: unknown[] = planId ? await requireModel(db, 'rd_test_plan_runs').findAll({
    where: { plan_id: planId }, attributes: ['case_id'],
  }) : [];
  const inPlan = new Set(runRows.map(r => Number(toPlainRow(r).case_id)));
  const requirements: Row[] = (await requireModel(db, 'rd_ipd_requirements').findAll({
    where: project != null ? { project_id: project } : {}, order: [['id', 'ASC']],
  })).map(toPlainRow);
  const cases: Row[] = (await requireModel(db, 'rd_test_cases').findAll({
    where: { deleted_at: null, ...(suiteId && { suite_id: suiteId }) }, order: [['id', 'ASC']],
  })).map(toPlainRow).filter((c: Row) => c.status !== 'deprecated' && (!planId || inPlan.has(Number(c.id))) &&
    (project == null || !c.project_id || c.project_id === project));

  const findings: Finding[] = [];
  const byLink = new Map<string, Row[]>();
  function suggest(kind: Finding['kind'], severity: Finding['severity'], message: string, subject: Row,
    action: string, expected: string, isCase = false) {
    const prefix = isCase ? subject.case_code : subject.req_code;
    const title = (prefix + ' ' + subject.title + ' · ' + action).slice(0, 255);
    findings.push({
      kind, severity, message: prefix + ' ' + message,
      draft: {
        title, projectId: subject.project_id || project || null,
        suiteId: suiteId ?? (subject.suite_id ? Number(subject.suite_id) : null),
        caseType: kind === 'firmware' ? 'firmware_regression' : 'functional',
        priority: severity === 'high' ? 'P0' : 'P1', ownerRole: '测试工程师',
        preconditions: '已记录被测版本并按规格准备初始数据和验收阈值',
        linkedReqIds: isCase ? (subject.linked_req_ids ?? []).map(String) : [String(subject.req_code || subject.id)],
        steps: [{ step: action, expected }],
      },
    });
  }
  for (const c of cases) {
    for (const link of c.linked_req_ids ?? []) {
      const token = String(link).toLowerCase();
      if (!byLink.has(token)) byLink.set(token, []);
      byLink.get(token)!.push(c);
    }
    if (vague(c.preconditions)) suggest('preconditions', 'low', '前置条件不明确', c,
      '检查启动状态与初始数据', '版本、配置和初始值逐项匹配基线', true);
    if (!c.steps_json?.length || c.steps_json.some((s: TestCaseStep) => vague(s.expected) &&
        s.minValue == null && s.maxValue == null)) {
      suggest('expected', 'medium', '缺少可验证的预期结果', c,
        '逐步记录输出并与规格对照', '各输出字段值与验收样例逐项相符', true);
    }
  }
  let covered = 0;
  for (const req of requirements) {
    const matches = [...new Set([String(req.id), String(req.req_code || '').toLowerCase()]
      .flatMap(token => byLink.get(token) ?? []))].filter(c => !c.project_id || c.project_id === req.project_id);
    if (matches.length) covered++;
    else suggest('coverage', 'high', '需求未覆盖', req, '按需求执行主流程', '输出与需求验收样例逐项一致');
    const scenarios = matches.map(c => [c.title, c.preconditions, ...(c.steps_json ?? [])
      .flatMap((s: TestCaseStep) => [s.step, s.expected])].join(' ')).join(' ');
    if (!/边界|临界|上限|下限|越界|boundary/i.test(scenarios) &&
        !matches.some(c => c.steps_json?.some((s: TestCaseStep) => s.minValue != null || s.maxValue != null))) {
      suggest('boundary', 'medium', '缺少边界条件', req, '分别输入上下限及越界值', '边界值被接受，越界值被拒绝且原值保持不变');
    }
    if (!/恢复|异常|重试|断电|回滚|recovery|retry/i.test(scenarios)) {
      suggest('recovery', 'medium', '缺少异常恢复场景', req, '中断操作后恢复并重试', '恢复后仅产生一条有效记录且状态一致');
    }
    if (/固件|firmware|\bfw\b|烧录|升级|\bota\b/i.test([req.title, req.description, plan?.test_type, scenarios].join(' ')) &&
        !matches.some(c => c.case_type === 'firmware_regression')) {
      suggest('firmware', 'high', '缺少固件回归', req, '升级固件后重启并回归核心功能', '版本号与目标一致且原配置完整保留');
    }
  }
  const coverageRate = roundPct(covered, requirements.length);
  const penalty = findings.reduce((n, f) => n + ({ high: 20, medium: 10, low: 5 })[f.severity], 0);
  const score = Math.max(0, Math.round(100 - penalty / Math.max(1, requirements.length, cases.length)));
  return { score, coverageRate, summary: { requirements: requirements.length, covered, cases: cases.length,
    findings: findings.length }, findings };
}

export async function adoptTestCaseAiFindings(db: Database, input: unknown, actor: TestMgmtActor) {
  assertTestMgmtWriteAccess(actor, '采纳评审建议');
  assertTestMgmtZeroPii(input, '评审建议');
  const parsed = adoptInput.safeParse(input);
  if (!parsed.success) throw new TestMgmtError('INVALID_ADOPTION', 400, '采纳的用例草案无效');
  const { suiteId, projectId, items } = parsed.data;
  const candidates = new Map<string, z.infer<typeof TestCaseCreateSchema>>();
  for (const item of items) {
    const draft = 'draft' in item ? item.draft : item;
    if (projectId && draft.projectId && projectId !== draft.projectId) {
      throw new TestMgmtError('PROJECT_MISMATCH', 400, '用例草案与项目不符');
    }
    const data = TestCaseCreateSchema.parse({ ...draft, suiteId: suiteId ?? draft.suiteId ?? null,
      projectId: projectId ?? draft.projectId ?? null, status: 'draft' });
    const code = 'AI-' + createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 40);
    candidates.set(code, data);
  }
  return runInTestTx(db, async tx => {
    const opts = txOpts(tx);
    const projects = new Map<string, Set<string> | undefined>();
    const suites = new Set<number>();
    for (const data of candidates.values()) {
      if (data.suiteId) suites.add(data.suiteId);
      if (data.projectId && !projects.has(data.projectId)) {
        projects.set(data.projectId, await projectRequirements(db, data.projectId, tx));
      }
      checkLinks(data.linkedReqIds, projects.get(data.projectId ?? ''));
    }
    if (suites.size) {
      const found = await requireModel(db, 'rd_test_suites').findAll({ where: { id: [...suites] }, ...opts });
      if (found.length !== suites.size) throw new TestMgmtError('TEST_SUITE_NOT_FOUND', 404, '采纳目录不存在');
    }
    const model = requireModel(db, 'rd_test_cases');
    const existing: unknown[] = await model.findAll({ where: { case_code: [...candidates.keys()] }, ...opts });
    for (const row of existing.map(toPlainRow)) {
      if (row.source !== 'ai_adopted' || row.deleted_at) throw new TestMgmtError('CASE_CONFLICT', 409, '草案编号已占用');
      candidates.delete(row.case_code);
    }
    const caseIds: number[] = [];
    for (const [code, data] of candidates) {
      const row = await model.create(caseValues(data, code, actor, 'ai_adopted'), opts);
      caseIds.push(Number(toPlainRow(row).id));
    }
    if (caseIds.length) await auditTestWrite(db, tx, actor, 'testCaseAiReviewAdopt', { caseIds });
    return { ok: true, createdCount: caseIds.length, skippedCount: items.length - caseIds.length, caseIds };
  });
}
