import {
  DFMEA_HIGH_RISK_RPN_THRESHOLD,
  DFMEA_HIGH_RISK_SEVERITY_THRESHOLD,
  DFMEA_SOD_MAX,
  DFMEA_SOD_MIN,
  LAB_TEST_DOMAIN_LABELS,
  type LabMetricTemplatePreset,
  type LabTestDomain,
} from './types';

/**
 * Deterministic RPN calculation (S * O * D) with strict integer range guard (1..10).
 */
export function computeDfmeaRpn(severity: number, occurrence: number, detection: number): number {
  for (const [label, val] of [
    ['severity_s', severity],
    ['occurrence_o', occurrence],
    ['detection_d', detection],
  ] as const) {
    if (!Number.isInteger(val) || val < DFMEA_SOD_MIN || val > DFMEA_SOD_MAX) {
      throw new RangeError(`${label} must be an integer between ${DFMEA_SOD_MIN} and ${DFMEA_SOD_MAX}`);
    }
  }
  return severity * occurrence * detection;
}

/**
 * High-risk DFMEA classifier: RPN >= 100 OR Severity S >= 9 (safety/compliance critical).
 */
export function isDfmeaHighRisk(item: {
  rpn_initial: number;
  severity_s: number;
}): boolean {
  return (
    item.rpn_initial >= DFMEA_HIGH_RISK_RPN_THRESHOLD ||
    item.severity_s >= DFMEA_HIGH_RISK_SEVERITY_THRESHOLD
  );
}

// A new template never implies measured results or a compliance threshold.
function example(domain: LabTestDomain): LabMetricTemplatePreset {
  return {
    domain,
    domainLabel: LAB_TEST_DOMAIN_LABELS[domain],
    defaultStandard: 'DEMO',
    description: '示例指标，请根据项目规范填写',
    metrics: [1, 2, 3, 4].map(n => ({
      key: domain + '_' + n,
      label: '指标 ' + n,
      targetSpec: '',
      measuredValue: '',
      unit: '',
      margin: '',
      passed: null,
    })),
  };
}

export const LAB_TEST_DOMAIN_TEMPLATES: Record<LabTestDomain, LabMetricTemplatePreset> = {
  acoustic: example('acoustic'),
  emc: example('emc'),
  ex_proof: example('ex_proof'),
  ip_ingress: example('ip_ingress'),
  reliability_env: example('reliability_env'),
};

export function getLabTestTemplatePreset(domain: LabTestDomain): LabMetricTemplatePreset {
  const tpl = LAB_TEST_DOMAIN_TEMPLATES[domain];
  return {
    ...tpl,
    metrics: tpl.metrics.map((m) => ({ ...m })),
  };
}

export function listLabTestTemplatePresets(): LabMetricTemplatePreset[] {
  return (Object.keys(LAB_TEST_DOMAIN_TEMPLATES) as LabTestDomain[]).map((d) =>
    getLabTestTemplatePreset(d),
  );
}
