import type { PartnerKind } from '../shared/account-domain';
import { CLOSED_STAGES } from '../shared/deal-domain';
import { CrmDenied, type CrmActor } from './access';
import type { DealSettingsReader } from './deal-settings';
import { dealScope } from './deal-store';
import { Binds, type LeadStore } from './lead-store';

export const TIMELINE_NOTE = 'crm.timeline.note';
// Follow-ups confirmed through the work partner. One that was taken back is gone everywhere.
export const PARTNER_EVENTS = ' FROM crm_wp_followup_drafts d JOIN crm_lead_events e ON e.wp_draft_id = d.draft_id ' +
  "WHERE e.wp_status = 'active' ";
const NOTE_LENGTH = 120;

export interface AccountDigest {
  // Null when the member may not read deals at all. The ledger count stays available in that case.
  openDeals: { count: number; amount: number } | null;
  lastNote: string | null;
  lastNoteBy: string | null;
  partnerKinds: PartnerKind[];
}

interface Followed {
  id: string;
  lastFollowAt: string | null;
}

// Sums up the open deals and the latest note behind each row of a page. Both obey the same rules as the deal
// list and the timeline, so nothing shows up here that the member could not open there.
export function createAccountDigest(run: LeadStore['run'], settings: Pick<DealSettingsReader, 'authorize'>,
  names: (ids: readonly string[]) => Promise<Map<string, string>>) {
  async function readable(actor: CrmActor): Promise<CrmActor | null> {
    try {
      return await settings.authorize(actor, 'deal.read');
    } catch (error) {
      if (error instanceof CrmDenied) return null;
      throw error;
    }
  }

  function openDeals(actor: CrmActor, ids: string[]) {
    const binds = new Binds();
    return run('SELECT account_id, count(*)::int AS total, sum(amount) AS amount FROM crm_deals WHERE account_id = ANY(' +
      binds.add(ids) + '::bigint[]) AND ' + dealScope(actor, binds) + ' AND stage <> ALL(' + binds.add(CLOSED_STAGES) +
      '::text[]) GROUP BY account_id', binds.values);
  }

  // A note stamps the customer with its own time. Looking that moment up spares a walk through the shared log.
  async function notes(actor: CrmActor, accounts: readonly Followed[]) {
    const followed = accounts.filter(account => account.lastFollowAt);
    if (!followed.length) return [];
    const binds = new Binds();
    const partner = new Binds();
    try {
      const logged = await run("SELECT DISTINCT ON (g.target_id) g.target_id, g.actor_user_id, g.after_json->>'note' AS note " +
        'FROM sw_governance_audit_logs g ' +
        'WHERE g.created_at = ANY(' + binds.add(followed.map(account => account.lastFollowAt)) + '::timestamptz[]) AND g.action = ' +
        binds.add(TIMELINE_NOTE) + " AND g.target_type = 'crm_account' AND g.target_id = ANY(" +
        binds.add(followed.map(account => account.id)) + "::text[]) AND (g.after_json->>'dealId' IS NULL OR " +
        "g.after_json->>'dealId' IN (SELECT crm_deals.id::text FROM crm_deals WHERE " + dealScope(actor, binds) + ')) ' +
        'ORDER BY g.target_id, g.created_at DESC, g.id DESC', binds.values);
      const confirmed = await run("SELECT d.account_id AS target_id, e.actor_id AS actor_user_id, e.payload->>'note' AS note" + PARTNER_EVENTS +
        'AND e.created_at = ANY(' + partner.add(followed.map(account => account.lastFollowAt)) + '::timestamptz[]) AND d.account_id = ANY(' +
        partner.add(followed.map(account => account.id)) + '::bigint[]) AND (d.deal_id IS NULL OR d.deal_id IN (SELECT crm_deals.id FROM crm_deals ' +
        'WHERE ' + dealScope(actor, partner) + ')) ORDER BY e.id', partner.values);
      return [...logged, ...confirmed];
    } catch {
      // The note only decorates the row. An unreachable log must not take the list down.
      return [];
    }
  }

  return async function digest<T extends Followed>(actor: CrmActor, accounts: readonly T[]): Promise<(T & AccountDigest)[]> {
    if (!accounts.length) return [];
    const ids = accounts.map(account => account.id);
    const reader = await readable(actor);
    const [deals, latest, links] = await Promise.all([
      reader ? openDeals(reader, ids) : [],
      reader ? notes(reader, accounts) : [],
      run('SELECT DISTINCT account_id, kind FROM crm_account_links WHERE account_id = ANY($1::bigint[]) ' +
        'ORDER BY account_id, kind DESC', [ids]),
    ]);
    const totals = new Map(deals.map(row => [String(row.account_id), { count: Number(row.total), amount: Number(row.amount) }]));
    const authors = await names(latest.map(row => String(row.actor_user_id)));
    const remarks = new Map(latest.map(row => [String(row.target_id), {
      text: String(row.note ?? '').replace(/\s+/g, ' ').trim().slice(0, NOTE_LENGTH), by: authors.get(String(row.actor_user_id)),
    }]));
    return accounts.map(account => ({
      ...account,
      openDeals: reader && (totals.get(account.id) ?? { count: 0, amount: 0 }),
      lastNote: remarks.get(account.id)?.text || null,
      lastNoteBy: remarks.get(account.id)?.by ?? null,
      partnerKinds: links.filter(row => String(row.account_id) === account.id).map(row => row.kind as PartnerKind),
    }));
  };
}
