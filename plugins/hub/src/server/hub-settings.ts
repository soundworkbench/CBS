import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { rbacPolicies } from '../../../workbench-shell/src/shared/platform-config.js';
import { platformConfigRegistry } from '../../../workbench-shell/src/shared/server-registry.js';
import { HUB_READ_ROLES } from '../shared/shell-registration.js';
import { isSafeJson } from './input-guard.js';
import { scanForPii } from './privacy.js';

type ConfigDatabase = Pick<Database, 'sequelize'>;
export type ModuleStages = Record<string, string>;

const stageRecord = z.record(z.string().trim().min(1).max(40));

export function parseStages(input: unknown, moduleIds: ReadonlySet<string>): ModuleStages {
  if (!isSafeJson(input, 256 * 1024) || scanForPii(input).length) throw new Error('Unsafe stages');
  const stages = stageRecord.parse(input);
  if (Object.keys(stages).some(id => !moduleIds.has(id))) throw new Error('Unknown module');
  return stages;
}

export function registerModuleStages(db: ConfigDatabase, defaultValue: unknown, moduleIds: ReadonlySet<string>) {
  return platformConfigRegistry(db).register({
    namespace: 'hub', module: 'module_stages', title: '经营模块建设阶段', defaultValue,
    editableRoles: ['root', 'admin'], readRoles: [...HUB_READ_ROLES],
    // The registry treats a thrown error as an invalid value.
    validate: value => Boolean(parseStages(value, moduleIds)),
  });
}

function missingTable(error: unknown) {
  type DriverError = { code?: string; message?: string; original?: DriverError; parent?: DriverError };
  const outer = error as DriverError | undefined;
  const driver = outer?.original ?? outer?.parent ?? outer;
  return driver?.code === '42P01' || (driver?.code === 'SQLITE_ERROR' && /no such table/i.test(driver.message ?? ''));
}

export function createHubSettings(db?: ConfigDatabase) {
  // Undefined means nothing is stored. Every other failure must reach the caller.
  async function stored(namespace: string, module: string): Promise<unknown> {
    if (!db?.sequelize) return undefined;
    let rows: { payload: unknown }[];
    try {
      rows = await db.sequelize.query('SELECT payload FROM wb_platform_configs WHERE namespace=$1 AND module=$2',
        { type: 'SELECT', bind: [namespace, module] });
    } catch (error) {
      if (missingTable(error)) return undefined;
      throw error;
    }
    if (!rows.length) return undefined;
    const { payload } = rows[0];
    const encoded = typeof payload === 'string' && db.sequelize.getDialect?.() === 'sqlite';
    return (encoded ? JSON.parse(payload) : payload) ?? null;
  }

  return {
    // Defaults apply only while no hub/read rule exists. Corrupt or unreadable policies grant nothing.
    async readRoles(): Promise<readonly string[]> {
      try {
        const policy = await stored('platform', 'rbac_policies');
        if (policy === undefined) return HUB_READ_ROLES;
        const rule = rbacPolicies.parse(policy).rules.find(({ domain, action }) => domain === 'hub' && action === 'read');
        return rule ? rule.allowedRoles : HUB_READ_ROLES;
      } catch {
        return [];
      }
    },

    async moduleStages(fallback: ModuleStages, moduleIds: ReadonlySet<string>): Promise<ModuleStages> {
      try {
        const value = await stored('hub', 'module_stages');
        return value === undefined ? fallback : parseStages(value, moduleIds);
      } catch {
        return fallback;
      }
    },
  };
}
export type HubSettings = ReturnType<typeof createHubSettings>;
