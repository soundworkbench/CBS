import type { IntelScoreDimensions, IntelStatus } from '../../shared/intel-intake/index';

export type EditableIntelStatus = Extract<
  IntelStatus,
  'new' | 'triaging' | 'shortlisted' | 'parked'
>;

export type IntelDraftScore = IntelScoreDimensions & {
  status: EditableIntelStatus;
};
