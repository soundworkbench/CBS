import type { Database } from '@nocobase/database';
import { ConfigError, createPlatformConfigService } from '../../../workbench-shell/src/server/platform-config/service';
import { platformConfigRegistry } from '../../../workbench-shell/src/shared/server-registry';
import {
  DEFAULT_POOL_POLICY, POOL_POLICY_FIGURES, validPoolFigure, validPoolPolicy, type PoolPolicy,
} from '../shared/pool-domain';
import { CRM_ROLES } from '../shared/roles';
import { CrmDenied, type CrmActor } from './access';
import { LeadError, requiredText, strictInput } from './lead-input';
import { configAdmins } from './lead-settings';
import type { LeadStore, Row, Tx } from './lead-store';

const KEY = { namespace: 'crm', module: 'pool_policy' } as const;

export const registerPoolPolicy = (db: Database) => platformConfigRegistry(db).register({
  ...KEY, title: '公海持仓与认领规则', defaultValue: DEFAULT_POOL_POLICY, validate: validPoolPolicy,
  editableRoles: configAdmins, readRoles: ['root', 'admin', ...CRM_ROLES],
});

// Granted by platform/rbac_policies like every other action of the workbench. A name ending in read never writes.
export const POOL_ACTIONS = ['pool.read', 'pool.claim', 'pool.return', 'pool.assign', 'pool.force', 'pool.insights_read',
  'pool.audit_read', 'pool.policy_write', 'pool.mcp_read', 'pool.mcp_write'] as const;
export type PoolAction = typeof POOL_ACTIONS[number];

function versionFrom(raw: unknown, min: number) {
  if (!Number.isSafeInteger(raw) || Number(raw) < min) throw new LeadError(400, 'VERSION_REQUIRED');
  return Number(raw);
}

function translate(error: unknown): never {
  if (!(error instanceof ConfigError)) throw error;
  if (error.status === 403) throw new CrmDenied();
  throw new LeadError(error.status === 409 ? 409 : 400, error.code);
}

// The shared configuration service keeps the value, its version and the immutable snapshots. Nothing is stored twice.
export function createPoolPolicy(db: Database) {
  const service = (tx?: Tx) => createPlatformConfigService(db as unknown as Parameters<typeof createPlatformConfigService>[0], tx);

  async function current(tx?: Tx): Promise<{ value: PoolPolicy; version: number }> {
    const { value, version } = await service(tx).get(KEY.namespace, KEY.module);
    // Quotas that cannot be read are no reason to work without any.
    if (!validPoolPolicy(value)) throw new LeadError(503, 'POOL_POLICY_INVALID');
    return { value, version };
  }

  return {
    current,

    async history(): Promise<Row[]> {
      return (await service().history(KEY.namespace, KEY.module)).slice(0, 20);
    },

    parseChange(raw: unknown) {
      const input = strictInput(raw, ['expectedVersion', 'reason', ...POOL_POLICY_FIGURES]);
      const reason = requiredText(input, 'reason', 200);
      for (const key of POOL_POLICY_FIGURES) {
        if (!validPoolFigure(key, input[key])) throw new LeadError(400, 'INVALID_POOL_POLICY');
      }
      const { holdingLimit, monthlyClaimLimit, cooldownDays, reminderDays } = input as unknown as PoolPolicy;
      const payload: PoolPolicy = { holdingLimit, monthlyClaimLimit, cooldownDays, reminderDays, reason };
      if (!validPoolPolicy(payload)) throw new LeadError(400, 'INVALID_POOL_POLICY');
      return { expectedVersion: versionFrom(input.expectedVersion, 0), payload };
    },

    parseRollback(raw: unknown) {
      const input = strictInput(raw, ['expectedVersion', 'targetVersion', 'reason']);
      return {
        expectedVersion: versionFrom(input.expectedVersion, 1), targetVersion: versionFrom(input.targetVersion, 1),
        reason: requiredText(input, 'reason', 200),
      };
    },

    change: ({ id, roles }: CrmActor, change: { expectedVersion: number; payload: PoolPolicy }, tx: Tx) =>
      service(tx).change({ ...KEY, ...change, actor: { userId: id, roles }, operation: 'change' }).catch(translate),

    rollback: ({ id, roles }: CrmActor, { expectedVersion, targetVersion }: { expectedVersion: number; targetVersion: number }, tx: Tx) =>
      service(tx).rollback({ ...KEY, expectedVersion, targetVersion, actor: { userId: id, roles } }).catch(translate),
  };
}

export type PoolPolicyStore = ReturnType<typeof createPoolPolicy>;

export interface LedgerFeed {
  ready: boolean;
  reason: 'MISSING' | 'INTERRUPTED' | 'STALE' | null;
  syncedAt: string | null;
}

const FEED_MAX_AGE = 24 * 3_600_000;

// The ERP import reports each round to the shared run log. Without a completed round of the last day nobody can tell
// who bought recently, so nothing may enter the pool. A missing log answers like a missing round.
export async function readLedgerFeed(run: LeadStore['run'], now: Date): Promise<LedgerFeed> {
  const failed = (reason: LedgerFeed['reason'], syncedAt: string | null = null) => ({ ready: false, reason, syncedAt });
  try {
    const [table] = await run("SELECT to_regclass('ont_sync_runs') IS NOT NULL AS present");
    if (table?.present !== true) return failed('MISSING');
    const [last] = await run('SELECT status, finished_at FROM ont_sync_runs WHERE source_system = $1 AND entity_type = $2 ' +
      'ORDER BY started_at DESC LIMIT 1', ['erp', 'customer']);
    if (!last) return failed('MISSING');
    if (last.status !== 'completed' || !last.finished_at) return failed('INTERRUPTED');
    const finished = last.finished_at instanceof Date ? last.finished_at : new Date(String(last.finished_at));
    const syncedAt = finished.toISOString();
    return now.getTime() - finished.getTime() > FEED_MAX_AGE ? failed('STALE', syncedAt) : { ready: true, reason: null, syncedAt };
  } catch {
    return failed('MISSING');
  }
}
