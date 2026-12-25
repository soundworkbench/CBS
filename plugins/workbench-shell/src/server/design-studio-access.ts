import { DESIGN_SYSTEM_VIEWER } from '../shared/design-system';
import { allowlistTable } from './admin-allowlist';
import type { McpDatabase } from './mcp-keys';

export const identityFields = ['email', 'username', 'employee_no', 'employeeNo', 'feishu_open_id', 'feishuOpenId'];

// Probe the optional schemas just as the shell's drift audit does. Only select
// the linked member and matching decisions, never the full list of identifiers.
async function columns(db: McpDatabase, table: string) {
  const postgres = db.sequelize.getDialect() === 'postgres';
  const rows = await db.sequelize.query(postgres
    ? 'SELECT attname AS name FROM pg_attribute WHERE attrelid=to_regclass($1) AND attnum>0 AND NOT attisdropped'
    : 'SELECT name FROM pragma_table_info($1)',
  { type: 'SELECT', bind: [postgres ? '"' + table + '"' : table] });
  return new Set(rows.map(row => row.name));
}

export async function directoryMembership(db: McpDatabase, userId: string) {
  const fields = await columns(db, 'rd_org_directory_members');
  if (!fields.size) return [];
  const department = fields.has('department_name') ? ', department_name' : '';
  return db.sequelize.query(`SELECT active${department} FROM rd_org_directory_members WHERE linked_user_id=$1`,
    { type: 'SELECT', bind: [userId] });
}

export async function studioAllowed(db: McpDatabase, user: Record<string, unknown>, role: string,
  directory: Record<string, unknown>[]) {
  // The public shell defaults to a different table name. Always enforce the
  // CBS list when installed, and use the configured name on other hosts.
  let table = 'rd_access_allowlist';
  let fields = await columns(db, table);
  if (!fields.size) {
    const configured = allowlistTable();
    if (configured === table) return true;
    table = configured;
    fields = await columns(db, table);
  }
  if (!fields.size) return true;
  if (!fields.has('status')) return false;

  const bind: string[] = [];
  const param = (value: string) => '$' + bind.push(value);
  const userId = String(user.id);
  const matches = ['user_id', 'userId', 'linked_user_id'].filter(key => fields.has(key))
    .map(key => `"${key}"=${param(userId)}`);
  if (fields.has('identifier_type') && fields.has('identifier_value')) {
    matches.push(`(identifier_type IN ('user_id','userId') AND identifier_value=${param(userId)})`);
    const match = (kind: string, value: unknown, exact = false) => {
      if (typeof value !== 'string' || !value.trim()) return;
      const column = exact ? 'TRIM(identifier_value)' : 'LOWER(TRIM(identifier_value))';
      const normalized = exact ? value.trim() : value.trim().toLowerCase();
      matches.push(`(identifier_type=${param(kind)} AND ${column}=${param(normalized)})`);
    };
    match('email', user.email);
    match('email', user.username);
    match('employee_no', user.employee_no ?? user.employeeNo);
    match('feishu_open_id', user.feishu_open_id ?? user.feishuOpenId, true);
    for (const row of directory) match('department', row.department_name);
  }
  if (!matches.length) return false;
  const rows = await db.sequelize.query(`SELECT status FROM "${table}" WHERE ${matches.join(' OR ')}`,
    { type: 'SELECT', bind });
  // Isolated design viewers may have no business allowlist entry. Any
  // explicit denial takes precedence over other matching active entries.
  if (!rows.length) return role === DESIGN_SYSTEM_VIEWER;
  return rows.every(row => String(row.status).trim().toLowerCase() === 'active');
}
