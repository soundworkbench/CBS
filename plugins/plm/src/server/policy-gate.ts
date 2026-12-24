import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import { resolveTrustedAccessActor } from './access-control/auth-resolver';
import { AccessControlError } from './access-control/errors';
import { policyRoles } from './rbac-policy';
import { sendError, WORKBENCH_WRITE_ALLOWED_ROLES } from './auth-helpers';
import {
  mapBusinessCaseRecord, projectBusinessCaseFinancials, UpdateBusinessCaseSchema,
} from './commercial-loop/business-case-service';
import { CommercialLoopError, sanitizePlainText, toPlainRow } from './commercial-loop/errors';
import { roundTo } from './commercial-loop/financial-calc';
import { parseJsonArray } from './plm/common';
import { ECN_TRANSITION_TABLE, ECR_TRANSITION_TABLE } from './plm/state-machines';

export interface PolicyGateInput {
  readonly actionType: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly actor: { readonly id: string; readonly roles: readonly string[] };
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface PolicyGateResult {
  passed: boolean;
  violatedRules: string[];
  proofHash: string;
  summary?: string;
}

export type PolicyGateEvaluator = (input: PolicyGateInput) => PolicyGateResult | Promise<PolicyGateResult>;

const resultSchema = z.object({
  passed: z.boolean(),
  violatedRules: z.array(z.string().min(1).max(180).regex(/\S/)).max(100),
  proofHash: z.string().min(1).max(256).regex(/^\S+$/),
  summary: z.string().optional(),
}).strict();

class PolicyGateUnavailable extends Error {
  readonly status = 503;
  readonly code = 'POLICY_GATE_UNAVAILABLE';
  constructor() {
    super('策略校验暂不可用');
  }
}

async function evaluateOne(evaluator: PolicyGateEvaluator, input: PolicyGateInput) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PolicyGateUnavailable()), 5_000);
  });
  try {
    return resultSchema.parse(await Promise.race([evaluator(structuredClone(input)), deadline]));
  } finally {
    clearTimeout(timer);
  }
}

export class RdPolicyGateRegistry {
  private readonly evaluators = new Set<PolicyGateEvaluator>();

  register(evaluator: PolicyGateEvaluator): () => void {
    if (typeof evaluator !== 'function') throw new TypeError('Expected a policy evaluator');
    if (this.evaluators.has(evaluator)) throw new Error('Policy evaluator already registered');
    this.evaluators.add(evaluator);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.evaluators.delete(evaluator);
    };
  }

  get enabled(): boolean {
    return this.evaluators.size > 0;
  }

  async evaluate(input: PolicyGateInput): Promise<PolicyGateResult | null> {
    if (!this.enabled) return null;
    try {
      const results: PolicyGateResult[] = [];
      for (const evaluator of [...this.evaluators]) {
        results.push(await evaluateOne(evaluator, input));
      }
      if (results.length === 1) return results[0];
      const summary = results.map(result => result.summary).filter(Boolean).join('\n');
      return resultSchema.parse({
        passed: results.every(result => result.passed),
        violatedRules: [...new Set(results.flatMap(result => result.violatedRules))],
        proofHash: createHash('sha256').update(JSON.stringify(results.map(result => result.proofHash))).digest('hex'),
        ...(summary ? { summary } : {}),
      });
    } catch {
      throw new PolicyGateUnavailable();
    }
  }
}

const entities = {
  'rd.business_case.transition': 'business_case',
  'rd.ipd.node_update': 'rd_project',
  'rd.ipd.tr_evaluate': 'rd_project',
  'rd.plm.ecr_transition': 'hardware_baseline',
  'rd.plm.ecn_transition': 'hardware_baseline',
  'rd.qms.capa_create_ecr': 'hardware_baseline',
} as const;

type Payload = PolicyGateInput['payload'];
type ActionType = keyof typeof entities;

// Only read the projection through the request-scoped database. A missing table
// can occur during rollout. Access and other database errors must fail closed.
async function policyRow(db: Database, table: string, where: Payload, fields: string[]) {
  try {
    const model = db.getCollection(table)?.model;
    if (!model) return null;
    const attributes = model.rawAttributes
      ? fields.filter(key => Object.hasOwn(model.rawAttributes, key)) : undefined;
    const row = await model.findOne({ where, attributes, raw: true });
    return row ? toPlainRow(row) : null;
  } catch (error) {
    const cause = error as { code?: string; original?: { code?: string }; parent?: { code?: string } };
    const code = cause?.original?.code ?? cause?.parent?.code ?? cause?.code;
    if (code === '42P01' || code === 'ER_NO_SUCH_TABLE' ||
        (error instanceof Error && /no such table:/i.test(error.message))) return null;
    throw error;
  }
}

const businessInputs = UpdateBusinessCaseSchema.pick({
  product_line: true, discount_rate_pct: true, rd_capex_k: true, rd_opex_k: true, yearly_plan_json: true,
});
const derivedColumns = ['gross_margin_pct', 'npv_k', 'irr_pct', 'payback_months'];
const businessFields = [
  ...Object.keys(businessInputs.shape), 'status', 'project_id', 'product_id', 'product_version_id',
  ...derivedColumns, 'grossMarginPct', 'revenueTotal', 'rdInvestment', 'npv', 'irr', 'paybackMonths',
  'revenue_total', 'rd_investment', 'rd_budget', 'rdBudget',
];

export function touchesBusinessPolicy(patch: Payload) {
  return businessFields.some(key => patch[key] !== undefined);
}

// Amounts follow the existing financial model (thousands), rates are percentages.
function metrics(record: ReturnType<typeof projectBusinessCaseFinancials> | null) {
  return {
    discountRatePct: record?.discount_rate_pct ?? null,
    rdCapexK: record?.rd_capex_k ?? null, rdOpexK: record?.rd_opex_k ?? null,
    rdInvestment: record ? roundTo(record.rd_capex_k + record.rd_opex_k) : null,
    revenueTotal: record ? roundTo(record.yearly_plan_json.reduce((sum, year) => sum + year.revenueK, 0)) : null,
    grossMarginPct: record?.gross_margin_pct ?? null, npv: record?.npv_k ?? null,
    irr: record?.irr_pct ?? null, paybackMonths: record?.payback_months ?? null,
  };
}

async function businessPayload(db: Database, entityId: string, patch: Payload) {
  const recordId = Number(entityId);
  const row = await policyRow(db, 'rd_business_cases', { id: recordId }, [
    'id', 'status', 'lock_version', 'project_code', 'scenario', ...Object.keys(businessInputs.shape),
    ...derivedColumns,
  ]);
  const existing = row && mapBusinessCaseRecord(row);
  // The handler sets action after spreading the request. Freeze never edits inputs.
  const freeze = patch.action === 'freeze';
  const parsed = businessInputs.safeParse(freeze ? {} : patch);
  const inputs: z.infer<typeof businessInputs> = parsed.success ? parsed.data : {};
  const effective = existing && projectBusinessCaseFinancials(existing, inputs);
  const extensions = { ...patch };
  // Do not forward competing, client-supplied aliases for derived values.
  for (const key of [...derivedColumns, 'project_code', 'rd_investment', 'revenue_total', 'rd_budget', 'rdBudget']) {
    delete extensions[key];
  }
  for (const key of Object.keys(businessInputs.shape)) delete extensions[key];
  const baseline = {
    recordId, projectCode: row?.project_code ?? null, productLine: row?.product_line ?? null,
    scenario: row?.scenario ?? null, currentStatus: row?.status ?? null,
    lockVersion: existing?.lock_version ?? null, ...metrics(existing),
  };
  const targetStatus = freeze ? 'baseline_frozen'
    : typeof patch.status === 'string' ? patch.status : baseline.currentStatus;
  return {
    ...extensions, ...inputs, ...baseline, ...metrics(effective), id: recordId, entityType: 'business_case',
    action: freeze ? 'freeze' : patch.status === undefined ? 'update' : 'transition',
    productLine: inputs.product_line === undefined ? baseline.productLine : sanitizePlainText(inputs.product_line),
    targetStatus, persisted: row ? { ...baseline, status: baseline.currentStatus } : null,
  };
}

async function ipdPayload(db: Database, projectId: string, patch: Payload, review: boolean) {
  const nodeKey = String(patch.nodeKey ?? '').trim();
  const project = await policyRow(db, 'rd_projects', { work_item_id: projectId },
    ['work_item_id', 'planning_product_code', 'line_name', 'stage']);
  const fields = ['id', 'project_work_item_id', 'node_key', 'stage_key', 'status', 'lock_version', 'verdict'];
  const scope = { project_work_item_id: projectId };
  let node = await policyRow(db, 'rd_workflow_nodes', { ...scope, node_key: nodeKey }, fields);
  // TR also accepts a node id, always within the same project.
  if (!node && review && /^[1-9]\d*$/.test(nodeKey) && Number.isSafeInteger(Number(nodeKey))) {
    node = await policyRow(db, 'rd_workflow_nodes', { ...scope, id: Number(nodeKey) }, fields);
  }
  const baseline = {
    projectId, projectCode: project?.planning_product_code || project?.work_item_id || null,
    productLine: project?.line_name ?? null, stageKey: node?.stage_key ?? project?.stage ?? null,
    nodeKey: node?.node_key ?? nodeKey, currentStatus: node?.status ?? null,
    verdict: node?.verdict ?? null, lockVersion: node?.lock_version ?? null,
  };
  const decision = review && (patch.decision === 'approve' || patch.decision === 'reject') ? patch.decision : null;
  const targetStatus = decision ? (decision === 'approve' ? 'done' : 'blocked')
    : !review && typeof patch.status === 'string' ? patch.status : baseline.currentStatus;
  return {
    ...patch, ...baseline, entityType: 'rd_project', recordId: node?.id ?? null,
    action: review ? (decision ?? 'evaluate') : 'update', targetStatus, verdict: decision ?? baseline.verdict,
    persisted: project && node ? { ...baseline, status: baseline.currentStatus } : null,
  };
}

async function changePayload(db: Database, changeNo: string, patch: Payload, ecr: boolean) {
  const key = ecr ? 'ecr_no' : 'ecn_no';
  const parts = ecr ? 'target_materials_json' : 'changes_json';
  const row = await policyRow(db, ecr ? 'rd_plm_ecrs' : 'rd_plm_ecns', { [key]: changeNo },
    [key, 'status', parts, 'priority', 'risk_level']);
  const baseline = {
    changeNo, currentStatus: row?.status ?? null, affectedPartsCount: row ? parseJsonArray(row[parts]).length : null,
    // Optional host fields. Never infer a rating from the material list or a client hint.
    priority: row?.priority ?? null, riskLevel: row?.risk_level ?? null,
  };
  const transitions: Readonly<Record<string, Readonly<Record<string, string>>>> =
    ecr ? ECR_TRANSITION_TABLE : ECN_TRANSITION_TABLE;
  const action = typeof patch.action === 'string' ? patch.action : '';
  const next = transitions[baseline.currentStatus]?.[action];
  return {
    ...patch, ...baseline, entityType: 'hardware_baseline', recordId: changeNo, action,
    targetStatus: typeof next === 'string' ? next : null,
    persisted: row ? { ...baseline, status: baseline.currentStatus } : null,
  };
}

async function qmsCapaEcrPayload(db: Database, entityId: string, patch: Payload) {
  const capaCode = String(patch.capaCode ?? patch.capa_code ?? entityId ?? '').trim();
  const idempotencyKey = String(patch.idempotencyKey ?? patch.idempotency_key ?? entityId ?? capaCode).trim();
  const row = idempotencyKey
    ? await policyRow(
        db,
        'rd_plm_ecrs',
        { external_table_key: 'qms_capa', external_record_id: idempotencyKey },
        ['ecr_no', 'status', 'target_materials_json', 'reason_type'],
      )
    : null;
  const targetMaterials = Array.isArray(patch.targetMaterials)
    ? patch.targetMaterials.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
    : [];
  const targetStatus = patch.submitImmediately === false ? 'draft' : 'evaluating';
  const baseline = {
    capaCode,
    idempotencyKey,
    existingEcrNo: row?.ecr_no ?? null,
    currentStatus: row?.status ?? null,
    affectedPartsCount: row
      ? parseJsonArray(row.target_materials_json).length
      : targetMaterials.length,
  };
  return {
    ...patch,
    ...baseline,
    entityType: 'hardware_baseline',
    recordId: idempotencyKey,
    action: 'create_ecr',
    targetStatus,
    persisted: row ? { ...baseline, status: baseline.currentStatus } : null,
  };
}

export async function enrichTrustedPolicyPayload(
  db: Database, actionType: ActionType, entityId: string, requestPatch: Payload,
): Promise<Payload> {
  switch (actionType) {
    case 'rd.business_case.transition': return businessPayload(db, entityId, requestPatch);
    case 'rd.ipd.node_update':
    case 'rd.ipd.tr_evaluate': return ipdPayload(db, entityId, requestPatch, actionType === 'rd.ipd.tr_evaluate');
    case 'rd.plm.ecr_transition':
    case 'rd.plm.ecn_transition': return changePayload(db, entityId, requestPatch, actionType === 'rd.plm.ecr_transition');
    case 'rd.qms.capa_create_ecr': return qmsCapaEcrPayload(db, entityId, requestPatch);
  }
}

export async function checkPolicyGate(
  gate: RdPolicyGateRegistry,
  ctx: ActionContext,
  db: Database,
  actionType: ActionType,
  entityId: string,
  requestPatch: Payload,
  allowedRoles: readonly string[] | null = actionType.startsWith('rd.ipd.') ? policyRoles('ipd.node-write') : WORKBENCH_WRITE_ALLOWED_ROLES,
): Promise<boolean> {
  const entityType = entities[actionType];
  try {
    // Reuse the request's verified active roles, including for scoped databases.
    const { userId, numericUserId, effectiveRoles } = await resolveTrustedAccessActor(
      ctx, db, actionType.startsWith('rd.ipd.') && allowedRoles !== null,
    );
    if (!effectiveRoles.some(role => !allowedRoles || allowedRoles.includes(role))) {
      sendError(ctx, 403, 'FORBIDDEN', '当前角色无权执行此操作');
      return false;
    }
    const payload = await enrichTrustedPolicyPayload(db, actionType, entityId, requestPatch);
    const result = await gate.evaluate({
      actionType, entityType, entityId, actor: { id: userId, roles: effectiveRoles }, payload,
    });
    if (!result) return true;
    const { passed, violatedRules, proofHash, summary } = result;
    // This records the decision even when no business transaction will be opened.
    try {
      await db.getCollection('rd_access_audit_logs')?.model.create({
        event_type: 'sensitive_action',
        actor_user_id: numericUserId,
        actor_role_label: 'RD',
        target_identifier: actionType,
        after_json: { actionType, entityType, entityId, passed, violatedRules, proofHash },
        reason: passed ? 'allowed' : 'denied',
        created_at: new Date(),
      });
    } catch {
      // An audit sink failure must not change the decision.
    }
    if (!passed) {
      sendError(ctx, 422, 'POLICY_GATE_DENIED', '策略校验未通过', {
        violatedRules, proofHash, summary: summary ?? '',
      });
    }
    return passed;
  } catch (error) {
    if (error instanceof CommercialLoopError) throw error;
    if (error instanceof AccessControlError) {
      sendError(ctx, error.status, error.code, error.message);
    } else {
      sendError(ctx, 503, 'POLICY_GATE_UNAVAILABLE', '策略校验暂不可用');
    }
    return false;
  }
}
