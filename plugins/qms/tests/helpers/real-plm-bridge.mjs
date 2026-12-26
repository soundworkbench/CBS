import { PGlite } from '@electric-sql/pglite';
import { expect } from 'vitest';
import { createQmsBridgeActions } from '../../../plm/src/server/qms-bridge/actions.ts';
import { ensureQmsBridgeSchema } from '../../../plm/src/server/qms-bridge/schema.ts';
import { getWhereUsed, listEcns, PlmServiceError } from '../../../plm/src/server/plm-service.ts';
import { requireBomRead } from '../../../plm/src/server/plm-access.ts';
import { buildAllQmsDdlStatements } from '../../src/server/access-control';
import { createQmsActions } from '../../src/server/actions';
import { hostPlmBridge } from '../../src/server/plm-bridge';

function connection(pg) {
  return {
    async query(sql, { bind = [], transaction = pg } = {}) {
      const result = await transaction.query(sql, bind);
      return [result.rows, result];
    },
    transaction: run => pg.transaction(run),
  };
}

// Keep the host collection shim small. ECR changes and both PLM audits use the
// transaction supplied by the real action. No idempotency logic lives here.
function collection(pg, name) {
  return {
    async findAll({ where = {}, transaction = pg } = {}) {
      const result = await transaction.query(
        'SELECT data FROM host_records WHERE collection=$1 AND data @> $2::jsonb ORDER BY id',
        [name, JSON.stringify(where)]);
      return result.rows.map(row => row.data);
    },
    async findOne(options) {
      return (await this.findAll(options))[0] ?? null;
    },
    async create(data, { transaction = pg } = {}) {
      await transaction.query('INSERT INTO host_records(collection,data) VALUES ($1,$2::jsonb)',
        [name, JSON.stringify(data)]);
      return data;
    },
    async update(changes, { where, transaction }) {
      const result = await transaction.query(
        'UPDATE host_records SET data=data || $1::jsonb WHERE collection=$2 AND data @> $3::jsonb',
        [JSON.stringify(changes), name, JSON.stringify(where)]);
      return [result.affectedRows];
    },
  };
}

export function createHost() {
  // PGlite has one connection. The nested PLM transaction must commit even
  // when the calling QMS transaction rolls back.
  const pg = new PGlite();
  const plm = new PGlite();
  const sessions = { 1: 'qms_admin', 2: 'qms_qe', 3: 'qms_admin', 4: 'qms_doc_ctrl', 5: 'qms_viewer' };
  const grants = { ...sessions };
  const parts = [];
  const ecns = [];
  const models = {
    rolesUsers: {
      async findAll({ where }) {
        const roleName = grants[where.userId ?? where.user_id];
        return roleName ? [{ roleName }] : [];
      },
    },
    rd_plm_parts: {
      async findAll({ where } = {}) {
        return parts.filter(part => !where?.sap_code || [where.sap_code].flat().includes(part.sap_code));
      },
    },
    rd_plm_ecns: { findAll: async () => ecns },
    rd_plm_bom_rows: { findAll: async () => [] },
    rd_plm_cad_files: { findAll: async () => [] },
    rd_plm_ecrs: collection(plm, 'rd_plm_ecrs'),
    rd_workbox_audit_logs: collection(plm, 'rd_workbox_audit_logs'),
    rd_access_audit_logs: collection(plm, 'rd_access_audit_logs'),
  };
  const getCollection = name => models[name] && { model: models[name] };
  const db = { getCollection, sequelize: connection(pg) };
  const plmDb = { getCollection, sequelize: connection(plm) };
  const handlers = {
    ...createQmsBridgeActions(plmDb),
    async plmEcns(ctx) {
      ctx.body = { data: await listEcns(plmDb, { q: ctx.request.query.q }) };
    },
    async plmWhereUsed(ctx) {
      try {
        await requireBomRead(ctx, plmDb);
        ctx.body = { data: await getWhereUsed(plmDb, ctx.request.query.sap) };
      } catch (error) {
        if (!(error instanceof PlmServiceError)) throw error;
        ctx.status = error.status;
        ctx.body = { error: { code: error.code } };
      }
    },
  };
  const calls = [];
  function resource(resourceName = 'plmWorkbench') {
    return { resourceManager: {
      isDefined: name => name === resourceName,
      getAction(name, action) {
        if (name !== resourceName || !handlers[action]) return undefined;
        return { clone: () => ({
          mergeParams(values) { this.params = { ...values }; },
          setContext(ctx) { this.ctx = ctx; },
          async execute(ctx, next) {
            await handlers[action](ctx, next);
            calls.push({ resource: name, action, status: ctx.status, body: ctx.body });
          },
        }) };
      },
    } };
  }
  function context(id) {
    const currentRole = sessions[id];
    const currentUser = { id, displayName: '操作员' + id, roles: [currentRole] };
    return { state: { currentUser, currentRole }, status: 0, body: undefined };
  }
  const app = resource();
  const actions = createQmsActions(db, ctx => hostPlmBridge(app, ctx));
  async function invoke(name, params, user = 1, api = actions) {
    const read = /^(get|list|lookup|verifyDecisionProof)/.test(name);
    const ctx = {
      ...context(user), action: { resourceName: 'qmsWorkbench', actionName: name },
      request: read ? { method: 'GET', query: params } : { method: 'POST', body: params },
    };
    await api[name](ctx, async () => {});
    expect(ctx.withoutDataWrapping).toBe(true);
    return { status: ctx.status, body: ctx.body };
  }
  async function call(name, params, status = 200, user = 1, api = actions) {
    const response = await invoke(name, params, user, api);
    expect(response.status, name + ' ' + JSON.stringify(response.body)).toBe(status);
    return response.body;
  }
  return {
    pg, plm, db, grants, parts, ecns, calls, actions, invoke, call, resource,
    bridge: (user = 1) => hostPlmBridge(app, context(user)),
    async start() {
      await pg.exec(buildAllQmsDdlStatements().join(';\n'));
      await plm.exec(`CREATE TABLE rd_plm_quality_issues(id bigserial PRIMARY KEY);
        CREATE TABLE host_records(id bigserial PRIMARY KEY, collection text, data jsonb)`);
      await ensureQmsBridgeSchema(plmDb);
    },
    async close() { await Promise.all([pg.close(), plm.close()]); },
  };
}
