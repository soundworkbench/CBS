import { randomBytes } from 'node:crypto';
import { ACCOUNT_GRADES, ACCOUNT_SEGMENTS, ACCOUNT_STATUSES, OWNERSHIP_TYPES, POOL_LOCK_DAYS, STALE_DAYS,
  type AccountSegment } from '../../../shared/account-domain';
import { redactLeadNote } from '../../../shared/lead-domain';
import { CrmDenied, type CrmActor } from '../../access';
import { accountScope, publicAccount, toAccount, type AccountStore } from '../../account-store';
import { LeadError, oneOf, optionalId, optionalText, requestHash, strictInput, type Input } from '../../lead-input';
import { Binds, hasManagementView, type LeadView, type Row } from '../../lead-store';
import { columns, independentScope, type Column, type Policy } from './policy';

const fields: Record<Column, string> = {
  name: 'name', accountCode: 'account_code', grade: 'grade', status: 'status', region: 'region_code',
  productLine: 'product_line', ownershipType: 'ownership_type', lastFollowAt: 'last_follow_at', lastDealAt: 'last_deal_at',
  historicalDealAmount: 'historical_deal_amount', owner: 'owner_id',
};
const filters = ['view', 'keyword', 'grade', 'status', 'region', 'productLine', 'ownershipType', 'ownerId',
  'parentGroupId', 'segment', 'sortBy', 'sortDirection', 'page', 'pageSize'];
const day = 86400000;
const invalid = () => new LeadError(400, 'INVALID_ARGUMENTS');

function segmentSql(key: AccountSegment, now: Date, binds: Binds) {
  const ago = (days: number) => binds.add(new Date(now.getTime() - days * day).toISOString()) + '::timestamptz';
  if (key === 'key') return "grade IN ('A','B')";
  if (key === 'stale') return "(status = 'active' AND COALESCE(last_follow_at, created_at) <= " + ago(STALE_DAYS) + ')';
  return 'last_deal_at >= ' + ago(POOL_LOCK_DAYS);
}

function query(actor: CrmActor, input: Input, now: Date, exporting: boolean) {
  const view: LeadView = oneOf(input.view ?? 'personal', ['personal', 'management'] as const);
  if (view === 'management' && !hasManagementView(actor)) throw new CrmDenied();
  const binds = new Binds();
  const parts = [exporting ? independentScope(actor, binds, view) : accountScope(actor, 'read', binds, view)];
  const eq = (field: string, value: string | null, cast = '') => {
    if (value) parts.push(field + ' = ' + binds.add(value) + cast);
  };
  if (input.status === undefined) parts.push('merged_into_id IS NULL');
  else eq('status', oneOf(input.status, ACCOUNT_STATUSES));
  if (input.grade !== undefined) eq('grade', oneOf(input.grade, ACCOUNT_GRADES));
  if (input.ownershipType !== undefined) eq('ownership_type', oneOf(input.ownershipType, OWNERSHIP_TYPES));
  eq('region_code', optionalText(input, 'region', 80));
  eq('product_line', optionalText(input, 'productLine', 80));
  eq('owner_id', optionalId(input, 'ownerId'), '::bigint');
  eq('parent_group_id', optionalId(input, 'parentGroupId'), '::bigint');
  const keyword = optionalText(input, 'keyword', 60);
  if (keyword) {
    const pattern = binds.add('%' + keyword.replace(/[\\%_]/g, '\\$&') + '%');
    parts.push('(' + ['name', 'legal_entity_name', 'account_code'].map(key => key + ' ILIKE ' + pattern).join(' OR ') + ')');
  }
  const base = parts.join(' AND ');
  const segment = input.segment === undefined ? undefined : oneOf(input.segment, ACCOUNT_SEGMENTS);
  const sort = input.sortBy ?? 'updatedAt';
  if (typeof sort !== 'string' || (sort !== 'updatedAt' && !Object.hasOwn(fields, sort))) throw invalid();
  const column = sort === 'updatedAt' ? 'updated_at' : fields[sort as Column];
  const dir = oneOf(input.sortDirection ?? 'desc', ['asc', 'desc'] as const);
  const order = column + ' ' + dir + ' NULLS LAST, id ' + dir;
  return { view, binds, base, segment, order, sort };
}

export function maskedText(value: unknown) {
  return redactLeadNote(String(value ?? '')).replace(/(?:wxid_[\w-]+|(?:微信|企微|wechat|weixin|qq|im)\s*[:：=]\s*[\w.@-]+)/giu, '[已脱敏]');
}

export function csvCell(value: unknown) {
  const text = maskedText(value);
  const prefix = /^[\s\p{Cf}\x00-\x1f]*[=+@\-＝＋＠－|\t\r\n]/u.test(text) ? "'" : '';
  return '"' + prefix + text.replace(/"/g, '""') + '"';
}

function visibleColumns(raw: unknown, grants: Record<string, readonly string[]>, actor: CrmActor) {
  if (!Array.isArray(raw) || !raw.length || raw.length > Object.keys(columns).length || new Set(raw).size !== raw.length) {
    throw invalid();
  }
  const keys = raw.map(key => oneOf(key, Object.keys(columns) as Column[]));
  const allowed = keys.filter(key => actor.roles.some(role => grants[key]?.includes(role)));
  if (!allowed.length) throw new CrmDenied();
  return allowed;
}

function pageNumber(raw: unknown, fallback: number, max: number) {
  if (raw === undefined) return fallback;
  if ((typeof raw !== 'number' && typeof raw !== 'string') || !/^\d+$/.test(String(raw)) ||
    Number(raw) < 1 || Number(raw) > max) throw invalid();
  return Number(raw);
}

export function accountView(store: AccountStore, policy: Policy, clock: () => Date) {
  async function list(actor: CrmActor, raw: unknown) {
    const input = strictInput(raw, filters);
    const page = pageNumber(input.page, 1, 100000);
    const pageSize = pageNumber(input.pageSize, 20, 100);
    const now = clock();
    const { view, binds, base, segment, order } = query(actor, input, now, false);
    const stats = ACCOUNT_SEGMENTS.map(key => 'count(*) FILTER (WHERE ' + segmentSql(key, now, binds) + ')::int AS "' + key + '"');
    const [counts] = await store.run('SELECT count(*)::int AS "all", ' + stats.join(', ') + ' FROM crm_accounts WHERE ' + base,
      binds.values);
    const rowsQuery = query(actor, input, now, false);
    const b = rowsQuery.binds;
    const where = rowsQuery.base + (segment ? ' AND ' + segmentSql(segment, now, b) : '');
    const rows = await store.run('SELECT * FROM crm_accounts WHERE ' + where + ' ORDER BY ' + order +
      ' LIMIT ' + b.add(pageSize) + ' OFFSET ' + b.add((page - 1) * pageSize), b.values);
    const items = rows.map(row => publicAccount(toAccount(row), now));
    return { items, counts, page, pageSize, view, total: Number(counts[segment ?? 'all']) };
  }

  async function exportAccounts(session: CrmActor, raw: unknown) {
    const initial = await policy.authorize(session, 'account.export');
    const input = strictInput(raw, [...filters, 'visibleColumns', 'columns']);
    if (input.columns !== undefined && input.visibleColumns !== undefined) throw invalid();
    return store.transact(async tx => {
      await store.lock('account-export:' + initial.id, tx);
      const actor = await policy.authorize(initial, 'account.export', tx);
      const settings = await policy.settings(tx);
      const keys = visibleColumns(input.visibleColumns ?? input.columns, settings.columnGrants, actor);
      const now = clock();
      const offset = await policy.offset(tx) * 60000;
      const start = Math.floor((now.getTime() + offset) / day) * day - offset;
      const roles = actor.roles.filter(role => keys.every(key => settings.columnGrants[key]?.includes(role)));
      if (!roles.length) throw new CrmDenied();
      const { binds, base, segment, order, sort } = query({ ...actor, roles }, input, now, true);
      if (sort !== 'updatedAt' && !keys.includes(sort as Column)) throw invalid();
      const where = base + (segment ? ' AND ' + segmentSql(segment, now, binds) : '');
      const selection = keys.map(key => fields[key]);
      // Lock the full match in one statement. Never serve the first N rows of an oversized result.
      const rows = await store.run('WITH matched AS MATERIALIZED (SELECT id, updated_at, ' + selection.join(', ') +
        ' FROM crm_accounts WHERE ' + where + ' ORDER BY ' + order + ' FOR SHARE) ' +
        'SELECT *, count(*) OVER () AS matched_count FROM matched ORDER BY ' + order +
        ' LIMIT ' + binds.add(settings.rowLimit), binds.values, tx);
      const total = Number(rows[0]?.matched_count ?? 0);
      if (total > settings.rowLimit) throw new LeadError(429, 'EXPORT_ROW_LIMIT');
      if (rows.length !== total) throw new LeadError(409, 'EXPORT_CHANGED');
      const [usage] = await store.run(`SELECT COALESCE(sum((after_json->>'total')::bigint), 0) AS used
        FROM sw_governance_audit_logs WHERE actor_user_id = $1::bigint AND action = 'crm.account.export'
        AND status = 'ok' AND created_at >= $2::timestamptz AND created_at < $3::timestamptz`,
      [actor.id, new Date(start).toISOString(), new Date(start + day).toISOString()], tx)
        .catch(() => { throw new LeadError(503, 'AUDIT_UNAVAILABLE'); });
      if (!Number.isSafeInteger(Number(usage?.used)) || Number(usage.used) < 0) throw new LeadError(503, 'AUDIT_UNAVAILABLE');
      if (Number(usage.used) + total > settings.dailyRows) throw new LeadError(429, 'EXPORT_DAILY_LIMIT');
      const titles = keys.map(key => columns[key]);
      const owners = new Map<unknown, string>();
      const line = (row: Row) => keys.map(key => {
        const value = row[fields[key]];
        if (key === 'owner') {
          if (!owners.has(value)) owners.set(value, '成员' + (owners.size + 1));
          return csvCell(owners.get(value));
        }
        return csvCell(value instanceof Date ? value.toISOString() : value);
      }).join(',');
      const csv = '\uFEFF' + [titles.map(csvCell).join(','), ...rows.map(line)].join('\r\n');
      const exportId = randomBytes(12).toString('hex');
      await store.audit(actor, {
        action: 'crm.account.export', targetType: 'crm_account_export', targetId: exportId,
        after: { filterDigest: requestHash('account.export', input), columns: keys, total },
      }, now, tx);
      const current = await policy.authorize(actor, 'account.export', tx);
      if (requestHash('scope', { actor }) !== requestHash('scope', { actor: current })) throw new CrmDenied();
      return { exportId, columns: titles, total, filename: 'crm-accounts-' + now.toISOString().slice(0, 10) + '.csv', csv };
    });
  }

  return { list, exportAccounts };
}
