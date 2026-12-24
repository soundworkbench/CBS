import { CrmDenied, type CrmActor } from './access';
import { TIMELINE_NOTE as NOTE } from './account-digest';
import { accountScope, type AccountStore } from './account-store';
import type { DealSettingsReader } from './deal-settings';
import { dealScope, type DealStore } from './deal-store';
import { eventKeyOf, LeadError, optionalId, optionalNote, requiredId, strictInput, type Input } from './lead-input';
import { Binds, hasManagementView, scopeFilter, type Row, type Tx } from './lead-store';

const LIMIT = 200;
const TIMELINE_RETRACT = 'crm.timeline.retract';
const RETRACT_WINDOW_MS = 30 * 60_000;

export interface TimelineEntry {
  eventKey: string;
  source: 'lead' | 'deal' | 'note';
  kind: string;
  dealId: string | null;
  actorId: string;
  actorName: string | null;
  at: string;
  note: string | null;
  retractable?: boolean;
}

const iso = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();
type NameReader = (ids: readonly (string | null | undefined)[]) => Promise<Map<string, string>>;

// One timeline per customer. Notes, lead events and deal changes stay where they are written and meet here by
// their event key, so an entry made on the deal shows on the customer and the other way round, once.
export function createTimelineActions(accounts: AccountStore, store: DealStore, settings: DealSettingsReader, clock: () => Date,
  names: NameReader = async () => new Map()) {
  const { run, transact, lock, audit } = accounts;

  function target(input: Input) {
    const accountId = optionalId(input, 'accountId');
    const dealId = optionalId(input, 'dealId');
    if (!accountId === !dealId) throw new LeadError(400, 'INVALID_ARGUMENTS');
    return { accountId, dealId };
  }

  // Files merged into this customer bring their notes along.
  const family = async (accountId: string, tx?: Tx) => (await run(
    'SELECT id FROM crm_accounts WHERE id = $1::bigint OR merged_into_id = $1::bigint', [accountId], tx)).map(row => String(row.id));

  return {
    async addTimelineNote(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['accountId', 'dealId', 'eventKey', 'note']);
      const { accountId, dealId } = target(input);
      const eventKey = eventKeyOf(input);
      const note = optionalNote(input, 'note');
      if (!note) throw new LeadError(400, 'NOTE_REQUIRED');
      const scoped = await settings.authorize(actor, 'deal.write');
      return transact(async tx => {
        const owner = dealId ? (await store.deal(scoped, dealId, tx)).accountId : (await accounts.account(scoped, accountId!, 'write', tx)).id;
        await lock('timeline:' + owner + ':' + eventKey, tx);
        const [known] = await run('SELECT after_json FROM sw_governance_audit_logs WHERE action = $1 ' +
          "AND target_type = 'crm_account' AND target_id = ANY($2::text[]) AND after_json->>'eventKey' = $3 LIMIT 1",
        [NOTE, await family(owner, tx), eventKey], tx);
        if (known) {
          if ((known.after_json as Row).note !== note) throw new LeadError(409, 'EVENT_KEY_CONFLICT');
          return { accountId: owner, eventKey, replayed: true };
        }
        const [event] = await run('SELECT e.id FROM crm_lead_events e JOIN crm_leads l ON l.id = e.lead_id ' +
          'WHERE e.event_key = $1 AND l.account_id = $2::bigint', [eventKey, owner], tx);
        if (event) return { accountId: owner, eventKey, replayed: true };
        const now = clock();
        await audit(actor, {
          action: NOTE, targetType: 'crm_account', targetId: owner, after: { eventKey, dealId, note },
        }, now, tx);
        await run('UPDATE crm_accounts SET last_follow_at = GREATEST(last_follow_at, $2::timestamptz) WHERE id = $1::bigint',
          [owner, now.toISOString()], tx);
        return { accountId: owner, eventKey, replayed: false };
      });
    },

    async timeline(actor: CrmActor, raw: unknown) {
      const { accountId, dealId } = target(strictInput(raw, ['accountId', 'dealId']));
      const scoped = await settings.authorize(actor, 'deal.read');
      const deal = dealId ? await store.deal(scoped, dealId) : undefined;
      const owner = deal ? deal.accountId : (await accounts.account(scoped, accountId!, 'read')).id;

      const visible = new Binds();
      const readable = await run('SELECT id FROM crm_accounts WHERE id = ' + visible.add(owner) + '::bigint AND ' +
        accountScope(scoped, 'read', visible), visible.values);
      const binds = new Binds();
      const deals = deal ? [deal.id] : (await run('SELECT id FROM crm_deals WHERE account_id = ' + binds.add(owner) + '::bigint AND ' +
        dealScope(scoped, binds), binds.values)).map(row => String(row.id));

      // A note on a deal needs that deal in scope. A note on the customer needs the customer.
      const accountFamily = await family(owner);
      const logs = await run('SELECT id, action, target_type, target_id, actor_user_id, after_json, created_at FROM sw_governance_audit_logs ' +
        "WHERE (target_type = 'crm_deal' AND target_id = ANY($1::text[]) AND action LIKE 'crm.deal.%') OR (action = $2 AND target_type = 'crm_account' " +
        "AND target_id = ANY($3::text[]) AND (after_json->>'dealId' = ANY($1::text[]) OR (after_json->>'dealId' IS NULL AND $4::boolean))) " +
        'ORDER BY created_at DESC, id DESC LIMIT ' + LIMIT, [deals, NOTE, accountFamily, readable.length > 0]);
      const retracts = await run("SELECT after_json->>'eventKey' AS event_key FROM sw_governance_audit_logs " +
        "WHERE action = $1 AND target_type = 'crm_account' AND target_id = ANY($2::text[])", [TIMELINE_RETRACT, accountFamily]);
      const retractedKeys = new Set(retracts.map(row => String(row.event_key ?? '')).filter(Boolean));
      const nowMs = clock().getTime();
      const leads = new Binds();
      const events = await run('SELECT id, event_key, kind, actor_id, created_at FROM crm_lead_events WHERE lead_id IN (SELECT id FROM crm_leads WHERE ' +
        'account_id = ' + leads.add(owner) + '::bigint AND deleted_at IS NULL AND ' + scopeFilter(scoped, hasManagementView(scoped) ? 'management' : 'personal', leads) +
        (deal ? ' AND id = ' + leads.add(deal.sourceLeadId) + '::bigint' : '') + ') ORDER BY created_at DESC, id DESC LIMIT ' + LIMIT, leads.values);

      const entries: TimelineEntry[] = [
        ...logs.map((row): TimelineEntry => {
          const after = (row.after_json ?? {}) as Row;
          const note = row.action === NOTE;
          const eventKey = typeof after.eventKey === 'string' ? after.eventKey : 'audit:' + String(row.id);
          const at = iso(row.created_at);
          const actorId = String(row.actor_user_id);
          const retractable = note && actorId === actor.id && (nowMs - Date.parse(at)) <= RETRACT_WINDOW_MS;
          return {
            eventKey, source: note ? 'note' : 'deal',
            kind: String(row.action).replace(/^crm\.(?:deal|timeline)\./, ''),
            dealId: note ? (after.dealId as string | null) ?? null : String(row.target_id),
            actorId, actorName: null, at, note: note ? String(after.note) : null,
            ...(retractable ? { retractable: true } : {}),
          };
        }).filter(entry => !(entry.source === 'note' && retractedKeys.has(entry.eventKey))),
        ...events.map((row): TimelineEntry => ({
          eventKey: String(row.event_key), source: 'lead', kind: String(row.kind), dealId: null,
          actorId: String(row.actor_id), actorName: null, at: iso(row.created_at), note: null,
        })),
      ];
      const seen = new Set<string>();
      const ordered = entries.sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : 0)
        .filter(entry => !seen.has(entry.eventKey) && !!seen.add(entry.eventKey)).slice(0, LIMIT);
      const actorNames = await names(ordered.map(entry => entry.actorId));
      const items = ordered.map(entry => ({
        ...entry, actorName: entry.actorId === '0' ? null : (actorNames.get(entry.actorId) ?? null),
      }));
      return { accountId: owner, dealId, items };
    },

    async retractTimelineNote(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['accountId', 'eventKey']);
      const accountId = requiredId(input, 'accountId');
      const eventKey = eventKeyOf(input);
      const scoped = await settings.authorize(actor, 'deal.write');
      return transact(async tx => {
        const owner = (await accounts.account(scoped, accountId, 'write', tx)).id;
        await lock('timeline:' + owner + ':' + eventKey, tx);
        const accountFamily = await family(owner, tx);
        const [noteRow] = await run('SELECT actor_user_id, created_at FROM sw_governance_audit_logs WHERE action = $1 ' +
          "AND target_type = 'crm_account' AND target_id = ANY($2::text[]) AND after_json->>'eventKey' = $3 LIMIT 1",
        [NOTE, accountFamily, eventKey], tx);
        if (!noteRow) throw new LeadError(409, 'NOTE_NOT_FOUND');
        if (String(noteRow.actor_user_id) !== actor.id) throw new CrmDenied('CRM_ACTION_DENIED');
        const [already] = await run('SELECT id FROM sw_governance_audit_logs WHERE action = $1 ' +
          "AND target_type = 'crm_account' AND target_id = ANY($2::text[]) AND after_json->>'eventKey' = $3 LIMIT 1",
        [TIMELINE_RETRACT, accountFamily, eventKey], tx);
        if (already) return { accountId: owner, eventKey, retracted: true, replayed: true };
        const now = clock();
        if (now.getTime() - new Date(String(noteRow.created_at)).getTime() > RETRACT_WINDOW_MS) {
          throw new LeadError(409, 'RETRACT_WINDOW_EXPIRED');
        }
        await audit(actor, {
          action: TIMELINE_RETRACT, targetType: 'crm_account', targetId: owner,
          after: { eventKey, retractedAt: now.toISOString() },
        }, now, tx);
        return { accountId: owner, eventKey, retracted: true, replayed: false };
      });
    },
  };
}
