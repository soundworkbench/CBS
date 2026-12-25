import type { Database } from '@nocobase/database';
import {
  activeRuns, assertCasUpdated, assertTestMgmtWriteAccess, assertTestMgmtZeroPii, auditTestWrite,
  readCollectionRowsSafe, requireModel, runInTestTx, TestMgmtError, toNullableIso, toPlainRow, txOpts,
  type TestMgmtActor,
} from './errors';
import {
  CLOSED_ISSUE_RETEST_STATUSES, TestPlanRoundCreateSchema, type TestPlanSummaryCounts, type TestRunResult,
} from './types';

type Row = Record<string, any>;

export function roundPct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

export function isIssueOpen(issueStatus: string | null | undefined): boolean {
  const s = String(issueStatus ?? '').trim().toLowerCase();
  if (!s) return true;
  return !CLOSED_ISSUE_RETEST_STATUSES.has(s);
}

export function computePlanSummary(
  runs: ReadonlyArray<Record<string, any>>,
  issuesById: ReadonlyMap<number, Record<string, any>>,
): TestPlanSummaryCounts {
  let passCount = 0;
  let failCount = 0;
  let blockedCount = 0;
  let retestCount = 0;
  let untestedCount = 0;
  const openIssueIds = new Set<number>();

  for (const r of runs) {
    const res = String(r.result ?? 'untested') as TestRunResult;
    if (res === 'pass') passCount += 1;
    else if (res === 'fail') failCount += 1;
    else if (res === 'blocked') blockedCount += 1;
    else if (res === 'retest_needed') retestCount += 1;
    else untestedCount += 1;

    const issueId =
      r.linked_issue_id !== null && r.linked_issue_id !== undefined
        ? Number(r.linked_issue_id)
        : null;
    if (issueId && Number.isFinite(issueId)) {
      const issueRow = issuesById.get(issueId);
      if (issueRow) {
        if (isIssueOpen(issueRow.status)) {
          openIssueIds.add(issueId);
        }
      } else if (res === 'fail' || res === 'blocked') {
        openIssueIds.add(issueId);
      }
    }
  }

  const totalCases = runs.length;
  return {
    totalCases,
    passCount,
    failCount,
    blockedCount,
    retestCount,
    untestedCount,
    passRate: roundPct(passCount, totalCases),
    openDefectCount: openIssueIds.size,
  };
}

export function planVersions(input: { hwVersion?: string; fwVersion?: string; swVersion?: string }, plan: Row = {}) {
  return {
    hw_version: input.hwVersion ?? plan.hw_version ?? '',
    fw_version: input.fwVersion ?? plan.fw_version ?? '',
    sw_version: input.swVersion ?? plan.sw_version ?? '',
  };
}

export async function readPlan(db: Database, planId: number, tx?: unknown) {
  if (!Number.isSafeInteger(planId) || planId < 1) {
    throw new TestMgmtError('INVALID_PLAN_ID', 400, '测试计划 ID 无效');
  }
  const plan = await requireModel(db, 'rd_test_plans').findOne({
    where: { id: planId }, ...txOpts(tx), lock: !!tx,
  });
  if (!plan) throw new TestMgmtError('TEST_PLAN_NOT_FOUND', 404, '未找到测试计划');
  return toPlainRow(plan);
}

export function selectedRound(plan: Row, requested?: number) {
  const current = Number(plan.current_round ?? 1);
  const n = requested ?? current;
  if (!Number.isSafeInteger(n) || n < 1 || n > current) {
    throw new TestMgmtError('INVALID_ROUND', 400, '测试轮次无效');
  }
  return n;
}

export function newRun(planId: number, roundNo: number, c: Row, suiteName: string) {
  const now = new Date();
  return {
    plan_id: planId, round_no: roundNo, case_id: Number(c.id), case_code: c.case_code,
    case_title: c.title, suite_name: suiteName, result: 'untested', actual_note: '',
    linked_issue_id: null, linked_issue_code: null, executed_by: null, executed_at: null,
    step_results_json: [], evidence_attachment_ids: [], lock_version: 1, created_at: now, updated_at: now,
  };
}

export async function startRound(db: Database, tx: unknown, plan: Row, actor: TestMgmtActor,
  data: { name?: string; scope?: string; changeNote?: string } = {}) {
  const now = new Date();
  const roundNo = Number(plan.current_round ?? 1);
  return toPlainRow(await requireModel(db, 'rd_test_plan_rounds').create({
    plan_id: Number(plan.id), round_no: roundNo, name: data.name ?? `第 ${roundNo} 轮`,
    scope: data.scope ?? 'all', ...planVersions({}, plan), change_note: data.changeNote ?? '',
    started_at: now, created_at: now, updated_at: now, created_by: actor.userId,
  }, txOpts(tx)));
}

export function roundInfo(row: Row) {
  return {
    id: Number(row.id), planId: Number(row.plan_id), roundNo: Number(row.round_no),
    name: row.name, scope: row.scope, changeNote: row.change_note ?? '',
    hwVersion: row.hw_version ?? '', fwVersion: row.fw_version ?? '', swVersion: row.sw_version ?? '',
    startedAt: toNullableIso(row.started_at), createdBy: row.created_by,
  };
}

export async function listTestPlanRounds(db: Database, planId: number) {
  const plan = await readPlan(db, planId);
  const currentRound = selectedRound(plan);
  const where = { plan_id: planId };
  const [rounds, runs, issues] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_test_plan_rounds', where),
    readCollectionRowsSafe(db, 'rd_test_plan_runs', where),
    readCollectionRowsSafe(db, 'rd_ipd_issues'),
  ]);
  const issuesById = new Map(issues.map(i => [Number(i.id), i]));
  const byRound = new Map<number, Row[]>();
  for (const run of await activeRuns(db, runs)) {
    const n = Number(run.round_no ?? 1);
    if (!byRound.has(n)) byRound.set(n, []);
    byRound.get(n)!.push(run);
  }
  const items = rounds.sort((a, b) => a.round_no - b.round_no).map(row => {
    const info = roundInfo(row);
    const current = byRound.get(info.roundNo) ?? [];
    const previous = new Map((byRound.get(info.roundNo - 1) ?? []).map(r => [Number(r.case_id), r.result]));
    const diff = current.flatMap(run => {
      const caseId = Number(run.case_id);
      const from = previous.get(caseId);
      return from && from !== run.result ? [{ caseId, caseCode: run.case_code, from, to: run.result }] : [];
    });
    return { ...info, summary: computePlanSummary(current, issuesById), diff };
  });
  return { planId, currentRound, total: items.length, items };
}

export async function createTestPlanRound(db: Database, input: unknown, actor: TestMgmtActor) {
  assertTestMgmtWriteAccess(actor, '创建回归轮次');
  assertTestMgmtZeroPii(input, '回归轮次');
  const parsed = TestPlanRoundCreateSchema.safeParse(input);
  if (!parsed.success) throw new TestMgmtError('INVALID_ROUND', 400, '回归轮次参数无效');
  const data = parsed.data;
  const { planId } = data;
  return runInTestTx(db, async tx => {
    const plan = await readPlan(db, planId, tx);
    if (['archived', 'cancelled'].includes(plan.status)) {
      throw new TestMgmtError('INACTIVE_PLAN', 409, '请先恢复计划');
    }
    const previous = selectedRound(plan);
    const currentRound = previous + 1;
    const version = data.expectedLockVersion ?? data.lockVersion ?? Number(plan.lock_version);
    const patch = {
      ...planVersions(data, plan), current_round: currentRound, status: 'running',
      lock_version: version + 1, updated_at: new Date(),
    };
    const result = await requireModel(db, 'rd_test_plans').update(patch, {
      where: { id: planId, lock_version: version }, ...txOpts(tx),
    });
    assertCasUpdated(result, '测试计划', version);
    const round = await startRound(db, tx, { ...plan, ...patch }, actor, data);
    const model = requireModel(db, 'rd_test_plan_runs');
    const rows: Row[] = await model.findAll({
      where: { plan_id: planId, round_no: previous }, ...txOpts(tx), lock: true,
    });
    const candidates = rows.map(toPlainRow).filter(r =>
      data.scope === 'all' || r.result === 'fail' || r.result === 'blocked');
    const selected = await activeRuns(db, candidates, tx);
    for (const run of selected) {
      const snapshot = { id: run.case_id, case_code: run.case_code, title: run.case_title };
      await model.create(newRun(planId, currentRound, snapshot, run.suite_name), txOpts(tx));
    }
    const copiedCount = selected.length;
    await auditTestWrite(db, tx, actor, 'testPlanRoundCreate', { planId, currentRound, copiedCount });
    return { ok: true, planId, currentRound, round: roundInfo(round), copiedCount, lockVersion: version + 1 };
  });
}
