import { randomBytes } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { workingHoursBetween } from '../../../workbench-shell/src/shared/platform-config';
import {
  amountOf, CONTROL_LEVELS, DEAL_COLUMNS, DEAL_STAGE_KEYS, DEAL_STAGES, DEAL_TRANSITIONS, isClosed, MAX_CENTS, OPEN_STAGES,
  PRICED_STAGES, PRIORITY_GRADES, toCents, type DealSettings, type DealStage,
} from '../shared/deal-domain';
import { CrmDenied, requireCreateScope, requireWritable, scopeKey, type ActorReader, type CrmActor } from './access';
import { accountScope, createAccountStore, publicContact, toContact, type Account } from './account-store';
import { createBlockerActions, type BlockerDependencies } from './deal-blockers';
import { createDealSettings, DEAL_ACTIONS, dealHealth, type DealAction } from './deal-settings';
import {
  createDealStore, dealScope, deriveDeal, maskedDeal, publicDeal, toDeal, type Deal, type DealAttachment,
} from './deal-store';
import { createTimelineActions } from './deal-timeline';
import {
  eventKeyOf, LeadError, oneOf, optionalDate, optionalFlag, optionalId, optionalNote, optionalText, requiredId, requiredText,
  strictInput, versionOf, type Input,
} from './lead-input';
import { createPeople, recordFor } from './lead-people';
import { Binds, hasManagementView, type Lead, type LeadView, type Row, type Tx } from './lead-store';
import { ensureDealKeys } from './schema';

export interface DealDependencies extends BlockerDependencies {
  now?: () => Date;
  unionId: (userId: string) => Promise<string | null>;
}

export interface ConversionContext {
  transaction: Tx;
  actor: CrmActor;
  eventKey: string;
}

const DAY = 86_400_000;
const ITEMS_MAX = 100;
const EDITABLE = ['name', 'amount', 'expectedEndDate', 'nextAction', 'nextActionDueAt', 'requirementSummary', 'reviewSummary'] as const;
type Editable = typeof EDITABLE[number];
const FILTERS = ['view', 'stage', 'controlLevel', 'priorityGrade', 'keyDeal', 'starred', 'health', 'accountId', 'ownerId',
  'productLine', 'region', 'keyword'];

function moneyOf(input: Input, key: string): number | null {
  const raw = input[key];
  if (raw === undefined || raw === null || raw === '') return null;
  const cents = toCents(raw);
  if (cents === undefined) throw new LeadError(400, 'INVALID_AMOUNT');
  return cents;
}

const parsers: Record<Editable, (input: Input) => Partial<Deal>> = {
  name: input => ({ name: requiredText(input, 'name') }),
  amount: input => ({ amount: moneyOf(input, 'amount') ?? 0 }),
  expectedEndDate: input => ({ expectedEndDate: optionalDate(input, 'expectedEndDate') }),
  nextAction: input => ({ nextAction: optionalText(input, 'nextAction', 200) }),
  nextActionDueAt: input => ({ nextActionDueAt: optionalDate(input, 'nextActionDueAt') }),
  requirementSummary: input => ({ requirementSummary: optionalNote(input, 'requirementSummary') }),
  reviewSummary: input => ({ reviewSummary: optionalNote(input, 'reviewSummary') }),
};
const parse = (input: Input, keys: readonly Editable[]) =>
  Object.assign({}, ...keys.map(key => parsers[key](input))) as Partial<Deal>;

function listOf(input: Input, key: string, max: number): unknown[] {
  const raw = input[key];
  if (!Array.isArray(raw) || raw.length > max) throw new LeadError(400, 'INVALID_ARGUMENTS');
  return raw;
}

const flagOf = (input: Input, key: string) => input[key] === undefined ? undefined : oneOf(input[key], ['true', 'false'] as const) === 'true';

function numberOf(input: Input, key: string, fallback: number, max: number) {
  const value = input[key] === undefined ? fallback : Number(input[key]);
  if (!Number.isInteger(value) || value < 1 || value > max) throw new LeadError(400, 'INVALID_ARGUMENTS');
  return value;
}

interface Change {
  patch: Partial<Deal>;
  action: string;
  detail?: Row;
}

export function createDealService(db: Database, read: ActorReader, deps: DealDependencies) {
  const accounts = createAccountStore(db);
  const { run, transact, audit } = accounts;
  const store = createDealStore(accounts);
  const settings = createDealSettings(run);
  const people = createPeople(db, read);
  const clock = deps.now ?? (() => new Date());
  const ready = () => ensureDealKeys(db);
  const blockers = createBlockerActions(accounts, store, settings, read, deps, ready, clock, people.names);

  async function withOwner<R extends { deal: { ownerId: string } }>(result: R): Promise<R & { deal: R['deal'] & { ownerName: string | null } }> {
    return { ...result, deal: (await people.named([result.deal]))[0] };
  }

  // Lock, scope, version, change, derived figures and audit entry, in this order and in one transaction.
  async function mutate(actor: CrmActor, action: DealAction, input: Input,
    change: (deal: Deal, config: DealSettings, tx: Tx, now: Date) => Promise<Change>) {
    const dealId = requiredId(input, 'dealId');
    const version = versionOf(input);
    const scoped = await settings.authorize(actor, action);
    const config = await settings.deal();
    await ready();
    return withOwner(await transact(async tx => {
      const deal = await store.deal(scoped, dealId, tx);
      if (deal.version !== version) throw new LeadError(409, 'VERSION_CONFLICT');
      const now = clock();
      const { patch, action: name, detail } = await change(deal, config, tx, now);
      const updated = await store.updateDeal(deal, patch, config, now, tx);
      const [before, after] = [publicDeal(deal), publicDeal(updated)] as unknown as Row[];
      const touched = [...new Set([...Object.keys(patch), 'version'])];
      const pick = (record: Row) => Object.fromEntries(touched.map(key => [key, record[key]]));
      await audit(actor, {
        action: 'crm.deal.' + name, targetType: 'crm_deal', targetId: deal.id, before: pick(before), after: { ...pick(after), ...detail },
      }, now, tx);
      return { deal: publicDeal(updated) };
    }));
  }

  const requireOpen = (deal: Deal) => {
    if (isClosed(deal.stage)) throw new LeadError(409, 'DEAL_CLOSED');
  };

  // From the quotation on, a deal needs a named product and an amount.
  async function requirePriced(deal: Deal, stage: DealStage, tx: Tx) {
    if (!PRICED_STAGES.includes(stage)) return;
    if (!(await store.countsOf(deal.id, tx)).itemCount) throw new LeadError(409, 'DEAL_ITEMS_REQUIRED');
    if (!deal.amount) throw new LeadError(409, 'DEAL_AMOUNT_REQUIRED');
  }

  async function requireSignable(account: Account, tx: Tx) {
    const [child] = await run('SELECT id FROM crm_accounts WHERE parent_group_id = $1::bigint AND merged_into_id IS NULL LIMIT 1', [account.id], tx);
    if (account.status !== 'active' || child) throw new LeadError(409, 'ACCOUNT_NOT_SIGNABLE');
  }

  function draft(record: Pick<Deal, 'name' | 'accountId' | 'ownerId' | 'department' | 'team' | 'region' | 'productLine' | 'createdBy'> &
    Partial<Deal>, config: DealSettings, now: Date): Omit<Deal, 'id'> {
    const at = now.toISOString();
    const deal: Omit<Deal, 'id'> = {
      dealCode: 'OP-' + randomBytes(8).toString('hex').toUpperCase(), sourceLeadId: null, createKey: null, amount: 0, weightedAmount: 0,
      stage: 'discovery', probability: 0, expectedEndDate: null, stageEnteredAt: at, nextAction: null, nextActionDueAt: null,
      controlLevel: 'self', priorityGrade: null, isKeyDeal: false, strategicTags: [], milestones: [], attachments: [], aiScore: 0,
      aiScoreFactors: [], requirementSummary: null, winLossReason: null, reviewSummary: null, contractAmount: null, orderNo: null,
      closedAt: null, healthNotifiedAt: null, version: 1, createdAt: at, updatedAt: at, ...record,
    };
    return { ...deal, ...deriveDeal(deal, config, { itemCount: 0, contactCount: 0 }) };
  }

  const auditCreate = (actor: CrmActor, deal: Deal, eventKey: string, now: Date, tx: Tx) => audit(actor, {
    action: 'crm.deal.create', targetType: 'crm_deal', targetId: deal.id,
    after: { eventKey, accountId: deal.accountId, sourceLeadId: deal.sourceLeadId, stage: deal.stage, amount: amountOf(deal.amount), ownerId: deal.ownerId },
  }, now, tx);

  // References only. The files stay where they are, so nothing is copied and no second owner appears.
  async function attachmentsOf(lead: Lead, tx: Tx): Promise<DealAttachment[]> {
    const events = await run("SELECT payload->'fragments' AS fragments FROM crm_lead_events WHERE lead_id = $1::bigint " +
      "AND jsonb_typeof(payload->'fragments') = 'array' ORDER BY id", [lead.id], tx);
    const found = events.flatMap(row => row.fragments as Row[]).flatMap(item =>
      typeof item.reference === 'string' && item.reference ? [{ reference: item.reference, type: String(item.type) }] : []);
    // Selecting from a missing table would abort the whole conversion, so look for it first.
    const [table] = await run("SELECT to_regclass('sw_attachments') IS NOT NULL AS present", [], tx);
    if (table?.present) {
      const files = await run("SELECT id, mime_type FROM sw_attachments WHERE domain = 'crm' AND entity_type = 'lead' AND entity_id = $1 " +
        'AND deleted_at IS NULL ORDER BY created_at, id LIMIT 200', [lead.id], tx);
      found.push(...files.map(row => ({ reference: String(row.id), type: String(row.mime_type) })));
    }
    return [...new Map(found.map(item => [item.reference, { ...item, leadId: lead.id }])).values()];
  }

  // Everything that needs a connection of its own happens before the conversion transaction opens.
  async function prepareConversion(actor: CrmActor) {
    await settings.authorize(actor, 'deal.write');
    const config = await settings.deal();
    await ready();
    return async (lead: Lead, { transaction: tx, eventKey }: ConversionContext): Promise<{ dealId: string }> => {
      if (!lead.accountId) throw new LeadError(409, 'ACCOUNT_REQUIRED');
      const now = clock();
      const { ownerId, department, team, region, productLine, accountId } = lead;
      const deal = await store.insertDeal(draft({
        name: lead.company.slice(0, 100) + ' 商机', accountId, ownerId, department, team, region, productLine, createdBy: actor.id,
        sourceLeadId: lead.id, nextActionDueAt: lead.nextFollowAt, requirementSummary: lead.requirementSummary,
        attachments: await attachmentsOf(lead, tx),
      }, config, now), tx);
      if (!deal) {
        // The key on the lead was taken by an earlier conversion.
        const existing = await store.byLead(lead.id, tx);
        if (!existing) throw new LeadError(409, 'WRITE_CONFLICT');
        return { dealId: existing.id };
      }
      await auditCreate(actor, deal, eventKey, now, tx);
      return { dealId: deal.id };
    };
  }

  const starredSql = (union: string | null, binds: Binds) => union
    ? 'EXISTS (SELECT 1 FROM crm_deal_stars s WHERE s.deal_id = crm_deals.id AND s.user_union_id = ' + binds.add(union) + ')' : 'FALSE';
  // Stars are private, so a preview as another member does not show them.
  const unionOf = (actor: CrmActor) => actor.impersonating ? Promise.resolve(null) : deps.unionId(actor.id);

  interface Scope {
    actor: CrmActor;
    view: LeadView;
    union: string | null;
    healthIds?: string[];
  }

  function whereDeals(input: Input, { actor, view, union, healthIds }: Scope, binds: Binds) {
    const parts = [dealScope(actor, binds, view)];
    const equal = (column: string, value: unknown, cast = '') => {
      if (value !== null && value !== undefined) parts.push(column + ' = ' + binds.add(value) + cast);
    };
    const choice = <T extends string>(key: string, values: readonly T[]) => input[key] === undefined ? null : oneOf(input[key], values);
    equal('stage', choice('stage', DEAL_STAGE_KEYS));
    equal('control_level', choice('controlLevel', CONTROL_LEVELS));
    equal('priority_grade', choice('priorityGrade', PRIORITY_GRADES));
    equal('is_key_deal', flagOf(input, 'keyDeal'), '::boolean');
    equal('account_id', optionalId(input, 'accountId'), '::bigint');
    equal('owner_id', optionalId(input, 'ownerId'), '::bigint');
    equal('product_line', optionalText(input, 'productLine', 80));
    equal('region_code', optionalText(input, 'region', 80));
    const starred = flagOf(input, 'starred');
    if (starred !== undefined) parts.push((starred ? '' : 'NOT ') + starredSql(union, binds));
    if (healthIds) parts.push('id = ANY(' + binds.add(healthIds) + '::bigint[])');
    const keyword = optionalText(input, 'keyword', 60);
    if (keyword) {
      const pattern = binds.add('%' + keyword.replace(/[\\%_]/g, '\\$&') + '%');
      parts.push('(name ILIKE ' + pattern + ' OR deal_code ILIKE ' + pattern + ')');
    }
    return parts.join(' AND ');
  }

  async function scopeOf(actor: CrmActor, input: Input) {
    const scoped = await settings.authorize(actor, 'deal.read');
    const view: LeadView = oneOf(input.view ?? 'personal', ['personal', 'management'] as const);
    if (view === 'management' && !hasManagementView(scoped)) throw new CrmDenied();
    const [config, calendar, union] = [await settings.deal(), await settings.calendar(), await unionOf(actor)];
    const now = clock();
    const scope: Scope = { actor: scoped, view, union };
    if (input.health !== undefined) {
      // SQL narrows by plain days, the calendar decides.
      const wanted = oneOf(input.health, ['stagnant', 'closing'] as const);
      const binds = new Binds();
      const rows = await run('SELECT id, stage, stage_entered_at, expected_end_date FROM crm_deals WHERE ' + dealScope(scoped, binds, view) +
        ' AND stage = ANY(' + binds.add(OPEN_STAGES) + '::text[]) AND ' + (wanted === 'closing' ? 'expected_end_date IS NOT NULL'
        : 'stage_entered_at <= ' + binds.add(new Date(now.getTime() - config.health.stagnantWorkdays * DAY).toISOString()) + '::timestamptz'), binds.values);
      scope.healthIds = rows.map(toDeal).filter(deal => dealHealth(deal, now, calendar, config.health)[wanted]).map(deal => deal.id);
    }
    return { scope, config, calendar, now };
  }

  // The name of a customer outside the scope of the member stays hidden.
  async function accountNames(actor: CrmActor, ids: string[]) {
    const binds = new Binds();
    const rows = ids.length ? await run('SELECT id, name FROM crm_accounts WHERE id = ANY(' + binds.add([...new Set(ids)]) + '::bigint[]) AND ' +
      accountScope(actor, 'read', binds), binds.values) : [];
    const names = new Map(rows.map(row => [String(row.id), String(row.name)]));
    return (id: string) => ({ id, name: names.get(id) ?? null, masked: !names.has(id) });
  }

  type Loaded = Awaited<ReturnType<typeof scopeOf>>;
  async function present(rows: Row[], { scope, config, calendar, now }: Loaded) {
    const accountIds = rows.map(row => String(row.account_id));
    const [accountOf, ownerNames, pooled] = await Promise.all([
      accountNames(scope.actor, accountIds),
      people.names(rows.map(row => String(row.owner_id))),
      run('SELECT account_id FROM crm_pool_records WHERE account_id = ANY($1::bigint[])', [accountIds]),
    ]);
    const returned = new Set(pooled.map(row => String(row.account_id)));
    return rows.map(row => {
      const deal = toDeal(row);
      const account = accountOf(deal.accountId);
      // A closed deal stays with its owner after the customer went to the pool. The recordings behind it do not.
      const attachments = account.masked && returned.has(deal.accountId) ? [] : deal.attachments;
      return {
        ...publicDeal({ ...deal, attachments }), ownerName: ownerNames.get(deal.ownerId) ?? null,
        account, starred: row.starred === true,
        health: dealHealth(deal, now, calendar, config.health),
      };
    });
  }

  return {
    prepareConversion, settings, blockers,
    query: { filters: FILTERS, scopeOf, whereDeals, starredSql, present },

    // Tells the lead page whether the conversion may be offered. Any doubt means no.
    async canConvert(actor: CrmActor) {
      try {
        await settings.authorize(actor, 'deal.write');
        return true;
      } catch (error) {
        if (error instanceof CrmDenied) return false;
        throw error;
      }
    },

    actions: {
      ...blockers.actions,
      ...createTimelineActions(accounts, store, settings, clock, people.names),

      async dealMetadata(actor: CrmActor, raw: unknown) {
        strictInput(raw, []);
        const scoped = await settings.authorize(actor, 'deal.read');
        return {
          stages: DEAL_STAGES, transitions: DEAL_TRANSITIONS, controlLevels: CONTROL_LEVELS, priorityGrades: PRIORITY_GRADES,
          columns: DEAL_COLUMNS, settings: await settings.deal(), productLines: actor.productLines,
          views: hasManagementView(scoped) ? ['personal', 'management'] : ['personal'], actions: await settings.granted(actor, DEAL_ACTIONS),
        };
      },

      async createDeal(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, ['eventKey', 'accountId', 'productLine', 'ownerId', ...EDITABLE.filter(key => key !== 'reviewSummary')]);
        const eventKey = eventKeyOf(input);
        const accountId = requiredId(input, 'accountId');
        const fields = parse(input, EDITABLE.filter(key => key === 'name' || input[key] !== undefined));
        const scoped = await settings.authorize(actor, 'deal.write');
        const file = await accounts.account(scoped, accountId, 'write');
        const territory = requireCreateScope(scoped, file.region, input.productLine ?? file.productLine);
        await settings.requireLines([territory.productLine]);
        const owner = await people.owner(scoped, optionalId(input, 'ownerId'), territory);
        const config = await settings.deal();
        await ready();
        return withOwner(await transact(async tx => {
          await accounts.lock('deal-create:' + actor.id + ':' + eventKey, tx);
          const known = await store.byCreateKey(actor.id, eventKey, tx);
          if (known) {
            if (known.accountId !== accountId || known.productLine !== territory.productLine) throw new LeadError(409, 'EVENT_KEY_CONFLICT');
            return { deal: publicDeal(await store.deal(scoped, known.id, tx)), replayed: true };
          }
          const account = await accounts.account(scoped, accountId, 'write', tx);
          if (account.region !== territory.region) throw new LeadError(409, 'ACCOUNT_SCOPE_MISMATCH');
          await requireSignable(account, tx);
          const now = clock();
          const deal = await store.insertDeal(draft({
            ...fields, name: fields.name!, ...recordFor(owner, territory), accountId, createKey: eventKey, createdBy: actor.id,
          }, config, now), tx);
          if (!deal) throw new LeadError(409, 'WRITE_CONFLICT');
          await auditCreate(actor, deal, eventKey, now, tx);
          return { deal: publicDeal(deal), replayed: false };
        }));
      },

      // Computed fields are no part of the input. Sending one is an invalid request, not a silent change.
      async updateDeal(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, ['dealId', 'version', ...EDITABLE]);
        const keys = EDITABLE.filter(key => input[key] !== undefined);
        if (!keys.length) throw new LeadError(400, 'INVALID_ARGUMENTS');
        const patch = parse(input, keys);
        return mutate(actor, 'deal.write', input, async (deal, _config, tx) => {
          if (patch.amount !== undefined || patch.expectedEndDate !== undefined) requireOpen(deal);
          if (patch.amount !== undefined) await requirePriced({ ...deal, amount: patch.amount }, deal.stage, tx);
          return { patch, action: 'update' };
        });
      },

      async markDeal(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, ['dealId', 'version', 'priorityGrade', 'isKeyDeal', 'strategicTags']);
        const patch: Partial<Deal> = {};
        if (input.priorityGrade !== undefined) patch.priorityGrade = input.priorityGrade === null ? null : oneOf(input.priorityGrade, PRIORITY_GRADES);
        if (input.isKeyDeal !== undefined) patch.isKeyDeal = optionalFlag(input, 'isKeyDeal');
        if (input.strategicTags !== undefined) {
          patch.strategicTags = [...new Set(listOf(input, 'strategicTags', 10).map(tag => requiredText({ tag }, 'tag', 20)))];
        }
        if (!Object.keys(patch).length) throw new LeadError(400, 'INVALID_ARGUMENTS');
        return mutate(actor, 'deal.mark', input, async () => ({ patch, action: 'mark' }));
      },

      async setDealItems(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, ['dealId', 'version', 'items']);
        const items = listOf(input, 'items', ITEMS_MAX).map(value => {
          const item = strictInput(value, ['productLine', 'product', 'spec', 'isNonstandard', 'quantity', 'unitPrice']);
          const { quantity } = item;
          const unitPrice = moneyOf(item, 'unitPrice');
          if (!Number.isInteger(quantity) || Number(quantity) < 1 || Number(quantity) > 1_000_000 || unitPrice === null) {
            throw new LeadError(400, 'INVALID_ITEM');
          }
          const isNonstandard = optionalFlag(item, 'isNonstandard');
          const spec = optionalNote(item, 'spec');
          if (isNonstandard && !spec) throw new LeadError(400, 'SPEC_REQUIRED');
          const subtotal = Number(quantity) * unitPrice;
          if (subtotal > MAX_CENTS) throw new LeadError(400, 'INVALID_AMOUNT');
          return {
            productLine: scopeKey(item.productLine), product: requiredText(item, 'product'), spec, isNonstandard,
            quantity: Number(quantity), unitPrice, subtotal,
          };
        });
        const lines = [...new Set(items.map(item => item.productLine))];
        if (lines.some(line => !actor.productLines.includes(line))) throw new CrmDenied('PRODUCT_LINE_LOCKED');
        await settings.requireLines(lines);
        return mutate(actor, 'deal.write', input, async (deal, _config, tx, now) => {
          requireOpen(deal);
          if (!items.length && PRICED_STAGES.includes(deal.stage)) throw new LeadError(409, 'DEAL_ITEMS_REQUIRED');
          // The list is replaced as a whole, which must not take away a line the member cannot see.
          const [hidden] = await run('SELECT id FROM crm_deal_line_items WHERE deal_id = $1::bigint AND NOT product_line = ANY($2::text[]) LIMIT 1',
            [deal.id, actor.productLines], tx);
          if (hidden) throw new CrmDenied('PRODUCT_LINE_LOCKED');
          await run('DELETE FROM crm_deal_line_items WHERE deal_id = $1::bigint', [deal.id], tx);
          for (const item of items) {
            await run('INSERT INTO crm_deal_line_items (deal_id, product_line, product, spec, is_nonstandard, quantity, unit_price, subtotal, ' +
              'created_by, created_at) VALUES ($1::bigint, $2, $3, $4, $5, $6, $7::numeric, $8::numeric, $9::bigint, $10::timestamptz)',
            [deal.id, item.productLine, item.product, item.spec, item.isNonstandard, item.quantity, String(amountOf(item.unitPrice)),
              String(amountOf(item.subtotal)), actor.id, now.toISOString()], tx);
          }
          const total = items.reduce((sum, item) => sum + item.subtotal, 0);
          return { patch: {}, action: 'items', detail: { items: items.length, itemsTotal: amountOf(total) } };
        });
      },

      async setDealContacts(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, ['dealId', 'version', 'contactIds']);
        const ids = [...new Set(listOf(input, 'contactIds', 50).map(id => requiredId({ id }, 'id')))];
        return mutate(actor, 'deal.write', input, async (deal, _config, tx, now) => {
          const found = await run('SELECT id FROM crm_contacts WHERE id = ANY($1::bigint[]) AND account_id = $2::bigint', [ids, deal.accountId], tx);
          if (found.length !== ids.length) throw new LeadError(409, 'CONTACT_ACCOUNT_MISMATCH');
          await run('DELETE FROM crm_deal_contacts WHERE deal_id = $1::bigint AND NOT contact_id = ANY($2::bigint[])', [deal.id, ids], tx);
          for (const id of ids) {
            await run('INSERT INTO crm_deal_contacts (deal_id, contact_id, created_by, created_at) VALUES ($1::bigint, $2::bigint, $3::bigint, ' +
              '$4::timestamptz) ON CONFLICT (deal_id, contact_id) DO NOTHING', [deal.id, id, actor.id, now.toISOString()], tx);
          }
          return { patch: {}, action: 'contacts', detail: { contactIds: ids } };
        });
      },

      async updateMilestone(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, ['dealId', 'version', 'key', 'done', 'note']);
        const key = requiredText(input, 'key', 32);
        if (typeof input.done !== 'boolean') throw new LeadError(400, 'INVALID_ARGUMENTS');
        const done = input.done;
        const note = optionalNote(input, 'note', 500);
        return mutate(actor, 'deal.write', input, async (deal, _config, _tx, now) => {
          requireOpen(deal);
          if (!deal.milestones.some(step => step.key === key)) throw new LeadError(409, 'MILESTONE_NOT_FOUND');
          const milestones = deal.milestones.map(step => step.key !== key ? step : {
            ...step, done, doneAt: !done ? null : step.doneAt ?? now.toISOString(), note: input.note === undefined ? step.note : note,
          });
          return { patch: { milestones }, action: 'milestone' };
        });
      },

      async advanceDeal(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, ['dealId', 'version', 'toStage', 'reason', 'reviewSummary', 'reviewConfirmed', 'contractAmount', 'orderNo']);
        const toStage = oneOf(input.toStage, DEAL_STAGE_KEYS);
        const reason = optionalText(input, 'reason', 200);
        const reviewSummary = optionalNote(input, 'reviewSummary');
        const contractAmount = moneyOf(input, 'contractAmount');
        const orderNo = input.orderNo === undefined || input.orderNo === null ? null : String(input.orderNo).trim();
        if (orderNo !== null && !/^[A-Za-z0-9._/-]{1,60}$/.test(orderNo)) throw new LeadError(400, 'INVALID_ORDER_NO');
        const calendar = await settings.calendar();
        return mutate(actor, 'deal.stage', input, async (deal, config, tx, now) => {
          requireOpen(deal);
          if (!DEAL_TRANSITIONS[deal.stage].includes(toStage)) throw new LeadError(409, 'ILLEGAL_TRANSITION');
          await requirePriced(deal, toStage, tx);
          const patch: Partial<Deal> = { stage: toStage, stageEnteredAt: now.toISOString() };
          if (isClosed(toStage)) {
            const won = toStage === 'won';
            if (!reason) throw new LeadError(400, 'REASON_REQUIRED');
            if (!(won ? config.winReasons : config.lossReasons).includes(reason)) throw new LeadError(400, 'REASON_INVALID');
            if (input.reviewConfirmed !== true || !reviewSummary) throw new LeadError(400, 'REVIEW_REQUIRED');
            if (won && (!contractAmount || !orderNo)) throw new LeadError(400, 'CONTRACT_REQUIRED');
            Object.assign(patch, { winLossReason: reason, reviewSummary, closedAt: now.toISOString() }, won ? { contractAmount, orderNo } : {});
          }
          return {
            patch, action: 'stage', detail: {
              from: deal.stage, to: toStage, reason, enteredAt: deal.stageEnteredAt,
              elapsedHours: Math.round((now.getTime() - Date.parse(deal.stageEnteredAt)) / 36_000) / 100,
              workHours: Math.round(workingHoursBetween(deal.stageEnteredAt, now, calendar) * 100) / 100,
            },
          };
        });
      },

      // An approved exception. Nobody reopens a deal of their own, and the closing record survives in the audit entry.
      async reopenDeal(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, ['dealId', 'version', 'toStage', 'reason']);
        const toStage = oneOf(input.toStage, OPEN_STAGES);
        const reason = requiredText(input, 'reason', 200);
        return mutate(actor, 'deal.reopen', input, async (deal, _config, tx, now) => {
          if (deal.ownerId === actor.id) throw new CrmDenied('SELF_APPROVAL');
          if (!isClosed(deal.stage)) throw new LeadError(409, 'STATUS_CONFLICT');
          await requirePriced(deal, toStage, tx);
          return {
            patch: {
              stage: toStage, stageEnteredAt: now.toISOString(), closedAt: null, winLossReason: null, reviewSummary: null,
              contractAmount: null, orderNo: null,
            },
            action: 'reopen', detail: { from: deal.stage, to: toStage, reason },
          };
        });
      },

      // A private list. It neither changes the deal nor its version.
      async starDeal(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, ['dealId', 'starred']);
        if (typeof input.starred !== 'boolean') throw new LeadError(400, 'INVALID_ARGUMENTS');
        requireWritable(actor);
        const scoped = await settings.authorize(actor, 'deal.read');
        const deal = await store.deal(scoped, requiredId(input, 'dealId'));
        const union = await deps.unionId(actor.id);
        if (!union) throw new LeadError(409, 'UNION_ID_UNAVAILABLE');
        await ready();
        if (input.starred) {
          await run('INSERT INTO crm_deal_stars (user_union_id, deal_id, created_at) VALUES ($1, $2::bigint, $3::timestamptz) ' +
            'ON CONFLICT (user_union_id, deal_id) DO NOTHING', [union, deal.id, clock().toISOString()]);
        } else await run('DELETE FROM crm_deal_stars WHERE user_union_id = $1 AND deal_id = $2::bigint', [union, deal.id]);
        return { dealId: deal.id, starred: input.starred };
      },

      async getDeal(actor: CrmActor, raw: unknown) {
        const dealId = requiredId(strictInput(raw, ['dealId']), 'dealId');
        const loaded = await scopeOf(actor, {});
        const { scope } = loaded;
        const deal = await store.deal(scope.actor, dealId);
        const binds = new Binds();
        const rows = await run('SELECT *, ' + starredSql(scope.union, binds) + ' AS starred FROM crm_deals WHERE id = ' + binds.add(deal.id) +
          '::bigint AND ' + dealScope(scope.actor, binds), binds.values);
        const [presented] = await present(rows, loaded);
        if (!presented) throw new CrmDenied();
        const items = await run('SELECT * FROM crm_deal_line_items WHERE deal_id = $1::bigint AND product_line = ANY($2::text[]) ORDER BY id',
          [deal.id, scope.actor.productLines]);
        const people = new Binds();
        const contacts = await run('SELECT * FROM crm_contacts WHERE id IN (SELECT contact_id FROM crm_deal_contacts WHERE deal_id = ' +
          people.add(deal.id) + '::bigint) AND account_id IN (SELECT id FROM crm_accounts WHERE ' + accountScope(scope.actor, 'read', people) +
          ') ORDER BY id', people.values);
        return {
          deal: presented, transitions: DEAL_TRANSITIONS[deal.stage],
          items: items.map(row => ({
            id: String(row.id), productLine: String(row.product_line), product: String(row.product), spec: row.spec ?? null,
            isNonstandard: row.is_nonstandard === true, quantity: Number(row.quantity), unitPrice: Number(row.unit_price), subtotal: Number(row.subtotal),
          })),
          itemsTotal: amountOf(items.reduce((sum, row) => sum + (toCents(String(row.subtotal)) ?? 0), 0)),
          contacts: contacts.map(toContact).map(publicContact), blockers: await blockers.ofDeal(deal),
        };
      },

      async listDeals(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, [...FILTERS, 'page', 'pageSize']);
        const page = numberOf(input, 'page', 1, 100_000);
        const pageSize = numberOf(input, 'pageSize', 20, 100);
        const loaded = await scopeOf(actor, input);
        const { scope } = loaded;
        const counting = new Binds();
        const [count] = await run('SELECT count(*)::int AS total FROM crm_deals WHERE ' + whereDeals(input, scope, counting), counting.values);
        const binds = new Binds();
        const rows = await run('SELECT *, ' + starredSql(scope.union, binds) + ' AS starred FROM crm_deals WHERE ' + whereDeals(input, scope, binds) +
          ' ORDER BY updated_at DESC, id DESC LIMIT ' + binds.add(pageSize) + '::int OFFSET ' + binds.add((page - 1) * pageSize) + '::int', binds.values);
        return { view: scope.view, page, pageSize, total: Number(count.total), items: await present(rows, loaded) };
      },

      // Totals cover every deal in scope, while each column lists its latest fifty.
      async dealBoard(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, FILTERS);
        const loaded = await scopeOf(actor, input);
        const { scope, config } = loaded;
        const summing = new Binds();
        const totals = await run('SELECT stage, count(*)::int AS total, sum(amount)::text AS amount, sum(weighted_amount)::text AS weighted ' +
          'FROM crm_deals WHERE ' + whereDeals(input, scope, summing) + ' GROUP BY stage', summing.values);
        const binds = new Binds();
        const rows = await run('SELECT * FROM (SELECT *, ' + starredSql(scope.union, binds) + ' AS starred, row_number() OVER (PARTITION BY stage ' +
          'ORDER BY updated_at DESC, id DESC) AS stage_rank FROM crm_deals WHERE ' + whereDeals(input, scope, binds) +
          ') board WHERE stage_rank <= 50 ORDER BY stage_rank', binds.values);
        const items = await present(rows, loaded);
        return {
          view: scope.view,
          stages: DEAL_STAGES.map(({ key, label }) => {
            const sum = totals.find(row => row.stage === key);
            return {
              key, label, probability: config.stageProbabilities[key], transitions: DEAL_TRANSITIONS[key], count: Number(sum?.total ?? 0),
              amount: Number(sum?.amount ?? 0), weightedAmount: Number(sum?.weighted ?? 0), items: items.filter(item => item.stage === key),
            };
          }),
        };
      },

      async searchDeals(actor: CrmActor, raw: unknown) {
        const input = strictInput(raw, ['keyword', 'limit']);
        requiredText(input, 'keyword', 60);
        const limit = numberOf(input, 'limit', 10, 50);
        const scoped = await settings.authorize(actor, 'deal.read');
        const view = hasManagementView(scoped) ? 'management' : 'personal';
        const binds = new Binds();
        const rows = await run('SELECT * FROM crm_deals WHERE ' + whereDeals({ keyword: input.keyword }, { actor: scoped, view, union: null }, binds) +
          ' ORDER BY updated_at DESC, id DESC LIMIT ' + binds.add(limit) + '::int', binds.values);
        return { items: rows.map(toDeal).map(maskedDeal) };
      },
    },
  };
}

export type DealService = ReturnType<typeof createDealService>;
