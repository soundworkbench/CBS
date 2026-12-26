export const PILOT_SHORTAGE_ACTION_NAMES = [
  'pilotBatchShortageList',
  'pilotBatchShortageUpsert',
  'pilotBatchShortageSubstitutes',
  'pilotBatchShortageApplySubstitute',
  'pilotBatchShortageUrge',
  'pilotBatchShortageToIssue',
] as const;

export const PILOT_ACTION_NAMES = [
  ...PILOT_SHORTAGE_ACTION_NAMES,
  'pilotBatchList',
  'pilotFieldPolicyGet',
  'pilotBatchUpsert',
  'pilotBatchVoid',
  'pilotBatchIssuesList',
  'pilotBatchIssueCreate',
  'pilotBatchRunList',
  'pilotBatchRunUpsert',
  'pilotBatchRunDelete',
  'pilotYieldTrendGet',
] as const;
