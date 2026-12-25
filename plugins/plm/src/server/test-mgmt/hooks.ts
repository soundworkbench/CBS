import { projectScope } from '../project-scope';
import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';
import { activeRuns, readCollectionRowsSafe, txOpts } from './errors';
import { CLOSED_ISSUE_RETEST_STATUSES, type TestPlanSummaryCounts } from './types';

export interface ReviewLinkedTestPlanSummary extends TestPlanSummaryCounts {
  planId: number;
  planCode: string;
  name: string;
  stage: string;
  testType: string;
  status: string;
  reviewGateKey: string | null;
  openHighPriorityDefects: number;
}

export interface ReviewFlowTestReadiness {
  planCount: number;
  passRate: number;
  openHighPriorityDefects: number;
  plans: ReviewLinkedTestPlanSummary[];
}

function roundPct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function isIssueOpenStatus(status: unknown): boolean {
  const s = String(status ?? '').trim().toLowerCase();
  if (!s) return true;
  return !CLOSED_ISSUE_RETEST_STATUSES.has(s);
}

export function isClosedRetestTriggerStatus(status: unknown): boolean {
  const s = String(status ?? '').trim().toLowerCase();
  return CLOSED_ISSUE_RETEST_STATUSES.has(s);
}

/**
 * Closed Loop 1 Auto-Retest Hook:
 * When an IPD issue transitions to a closed/resolved/done/verified state,
 * automatically marks all linked failing or blocked `rd_test_plan_runs` as `retest_needed`.
 */
export async function markLinkedTestRunsRetestNeeded(
  db: Database,
  issueId: number,
  tx?: unknown,
): Promise<{ updatedCount: number }> {
  if (!Number.isInteger(issueId) || issueId <= 0) {
    return { updatedCount: 0 };
  }
  const runCol = db.getCollection('rd_test_plan_runs');
  if (runCol?.model && typeof runCol.model.findAll === 'function') {
    const linked = await readCollectionRowsSafe(
      db,
      'rd_test_plan_runs',
      { linked_issue_id: issueId },
      tx,
    );
    let updatedCount = 0;
    const now = new Date();
    const plans = await readCollectionRowsSafe(db, 'rd_test_plans', { id: linked.map(r => r.plan_id) }, tx);
    const current = new Map(plans.map(p => [Number(p.id), Number(p.current_round ?? 1)]));
    for (const row of await activeRuns(db, linked, tx)) {
      if (current.get(Number(row.plan_id)) !== Number(row.round_no ?? 1)) continue;
      const res = String(row.result ?? '');
      if (res !== 'fail' && res !== 'blocked') continue;
      const runId = Number(row.id ?? 0);
      const currentLock = Number(row.lock_version ?? 1);
      const upd = await runCol.model.update(
        {
          result: 'retest_needed',
          lock_version: currentLock + 1,
          updated_at: now,
        },
        {
          where: { id: runId, linked_issue_id: issueId, lock_version: currentLock },
          ...txOpts(tx),
        },
      );
      const affected = Array.isArray(upd) ? Number(upd[0] ?? 0) : Number(upd ?? 0);
      updatedCount += affected;
    }
    return { updatedCount };
  }

  if (!projectScope(db) && isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
    try {
      const [rows] = await db.sequelize.query(
        `UPDATE "rd_test_plan_runs"
         SET "result" = 'retest_needed',
             "lock_version" = "lock_version" + 1,
             "updated_at" = NOW(),
             "updatedAt" = NOW()
         WHERE "linked_issue_id" = $1
           AND "result" IN ('fail', 'blocked')
           AND EXISTS (SELECT 1 FROM rd_test_cases c WHERE c.id = rd_test_plan_runs.case_id AND c.deleted_at IS NULL)
           AND EXISTS (SELECT 1 FROM rd_test_plans p WHERE p.id = rd_test_plan_runs.plan_id AND p.current_round = rd_test_plan_runs.round_no)
         RETURNING "id"`,
        { bind: [issueId], ...(tx ? { transaction: tx } : {}) },
      );
      return { updatedCount: Array.isArray(rows) ? rows.length : 0 };
    } catch {
      return { updatedCount: 0 };
    }
  }

  return { updatedCount: 0 };
}

function mapTestPlanStageToChineseStage(planStage: string): string | null {
  const s = planStage.trim().toUpperCase();
  if (s === 'EVT') return '开发';
  if (s === 'DVT' || s === '认证' || s === '回归') return '验证';
  if (s === 'PVT') return '试产';
  if (s === '概念' || s === '计划' || s === '开发' || s === '验证' || s === '试产' || s === '发布') {
    return planStage.trim();
  }
  return null;
}

/** The only gate identities whose pass rate reaches the review desk: node key, node code or `project:nodeKey`. */
export function matchesReviewGate(
  rawGateKey: string,
  gate: { projectId: string; nodeKey: string; nodeCode: string },
): boolean {
  const gateKey = rawGateKey.trim().toLowerCase();
  const nodeCode = gate.nodeCode.trim().toLowerCase();
  return gateKey !== '' && (
    gateKey === gate.nodeKey.trim().toLowerCase() ||
    (nodeCode !== '' && gateKey === nodeCode) ||
    gateKey === `${gate.projectId}:${gate.nodeKey}`.trim().toLowerCase()
  );
}

/**
 * Closed Loop 2 Review Readiness Helper:
 * Computes linked test-plan pass rate & open high-priority (S0/S1) linked defect counts
 * for a given project stage review flow (`projectId`, `nodeKey`, `nodeCode`, `stage`).
 */
export function buildReviewFlowTestReadiness(params: {
  projectId: string;
  nodeKey: string;
  nodeCode: string;
  stage: string;
  testPlans: ReadonlyArray<Record<string, any>>;
  runsByPlanId: ReadonlyMap<number, ReadonlyArray<Record<string, any>>>;
  issuesById: ReadonlyMap<number, Record<string, any>>;
}): ReviewFlowTestReadiness {
  const { projectId, nodeKey, nodeCode, stage, testPlans, runsByPlanId, issuesById } = params;

  const matchedPlans = testPlans.filter((plan) => {
    if (['archived', 'cancelled'].includes(plan.status)) return false;
    if (String(plan.project_id ?? '').trim() !== projectId) return false;
    const gateKey = String(plan.review_gate_key ?? '').trim();
    if (gateKey) return matchesReviewGate(gateKey, { projectId, nodeKey, nodeCode });
    const mappedStage = mapTestPlanStageToChineseStage(String(plan.stage ?? ''));
    return mappedStage !== null && mappedStage === stage;
  });

  if (matchedPlans.length === 0) {
    return {
      planCount: 0,
      passRate: 0,
      openHighPriorityDefects: 0,
      plans: [],
    };
  }

  let totalRunsAll = 0;
  let totalPassAll = 0;
  const globalHighPrioOpenIssues = new Set<number>();
  const plans: ReviewLinkedTestPlanSummary[] = [];

  for (const plan of matchedPlans) {
    const planId = Number(plan.id ?? 0);
    const runs = (runsByPlanId.get(planId) ?? []).filter(r => Number(r.round_no ?? 1) === Number(plan.current_round ?? 1));
    let passCount = 0;
    let failCount = 0;
    let blockedCount = 0;
    let retestCount = 0;
    let untestedCount = 0;
    const openIssueIds = new Set<number>();
    const highPrioOpenIssueIds = new Set<number>();

    for (const run of runs) {
      const res = String(run.result ?? 'untested');
      if (res === 'pass') passCount += 1;
      else if (res === 'fail') failCount += 1;
      else if (res === 'blocked') blockedCount += 1;
      else if (res === 'retest_needed') retestCount += 1;
      else untestedCount += 1;

      const iid =
        run.linked_issue_id !== null && run.linked_issue_id !== undefined
          ? Number(run.linked_issue_id)
          : null;
      if (iid && Number.isFinite(iid)) {
        const iss = issuesById.get(iid);
        if (iss) {
          if (isIssueOpenStatus(iss.status)) {
            openIssueIds.add(iid);
            const sev = String(iss.severity ?? '').toUpperCase();
            if (sev === 'S0' || sev === 'S1') {
              highPrioOpenIssueIds.add(iid);
              globalHighPrioOpenIssues.add(iid);
            }
          }
        } else if (res === 'fail' || res === 'blocked') {
          openIssueIds.add(iid);
        }
      }
    }

    totalRunsAll += runs.length;
    totalPassAll += passCount;

    plans.push({
      planId,
      planCode: String(plan.plan_code ?? ''),
      name: String(plan.name ?? ''),
      stage: String(plan.stage ?? ''),
      testType: String(plan.test_type ?? ''),
      status: String(plan.status ?? 'draft'),
      reviewGateKey: plan.review_gate_key ? String(plan.review_gate_key) : null,
      totalCases: runs.length,
      passCount,
      failCount,
      blockedCount,
      retestCount,
      untestedCount,
      passRate: roundPct(passCount, runs.length),
      openDefectCount: openIssueIds.size,
      openHighPriorityDefects: highPrioOpenIssueIds.size,
    });
  }

  return {
    planCount: plans.length,
    passRate: roundPct(totalPassAll, totalRunsAll),
    openHighPriorityDefects: globalHighPrioOpenIssues.size,
    plans,
  };
}
