import { randomBytes } from 'node:crypto';
import type { Database } from '@nocobase/database';
import type { NotificationInput } from '../../../workbench-shell/src/shared/server-registry';
import {
  ACCOUNT_GRADES, ACCOUNT_SEGMENTS, ACCOUNT_STATUSES, COLLABORATION_LEVELS, EXPORT_DAILY_LIMIT, EXPORT_ROW_LIMIT, gradeAccount,
  isIsolatedOwnership, maskCode, OWNERSHIP_TYPES, PARTNER_KINDS, POOL_LOCK_DAYS, safeCell, STALE_DAYS, TRANSFER_LIMIT,
  type AccountSegment,
} from '../shared/account-domain';
import { DEFAULT_CALENDAR, isPlaceholderCompany } from '../shared/lead-domain';
import {
  CrmDenied, requireCreateScope, requireWritable, scopeKey, type ActorReader, type CrmActor,
} from './access';
import { createContactActions, phoneOf } from './account-contacts';
import { createAccountAiAction } from './account-ai';
import { createAccountDigest } from './account-digest';
import { createMergeActions } from './account-merge';
import {
  accountScope, createAccountStore, plainName, publicAccount, toAccount, type Account, type Collaborator, type PartnerLink,
} from './account-store';
import { createDealSettings } from './deal-settings';
import {
  LeadError, oneOf, optionalFlag, optionalId, optionalNote, optionalText, requiredId, requiredText, strictInput, versionOf,
  type Input,
} from './lead-input';
import { APPROVERS, createPeople, recordFor, requireReassign } from './lead-people';
import { Binds, hasManagementView, inPool, type Lead, type LeadView, type Row, type Tx } from './lead-store';
import type { DedupMatch } from './lead-service';

export interface AccountDependencies {
  now?: () => Date;
  unionId: (userId: string) => Promise<string | null>;
  notify: (message: NotificationInput) => Promise<unknown>;
}

const EDITABLE = ['name', 'legalEntityName', 'creditCode', 'erpBpCode', 'parentGroupId', 'bgName', 'bgRegionFocus',
  'buName', 'ownershipType', 'entityIsolated', 'status'] as const;
type Editable = typeof EDITABLE[number];
const FILTERS = ['view', 'keyword', 'grade', 'status', 'region', 'productLine', 'ownershipType', 'ownerId', 'parentGroupId',
  'segment'];
const TREE_LIMIT = 1_000;
const DAY = 86_400_000;

function codeOf(input: Input, key: string, pattern: RegExp, error: string) {
  const raw = input[key];
  if (raw === undefined || raw === null || typeof raw === 'string' && !raw.trim()) return null;
  const code = typeof raw === 'string' ? raw.normalize('NFKC').trim().toUpperCase() : '';
  if (!pattern.test(code)) throw new LeadError(400, error);
  return code;
}

const creditCodeOf = (input: Input) => codeOf(input, 'creditCode', /^[0-9A-HJ-NP-RTUW-Y]{18}$/, 'INVALID_CREDIT_CODE');
const erpCodeOf = (input: Input) => codeOf(input, 'erpBpCode', /^[A-Z0-9._-]{1,40}$/, 'INVALID_ERP_CODE');

const parsers: Record<Editable, (input: Input) => Partial<Account>> = {
  name: input => ({ name: requiredText(input, 'name') }),
  legalEntityName: input => ({ legalEntityName: requiredText(input, 'legalEntityName') }),
  creditCode: input => ({ creditCode: creditCodeOf(input) }),
  erpBpCode: input => ({ erpBpCode: erpCodeOf(input) }),
  parentGroupId: input => ({ parentGroupId: optionalId(input, 'parentGroupId') }),
  bgName: input => ({ bgName: optionalText(input, 'bgName') }),
  bgRegionFocus: input => ({ bgRegionFocus: optionalText(input, 'bgRegionFocus') }),
  buName: input => ({ buName: optionalText(input, 'buName') }),
  ownershipType: input => ({ ownershipType: oneOf(input.ownershipType, OWNERSHIP_TYPES) }),
  entityIsolated: input => ({ entityIsolated: optionalFlag(input, 'entityIsolated') }),
  status: input => ({ status: oneOf(input.status, ['active', 'inactive'] as const) }),
};

const parse = (input: Input, keys: readonly Editable[]) =>
  Object.assign({}, ...keys.map(key => parsers[key](input))) as Partial<Account>;

function numberOf(input: Input, key: string, fallback: number, max: number) {
  const value = input[key] === undefined ? fallback : Number(input[key]);
  if (!Number.isInteger(value) || value < 1 || value > max) throw new LeadError(400, 'INVALID_ARGUMENTS');
  return value;
}

type Probe = Partial<Pick<Account, 'name' | 'creditCode' | 'erpBpCode'>> & { phone?: string | null };

const EXPORT_COLUMNS: [title: string, value: (account: Account) => unknown][] = [
  ['客户编号', account => account.accountCode], ['客户名称', account => account.name],
  ['法人主体', account => account.legalEntityName], ['统一信用代码', account => maskCode(account.creditCode)],
  ['分级', account => account.grade], ['状态', account => account.status], ['区域', account => account.region],
  ['产品线', account => account.productLine], ['部门', account => account.department], ['团队', account => account.team],
  ['股权类型', account => account.ownershipType], ['最近成交', account => account.lastDealAt?.slice(0, 10)],
  ['最近跟进', account => account.lastFollowAt?.slice(0, 10)],
];

export function createAccountService(db: Database, read: ActorReader, deps: AccountDependencies) {
  const store = createAccountStore(db);
  const people = createPeople(db, read);
  const clock = deps.now ?? (() => new Date());
  const { run } = store;
  const dealSettings = createDealSettings(run);
  const digest = createAccountDigest(run, dealSettings, people.names);
  const askAccountAi = createAccountAiAction(store, dealSettings, clock);

  const childCount = async (id: string, tx?: Tx) => Number((await run('SELECT count(*)::int AS total FROM crm_accounts ' +
    'WHERE parent_group_id = $1::bigint AND merged_into_id IS NULL', [id], tx))[0].total);

  const CHILDREN = '(SELECT count(*)::int FROM crm_accounts k WHERE k.parent_group_id = crm_accounts.id ' +
    'AND k.merged_into_id IS NULL) AS child_count';

  const present = (row: Row, now: Date) => publicAccount(toAccount(row), now, Number(row.child_count));

  // A customer nobody has followed up yet counts from the day it was filed.
  function segmentSql(segment: AccountSegment, now: Date, binds: Binds): string {
    const daysAgo = (days: number) => binds.add(new Date(now.getTime() - days * DAY).toISOString()) + '::timestamptz';
    if (segment === 'key') return "grade IN ('A', 'B')";
    if (segment === 'stale') return "(status = 'active' AND COALESCE(last_follow_at, created_at) <= " + daysAgo(STALE_DAYS) + ')';
    return 'last_deal_at >= ' + daysAgo(POOL_LOCK_DAYS);
  }

  function whereAccounts(input: Input, scope: string, binds: Binds, now: Date) {
    const parts = [scope];
    const equal = (column: string, value: string | null, cast = '') => {
      if (value) parts.push(column + ' = ' + binds.add(value) + cast);
    };
    const choice = <T extends string>(key: string, values: readonly T[]) => input[key] === undefined ? null : oneOf(input[key], values);
    const status = choice('status', ACCOUNT_STATUSES);
    if (status) equal('status', status);
    else parts.push('merged_into_id IS NULL');
    equal('grade', choice('grade', ACCOUNT_GRADES));
    equal('ownership_type', choice('ownershipType', OWNERSHIP_TYPES));
    equal('region_code', optionalText(input, 'region', 80));
    equal('product_line', optionalText(input, 'productLine', 80));
    equal('owner_id', optionalId(input, 'ownerId'), '::bigint');
    equal('parent_group_id', optionalId(input, 'parentGroupId'), '::bigint');
    const segment = choice('segment', ACCOUNT_SEGMENTS);
    if (segment) parts.push(segmentSql(segment, now, binds));
    const keyword = optionalText(input, 'keyword', 60);
    if (keyword) {
      const pattern = binds.add('%' + keyword.replace(/[\\%_]/g, '\\$&') + '%');
      parts.push('(name ILIKE ' + pattern + ' OR legal_entity_name ILIKE ' + pattern + ' OR account_code ILIKE ' + pattern + ')');
    }
    return parts.join(' AND ');
  }

  // Reports who holds a value. A match outside the scope is reported without telling which account it is.
  async function duplicates(actor: CrmActor, probe: Probe, tx?: Tx, exceptId?: string) {
    const binds = new Binds();
    const scope = accountScope(actor, 'read', binds);
    const tests = {
      name: probe.name && plainName('name') + ' = ' + plainName(binds.add(probe.name) + '::text'),
      creditCode: probe.creditCode && 'credit_code = ' + binds.add(probe.creditCode),
      erpBpCode: probe.erpBpCode && 'erp_bp_code = ' + binds.add(probe.erpBpCode),
      phone: probe.phone && 'EXISTS (SELECT 1 FROM crm_contacts p WHERE p.account_id = crm_accounts.id AND p.phone_normalized = ' +
        binds.add(probe.phone) + ')',
    };
    const fields = Object.entries(tests).filter((entry): entry is [string, string] => !!entry[1]);
    if (!fields.length) return [];
    const rows = await run('SELECT id, account_code, name, ' + scope + ' AS visible, ' +
      fields.map(([, sql], index) => 'COALESCE(' + sql + ', FALSE) AS hit_' + index).join(', ') +
      ' FROM crm_accounts WHERE merged_into_id IS NULL AND (' + fields.map(([, sql]) => sql).join(' OR ') + ')' +
      (exceptId ? ' AND id <> ' + binds.add(exceptId) + '::bigint' : '') + ' ORDER BY id LIMIT 50', binds.values, tx);
    return fields.map(([field], index) => {
      const hits = rows.filter(row => row['hit_' + index] === true);
      const visible = hits.filter(row => row.visible === true);
      return {
        field, matched: hits.length > 0, masked: hits.length > visible.length,
        references: visible.map(row => ({ id: String(row.id), accountCode: String(row.account_code), name: String(row.name) })),
      };
    });
  }

  // No unique index covers the name, so two requests with the same one take turns on an advisory lock.
  async function requireUnique(actor: CrmActor, probe: Probe, tx: Tx, exceptId?: string) {
    if (probe.name) await store.lock('account-name:' + probe.name.replace(/\s/g, '').toLowerCase(), tx);
    if ((await duplicates(actor, probe, tx, exceptId)).some(item => item.matched)) throw new LeadError(409, 'ACCOUNT_DUPLICATE');
  }

  // Group, legal entity, BG and BU are the four levels. A group is a root, which leaves no room for a cycle.
  async function requireTree(actor: CrmActor, account: Pick<Account, 'parentGroupId' | 'ownershipType'>, before: Account | null, tx: Tx) {
    await store.lock('account-tree', tx);
    const forbidden = () => new LeadError(409, 'UNIVERSITY_PARENT_FORBIDDEN');
    const { parentGroupId, ownershipType } = account;
    if (parentGroupId) {
      if (parentGroupId === before?.id) throw new LeadError(409, 'ACCOUNT_TREE_CYCLE');
      if (parentGroupId !== before?.parentGroupId) await store.account(actor, parentGroupId, 'read', tx);
      const [row] = await run('SELECT * FROM crm_accounts WHERE id = $1::bigint', [parentGroupId], tx);
      const parent = toAccount(row);
      if (parent.mergedIntoId) throw new LeadError(409, 'ACCOUNT_MERGED');
      if (before && parent.parentGroupId === before.id) throw new LeadError(409, 'ACCOUNT_TREE_CYCLE');
      if (parent.parentGroupId || before && await childCount(before.id, tx)) throw new LeadError(409, 'ACCOUNT_TREE_DEPTH');
      if (parent.ownershipType === 'university_research' && ownershipType !== 'university_research') throw forbidden();
    }
    if (before && ownershipType === 'university_research' && before.ownershipType !== ownershipType) {
      const [child] = await run('SELECT id FROM crm_accounts WHERE parent_group_id = $1::bigint AND merged_into_id IS NULL ' +
        "AND ownership_type <> 'university_research' LIMIT 1", [before.id], tx);
      if (child) throw forbidden();
    }
  }

  const NO_LEDGER = { historicalDealAmount: 0, activeDealCount: 0, lastDealAt: null, hasOverseasDeal: false };

  async function insertAccount(actor: CrmActor, record: Pick<Account, 'name' | 'region' | 'productLine' | 'ownerId' |
    'department' | 'team'> & Partial<Account>, now: Date, tx: Tx) {
    const { name, creditCode, erpBpCode } = record;
    const ownershipType = record.ownershipType ?? 'independent';
    // The tree lock always comes before a name lock, as it does in an update.
    if (record.parentGroupId) await store.lock('account-tree', tx);
    await requireUnique(actor, { name, creditCode, erpBpCode }, tx);
    if (record.parentGroupId) await requireTree(actor, { parentGroupId: record.parentGroupId, ownershipType }, null, tx);
    const at = now.toISOString();
    return store.insertAccount({
      legalEntityName: name, creditCode: null, erpBpCode: null, parentGroupId: null, bgName: null, bgRegionFocus: null,
      buName: null, status: 'active', lastFollowAt: null, mergedIntoId: null, ...record, ...NO_LEDGER, ownershipType,
      entityIsolated: isIsolatedOwnership(ownershipType) || record.entityIsolated === true, grade: gradeAccount(NO_LEDGER),
      accountCode: 'AC-' + randomBytes(8).toString('hex').toUpperCase(), version: 1, createdBy: actor.id, createdAt: at, updatedAt: at,
    }, tx);
  }

  async function namesOf(actor: CrmActor, ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const binds = new Binds();
    const rows = await run('SELECT id, name FROM crm_accounts WHERE id = ANY(' + binds.add(ids) + '::bigint[]) AND ' +
      accountScope(actor, 'read', binds), binds.values);
    return new Map(rows.map(row => [String(row.id), String(row.name)]));
  }

  const snapshot = (account: Account, keys: readonly (keyof Account)[]) =>
    Object.fromEntries(keys.map(key => [key, account[key]]));

  const service = {
    async listAccounts(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, [...FILTERS, 'page', 'pageSize']);
      const view: LeadView = oneOf(input.view ?? 'personal', ['personal', 'management'] as const);
      if (view === 'management' && !hasManagementView(actor)) throw new CrmDenied();
      const page = numberOf(input, 'page', 1, 100_000);
      const pageSize = numberOf(input, 'pageSize', 20, 100);
      const now = clock();
      const binds = new Binds();
      const where = whereAccounts(input, accountScope(actor, 'read', binds, view), binds, now);
      // The counts of the quick filters follow every other filter, but not the chosen quick filter itself.
      const { segment, ...others } = input;
      const tally = new Binds();
      const [count] = await run('SELECT count(*)::int AS "all", ' + ACCOUNT_SEGMENTS.map(name =>
        'count(*) FILTER (WHERE ' + segmentSql(name, now, tally) + ')::int AS "' + name + '"').join(', ') +
        ' FROM crm_accounts WHERE ' + whereAccounts(others, accountScope(actor, 'read', tally, view), tally, now), tally.values);
      const counts = {
        all: Number(count.all), key: Number(count.key), stale: Number(count.stale), protected: Number(count.protected),
      };
      const rows = await run('SELECT *, ' + CHILDREN + ' FROM crm_accounts WHERE ' + where + ' ORDER BY updated_at DESC, id DESC LIMIT ' +
        binds.add(pageSize) + '::int OFFSET ' + binds.add((page - 1) * pageSize) + '::int', binds.values);
      const items = await digest(actor, await people.named(rows.map(row => present(row, now))));
      return { view, page, pageSize, total: counts[segment === undefined ? 'all' : oneOf(segment, ACCOUNT_SEGMENTS)], counts, items };
    },

    async getAccount(actor: CrmActor, raw: unknown) {
      const account = await store.account(actor, requiredId(strictInput(raw, ['accountId']), 'accountId'), 'read');
      const collaborators = await run('SELECT user_id, access_level FROM crm_account_collaborators WHERE account_id = $1::bigint ' +
        'ORDER BY id', [account.id]);
      const links = await run('SELECT partner_id, kind, notes FROM crm_account_links WHERE account_id = $1::bigint ORDER BY id', [account.id]);
      const { parentGroupId } = account;
      const described = publicAccount(account, clock(), await childCount(account.id));
      const [names, userNames, [summary]] = await Promise.all([
        namesOf(actor, [...links.map(row => String(row.partner_id)), ...(parentGroupId ? [parentGroupId] : [])]),
        people.names([account.ownerId, account.createdBy, ...collaborators.map(row => String(row.user_id))]),
        digest(actor, [described]),
      ]);
      const reference = (id: string) => ({ id, name: names.get(id) ?? null, masked: !names.has(id) });
      return {
        account: {
          ...summary,
          ownerName: userNames.get(account.ownerId) ?? null,
          createdByName: userNames.get(account.createdBy) ?? null,
        },
        parent: parentGroupId ? reference(parentGroupId) : null,
        collaborators: collaborators.map(row => {
          const userId = String(row.user_id);
          return { userId, userName: userNames.get(userId) ?? null, accessLevel: row.access_level } as Collaborator & { userName: string | null };
        }),
        partners: links.map(row => {
          const partnerId = String(row.partner_id);
          const link = { partnerId, kind: row.kind, notes: row.notes ?? null } as PartnerLink;
          return { ...link, partner: reference(partnerId) };
        }),
      };
    },

    async accountTree(actor: CrmActor, raw: unknown) {
      const accountId = optionalId(strictInput(raw, ['accountId']), 'accountId');
      const binds = new Binds();
      let where = accountScope(actor, 'read', binds) + ' AND merged_into_id IS NULL';
      if (accountId) {
        const account = await store.account(actor, accountId, 'read');
        const root = binds.add(account.parentGroupId ?? account.id) + '::bigint';
        where += ' AND (id = ' + root + ' OR parent_group_id = ' + root + ')';
      }
      const rows = await run('SELECT *, ' + CHILDREN + ' FROM crm_accounts WHERE ' + where +
        ' ORDER BY COALESCE(parent_group_id, id), parent_group_id NULLS FIRST, bg_name, bu_name, id LIMIT ' + (TREE_LIMIT + 1), binds.values);
      const now = clock();
      const accounts = await people.named(rows.slice(0, TREE_LIMIT).map(row => present(row, now)));

      type Leaf = Pick<typeof accounts[number], 'id' | 'accountCode' | 'name' | 'grade' | 'status' | 'ownerId' | 'ownerName' |
        'ownershipType' | 'entityIsolated' | 'isolation' | 'signable'>;
      interface Node { level: 'group' | 'legal_entity' | 'bg' | 'bu'; name: string | null; accounts: Leaf[]; children: Node[] }
      interface Root extends Node { id: string | null; masked: boolean; signable: boolean }
      const leaf = ({ id, accountCode, name, grade, status, ownerId, ownerName, ownershipType, entityIsolated, isolation, signable }:
        typeof accounts[number]): Leaf =>
        ({ id, accountCode, name, grade, status, ownerId, ownerName, ownershipType, entityIsolated, isolation, signable });
      const child = (parent: Node, level: Node['level'], name: string | null) => {
        let node = parent.children.find(item => item.level === level && item.name === name);
        if (!node) parent.children.push(node = { level, name, accounts: [], children: [] });
        return node;
      };

      const roots = new Map<string, Root>();
      for (const account of accounts.filter(item => !item.parentGroupId)) {
        roots.set(account.id, {
          id: account.id, masked: false, signable: account.signable, level: account.isGroup ? 'group' : 'legal_entity',
          name: account.name, accounts: [leaf(account)], children: [],
        });
      }
      for (const account of accounts) {
        if (!account.parentGroupId) continue;
        let root = roots.get(account.parentGroupId);
        // The group belongs to somebody else. Keep the shape and say nothing about it.
        if (!root) {
          root = { id: null, masked: true, signable: false, level: 'group', name: null, accounts: [], children: [] };
          roots.set(account.parentGroupId, root);
        }
        let node = child(root, 'legal_entity', account.legalEntityName);
        if (account.bgName || account.buName) node = child(node, 'bg', account.bgName);
        if (account.buName) node = child(node, 'bu', account.buName);
        node.accounts.push(leaf(account));
      }
      return { roots: [...roots.values()], total: accounts.length, truncated: rows.length > TREE_LIMIT };
    },

    async checkAccountDedup(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const input = strictInput(raw, ['name', 'creditCode', 'erpBpCode', 'phone']);
      const probe = {
        name: optionalText(input, 'name') ?? undefined, creditCode: creditCodeOf(input), erpBpCode: erpCodeOf(input), phone: phoneOf(input),
      };
      const checks = await duplicates(actor, probe);
      if (!checks.length) throw new LeadError(400, 'INVALID_ARGUMENTS');
      return { duplicate: checks.some(item => item.matched), checks };
    },

    async createAccount(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      // The grade is accepted for the convenience of a form and dropped. It is always computed.
      const { grade: _grade, ...input } = strictInput(raw, [...EDITABLE, 'grade', 'region', 'productLine', 'ownerId']);
      const territory = requireCreateScope(actor, input.region,
        input.productLine ?? (actor.productLines.length === 1 ? actor.productLines[0] : undefined));
      const fields = parse(input, EDITABLE.filter(key => key === 'name' || input[key] !== undefined));
      const owner = await people.owner(actor, optionalId(input, 'ownerId'), territory);
      const created = await store.transact(async tx => {
        const now = clock();
        const account = await insertAccount(actor, { ...fields, name: fields.name!, ...recordFor(owner, territory) }, now, tx);
        await store.audit(actor, {
          action: 'crm.account.create', targetType: 'crm_account', targetId: account.id, after: account,
        }, now, tx);
        return publicAccount(account, now);
      });
      const userNames = await people.names([created.ownerId, created.createdBy]);
      return {
        account: {
          ...created,
          ownerName: userNames.get(created.ownerId) ?? null,
          createdByName: userNames.get(created.createdBy) ?? null,
        },
      };
    },

    async updateAccount(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const { grade: _grade, ...input } = strictInput(raw, ['accountId', 'version', 'grade', ...EDITABLE]);
      const accountId = requiredId(input, 'accountId');
      const version = versionOf(input);
      const keys = EDITABLE.filter(key => input[key] !== undefined);
      if (!keys.length) throw new LeadError(400, 'INVALID_ARGUMENTS');
      const patch = parse(input, keys);
      const saved = await store.transact(async tx => {
        // Every write that needs the tree lock takes it before any row lock.
        const structural = patch.parentGroupId !== undefined || patch.ownershipType !== undefined;
        if (structural) await store.lock('account-tree', tx);
        const account = await store.account(actor, accountId, 'write', tx);
        if (account.version !== version) throw new LeadError(409, 'VERSION_CONFLICT');
        // Swapping the code would open a way around the merge check for different ledger partners.
        if (account.erpBpCode && patch.erpBpCode !== undefined && patch.erpBpCode !== account.erpBpCode) {
          throw new LeadError(409, 'ERP_CODE_LOCKED');
        }
        const next = { ...account, ...patch };
        if (isIsolatedOwnership(next.ownershipType)) patch.entityIsolated = true;
        const changed = <T>(value: T, before: T) => value !== before ? value : undefined;
        await requireUnique(actor, {
          name: changed(next.name, account.name), creditCode: changed(next.creditCode, account.creditCode),
          erpBpCode: changed(next.erpBpCode, account.erpBpCode),
        }, tx, account.id);
        if (structural) await requireTree(actor, next, account, tx);
        const now = clock();
        const updated = await store.updateAccount(account, patch, now, tx);
        const touched = [...new Set([...Object.keys(patch), 'grade', 'version'])] as (keyof Account)[];
        await store.audit(actor, {
          action: 'crm.account.update', targetType: 'crm_account', targetId: account.id,
          before: snapshot(account, touched), after: snapshot(updated, touched),
        }, now, tx);
        return publicAccount(updated, now, await childCount(account.id, tx));
      });
      const userNames = await people.names([saved.ownerId, saved.createdBy]);
      return {
        account: {
          ...saved,
          ownerName: userNames.get(saved.ownerId) ?? null,
          createdByName: userNames.get(saved.createdBy) ?? null,
        },
      };
    },

    async setCollaborator(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const input = strictInput(raw, ['accountId', 'userId', 'accessLevel']);
      const accountId = requiredId(input, 'accountId');
      const userId = requiredId(input, 'userId');
      const accessLevel = oneOf(input.accessLevel, COLLABORATION_LEVELS);
      // Check the account before the directory, so that nobody can probe members through this action.
      const { productLine } = await store.account(actor, accountId, 'manage');
      const member = await read(userId);
      if (!member.productLines.includes(productLine)) throw new CrmDenied('COLLABORATOR_OUT_OF_SCOPE');
      if (accessLevel === 'collaborate') requireWritable(member);
      const unionId = await deps.unionId(userId);
      if (!unionId) throw new LeadError(409, 'UNION_ID_UNAVAILABLE');
      return store.transact(async tx => {
        const account = await store.account(actor, accountId, 'manage', tx);
        if (account.ownerId === userId) throw new LeadError(409, 'COLLABORATOR_IS_OWNER');
        const now = clock();
        const before = await run('DELETE FROM crm_account_collaborators WHERE account_id = $1::bigint AND ' +
          '(user_id = $2::bigint OR user_union_id = $3) RETURNING user_id, access_level', [account.id, userId, unionId], tx);
        await run('INSERT INTO crm_account_collaborators (account_id, user_union_id, user_id, access_level, granted_by, created_at) ' +
          'VALUES ($1::bigint, $2, $3::bigint, $4, $5::bigint, $6::timestamptz)',
        [account.id, unionId, userId, accessLevel, actor.id, now.toISOString()], tx);
        await store.audit(actor, {
          action: 'crm.account.collaborator_set', targetType: 'crm_account', targetId: account.id,
          before: { accessLevel: before[0]?.access_level ?? null }, after: { userId, accessLevel },
        }, now, tx);
        return { accountId: account.id, userId, accessLevel };
      });
    },

    // Grants are read from the table on every request, so a removal counts from the next one on.
    async removeCollaborator(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const input = strictInput(raw, ['accountId', 'userId']);
      const accountId = requiredId(input, 'accountId');
      const userId = requiredId(input, 'userId');
      return store.transact(async tx => {
        const account = await store.account(actor, accountId, 'manage', tx);
        const [removed] = await run('DELETE FROM crm_account_collaborators WHERE account_id = $1::bigint AND user_id = $2::bigint ' +
          'RETURNING access_level', [account.id, userId], tx);
        if (removed) {
          await store.audit(actor, {
            action: 'crm.account.collaborator_remove', targetType: 'crm_account', targetId: account.id,
            before: { userId, accessLevel: removed.access_level },
          }, clock(), tx);
        }
        return { accountId: account.id, userId, removed: !!removed };
      });
    },

    // A sales channel, not an equity relation. It never touches the group tree and never allows a merge.
    async linkPartner(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const input = strictInput(raw, ['accountId', 'partnerId', 'kind', 'notes']);
      const accountId = requiredId(input, 'accountId');
      const partnerId = requiredId(input, 'partnerId');
      const kind = oneOf(input.kind, PARTNER_KINDS);
      const notes = optionalNote(input, 'notes', 500);
      if (accountId === partnerId) throw new LeadError(400, 'INVALID_ARGUMENTS');
      return store.transact(async tx => {
        await run('SELECT id FROM crm_accounts WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE', [[accountId, partnerId]], tx);
        const account = await store.account(actor, accountId, 'manage', tx);
        const partner = await store.account(actor, partnerId, 'read', tx);
        if (partner.mergedIntoId) throw new LeadError(409, 'ACCOUNT_MERGED');
        const now = clock();
        const [row] = await run('INSERT INTO crm_account_links (account_id, partner_id, kind, notes, created_by, created_at) ' +
          'VALUES ($1::bigint, $2::bigint, $3, $4, $5::bigint, $6::timestamptz) ON CONFLICT DO NOTHING RETURNING id',
        [account.id, partner.id, kind, notes, actor.id, now.toISOString()], tx);
        if (!row) throw new LeadError(409, 'PARTNER_ALREADY_LINKED');
        await store.audit(actor, {
          action: 'crm.account.partner_link', targetType: 'crm_account', targetId: account.id, after: { partnerId: partner.id, kind },
        }, now, tx);
        return { accountId: account.id, partnerId: partner.id, kind, notes };
      });
    },

    // All or nothing. One foreign, stale or merged account in the list keeps every other one where it is.
    async batchTransferAccounts(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const input = strictInput(raw, ['items', 'ownerId', 'reason']);
      const ownerId = requiredId(input, 'ownerId');
      const reason = requiredText(input, 'reason', 200);
      if (!Array.isArray(input.items) || !input.items.length || input.items.length > TRANSFER_LIMIT) {
        throw new LeadError(400, 'INVALID_ARGUMENTS');
      }
      const versions = new Map(input.items.map(item => {
        const entry = strictInput(item, ['accountId', 'version']);
        return [requiredId(entry, 'accountId'), versionOf(entry)] as const;
      }));
      if (versions.size !== input.items.length) throw new LeadError(400, 'INVALID_ARGUMENTS');

      // Members are read before the transaction opens. The receiver has to be a live seller who covers every territory.
      const receivers = new Map<string, CrmActor>();
      const territoryOf = ({ region, productLine }: Account) => JSON.stringify([region, productLine]);
      for (const id of versions.keys()) {
        const account = await store.account(actor, id, 'approve');
        const key = territoryOf(account);
        if (!receivers.has(key)) receivers.set(key, await people.owner(actor, ownerId, account, true));
      }
      const batchId = randomBytes(12).toString('hex');
      const accountIds = await store.transact(async tx => {
        const ids = [...versions.keys()];
        await run('SELECT id FROM crm_accounts WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE', [ids], tx);
        const now = clock();
        for (const id of ids) {
          const account = await store.account(actor, id, 'approve', tx);
          requireReassign(actor, account);
          const owner = receivers.get(territoryOf(account));
          if (account.version !== versions.get(id) || !owner) throw new LeadError(409, 'VERSION_CONFLICT');
          if (account.ownerId === owner.id) throw new LeadError(409, 'OWNER_UNCHANGED');
          const { ownerId: nextOwner, department, team } = recordFor(owner, account);
          const updated = await store.updateAccount(account, { ownerId: nextOwner, department, team }, now, tx);
          // The new owner needs no grant, and an old one must not outlive the next handover.
          await run('DELETE FROM crm_account_collaborators WHERE account_id = $1::bigint AND user_id = $2::bigint', [id, owner.id], tx);
          const keys = ['ownerId', 'department', 'team', 'version'] as const;
          await store.audit(actor, {
            action: 'crm.account.transfer', targetType: 'crm_account', targetId: id,
            before: snapshot(account, keys), after: { ...snapshot(updated, keys), reason, batchId },
          }, now, tx);
        }
        return ids;
      });
      // The handover is committed by now. A failing message is reported and does not undo it.
      let notified = true;
      try {
        await deps.notify({
          domain: 'crm', objectId: 'accounts-' + batchId, eventType: 'status_change', dedupeKey: 'crm-account-transfer-' + batchId,
          recipientUserId: ownerId, title: '客户交接', summary: '共有 ' + accountIds.length + ' 个客户交接给你。', actionUrl: '/crm/accounts',
        });
      } catch {
        notified = false;
      }
      return { batchId, transferred: accountIds.length, accountIds, notified };
    },

    async exportAccounts(actor: CrmActor, raw: unknown) {
      requireWritable(actor);
      const input = strictInput(raw, FILTERS.filter(key => key !== 'view'));
      if (!actor.roles.some(role => APPROVERS.includes(role))) throw new CrmDenied();
      return store.transact(async tx => {
        // Exports of one member take turns, so that parallel requests cannot share the last free slot.
        await store.lock('account-export:' + actor.id, tx);
        const now = clock();
        const offset = DEFAULT_CALENDAR.utcOffsetMinutes * 60_000;
        const midnight = new Date(Math.floor((now.getTime() + offset) / DAY) * DAY - offset);
        const used = await store.auditCount(actor, 'crm.account.export', midnight, tx);
        if (used >= EXPORT_DAILY_LIMIT) throw new LeadError(429, 'EXPORT_DAILY_LIMIT');
        const binds = new Binds();
        const where = whereAccounts(input, accountScope(actor, 'approve', binds), binds, now);
        const rows = await run('SELECT * FROM crm_accounts WHERE ' + where + ' ORDER BY id LIMIT ' + (EXPORT_ROW_LIMIT + 1), binds.values, tx);
        if (rows.length > EXPORT_ROW_LIMIT) throw new LeadError(429, 'EXPORT_ROW_LIMIT');
        const columns = EXPORT_COLUMNS.map(([title]) => title);
        const lines = rows.map(toAccount).map(account => EXPORT_COLUMNS.map(([, value]) => safeCell(value(account))).join(','));
        const exportId = randomBytes(12).toString('hex');
        await store.audit(actor, {
          action: 'crm.account.export', targetType: 'crm_account_export', targetId: exportId,
          after: { filters: input, columns, total: rows.length, accountIds: rows.map(row => String(row.id)) },
        }, now, tx);
        return {
          exportId, total: rows.length, columns, filename: 'crm-accounts-' + now.toISOString().slice(0, 10) + '.csv',
          csv: '\uFEFF' + [columns.map(safeCell).join(','), ...lines].join('\r\n'),
        };
      });
    },

    // Runs inside the conversion transaction of a lead. Binds the stated customer or the only one of that
    // name, and files a new one when there is none yet.
    async bindAccount(actor: CrmActor, lead: Lead, accountId: string | null, tx: Tx): Promise<string> {
      const now = clock();
      let id = accountId ?? lead.accountId;
      let created = false;
      if (!id) {
        if (isPlaceholderCompany(lead.company)) throw new LeadError(409, 'ACCOUNT_REQUIRED');
        await store.lock('account-name:' + lead.company.replace(/\s/g, '').toLowerCase(), tx);
        const [match] = await duplicates(actor, { name: lead.company }, tx);
        if (match.matched) {
          if (match.masked || match.references.length !== 1) throw new LeadError(409, 'ACCOUNT_AMBIGUOUS');
          id = match.references[0].id;
        } else {
          const { ownerId, department, team, region, productLine } = lead;
          ({ id } = await insertAccount(actor, { name: lead.company, ownerId, department, team, region, productLine }, now, tx));
          created = true;
        }
      }
      const account = await store.account(actor, id, 'write', tx);
      if (account.region !== lead.region || account.productLine !== lead.productLine) throw new LeadError(409, 'ACCOUNT_SCOPE_MISMATCH');
      if (account.status !== 'active' || await childCount(account.id, tx)) throw new LeadError(409, 'ACCOUNT_NOT_SIGNABLE');
      await store.audit(actor, {
        action: 'crm.account.bind_lead', targetType: 'crm_account', targetId: account.id, after: { leadId: lead.id, created },
      }, now, tx);
      return account.id;
    },

    async matchPhone(phone: string): Promise<DedupMatch | null> {
      const [row] = await run('SELECT *, ' + inPool('crm_accounts.id') + ' AS pooled FROM crm_accounts WHERE merged_into_id IS NULL AND id IN ' +
        '(SELECT account_id FROM crm_contacts WHERE phone_normalized = $1) ORDER BY id LIMIT 1', [phone]);
      if (!row) return null;
      // Known, but without a word about which customer of the pool it is.
      if (row.pooled === true) return {};
      const { ownerId, department, team, region, productLine, accountCode } = toAccount(row);
      return { scope: { ownerId, department, team, region, productLine: scopeKey(productLine) }, reference: accountCode };
    },
  };
  return { ...service, askAccountAi, ...createContactActions(store, clock, people.names), ...createMergeActions(store, clock) };
}

export type AccountService = ReturnType<typeof createAccountService>;
