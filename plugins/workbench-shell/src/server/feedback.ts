import { randomInt, randomUUID } from 'node:crypto';
import { FEEDBACK_CATEGORIES, FEEDBACK_STATUSES, type FeedbackItem, type FeedbackListSummary } from '../shared/feedback';
import { serverAttachments, serverMcpRegistry, serverNotifications, type McpToolActor } from '../shared/server-registry';
import { privileged } from './admin-members';
import { createInput, getInput, listInput, triageInput } from './feedback-input';
import type { Handler, HostApp } from './index';
import { MCP_DOMAIN_COVERAGE_MANIFEST } from './mcp-coverage';
import { safeError } from './mcp-gateway';
import { createMcpKeys, McpError, type McpDatabase } from './mcp-keys';
import { iso, json, type Row } from './notification-store';
import type { RoleState } from './roles';

export const FEEDBACK_COLLECTION = 'sw_feedback_items';

type FeedbackDatabase = McpDatabase & { on?(event: 'afterSync', listener: () => void): void };

// Some hosts sync the table without the unique index required by ON CONFLICT (code).
const codeIndexes = new WeakMap<McpDatabase, Promise<void>>();

async function ensureCodeUniqueIndex(db: McpDatabase) {
  if (db.sequelize.getDialect?.() !== 'postgres') return;
  const existing = codeIndexes.get(db);
  if (existing) return existing;

  const ready = db.sequelize.query(
    'CREATE UNIQUE INDEX IF NOT EXISTS sw_feedback_items_code_uidx ON sw_feedback_items (code)',
  ).then(() => undefined).catch(error => {
    codeIndexes.delete(db);
    throw error;
  });
  codeIndexes.set(db, ready);
  return ready;
}

function defineFeedback(db: McpDatabase) {
  const field = (name: string, type = 'string', allowNull = false) => ({ name, type, allowNull });
  db.collection({
    name: FEEDBACK_COLLECTION, tableName: FEEDBACK_COLLECTION, autoGenId: false,
    timestamps: false, createdAt: false, updatedAt: false,
    indexes: [
      { name: 'sw_feedback_items_code_uidx', fields: ['code'], unique: true },
      { name: 'sw_feedback_items_reporter_created_idx', fields: ['reporter_user_id', 'created_at'] },
      { name: 'sw_feedback_items_domain_status_idx', fields: ['domain_id', 'status', 'created_at'] },
      { name: 'sw_feedback_items_status_created_idx', fields: ['status', 'created_at'] },
    ],
    fields: [
      { ...field('id'), primaryKey: true }, { ...field('code'), unique: true },
      field('reporter_user_id'), field('reporter_roles_json', 'json'),
      field('domain_id'), field('category'), { ...field('status'), defaultValue: 'open' }, field('description', 'text'),
      field('context_json', 'json'), field('attachment_ids_json', 'json'), field('assignee_user_id', 'string', true),
      field('resolution_note', 'text', true), field('resolved_by', 'string', true), field('resolved_at', 'date', true),
      field('created_at', 'date'), field('updated_at', 'date'),
    ],
  });
}

const images = new Set(['image/png', 'image/jpeg', 'image/webp']);
const admin = (actor: McpToolActor) => actor.roles.some(privileged);
const denied = () => new McpError(403, 'Feedback access denied');
const conflict = () => new McpError(409, 'Feedback changed');
const optional = (value: unknown) => value == null ? null : String(value);

function item(row: Row): FeedbackItem {
  return {
    id: String(row.id), code: String(row.code), domainId: String(row.domain_id),
    reporterUserId: String(row.reporter_user_id), reporterRoles: json(row.reporter_roles_json),
    category: row.category as FeedbackItem['category'], status: row.status as FeedbackItem['status'],
    description: String(row.description), context: json(row.context_json), attachmentIds: json(row.attachment_ids_json),
    assigneeUserId: optional(row.assignee_user_id), resolutionNote: optional(row.resolution_note),
    resolvedBy: optional(row.resolved_by), resolvedAt: row.resolved_at == null ? null : iso(row.resolved_at),
    createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
  };
}

async function notify(app: HostApp, db: McpDatabase, feedback: FeedbackItem, eventType: 'reminder' | 'status_change') {
  const service = serverNotifications(app);
  const send = (recipientUserId: string) => service.send({
    domain: feedback.domainId, objectId: feedback.id, recipientUserId, eventType,
    dedupeKey: ['feedback', feedback.id, eventType, recipientUserId, feedback.updatedAt].join(':'),
    title: eventType === 'reminder' ? '新问题反馈 ' + feedback.code : '问题反馈状态更新 ' + feedback.code,
    summary: feedback.status,
  });
  if (eventType === 'status_change') return send(feedback.reporterUserId);

  const roles = ['root', feedback.domainId + '_admin'];
  if (feedback.domainId === 'rd') roles.push('plm_admin');
  const grants = await db.getRepository('rolesUsers').find({
    filter: { roleName: { $in: roles } }, fields: ['roleName', 'userId'], raw: true,
  });
  const recipients = new Set<string>();
  for (const grant of grants) {
    if (!roles.includes(grant.roleName) || !('userId' in grant)) continue;
    const id = String(grant.userId);
    if (/^[1-9]\d{0,18}$/.test(id) && id !== feedback.reporterUserId) recipients.add(id);
  }
  for (const id of recipients) {
    try { await send(id); } catch { /* Other recipients can still receive the reminder. */ }
  }
}

interface Identity { userId: string; state: RoleState }

export function registerFeedback(app: HostApp, db: FeedbackDatabase) {
  defineFeedback(db);
  db.on?.('afterSync', () => {
    void ensureCodeUniqueIndex(db).catch(() => {});
  });
  serverAttachments(app).registerDomain('feedback', {
    canAccess(actor, record) {
      if (!actor.userId || !actor.roles.length || record.entityType !== 'feedback_item') return false;
      if (actor.action === 'list' && !record.uploadedBy) return true;
      return images.has(record.mimeType ?? '') && (record.uploadedBy === actor.userId || actor.roles.some(privileged));
    },
  });

  const keys = createMcpKeys(db);
  const identity = ({ userId, state }: Identity, tx?: object) => keys.identity(userId, state, tx);
  const query = (statement: string, bind: unknown[], transaction?: object) =>
    db.sequelize.query(statement, { type: 'SELECT', bind, transaction });

  async function audit(actor: McpToolActor, before: FeedbackItem | null, after: FeedbackItem, tx: object) {
    const summary = ({ code, domainId, category, status, assigneeUserId, resolvedBy, resolvedAt }: FeedbackItem) =>
      JSON.stringify({ code, domainId, category, status, assigneeUserId, resolvedBy, resolvedAt });
    await query(`INSERT INTO sw_governance_audit_logs
      (actor_user_id,action,target_type,target_id,before_json,after_json,status,created_at)
      VALUES ($1,$2,'feedback_item',$3,$4,$5,'ok',$6)`,
    [actor.userId, before ? 'feedbackTriage' : 'feedbackCreate', after.id, before && summary(before),
      summary(after), after.updatedAt], tx);
  }

  async function create(input: unknown, caller: Identity) {
    await ensureCodeUniqueIndex(db);
    const feedback = await db.sequelize.transaction(async tx => {
      const actor = await identity(caller, tx);
      const data = createInput.parse(input);
      const lock = db.sequelize.getDialect?.() === 'postgres' ? ' FOR UPDATE' : '';
      for (const id of data.attachmentIds) {
        const [row] = await query(`SELECT mime_type FROM sw_attachments WHERE id=$1 AND uploaded_by=$2
          AND domain='feedback' AND entity_type='feedback_item' AND deleted_at IS NULL` + lock, [id, actor.userId], tx);
        if (!row || !images.has(String(row.mime_type))) throw denied();
      }

      const now = new Date().toISOString();
      const date = now.slice(0, 10).replaceAll('-', '');
      for (let attempt = 0; attempt < 4; attempt++) {
        const suffix = randomInt(36 ** 4).toString(36).padStart(4, '0').toUpperCase();
        const [row] = await query(`INSERT INTO sw_feedback_items
          (id,code,reporter_user_id,reporter_roles_json,domain_id,category,status,description,context_json,
           attachment_ids_json,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,'open',$7,$8,$9,$10,$10)
          ON CONFLICT (code) DO NOTHING RETURNING *`,
        [randomUUID(), `FB-${date}-${suffix}`, actor.userId, JSON.stringify(actor.roles), data.domainId, data.category,
          data.description, JSON.stringify(data.context), JSON.stringify(data.attachmentIds), now], tx);
        if (!row) continue;
        const created = item(row);
        await audit(actor, null, created, tx);
        return created;
      }
      throw new McpError(409, 'Feedback code unavailable');
    });
    await notify(app, db, feedback, 'reminder').catch(() => {});
    return feedback;
  }

  async function find(id: string, actor: McpToolActor, tx?: object) {
    const [row] = await query('SELECT * FROM sw_feedback_items WHERE id=$1', [id], tx);
    if (!row) throw new McpError(404, 'Feedback unavailable');
    if (String(row.reporter_user_id) !== actor.userId && !admin(actor)) throw denied();
    return item(row);
  }

  async function get(input: unknown, caller: Identity) {
    const actor = await identity(caller);
    return find(getInput.parse(input).id, actor);
  }

  async function triage(input: unknown, caller: Identity) {
    const { before, after } = await db.sequelize.transaction(async tx => {
      const actor = await identity(caller, tx);
      if (!admin(actor)) throw denied();
      const data = triageInput.parse(input);
      const before = await find(data.id, actor, tx);
      if (data.expectedUpdatedAt && before.updatedAt !== data.expectedUpdatedAt) throw conflict();
      if (data.assigneeUserId) await keys.identity(data.assigneeUserId, undefined, tx);
      const status = data.status ?? before.status;
      const finished = status === 'resolved' || status === 'closed';
      const now = new Date(Math.max(Date.now(), Date.parse(before.updatedAt) + 1)).toISOString();
      const [row] = await query(`UPDATE sw_feedback_items SET status=$1,resolution_note=$2,assignee_user_id=$3,
        resolved_by=$4,resolved_at=$5,updated_at=$6 WHERE id=$7 AND updated_at=$8 RETURNING *`,
      [status, data.resolutionNote === undefined ? before.resolutionNote : data.resolutionNote,
        data.assigneeUserId === undefined ? before.assigneeUserId : data.assigneeUserId,
        status === before.status ? before.resolvedBy : finished ? actor.userId : null,
        status === before.status ? before.resolvedAt : finished ? now : null, now, before.id, before.updatedAt], tx);
      if (!row) throw conflict();
      const after = item(row);
      await audit(actor, before, after, tx);
      return { before, after };
    });
    if (before.status !== after.status) await notify(app, db, after, 'status_change').catch(() => {});
    return after;
  }

  const list = (scope: 'mine' | 'admin' | 'mcp') => async (input: unknown, caller: Identity) => {
    const actor = await identity(caller);
    if (scope === 'admin' && !admin(actor)) throw denied();
    const { domainId, category, status, q, limit, offset } = listInput.parse(input);
    const values: unknown[] = [];
    const bind = (value: unknown) => '$' + values.push(value);
    const filters: string[] = [];
    if (scope === 'mine' || !admin(actor)) filters.push('reporter_user_id=' + bind(actor.userId));
    if (domainId) filters.push('domain_id=' + bind(domainId));
    if (category) filters.push('category=' + bind(category));
    if (q) {
      const pattern = bind('%' + q.replace(/[!%_]/g, '!$&') + '%');
      filters.push(`(LOWER(code) LIKE LOWER(${pattern}) ESCAPE '!' OR LOWER(description) LIKE LOWER(${pattern}) ESCAPE '!')`);
    }
    const where = () => filters.length ? ' WHERE ' + filters.join(' AND ') : '';
    // Status tabs count the same scoped search before applying the selected tab.
    const counts = await query('SELECT status, COUNT(*) AS total FROM sw_feedback_items' + where() + ' GROUP BY status', [...values]);
    const summary: FeedbackListSummary = { open: 0, in_progress: 0, resolved: 0, closed: 0 };
    for (const row of counts) summary[row.status as FeedbackItem['status']] = Number(row.total);
    const total = status ? summary[status] : Object.values(summary).reduce((sum, count) => sum + count, 0);
    if (status) filters.push('status=' + bind(status));
    const rows = await query(`SELECT * FROM sw_feedback_items${where()}
      ORDER BY created_at DESC,id DESC LIMIT ${bind(limit)} OFFSET ${bind(offset)}`, values);
    return { items: rows.map(item), summary, total, hasMore: offset + rows.length < total };
  };

  const [listName, getName, createName, triageName] = MCP_DOMAIN_COVERAGE_MANIFEST.domains.feedback;
  const schema = (properties: object, required: string[] = []) =>
    ({ type: 'object', properties, required, additionalProperties: false });
  const id = { type: 'string', format: 'uuid' };
  const domainId = { type: 'string' };
  const category = { type: 'string', enum: FEEDBACK_CATEGORIES };
  const status = { type: 'string', enum: FEEDBACK_STATUSES };
  const mcp = (actor: McpToolActor): Identity => ({
    userId: actor.userId, state: { currentRole: '__union__', currentRoles: actor.roles },
  });
  serverMcpRegistry(app).register({
    domainId: 'shell', namespacePrefixes: ['shell_feedback_'], canAccess: actor => actor.roles.length > 0,
    tools: [
      {
        name: listName, tier: 'read', description: 'List my feedback or all feedback for shell administrators',
        inputSchema: schema({ domainId, category, status, q: { type: 'string', maxLength: 100 },
          limit: { type: 'integer', minimum: 1, maximum: 50 }, offset: { type: 'integer', minimum: 0, maximum: 1000000 } }),
        execute: (args, { actor }) => list('mcp')(args, mcp(actor)),
      },
      {
        name: getName, tier: 'read', description: 'Read one accessible feedback item',
        inputSchema: schema({ id }, ['id']), execute: (args, { actor }) => get(args, mcp(actor)),
      },
      {
        name: createName, tier: 'controlled_write', description: 'Submit feedback for a workbench',
        inputSchema: schema({ domainId, category, description: { type: 'string', minLength: 1, maxLength: 4000 },
          context: { type: 'object', properties: {
            path: { type: 'string' }, workbenchTitle: { type: 'string' }, viewport: { type: ['object', 'string'] },
            theme: { type: 'string' }, userAgent: { type: 'string' }, recentErrors: { type: 'array', maxItems: 10 },
          }, additionalProperties: false },
          attachmentIds: { type: 'array', items: id, maxItems: 3, uniqueItems: true },
        }, ['domainId', 'category', 'description']),
        execute: (args, { actor }) => create(args, mcp(actor)),
      },
      {
        name: triageName, tier: 'controlled_write', canAccess: admin, description: 'Update feedback status, assignment or resolution',
        inputSchema: schema({ id, status, resolutionNote: { type: ['string', 'null'], maxLength: 4000 },
          assigneeUserId: { type: ['string', 'null'] }, expectedUpdatedAt: { type: 'string', format: 'date-time' } }, ['id']),
        execute: (args, { actor }) => triage(args, mcp(actor)),
      },
    ],
  });

  const action = (method: 'GET' | 'POST', run: (input: unknown, caller: Identity) => Promise<unknown>): Handler =>
    async (ctx, next) => {
      ctx.set('Cache-Control', 'no-store');
      ctx.withoutDataWrapping = true;
      const id = ctx.state?.currentUser?.id;
      if (!ctx.state || (typeof id !== 'string' && typeof id !== 'number')) return ctx.throw(401, 'Sign in to continue');
      if (ctx.request.method !== method) return ctx.throw(405, 'Method not allowed');
      const input = method === 'GET' ? ctx.query ?? {} : ctx.action?.params?.values ?? ctx.request.body;
      try {
        ctx.body = { data: await run(input, { userId: String(id), state: ctx.state }) };
      } catch (error) {
        const failure = safeError(error);
        return ctx.throw(failure.status, failure.message);
      }
      return next();
    };
  const actions = {
    feedbackCreate: action('POST', create), feedbackListMine: action('GET', list('mine')),
    feedbackList: action('GET', list('admin')), feedbackGet: action('GET', get), feedbackTriage: action('POST', triage),
  };
  app.acl.allow('workbenchShell', Object.keys(actions), 'loggedIn');
  return actions;
}
