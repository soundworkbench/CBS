import { QMS_PRODUCT_LINE_LABELS } from './inspection';
import { QMS_RMA_SLA_HOURS, type QmsRmaCase } from './rma';
import { QMS_SCAR_TARGET_PASS_LOTS } from './types';

export interface QmsRmaSla {
  exSafetyHours: number;
  batchFailureHours: number;
  singleUnitHours: number;
  generalHours: number;
}

export interface QmsScarVerification {
  targetPassLots: number;
}

export interface QmsScorecardRules {
  lotPassWeight: number;
  dppmWeight: number;
  scarTimelyWeight: number;
  dppmScale: number;
  minSampleLots: number;
  gradeAMin: number;
  gradeBMin: number;
  gradeCMin: number;
}

export interface QmsInspectionRules {
  tightenWindowLots: number;
  tightenFailThreshold: number;
  reduceConsecutivePassLots: number;
  minConfidenceLots: number;
  docReviewAlertDays: number;
  defaultDocReviewCycleDays: number;
}

export interface QmsLine {
  code: string;
  label: string;
}

/** Version 0 means that the built-in defaults apply. */
export interface QmsRuntimeSettings {
  productLines: QmsLine[];
  rmaSla: QmsRmaSla;
  scarVerification: QmsScarVerification;
  inspectionRules: QmsInspectionRules;
  versions: {
    productLines: number;
    rmaSla: number;
    scarVerification: number;
    inspectionRules: number;
  };
}

export const DEFAULT_RMA_SLA: QmsRmaSla = {
  exSafetyHours: QMS_RMA_SLA_HOURS.ex_safety,
  batchFailureHours: QMS_RMA_SLA_HOURS.batch_failure,
  singleUnitHours: QMS_RMA_SLA_HOURS.single_unit,
  generalHours: QMS_RMA_SLA_HOURS.general,
};
export const DEFAULT_SCAR_VERIFICATION: QmsScarVerification = { targetPassLots: QMS_SCAR_TARGET_PASS_LOTS };
export const DEFAULT_SCORECARD_RULES: QmsScorecardRules = {
  lotPassWeight: 0.5, dppmWeight: 0.3, scarTimelyWeight: 0.2, dppmScale: 200,
  minSampleLots: 3, gradeAMin: 95, gradeBMin: 88, gradeCMin: 75,
};
export const DEFAULT_INSPECTION_RULES: QmsInspectionRules = {
  tightenWindowLots: 5, tightenFailThreshold: 2, reduceConsecutivePassLots: 10,
  minConfidenceLots: 5, docReviewAlertDays: 30, defaultDocReviewCycleDays: 365,
};
export const DEFAULT_QMS_LINES: QmsLine[] =
  Object.entries(QMS_PRODUCT_LINE_LABELS).map(([code, label]) => ({ code, label }));

export const DEFAULT_QMS_RUNTIME_SETTINGS: QmsRuntimeSettings = {
  productLines: DEFAULT_QMS_LINES,
  rmaSla: DEFAULT_RMA_SLA,
  scarVerification: DEFAULT_SCAR_VERIFICATION,
  inspectionRules: DEFAULT_INSPECTION_RULES,
  versions: { productLines: 0, rmaSla: 0, scarVerification: 0, inspectionRules: 0 },
};

const slaFields = {
  ex_safety: 'exSafetyHours', batch_failure: 'batchFailureHours', single_unit: 'singleUnitHours', general: 'generalHours',
} as const;

export function rmaSlaHours(sla: QmsRmaSla, severity: QmsRmaCase['severity']): number {
  return sla[slaFields[severity]];
}

// Records may refer to a line that has since been disabled or removed from the catalog.
export function qmsLineLabel(lines: readonly QmsLine[], code: string): string {
  return lines.find(line => line.code === code)?.label ?? QMS_PRODUCT_LINE_LABELS[code] ?? code;
}
