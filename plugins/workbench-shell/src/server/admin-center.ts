import { z } from 'zod';
import { isBusinessDomain } from '../shared/catalog';
import { serverMcpRegistry, serverWorkbenchRegistry, type McpToolActor, type McpToolDefinition } from '../shared/server-registry';
import { adminDrift, EXCEPTIONS, registerRoleExceptions } from './admin-drift';
import { dynamicAllowlist } from './admin-allowlist';
import { memberDirectory, page, privileged } from './admin-members';
import { platformOverview } from './admin-platform';
import type { Handler, HostApp } from './index';
import { safeError } from './mcp-gateway';
import { createMcpKeys, McpError, type McpDatabase } from './mcp-keys';

export const GOVERNANCE = 'sw_governance_audit_logs';

export async function syncGovernance(db: McpDatabase) {
  await db.getCollection(GOVERNANCE).model.sync({ force: false, alter: false });
  await db.getCollection(EXCEPTIONS).model.sync({ force: false, alter: false });
  const sql = db.sequelize;
  if (sql.getDialect() === 'postgres') {
    await sql.query(`CREATE OR REPLACE FUNCTION sw_governance_reject_mutation() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Governance audit is append-only'; END; $$`);
    await sql.query(`DO $$ BEGIN
      CREATE TRIGGER sw_governance_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON sw_governance_audit_logs
      FOR EACH STATEMENT EXECUTE FUNCTION sw_governance_reject_mutation();
      EXCEPTION WHEN duplicate_object THEN NULL;
    END; $$`);
  } else if (sql.getDialect() === 'sqlite') {
    for (const op of ['UPDATE', 'DELETE']) {
      await sql.query(`CREATE TRIGGER IF NOT EXISTS sw_governance_no_${op} BEFORE ${op} ON sw_governance_audit_logs
        BEGIN SELECT RAISE(ABORT, 'Governance audit is append-only'); END`);
    }
  } else throw new Error('Unsupported governance audit database');
}

const auditQuery = page.extend({
  category: z.enum(['governance', 'mcp']).optional(), status: z.enum(['ok', 'denied', 'error']).optional(),
}).strict();
const stream = `SELECT 'governance' AS category,id,actor_user_id,action,target_type,target_id,status,created_at,
    before_json,after_json FROM sw_governance_audit_logs
  UNION ALL SELECT 'mcp',id,user_id,tool_name,target_entity,target_id,status,created_at,NULL,NULL FROM sw_mcp_audit_logs`;
const empty = z.object({}).strict();
const canAccess = (actor: McpToolActor) => actor.roles.some(privileged);
const writes = new Set(['adminSetMemberRoles', 'adminUpsertAllowlist', 'adminToggleAllowlist',
  'adminUpsertRoleException', 'adminRevokeRoleException']);
const pagination = { limit: { type: 'integer', minimum: 1, maximum: 200 }, offset: { type: 'integer', minimum: 0 },
  keyword: { type: 'string' } };

export function registerAdminCenter(app: HostApp, db: McpDatabase) {
  db.collection({
    name: GOVERNANCE, tableName: GOVERNANCE, timestamps: false, autoGenId: false, createdAt: false, updatedAt: false,
    indexes: [
      { name: 'sw_governance_audit_logs_created_at', fields: ['created_at'] },
      { name: 'sw_governance_audit_logs_status_created_at', fields: ['status', 'created_at'] },
    ],
    fields: [
      { name: 'id', type: 'integer', primaryKey: true, autoIncrement: true, allowNull: false },
      { name: 'actor_user_id', type: 'bigInt', allowNull: false },
      ...['action', 'target_type', 'target_id', 'status'].map(name => ({ name, type: 'string', allowNull: false })),
      ...['before_json', 'after_json'].map(name => ({ name, type: 'json', allowNull: true })),
      { name: 'created_at', type: 'date', allowNull: false },
    ],
  });
  registerRoleExceptions(db);
  const registry = serverMcpRegistry(app);
  const domains = serverWorkbenchRegistry(app);
  const members = memberDirectory(db, domains);
  const drift = adminDrift(db, members);
  const allowlist = dynamicAllowlist(db);
  const keys = createMcpKeys(db);
  function platform(input: unknown) {
    empty.parse(input);
    return platformOverview(app, db, domains);
  }
  const sql = (statement: string, bind: unknown[], transaction?: object) =>
    db.sequelize.query(statement, { type: 'SELECT', bind, transaction });

  async function audit(userId: string, action: string, status: string, tx: object,
    change?: { targetId: string; before: unknown; after: unknown }) {
    const type = action.includes('RoleException') ? 'role_exception' : action.includes('Allowlist') ? 'allowlist' : action.includes('Member') ? 'member' : 'shell';
    await sql(`INSERT INTO sw_governance_audit_logs
      (actor_user_id,action,target_type,target_id,before_json,after_json,status,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [
      userId, action, type, change?.targetId ?? '', JSON.stringify(change?.before ?? null),
      JSON.stringify(change?.after ?? null), status, new Date().toISOString(),
    ], tx);
  }

  async function posture(actor: McpToolActor) {
    const [activeMembers, allowed, team, counts] = await Promise.all([
      members.activeCount(), allowlist.list({ status: 'active', limit: 1 }), keys.list(actor, { scope: 'team', limit: 1 }),
      sql(`SELECT COUNT(*) AS total FROM (${stream}) AS logs WHERE created_at >= $1 AND status IN ('denied','error')`,
        [new Date(Date.now() - 86_400_000).toISOString()]),
    ]);
    return {
      activeMembers, activeAllowlist: allowed.total, allowlistAvailable: allowed.available, activeMcpKeys: team.activeCount,
      incidents24h: Number(counts[0]!.total), registeredDomains: domains.getSnapshot().filter(isBusinessDomain).length,
      mcpTools: registry.countTools(),
    };
  }

  async function overview(actor: McpToolActor, input: unknown) {
    const { category, status, limit, offset } = auditQuery.parse(input);
    const bind: string[] = [];
    const filters = Object.entries({ category, status }).flatMap(([key, value]) => value ? [key + '=$' + bind.push(value)] : []);
    const from = `FROM (${stream}) AS logs` + (filters.length ? ' WHERE ' + filters.join(' AND ') : '');
    const [metrics, [count], items] = await Promise.all([
      posture(actor), sql('SELECT COUNT(*) AS total ' + from, bind),
      sql(`SELECT * ${from} ORDER BY created_at DESC,category,id DESC LIMIT ${limit} OFFSET ${offset}`, bind),
    ]);
    return { metrics, items, total: Number(count!.total) };
  }

  function tool(name: string, description: string, properties: object,
    run: (input: unknown, actor: McpToolActor) => Promise<unknown>): McpToolDefinition {
    return {
      name, description, tier: 'read', inputSchema: { type: 'object', properties, additionalProperties: false },
      async execute(input, { actor }) {
        if (!canAccess(actor)) throw new McpError(403, 'Administrator required');
        const current = await keys.identity(actor.userId);
        if (!canAccess(current)) throw new McpError(403, 'Administrator required');
        return run(input, current);
      },
    };
  }
  registry.register({
    domainId: 'shell', namespacePrefixes: ['shell_'], canAccess,
    tools: [
      tool('shell_admin_posture', 'Read security metrics', {}, (input, actor) => {
        empty.parse(input);
        return posture(actor);
      }),
      tool('shell_list_members', 'Read member roles and domains',
        { ...pagination, role: { type: 'string' }, domain: { type: 'string' }, withoutRoles: { type: 'boolean' } }, members.listMembers),
      tool('shell_list_allowlist', 'Read OIDC allowlist entries',
        { ...pagination, identifierType: { type: 'string' }, status: { enum: ['active', 'disabled'] } }, allowlist.list),
      tool('shell_platform_overview', 'Read NocoBase plugins, tables and platform capabilities', {}, platform),
      tool('shell_drift_audit', 'Read masked role drift and active exceptions', {}, drift.audit),
    ],
  });

  const action = (name: string): Handler => async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    ctx.withoutDataWrapping = true;
    const state = ctx.state;
    const userId = String(state?.currentUser?.id ?? '');
    if (!state || !/^[1-9]\d{0,18}$/.test(userId)) return ctx.throw(401, 'Sign in to continue');
    const write = writes.has(name);
    const run = async (tx?: object) => {
      const actor = await keys.identity(userId, state, tx);
      if (!canAccess(actor)) throw new McpError(403, 'Administrator required');
      if (ctx.request.method !== (write ? 'POST' : 'GET')) throw new McpError(405, 'Method not allowed');
      const query = ctx.query ?? {};
      switch (name) {
        case 'adminListRoles': empty.parse(query); return members.listRoles();
        case 'adminListMembers': return members.listMembers(query);
        case 'adminListAllowlist': return allowlist.list(query);
        case 'adminAuditOverview': return overview(actor, query);
        case 'adminDriftAudit': return drift.audit(query);
        case 'adminPlatformOverview': return platform(query);
      }
      if (!tx || !write) throw new McpError(405, 'Method not allowed');
      const input = ctx.action?.params?.values ?? ctx.request.body;
      const change = name === 'adminSetMemberRoles'
        ? await members.setRoles(actor, input, tx)
        : name.endsWith('RoleException')
          ? await drift.save(actor, input, name === 'adminRevokeRoleException', tx)
          : await allowlist.save(input, name === 'adminToggleAllowlist', userId, tx);
      await audit(userId, name, 'ok', tx, change);
      return change.result;
    };
    try {
      ctx.body = { data: write ? await db.sequelize.transaction(run) : await run() };
    } catch (error) {
      const failure = safeError(error);
      await db.sequelize.transaction(tx => audit(userId, name, failure.status >= 500 ? 'error' : 'denied', tx));
      return ctx.throw(failure.status, failure.message);
    }
    return next();
  };
  const names = ['adminListRoles', 'adminListMembers', 'adminSetMemberRoles', 'adminListAllowlist',
    'adminUpsertAllowlist', 'adminToggleAllowlist', 'adminAuditOverview', 'adminPlatformOverview',
    'adminDriftAudit', 'adminUpsertRoleException', 'adminRevokeRoleException'];
  app.acl.allow('workbenchShell', names, 'loggedIn');
  return Object.fromEntries(names.map(name => [name, action(name)]));
}
