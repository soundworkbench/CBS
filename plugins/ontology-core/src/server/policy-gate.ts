import { z } from 'zod';
import { ActionError } from './authorization';
import { digest } from './integrity';

export interface PolicyGateInput {
  readonly actionType: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly actor: { readonly id: string; readonly roles: readonly string[] };
  readonly payload: Readonly<Record<string, unknown>>;
}

const decision = z.object({
  passed: z.boolean(),
  violatedRules: z.array(z.string().trim().min(1).max(180)).max(100),
  proofHash: z.string().min(1).max(256).regex(/^\S+$/),
  summary: z.string().max(4000).optional(),
}).strict();

export type PolicyGateResult = z.infer<typeof decision>;

export interface PolicyGateEvaluator {
  (input: PolicyGateInput): PolicyGateResult | Promise<PolicyGateResult>;
}

// Each host plugin owns its registry. Never share policies across applications.
export class PolicyGateRegistry {
  private readonly evaluators = new Set<PolicyGateEvaluator>();

  private revision = 0;

  get version() {
    return this.revision;
  }

  register(evaluator: PolicyGateEvaluator) {
    if (this.evaluators.has(evaluator)) throw new Error('Policy evaluator already registered');
    this.evaluators.add(evaluator);
    this.revision++;
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.evaluators.delete(evaluator);
      this.revision++;
    };
  }

  get enabled() {
    return this.evaluators.size > 0;
  }

  async evaluate(input: PolicyGateInput) {
    const results = [];
    for (const evaluator of [...this.evaluators]) {
      try {
        const { passed, violatedRules, proofHash } = decision.parse(await evaluator(structuredClone(input)));
        results.push({ passed, violatedRules, proofHash });
      } catch {
        // Engine failures are not policy decisions and cannot be overridden.
        throw new ActionError(503, 'Policy evaluation unavailable');
      }
    }
    const evidence_grade = results.length ? 'constitution_proved' as const : 'certified_rule' as const;
    if (results.length === 1) return { ...results[0]!, evidence_grade };
    return {
      evidence_grade,
      passed: results.every(result => result.passed),
      violatedRules: [...new Set(results.flatMap(result => result.violatedRules))],
      proofHash: digest(results),
      proofs: results,
    };
  }
}
