import type { Database } from '@nocobase/database';
import {
  DEFAULT_CALENDAR, maskPhone, redactLeadNote, scoreLead, workingHoursBetween,
  type LeadStatus, type ScoreFactor, type WorkCalendar,
} from '../shared/lead-domain';
import { maskEmail, maskHandle } from '../shared/account-domain';
import { defaultChannels, type LeadChannels } from '../shared/lead-channels';
import { CrmDenied, type CrmActor, type SalesRecordScope } from './access';
import { LeadError } from './lead-input';

export type Row = Record<string, unknown>;
export type Tx = object;

export interface Lead extends SalesRecordScope {
  id: string;
  leadCode: string;
  company: string;
  contactName: string | null;
  contactTitle: string | null;
  wechat: string | null;
  email: string | null;
  phone: string | null;
  source: string;
  proxyPurchase: boolean;
  designatedBrand: string | null;
  terminalCompany: string | null;
  leaderId: string | null;
  createdBy: string;
  status: LeadStatus;
  intent: string | null;
  nextFollowAt: string | null;
  needsConfirmation: string[];
  registryStatus: string;
  score: number;
  grade: string;
  factors: ScoreFactor[];
  dealId: string | null;
  version: number;
  statusChangedAt: string;
  createdAt: string;
  updatedAt: string;
  requirementSummary: string | null;
  recommendedSolution: string | null;
  firstCallAdvice: string | null;
  accountId: string | null;
  invalidReason: string | null;
  voidReason: string | null;
  deletedAt: string | null;
  deletedBy: string | null;
}

const COLUMNS = {
  leadCode: 'lead_code', company: 'company', contactName: 'contact_name', phone: 'phone_normalized',
  source: 'source', proxyPurchase: 'proxy_purchase', designatedBrand: 'designated_brand',
  terminalCompany: 'terminal_company', region: 'region_code', productLine: 'product_line',
  department: 'department', team: 'team', ownerId: 'owner_id', leaderId: 'leader_id', createdBy: 'created_by',
  status: 'status', intent: 'intent', nextFollowAt: 'next_follow_at', needsConfirmation: 'needs_confirmation',
  registryStatus: 'registry_status', score: 'score', grade: 'grade', factors: 'score_factors', dealId: 'deal_id',
  version: 'version', statusChangedAt: 'status_changed_at', createdAt: 'created_at', updatedAt: 'updated_at',
  requirementSummary: 'requirement_summary', recommendedSolution: 'recommended_solution', firstCallAdvice: 'first_call_advice',
  accountId: 'account_id', invalidReason: 'invalid_reason', voidReason: 'void_reason',
  deletedAt: 'deleted_at', deletedBy: 'deleted_by',
  contactTitle: 'contact_title', wechat: 'contact_im', email: 'contact_email',
} satisfies Record<Exclude<keyof Lead, 'id'>, string>;
const DATES = ['nextFollowAt', 'statusChangedAt', 'createdAt', 'updatedAt', 'deletedAt'];
const IDS = ['ownerId', 'leaderId', 'createdBy', 'accountId', 'deletedBy'];
const JSONS = ['needsConfirmation', 'factors'];

export type NewLead = Omit<Lead, 'id'>;
export type LeadPatch = Partial<Omit<Lead, 'id' | 'version' | 'updatedAt' | 'createdAt' | 'createdBy' | 'leadCode' |
  'region' | 'productLine'>>;

const iso = (value: unknown) => value === null || value === undefined ? null
  : (value instanceof Date ? value : new Date(String(value))).toISOString();

export function toLead(row: Row): Lead {
  const lead: Row = { id: String(row.id) };
  for (const [key, column] of Object.entries(COLUMNS)) {
    const value = row[column] ?? null;
    lead[key] = DATES.includes(key) ? iso(value) : IDS.includes(key) ? value && String(value) : value;
  }
  return lead as unknown as Lead;
}

export interface LeadEvent {
  id: string;
  leadId: string;
  eventKey: string;
  kind: string;
  actorId: string;
  recordingId: string | null;
  requestHash: string;
  payload: Row;
  createdAt: string;
}

const toEvent = (row: Row): LeadEvent => ({
  id: String(row.id), leadId: String(row.lead_id), eventKey: String(row.event_key), kind: String(row.kind),
  actorId: String(row.actor_id), recordingId: row.recording_id as string | null,
  requestHash: String(row.request_hash), payload: row.payload as Row, createdAt: iso(row.created_at)!,
});

// Placeholders are only ever created together with their value, so positions cannot drift.
export class Binds {
  readonly values: unknown[] = [];
  add(value: unknown) {
    this.values.push(value);
    return '$' + this.values.length;
  }
}

// Another transaction won a unique key. The caller rolls back and starts over from the committed state.
export class WriteRace extends Error {}

// A customer in the pool belongs to nobody. Its file and the leads behind it stay closed until somebody claims it.
export const inPool = (accountId: string) =>
  'EXISTS (SELECT 1 FROM crm_pool_records p WHERE p.account_id = ' + accountId + " AND p.status = 'available')";

export type LeadView = 'personal' | 'management';
const GLOBAL_ROLES = ['crm_admin', 'crm_mgmt', 'crm_product_lead', 'crm_global_viewer'];
export const seesAllRegions = (actor: CrmActor) => actor.roles.some(role => GLOBAL_ROLES.includes(role));

// SQL counterpart of requireRecordAccess. The product line always applies, and roles only widen by OR.
export function scopeFilter(actor: CrmActor, view: LeadView, binds: Binds): string {
  const line = 'product_line = ANY(' + binds.add(actor.productLines) + '::text[])';
  if (view === 'personal') return line + ' AND owner_id = ' + binds.add(actor.id) + '::bigint';
  if (!hasManagementView(actor)) throw new CrmDenied();
  if (seesAllRegions(actor)) return line;
  const grants: string[] = [];
  const add = (sql: string) => { if (!grants.includes(sql)) grants.push(sql); };
  if (actor.roles.includes('crm_dept_head')) add('department = ' + binds.add(actor.department));
  if (actor.roles.includes('crm_team_lead')) {
    add('(department = ' + binds.add(actor.department) + ' AND team = ' + binds.add(actor.team) + ')');
  }
  if (actor.roles.some(role => role === 'crm_marketing' || role === 'crm_ops_channel')) {
    add('region_code = ' + binds.add(actor.region));
  }
  if (actor.roles.some(role => role === 'crm_sales' || role === 'crm_viewer')) {
    add('owner_id = ' + binds.add(actor.id) + '::bigint');
  }
  return line + ' AND (' + grants.join(' OR ') + ')';
}

export const hasManagementView = (actor: CrmActor) =>
  actor.roles.some(role => role !== 'crm_sales' && role !== 'crm_viewer');

export interface LeadFilters {
  status?: LeadStatus;
  grade?: string;
  source?: string;
  keyword?: string;
}

export function whereLeads(actor: CrmActor, view: LeadView, filters: LeadFilters, binds: Binds) {
  const parts = [scopeFilter(actor, view, binds), 'deleted_at IS NULL', 'NOT ' + inPool('crm_leads.account_id')];
  // Voided records only show up when somebody asks for them.
  parts.push(filters.status ? 'status = ' + binds.add(filters.status) : "status <> 'voided'");
  if (filters.grade) parts.push('grade = ' + binds.add(filters.grade));
  if (filters.source) {
    // Legacy leads stored the public catalog label instead of the code.
    const names = [filters.source];
    if (Object.hasOwn(defaultChannels.labelByCode, filters.source)) names.push(defaultChannels.labelByCode[filters.source]);
    parts.push('source = ANY(' + binds.add(names) + '::text[])');
  }
  if (filters.keyword) {
    const pattern = binds.add('%' + filters.keyword.replace(/[\\%_]/g, '\\$&') + '%');
    parts.push('(company ILIKE ' + pattern + ' OR lead_code ILIKE ' + pattern + ')');
  }
  return parts.join(' AND ');
}

export function createLeadStore(db: Database) {
  async function run(sql: string, bind: unknown[] = [], transaction?: Tx): Promise<Row[]> {
    const options = { bind, ...(transaction ? { transaction } : {}) } as unknown as { transaction: object };
    const result = await db.sequelize.query(sql, options);
    return Array.isArray(result) && Array.isArray(result[0]) ? result[0] as Row[] : [];
  }

  async function transact<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await db.sequelize.transaction(work);
      } catch (error) {
        if (!(error instanceof WriteRace)) throw error;
        if (attempt === 3) throw new LeadError(409, 'WRITE_CONFLICT');
      }
    }
  }

  const column = (key: string, binds: Binds, value: unknown) => JSONS.includes(key)
    ? binds.add(JSON.stringify(value)) + '::jsonb'
    : binds.add(value) + (DATES.includes(key) ? '::timestamptz' : IDS.includes(key) ? '::bigint' : '');

  return {
    run, transact,

    async byId(id: string, tx?: Tx, withDeleted = false): Promise<Lead> {
      const [row] = await run('SELECT * FROM crm_leads WHERE id = $1::bigint AND NOT ' + inPool('crm_leads.account_id') +
        (withDeleted ? '' : ' AND deleted_at IS NULL') + (tx ? ' FOR UPDATE' : ''), [id], tx);
      if (!row) throw new CrmDenied();
      return toLead(row);
    },

    async byPhone(phone: string, tx?: Tx) {
      const [row] = await run('SELECT *, ' + inPool('crm_leads.account_id') + ' AS pooled FROM crm_leads WHERE phone_normalized = $1 ' +
        'AND deleted_at IS NULL' + (tx ? ' FOR UPDATE' : ''), [phone], tx);
      // Without a product line it is in nobody's scope. The number still counts as taken, but not by whom.
      return row && toLead(row.pooled === true ? { ...row, product_line: '' } : row);
    },

    async event(field: 'event_key' | 'recording_id', key: string, tx?: Tx) {
      const [row] = await run('SELECT * FROM crm_lead_events WHERE ' + field + ' = $1', [key], tx);
      return row && toEvent(row);
    },

    async conversion(leadId: string, tx: Tx) {
      const [row] = await run("SELECT * FROM crm_lead_events WHERE lead_id = $1::bigint AND kind = 'convert'", [leadId], tx);
      return row && toEvent(row);
    },

    async contacted(leadId: string) {
      const [row] = await run('SELECT ' + CONTACTED + ' AS contacted FROM crm_leads WHERE id = $1::bigint', [leadId]);
      return row?.contacted === true;
    },

    async events(leadId: string) {
      const rows = await run('SELECT * FROM crm_lead_events WHERE lead_id = $1::bigint ' +
        'ORDER BY created_at DESC, id DESC LIMIT 200', [leadId]);
      return rows.map(toEvent);
    },

    async insertLead(lead: NewLead, tx: Tx) {
      const binds = new Binds();
      const entries = Object.entries(COLUMNS) as [keyof NewLead, string][];
      const values = entries.map(([key]) => column(key, binds, lead[key]));
      const [row] = await run('INSERT INTO crm_leads (' + entries.map(([, name]) => name).join(', ') + ') VALUES (' +
        values.join(', ') + ') ON CONFLICT DO NOTHING RETURNING *', binds.values, tx);
      return row && toLead(row);
    },

    async insertEvent(event: Omit<LeadEvent, 'id'>, tx: Tx) {
      const [row] = await run('INSERT INTO crm_lead_events ' +
        '(lead_id, event_key, kind, actor_id, recording_id, request_hash, payload, created_at) VALUES ' +
        '($1::bigint, $2, $3, $4::bigint, $5, $6, $7::jsonb, $8::timestamptz) ON CONFLICT DO NOTHING RETURNING id',
      [event.leadId, event.eventKey, event.kind, event.actorId, event.recordingId, event.requestHash,
        JSON.stringify(event.payload), event.createdAt], tx);
      if (!row) throw new WriteRace();
    },

    // Every business change bumps the version and refreshes the score in the same statement.
    async updateLead(lead: Lead, patch: LeadPatch, now: Date, tx: Tx, channels?: LeadChannels) {
      const merged = { ...lead, ...patch };
      const { score, grade, factors } = scoreLead(merged, channels);
      const changes: Row = { ...patch, score, grade, factors, updatedAt: now.toISOString() };
      if (patch.status && patch.status !== lead.status) changes.statusChangedAt = now.toISOString();
      const binds = new Binds();
      const sets = Object.entries(changes).map(([key, value]) =>
        COLUMNS[key as keyof typeof COLUMNS] + ' = ' + column(key, binds, value));
      const [row] = await run('UPDATE crm_leads SET ' + sets.join(', ') + ', version = version + 1 WHERE id = ' +
        binds.add(lead.id) + '::bigint AND version = ' + binds.add(lead.version) + '::integer RETURNING *', binds.values, tx);
      if (!row) throw new LeadError(409, 'VERSION_CONFLICT');
      return toLead(row);
    },

    async customerOwner(company: string, lead: Lead) {
      const [row] = await run("SELECT owner_id FROM crm_leads WHERE status = 'converted' AND deleted_at IS NULL AND company = $1 " +
        'AND region_code = $2 AND product_line = $3 AND id <> $4::bigint ORDER BY updated_at DESC, id DESC LIMIT 1',
      [company, lead.region, lead.productLine, lead.id]);
      return row && String(row.owner_id);
    },

    rules(type: string) {
      return run('SELECT code, conditions, target FROM crm_routing_rules WHERE type = $1 AND enabled = TRUE ' +
        'ORDER BY priority, id', [type]);
    },
  };
}

export type LeadStore = ReturnType<typeof createLeadStore>;

export function matchesRule(conditions: unknown, facts: Record<string, unknown>) {
  if (!conditions || typeof conditions !== 'object' || Array.isArray(conditions)) return false;
  return Object.entries(conditions).every(([key, expected]) =>
    Object.hasOwn(facts, key) && (Array.isArray(expected) ? expected.includes(facts[key]) : expected === facts[key]));
}

// Holidays are organization data. The enabled work_calendar rules of a region come first, then the platform calendar.
export async function readCalendars(store: LeadStore, platform: WorkCalendar | null = null) {
  const rules = await store.rules('work_calendar');
  const days = (value: unknown) => Array.isArray(value) ? value.filter((day): day is string => typeof day === 'string') : [];
  return (region: string): WorkCalendar & { configured: boolean } => {
    const matched = rules.filter(rule => matchesRule(rule.conditions, { region })).map(rule => (rule.target ?? {}) as Row);
    if (!matched.length && platform) return { ...platform, configured: true };
    const offset = matched.find(target => Number.isInteger(target.utcOffsetMinutes))?.utcOffsetMinutes;
    return {
      holidays: matched.flatMap(target => days(target.holidays)),
      workdays: matched.flatMap(target => days(target.workdays)),
      utcOffsetMinutes: typeof offset === 'number' ? offset : DEFAULT_CALENDAR.utcOffsetMinutes,
      configured: matched.length > 0,
    };
  };
}

export const WAITING: LeadStatus[] = ['pending_triage', 'pending_dispatch', 'assigned'];

// A saved call note or a merged callback counts as contact, as long as it came after the last handover.
export const CONTACTED = '(EXISTS (SELECT 1 FROM crm_lead_events c WHERE c.lead_id = crm_leads.id ' +
  "AND c.created_at > crm_leads.status_changed_at AND (c.kind = 'callback' OR " +
  "c.kind = 'lead_update' AND c.payload->'changes'->'requirementSummary' IS NOT NULL)))";

export function isOverdue(lead: Pick<Lead, 'status' | 'statusChangedAt'>, contacted: boolean, now: Date,
  calendar: WorkCalendar, hours: number) {
  return WAITING.includes(lead.status) && !contacted &&
    workingHoursBetween(new Date(lead.statusChangedAt), now, calendar) >= hours;
}

export function publicLead(lead: Lead, full = false) {
  const note = (text: string | null) => text && redactLeadNote(text);
  return {
    ...lead, phone: full ? lead.phone : maskPhone(lead.phone), wechat: full ? lead.wechat : maskHandle(lead.wechat),
    email: full ? lead.email : maskEmail(lead.email), requirementSummary: note(lead.requirementSummary),
    recommendedSolution: note(lead.recommendedSolution), firstCallAdvice: note(lead.firstCallAdvice),
  };
}
