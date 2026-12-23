import { z } from 'zod';
import { platformConfigRegistry } from '../../../workbench-shell/src/shared/server-registry';
import type { NativeDatabase } from './sync/native-storage';

export const adminRoles = ['root', 'admin', 'insights_admin'];
export const readRoles = [...adminRoles, 'insights_reader', 'insights_viewer'];
export const defaultWindowHours = 72;
const curation = z.object({ eventWindowHours: z.number().int().min(1).max(336) }).strict();

export function registerCurationSettings(db: NativeDatabase) {
  return platformConfigRegistry(db).register({
    namespace: 'insights', module: 'curation_settings', title: '资讯聚合与精选参数',
    defaultValue: { eventWindowHours: defaultWindowHours },
    validate: value => curation.safeParse(value).success,
    editableRoles: adminRoles, readRoles,
  });
}

function missingTable(error: unknown) {
  type Cause = { code?: string; message?: string };
  const err = error as (Cause & { original?: Cause; parent?: Cause }) | undefined;
  const cause = err?.original ?? err?.parent ?? err;
  return cause?.code === '42P01' || cause?.code === 'ER_NO_SUCH_TABLE' ||
    /^(?:SQLITE_ERROR: )?no such table: (?:main\.)?wb_platform_configs$/i.test(cause?.message ?? '');
}

// Only an absent table or row represents an unconfigured module. Keep corrupt rows distinct.
export async function readConfig(db: NativeDatabase, namespace: string, module: string) {
  if (!db.sequelize) return;
  if (!db.sequelize.query) throw new Error('config_query_unavailable');
  let result: unknown;
  try {
    result = await db.sequelize.query('SELECT payload FROM wb_platform_configs WHERE namespace=$1 AND module=$2',
      { type: 'SELECT', bind: [namespace, module] });
  } catch (error) {
    if (missingTable(error)) return;
    throw error;
  }
  if (!Array.isArray(result)) throw new Error('invalid_config_result');
  const rows = Array.isArray(result[0]) ? result[0] : result;
  if (!rows.length) return;
  if (rows.length !== 1 || rows[0]?.payload == null) throw new Error('invalid_config_row');
  const payload: unknown = rows[0].payload;
  return typeof payload === 'string' && db.sequelize.getDialect() === 'sqlite' ? JSON.parse(payload) as unknown : payload;
}

export async function eventWindowHours(db: NativeDatabase): Promise<number> {
  try {
    const parsed = curation.safeParse(await readConfig(db, 'insights', 'curation_settings'));
    if (parsed.success) return parsed.data.eventWindowHours;
  } catch {
    // Curation is optional and never grants access.
  }
  return defaultWindowHours;
}
