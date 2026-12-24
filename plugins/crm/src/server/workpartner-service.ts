import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { OPEN_STAGES } from '../shared/deal-domain';
import { redactContactData, redactLeadNote } from '../shared/lead-domain';
import { CrmDenied, type ActorReader, type CrmActor } from './access';
import { PARTNER_EVENTS, TIMELINE_NOTE } from './account-digest';
import { createAccountStore, plainName } from './account-store';
import { createDealSettings, type CrmAction } from './deal-settings';
import { dealScope } from './deal-store';
import {
  LeadError, oneOf, optionalFlag, optionalKey, requestHash, requiredId, strictInput, type Input,
} from './lead-input';
import { Binds, inPool, type Row, type Tx } from './lead-store';
import { ensurePartnerKeys } from './schema';
import { parseAttachments, type AttachmentTransfer, type StoredAttachment } from './workpartner-attachments';
import { confirmationText } from './workpartner-card';
import { readFollowup, type BusinessChange } from './workpartner-text';

// Who asks, as proven by the entry. Nothing of it ever comes from the arguments of a tool.
export interface PartnerSubject {
  userId: string;
  // The active roles of a session or key. They can only narrow the live grants.
  roles?: readonly string[];
  clientId: string;
  // Stays the same when the client repeats a request.
  requestKey?: string | null;
}

export interface Candidate {
  entity_key: string;
  type: 'account' | 'deal';
  label: string;
}

export interface DraftView {
  status: string;
  draft_id: string;
  expires_at: string;
  summary: string;
  next_action: string | null;
  candidates: Candidate[];
  selected_entity_key: string | null;
  business_changes: BusinessChange[];
  confirmation_text: string;
  replayed: boolean;
}

interface DraftContent {
  summary: string;
  nextAction: string | null;
  candidates: Candidate[];
  selected: string | null;
  changes: BusinessChange[];
  attachments: StoredAttachment[];
}

const READ: CrmAction[] = ['deal.mcp_read', 'deal.read'];
const WRITE: CrmAction[] = ['deal.mcp_write', 'deal.write'];
const MODES = ['commit', 'followup_only', 'discard'] as const;
const LIMIT = 10;
const UNDO_MINUTES = 30;

const iso = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();
const invalid = () => new LeadError(400, 'INVALID_ARGUMENTS');

// Letters only. A run of digits could look like a phone number to the filters on the way out.
const newDraftId = () => 'wpd_' + randomBytes(16).toString('hex').replace(/[0-9a-f]/g, digit =>
  String.fromCharCode(97 + parseInt(digit, 16)));

function draftIdOf(input: Input) {
  if (typeof input.draft_id !== 'string' || !/^wpd_[a-p]{32}$/.test(input.draft_id)) throw invalid();
  return input.draft_id;
}

function entityKeyOf(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || !/^(?:account|deal):[1-9]\d{0,18}$/.test(raw)) throw invalid();
  requiredId({ id: raw.split(':')[1] }, 'id');
  return raw;
}

function textOf(input: Input, key: string, max: number): string | null {
  const raw = input[key];
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || raw.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(raw)) throw invalid();
  return raw.trim() || null;
}

const masked = (name: unknown) => [...redactContactData(String(name))].slice(0, 2).join('') + '***';
const candidateOf = (type: Candidate['type'], row: Row): Candidate => ({
  entity_key: type + ':' + String(row.id), type,
  label: [masked(row.name), type === 'account' ? '客户' : '商机', String(row.code).slice(-4)].join(' · '),
});

// The part of a company name that people actually say, compared without case and blanks.
const LEGAL_FORM = "'(股份|有限责任公司|有限公司|集团|公司)+$'";
const PLACE = "'^(中国|北京|上海|天津|重庆|广州|深圳|杭州|南京|苏州|成都|武汉|西安|.{2,3}(省|市))'";
const spokenName = 'regexp_replace(' + plainName('name') + ', ' + LEGAL_FORM + ", '')";
const shortName = 'regexp_replace(' + spokenName + ', ' + PLACE + ", '')";
const dealName = 'regexp_replace(' + plainName('name') + ", '商机$', '')";

// Only what the member owns or was invited to work on, in every role. A customer in the pool belongs to nobody.
function accountFilter(actor: CrmActor, binds: Binds) {
  const me = binds.add(actor.id) + '::bigint';
  return '(product_line = ANY(' + binds.add(actor.productLines) + '::text[]) AND (owner_id = ' + me + ' OR EXISTS (SELECT 1 FROM ' +
    'crm_account_collaborators c WHERE c.account_id = crm_accounts.id AND c.user_id = ' + me + " AND c.access_level = 'collaborate')) " +
    'AND merged_into_id IS NULL AND NOT ' + inPool('crm_accounts.id') + ')';
}

const dealFilter = (actor: CrmActor, binds: Binds) => '(' + dealScope(actor, binds, 'personal') + ' AND stage = ANY(' +
  binds.add(OPEN_STAGES) + '::text[]) AND NOT ' + inPool('crm_deals.account_id') + ')';

export function createPartnerService(db: Database, read: ActorReader, { now: clock = () => new Date(), transfer }: {
  now?: () => Date; transfer?: AttachmentTransfer;
} = {}) {
  const { run, transact, lock, audit } = createAccountStore(db);
  const settings = createDealSettings(run);

  // Refusals are part of the immutable log too, with their code and nothing of the request.
  async function reportFailure(userId: string, action: string, error: unknown) {
    const known = error instanceof CrmDenied || error instanceof LeadError;
    if (known && error.code === 'AUDIT_UNAVAILABLE') return;
    await transact(tx => audit({ id: /^[1-9]\d{0,18}$/.test(userId) ? userId : '0' }, {
      action: 'crm.workpartner.' + action, targetType: 'crm_wp_bridge', targetId: action,
      status: known && [401, 403].includes(error.status) ? 'denied' : 'error', after: { code: known ? error.code : 'INTERNAL_ERROR' },
    }, clock(), tx));
  }

  // Identity, roles and policy are read again for every call of either entry.
  async function guarded<T>(subject: PartnerSubject, action: string, needs: CrmAction[], work: (actor: CrmActor) => Promise<T>) {
    try {
      const actor = await read(subject.userId, subject.roles);
      return await work(await settings.authorize(actor, ...needs));
    } catch (error) {
      await reportFailure(subject.userId, action, error);
      throw error;
    }
  }

  const succeed = (actor: CrmActor, action: string, targetId: string, after: Row, tx: Tx, before?: Row) => audit(actor, {
    action: 'crm.workpartner.' + action, targetType: 'crm_wp_followup', targetId, before, after,
  }, clock(), tx);

  async function byKey(actor: CrmActor, key: string, tx?: Tx) {
    const [type, id] = key.split(':') as [Candidate['type'], string];
    const binds = new Binds();
    const [row] = await run(type === 'deal'
      ? 'SELECT id, name, deal_code AS code, account_id FROM crm_deals WHERE id = ' + binds.add(id) + '::bigint AND ' + dealFilter(actor, binds)
      : 'SELECT id, name, account_code AS code, id AS account_id FROM crm_accounts WHERE id = ' + binds.add(id) + '::bigint AND ' +
        accountFilter(actor, binds), binds.values, tx);
    // A missing record answers like a foreign one.
    if (!row) throw new CrmDenied();
    return { candidate: candidateOf(type, row), accountId: String(row.account_id), dealId: type === 'deal' ? id : null };
  }

  async function find(actor: CrmActor, { text, hint, key }: { text: string; hint: string | null; key: string | null }) {
    if (key) return { candidates: [(await byKey(actor, key)).candidate], selected: key };
    const plain = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s/g, '');
    const spoken = plain(hint ?? text);
    if (!spoken) return { candidates: [], selected: null };

    const files = new Binds();
    const said = files.add(spoken) + '::text';
    const mentions = (name: string) => '(char_length(' + name + ') >= 2 AND strpos(' + said + ', ' + name + ') > 0)';
    const accounts = await run('SELECT id, name, account_code AS code FROM crm_accounts WHERE ' + accountFilter(actor, files) + ' AND (' +
      mentions(spokenName) + ' OR ' + mentions(shortName) + ' OR strpos(' + said + ', lower(account_code)) > 0' +
      (hint ? ' OR strpos(' + plainName('name') + ', ' + said + ') > 0' : '') + ') ORDER BY updated_at DESC, id DESC LIMIT ' + LIMIT, files.values);

    const open = new Binds();
    const words = open.add(spoken) + '::text';
    const named = '((char_length(' + dealName + ') >= 2 AND strpos(' + words + ', ' + dealName + ') > 0) OR strpos(' + words +
      ', lower(deal_code)) > 0' + (hint ? ' OR strpos(' + plainName('name') + ', ' + words + ') > 0' : '') + ')';
    const deals = await run('SELECT id, name, deal_code AS code, account_id, ' + named + ' AS named FROM crm_deals WHERE ' +
      dealFilter(actor, open) + ' AND (' + named + ' OR account_id = ANY(' + open.add(accounts.map(row => row.id)) + '::bigint[])) ' +
      'ORDER BY named DESC, updated_at DESC, id DESC LIMIT ' + LIMIT, open.values);

    // One customer or one deal that the text names is a clear answer. Anything else is left to the member.
    const exact = deals.filter(row => row.named === true);
    const single = exact.length === 1 && accounts.every(row => String(row.id) === String(exact[0].account_id)) ? 'deal:' + String(exact[0].id)
      : !exact.length && accounts.length === 1 ? 'account:' + String(accounts[0].id) : null;
    return {
      candidates: [...accounts.map(row => candidateOf('account', row)), ...deals.map(row => candidateOf('deal', row))], selected: single,
    };
  }

  function draftView(row: Row, replayed: boolean): DraftView {
    const { summary, nextAction, candidates, selected, changes } = row.content as DraftContent;
    const view = {
      status: String(row.status), draft_id: String(row.draft_id), expires_at: iso(row.expires_at), summary, next_action: nextAction,
      candidates, selected_entity_key: selected, business_changes: changes, replayed,
    };
    return { ...view, confirmation_text: confirmationText(view) };
  }

  // Locks the draft first and judges it by the clock of the database.
  async function lockDraft(actor: CrmActor, draftId: string, tx: Tx) {
    await run('SELECT draft_id FROM crm_wp_followup_drafts WHERE draft_id = $1 AND owner_id = $2::bigint FOR UPDATE', [draftId, actor.id], tx);
    const [row] = await run('SELECT *, expires_at <= clock_timestamp() AS expired FROM crm_wp_followup_drafts WHERE draft_id = $1 ' +
      'AND owner_id = $2::bigint', [draftId, actor.id], tx);
    if (!row) throw new CrmDenied();
    return row;
  }

  function receipt(row: Row, replayed: boolean) {
    const { candidates, changes } = row.content as DraftContent;
    const key = row.deal_id ? 'deal:' + String(row.deal_id) : 'account:' + String(row.account_id);
    const committedAt = iso(row.committed_at);
    return {
      status: 'committed' as const, draft_id: String(row.draft_id), followup_id: String(row.followup_id), mode: String(row.mode),
      entity: candidates.find(item => item.entity_key === key) ?? null, committed_at: committedAt,
      undo_until: new Date(Date.parse(committedAt) + UNDO_MINUTES * 60_000).toISOString(), replayed,
      // Changes of a deal are only noted. They are made on its page, with its own checks.
      business_changes: { mentioned: changes, applied: false },
    };
  }

  // Files merged into this customer bring their events along.
  const family = async (accountId: string, tx: Tx) => (await run('SELECT id FROM crm_accounts WHERE id = $1::bigint OR merged_into_id = $1::bigint',
    [accountId], tx)).map(row => String(row.id));

  async function resolve(subject: PartnerSubject, raw: unknown) {
    return guarded(subject, 'resolve', READ, async actor => {
      const input = strictInput(raw, ['text', 'entity_hint', 'entity_key']);
      const text = textOf(input, 'text', 2_000);
      const hint = textOf(input, 'entity_hint', 60);
      const key = entityKeyOf(input.entity_key);
      if (!text && !hint && !key) throw invalid();
      const { candidates, selected } = await find(actor, { text: text ?? '', hint, key });
      await transact(tx => succeed(actor, 'resolve', 'context', { candidates: candidates.map(item => item.entity_key) }, tx));
      return { candidates, selected_entity_key: selected, ambiguous: candidates.length > 0 && !selected };
    });
  }

  async function prepare(subject: PartnerSubject, raw: unknown) {
    return guarded(subject, 'prepare', [...READ, ...WRITE], async actor => {
      const input = strictInput(raw, ['text', 'entity_hint', 'entity_key', 'summary', 'next_action', 'idempotency_key', 'attachments']);
      const text = textOf(input, 'text', 2_000);
      if (!text) throw invalid();
      const hint = textOf(input, 'entity_hint', 60);
      const key = entityKeyOf(input.entity_key);
      const summary = textOf(input, 'summary', 2_000);
      const nextAction = textOf(input, 'next_action', 200);
      const files = parseAttachments(input.attachments);
      // Text can still be sent alone while nobody issues signed links.
      if (files.length && !transfer) throw new LeadError(503, 'ATTACHMENT_SIGNER_UNAVAILABLE');
      const { idempotency_key: _key, ...request } = input;
      const hash = requestHash('wp_followup', request);
      // The key belongs to the member, so nobody can meet the draft of somebody else through it.
      const idempotencyKey = createHash('sha256')
        .update(JSON.stringify([actor.id, optionalKey(input, 'idempotency_key') ?? subject.requestKey ?? randomUUID()])).digest('hex');
      await ensurePartnerKeys(db);

      const known = async (tx?: Tx) => {
        const [row] = await run('SELECT * FROM crm_wp_followup_drafts WHERE client_id = $1 AND idempotency_key = $2',
          [subject.clientId, idempotencyKey], tx);
        if (!row) return undefined;
        if (row.request_hash !== hash) throw new LeadError(409, 'IDEMPOTENCY_CONFLICT');
        return draftView(row, true);
      };
      const earlier = await known();
      if (earlier) return earlier;

      const parsed = readFollowup(text);
      const found = parsed.text ? await find(actor, { text: parsed.text, hint, key }) : { candidates: [], selected: null };
      if (!parsed.text || !parsed.relevant && !found.candidates.length) {
        const reason = parsed.expense ? 'expense' : 'chitchat';
        await transact(tx => succeed(actor, 'prepare', 'skipped', { reason }, tx));
        return { status: 'skipped' as const, reason };
      }
      if (!found.candidates.length) throw new LeadError(422, 'ENTITY_NOT_FOUND');
      const content: DraftContent = {
        ...found, summary: summary ? redactLeadNote(summary) : parsed.text, changes: parsed.changes,
        nextAction: nextAction ? redactLeadNote(nextAction) : parsed.nextAction,
        attachments: files.length ? await transfer!(files, actor.id) : [],
      };
      return transact(async tx => {
        const [row] = await run('INSERT INTO crm_wp_followup_drafts (draft_id, client_id, idempotency_key, request_hash, owner_id, status, content, ' +
          "created_at, expires_at, updated_at) VALUES ($1, $2, $3, $4, $5::bigint, 'pending', $6::jsonb, clock_timestamp(), " +
          "clock_timestamp() + interval '24 hours', clock_timestamp()) ON CONFLICT (client_id, idempotency_key) DO NOTHING RETURNING *",
        [newDraftId(), subject.clientId, idempotencyKey, hash, actor.id, JSON.stringify(content)], tx);
        if (!row) {
          const winner = await known(tx);
          if (!winner) throw new LeadError(409, 'WRITE_CONFLICT');
          return winner;
        }
        await succeed(actor, 'prepare', String(row.draft_id), {
          candidates: found.candidates.map(item => item.entity_key), selected: found.selected, changes: parsed.changes,
        }, tx);
        return draftView(row, false);
      });
    });
  }

  async function commit(subject: PartnerSubject, raw: unknown) {
    return guarded(subject, 'commit', WRITE, async actor => {
      const input = strictInput(raw, ['draft_id', 'mode', 'explicit_confirm', 'selected_entity_key', 'overrides']);
      const draftId = draftIdOf(input);
      const mode = oneOf(input.mode ?? 'commit', MODES);
      const confirmed = optionalFlag(input, 'explicit_confirm');
      const overrides = input.overrides === undefined || input.overrides === null ? {} : strictInput(input.overrides, ['selected_entity_key']);
      // The choice made in the list wins over the one a button was drawn with.
      const requested = entityKeyOf(overrides.selected_entity_key) ?? entityKeyOf(input.selected_entity_key);
      if (mode === 'commit' && !confirmed) throw new LeadError(409, 'CONFIRMATION_REQUIRED');
      await ensurePartnerKeys(db);

      return transact(async tx => {
        const draft = await lockDraft(actor, draftId, tx);
        const content = draft.content as DraftContent;
        if (draft.status === 'committed') {
          const before = receipt(draft, true);
          const key = draft.deal_id ? 'deal:' + String(draft.deal_id) : 'account:' + String(draft.account_id);
          if (mode !== draft.mode || requested && requested !== key) throw new LeadError(409, 'DRAFT_ALREADY_COMMITTED');
          return before;
        }
        if (draft.status === 'discarded') {
          if (mode !== 'discard') throw new LeadError(409, 'DRAFT_DISCARDED');
          return { status: 'discarded' as const, draft_id: draftId, replayed: true };
        }
        if (draft.status !== 'pending') throw new LeadError(409, 'DRAFT_UNDONE');
        if (draft.expired) throw new LeadError(409, 'DRAFT_EXPIRED');

        if (mode === 'discard') {
          await run("UPDATE crm_wp_followup_drafts SET status = 'discarded', mode = $2, updated_at = clock_timestamp() WHERE draft_id = $1",
            [draftId, mode], tx);
          await succeed(actor, 'discard', draftId, { status: 'discarded' }, tx, { status: 'pending' });
          return { status: 'discarded' as const, draft_id: draftId, replayed: false };
        }

        const key = requested ?? content.selected;
        if (!key) throw new LeadError(422, 'ENTITY_AMBIGUOUS');
        if (!content.candidates.some(item => item.entity_key === key)) throw new CrmDenied('ENTITY_NOT_OFFERED');
        // Lock first and check afterwards in a new statement, so that a revoked grant is seen as revoked.
        const [type, id] = key.split(':');
        if (type === 'deal') await run('SELECT id FROM crm_deals WHERE id = $1::bigint FOR UPDATE', [id], tx);
        const accountId = type === 'account' ? id : (await byKey(actor, key, tx)).accountId;
        const [file] = await run('SELECT last_follow_at FROM crm_accounts WHERE id = $1::bigint FOR UPDATE', [accountId], tx);
        const target = await byKey(actor, key, tx);
        const files = await family(accountId, tx);

        // What the customer goes back to when this one is taken back. An earlier follow-up may be taken back as well,
        // so its own time never serves as the fallback of the next.
        const last = file.last_follow_at ? iso(file.last_follow_at) : null;
        const [previous] = last ? await run("SELECT e.payload->>'followBase' AS base" + PARTNER_EVENTS + 'AND d.account_id = ANY($1::bigint[]) ' +
          'AND e.created_at = $2::timestamptz LIMIT 1', [files, last], tx) : [];
        const followBase = previous ? previous.base ?? null : last;

        const [time] = await run("SELECT date_trunc('milliseconds', clock_timestamp()) AS at", [], tx);
        const at = iso(time.at);
        const note = content.summary + (content.nextAction ? '\n下一步：' + content.nextAction : '');
        const [event] = await run('INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, request_hash, payload, created_at, ' +
          "wp_draft_id, wp_status) VALUES (NULL, $1, 'wp_followup', $2::bigint, $3, $4::jsonb, $5::timestamptz, $6, 'active') " +
          'ON CONFLICT (wp_draft_id) DO NOTHING RETURNING id', ['wp:' + draftId, actor.id, requestHash('wp_commit', { draftId, mode, key }),
          JSON.stringify({ note, followBase, attachments: content.attachments, confirmedChanges: mode === 'commit' ? content.changes : [] }),
          at, draftId], tx);
        if (!event) throw new LeadError(409, 'WRITE_CONFLICT');
        await run('UPDATE crm_accounts SET last_follow_at = GREATEST(last_follow_at, $2::timestamptz) WHERE id = $1::bigint', [accountId, at], tx);
        const [saved] = await run("UPDATE crm_wp_followup_drafts SET status = 'committed', mode = $2, account_id = $3::bigint, " +
          'deal_id = $4::bigint, followup_id = $5::bigint, committed_at = $6::timestamptz, updated_at = $6::timestamptz WHERE draft_id = $1 RETURNING *',
        [draftId, mode, accountId, target.dealId, event.id, at], tx);
        await succeed(actor, 'commit', draftId, {
          status: 'committed', followupId: String(event.id), entity: key, mode, changes: content.changes,
        }, tx, { status: 'pending' });
        return receipt(saved, false);
      });
    });
  }

  async function undo(subject: PartnerSubject, raw: unknown) {
    return guarded(subject, 'undo', WRITE, async actor => {
      const followupId = requiredId(strictInput(raw, ['followup_id']), 'followup_id');
      return transact(async tx => {
        await lock('wp-followup:' + followupId, tx);
        await run('SELECT id FROM crm_lead_events WHERE id = $1::bigint AND wp_draft_id IS NOT NULL FOR UPDATE', [followupId], tx);
        const [event] = await run('SELECT e.wp_status, e.created_at, e.payload, d.draft_id, d.account_id, ' +
          "e.created_at + $3::integer * interval '1 minute' < clock_timestamp() AS late FROM crm_lead_events e " +
          'JOIN crm_wp_followup_drafts d ON d.draft_id = e.wp_draft_id WHERE e.id = $1::bigint AND d.owner_id = $2::bigint',
        [followupId, actor.id, UNDO_MINUTES], tx);
        // The record of somebody else and a missing one answer alike.
        if (!event) throw new CrmDenied();
        if (event.wp_status !== 'active') throw new LeadError(409, 'FOLLOWUP_ALREADY_UNDONE');
        if (event.late) throw new LeadError(409, 'UNDO_WINDOW_CLOSED');

        await run("UPDATE crm_lead_events SET wp_status = 'undone', wp_undone_at = clock_timestamp() WHERE id = $1::bigint", [followupId], tx);
        await run("UPDATE crm_wp_followup_drafts SET status = 'undone', updated_at = clock_timestamp() WHERE draft_id = $1", [event.draft_id], tx);
        // The customer may have been merged into another one since.
        const [file] = await run('SELECT id, last_follow_at FROM crm_accounts WHERE id = (SELECT COALESCE(merged_into_id, id) FROM crm_accounts ' +
          'WHERE id = $1::bigint) FOR UPDATE', [event.account_id], tx);
        const at = iso(event.created_at);
        // Any later contact stands on its own.
        if (file?.last_follow_at && iso(file.last_follow_at) === at) {
          const files = await family(String(file.id), tx);
          await run('UPDATE crm_accounts SET last_follow_at = GREATEST($2::timestamptz, (SELECT max(created_at) FROM sw_governance_audit_logs ' +
            "WHERE action = $3 AND target_type = 'crm_account' AND target_id = ANY($4::text[])), (SELECT max(e.created_at)" + PARTNER_EVENTS +
            'AND d.account_id = ANY($4::text[]::bigint[]))) WHERE id = $1::bigint',
          [file.id, (event.payload as Row).followBase ?? null, TIMELINE_NOTE, files], tx);
        }
        await succeed(actor, 'undo', String(event.draft_id), { status: 'undone', followupId }, tx, { status: 'committed' });
        return { status: 'undone' as const, followup_id: followupId, draft_id: String(event.draft_id) };
      });
    });
  }

  return {
    resolve, prepare, commit, undo, reportFailure,

    // Lists nothing to a member who could not use it.
    listTools: <T>(subject: PartnerSubject, tools: T) => guarded(subject, 'tools', [...READ, ...WRITE], async actor => {
      await transact(tx => succeed(actor, 'tools', 'catalog', {}, tx));
      return tools;
    }),
  };
}

export type PartnerService = ReturnType<typeof createPartnerService>;
