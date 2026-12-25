import { randomBytes } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  CALLBACK_MERGE_HOURS, effectiveSource, FINISHED_STATUSES, isPlaceholderCompany, LEAD_GRADES, LEAD_STAGES,
  LEAD_STATUSES, normalizePhone, PLACEHOLDER_COMPANY, redactContactData, scoreLead, STAGE_TRANSITIONS,
  type LeadStatus,
} from '../shared/lead-domain';
import { channelItems, defaultChannels, type LeadChannels } from '../shared/lead-channels';
import { parseMedia, recognizeMedia } from './lead-media';
import type { CrmRole } from '../shared/roles';
import {
  CrmDenied, requireCreateScope, requireRecordAccess, requireRoleAccess, requireWritable, requireWritableRecordAccess,
  withoutReadOnlyRoles, type ActorReader, type CrmActor, type SalesRecordScope,
} from './access';
import { emailOf, handleOf, phoneOf } from './account-contacts';
import { accountScope, codeOf, createAccountStore, plainName } from './account-store';
import { ADVICE_MAX, adviseLead, suggestChannel, type LeadAdvisor, type LeadFacts, type LeadSuggestion } from './lead-advice';
import {
  eventKeyOf, extractLead, fragmentsOf, LeadError, oneOf, optionalDate, optionalFlag, optionalId, optionalKey,
  optionalNote, optionalText, requestHash, requiredId, requiredText, storedFragments, strictInput, versionOf,
  type Extracted, type Fragment, type Input,
} from './lead-input';
import {
  APPROVERS, canAccess, CONFIRMERS, covers, createPeople, EDITORS, isSeller, recordFor, requireReassign,
  ROUTERS, STAGE_ROLES, type Territory,
} from './lead-people';
import { createLeadSettings } from './lead-settings';
import {
  Binds, CONTACTED, createLeadStore, hasManagementView, isOverdue, matchesRule, publicLead,
  toLead, WAITING, whereLeads, WriteRace,
  type Lead, type LeadEvent, type LeadFilters, type LeadPatch, type LeadView, type NewLead, type Row, type Tx,
} from './lead-store';

export interface RegistryRecord {
  name: string;
  active: boolean;
}

export interface DedupMatch {
  scope?: SalesRecordScope;
  reference?: string;
}

type DedupLookup = (phone: string) => Promise<DedupMatch | null>;

// Upstream capabilities. An absent one is reported as unavailable and never simulated.
export interface LeadDependencies {
  now?: () => Date;
  registryLookup?: (company: string, region: string) => Promise<RegistryRecord | null>;
  createDeal?: (lead: Lead, context: { transaction: Tx; idempotencyKey: string; actor: CrmActor; eventKey: string }) =>
    Promise<{ dealId: string }>;
  // Checks and reads what has to happen before the conversion transaction opens, then hands out the function above.
  prepareDeal?: (actor: CrmActor) => Promise<NonNullable<LeadDependencies['createDeal']>>;
  // Binds the customer inside the conversion transaction. Any failure rolls the conversion back.
  bindAccount?: (actor: CrmActor, lead: Lead, accountId: string | null, tx: Tx) => Promise<string>;
  customerOwner?: (company: string, territory: Territory) => Promise<string | null>;
  dedupSources?: Partial<Record<'accounts' | 'pool' | 'upstream', DedupLookup>>;
  // Optional. Plain rules answer whenever it is absent, late or failing.
  advisor?: LeadAdvisor;
  advisorTimeoutMs?: number;
  mediaEnv?: NodeJS.ProcessEnv;
}

type Entry = 'create' | 'asr_extract' | 'multimodal_capture' | 'callback';
const ENTRY_SOURCE: Record<Entry, string> = {
  create: '主动录入', asr_extract: '语音录入', multimodal_capture: '多渠道录入', callback: '客户回访',
};
const REVIEW_KINDS = ['callback_review_required', 'duplicate_review_required'];
const DRAFT_KEYS = ['eventKey', 'region', 'productLine', 'ownerId', 'company', 'contactName', 'phone', 'source',
  'proxyPurchase', 'designatedBrand', 'terminalCompany', 'intent', 'nextFollowAt',
  'requirementSummary', 'recommendedSolution', 'firstCallAdvice'];
const REASSIGNABLE: LeadStatus[] = ['pending_dispatch', 'assigned', 'following', 'qualified', 'nurturing'];
const DELETE_BATCH_MAX = 100;
const FILTER_KEYS = ['view', 'status', 'grade', 'source', 'keyword', 'overdue'];
const HOUR = 3_600_000;

const notesOf = (input: Input) => ({
  requirementSummary: optionalNote(input, 'requirementSummary'),
  recommendedSolution: optionalNote(input, 'recommendedSolution'),
  firstCallAdvice: optionalNote(input, 'firstCallAdvice', ADVICE_MAX),
});
const NOTE_KEYS = ['requirementSummary', 'recommendedSolution', 'firstCallAdvice'] as const;

const CONTACT_KEYS = ['contactName', 'contactTitle', 'phone', 'wechat', 'email'] as const;
const contactOf = (input: Input) => ({
  contactName: optionalText(input, 'contactName', 80), contactTitle: optionalText(input, 'contactTitle', 80),
  phone: phoneOf(input), wechat: handleOf(input, 'wechat'), email: emailOf(input),
});

const sameName = (a: string, b: string) => {
  const plain = (name: string) => name.normalize('NFKC').replace(/\s/g, '').toLowerCase();
  return plain(a) === plain(b);
};

export function createLeadService(db: Database, read: ActorReader, deps: LeadDependencies = {}) {
  const store = createLeadStore(db);
  const { audit } = createAccountStore(db);
  const settings = createLeadSettings(db, store);
  const people = createPeople(db, read);
  const clock = deps.now ?? (() => new Date());

  async function withOwner<R extends { lead: { ownerId: string } | null }>(result: R): Promise<R> {
    return result.lead ? { ...result, lead: (await people.named([result.lead]))[0] } : result;
  }

  // The customer behind a lead, as far as this member may open it. A foreign one is not mentioned at all.
  async function matchAccount(actor: CrmActor, lead: Lead) {
    if (!lead.accountId && isPlaceholderCompany(lead.company)) return null;
    const binds = new Binds();
    const match = lead.accountId ? 'id = ' + binds.add(lead.accountId) + '::bigint'
      : plainName('name') + ' = ' + plainName(binds.add(lead.company) + '::text');
    const [row] = await store.run('SELECT id, name, grade, parent_group_id FROM crm_accounts WHERE merged_into_id IS NULL AND ' +
      match + ' AND ' + accountScope(actor, 'read', binds) + ' ORDER BY (region_code = ' + binds.add(lead.region) +
      ' AND product_line = ' + binds.add(lead.productLine) + ') DESC, id LIMIT 1', binds.values);
    if (!row) return null;
    let groupRootName: string | null = null;
    if (row.parent_group_id) {
      // A group is always a root, so its direct parent is the top of the tree.
      const root = new Binds();
      const [parent] = await store.run('SELECT name FROM crm_accounts WHERE id = ' + root.add(String(row.parent_group_id)) +
        '::bigint AND ' + accountScope(actor, 'read', root), root.values);
      groupRootName = parent ? String(parent.name) : null;
    }
    return { id: Number(row.id), name: String(row.name), groupRootName, accountTier: row.grade ? String(row.grade) : null };
  }

  async function suggest(actor: CrmActor, facts: LeadFacts, region: string) {
    return adviseLead(facts, {
      channels: await settings.channels(), productLines: actor.productLines, calendar: (await settings.calendars())(region), now: clock(),
      advisor: deps.advisor, timeoutMs: deps.advisorTimeoutMs,
    });
  }

  function checkChannel(channels: LeadChannels, source: string) {
    if (!channelItems(channels).some(item => item.code === source)) {
      throw new LeadError(400, 'CHANNEL_UNAVAILABLE');
    }
    return source;
  }

  function draftOf(entry: Entry, input: Input, extracted?: Extracted, suggested?: LeadSuggestion) {
    const raw = input.phone;
    if (raw !== undefined && raw !== null && (typeof raw !== 'string' || raw.length > 40)) {
      throw new LeadError(400, 'INVALID_ARGUMENTS');
    }
    const company = optionalText(input, 'company');
    const phone = raw ? normalizePhone(raw) ?? null : extracted?.phone ?? null;
    const intent = input.intent === undefined || input.intent === null ? null
      : oneOf(input.intent, ['high', 'medium', 'low'] as const);
    const nextFollowAt = optionalDate(input, 'nextFollowAt');
    const notes = notesOf(input);
    const draft = {
      company: company ?? extracted?.company ?? PLACEHOLDER_COMPANY,
      contactName: optionalText(input, 'contactName', 80),
      phone, intent: intent ?? extracted?.intent ?? suggested?.intent ?? null,
      nextFollowAt: nextFollowAt ?? extracted?.nextFollowAt ?? suggested?.nextFollowAt ?? null,
      proxyPurchase: optionalFlag(input, 'proxyPurchase'),
      designatedBrand: optionalText(input, 'designatedBrand'),
      terminalCompany: optionalText(input, 'terminalCompany'),
      source: optionalText(input, 'source', 60) ?? suggested?.source ?? ENTRY_SOURCE[entry],
      requirementSummary: notes.requirementSummary,
      recommendedSolution: notes.recommendedSolution ?? suggested?.recommendedSolution ?? null,
      firstCallAdvice: notes.firstCallAdvice ?? suggested?.firstCallAdvice ?? null,
    };
    const confirmed: Record<string, unknown> = { company, phone: raw && phone, intent, nextFollowAt };
    const pending = new Set((extracted?.needsConfirmation ?? []).filter(key => !confirmed[key]));
    if (isPlaceholderCompany(draft.company)) pending.add('company');
    if (!phone) pending.add('phone');
    return { ...draft, source: effectiveSource(draft), needsConfirmation: [...pending] };
  }

  type Draft = ReturnType<typeof draftOf>;

  function replayOf(event: LeadEvent, hash: string, leadId?: string) {
    if (event.requestHash !== hash || leadId && event.leadId !== leadId) throw new LeadError(409, 'EVENT_KEY_CONFLICT');
    return event;
  }

  const reviewResult = (actor: CrmActor, lead: Lead, replayed = false) => {
    const accessible = canAccess(actor, lead);
    return {
      created: false, merged: false, reviewRequired: true, eventPersisted: true, replayed,
      masked: !accessible, lead: accessible ? publicLead(lead) : null,
    };
  };

  // The four entry points share this path, so none of them can lose an event on the phone constraint.
  async function intake(actor: CrmActor, entry: Entry, input: Input, content: Fragment[] = [], extracted?: Extracted,
    suggested?: LeadSuggestion) {
    requireWritable(actor);
    const line = input.productLine ?? suggested?.productLine ?? (actor.productLines.length === 1 ? actor.productLines[0] : undefined);
    const territory = requireCreateScope(actor, input.region, line);
    const eventKey = eventKeyOf(input);
    const recordingId = optionalKey(input, 'recordingId');
    const ownerId = optionalId(input, 'ownerId');
    const draft = draftOf(entry, input, extracted, suggested);
    const channels = await settings.channels();
    if (channels !== defaultChannels) {
      const selected = optionalText(input, 'source', 60);
      if (selected) checkChannel(channels, selected);
      draft.source = suggestChannel(channels, draft.requirementSummary ?? '', draft.source)?.code ?? '待确认渠道';
    }
    const hash = requestHash(entry, input);
    const owner = await people.owner(actor, ownerId, territory);
    const teamLeader = ownerId && entry === 'callback' ? await people.leader(territory, owner, true) : undefined;
    const now = clock();
    const payload: Row = {
      company: draft.company, intent: draft.intent, nextFollowAt: draft.nextFollowAt,
      ...(content.length ? { fragments: storedFragments(content) } : {}),
      ...(extracted ? { confidence: extracted.confidence } : {}),
      // Kept on the event as well, since a duplicate or callback may not reach the lead.
      ...Object.fromEntries(NOTE_KEYS.flatMap(name => draft[name] ? [[name, draft[name]]] : [])),
      ...(suggested ? { fallbackUsed: suggested.fallbackUsed } : {}),
    };

    return withOwner(await store.transact(async tx => {
      const log = (lead: Lead, kind: string, detail: Row = {}) => store.insertEvent({
        leadId: lead.id, eventKey, kind, actorId: actor.id, recordingId, requestHash: hash,
        payload: { ...payload, ...detail }, createdAt: now.toISOString(),
      }, tx);

      const known = await store.event('event_key', eventKey, tx);
      if (known) {
        replayOf(known, hash);
        const lead = await store.byId(known.leadId, tx);
        // The sender of a review event may repeat it without ever seeing the lead behind it.
        if (REVIEW_KINDS.includes(known.kind)) {
          if (known.actorId !== actor.id) requireRecordAccess(actor, lead);
          return reviewResult(actor, lead, true);
        }
        requireWritableRecordAccess(actor, lead);
        return {
          created: false, merged: known.kind === 'callback', reviewRequired: false, eventPersisted: true,
          replayed: true, masked: false, lead: publicLead(lead, true),
        };
      }
      if (recordingId) {
        const recorded = await store.event('recording_id', recordingId, tx);
        if (recorded) throw new LeadError(409, 'RECORDING_ALREADY_USED');
      }

      let existing = draft.phone ? await store.byPhone(draft.phone, tx) : undefined;
      if (!existing) {
        const scored = scoreLead({ ...draft, registryStatus: 'unverified' }, channels);
        const at = now.toISOString();
        const values: NewLead = {
          ...draft, contactTitle: null, wechat: null, email: null, ...recordFor(owner, territory), leadCode: 'LD-' + randomBytes(8).toString('hex').toUpperCase(),
          leaderId: null, createdBy: actor.id, status: 'pending_triage', registryStatus: 'unverified',
          score: scored.score, grade: scored.grade, factors: scored.factors, dealId: null, accountId: null, version: 1,
          invalidReason: null, voidReason: null, deletedAt: null, deletedBy: null,
          statusChangedAt: at, createdAt: at, updatedAt: at,
        };
        const lead = await store.insertLead(values, tx);
        if (lead) {
          await log(lead, entry);
          return {
            created: true, merged: false, reviewRequired: false, eventPersisted: true, replayed: false,
            masked: false, lead: publicLead(lead, true),
          };
        }
        existing = draft.phone ? await store.byPhone(draft.phone, tx) : undefined;
        if (!existing) throw new WriteRace();
      }

      const lead = existing;
      const recent = now.getTime() - Date.parse(lead.updatedAt) <= CALLBACK_MERGE_HOURS * HOUR;
      const inScope = canAccess(withoutReadOnlyRoles(actor), lead) && lead.region === territory.region && lead.productLine === territory.productLine;
      if (entry === 'callback' && recent && ownerId && !inScope) throw new CrmDenied();
      if (entry !== 'callback' || !recent || !inScope || FINISHED_STATUSES.includes(lead.status)) {
        // Keep the event for review and leave the company, the owner and the version of the lead alone.
        await log(lead, entry === 'callback' ? 'callback_review_required' : 'duplicate_review_required');
        return reviewResult(actor, lead);
      }
      return merge(actor, lead, draft, { owner: ownerId ? owner : undefined, leaderId: teamLeader?.id ?? null }, now, tx, log, channels);
    }));
  }

  async function merge(actor: CrmActor, lead: Lead, draft: Draft, target: { owner?: CrmActor; leaderId: string | null },
    now: Date, tx: Tx, log: (lead: Lead, kind: string, detail?: Row) => Promise<void>, channels?: LeadChannels) {
    const patch: LeadPatch = {
      intent: draft.intent ?? lead.intent, nextFollowAt: draft.nextFollowAt ?? lead.nextFollowAt,
      contactName: lead.contactName ?? draft.contactName,
      requirementSummary: lead.requirementSummary ?? draft.requirementSummary,
      recommendedSolution: lead.recommendedSolution ?? draft.recommendedSolution,
      firstCallAdvice: lead.firstCallAdvice ?? draft.firstCallAdvice,
    };
    const named = !isPlaceholderCompany(draft.company);
    if (isPlaceholderCompany(lead.company) && named) patch.company = draft.company;
    const detail: Row = { companyConflict: named && !patch.company && !sameName(lead.company, draft.company) };
    if (target.owner && target.owner.id !== lead.ownerId) {
      requireReassign(actor, lead);
      requireRoleAccess(actor, APPROVERS, recordFor(target.owner, lead));
      if (!isSeller(target.owner)) throw new CrmDenied('OWNER_NOT_ELIGIBLE');
      if (!REASSIGNABLE.includes(lead.status)) throw new LeadError(409, 'STATUS_CONFLICT');
      Object.assign(patch, {
        ownerId: target.owner.id, department: target.owner.department, team: target.owner.team,
        leaderId: target.leaderId, statusChangedAt: now.toISOString(),
      });
      Object.assign(detail, { fromOwnerId: lead.ownerId, toOwnerId: target.owner.id });
    }
    const updated = await store.updateLead(lead, patch, now, tx, channels);
    await log(updated, 'callback', detail);
    return {
      created: false, merged: true, reviewRequired: false, eventPersisted: true, replayed: false,
      masked: false, lead: publicLead(updated, true),
    };
  }

  interface Command {
    leadId: string;
    eventKey: string;
    kind: string;
    hash: string;
    guard: (actor: CrmActor, lead: Lead) => void;
  }

  function command(input: Input, kind: string, guard: Command['guard']): Command {
    return { leadId: requiredId(input, 'leadId'), eventKey: eventKeyOf(input), kind, hash: requestHash(kind, input), guard };
  }

  const replayed = (lead: Lead, event: LeadEvent) => ({ replayed: true, lead: publicLead(lead, true), detail: event.payload });

  // Members are resolved between this read and the locked write, so that no
  // transaction waits for a second connection. mutate() repeats every check.
  async function prepare(actor: CrmActor, cmd: Command) {
    requireWritable(actor);
    const lead = await store.byId(cmd.leadId);
    cmd.guard(actor, lead);
    const event = await store.event('event_key', cmd.eventKey);
    return { lead, done: event && await withOwner(replayed(lead, replayOf(event, cmd.hash, lead.id))) };
  }

  async function mutate(actor: CrmActor, cmd: Command,
    apply: (lead: Lead, tx: Tx, now: Date, channels: LeadChannels) => Promise<{ patch: LeadPatch; detail: Row }>) {
    requireWritable(actor);
    const channels = await settings.channels();
    return withOwner(await store.transact(async tx => {
      const lead = await store.byId(cmd.leadId, tx);
      cmd.guard(actor, lead);
      const event = await store.event('event_key', cmd.eventKey, tx);
      if (event) return replayed(lead, replayOf(event, cmd.hash, lead.id));
      const now = clock();
      const { patch, detail } = await apply(lead, tx, now, channels);
      const updated = await store.updateLead(lead, patch, now, tx, channels);
      await store.insertEvent({
        leadId: lead.id, eventKey: cmd.eventKey, kind: cmd.kind, actorId: actor.id, recordingId: null,
        requestHash: cmd.hash, payload: detail, createdAt: now.toISOString(),
      }, tx);
      return { replayed: false, lead: publicLead(updated, true), detail };
    }));
  }

  const within = (roles: readonly CrmRole[]): Command['guard'] => (actor, lead) => requireRoleAccess(actor, roles, lead);

  function requireState(lead: Lead, version: number, statuses: readonly LeadStatus[]) {
    if (lead.version !== version) throw new LeadError(409, 'VERSION_CONFLICT');
    if (!statuses.includes(lead.status)) throw new LeadError(409, 'STATUS_CONFLICT');
  }

  function requireDelete(actor: CrmActor) {
    requireWritable(actor);
    if (!actor.roles.includes('crm_admin')) throw new CrmDenied('LEAD_DELETE_DENIED');
  }

  // The row stays in place. The shared audit entry is written first, and without it nothing is hidden.
  async function softDelete(actor: CrmActor, input: Input) {
    requireDelete(actor);
    const version = versionOf(input);
    const reason = optionalText(input, 'reason', 200);
    const cmd = command(input, 'soft_delete', within(['crm_admin']));
    const channels = await settings.channels();
    return store.transact(async tx => {
      const lead = await store.byId(cmd.leadId, tx, true);
      cmd.guard(actor, lead);
      const event = await store.event('event_key', cmd.eventKey, tx);
      if (event) {
        replayOf(event, cmd.hash, lead.id);
        return { replayed: true, leadId: lead.id };
      }
      if (lead.deletedAt) throw new LeadError(409, 'STATUS_CONFLICT');
      if (lead.version !== version) throw new LeadError(409, 'VERSION_CONFLICT');
      const now = clock();
      const deletedAt = now.toISOString();
      await audit(actor, {
        action: 'crm.lead.soft_delete', targetType: 'crm_lead', targetId: lead.id,
        before: { leadCode: lead.leadCode, status: lead.status, ownerId: lead.ownerId, version: lead.version, deletedAt: null },
        after: { version: lead.version + 1, deletedAt, deletedBy: actor.id, reason },
      }, now, tx);
      await store.updateLead(lead, { deletedAt, deletedBy: actor.id }, now, tx, channels);
      await store.insertEvent({
        leadId: lead.id, eventKey: cmd.eventKey, kind: 'soft_delete', actorId: actor.id, recordingId: null,
        requestHash: cmd.hash, payload: { reason }, createdAt: deletedAt,
      }, tx);
      return { replayed: false, leadId: lead.id };
    });
  }

  async function findRoute(lead: Lead) {
    const customers = [['terminal_customer', lead.terminalCompany], ['caller_customer', lead.company]] as const;
    for (const [basis, company] of customers) {
      if (!company || isPlaceholderCompany(company)) continue;
      const id = await deps.customerOwner?.(company, lead) ?? await store.customerOwner(company, lead);
      const owner = id ? await people.member(id) : undefined;
      if (owner && isSeller(owner) && covers(owner, lead)) return { basis, owner, rule: null };
    }
    const facts = {
      region: lead.region, productLine: lead.productLine, source: effectiveSource(lead), grade: lead.grade,
      proxyPurchase: lead.proxyPurchase, designatedBrand: lead.designatedBrand,
    };
    for (const rule of await store.rules('lead_owner')) {
      if (!matchesRule(rule.conditions, facts)) continue;
      const target = (rule.target ?? {}) as Row;
      const owner = target.ownerId ? await people.member(String(target.ownerId))
        : typeof target.department === 'string' && typeof target.team === 'string'
          ? await people.leader(lead, { department: target.department, team: target.team }, true) : undefined;
      if (owner && isSeller(owner) && covers(owner, lead)) return { basis: 'routing_rule', owner, rule: String(rule.code) };
    }
    throw new LeadError(409, 'ROUTE_NOT_FOUND');
  }

  function filtersOf(actor: CrmActor, input: Input) {
    const view: LeadView = oneOf(input.view ?? 'personal', ['personal', 'management'] as const);
    if (view === 'management' && !hasManagementView(actor)) throw new CrmDenied();
    const filters: LeadFilters = {
      status: input.status === undefined ? undefined : oneOf(input.status, LEAD_STATUSES),
      grade: input.grade === undefined ? undefined : oneOf(input.grade, LEAD_GRADES),
      source: optionalText(input, 'source', 60) ?? undefined,
      keyword: optionalText(input, 'keyword', 60) ?? undefined,
    };
    const overdue = input.overdue === undefined ? false : oneOf(input.overdue, ['true', 'false'] as const) === 'true';
    return { view, filters, overdue };
  }

  async function overdueIds(actor: CrmActor, view: LeadView, filters: LeadFilters, now: Date) {
    const [calendarFor, { ownerHours }] = await Promise.all([settings.calendars(), settings.sla()]);
    const binds = new Binds();
    const where = whereLeads(actor, view, filters, binds);
    const rows = await store.run('SELECT id, region_code, status, status_changed_at FROM crm_leads WHERE ' + where +
      ' AND NOT ' + CONTACTED + ' AND status = ANY(' + binds.add(WAITING) + '::text[]) AND status_changed_at <= ' +
      binds.add(new Date(now.getTime() - ownerHours * HOUR).toISOString()) + '::timestamptz', binds.values);
    return rows.map(toLead).filter(lead => isOverdue(lead, false, now, calendarFor(lead.region), ownerHours)).map(lead => lead.id);
  }

  async function presenter(now: Date) {
    const [calendarFor, { ownerHours }] = await Promise.all([settings.calendars(), settings.sla()]);
    return (row: Row) => {
      const lead = toLead(row);
      return { ...publicLead(lead), overdue: isOverdue(lead, row.contacted === true, now, calendarFor(lead.region), ownerHours) };
    };
  }

  const countOf = (rows: Row[]) => Number(rows[0]?.total ?? 0);

  async function dedupCheck(actor: CrmActor, raw: unknown) {
    requireWritable(actor);
    const input = strictInput(raw, ['phone']);
    const phone = normalizePhone(input.phone);
    if (!phone) return { checked: false, reason: 'NO_VALID_PHONE', duplicate: false, sources: [] };
    const lead = await store.byPhone(phone);
    const visible = lead && canAccess(actor, lead);
    const sources: Row[] = [{
      source: 'leads', status: 'checked', matched: !!lead, masked: !!lead && !visible,
      reference: visible ? { id: lead.id, leadCode: lead.leadCode, company: lead.company } : null,
    }];
    for (const source of ['accounts', 'pool', 'upstream'] as const) {
      const lookup = deps.dedupSources?.[source];
      try {
        if (!lookup) throw new Error('not configured');
        const match = await lookup(phone);
        const shown = match?.scope && canAccess(actor, match.scope);
        sources.push({
          source, status: 'checked', matched: !!match, masked: !!match && !shown,
          reference: shown ? match.reference ?? null : null,
        });
      } catch {
        sources.push({ source, status: 'unavailable', matched: null, masked: false, reference: null });
      }
    }
    return {
      checked: true, duplicate: sources.some(item => item.matched === true),
      complete: sources.every(item => item.status === 'checked'), sources,
    };
  }

  return {
    async metadata(actor: CrmActor) {
      return {
        leadChannels: await settings.channels(),
        productLines: actor.productLines, region: actor.region, roles: actor.roles,
        views: hasManagementView(actor) ? ['personal', 'management'] : ['personal'],
        stages: LEAD_STAGES, transitions: STAGE_TRANSITIONS, grades: LEAD_GRADES,
        capabilities: {
          registryVerify: !!deps.registryLookup, convertToDeal: !!(deps.prepareDeal ?? deps.createDeal),
          dedupSources: ['leads', ...Object.keys(deps.dedupSources ?? {})],
        },
      };
    },

    async createLead(actor: CrmActor, raw: unknown) {
      const { companyName, ...input } = strictInput(raw, [...DRAFT_KEYS, 'companyName']);
      if (companyName !== undefined && companyName !== null) {
        if (input.company && input.company !== companyName) throw new LeadError(400, 'INVALID_ARGUMENTS');
        input.company = companyName;
      }
      if (!input.company && !input.phone) throw new LeadError(400, 'COMPANY_OR_PHONE_REQUIRED');
      if (!optionalNote(input, 'requirementSummary')) return intake(actor, 'create', input);

      // Short form. Check the whole request before an advisor is asked, then fill only what was left out.
      requireWritable(actor);
      input.eventKey ??= 'auto-' + randomBytes(16).toString('hex');
      eventKeyOf(input);
      const { region, productLine } = requireCreateScope(actor, input.region, input.productLine ?? actor.productLines[0]);
      const draft = draftOf('create', input);
      const suggested = await suggest(actor, {
        requirementSummary: draft.requirementSummary!, productLine: input.productLine ? productLine : null,
        source: optionalText(input, 'source', 60), intent: draft.intent, company: draft.company, phone: draft.phone,
        proxyPurchase: draft.proxyPurchase, designatedBrand: draft.designatedBrand,
      }, region);
      // An advisor may take a while. Read the grants again before anything is written.
      const current = deps.advisor ? await read(actor.id, actor.roles) : actor;
      return intake(current, 'create', input, [], undefined, suggested);
    },

    async suggestLead(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const input = strictInput(raw,
        ['requirementSummary', 'productLine', 'source', 'companyName', 'proxyPurchase', 'designatedBrand']);
      const requirementSummary = optionalNote(input, 'requirementSummary');
      if (!requirementSummary) throw new LeadError(400, 'REQUIREMENT_REQUIRED');
      const productLine = input.productLine === undefined || input.productLine === null || input.productLine === '' ? null
        : requireCreateScope(actor, undefined, input.productLine).productLine;
      const suggestion = await suggest(actor, {
        requirementSummary, productLine, source: optionalText(input, 'source', 60), intent: null,
        // The form requires a phone but never sends it here, so the preview assumes a valid one.
        company: optionalText(input, 'companyName'), phone: 'required',
        proxyPurchase: optionalFlag(input, 'proxyPurchase'), designatedBrand: optionalText(input, 'designatedBrand'),
      }, actor.region);
      return {
        ...suggestion,
        factors: suggestion.factors.map(item => item.key === 'phone' ? { ...item, reason: '按已填写有效手机号预估' } : item),
      };
    },

    async updateLead(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['leadId', 'eventKey', 'version', 'source', ...NOTE_KEYS, ...CONTACT_KEYS]);
      const version = versionOf(input);
      const source = input.source === undefined ? undefined : checkChannel(await settings.channels(), requiredText(input, 'source', 60));
      const notes = { ...notesOf(input), source };
      const keys = ([...NOTE_KEYS, 'source'] as const).filter(name => input[name] !== undefined);
      const contact = contactOf(input);
      const contactKeys = CONTACT_KEYS.filter(name => input[name] !== undefined);
      if (!keys.length && !contactKeys.length) throw new LeadError(400, 'INVALID_ARGUMENTS');
      try {
        return await mutate(actor, command(input, 'lead_update', within(EDITORS)), async (lead, tx) => {
          requireState(lead, version, LEAD_STATUSES.filter(status => !FINISHED_STATUSES.includes(status)));
          const patch: LeadPatch = Object.fromEntries([
            ...keys.map(name => [name, notes[name]]), ...contactKeys.map(name => [name, contact[name]]),
          ]);
          if (contactKeys.includes('phone')) {
            // The number identifies the lead for callbacks and duplicates. It can be added but not swapped.
            if (lead.phone && contact.phone !== lead.phone) throw new LeadError(409, 'PHONE_LOCKED');
            const holder = contact.phone ? await store.byPhone(contact.phone, tx) : undefined;
            if (holder && holder.id !== lead.id) throw new LeadError(409, 'PHONE_DUPLICATE');
            if (contact.phone) patch.needsConfirmation = lead.needsConfirmation.filter(name => name !== 'phone');
          }
          return {
            patch,
            detail: {
              changes: Object.fromEntries(keys.map(name => [name, { from: lead[name], to: notes[name] }])),
              // Names of the fields only. The timeline must not become a second copy of contact data.
              ...(contactKeys.length ? { contactFields: contactKeys } : {}),
            },
          };
        });
      } catch (error) {
        if (codeOf(error) === '23505') throw new LeadError(409, 'PHONE_DUPLICATE');
        throw error;
      }
    },

    async asrExtract(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, [...DRAFT_KEYS, 'recordingId', 'transcript']);
      if (typeof input.transcript !== 'string' || !input.transcript.trim()) throw new LeadError(400, 'TRANSCRIPT_REQUIRED');
      const content = fragmentsOf([{ type: 'voice', text: input.transcript }]);
      const extracted = extractLead(content, clock());
      const { phone: _phone, ...fields } = extracted;
      return { ...await intake(actor, 'asr_extract', input, content, extracted), extracted: fields };
    },

    async multimodalCapture(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, [...DRAFT_KEYS, 'recordingId', 'parts']);
      const content = fragmentsOf(input.parts);
      const extracted = extractLead(content, clock());
      const { phone: _phone, ...fields } = extracted;
      return { ...await intake(actor, 'multimodal_capture', input, content, extracted), extracted: fields };
    },

    async callbackMerge(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, [...DRAFT_KEYS, 'recordingId', 'segments']);
      const content = input.segments === undefined ? [] : fragmentsOf(input.segments);
      if (!content.length && !input.phone) throw new LeadError(400, 'CALLBACK_CONTENT_REQUIRED');
      return intake(actor, 'callback', input, content, content.length ? extractLead(content, clock()) : undefined);
    },

    async registryVerify(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['leadId', 'eventKey']);
      const cmd = command(input, 'registry_verify', within(EDITORS));
      const { lead, done } = await prepare(actor, cmd);
      if (done) return { ...done, skipped: false };
      if (isPlaceholderCompany(lead.company)) {
        return withOwner({ replayed: false, skipped: true, reason: 'PLACEHOLDER_COMPANY', lead: publicLead(lead, true) });
      }
      if (!deps.registryLookup) throw new LeadError(503, 'REGISTRY_NOT_CONFIGURED');
      let record: RegistryRecord | null;
      try {
        record = await deps.registryLookup(lead.company, lead.region);
      } catch {
        throw new LeadError(503, 'REGISTRY_UNAVAILABLE');
      }
      // The lookup may take a while. Read the grants again before the lead is locked and rechecked.
      const current = await read(actor.id, actor.roles);
      const matches = !!record && sameName(record.name, lead.company);
      const registryStatus = !record ? 'not_found' : matches && record.active ? 'verified' : 'mismatch';
      const result = await mutate(current, cmd, async locked => {
        if (locked.company !== lead.company) throw new LeadError(409, 'VERSION_CONFLICT');
        return {
          patch: { registryStatus },
          detail: {
            registryStatus, submittedName: lead.company, nameMatches: matches,
            registeredName: record && redactContactData(record.name), active: record?.active ?? null,
          },
        };
      });
      return { ...result, skipped: false };
    },

    dedupCheck,

    async prefillLeadFromMedia(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      if (!actor.roles.some(role => EDITORS.includes(role)) || !actor.productLines.length) throw new CrmDenied();
      const media = parseMedia(raw);
      const channels = await settings.channels();
      const lines = await settings.enabledLines(actor.productLines);
      const result = await recognizeMedia(media, { channels, lines }, clock(), deps.mediaEnv);
      if (!result.ok || !result.phone) return result;
      const current = await read(actor.id, actor.roles);
      if (!current.roles.some(role => EDITORS.includes(role))) throw new CrmDenied();
      const dedup = await dedupCheck(current, { phone: result.phone });
      return { ...result, dedup };
    },

    async scoreLead(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['leadId', 'eventKey']);
      return mutate(actor, command(input, 'score', within(EDITORS)), async (lead, _tx, _now, channels) => {
        const { score, grade, factors } = scoreLead(lead, channels);
        return { patch: {}, detail: { score, grade, factors } };
      });
    },

    async routeLead(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['leadId', 'eventKey', 'version']);
      const version = versionOf(input);
      const cmd = command(input, 'route', within(ROUTERS));
      const { lead, done } = await prepare(actor, cmd);
      if (done) return done;
      const statuses: LeadStatus[] = ['pending_triage', 'pending_dispatch'];
      requireState(lead, version, statuses);
      const { basis, owner, rule } = await findRoute(lead);
      requireRoleAccess(actor, ROUTERS, recordFor(owner, lead));
      const leader = await people.leader(lead, owner, true);
      return mutate(actor, cmd, async locked => {
        requireState(locked, version, statuses);
        const source = effectiveSource(locked);
        return {
          patch: {
            source, ownerId: owner.id, department: owner.department, team: owner.team, leaderId: leader?.id ?? null,
          },
          detail: { basis, rule, source, fromOwnerId: locked.ownerId, toOwnerId: owner.id },
        };
      });
    },

    async marketConfirm(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['leadId', 'eventKey', 'version', 'leaderId', 'source']);
      const version = versionOf(input);
      const leaderId = optionalId(input, 'leaderId');
      const source = optionalText(input, 'source', 60);
      if (source) checkChannel(await settings.channels(), source);
      const cmd = command(input, 'market_confirm', within(CONFIRMERS));
      const { lead, done } = await prepare(actor, cmd);
      if (done) return done;
      requireState(lead, version, ['pending_triage']);
      const leader = leaderId ? await people.explicitLeader(leaderId, lead) : await people.leader(lead, lead);
      if (!leader) throw new LeadError(409, 'LEADER_NOT_FOUND');
      requireRoleAccess(actor, CONFIRMERS, recordFor(leader, lead));
      const owner = await people.member(lead.ownerId);
      // Keep a routed salesperson of the same team. Everybody else hands over to the leader.
      const keep = owner && isSeller(owner) && covers(owner, lead) &&
        owner.department === leader.department && owner.team === leader.team;
      return mutate(actor, cmd, async locked => {
        requireState(locked, version, ['pending_triage']);
        const ownerId = keep ? locked.ownerId : leader.id;
        const confirmedSource = effectiveSource({ ...locked, source: source ?? locked.source });
        return {
          patch: {
            status: 'pending_dispatch', source: confirmedSource, leaderId: leader.id, ownerId,
            department: leader.department, team: leader.team,
          },
          detail: { leaderId: leader.id, source: confirmedSource, fromOwnerId: locked.ownerId, toOwnerId: ownerId },
        };
      });
    },

    async leaderReassign(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['leadId', 'eventKey', 'version', 'status', 'ownerId', 'reason']);
      const version = versionOf(input);
      const ownerId = requiredId(input, 'ownerId');
      const reason = requiredText(input, 'reason', 200);
      const statuses = input.status === undefined ? REASSIGNABLE : [oneOf(input.status, REASSIGNABLE)];
      const cmd = command(input, 'leader_reassign', requireReassign);
      const { lead, done } = await prepare(actor, cmd);
      if (done) return done;
      requireState(lead, version, statuses);
      const owner = await people.owner(actor, ownerId, lead, true);
      const leader = await people.leader(lead, owner, true);
      return mutate(actor, cmd, async (locked, _tx, now) => {
        requireState(locked, version, statuses);
        const sameTeam = locked.department === owner.department && locked.team === owner.team;
        return {
          patch: {
            ownerId: owner.id, department: owner.department, team: owner.team,
            leaderId: leader?.id ?? (sameTeam ? locked.leaderId : null),
            status: locked.status === 'pending_dispatch' ? 'assigned' : locked.status, statusChangedAt: now.toISOString(),
          },
          detail: {
            reason, from: { ownerId: locked.ownerId, department: locked.department, team: locked.team },
            to: { ownerId: owner.id, department: owner.department, team: owner.team },
          },
        };
      });
    },

    async advanceStage(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['leadId', 'eventKey', 'version', 'toStatus', 'reason']);
      const version = versionOf(input);
      const toStatus = oneOf(input.toStatus, LEAD_STATUSES);
      const reason = optionalText(input, 'reason', 200);
      const exit = toStatus === 'invalid' || toStatus === 'voided';
      if ((exit || toStatus === 'closed') && !reason) throw new LeadError(400, 'REASON_REQUIRED');
      const cmd = command(input, 'stage', (current, lead) => requireRoleAccess(current,
        lead.status === 'pending_triage' || lead.status === 'pending_dispatch' ? ROUTERS : STAGE_ROLES, lead));
      return mutate(actor, cmd, async (lead, tx, now) => {
        if (lead.version !== version) throw new LeadError(409, 'VERSION_CONFLICT');
        if (!STAGE_TRANSITIONS[lead.status].includes(toStatus)) throw new LeadError(409, 'ILLEGAL_TRANSITION');
        const patch: LeadPatch = { status: toStatus };
        if (exit) {
          patch[toStatus === 'invalid' ? 'invalidReason' : 'voidReason'] = reason;
          await audit(actor, {
            action: toStatus === 'invalid' ? 'crm.lead.invalidate' : 'crm.lead.void', targetType: 'crm_lead', targetId: lead.id,
            before: { status: lead.status, version: lead.version },
            after: { status: toStatus, version: lead.version + 1, reason },
          }, now, tx);
        }
        return { patch, detail: { from: lead.status, to: toStatus, reason } };
      });
    },

    async softDeleteLead(actor: CrmActor, raw: unknown) {
      return softDelete(actor, strictInput(raw, ['leadId', 'eventKey', 'version', 'reason']));
    },

    // Every lead commits on its own, so one stale version does not hold back the others.
    async softDeleteLeads(actor: CrmActor, raw: unknown) {
      requireDelete(actor);
      const input = strictInput(raw, ['eventKey', 'leads', 'reason']);
      const eventKey = eventKeyOf(input);
      if (eventKey.length > 90 || !Array.isArray(input.leads) || !input.leads.length || input.leads.length > DELETE_BATCH_MAX) {
        throw new LeadError(400, 'INVALID_ARGUMENTS');
      }
      const targets = input.leads.map(item => {
        const target = strictInput(item, ['leadId', 'version']);
        return { leadId: requiredId(target, 'leadId'), version: versionOf(target) };
      });
      if (new Set(targets.map(target => target.leadId)).size !== targets.length) throw new LeadError(400, 'INVALID_ARGUMENTS');
      const reason = optionalText(input, 'reason', 200);
      const deleted: string[] = [];
      const failed: { leadId: string; code: string }[] = [];
      for (const target of targets) {
        try {
          await softDelete(actor, { ...target, eventKey: eventKey + ':' + target.leadId, reason });
          deleted.push(target.leadId);
        } catch (error) {
          if (!(error instanceof LeadError || error instanceof CrmDenied)) throw error;
          failed.push({ leadId: target.leadId, code: error.code });
        }
      }
      return { deleted, failed };
    },

    async convertToDeal(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['leadId', 'eventKey', 'version', 'accountId']);
      const version = versionOf(input);
      const requested = optionalId(input, 'accountId');
      const cmd = command(input, 'convert', within(STAGE_ROLES));
      requireWritable(actor);
      const createDeal = await deps.prepareDeal?.(actor) ?? deps.createDeal;
      const channels = await settings.channels();
      return withOwner(await store.transact(async tx => {
        const lead = await store.byId(cmd.leadId, tx);
        cmd.guard(actor, lead);
        const event = await store.event('event_key', cmd.eventKey, tx);
        if (event) replayOf(event, cmd.hash, lead.id);
        // One conversion per lead, whichever event key asks for it.
        if (event || await store.conversion(lead.id, tx)) {
          return { replayed: true, dealId: lead.dealId, lead: publicLead(lead, true) };
        }
        requireState(lead, version, ['following', 'qualified']);
        if (!createDeal) throw new LeadError(503, 'DEAL_NOT_READY');
        if (requested && !deps.bindAccount) throw new LeadError(503, 'ACCOUNT_NOT_READY');
        const accountId = deps.bindAccount ? await deps.bindAccount(actor, lead, requested, tx) : lead.accountId;
        const { dealId } = await createDeal({ ...lead, accountId }, {
          transaction: tx, idempotencyKey: lead.leadCode, actor, eventKey: cmd.eventKey,
        });
        if (typeof dealId !== 'string' || !dealId) throw new LeadError(503, 'DEAL_NOT_READY');
        const now = clock();
        await store.insertEvent({
          leadId: lead.id, eventKey: cmd.eventKey, kind: 'convert', actorId: actor.id, recordingId: null,
          requestHash: cmd.hash, payload: { dealId, accountId, from: lead.status }, createdAt: now.toISOString(),
        }, tx);
        const updated = await store.updateLead(lead, { status: 'converted', dealId, accountId }, now, tx, channels);
        return { replayed: false, dealId, lead: publicLead(updated, true) };
      }));
    },

    async leadGet(actor: CrmActor, raw: unknown) {
      const lead = await store.byId(requiredId(strictInput(raw, ['leadId']), 'leadId'));
      requireRecordAccess(actor, lead);
      const calendar = (await settings.calendars())(lead.region);
      const [events, contacted, { ownerHours }, matchedAccount] = await Promise.all([
        store.events(lead.id), store.contacted(lead.id), settings.sla(), matchAccount(actor, lead),
      ]);
      const receiverOf = ({ kind, payload }: LeadEvent) => kind === 'leader_reassign'
        ? String((payload.to as { ownerId?: unknown } | undefined)?.ownerId ?? '') : '';
      const names = await people.names([lead.ownerId, ...events.flatMap(event => [event.actorId, receiverOf(event)])]);
      return {
        lead: {
          ...publicLead(lead, lead.ownerId === actor.id || canAccess(withoutReadOnlyRoles(actor), lead)),
          overdue: isOverdue(lead, contacted, clock(), calendar, ownerHours),
          ownerName: names.get(lead.ownerId) ?? null, matchedAccount,
        },
        events: events.map(event => ({
          id: event.id, kind: event.kind, actorId: event.actorId, payload: event.payload, createdAt: event.createdAt,
          actorName: names.get(event.actorId) ?? null, receiverName: names.get(receiverOf(event)) ?? null,
        })),
      };
    },

    // Names for the assignment menus, limited to members this actor could really hand the lead to.
    async leadAssignees(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['leadId', 'purpose']);
      const purpose = oneOf(input.purpose, ['owner', 'leader'] as const);
      const lead = await store.byId(requiredId(input, 'leadId'));
      if (purpose === 'owner') requireReassign(actor, lead);
      else requireRoleAccess(actor, CONFIRMERS, lead);
      const allowed = purpose === 'owner' ? APPROVERS : CONFIRMERS;
      const scoped = { ...actor, roles: actor.roles.filter(role => allowed.includes(role)) };
      const members = (await people.candidates(lead, purpose)).filter(member =>
        canAccess(scoped, recordFor(member, lead)) && !(purpose === 'owner' && member.id === lead.ownerId));
      const names = await people.names(members.map(member => member.id));
      const nameOf = (member: CrmActor) => names.get(member.id) ?? '未命名成员';
      const seen = new Map<string, number>();
      return {
        items: members.map(member => {
          const name = nameOf(member);
          // People who share a name are told apart by their team.
          const label = names.has(member.id) && members.filter(other => nameOf(other) === name).length === 1
            ? name : name + '（' + member.team + '）';
          const count = (seen.get(label) ?? 0) + 1;
          seen.set(label, count);
          return { id: member.id, name: count > 1 ? label + ' ' + count : label };
        }),
      };
    },

    async leadList(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, [...FILTER_KEYS, 'page', 'pageSize']);
      const { view, filters, overdue } = filtersOf(actor, input);
      const number = (key: string, fallback: number, max: number) => {
        const value = input[key] === undefined ? fallback : Number(input[key]);
        if (!Number.isInteger(value) || value < 1 || value > max) throw new LeadError(400, 'INVALID_ARGUMENTS');
        return value;
      };
      const page = number('page', 1, 100_000);
      const pageSize = number('pageSize', 20, 100);
      const now = clock();
      const binds = new Binds();
      let where = whereLeads(actor, view, filters, binds);
      if (overdue) where += ' AND id = ANY(' + binds.add(await overdueIds(actor, view, filters, now)) + '::bigint[])';
      const total = countOf(await store.run('SELECT count(*)::int AS total FROM crm_leads WHERE ' + where, binds.values));
      let emptyReason: 'NO_DATA' | 'NO_MATCH' | null = null;
      if (!total) {
        const all = new Binds();
        const any = await store.run('SELECT count(*)::int AS total FROM crm_leads WHERE ' + whereLeads(actor, view, {}, all), all.values);
        emptyReason = countOf(any) ? 'NO_MATCH' : 'NO_DATA';
      }
      const rows = await store.run('SELECT *, (SELECT count(*)::int FROM crm_lead_events e WHERE e.lead_id = crm_leads.id ' +
        "AND e.kind IN ('callback_review_required', 'duplicate_review_required')) AS review_count, " + CONTACTED + ' AS contacted FROM crm_leads WHERE ' + where +
        ' ORDER BY updated_at DESC, id DESC LIMIT ' + binds.add(pageSize) + '::int OFFSET ' +
        binds.add((page - 1) * pageSize) + '::int', binds.values);
      const present = await presenter(now);
      return {
        view, page, pageSize, total, emptyReason,
        items: await people.named(rows.map(row => ({ ...present(row), reviewCount: Number(row.review_count) }))),
      };
    },

    async leadAnalytics(actor: CrmActor, raw: unknown) {
      const { view, filters, overdue } = filtersOf(actor, strictInput(raw, FILTER_KEYS));
      const now = clock();
      const late = await overdueIds(actor, view, filters, now);
      const binds = new Binds();
      let where = whereLeads(actor, view, filters, binds);
      if (overdue) where += ' AND id = ANY(' + binds.add(late) + '::bigint[])';
      const rows = await store.run('SELECT status, grade, source, count(*)::int AS total FROM crm_leads WHERE ' + where +
        ' GROUP BY status, grade, source', binds.values);
      const sum = (key: string) => rows.reduce<Record<string, number>>((counts, row) => {
        const name = String(row[key]);
        return { ...counts, [name]: (counts[name] ?? 0) + Number(row.total) };
      }, {});
      return {
        view, total: rows.reduce((total, row) => total + Number(row.total), 0), overdue: late.length,
        byStatus: sum('status'), byGrade: sum('grade'), bySource: sum('source'),
        overdueRule: { workHours: (await settings.sla()).ownerHours, holidaysConfigured: (await settings.calendars())(actor.region).configured },
      };
    },

    async stageBoard(actor: CrmActor, raw: unknown) {
      const { view, filters, overdue } = filtersOf(actor, strictInput(raw, FILTER_KEYS));
      const now = clock();
      const binds = new Binds();
      let where = whereLeads(actor, view, filters, binds);
      if (overdue) where += ' AND id = ANY(' + binds.add(await overdueIds(actor, view, filters, now)) + '::bigint[])';
      const rows = await store.run('SELECT * FROM (SELECT *, count(*) OVER (PARTITION BY status)::int AS stage_count, ' +
        'row_number() OVER (PARTITION BY status ORDER BY updated_at DESC, id DESC) AS stage_rank, ' +
        CONTACTED + ' AS contacted FROM crm_leads WHERE ' + where +
        ') board WHERE stage_rank <= 50 ORDER BY stage_rank', binds.values);
      const present = await presenter(now);
      const cards = await people.named(rows.map(present));
      return {
        view,
        stages: LEAD_STAGES.filter(stage => stage.status !== 'voided' || filters.status === 'voided').map(stage => {
          const first = rows.find(row => row.status === stage.status);
          return {
            ...stage, count: Number(first?.stage_count ?? 0), transitions: STAGE_TRANSITIONS[stage.status],
            items: cards.filter(card => card.status === stage.status),
          };
        }),
      };
    },
  };
}

export type LeadService = ReturnType<typeof createLeadService>;
