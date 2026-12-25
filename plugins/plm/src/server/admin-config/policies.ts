import { plmConstraints } from '../rbac-policy';
import { z } from 'zod';
import type { Policy, PolicySettings } from '../../shared/adminConfig';
import { createDefaultReadinessChecklist, GTM_APPEALS_DIMENSION_LABELS } from '../../shared/gtm/helpers';
import { GTM_READINESS_DOMAINS, GTM_READINESS_ITEM_STATUSES } from '../../shared/gtm/types';
import { NON_CLEANSABLE_PRODUCT_TYPES } from '../../shared/plm/parts';
import { scanZeroPiiStrict } from '../pii-guard';

const materialLabels = [
  '整机成品', '产品物料', 'PCBA / 模块', '工装配套', '电子器件', '定制装配件',
  '外购件', '结构件', '辅料', '包装材料', '软件', '服务',
];
export function defaultPolicies(): PolicySettings {
  const days = { warningDays: 3, overdueDays: 1, escalationDays: 3 };
  return {
    rd_dashboard_policy: {
      planRateOnlyInProgress: true, criticalIssueStayDays: 3, majorIssueStayDays: 7,
      reviewSignoffOverdueHours: 48, riskStaleDays: 14, testExitPassRatePct: 95, capacityIdlePct: 50,
    },
    sap_material_types: materialLabels.map((label, i) => {
      const code = String(9001 + i);
      return {
        code, label, isFinishedProduct: ['9001', '9002'].includes(code),
        cleansable: !NON_CLEANSABLE_PRODUCT_TYPES.some(type => type === code),
        bomGroup: ['9001', '9003', '9004', '9006'].includes(code) ? code : 'other',
        precodePrefix: code, enabled: true,
      };
    }),
    gtm_policy: {
      appealsLabels: { ...GTM_APPEALS_DIMENSION_LABELS, performance: 'P 核心性能指标 (Performance)' },
      lighthouseThreshold: 3, onePagerMinWords: 300, onePagerMaxWords: 500,
      readinessChecklistDefaults: createDefaultReadinessChecklist(),
    },
    escalation_policy: {
      task: { ...days }, issue: { ...days }, review_node: { ...days },
      compliance_cert: { warningDays: 90, overdueDays: 30, escalationDays: 7 },
    },
    ipd_ai_prereview_policy: {
      autoCompleteNonGateNodeOnDeliverablePass: true,
      autoPrecheckMode: 'regular_pass_only', protectManualChecks: true, vetoAlwaysManual: true,
      maxRegularFailBeforeBlock: 3, writebackMode: 'summary_and_findings',
    },
    mcp_role_policy: {
      allowPersonalKeyDirectWrite: false,
      toolGroupRoles: structuredClone(plmConstraints.mcpGroups),
    },
  };
}

const label = z.string().trim().min(1).max(128);
const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/);
const positive = z.number().int().positive().max(100000);
const day = positive.max(365);
const schedule = z.object({ warningDays: day, overdueDays: day, escalationDays: day }).strict();
const roles = z.array(z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)).max(100)
  .refine(items => new Set(items).size === items.length);
const writers = roles.refine(items => !items.some(role => plmConstraints.neverWrite.has(role)));
const schemas = {
  rd_dashboard_policy: z.object({
    planRateOnlyInProgress: z.boolean(), criticalIssueStayDays: day, majorIssueStayDays: day,
    reviewSignoffOverdueHours: positive.max(365 * 24), riskStaleDays: day,
    testExitPassRatePct: positive.max(100), capacityIdlePct: positive.max(100),
  }).strict(),
  sap_material_types: z.array(z.object({
    code: z.string().regex(/^90(?:0[1-9]|1[0-2])$/), label, isFinishedProduct: z.boolean(),
    cleansable: z.boolean(), bomGroup: identifier, precodePrefix: identifier, enabled: z.boolean(),
  }).strict()).length(12).refine(items => new Set(items.map(i => i.code)).size === 12),
  gtm_policy: z.object({
    appealsLabels: z.object({
      price: label, availability: label, packaging: label, performance: label,
      ease_of_use: label, assurances: label, life_cycle_cost: label, social_acceptance: label,
    }).strict(),
    lighthouseThreshold: positive, onePagerMinWords: positive, onePagerMaxWords: positive,
    readinessChecklistDefaults: z.array(z.object({
      id: identifier, domain: z.enum(GTM_READINESS_DOMAINS), title: label, owner_role: label,
      status: z.enum(GTM_READINESS_ITEM_STATUSES), is_blocking: z.boolean(), evidence_note: label.optional(),
    }).strict()).max(100).refine(items => new Set(items.map(i => i.id)).size === items.length &&
      new Set(items.map(i => i.domain)).size === GTM_READINESS_DOMAINS.length),
  }).strict().refine(p => p.onePagerMinWords <= p.onePagerMaxWords),
  escalation_policy: z.object({
    task: schedule, issue: schedule, review_node: schedule, compliance_cert: schedule,
  }).strict(),
  ipd_ai_prereview_policy: z.object({
    autoCompleteNonGateNodeOnDeliverablePass: z.boolean(),
    autoPrecheckMode: z.enum(['off', 'regular_pass_only', 'include_veto']),
    protectManualChecks: z.boolean(), vetoAlwaysManual: z.boolean(), maxRegularFailBeforeBlock: positive,
    writebackMode: z.enum(['summary_and_findings', 'summary_only']),
  }).strict().refine(p => !(p.vetoAlwaysManual && p.autoPrecheckMode === 'include_veto')),
  mcp_role_policy: z.object({
    allowPersonalKeyDirectWrite: z.boolean(),
    toolGroupRoles: z.object({
      read_tools: roles, draft_write_tools: writers, prereview_write_tools: writers, governance_tools: writers,
    }).strict(),
  }).strict(),
} satisfies { [K in Policy]: z.ZodType<PolicySettings[K]> };

export function parsePolicy(key: Policy, value: unknown) {
  const parsed = schemas[key].safeParse(value);
  if (parsed.success && !scanZeroPiiStrict(parsed.data).length) return parsed.data;
}

// Only fill missing fields on reads. Invalid stored values must still pass the same safety checks as writes.
function fillDefaults(base: unknown, stored: unknown): unknown {
  if (stored === undefined) return base;
  if (!base || typeof base !== 'object' || Array.isArray(base) ||
      !stored || typeof stored !== 'object' || Array.isArray(stored)) return stored;
  const result = { ...stored } as Record<string, unknown>;
  for (const [key, value] of Object.entries(base)) result[key] = fillDefaults(value, result[key]);
  return result;
}

export function readPolicy(key: Policy, stored: unknown, defaults: PolicySettings) {
  const base = defaults[key];
  if (key === 'sap_material_types' && Array.isArray(stored)) {
    const materials = defaults.sap_material_types;
    const items = stored.map(row => fillDefaults(materials.find(item => item.code === row?.code), row));
    stored = [...items, ...materials.filter(item => !storedHasCode(items, item.code))];
  }
  return parsePolicy(key, fillDefaults(base, stored)) ?? base;
}

function storedHasCode(items: unknown[], code: string) {
  return items.some(row => row && typeof row === 'object' && 'code' in row && row.code === code);
}
