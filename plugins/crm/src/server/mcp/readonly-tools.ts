import type { McpToolDefinition } from '../../../../workbench-shell/src/shared/server-registry';
import {
  ACCOUNT_GRADES, OWNERSHIP_TYPES, POOL_LOCK_DAYS, poolLocks,
  type AccountGrade, type OwnershipType, type PartnerKind,
} from '../../shared/account-domain';
import {
  amountOf, CLOSED_STAGES, CONTROL_LEVELS, DEAL_STAGE_KEYS, isClosed, toCents, weightedCents,
  type ControlLevel, type DealStage, type Milestone,
} from '../../shared/deal-domain';
import { defaultChannels } from '../../shared/lead-channels';
import {
  DEFAULT_CALENDAR, LEAD_STATUSES, redactContactData, workingHoursBetween,
  type LeadStatus, type WorkCalendar,
} from '../../shared/lead-domain';
import { DORMANT_DAYS } from '../../shared/pool-domain';
import { isCrmRole, type CrmRole } from '../../shared/roles';
import type { CrmActor } from '../access';
import { PARTNER_EVENTS, TIMELINE_NOTE } from '../account-digest';
import { accountScope, toAccount } from '../account-store';
import { id as idSchema, schema, text } from '../deal-mcp';
import { dealHealth, isPastDue } from '../deal-settings';
import { dealScope } from '../deal-store';
import { strictInput } from '../lead-input';
import { createPeople } from '../lead-people';
import {
  Binds, CONTACTED, hasManagementView, inPool, isOverdue, matchesRule, scopeFilter, WAITING,
  type LeadView, type Row, type Tx,
} from '../lead-store';
import { readLedgerFeed } from '../pool-settings';
import {
  DAY, DOMESTIC, hardLock, iso, POOL_COLUMNS, POOL_FROM, poolScope, publicPoolItem,
} from '../pool-store';
import {
  CRM_MCP_READ_POLICY, decodeCursor, DEFAULT_LIMIT, encodeCursor, MAX_LIMIT, McpReadError,
  parseLimit, type McpPolicyRuntime, type McpRuntimeDeps,
} from './mcp-policy';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T[\d:.+-]+Z?)?$/;
const isoNullable = (value: unknown) => value === null || value === undefined ? null : iso(value);
const likePattern = (keyword: string) => '%' + keyword.replace(/[\\%_]/g, '\\$&') + '%';

function optionalTrimmedString(raw: unknown, maxLen: number): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') throw new McpReadError(400, 'INVALID_ARGUMENTS');
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen) throw new McpReadError(400, 'INVALID_ARGUMENTS');
  return trimmed;
}

function optionalBool(raw: unknown): boolean | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'boolean') throw new McpReadError(400, 'INVALID_ARGUMENTS');
  return raw;
}

function optionalEnum<T extends string>(raw: unknown, allowed: readonly T[]): T | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !allowed.includes(raw as T)) throw new McpReadError(400, 'INVALID_ARGUMENTS');
  return raw as T;
}

function optionalInt(raw: unknown, min: number, max: number): number | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    throw new McpReadError(400, 'INVALID_ARGUMENTS');
  }
  return raw;
}

function optionalIsoDate(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !DATE_PATTERN.test(raw)) throw new McpReadError(400, 'INVALID_DATE');
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) throw new McpReadError(400, 'INVALID_DATE');
  return new Date(parsed).toISOString();
}

function requiredId(raw: unknown): string {
  if (typeof raw !== 'string' || !/^[1-9][0-9]{0,18}$/.test(raw)) throw new McpReadError(400, 'INVALID_ID');
  return raw;
}

function optionalIdParam(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  return requiredId(raw);
}

async function regionalCalendarResolver(
  run: (sql: string, bind?: unknown[], tx?: Tx) => Promise<Row[]>,
  platformCalendar: WorkCalendar,
  tx: Tx,
) {
  const rules = await run(
    "SELECT conditions, target FROM crm_routing_rules WHERE type = 'work_calendar' AND enabled = TRUE ORDER BY priority, id",
    [],
    tx,
  );
  const days = (val: unknown) => Array.isArray(val) ? val.filter((d): d is string => typeof d === 'string') : [];
  return (region: string): WorkCalendar => {
    const matched = rules.filter(r => matchesRule(r.conditions, { region })).map(r => (r.target ?? {}) as Row);
    if (!matched.length) return platformCalendar;
    const offset = matched.find(t => Number.isInteger(t.utcOffsetMinutes))?.utcOffsetMinutes;
    return {
      holidays: matched.flatMap(t => days(t.holidays)),
      workdays: matched.flatMap(t => days(t.workdays)),
      utcOffsetMinutes: typeof offset === 'number' ? offset : (platformCalendar.utcOffsetMinutes ?? DEFAULT_CALENDAR.utcOffsetMinutes),
    };
  };
}

function leadTodoLabel(status: LeadStatus, contacted: boolean): string | null {
  if (status === 'assigned' && !contacted) return '待首通';
  if (status === 'pending_triage') return '待分拣';
  if (status === 'pending_dispatch') return '待分派';
  if (status === 'following' || status === 'qualified') return '待跟进';
  return null;
}

const PERIOD_START = "GREATEST(COALESCE(crm_accounts.last_follow_at, crm_accounts.created_at), CASE WHEN r.status = 'claimed' THEN r.left_at END)";
const PERIOD_END = 'GREATEST(' + PERIOD_START + " + interval '" + DORMANT_DAYS * 24 + " hours', crm_accounts.last_deal_at + interval '" +
  POOL_LOCK_DAYS * 24 + " hours')";
const LEDGER_GAP_SQL = '(crm_accounts.last_deal_at IS NULL AND crm_accounts.historical_deal_amount > 0)';

export function createReadonlyTools(
  deps: McpRuntimeDeps,
  runtime: McpPolicyRuntime,
): McpToolDefinition[] {
  const people = createPeople(deps.db, deps.read);
  const canAccess = (actor: { roles: readonly string[] }) => Array.isArray(actor?.roles) && actor.roles.some(isCrmRole);

  // 1. crm_search_leads
  const searchLeads: McpToolDefinition = {
    name: 'crm_search_leads',
    title: '检索线索',
    description: '按关键词、产线、状态、来源渠道、时间窗、待首通或满 48 工作小时未跟进筛选授权范围内的线索，返回脱敏摘要与聚合统计',
    tier: 'read',
    timeoutMs: runtime.timeoutMs,
    canAccess,
    inputSchema: schema({
      keyword: text(60),
      product_line: text(80),
      status: { enum: LEAD_STATUSES },
      source: text(60),
      created_from: text(40),
      created_to: text(40),
      pending_first_call: { type: 'boolean' },
      overdue_48h: { type: 'boolean' },
      limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
      cursor: text(512),
    }, []),
    execute: (args, ctx) => runtime.runAuditedReadTool('crm_search_leads', args, ctx, async ({ actor, platform, run, now }, tx) => {
      const input = strictInput(args, [
        'keyword', 'product_line', 'status', 'source', 'created_from', 'created_to',
        'pending_first_call', 'overdue_48h', 'limit', 'cursor',
      ]);
      const keyword = optionalTrimmedString(input.keyword, 60);
      const productLine = optionalTrimmedString(input.product_line, 80);
      const status = optionalEnum(input.status, LEAD_STATUSES);
      const source = optionalTrimmedString(input.source, 60);
      const createdFrom = optionalIsoDate(input.created_from);
      const createdTo = optionalIsoDate(input.created_to);
      const pendingFirstCall = optionalBool(input.pending_first_call);
      const overdue48h = optionalBool(input.overdue_48h);
      const limit = parseLimit(input.limit, DEFAULT_LIMIT, MAX_LIMIT);

      const scopedLines = runtime.narrowProductLines(actor, platform.enabledProductLines, productLine);
      const scopedActor: CrmActor = { ...actor, productLines: scopedLines };
      const filters = {
        keyword: keyword ?? null, productLine: productLine ?? null, status: status ?? null,
        source: source ?? null, createdFrom: createdFrom ?? null, createdTo: createdTo ?? null,
        pendingFirstCall: pendingFirstCall ?? null, overdue48h: overdue48h ?? null, limit,
      };
      const offset = decodeCursor(input.cursor, 'crm_search_leads', actor.id, filters);

      const binds = new Binds();
      const view: LeadView = hasManagementView(scopedActor) ? 'management' : 'personal';
      const parts = [
        scopeFilter(scopedActor, view, binds),
        'deleted_at IS NULL',
        'NOT ' + inPool('crm_leads.account_id'),
        status ? 'status = ' + binds.add(status) : "status <> 'voided'",
      ];
      if (source) {
        const names = [source];
        if (Object.hasOwn(defaultChannels.labelByCode, source)) names.push(defaultChannels.labelByCode[source]);
        parts.push('source = ANY(' + binds.add(names) + '::text[])');
      }
      if (keyword) {
        const pat = binds.add(likePattern(keyword));
        parts.push('(company ILIKE ' + pat + ' OR lead_code ILIKE ' + pat + ')');
      }
      if (createdFrom) parts.push('created_at >= ' + binds.add(createdFrom) + '::timestamptz');
      if (createdTo) parts.push('created_at <= ' + binds.add(createdTo) + '::timestamptz');

      const rows = await run(
        'SELECT id, lead_code, company, status, source, region_code, product_line, owner_id, grade, score, ' +
        'next_follow_at, status_changed_at, created_at, updated_at, ' +
        'CASE WHEN phone_normalized IS NOT NULL AND length(phone_normalized) >= 4 ' +
        'THEN right(phone_normalized, 4) ELSE NULL END AS phone_last4, ' +
        CONTACTED + ' AS contacted ' +
        'FROM crm_leads WHERE ' + parts.join(' AND ') + ' ORDER BY created_at DESC, id DESC',
        binds.values,
        tx,
      );

      const calendarFor = await regionalCalendarResolver(run, platform.calendar, tx);
      const enriched = rows.map(row => {
        const rowStatus = String(row.status) as LeadStatus;
        const contacted = row.contacted === true;
        const statusChangedAt = iso(row.status_changed_at);
        const region = String(row.region_code);
        const cal = calendarFor(region);
        const workHours = Math.floor(workingHoursBetween(new Date(statusChangedAt), now, cal));
        const overdue = isOverdue({ status: rowStatus, statusChangedAt }, contacted, now, cal, platform.leadOverdueHours);
        const isPendingFirstCall = rowStatus === 'assigned' && !contacted;
        return { row, rowStatus, contacted, workHours, overdue, isPendingFirstCall };
      }).filter(item => {
        if (pendingFirstCall !== undefined && item.isPendingFirstCall !== pendingFirstCall) return false;
        if (overdue48h !== undefined && item.overdue !== overdue48h) return false;
        return true;
      });

      const byStatus: Record<string, number> = {};
      let pendingFirstCallCount = 0;
      let overdue48hCount = 0;
      for (const item of enriched) {
        byStatus[item.rowStatus] = (byStatus[item.rowStatus] ?? 0) + 1;
        if (item.isPendingFirstCall) pendingFirstCallCount++;
        if (item.overdue) overdue48hCount++;
      }

      const slice = enriched.slice(offset, offset + limit);
      const ownerNames = await people.names(slice.map(item => String(item.row.owner_id)));
      const items = slice.map(({ row, rowStatus, contacted, workHours, overdue, isPendingFirstCall }) => {
        const id = String(row.id);
        const ownerId = String(row.owner_id);
        const last4 = typeof row.phone_last4 === 'string' && row.phone_last4.length > 0
          ? '****' + row.phone_last4.slice(-4) : null;
        return {
          id,
          leadCode: String(row.lead_code),
          company: redactContactData(String(row.company)),
          status: rowStatus,
          source: String(row.source),
          productLine: String(row.product_line),
          region: String(row.region_code),
          grade: String(row.grade),
          score: Number(row.score),
          ownerName: ownerId === '0' ? null : (ownerNames.get(ownerId) ?? null),
          nextFollowAt: isoNullable(row.next_follow_at),
          todo: leadTodoLabel(rowStatus, contacted),
          pendingFirstCall: isPendingFirstCall,
          overdue48h: overdue,
          overdueWorkHours: WAITING.includes(rowStatus) && !contacted ? workHours : 0,
          phoneLast4: last4,
          createdAt: iso(row.created_at),
          path: '/crm/leads/' + id,
        };
      });

      const nextCursor = offset + limit < enriched.length
        ? encodeCursor('crm_search_leads', actor.id, filters, offset + limit)
        : null;
      return {
        payload: {
          items,
          nextCursor,
          summary: {
            total: enriched.length,
            pendingFirstCallCount,
            overdue48hCount,
            overdueThresholdHours: platform.leadOverdueHours,
            byStatus,
          },
        },
        hitCount: items.length,
      };
    }),
  };

  // 2. crm_search_accounts
  const searchAccounts: McpToolDefinition = {
    name: 'crm_search_accounts',
    title: '检索客户与集团',
    description: '按名称、级别、股权类型、产线、保护态或母集团筛选授权范围内的客户，返回客户索引与集团/BG/BU/代采摘要，不展开动态',
    tier: 'read',
    timeoutMs: runtime.timeoutMs,
    canAccess,
    inputSchema: schema({
      keyword: text(60),
      grade: { enum: ACCOUNT_GRADES },
      ownership_type: { enum: OWNERSHIP_TYPES },
      product_line: text(80),
      protection_state: { enum: ['protected', 'unprotected'] },
      protected_only: { type: 'boolean' },
      parent_group_id: idSchema,
      limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
      cursor: text(512),
    }, []),
    execute: (args, ctx) => runtime.runAuditedReadTool('crm_search_accounts', args, ctx, async ({ actor, platform, run, now }, tx) => {
      const input = strictInput(args, [
        'keyword', 'grade', 'ownership_type', 'product_line', 'protection_state',
        'protected_only', 'parent_group_id', 'limit', 'cursor',
      ]);
      const keyword = optionalTrimmedString(input.keyword, 60);
      const grade = optionalEnum(input.grade, ACCOUNT_GRADES);
      const ownershipType = optionalEnum(input.ownership_type, OWNERSHIP_TYPES);
      const productLine = optionalTrimmedString(input.product_line, 80);
      const protectionState = optionalEnum(input.protection_state, ['protected', 'unprotected'] as const);
      const protectedOnly = optionalBool(input.protected_only);
      const parentGroupId = optionalIdParam(input.parent_group_id);
      const limit = parseLimit(input.limit, DEFAULT_LIMIT, MAX_LIMIT);

      const effectiveProtection = protectionState ?? (protectedOnly === true ? 'protected' : undefined);
      const scopedLines = runtime.narrowProductLines(actor, platform.enabledProductLines, productLine);
      const scopedActor: CrmActor = { ...actor, productLines: scopedLines };
      const filters = {
        keyword: keyword ?? null, grade: grade ?? null, ownershipType: ownershipType ?? null,
        productLine: productLine ?? null, protectionState: effectiveProtection ?? null,
        parentGroupId: parentGroupId ?? null, limit,
      };
      const offset = decodeCursor(input.cursor, 'crm_search_accounts', actor.id, filters);

      const binds = new Binds();
      const parts = [
        accountScope(scopedActor, 'read', binds),
        'crm_accounts.merged_into_id IS NULL',
      ];
      if (grade) parts.push('crm_accounts.grade = ' + binds.add(grade));
      if (ownershipType) parts.push('crm_accounts.ownership_type = ' + binds.add(ownershipType));
      if (parentGroupId) parts.push('crm_accounts.parent_group_id = ' + binds.add(parentGroupId) + '::bigint');
      if (keyword) {
        const pat = binds.add(likePattern(keyword));
        parts.push('(crm_accounts.name ILIKE ' + pat + ' OR crm_accounts.legal_entity_name ILIKE ' + pat +
          ' OR crm_accounts.account_code ILIKE ' + pat + ' OR crm_accounts.bg_name ILIKE ' + pat +
          ' OR crm_accounts.bu_name ILIKE ' + pat + ')');
      }
      if (effectiveProtection) {
        const lockCutoff = new Date(now.getTime() - POOL_LOCK_DAYS * DAY).toISOString();
        const lockExpr = '(crm_accounts.has_overseas_deal = TRUE OR crm_accounts.last_deal_at >= ' +
          binds.add(lockCutoff) + '::timestamptz)';
        parts.push(effectiveProtection === 'protected' ? lockExpr : 'NOT ' + lockExpr);
      }

      const whereSql = parts.join(' AND ');
      const allRows = await run(
        'SELECT crm_accounts.id, crm_accounts.account_code, crm_accounts.name, crm_accounts.legal_entity_name, ' +
        'crm_accounts.grade, crm_accounts.ownership_type, crm_accounts.status, crm_accounts.region_code, ' +
        'crm_accounts.product_line, crm_accounts.owner_id, crm_accounts.parent_group_id, crm_accounts.bg_name, ' +
        'crm_accounts.bg_region_focus, crm_accounts.bu_name, crm_accounts.entity_isolated, ' +
        'crm_accounts.active_deal_count, crm_accounts.last_deal_at, crm_accounts.has_overseas_deal, ' +
        'crm_accounts.historical_deal_amount, crm_accounts.last_follow_at, crm_accounts.updated_at ' +
        'FROM crm_accounts WHERE ' + whereSql + ' ORDER BY crm_accounts.updated_at DESC, crm_accounts.id DESC',
        binds.values,
        tx,
      );

      const byGrade: Record<string, number> = {};
      const byOwnershipType: Record<string, number> = {};
      let protectedCount = 0;
      for (const row of allRows) {
        const g = String(row.grade);
        const o = String(row.ownership_type);
        byGrade[g] = (byGrade[g] ?? 0) + 1;
        byOwnershipType[o] = (byOwnershipType[o] ?? 0) + 1;
        const locks = poolLocks({
          historicalDealAmount: Number(row.historical_deal_amount ?? 0),
          activeDealCount: Number(row.active_deal_count ?? 0),
          lastDealAt: isoNullable(row.last_deal_at),
          hasOverseasDeal: row.has_overseas_deal === true,
        }, now);
        if (locks.length > 0) protectedCount++;
      }

      const pageRows = allRows.slice(offset, offset + limit);
      const pageIds = pageRows.map(r => String(r.id));
      const parentIds = [...new Set(pageRows.map(r => r.parent_group_id).filter(Boolean).map(String))];

      const parentNames = new Map<string, string>();
      if (parentIds.length) {
        const pBinds = new Binds();
        const pRows = await run(
          'SELECT crm_accounts.id, crm_accounts.name FROM crm_accounts WHERE crm_accounts.id = ANY(' +
          pBinds.add(parentIds) + '::bigint[]) AND ' + accountScope(scopedActor, 'read', pBinds),
          pBinds.values,
          tx,
        );
        for (const p of pRows) parentNames.set(String(p.id), redactContactData(String(p.name)));
      }

      const linksByAccount = new Map<string, { kinds: Set<PartnerKind>; count: number }>();
      if (pageIds.length) {
        const linkRows = await run(
          'SELECT account_id, kind FROM crm_account_links WHERE account_id = ANY($1::bigint[]) ORDER BY account_id, kind',
          [pageIds],
          tx,
        );
        for (const l of linkRows) {
          const aid = String(l.account_id);
          const entry = linksByAccount.get(aid) ?? { kinds: new Set<PartnerKind>(), count: 0 };
          entry.kinds.add(String(l.kind) as PartnerKind);
          entry.count++;
          linksByAccount.set(aid, entry);
        }
      }

      const ownerNames = await people.names(pageRows.map(r => String(r.owner_id)));
      const items = pageRows.map(row => {
        const id = String(row.id);
        const ownerId = String(row.owner_id);
        const parentId = row.parent_group_id ? String(row.parent_group_id) : null;
        const locks = poolLocks({
          historicalDealAmount: Number(row.historical_deal_amount ?? 0),
          activeDealCount: Number(row.active_deal_count ?? 0),
          lastDealAt: isoNullable(row.last_deal_at),
          hasOverseasDeal: row.has_overseas_deal === true,
        }, now);
        const linkInfo = linksByAccount.get(id);
        return {
          id,
          accountCode: String(row.account_code),
          name: redactContactData(String(row.name)),
          legalEntityName: redactContactData(String(row.legal_entity_name)),
          grade: String(row.grade) as AccountGrade,
          ownershipType: String(row.ownership_type) as OwnershipType,
          status: String(row.status),
          productLine: String(row.product_line),
          region: String(row.region_code),
          ownerName: ownerId === '0' ? null : (ownerNames.get(ownerId) ?? null),
          protectionState: locks.length > 0 ? 'protected' : 'unprotected',
          protectionLocks: locks,
          groupSummary: {
            parentGroupId: parentId && parentNames.has(parentId) ? parentId : null,
            parentGroupName: parentId ? (parentNames.get(parentId) ?? null) : null,
            bgName: row.bg_name ? redactContactData(String(row.bg_name)) : null,
            bgRegionFocus: row.bg_region_focus ? redactContactData(String(row.bg_region_focus)) : null,
            buName: row.bu_name ? redactContactData(String(row.bu_name)) : null,
            entityIsolated: row.entity_isolated === true,
          },
          channelSummary: {
            partnerKinds: linkInfo ? [...linkInfo.kinds] : [],
            linkCount: linkInfo?.count ?? 0,
          },
          activeDealCount: Number(row.active_deal_count ?? 0),
          lastFollowAt: isoNullable(row.last_follow_at),
          path: '/crm/accounts/' + id,
        };
      });

      const nextCursor = offset + limit < allRows.length
        ? encodeCursor('crm_search_accounts', actor.id, filters, offset + limit)
        : null;
      return {
        payload: {
          items,
          nextCursor,
          summary: {
            total: allRows.length,
            protectedCount,
            byGrade,
            byOwnershipType,
          },
        },
        hitCount: items.length,
      };
    }),
  };

  // 3. crm_get_account_snapshot
  const getAccountSnapshot: McpToolDefinition = {
    name: 'crm_get_account_snapshot',
    title: '客户 360 快照',
    description: '按单一客户 ID 返回授权范围内的 360 脱敏快照（主档摘要、集团上下级、在途商机汇总、联系人数与最近统一时间轴事件）',
    tier: 'read',
    timeoutMs: runtime.timeoutMs,
    canAccess,
    inputSchema: schema({
      account_id: idSchema,
      timeline_limit: { type: 'integer', minimum: 1, maximum: 10 },
    }, ['account_id']),
    execute: (args, ctx) => runtime.runAuditedReadTool('crm_get_account_snapshot', args, ctx, async ({ actor, platform, run, now }, tx) => {
      const input = strictInput(args, ['account_id', 'timeline_limit']);
      const accountId = requiredId(input.account_id);
      const timelineLimit = parseLimit(input.timeline_limit, 5, 10);

      const aBinds = new Binds();
      const [row] = await run(
        'SELECT crm_accounts.id, crm_accounts.account_code, crm_accounts.name, crm_accounts.legal_entity_name, ' +
        'crm_accounts.parent_group_id, crm_accounts.bg_name, crm_accounts.bg_region_focus, crm_accounts.bu_name, ' +
        'crm_accounts.ownership_type, crm_accounts.entity_isolated, crm_accounts.grade, crm_accounts.status, ' +
        'crm_accounts.region_code, crm_accounts.product_line, crm_accounts.owner_id, crm_accounts.historical_deal_amount, ' +
        'crm_accounts.active_deal_count, crm_accounts.last_deal_at, crm_accounts.has_overseas_deal, ' +
        'crm_accounts.last_follow_at, crm_accounts.updated_at ' +
        'FROM crm_accounts WHERE crm_accounts.id = ' + aBinds.add(accountId) + '::bigint AND ' +
        accountScope(actor, 'read', aBinds),
        aBinds.values,
        tx,
      );
      if (!row) throw new McpReadError(403, 'CRM_ACCESS_DENIED');

      const ownerId = String(row.owner_id);
      const ownerNames = await people.names([ownerId]);
      const locks = poolLocks({
        historicalDealAmount: Number(row.historical_deal_amount ?? 0),
        activeDealCount: Number(row.active_deal_count ?? 0),
        lastDealAt: isoNullable(row.last_deal_at),
        hasOverseasDeal: row.has_overseas_deal === true,
      }, now);

      // Group hierarchy (strictly within accountScope, capped to stay within 50 total items)
      let parent: { id: string; accountCode: string; name: string; grade: string; path: string } | null = null;
      if (row.parent_group_id) {
        const pBinds = new Binds();
        const [pRow] = await run(
          'SELECT crm_accounts.id, crm_accounts.account_code, crm_accounts.name, crm_accounts.grade ' +
          'FROM crm_accounts WHERE crm_accounts.id = ' + pBinds.add(String(row.parent_group_id)) + '::bigint AND ' +
          accountScope(actor, 'read', pBinds),
          pBinds.values,
          tx,
        );
        if (pRow) {
          const pid = String(pRow.id);
          parent = {
            id: pid,
            accountCode: String(pRow.account_code),
            name: redactContactData(String(pRow.name)),
            grade: String(pRow.grade),
            path: '/crm/accounts/' + pid,
          };
        }
      }

      const maxChildren = Math.max(1, Math.min(20, MAX_LIMIT - timelineLimit - 10));
      const cBinds = new Binds();
      const childWhere = 'crm_accounts.parent_group_id = ' + cBinds.add(accountId) +
        '::bigint AND crm_accounts.merged_into_id IS NULL AND ' + accountScope(actor, 'read', cBinds);
      const [childCountRow] = await run(
        'SELECT count(*)::int AS total FROM crm_accounts WHERE ' + childWhere,
        cBinds.values,
        tx,
      );
      const childRows = await run(
        'SELECT crm_accounts.id, crm_accounts.account_code, crm_accounts.name, crm_accounts.grade, crm_accounts.bu_name ' +
        'FROM crm_accounts WHERE ' + childWhere + ' ORDER BY crm_accounts.id ASC LIMIT ' + maxChildren,
        cBinds.values,
        tx,
      );
      const children = childRows.map(c => {
        const cid = String(c.id);
        return {
          id: cid,
          accountCode: String(c.account_code),
          name: redactContactData(String(c.name)),
          grade: String(c.grade),
          buName: c.bu_name ? redactContactData(String(c.bu_name)) : null,
          path: '/crm/accounts/' + cid,
        };
      });

      const linkRows = await run(
        'SELECT kind, partner_id FROM crm_account_links WHERE account_id = $1::bigint ORDER BY kind, partner_id LIMIT 10',
        [accountId],
        tx,
      );
      const partnerIds = [...new Set(linkRows.map(l => String(l.partner_id)))];
      const partnerNames = new Map<string, string>();
      if (partnerIds.length) {
        const prBinds = new Binds();
        const prRows = await run(
          'SELECT crm_accounts.id, crm_accounts.name FROM crm_accounts WHERE crm_accounts.id = ANY(' +
          prBinds.add(partnerIds) + '::bigint[]) AND ' + accountScope(actor, 'read', prBinds),
          prBinds.values,
          tx,
        );
        for (const pr of prRows) partnerNames.set(String(pr.id), redactContactData(String(pr.name)));
      }
      const partnerLinks = linkRows.map(l => {
        const pid = String(l.partner_id);
        return {
          kind: String(l.kind) as PartnerKind,
          partnerId: partnerNames.has(pid) ? pid : null,
          partnerName: partnerNames.get(pid) ?? null,
        };
      });

      // Open deals summary (requires deal.read on actor's roles)
      const dealRoles = runtime.rolesPermitted(actor.roles, platform.rbac, 'deal.read');
      let openDealsSummary: {
        count: number;
        totalAmount: number;
        weightedAmount: number;
        byStage: Record<string, { count: number; totalAmount: number; weightedAmount: number }>;
      } | null = null;
      let scopedDealIds: string[] = [];
      if (dealRoles.length > 0) {
        const dealActor: CrmActor = { ...actor, roles: dealRoles };
        const dBinds = new Binds();
        const dealRows = await run(
          'SELECT id, stage, amount, probability FROM crm_deals WHERE account_id = ' +
          dBinds.add(accountId) + '::bigint AND ' + dealScope(dealActor, dBinds),
          dBinds.values,
          tx,
        );
        scopedDealIds = dealRows.map(d => String(d.id));
        const byStage: Record<string, { count: number; totalCents: number; weightedCents: number }> = {};
        let openCount = 0;
        let openTotalCents = 0;
        let openWeightedCents = 0;
        for (const d of dealRows) {
          const st = String(d.stage) as DealStage;
          if (isClosed(st)) continue;
          const amt = toCents(String(d.amount)) ?? 0;
          const wgt = weightedCents(amt, Number(d.probability ?? 0));
          openCount++;
          openTotalCents += amt;
          openWeightedCents += wgt;
          const bucket = byStage[st] ??= { count: 0, totalCents: 0, weightedCents: 0 };
          bucket.count++;
          bucket.totalCents += amt;
          bucket.weightedCents += wgt;
        }
        openDealsSummary = {
          count: openCount,
          totalAmount: amountOf(openTotalCents),
          weightedAmount: amountOf(openWeightedCents),
          byStage: Object.fromEntries(Object.entries(byStage).map(([k, v]) => [k, {
            count: v.count,
            totalAmount: amountOf(v.totalCents),
            weightedAmount: amountOf(v.weightedCents),
          }])),
        };
      }

      // Contact count (zero PII)
      const [contactRow] = await run(
        'SELECT count(*) FILTER (WHERE is_departed = FALSE)::int AS active_count, count(*)::int AS total_count ' +
        'FROM crm_contacts WHERE account_id = $1::bigint',
        [accountId],
        tx,
      );

      // Unified timeline: deduplicated by eventKey, excludes undone items, ONLY time/type/status
      const familyRows = await run(
        'SELECT id FROM crm_accounts WHERE id = $1::bigint OR merged_into_id = $1::bigint',
        [accountId],
        tx,
      );
      const familyIds = familyRows.map(r => String(r.id));

      const auditLogs = await run(
        "SELECT id, action, target_type, status, created_at, after_json->>'eventKey' AS event_key " +
        'FROM sw_governance_audit_logs WHERE ' +
        "(target_type = 'crm_deal' AND target_id = ANY($1::text[]) AND action LIKE 'crm.deal.%') OR " +
        "(action = $2 AND target_type = 'crm_account' AND target_id = ANY($3::text[]) " +
        "AND (after_json->>'dealId' IS NULL OR after_json->>'dealId' = ANY($1::text[]))) " +
        'ORDER BY created_at DESC, id DESC LIMIT 50',
        [scopedDealIds, TIMELINE_NOTE, familyIds],
        tx,
      );

      const partnerFollowups = await run(
        'SELECT e.id, e.event_key, e.wp_status, e.created_at' + PARTNER_EVENTS +
        'AND e.wp_undone_at IS NULL AND d.account_id = ANY($2::bigint[]) ' +
        'AND (d.deal_id IS NULL OR d.deal_id = ANY($1::bigint[])) ' +
        'ORDER BY e.created_at DESC, e.id DESC LIMIT 50',
        [scopedDealIds, familyIds],
        tx,
      );

      const leadRoles = runtime.rolesPermitted(actor.roles, platform.rbac, 'lead.read');
      let leadEvents: Row[] = [];
      if (leadRoles.length > 0) {
        const leadActor: CrmActor = { ...actor, roles: leadRoles };
        const lBinds = new Binds();
        const leadView: LeadView = hasManagementView(leadActor) ? 'management' : 'personal';
        leadEvents = await run(
          'SELECT id, event_key, kind, wp_status, created_at FROM crm_lead_events ' +
          "WHERE COALESCE(wp_status, 'active') <> 'undone' AND wp_undone_at IS NULL AND lead_id IN (" +
          'SELECT id FROM crm_leads WHERE account_id = ANY(' + lBinds.add(familyIds) +
          '::bigint[]) AND deleted_at IS NULL AND ' + scopeFilter(leadActor, leadView, lBinds) +
          ') ORDER BY created_at DESC, id DESC LIMIT 50',
          lBinds.values,
          tx,
        );
      }

      type TimelineSlim = { eventKey: string; at: string; type: string; status: string };
      const combined: TimelineSlim[] = [
        ...auditLogs.map(r => {
          const isNote = r.action === TIMELINE_NOTE;
          const kind = String(r.action).replace(/^crm\.(?:deal|timeline)\./, '');
          return {
            eventKey: typeof r.event_key === 'string' && r.event_key ? r.event_key : 'audit:' + String(r.id),
            at: iso(r.created_at),
            type: isNote ? 'note:followup' : 'deal:' + kind,
            status: String(r.status ?? 'ok'),
          };
        }),
        ...partnerFollowups.map(r => ({
          eventKey: String(r.event_key),
          at: iso(r.created_at),
          type: 'note:partner_followup',
          status: String(r.wp_status ?? 'active'),
        })),
        ...leadEvents.map(r => ({
          eventKey: String(r.event_key),
          at: iso(r.created_at),
          type: 'lead:' + String(r.kind),
          status: String(r.wp_status ?? 'recorded'),
        })),
      ];

      const seenKeys = new Set<string>();
      const recentTimeline = combined
        .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.eventKey < b.eventKey ? 1 : a.eventKey > b.eventKey ? -1 : 0))
        .filter(item => !seenKeys.has(item.eventKey) && !!seenKeys.add(item.eventKey))
        .slice(0, timelineLimit);

      return {
        payload: {
          profile: {
            id: accountId,
            accountCode: String(row.account_code),
            name: redactContactData(String(row.name)),
            legalEntityName: redactContactData(String(row.legal_entity_name)),
            grade: String(row.grade),
            ownershipType: String(row.ownership_type),
            status: String(row.status),
            productLine: String(row.product_line),
            region: String(row.region_code),
            ownerName: ownerId === '0' ? null : (ownerNames.get(ownerId) ?? null),
            protectionState: locks.length > 0 ? 'protected' : 'unprotected',
            protectionLocks: locks,
            bgName: row.bg_name ? redactContactData(String(row.bg_name)) : null,
            bgRegionFocus: row.bg_region_focus ? redactContactData(String(row.bg_region_focus)) : null,
            buName: row.bu_name ? redactContactData(String(row.bu_name)) : null,
            entityIsolated: row.entity_isolated === true,
            lastDealAt: isoNullable(row.last_deal_at),
            lastFollowAt: isoNullable(row.last_follow_at),
            path: '/crm/accounts/' + accountId,
          },
          groupHierarchy: {
            parent,
            children,
            childrenTotal: Number(childCountRow?.total ?? 0),
            partnerLinks,
          },
          openDealsSummary,
          contactCount: Number(contactRow?.active_count ?? 0),
          totalContactCount: Number(contactRow?.total_count ?? 0),
          recentTimeline,
        },
        hitCount: 1,
      };
    }),
  };

  // 4. crm_list_deals
  const listDeals: McpToolDefinition = {
    name: 'crm_list_deals',
    title: '查询商机管道',
    description: '按阶段、管控级别、重点标注、产线、停滞与临期筛选授权范围内的商机，返回列表、分阶段及全管道笔数/总额/加权额',
    tier: 'read',
    timeoutMs: runtime.timeoutMs,
    canAccess,
    inputSchema: schema({
      stage: { enum: DEAL_STAGE_KEYS },
      control_level: { enum: CONTROL_LEVELS },
      is_key_deal: { type: 'boolean' },
      product_line: text(80),
      stagnant: { type: 'boolean' },
      closing_soon: { type: 'boolean' },
      keyword: text(60),
      limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
      cursor: text(512),
    }, []),
    execute: (args, ctx) => runtime.runAuditedReadTool('crm_list_deals', args, ctx, async ({ actor, platform, run, now }, tx) => {
      const input = strictInput(args, [
        'stage', 'control_level', 'is_key_deal', 'product_line', 'stagnant', 'closing_soon',
        'keyword', 'limit', 'cursor',
      ]);
      const stage = optionalEnum(input.stage, DEAL_STAGE_KEYS);
      const controlLevel = optionalEnum(input.control_level, CONTROL_LEVELS);
      const isKeyDeal = optionalBool(input.is_key_deal);
      const productLine = optionalTrimmedString(input.product_line, 80);
      const stagnantFilter = optionalBool(input.stagnant);
      const closingSoonFilter = optionalBool(input.closing_soon);
      const keyword = optionalTrimmedString(input.keyword, 60);
      const limit = parseLimit(input.limit, DEFAULT_LIMIT, MAX_LIMIT);

      const scopedLines = runtime.narrowProductLines(actor, platform.enabledProductLines, productLine);
      const scopedActor: CrmActor = { ...actor, productLines: scopedLines };
      const filters = {
        stage: stage ?? null, controlLevel: controlLevel ?? null, isKeyDeal: isKeyDeal ?? null,
        productLine: productLine ?? null, stagnant: stagnantFilter ?? null,
        closingSoon: closingSoonFilter ?? null, keyword: keyword ?? null, limit,
      };
      const offset = decodeCursor(input.cursor, 'crm_list_deals', actor.id, filters);

      const binds = new Binds();
      const parts = [dealScope(scopedActor, binds)];
      if (stage) parts.push('stage = ' + binds.add(stage));
      if (controlLevel) parts.push('control_level = ' + binds.add(controlLevel));
      if (isKeyDeal !== undefined) parts.push('is_key_deal = ' + binds.add(isKeyDeal));
      if (keyword) {
        const pat = binds.add(likePattern(keyword));
        parts.push('(name ILIKE ' + pat + ' OR deal_code ILIKE ' + pat + ')');
      }

      const rows = await run(
        'SELECT id, deal_code, name, owner_id, region_code, product_line, amount, stage, probability, ' +
        'expected_end_date, stage_entered_at, control_level, priority_grade, is_key_deal, ai_score, updated_at ' +
        'FROM crm_deals WHERE ' + parts.join(' AND ') + ' ORDER BY expected_end_date ASC NULLS LAST, id DESC',
        binds.values,
        tx,
      );

      const enriched = rows.map(row => {
        const rowStage = String(row.stage) as DealStage;
        const amountCents = toCents(String(row.amount)) ?? 0;
        const probability = Number(row.probability ?? 0);
        const wgtCents = weightedCents(amountCents, probability);
        const expectedEndDate = isoNullable(row.expected_end_date);
        const health = dealHealth(
          { stage: rowStage, stageEnteredAt: iso(row.stage_entered_at), expectedEndDate },
          now,
          platform.calendar,
          platform.dealSettings.health,
        );
        return { row, rowStage, amountCents, probability, wgtCents, expectedEndDate, health };
      }).filter(item => {
        if (stagnantFilter !== undefined && item.health.stagnant !== stagnantFilter) return false;
        if (closingSoonFilter !== undefined && item.health.closing !== closingSoonFilter) return false;
        return true;
      });

      const byStageCents = Object.fromEntries(DEAL_STAGE_KEYS.map(key => [key, { count: 0, totalCents: 0, weightedCents: 0 }])) as
        Record<DealStage, { count: number; totalCents: number; weightedCents: number }>;
      let totalAmountCents = 0;
      let totalWeightedCents = 0;
      let stagnantCount = 0;
      let closingSoonCount = 0;
      for (const item of enriched) {
        totalAmountCents += item.amountCents;
        totalWeightedCents += item.wgtCents;
        if (item.health.stagnant) stagnantCount++;
        if (item.health.closing) closingSoonCount++;
        const b = byStageCents[item.rowStage];
        b.count++;
        b.totalCents += item.amountCents;
        b.weightedCents += item.wgtCents;
      }

      const slice = enriched.slice(offset, offset + limit);
      const ownerNames = await people.names(slice.map(item => String(item.row.owner_id)));
      const items = slice.map(({ row, rowStage, amountCents, probability, wgtCents, expectedEndDate, health }) => {
        const id = String(row.id);
        const ownerId = String(row.owner_id);
        return {
          id,
          dealCode: String(row.deal_code),
          name: redactContactData(String(row.name)),
          stage: rowStage,
          probability,
          amount: amountOf(amountCents),
          weightedAmount: amountOf(wgtCents),
          controlLevel: String(row.control_level) as ControlLevel,
          priorityGrade: row.priority_grade ? String(row.priority_grade) : null,
          isKeyDeal: row.is_key_deal === true,
          productLine: String(row.product_line),
          region: String(row.region_code),
          ownerName: ownerId === '0' ? null : (ownerNames.get(ownerId) ?? null),
          expectedEndDate,
          stageWorkdays: health.stageWorkdays,
          stagnant: health.stagnant,
          closingSoon: health.closing,
          aiScore: Number(row.ai_score ?? 0),
          updatedAt: iso(row.updated_at),
          path: '/crm/deals/' + id,
        };
      });

      const byStage = Object.fromEntries(DEAL_STAGE_KEYS.map(key => [key, {
        count: byStageCents[key].count,
        totalAmount: amountOf(byStageCents[key].totalCents),
        weightedAmount: amountOf(byStageCents[key].weightedCents),
      }]));

      const nextCursor = offset + limit < enriched.length
        ? encodeCursor('crm_list_deals', actor.id, filters, offset + limit)
        : null;
      return {
        payload: {
          items,
          nextCursor,
          summary: {
            total: enriched.length,
            totalAmount: amountOf(totalAmountCents),
            weightedAmount: amountOf(totalWeightedCents),
            stagnantCount,
            closingSoonCount,
            thresholds: platform.dealSettings.health,
            byStage,
          },
        },
        hitCount: items.length,
      };
    }),
  };

  // 5. crm_list_deal_blockers
  const listDealBlockers: McpToolDefinition = {
    name: 'crm_list_deal_blockers',
    title: '查询商机卡点与六步进度',
    description: '按商机、责任部门、到期窗查询在途跨部门卡点，并对金额严格大于 30 万的工业商机只读核查六步滞后/漏建节点，绝不补建',
    tier: 'read',
    timeoutMs: runtime.timeoutMs,
    canAccess,
    inputSchema: schema({
      deal_id: idSchema,
      target_department: text(80),
      due_within_days: { type: 'integer', minimum: 0, maximum: 365 },
      due_before: text(40),
      include_playbook_gaps: { type: 'boolean' },
      limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
      cursor: text(512),
    }, []),
    execute: (args, ctx) => runtime.runAuditedReadTool('crm_list_deal_blockers', args, ctx, async ({ actor, platform, run, now }, tx) => {
      const input = strictInput(args, [
        'deal_id', 'target_department', 'due_within_days', 'due_before',
        'include_playbook_gaps', 'limit', 'cursor',
      ]);
      const dealId = optionalIdParam(input.deal_id);
      const targetDepartment = optionalTrimmedString(input.target_department, 80);
      const dueWithinDays = optionalInt(input.due_within_days, 0, 365);
      const dueBefore = optionalIsoDate(input.due_before);
      const includePlaybookGaps = optionalBool(input.include_playbook_gaps) ?? true;
      const limit = parseLimit(input.limit, DEFAULT_LIMIT, MAX_LIMIT);

      const filters = {
        dealId: dealId ?? null, targetDepartment: targetDepartment ?? null,
        dueWithinDays: dueWithinDays ?? null, dueBefore: dueBefore ?? null,
        includePlaybookGaps, limit,
      };
      const offset = decodeCursor(input.cursor, 'crm_list_deal_blockers', actor.id, filters);

      if (dealId) {
        const dBinds = new Binds();
        const [found] = await run(
          'SELECT id FROM crm_deals WHERE id = ' + dBinds.add(dealId) + '::bigint AND ' + dealScope(actor, dBinds),
          dBinds.values,
          tx,
        );
        if (!found) throw new McpReadError(403, 'CRM_ACCESS_DENIED');
      }

      const dScopeBinds = new Binds();
      const dealFilterParts = [
        dealScope(actor, dScopeBinds),
        'stage <> ALL(' + dScopeBinds.add(CLOSED_STAGES) + '::text[])',
      ];
      if (dealId) dealFilterParts.push('id = ' + dScopeBinds.add(dealId) + '::bigint');
      const scopedOpenDeals = await run(
        'SELECT id, deal_code, name, amount, stage, milestones_json FROM crm_deals WHERE ' +
        dealFilterParts.join(' AND ') + ' ORDER BY id ASC',
        dScopeBinds.values,
        tx,
      );
      const dealMap = new Map(scopedOpenDeals.map(d => [String(d.id), d]));
      const openDealIds = [...dealMap.keys()];

      let blockerRows: Row[] = [];
      if (openDealIds.length > 0) {
        const bBinds = new Binds();
        const bParts = [
          "status = 'open'",
          'deal_id = ANY(' + bBinds.add(openDealIds) + '::bigint[])',
        ];
        if (targetDepartment) bParts.push('target_department = ' + bBinds.add(targetDepartment));
        let dueCutoff: string | undefined = dueBefore;
        if (dueWithinDays !== undefined) {
          const candidate = new Date(now.getTime() + dueWithinDays * DAY).toISOString();
          dueCutoff = dueCutoff && Date.parse(dueCutoff) < Date.parse(candidate) ? dueCutoff : candidate;
        }
        if (dueCutoff) bParts.push('due_date <= ' + bBinds.add(dueCutoff) + '::timestamptz');

        blockerRows = await run(
          'SELECT id, deal_id, title, target_department, assignee_id, due_date, priority, status, updated_at ' +
          'FROM crm_deal_blockers WHERE ' + bParts.join(' AND ') + ' ORDER BY due_date ASC, id ASC',
          bBinds.values,
          tx,
        );
      }

      let pastDueCount = 0;
      const enrichedBlockers = blockerRows.map(b => {
        const dueDate = iso(b.due_date);
        const pastDue = isPastDue(dueDate, now, platform.calendar);
        if (pastDue) pastDueCount++;
        return { row: b, dueDate, pastDue };
      });

      // Six-step playbook check: strictly amount > playbook.aboveAmount (default 300,000), read-only, never backfill!
      const thresholdCents = platform.dealSettings.playbook.aboveAmount * 100;
      const requiredSteps = platform.dealSettings.playbook.steps;
      const allPlaybookGaps: Array<{
        dealId: string;
        dealCode: string;
        dealName: string;
        amount: number;
        stage: string;
        missingSteps: Array<{ key: string; label: string }>;
        laggingSteps: Array<{ key: string; label: string }>;
        path: string;
      }> = [];

      if (includePlaybookGaps) {
        for (const deal of scopedOpenDeals) {
          const amountCents = toCents(String(deal.amount)) ?? 0;
          if (amountCents <= thresholdCents) continue;
          const milestones = Array.isArray(deal.milestones_json) ? (deal.milestones_json as Milestone[]) : [];
          const byKey = new Map(milestones.map(m => [m.key, m]));
          const missingSteps = requiredSteps.filter(step => !byKey.has(step.key))
            .map(({ key, label }) => ({ key, label }));
          const laggingSteps = requiredSteps.filter(step => {
            const existing = byKey.get(step.key);
            return existing !== undefined && existing.done !== true;
          }).map(({ key, label }) => ({ key, label }));
          if (missingSteps.length > 0 || laggingSteps.length > 0) {
            const id = String(deal.id);
            allPlaybookGaps.push({
              dealId: id,
              dealCode: String(deal.deal_code),
              dealName: redactContactData(String(deal.name)),
              amount: amountOf(amountCents),
              stage: String(deal.stage),
              missingSteps,
              laggingSteps,
              path: '/crm/deals/' + id,
            });
          }
        }
      }

      const pageSlice = enrichedBlockers.slice(offset, offset + limit);
      const assigneeNames = await people.names(pageSlice.map(item => String(item.row.assignee_id)));
      const items = pageSlice.map(({ row, dueDate, pastDue }) => {
        const id = String(row.id);
        const did = String(row.deal_id);
        const deal = dealMap.get(did);
        const assigneeId = String(row.assignee_id);
        return {
          id,
          dealId: did,
          dealCode: deal ? String(deal.deal_code) : '',
          dealName: deal ? redactContactData(String(deal.name)) : '',
          title: redactContactData(String(row.title)),
          targetDepartment: String(row.target_department),
          assigneeName: assigneeId === '0' ? null : (assigneeNames.get(assigneeId) ?? null),
          priority: String(row.priority),
          status: String(row.status),
          dueDate,
          pastDue,
          path: '/crm/deals/' + did,
        };
      });

      const gapBudget = Math.max(0, MAX_LIMIT - items.length);
      const playbookGaps = allPlaybookGaps.slice(0, gapBudget);
      const nextCursor = offset + limit < enrichedBlockers.length
        ? encodeCursor('crm_list_deal_blockers', actor.id, filters, offset + limit)
        : null;

      return {
        payload: {
          items,
          nextCursor,
          summary: {
            total: enrichedBlockers.length,
            pastDueCount,
            playbookThreshold: platform.dealSettings.playbook.aboveAmount,
            playbookGapCount: allPlaybookGaps.length,
            playbookGaps,
          },
        },
        hitCount: items.length + playbookGaps.length,
      };
    }),
  };

  // 6. crm_browse_public_pool
  const browsePublicPool: McpToolDefinition = {
    name: 'crm_browse_public_pool',
    title: '浏览国内公海与查保护态',
    description: '按区域、产线、沉睡时长浏览国内公海（物理隔离海外与近 730 天成交老客、零 PII），或按已授权自有客户 ID 单查保护原因与截止日',
    tier: 'read',
    timeoutMs: runtime.timeoutMs,
    canAccess,
    inputSchema: schema({
      region: text(80),
      product_line: text(80),
      min_dormant_days: { type: 'integer', minimum: 0, maximum: 36_500 },
      max_dormant_days: { type: 'integer', minimum: 0, maximum: 36_500 },
      keyword: text(60),
      protected_account_id: idSchema,
      limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
      cursor: text(512),
    }, []),
    execute: (args, ctx) => runtime.runAuditedReadTool<Record<string, unknown>>('crm_browse_public_pool', args, ctx, async ({ actor, platform, run, now }, tx) => {
      const input = strictInput(args, [
        'region', 'product_line', 'min_dormant_days', 'max_dormant_days', 'keyword',
        'protected_account_id', 'limit', 'cursor',
      ]);
      const region = optionalTrimmedString(input.region, 80);
      const productLine = optionalTrimmedString(input.product_line, 80);
      const minDormantDays = optionalInt(input.min_dormant_days, 0, 36_500);
      const maxDormantDays = optionalInt(input.max_dormant_days, 0, 36_500);
      const keyword = optionalTrimmedString(input.keyword, 60);
      const protectedAccountId = optionalIdParam(input.protected_account_id);
      const limit = parseLimit(input.limit, DEFAULT_LIMIT, MAX_LIMIT);

      if (minDormantDays !== undefined && maxDormantDays !== undefined && minDormantDays > maxDormantDays) {
        throw new McpReadError(400, 'INVALID_DORMANT_RANGE');
      }

      const scopedLines = runtime.narrowProductLines(actor, platform.enabledProductLines, productLine);
      const scopedActor: CrmActor = { ...actor, productLines: scopedLines };
      const checkedRegion = runtime.assertRegionInScope(scopedActor, region);

      const feed = await readLedgerFeed((sql, bind) => run(sql, bind, tx), now);
      if (!feed.ready) throw new McpReadError(503, 'LEDGER_FEED_UNAVAILABLE');

      // Single-account protection lookup for authorized owned account only
      if (protectedAccountId) {
        const pBinds = new Binds();
        const [row] = await run(
          'SELECT crm_accounts.*, ' + DOMESTIC + ' AS domestic, ' + LEDGER_GAP_SQL + ' AS ledger_gap ' +
          'FROM crm_accounts WHERE crm_accounts.id = ' + pBinds.add(protectedAccountId) +
          '::bigint AND crm_accounts.owner_id > 0 AND ' + accountScope(scopedActor, 'read', pBinds),
          pBinds.values,
          tx,
        );
        if (!row) throw new McpReadError(403, 'CRM_ACCESS_DENIED');
        const lock = hardLock(
          {
            account: toAccount(row),
            domestic: row.domestic === true,
            ledgerGap: row.ledger_gap === true,
            openDeal: false,
            record: null,
          },
          now,
          platform.calendar,
        );
        return {
          payload: {
            items: [],
            nextCursor: null,
            summary: { total: 0, feedSyncedAt: feed.syncedAt },
            protection: {
              accountId: protectedAccountId,
              protected: Boolean(lock),
              reasonCode: lock?.code ?? null,
              reason: lock?.message ?? null,
              protectedUntil: lock?.protectedUntil ?? null,
              path: '/crm/accounts/' + protectedAccountId,
            },
          },
          hitCount: 1,
        };
      }

      const filters = {
        region: checkedRegion ?? null, productLine: productLine ?? null,
        minDormantDays: minDormantDays ?? null, maxDormantDays: maxDormantDays ?? null,
        keyword: keyword ?? null, limit,
      };
      const offset = decodeCursor(input.cursor, 'crm_browse_public_pool', actor.id, filters);

      const binds = new Binds();
      const parts = [poolScope(scopedActor, binds, now)];
      if (checkedRegion) parts.push('crm_accounts.region_code = ' + binds.add(checkedRegion));
      if (keyword) {
        const pat = binds.add(likePattern(keyword));
        parts.push('(crm_accounts.name ILIKE ' + pat + ' OR crm_accounts.account_code ILIKE ' + pat + ')');
      }
      if (minDormantDays !== undefined) {
        const cutoff = new Date(now.getTime() - minDormantDays * DAY).toISOString();
        parts.push('COALESCE(crm_accounts.last_follow_at, crm_accounts.created_at) <= ' + binds.add(cutoff) + '::timestamptz');
      }
      if (maxDormantDays !== undefined) {
        const cutoff = new Date(now.getTime() - (maxDormantDays + 1) * DAY).toISOString();
        parts.push('COALESCE(crm_accounts.last_follow_at, crm_accounts.created_at) > ' + binds.add(cutoff) + '::timestamptz');
      }

      const whereSql = parts.join(' AND ');
      const allRows = await run(
        'SELECT ' + POOL_COLUMNS + POOL_FROM + whereSql + ' ORDER BY r.entered_at DESC, crm_accounts.id DESC',
        binds.values,
        tx,
      );

      const mappedAll = allRows.map(row => {
        const base = publicPoolItem(row, now, null);
        return {
          accountId: base.accountId,
          accountCode: base.accountCode,
          name: base.name,
          grade: base.grade,
          ownershipType: base.ownershipType,
          region: base.region,
          productLine: base.productLine,
          dormantDays: base.dormantDays,
          lastDealMonth: base.lastDealMonth,
          dealBand: base.dealBand,
          contactCount: base.contactCount,
          reason: base.reason,
          reasonLabel: base.reasonLabel,
          enteredAt: base.enteredAt,
          path: '/crm/pool/' + base.accountId,
        };
      });

      const byRegion: Record<string, number> = {};
      const byProductLine: Record<string, number> = {};
      let dormantSum = 0;
      for (const item of mappedAll) {
        byRegion[item.region] = (byRegion[item.region] ?? 0) + 1;
        byProductLine[item.productLine] = (byProductLine[item.productLine] ?? 0) + 1;
        dormantSum += item.dormantDays;
      }

      const items = mappedAll.slice(offset, offset + limit);
      const nextCursor = offset + limit < mappedAll.length
        ? encodeCursor('crm_browse_public_pool', actor.id, filters, offset + limit)
        : null;

      return {
        payload: {
          items,
          nextCursor,
          summary: {
            total: mappedAll.length,
            avgDormantDays: mappedAll.length ? Math.round(dormantSum / mappedAll.length) : 0,
            byRegion,
            byProductLine,
            feedSyncedAt: feed.syncedAt,
          },
        },
        hitCount: items.length,
      };
    }),
  };

  // 7. crm_sales_digest
  const salesDigest: McpToolDefinition = {
    name: 'crm_sales_digest',
    title: '销售晨报与复盘计数',
    description: '按本人或获授权团队返回去重后的晨报与复盘计数（待首通、满 48 工作小时未跟进线索、停滞/临期商机、活跃卡点、温柔提醒窗口客户），不返提醒明细、不自动收回',
    tier: 'read',
    timeoutMs: runtime.timeoutMs,
    canAccess,
    inputSchema: schema({
      scope: { enum: ['self', 'team'] },
      product_line: text(80),
    }, []),
    execute: (args, ctx) => runtime.runAuditedReadTool('crm_sales_digest', args, ctx, async ({ actor, platform, run, now }, tx) => {
      const input = strictInput(args, ['scope', 'product_line']);
      const scope = optionalEnum(input.scope, ['self', 'team'] as const) ?? 'self';
      const productLine = optionalTrimmedString(input.product_line, 80);

      const scopedLines = runtime.narrowProductLines(actor, platform.enabledProductLines, productLine);
      const leadRoles = runtime.rolesPermitted(actor.roles, platform.rbac, 'lead.read');
      const dealRoles = runtime.rolesPermitted(actor.roles, platform.rbac, 'deal.read');
      const accountRoles = runtime.rolesPermitted(actor.roles, platform.rbac, 'account.read');
      const poolRoles = runtime.rolesPermitted(actor.roles, platform.rbac, 'pool.read');
      const reminderRoles = [...new Set<CrmRole>([...accountRoles, ...poolRoles])];

      if (!leadRoles.length && !dealRoles.length && !reminderRoles.length) {
        throw new McpReadError(403, 'CRM_ACTION_DENIED');
      }

      const view: LeadView = scope === 'team' ? 'management' : 'personal';
      if (scope === 'team') {
        const canManage = [leadRoles, dealRoles, reminderRoles].some(roles =>
          roles.length > 0 && hasManagementView({ ...actor, roles }),
        );
        if (!canManage) throw new McpReadError(403, 'CRM_ACCESS_DENIED');
      }

      // 1. Leads counts (distinct by lead id)
      const pendingFirstCallIds = new Set<string>();
      const overdue48hIds = new Set<string>();
      if (leadRoles.length > 0) {
        const leadActor: CrmActor = { ...actor, roles: leadRoles, productLines: scopedLines };
        if (view === 'personal' || hasManagementView(leadActor)) {
          const lBinds = new Binds();
          const leadRows = await run(
            'SELECT id, status, region_code, status_changed_at, ' + CONTACTED + ' AS contacted ' +
            'FROM crm_leads WHERE ' + scopeFilter(leadActor, view, lBinds) +
            " AND deleted_at IS NULL AND status <> 'voided' AND NOT " + inPool('crm_leads.account_id'),
            lBinds.values,
            tx,
          );
          const calendarFor = await regionalCalendarResolver(run, platform.calendar, tx);
          for (const row of leadRows) {
            const lid = String(row.id);
            const st = String(row.status) as LeadStatus;
            const contacted = row.contacted === true;
            if (st === 'assigned' && !contacted) pendingFirstCallIds.add(lid);
            const cal = calendarFor(String(row.region_code));
            if (isOverdue({ status: st, statusChangedAt: iso(row.status_changed_at) }, contacted, now, cal, platform.leadOverdueHours)) {
              overdue48hIds.add(lid);
            }
          }
        }
      }

      // 2. Deals & active blockers counts (distinct by deal id / blocker id)
      const stagnantDealIds = new Set<string>();
      const closingSoonDealIds = new Set<string>();
      const activeBlockerIds = new Set<string>();
      if (dealRoles.length > 0) {
        const dealActor: CrmActor = { ...actor, roles: dealRoles, productLines: scopedLines };
        if (view === 'personal' || hasManagementView(dealActor)) {
          const dBinds = new Binds();
          const dealRows = await run(
            'SELECT id, stage, stage_entered_at, expected_end_date FROM crm_deals WHERE ' +
            dealScope(dealActor, dBinds, view) + ' AND stage <> ALL(' + dBinds.add(CLOSED_STAGES) + '::text[])',
            dBinds.values,
            tx,
          );
          const openDealIds: string[] = [];
          for (const row of dealRows) {
            const did = String(row.id);
            openDealIds.push(did);
            const health = dealHealth(
              {
                stage: String(row.stage) as DealStage,
                stageEnteredAt: iso(row.stage_entered_at),
                expectedEndDate: isoNullable(row.expected_end_date),
              },
              now,
              platform.calendar,
              platform.dealSettings.health,
            );
            if (health.stagnant) stagnantDealIds.add(did);
            if (health.closing) closingSoonDealIds.add(did);
          }
          if (openDealIds.length > 0) {
            const blockerRows = await run(
              "SELECT DISTINCT id FROM crm_deal_blockers WHERE status = 'open' AND deal_id = ANY($1::bigint[])",
              [openDealIds],
              tx,
            );
            for (const b of blockerRows) activeBlockerIds.add(String(b.id));
          }
        }
      }

      // 3. Gentle reminder window accounts (distinct by account id, default 7 days before expiry, no auto-reclaim)
      const gentleReminderAccountIds = new Set<string>();
      if (reminderRoles.length > 0) {
        const remActor: CrmActor = { ...actor, roles: reminderRoles, productLines: scopedLines };
        if (view === 'personal' || hasManagementView(remActor)) {
          const rBinds = new Binds();
          const from = rBinds.add(now.toISOString()) + '::timestamptz';
          const until = rBinds.add(new Date(now.getTime() + platform.poolPolicy.reminderDays * DAY).toISOString()) + '::timestamptz';
          const remRows = await run(
            'SELECT DISTINCT crm_accounts.id FROM crm_accounts ' +
            'LEFT JOIN crm_pool_records r ON r.account_id = crm_accounts.id ' +
            'WHERE crm_accounts.owner_id > 0 AND crm_accounts.status = \'active\' AND crm_accounts.merged_into_id IS NULL AND ' +
            DOMESTIC + ' AND ' + PERIOD_END + ' > ' + from + ' AND ' + PERIOD_END + ' <= ' + until + ' AND ' +
            accountScope(remActor, 'read', rBinds, view),
            rBinds.values,
            tx,
          );
          for (const a of remRows) gentleReminderAccountIds.add(String(a.id));
        }
      }

      const totalCount = pendingFirstCallIds.size + overdue48hIds.size + stagnantDealIds.size +
        closingSoonDealIds.size + activeBlockerIds.size + gentleReminderAccountIds.size;

      return {
        payload: {
          scope,
          generatedAt: now.toISOString(),
          thresholds: {
            leadOverdueWorkHours: platform.leadOverdueHours,
            dealStagnantWorkdays: platform.dealSettings.health.stagnantWorkdays,
            dealClosingWorkdays: platform.dealSettings.health.closingWorkdays,
            poolReminderDays: platform.poolPolicy.reminderDays,
          },
          counts: {
            pendingFirstCallLeads: pendingFirstCallIds.size,
            overdue48hLeads: overdue48hIds.size,
            stagnantDeals: stagnantDealIds.size,
            closingSoonDeals: closingSoonDealIds.size,
            activeBlockers: activeBlockerIds.size,
            gentleReminderAccounts: gentleReminderAccountIds.size,
          },
        },
        hitCount: totalCount,
      };
    }),
  };

  // Validate 1-to-1 correspondence with CRM_MCP_READ_POLICY
  const tools = [
    searchLeads,
    searchAccounts,
    getAccountSnapshot,
    listDeals,
    listDealBlockers,
    browsePublicPool,
    salesDigest,
  ];
  const expectedNames = Object.keys(CRM_MCP_READ_POLICY);
  if (tools.length !== expectedNames.length || tools.some((t, i) => t.name !== expectedNames[i])) {
    throw new Error('CRM readonly MCP tool list mismatch');
  }
  return tools;
}
