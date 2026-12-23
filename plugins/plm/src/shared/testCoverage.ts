export const TEST_COVERAGE_STATUSES = ['covered', 'pending_retest', 'untested', 'failed', 'uncovered'] as const;
export type TestCoverageStatus = (typeof TEST_COVERAGE_STATUSES)[number];

export const COVERAGE_LABELS: Record<TestCoverageStatus, string> = {
  covered: '已通过', pending_retest: '待复测', untested: '未测试', failed: '未通过', uncovered: '未关联',
};

export const CLOSED_ISSUE_RETEST_STATUSES: ReadonlySet<string> = new Set([
  'closed', 'resolved', 'done', 'verified',
]);

export function coverageStatusFor(
  linkedCases: number, latest: string | null, openFailure: boolean, pendingRetest: boolean,
): TestCoverageStatus {
  if (!linkedCases) return 'uncovered';
  if (openFailure || latest === 'fail' || latest === 'blocked' || latest === 'block') return 'failed';
  if (pendingRetest || latest === 'retest_needed') return 'pending_retest';
  return latest === 'pass' ? 'covered' : 'untested';
}
