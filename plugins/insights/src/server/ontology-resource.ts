import { z } from 'zod';
import type { ActionContext } from './actions';
import type { JsonObject } from './sync/contracts';
import { WorkbenchError } from './workbench-data';

const resource = 'ontologyWorkbench';
type Operation = 'issueConfirmation' | 'registerCrosswalk' | 'submitConflict' | 'listCrosswalk';
interface RegisteredAction {
  resourceName: string;
  actionName: string;
  clone(): RegisteredAction;
  setContext(ctx: ActionContext): void;
  mergeParams(params: { values: JsonObject }): void;
  execute(ctx: ActionContext, next: () => Promise<void>): Promise<unknown>;
}
interface ResourceManager {
  isDefined(name: string): boolean;
  getAction(name: string, action: string): RegisteredAction;
}

export const confirmationToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const confirmationResult = z.object({ token: confirmationToken, expires_at: z.string().datetime() });
const reference = z.object({ id: z.string().uuid() });
const crosswalkResult = z.object({
  id: z.string().uuid(), urn: z.string(), entity_id: z.string().uuid(), entity_type: z.literal('product_model'),
  source_system: z.string(), native_id: z.string(), is_primary: z.boolean(),
});
export type NativeOperation = { operation: 'registerCrosswalk' | 'submitConflict'; payload: JsonObject };
const duplicateIdentity = 'An existing record already uses this identity';
const confirmationFailures = new Set([
  'Invalid input: confirmation', 'Confirmation is missing, expired, changed or already used', 'Confirmation was already used',
]);

class DuplicateCrosswalkError extends WorkbenchError {
  constructor() { super(409, 'ontology_action_conflict'); }
}

export function ontologyResource(manager: object, parent: ActionContext) {
  const host = manager as Partial<ResourceManager>;
  if (!host.isDefined?.(resource) || !host.getAction) return undefined;
  const getAction = host.getAction.bind(host);
  async function execute(operation: Operation, values: JsonObject): Promise<unknown> {
    const action = getAction(resource, operation).clone();
    action.resourceName = resource;
    action.actionName = operation;
    // A cloned Action gets isolated params and response state, with the original host identity.
    const ctx = Object.create(parent, {
      action: { value: action, writable: true },
      body: { value: undefined, writable: true },
      withoutDataWrapping: { value: false, writable: true },
      set: { value: () => {} },
    }) as ActionContext;
    action.setContext(ctx);
    action.mergeParams({ values });
    try {
      await action.execute(ctx, async () => {});
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
      const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
        ? error.message : '';
      if ((status === 400 || status === 401 || status === 403 || status === 409) && confirmationFailures.has(message)) {
        throw new WorkbenchError(status, message);
      }
      if (operation === 'registerCrosswalk' && status === 409 && message === duplicateIdentity) {
        // ontology-core reports this only after confirmation validation and a unique-constraint violation.
        throw new DuplicateCrosswalkError();
      }
      if (status === 409) throw new WorkbenchError(409, 'ontology_action_conflict');
      if (status === 401 || status === 403) throw new WorkbenchError(status, 'ontology_role_required');
      if (status === 400 || status === 404 || status === 422) throw new WorkbenchError(status, 'ontology_object_unavailable');
      throw new WorkbenchError(502, 'ontology_action_failed');
    }
    return (ctx.body as { data?: unknown } | undefined)?.data;
  }
  return {
    async issue(operation: NativeOperation) {
      const receipt = confirmationResult.parse(await execute('issueConfirmation', operation));
      return { status: 'confirmation_required' as const, confirmation: receipt.token, expiresAt: receipt.expires_at };
    },
    async apply({ operation, payload }: NativeOperation, confirmation: string) {
      if (!confirmationToken.safeParse(confirmation).success) throw new WorkbenchError(400, 'ontology_confirmation_required');
      try {
        return reference.parse(await execute(operation, { payload, confirmation })).id;
      } catch (error) {
        // A prior native commit can outlive a local transaction failure. Match the full alias before repairing the ledger.
        if (!(error instanceof DuplicateCrosswalkError)) throw error;
        const { items } = z.object({ items: z.array(crosswalkResult) }).parse(
          await execute('listCrosswalk', { urn: payload.urn }),
        );
        const [existing] = items;
        if (items.length !== 1 || existing.urn !== payload.urn || existing.entity_id !== payload.entity_id ||
            existing.source_system !== payload.source_system || existing.native_id !== payload.native_id || existing.is_primary) throw error;
        return existing.id;
      }
    },
  };
}
