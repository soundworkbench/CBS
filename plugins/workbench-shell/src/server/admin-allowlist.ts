import { z } from 'zod';
import { shellOrganization } from '../shared/catalog';
import { loadRuntimeConfig } from './runtime-config';
import { id, search } from './admin-members';
import { McpError, type McpDatabase } from './mcp-keys';

const kind = z.enum(['email', 'feishu_open_id', 'employee_no', 'department']);
const status = z.enum(['active', 'disabled']);
const safeRole = z.enum(['rd_builder', 'rd_pmo', 'plm_admin', 'doc_control', 'rd_member', 'rd_viewer']);
const query = search.extend({ identifierType: kind.optional(), status: status.optional() }).strict();
const version = z.number().int().positive().max(2147483646);
const update = z.object({
  id: id.optional(), identifierType: kind, identifierValue: z.string().trim().min(1).max(200).regex(/^[^*\x00-\x1f]+$/),
  defaultRole: safeRole.optional(), status: status.optional(), lockVersion: version.optional(),
}).strict();
const toggle = z.object({ id, status, lockVersion: version }).strict();

function normalize(type: string, value: string) {
  const clean = value.trim();
  switch (type) {
    case 'email': return clean.toLowerCase();
    case 'employee_no': return clean.toUpperCase();
    case 'department': return clean.replace(/\s+/g, ' ').toLowerCase();
    default: return clean;
  }
}

// Use the same server override and assembled organization as the sign-in plugin.
export function allowlistTable(
  runtimeConfig: { oidc?: { allowlistTable: string } } = loadRuntimeConfig(),
  override = process.env.NOCOBASE_OIDC_ALLOWLIST_TABLE,
) {
  const configured = runtimeConfig.oidc?.allowlistTable;
  if (configured && override != null && configured !== override) throw new McpError(503, 'Conflicting allowlist configuration');
  const name = configured ?? override ?? shellOrganization.oidc?.allowlistTable ?? 'rd_access_allowlist';
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name)) throw new McpError(503, 'Invalid allowlist configuration');
  return name;
}

const columns = 'id,identifier_type,identifier_value,default_role,status,lock_version';
function entry(row: Record<string, unknown>) {
  return {
    id: String(row.id), identifierType: String(row.identifier_type), identifierValue: String(row.identifier_value),
    defaultRole: String(row.default_role), status: String(row.status), lockVersion: Number(row.lock_version),
  };
}

export function dynamicAllowlist(db: McpDatabase) {
  const sql = (statement: string, bind: unknown[], transaction?: object) =>
    db.sequelize.query(statement, { type: 'SELECT', bind, transaction });

  async function read(transaction?: object) {
    const table = allowlistTable();
    const check = db.sequelize.getDialect() === 'postgres'
      ? 'SELECT to_regclass($1) AS present'
      : "SELECT name AS present FROM sqlite_master WHERE type='table' AND name=$1";
    const [found] = await sql(check, [db.sequelize.getDialect() === 'postgres' ? '"' + table + '"' : table], transaction);
    if (!found?.present) return null;
    if (transaction && db.sequelize.getDialect() === 'postgres') {
      await sql('LOCK TABLE "' + table + '" IN SHARE ROW EXCLUSIVE MODE', [], transaction);
    }
    const rows = await sql(`SELECT ${columns} FROM "${table}" ORDER BY id DESC`, [], transaction);
    return { table, entries: rows.map(entry) };
  }

  async function list(input: unknown) {
    const { identifierType, status, keyword, offset, limit } = query.parse(input);
    const data = await read();
    const filtered = (data?.entries ?? []).filter(row =>
      (!identifierType || identifierType === row.identifierType) && (!status || status === row.status) &&
      (!keyword || row.identifierValue.toLowerCase().includes(keyword.toLowerCase())));
    return { available: !!data, items: filtered.slice(offset, offset + limit), total: filtered.length };
  }

  async function save(input: unknown, toggleOnly: boolean, userId: string, transaction: object) {
    const change = toggleOnly ? toggle.parse(input) : update.parse(input);
    const data = await read(transaction);
    if (!data) throw new McpError(503, 'OIDC allowlist table is unavailable');
    const { table, entries } = data;
    const before = entries.find(row => row.id === change.id);
    if (change.id && !before) throw new McpError(404, 'Entry not found');
    if (before?.lockVersion !== change.lockVersion) throw new McpError(409, 'Allowlist changed');
    const details = 'identifierType' in change ? change : before!;
    const type = kind.parse(details.identifierType);
    const value = normalize(type, details.identifierValue);
    if (!value || value.includes('*') || (type === 'email' && !z.string().email().safeParse(value).success)) {
      throw new McpError(400, 'Invalid identifier');
    }
    const role = safeRole.parse(details.defaultRole ?? before?.defaultRole ?? 'rd_member');
    const state = status.parse(change.status ?? before?.status ?? 'active');
    if (entries.some(row => row.id !== change.id && (row.identifierValue === value ||
        (row.identifierType === type && normalize(type, row.identifierValue) === value)))) {
      throw new McpError(409, 'Duplicate identifier');
    }
    const values = [type, value, role, state, userId, new Date().toISOString()];
    const [row] = before
      ? await sql(`UPDATE "${table}" SET identifier_type=$1,identifier_value=$2,default_role=$3,status=$4,
          updated_by_user_id=$5,updated_at=$6,lock_version=lock_version+1
          WHERE id=$7 AND lock_version=$8 RETURNING ${columns}`, [...values, before.id, before.lockVersion], transaction)
      : await sql(`INSERT INTO "${table}"
          (identifier_type,identifier_value,default_role,status,updated_by_user_id,updated_at,created_at,lock_version)
          VALUES ($1,$2,$3,$4,$5,$6,$6,1) RETURNING ${columns}`, values, transaction);
    if (!row) throw new McpError(409, 'Allowlist changed');
    const after = entry(row);
    return { targetId: after.id, before: before ?? null, after, result: after };
  }

  return { list, save };
}
