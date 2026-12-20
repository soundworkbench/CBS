import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { guardAction, guardDecision, guardRequest } from '../shared/security-guard';
import { domain } from '../shared/notifications';
import type { GuardActor, GuardOptions, WatermarkPayload } from '../shared/server-registry';
import { page } from './admin-members';
import type { McpDatabase } from './mcp-keys';

export const GUARD_EVENTS = 'sw_security_guard_events';

export async function syncSecurityGuard(db: McpDatabase) {
  await db.getCollection(GUARD_EVENTS).model.sync({ force: false, alter: false });
  const sql = db.sequelize;
  if (sql.getDialect() === 'postgres') {
    await sql.query(`CREATE OR REPLACE FUNCTION sw_guard_reject_mutation() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Security events are append-only'; END; $$`);
    await sql.query(`DO $$ BEGIN
      CREATE TRIGGER sw_guard_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON sw_security_guard_events
      FOR EACH STATEMENT EXECUTE FUNCTION sw_guard_reject_mutation();
      EXCEPTION WHEN duplicate_object THEN NULL;
    END; $$`);
  } else if (sql.getDialect() === 'sqlite') {
    for (const op of ['UPDATE', 'DELETE']) {
      await sql.query(`CREATE TRIGGER IF NOT EXISTS sw_guard_no_${op} BEFORE ${op} ON sw_security_guard_events
        BEGIN SELECT RAISE(ABORT, 'Security events are append-only'); END`);
    }
    // REPLACE can bypass SQLite delete triggers when recursive triggers are disabled.
    await sql.query(`CREATE TRIGGER IF NOT EXISTS sw_guard_no_replace BEFORE INSERT ON sw_security_guard_events
      WHEN EXISTS (SELECT 1 FROM sw_security_guard_events WHERE id=NEW.id)
      BEGIN SELECT RAISE(ABORT, 'Security events are append-only'); END`);
  } else throw new Error('Unsupported security event database');
}

const listFilter = page.extend({
  domain: domain.optional(), actionType: guardAction.optional(), decision: guardDecision.optional(),
}).strict();
const columns = 'id,domain,action_type,resource_type,resource_id,actor_user_id,actor_roles,created_at,decision,reason_code,watermark_digest';
type Request = z.infer<typeof guardRequest>;

export function guardStore(db: McpDatabase) {
  const field = (name: string, type = 'string', allowNull = false) => ({ name, type, allowNull });
  db.collection({
    name: GUARD_EVENTS, tableName: GUARD_EVENTS, autoGenId: false, timestamps: false, createdAt: false, updatedAt: false,
    fields: [
      { ...field('id'), primaryKey: true }, field('domain'), field('action_type'), field('resource_type'),
      field('resource_id'), field('actor_user_id', 'string', true), field('actor_roles', 'json'),
      field('decision'), field('reason_code'), field('watermark_digest', 'string', true), field('created_at', 'date'),
    ],
    indexes: [
      { name: 'idx_sw_guard_actor_domain_action_decision_created',
        fields: ['actor_user_id', 'domain', 'action_type', 'decision', 'created_at'] },
      { name: 'sw_security_guard_events_created_at_id', fields: ['created_at', 'id'] },
      { name: 'sw_security_guard_events_decision_domain_created_at', fields: ['decision', 'domain', 'created_at'] },
    ],
  });
  const query = (sql: string, bind: unknown[], transaction?: object) =>
    db.sequelize.query(sql, { type: 'SELECT', bind, transaction });

  function values(request: Request, actor: GuardActor | null, now: Date) {
    return [randomUUID(), request.domain, request.actionType, request.resourceType, request.resourceId,
      actor?.userId ?? null, JSON.stringify(actor?.roles ?? []), now.toISOString()];
  }

  async function deny(request: Request, actor: GuardActor | null, reason: string) {
    await query(`INSERT INTO sw_security_guard_events (${columns})
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'deny',$9,NULL)`, [...values(request, actor, new Date()), reason]);
  }

  async function record(request: Request, actor: GuardActor, options: GuardOptions,
    watermarkFor: (now: Date) => WatermarkPayload) {
    const { exportLimit = 10, windowMs = 60_000 } = options;
    const exporting = request.actionType === 'export';
    async function append(tx?: object) {
      const now = new Date();
      const watermark = watermarkFor(now);
      const bind = [...values(request, actor, now), watermark.watermark_digest];
      if (!exporting) {
        await query(`INSERT INTO sw_security_guard_events (${columns})
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'allow','ALLOWED',$9)`, bind, tx);
        return watermark;
      }
      // SQLite serializes the count and append as one write statement, even for an empty window.
      const [row] = await query(`INSERT INTO sw_security_guard_events (${columns})
        SELECT $1,$2,$3,$4,$5,$6,$7,$8,
          CASE WHEN limited THEN 'rate_limited' ELSE 'allow' END,
          CASE WHEN limited THEN 'EXPORT_RATE_LIMITED' ELSE 'ALLOWED' END,
          CASE WHEN limited THEN NULL ELSE $9 END
        FROM (SELECT COUNT(*) >= $10 AS limited FROM sw_security_guard_events
          WHERE actor_user_id=$6 AND domain=$2 AND action_type='export' AND decision='allow' AND created_at>$11) quota
        RETURNING decision`, [...bind, exportLimit, new Date(now.getTime() - windowMs).toISOString()], tx);
      if (row?.decision === 'rate_limited') return null;
      if (row?.decision !== 'allow') throw new Error('Missing security decision');
      return watermark;
    }
    if (!exporting || db.sequelize.getDialect() === 'sqlite') return append();
    // Take the PostgreSQL lock before opening the statement snapshot across application processes.
    return db.sequelize.transaction(async tx => {
      await query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['guard:' + actor.userId + ':' + request.domain], tx);
      return append(tx);
    });
  }

  async function list(input: unknown) {
    const { limit, offset, domain, actionType, decision } = listFilter.parse(input);
    const bind: unknown[] = [];
    const filters = [];
    for (const [column, value] of Object.entries({ domain, action_type: actionType, decision })) {
      if (value) filters.push(column + '=$' + bind.push(value));
    }
    const where = filters.length ? 'WHERE ' + filters.join(' AND ') : '';
    const rows = await query(`SELECT ${columns} FROM sw_security_guard_events ${where}
      ORDER BY created_at DESC,id DESC LIMIT ${limit + 1} OFFSET ${offset}`, bind);
    const items = rows.slice(0, limit).map(row => ({
      id: row.id, domain: row.domain, actionType: row.action_type, resourceType: row.resource_type,
      resourceId: row.resource_id, actorUserId: row.actor_user_id,
      actorRoles: typeof row.actor_roles === 'string' ? JSON.parse(row.actor_roles) : row.actor_roles,
      decision: row.decision, reasonCode: row.reason_code, watermarkDigest: row.watermark_digest,
      createdAt: new Date(String(row.created_at)).toISOString(),
    }));
    return { items, hasMore: rows.length > limit };
  }

  async function summary() {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const rows = await query(`SELECT domain,decision,COUNT(*) AS total,
      SUM(CASE WHEN decision='rate_limited' AND created_at >= $1 THEN 1 ELSE 0 END) AS recent
      FROM sw_security_guard_events GROUP BY domain,decision ORDER BY domain`, [since]);
    const byDecision = { allow: 0, deny: 0, rate_limited: 0 };
    const blocks = new Map<string, number>();
    let recentRateLimited = 0;
    for (const row of rows) {
      const decision = guardDecision.parse(row.decision);
      const name = String(row.domain);
      byDecision[decision] += Number(row.total);
      if (decision !== 'allow') blocks.set(name, (blocks.get(name) ?? 0) + Number(row.total));
      recentRateLimited += Number(row.recent);
    }
    return { byDecision, blockedByDomain: Object.fromEntries(blocks), recentRateLimited, since };
  }
  return { deny, record, list, summary };
}
