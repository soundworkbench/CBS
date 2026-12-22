import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { approval, domain, notification, reminder, userId } from '../shared/notifications';
import { notificationBindings, type ShellSessionContext, type DeliveryReceipt, type NotificationInput,
  type NotificationMessage } from '../shared/server-registry';
import { privileged } from './admin-members';
import { McpError, type McpDatabase } from './mcp-keys';
import { channelIdentities } from './notification-identities';
import { conflict, denied, iso, json, type notificationStore, type Row } from './notification-store';

const cooldownMs = 5 * 60_000;
const maxFailures = 6;

export class DeliveryError extends Error {
  constructor(readonly sanitizedCode: string, readonly permanent = false) {
    super('Delivery failed');
    if (!/^feishu_(?:auth_)?(?:[1-9]\d{0,7}|failed)$/.test(sanitizedCode)) throw new Error('Invalid delivery code');
    Object.freeze(this);
  }
}

function message(row: Row): NotificationMessage {
  return {
    id: String(row.id), channel: String(row.channel), domain: String(row.domain), objectId: String(row.object_id),
    recipientUserId: String(row.recipient_user_id), effectiveRecipientUserId: String(row.effective_recipient_user_id),
    eventType: row.event_type as NotificationInput['eventType'], dedupeKey: String(row.dedupe_key),
    title: String(row.title), summary: String(row.summary), actionUrl: row.action_url ? String(row.action_url) : undefined,
    payload: json(row.payload_json),
  };
}

function receipt(row: Row): DeliveryReceipt {
  return { id: String(row.id), status: row.status as DeliveryReceipt['status'], retryCount: Number(row.retry_count) };
}

export function deliveryService(app: { resourceManager: object }, db: McpDatabase, store: ReturnType<typeof notificationStore>) {
  const { query, identity, audit, resolve, isPostgres } = store;
  const bindings = notificationBindings(app);
  const due = `status IN ('queued','failed') AND next_attempt_at<=$1`;

  // Lease a row before calling an external adapter. Adapters use the stable dedupe key on crash recovery.
  async function dispatch(row: Row) {
    const claim = randomUUID();
    const now = Date.now();
    const [claimed] = await query(`UPDATE sw_notification_deliveries SET claim_id=$2,next_attempt_at=$3,status='queued'
      WHERE id=$4 AND ${due} RETURNING *`, [new Date(now).toISOString(), claim, new Date(now + 60_000).toISOString(), row.id]);
    if (!claimed) {
      const [current] = await query('SELECT * FROM sw_notification_deliveries WHERE id=$1', [row.id]);
      return { claimed: false, result: receipt(current!) };
    }
    const data = message(claimed);
    const adapter = bindings.channels.get(data.channel);
    let status = 'suppressed';
    let failures = Number(claimed.retry_count);
    let next: string | null = null;
    let errorMessage: string | null = null;
    if (adapter) {
      try {
        await identity(data.effectiveRecipientUserId);
        const effective = ['approval_request', 'reminder'].includes(data.eventType)
          ? await resolve(data.recipientUserId, data.domain, new Date().toISOString()) : data.recipientUserId;
        if (effective === data.effectiveRecipientUserId) {
          const result = await adapter(Object.freeze(data));
          status = result === 'suppressed' ? 'suppressed' : 'sent';
        }
      } catch (error) {
        status = 'failed';
        failures++;
        const failure = error instanceof DeliveryError ? error : undefined;
        errorMessage = failure ? `Delivery failed (${failure.sanitizedCode})` : 'Delivery failed';
        if (failure?.permanent !== true && failures < maxFailures) {
          next = new Date(Date.now() + 30_000 * 2 ** (failures - 1)).toISOString();
        }
      }
    }
    const entry = store.dispatchAudits.get(data);
    async function finish(tx?: object) {
      const [updated] = await query(`UPDATE sw_notification_deliveries SET status=$1,retry_count=$2,sent_at=$3,
        next_attempt_at=$4,error_message=$5,claim_id=NULL WHERE id=$6 AND claim_id=$7 RETURNING *`,
      [status, failures, status === 'sent' ? new Date().toISOString() : null, next, errorMessage, row.id, claim], tx);
      if (!updated) throw conflict();
      if (entry && tx) await audit('0', entry.action, data.id, entry.details, tx);
      return receipt(updated);
    }
    const result = entry ? await db.sequelize.transaction(finish) : await finish();
    return { claimed: true, result };
  }

  // Both entry points share this app's lock. Row leases still arbitrate across processes.
  let running = false;
  async function dispatchDue(limit: number) {
    const size = z.number().int().min(1).max(200).parse(limit);
    if (running) return;
    running = true;
    try {
      const now = Date.now();
      const rows = await query(`SELECT * FROM sw_notification_deliveries WHERE ${due} ORDER BY next_attempt_at,id LIMIT $2`,
        [new Date(now).toISOString(), size]);
      const oldestDue = rows[0] ? Date.parse(iso(rows[0].next_attempt_at)) : now;
      const oldestDueAgeSeconds = Math.max(0, Math.floor((now - oldestDue) / 1000));
      const summary = { processed: 0, sent: 0, failed: 0, suppressed: 0, oldestDueAgeSeconds };
      const receipts: DeliveryReceipt[] = [];
      for (const row of rows) {
        const { claimed, result } = await dispatch(row);
        receipts.push(result);
        if (!claimed) continue;
        summary.processed++;
        if (result.status !== 'queued') summary[result.status]++;
      }
      return { receipts, summary };
    } finally {
      running = false;
    }
  }

  async function enqueue(input: z.infer<typeof notification>, ctx?: ShellSessionContext) {
    const row = await db.sequelize.transaction(async tx => {
      const actor = ctx ? await identity(userId.parse(ctx.state?.currentUser?.id), ctx.state, tx) : undefined;
      const { channel, domain, recipientUserId, objectId, eventType, dedupeKey } = input;
      const isReminder = eventType === 'reminder';
      const now = new Date().toISOString();
      const effective = isReminder || eventType === 'approval_request' ? await resolve(recipientUserId, domain, now, tx)
        : recipientUserId;
      if (actor) {
        const policy = bindings.policies.get(domain);
        const allowed = policy?.canRemind
          ? await policy.canRemind(actor, Object.freeze(input), effective, tx)
          : actor.roles.some(privileged) || (actor.userId === recipientUserId && actor.userId === effective);
        if (allowed !== true) throw denied();
      }
      // Lock the recipient even when different senders target the same delegated object.
      if (isReminder && isPostgres()) await query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        JSON.stringify([domain, objectId, effective]),
      ], tx);
      await identity(recipientUserId, undefined, tx);
      if (effective !== recipientUserId) await identity(effective, undefined, tx);
      const source = actor?.userId ?? 'system';
      async function duplicate() {
        const [existing] = await query('SELECT * FROM sw_notification_deliveries WHERE dedupe_key=$1', [dedupeKey], tx);
        if (existing && (existing.actor_user_id !== source || existing.domain !== domain ||
          existing.recipient_user_id !== recipientUserId || existing.object_id !== objectId ||
          existing.channel !== channel || existing.event_type !== eventType)) throw conflict();
        return existing;
      }
      const existing = await duplicate();
      if (existing) return existing;
      if (isReminder) {
        const [recent] = await query(`SELECT id FROM sw_notification_deliveries WHERE effective_recipient_user_id=$1
          AND domain=$2 AND object_id=$3 AND event_type='reminder' AND created_at>$4 LIMIT 1`,
        [effective, domain, objectId, new Date(Date.now() - cooldownMs).toISOString()], tx);
        if (recent) throw new McpError(409, 'Reminder cooldown active');
      }
      const id = randomUUID();
      const status = channel === 'inbox' ? 'sent' : bindings.channels.has(channel) ? 'queued' : 'suppressed';
      const [inserted] = await query(`INSERT INTO sw_notification_deliveries
        (id,dedupe_key,channel,domain,event_type,object_id,actor_user_id,recipient_user_id,effective_recipient_user_id,
        title,summary,action_url,payload_json,status,retry_count,created_at,sent_at,next_attempt_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,0,$15,$16,$17)
        ON CONFLICT (dedupe_key) DO NOTHING RETURNING *`,
      [id, dedupeKey, channel, domain, eventType, objectId, source, recipientUserId, effective, input.title,
        input.summary, input.actionUrl ?? null, JSON.stringify(input.payload ?? {}), status, now,
        status === 'sent' ? now : null, status === 'queued' ? now : null], tx);
      if (!inserted) return (await duplicate())!;
      if (isReminder) await audit(actor?.userId ?? '0', 'notificationsRemind', id,
        { domain, objectId, recipientUserId, effectiveRecipientUserId: effective, channel, status }, tx);
      return inserted;
    });
    return row.status === 'queued' ? (await dispatch(row)).result : receipt(row);
  }

  async function handleApproval(ctx: ShellSessionContext, input: unknown) {
    const { id, decision } = approval.parse(input);
    await db.sequelize.transaction(async tx => {
      const actor = await identity(String(ctx.state?.currentUser?.id ?? ''), ctx.state, tx);
      const [row] = await query(`SELECT * FROM sw_notification_deliveries WHERE id=$1 AND event_type='approval_request'
        AND status='sent' AND effective_recipient_user_id=$2`, [id, actor.userId], tx);
      if (!row) throw denied();
      const data = message(row);
      const policy = bindings.policies.get(data.domain);
      if (!policy?.decide || await resolve(data.recipientUserId, data.domain, new Date().toISOString(), tx) !== actor.userId) {
        throw denied();
      }
      const [updated] = await query(`UPDATE sw_notification_deliveries SET decision=$1
        WHERE id=$2 AND decision IS NULL RETURNING id`, [decision, id], tx);
      if (!updated) throw conflict();
      if (await policy.decide(actor, Object.freeze(data), decision, tx) !== true) throw denied();
      await audit(actor.userId, 'notificationsApproval', id, { decision, domain: data.domain, objectId: data.objectId }, tx);
    });
  }

  bindings.service = {
    ...channelIdentities(db, store),
    resolveEffectiveApprover: (owner, scope, at = Date.now()) =>
      resolve(userId.parse(owner), domain.parse(scope), new Date(at).toISOString()),
    send: input => enqueue(notification.parse(input)),
    async dispatchDue(limit = 50) {
      return (await dispatchDue(limit))?.receipts ?? [];
    },
    handleApproval,
  };
  return {
    dispatchDue,
    remind: (ctx: ShellSessionContext, input: unknown) => enqueue({ ...reminder.parse(input), eventType: 'reminder' }, ctx),
  };
}
