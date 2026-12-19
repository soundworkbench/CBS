import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import { resolveTrustedAccessActor } from './access-control/auth-resolver';
import { AccessControlError } from './access-control/errors';
import { sendError, WORKBENCH_WRITE_ALLOWED_ROLES } from './auth-helpers';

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
} as const;

export async function checkPolicyGate(
  gate: RdPolicyGateRegistry,
  ctx: ActionContext,
  db: Database,
  actionType: keyof typeof entities,
  entityId: string,
  payload: PolicyGateInput['payload'],
  allowedRoles: readonly string[] | null = WORKBENCH_WRITE_ALLOWED_ROLES,
): Promise<boolean> {
  const entityType = entities[actionType];
  try {
    // Reuse the request's verified active roles, including for scoped databases.
    const { userId, numericUserId, effectiveRoles } = await resolveTrustedAccessActor(ctx, db);
    if (!effectiveRoles.some(role => !allowedRoles || allowedRoles.includes(role))) {
      sendError(ctx, 403, 'FORBIDDEN', '当前角色无权执行此操作');
      return false;
    }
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
    if (error instanceof AccessControlError) {
      sendError(ctx, error.status, error.code, error.message);
    } else {
      sendError(ctx, 503, 'POLICY_GATE_UNAVAILABLE', '策略校验暂不可用');
    }
    return false;
  }
}
