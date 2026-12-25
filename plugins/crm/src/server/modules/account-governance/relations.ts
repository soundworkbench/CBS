import { CrmDenied, type CrmActor } from '../../access';
import type { Account, AccountStore } from '../../account-store';
import { LeadError } from '../../lead-input';
import { Binds, hasManagementView, scopeFilter, type Row, type Tx } from '../../lead-store';
import { decisionChart } from './contacts';
import { independentScope } from './policy';
import type { Team } from './team';

export function conflict(code: string): never {
  throw new LeadError(409, code);
}

const normalized = (raw: unknown) => String(raw ?? '').normalize('NFKC').replace(/\s/g, '').toLowerCase();

export function requireIdentity(source: Account, target: Account, verified: boolean) {
  if (source.mergedIntoId || target.mergedIntoId || source.status === 'merged' || target.status !== 'active') conflict('ACCOUNT_MERGED');
  if (source.entityIsolated || target.entityIsolated ||
    [source, target].some(item => item.ownershipType === 'joint_venture' || item.ownershipType === 'university_research')) {
    conflict('ENTITY_ISOLATED');
  }
  if (source.region !== target.region || source.productLine !== target.productLine) conflict('SCOPE_MISMATCH');
  if (source.erpBpCode && target.erpBpCode && source.erpBpCode !== target.erpBpCode) conflict('ERP_CODE_MISMATCH');
  if (source.creditCode && target.creditCode && source.creditCode !== target.creditCode) conflict('CREDIT_CODE_MISMATCH');
  if (!normalized(source.legalEntityName) || normalized(source.legalEntityName) !== normalized(target.legalEntityName)) {
    conflict('LEGAL_ENTITY_MISMATCH');
  }
  if (source.ownershipType !== 'wholly_owned' || target.ownershipType !== 'wholly_owned' ||
    !source.parentGroupId || source.parentGroupId !== target.parentGroupId) conflict('NO_EQUITY_RELATION');
  const code = source.creditCode?.trim();
  if (!verified && (!code || !/^[0-9A-HJ-NP-RTUW-Y]{18}$/.test(code) || code !== target.creditCode?.trim())) {
    conflict('LEGAL_ENTITY_UNVERIFIED');
  }
}

export function checkContacts(rows: Row[], ids: string[]) {
  for (const id of ids) {
    if (decisionChart(rows.filter(row => String(row.account_id) === id)).repairRequired) conflict('REPORT_CONFLICT');
  }
  for (const key of ['phone_normalized', 'email', 'im_handle']) {
    const seen = new Set<string>();
    for (const row of rows) {
      const value = normalized(row[key]);
      if (!value) continue;
      if (seen.has(value)) conflict('CONTACT_DUPLICATE');
      seen.add(value);
    }
  }
}

async function planTeam(team: Team, actor: CrmActor, rows: Row[], source: Account, target: Account, tx: Tx) {
  const byMember = new Map<string, Row>();
  const byUnion = new Map<string, string>();
  const additions: Row[] = [];
  const redundant: string[] = [];
  for (const row of rows) {
    const key = String(row.user_id);
    const union = String(row.user_union_id);
    const other = byMember.get(key);
    if (other && (other.account_id === row.account_id || other.access_level !== row.access_level || other.user_union_id !== union) ||
      byUnion.has(union) && byUnion.get(union) !== key) conflict('COLLABORATOR_CONFLICT');
    byMember.set(key, row);
    byUnion.set(union, key);
  }
  const existing = new Map(rows.filter(row => String(row.account_id) === target.id).map(row => [String(row.user_id), row]));
  for (const row of rows.filter(row => String(row.account_id) === source.id)) {
    const userId = String(row.user_id);
    if (existing.has(userId) || target.ownerId === userId) {
      redundant.push(String(row.id));
      continue;
    }
    if (row.access_level !== 'readonly' && row.access_level !== 'collaborate') conflict('COLLABORATOR_CONFLICT');
    additions.push(row);
  }
  if (additions.length) {
    await team.authorize(actor, target.id, tx);
    for (const row of additions) {
      if (await team.validateMember(String(row.user_id), String(row.access_level), target, tx) !== row.user_union_id) {
        conflict('COLLABORATOR_CONFLICT');
      }
    }
  }
  return { redundant, additions: additions.map(row => ({ member: String(row.user_id), level: row.access_level })) };
}

// All direct references are selected for the two already scoped and locked account IDs.
// Child tables with an independent sales scope must be wholly visible, or the merge stops.
export async function relations(store: AccountStore, actor: CrmActor, team: Team, source: Account, target: Account, tx: Tx) {
  const ids = [source.id, target.id];
  const query = (sql: string) => store.run(sql, [ids], tx);
  const both = 'account_id = ANY($1::bigint[])';
  const sourceRows = (rows: Row[]) => rows.filter(row => String(row.account_id) === source.id);
  const scoped = async (table: 'crm_leads' | 'crm_deals', extra: string) => {
    const binds = new Binds();
    binds.add(ids);
    const scope = scopeFilter(actor, hasManagementView(actor) ? 'management' : 'personal', binds);
    const [outside] = await store.run('SELECT 1 FROM ' + table + ' WHERE ' + both + ' AND NOT (' + scope + ') LIMIT 1', binds.values, tx);
    if (outside) throw new CrmDenied();
    return store.run('SELECT id, account_id, version, xmin::text AS revision, ' + extra + ' FROM ' + table +
      ' WHERE ' + both + ' AND (' + scope + ') ORDER BY id FOR UPDATE', binds.values, tx);
  };

  const leads = await scoped('crm_leads', 'company, registry_status, deleted_at');
  const deals = await scoped('crm_deals', 'jsonb_array_length(attachments_json) AS attachments');
  const events = await query(`SELECT e.id, l.account_id, e.lead_id, e.xmin::text AS revision, e.recording_id IS NOT NULL AS recorded,
    e.kind, e.payload->>'registeredName' AS registered, e.payload->>'registryStatus' AS result,
    jsonb_array_length(CASE WHEN jsonb_typeof(e.payload->'attachments') = 'array' THEN e.payload->'attachments' ELSE '[]' END) AS attachments
    FROM crm_lead_events e JOIN crm_leads l ON e.lead_id = l.id WHERE l.${both} ORDER BY e.id FOR UPDATE OF e`);
  const verified = [source, target].every(account => leads.some(lead =>
    String(lead.account_id) === account.id && !lead.deleted_at && lead.registry_status === 'verified' &&
    normalized(lead.company) === normalized(account.legalEntityName) &&
    events.some(event => event.kind === 'registry_verify' && event.lead_id === lead.id && event.result === 'verified' &&
      normalized(event.registered) === normalized(account.legalEntityName))));
  requireIdentity(source, target, verified);

  const contacts = await query(`SELECT id, account_id, version, xmin::text AS revision, reports_to_contact_id,
    phone_normalized, email, im_handle FROM crm_contacts WHERE ${both} ORDER BY id FOR UPDATE`);
  checkContacts(contacts, ids);
  const members = await query(`SELECT id, account_id, user_id, user_union_id, access_level, xmin::text AS revision
    FROM crm_account_collaborators WHERE ${both} ORDER BY id FOR UPDATE`);
  const teamPlan = await planTeam(team, actor, members, source, target, tx);
  const links = await query(`SELECT id, account_id, partner_id, kind, xmin::text AS revision FROM crm_account_links
    WHERE ${both} OR partner_id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`);
  const linkedIds = new Set(links.flatMap(row => [String(row.account_id), String(row.partner_id)]));
  if (linkedIds.size) {
    const binds = new Binds();
    const visible = await store.run('SELECT id FROM crm_accounts WHERE id = ANY(' + binds.add([...linkedIds]) +
      '::bigint[]) AND ' + independentScope(actor, binds) + ' ORDER BY id FOR SHARE', binds.values, tx);
    if (visible.length !== linkedIds.size) throw new CrmDenied();
  }
  const drafts = await query(`SELECT draft_id AS id, account_id, xmin::text AS revision FROM crm_wp_followup_drafts
    WHERE ${both} ORDER BY draft_id FOR UPDATE`);
  const [attachmentTable] = await store.run("SELECT to_regclass('sw_attachments') IS NOT NULL AS present", [], tx);
  const files = attachmentTable?.present === true ? await query(`SELECT id, entity_id AS account_id, xmin::text AS revision
    FROM sw_attachments WHERE domain = 'crm' AND entity_type = 'account' AND entity_id = ANY($1::text[]) ORDER BY id FOR UPDATE`) : [];
  const followups = await query(`SELECT e.id, d.account_id, e.xmin::text AS revision,
    jsonb_array_length(CASE WHEN jsonb_typeof(e.payload->'attachments') = 'array' THEN e.payload->'attachments' ELSE '[]' END) AS attachments
    FROM crm_lead_events e JOIN crm_wp_followup_drafts d ON d.draft_id = e.wp_draft_id
    WHERE d.${both} ORDER BY e.id FOR UPDATE OF e`);
  const family = await query(`SELECT id, merged_into_id AS account_id, version, xmin::text AS revision FROM crm_accounts
    WHERE merged_into_id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`);
  const logs = await query(`SELECT g.id, COALESCE(a.merged_into_id, a.id, d.account_id) AS account_id
    FROM sw_governance_audit_logs g
    LEFT JOIN crm_accounts a ON g.target_type = 'crm_account' AND g.target_id = a.id::text AND g.action = 'crm.timeline.note'
    LEFT JOIN crm_deals d ON g.target_type = 'crm_deal' AND g.target_id = d.id::text AND g.action LIKE 'crm.deal.%'
    WHERE COALESCE(a.merged_into_id, a.id, d.account_id) = ANY($1::bigint[]) ORDER BY g.id`);
  const affectedLinks = links.filter(row => String(row.account_id) === source.id || String(row.partner_id) === source.id);
  if (links.some(row => ids.includes(String(row.account_id)) && ids.includes(String(row.partner_id)))) conflict('PARTNER_CONFLICT');
  const destination = (id: unknown) => String(id) === source.id ? target.id : String(id);
  const uniqueLinks = new Set(links.map(row => [destination(row.account_id), destination(row.partner_id), row.kind].join(':')));
  if (uniqueLinks.size !== links.length) conflict('PARTNER_CONFLICT');
  const objectIds = (rows: Row[]) => rows.map(row => String(row.id));
  const mapping = {
    contacts: objectIds(sourceRows(contacts)), leads: objectIds(sourceRows(leads)), deals: objectIds(sourceRows(deals)),
    collaborators: objectIds(sourceRows(members)), partnerLinks: objectIds(affectedLinks), drafts: objectIds(sourceRows(drafts)),
    events: objectIds(sourceRows(events)), followups: objectIds(sourceRows(followups)), aliases: objectIds(sourceRows(family)),
    timeline: objectIds(sourceRows(logs)), files: objectIds(sourceRows(files)),
  };
  const migration = {
    contacts: mapping.contacts.length, leads: mapping.leads.length, deals: mapping.deals.length,
    collaborators: mapping.collaborators.length, partnerLinks: affectedLinks.length,
    recordings: sourceRows(events).filter(row => row.recorded).length,
    attachments: sourceRows([...deals, ...events, ...followups]).reduce((sum, row) => sum + Number(row.attachments), mapping.files.length),
    timeline: mapping.timeline.length + mapping.events.length + mapping.followups.length,
  };
  const revisions = [contacts, leads, deals, events, members, links, drafts, files, followups, family, logs].map(rows =>
    rows.map(row => [String(row.id), String(row.account_id), row.version, row.revision]));
  return { mapping, migration, revisions, teamPlan };
}
