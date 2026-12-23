import { z } from 'zod';
import { configName, validConfigValue } from '../../shared/platform-config';
import { platformConfigRegistry, type PlatformConfigDefinition } from '../../shared/server-registry';
import type { McpDatabase } from '../mcp-keys';
import { configs, snapshots } from './store';

export class ConfigError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

export const configKey = z.object({ namespace: configName, module: configName }).strict();
export const configFilter = z.object({ namespace: configName.optional() }).strict();
const version = z.number().int().min(0).max(2147483646);
const changeKey = configKey.extend({ expectedVersion: version });
export const changeInput = changeKey.extend({ payload: z.unknown().refine(v => v != null) });
export const rollbackInput = changeKey.extend({ targetVersion: version.positive() });
type Actor = { userId: string; roles: readonly string[] };
type Change = z.infer<typeof changeInput> & { actor: Actor; operation: 'change' };
type Rollback = z.infer<typeof rollbackInput> & { actor: Actor };
type Database = Pick<McpDatabase, 'sequelize'>;

export function requireAccess(definition: PlatformConfigDefinition, actor: Actor, edit = false) {
  const roles = edit ? definition.editableRoles : definition.readRoles;
  if (!actor || !/^[1-9]\d{0,18}$/.test(actor.userId) || !Array.isArray(actor.roles) ||
      !roles.some(role => actor.roles.includes(role))) throw new ConfigError(403, 'FORBIDDEN');
}

export function createPlatformConfigService(db: Database, transaction?: object) {
  const registry = platformConfigRegistry(db);
  const query = (sql: string, bind: unknown[], tx = transaction) =>
    db.sequelize.query(sql, { type: 'SELECT', bind, transaction: tx });

  const sqlite = db.sequelize.getDialect() === 'sqlite';
  const decode = (value: unknown) => sqlite && typeof value === 'string' ? JSON.parse(value) as unknown : value;

  function definition(namespace: string, module: string) {
    const entry = registry.get(namespace, module);
    if (!entry || !configKey.safeParse({ namespace, module }).success) throw new ConfigError(400, 'UNKNOWN_CONFIG');
    return entry;
  }

  async function get(namespace: string, module: string, tx = transaction) {
    const entry = definition(namespace, module);
    const [row] = await query(`SELECT payload, version FROM ${configs} WHERE namespace=$1 AND module=$2`,
      [namespace, module], tx);
    return row ? { value: decode(row.payload), version: Number(row.version), source: 'db' as const }
      : { value: entry.defaultValue, version: 0, source: 'default' as const };
  }

  async function list(namespace?: string, actor?: Actor) {
    const entries = registry.list(namespace);
    if (namespace !== undefined && !entries.length) throw new ConfigError(400, 'UNKNOWN_NAMESPACE');
    const visible = entries.filter(entry => !actor || entry.readRoles.some(role => actor.roles.includes(role)));
    if (actor && !visible.length) throw new ConfigError(403, 'FORBIDDEN');
    return Promise.all(visible.map(async ({ namespace, module, title }) =>
      ({ namespace, module, title, ...await get(namespace, module) })));
  }

  async function history(namespace: string, module: string) {
    definition(namespace, module);
    const rows = await query(`SELECT namespace, module, version, payload, previous, operation, actor, time
      FROM ${snapshots} WHERE namespace=$1 AND module=$2 ORDER BY version DESC`, [namespace, module]);
    return rows.map(row => ({ ...row, payload: decode(row.payload), previous: decode(row.previous) }));
  }

  async function write(input: Change | Rollback, operation: 'change' | 'rollback') {
    const { namespace, module, expectedVersion, actor, ...rest } = input;
    const entry = definition(namespace, module);
    requireAccess(entry, actor, true);
    const key = { namespace, module, expectedVersion };
    const result = operation === 'rollback' ? rollbackInput.safeParse({ ...key, ...rest })
      : changeInput.extend({ operation: z.literal('change') }).safeParse({ ...key, ...rest });
    if (!result.success) throw new ConfigError(400, 'INVALID_INPUT');
    const parsed = result.data;
    const conflict = () => new ConfigError(409, 'VERSION_CONFLICT');
    const run = async (tx: object) => {
      const current = await get(namespace, module, tx);
      if (current.version !== expectedVersion) throw conflict();
      let value: unknown;
      if ('targetVersion' in parsed) {
        const [target] = await query(`SELECT payload FROM ${snapshots} WHERE namespace=$1 AND module=$2 AND version=$3`,
          [namespace, module, parsed.targetVersion], tx);
        if (!target) throw new ConfigError(400, 'UNKNOWN_VERSION');
        value = decode(target.payload);
      } else value = parsed.payload;
      if (!validConfigValue(entry, value)) throw new ConfigError(400, 'INVALID_PAYLOAD');
      const payload = JSON.stringify(value);
      const next = expectedVersion + 1;
      // Both the first insert and subsequent updates must win the compare-and-swap.
      const insert = sqlite
        ? `SELECT $1,$2,1,$3 WHERE NOT EXISTS (SELECT 1 FROM ${configs} WHERE namespace=$1 AND module=$2)`
        : 'VALUES ($1,$2,1,$3) ON CONFLICT (namespace, module) DO NOTHING';
      const rows = expectedVersion === 0
        ? await query(`INSERT INTO ${configs} (namespace, module, version, payload) ${insert} RETURNING version`,
          [namespace, module, payload], tx)
        : await query(`UPDATE ${configs} SET payload=$3, version=version+1
            WHERE namespace=$1 AND module=$2 AND version=$4 RETURNING version`,
          [namespace, module, payload, expectedVersion], tx);
      if (rows.length !== 1) throw conflict();
      await query(`INSERT INTO ${snapshots} (namespace, module, version, payload, previous, operation, actor, time)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [namespace, module, next, payload, JSON.stringify(current.value), operation, actor.userId, new Date().toISOString()], tx);
      return { value, version: next, source: 'db' as const };
    };
    return transaction ? run(transaction) : db.sequelize.transaction(run);
  }

  return { get, list, history, definition,
    change: (input: Change) => write(input, 'change'),
    rollback: (input: Rollback) => write(input, 'rollback'),
  };
}
