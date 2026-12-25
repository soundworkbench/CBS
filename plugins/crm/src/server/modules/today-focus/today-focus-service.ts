import type { Database } from '@nocobase/database';
import {
  canPerformPolicyAction,
  productLines,
  rbacPolicies,
  workCalendar,
  workingHoursBetween,
  type WorkCalendar,
} from '../../../../../workbench-shell/src/shared/platform-config';
import { POOL_LOCK_DAYS } from '../../../shared/account-domain';
import {
  CLOSED_STAGES,
  DEFAULT_DEAL_SETTINGS,
  validDealSettings,
  type DealSettings,
  type DealStage,
} from '../../../shared/deal-domain';
import {
  channelCatalog,
  channelItems,
  defaultChannels,
  type ChannelGroup,
  type LeadChannels,
} from '../../../shared/lead-channels';
import {
  DEFAULT_CALENDAR,
  OVERDUE_WORK_HOURS,
  redactContactData,
  type LeadStatus,
} from '../../../shared/lead-domain';
import {
  DEFAULT_POOL_POLICY,
  DORMANT_DAYS,
  validPoolPolicy,
  type PoolPolicy,
} from '../../../shared/pool-domain';
import { isReadOnlyCrmRole, type CrmRole } from '../../../shared/roles';
import { CrmDenied, scopeKey, type CrmActor } from '../../access';
import { accountScope } from '../../account-store';
import { dealHealth, isPastDue } from '../../deal-settings';
import { dealScope } from '../../deal-store';
import { LeadError } from '../../lead-input';
import {
  Binds,
  CONTACTED,
  createLeadStore,
  hasManagementView,
  inPool,
  isOverdue,
  matchesRule,
  scopeFilter,
  type LeadView,
  type Row,
  type Tx,
} from '../../lead-store';
import { DAY, DOMESTIC, iso } from '../../pool-store';

export type TodayFocusScope = 'self' | 'team' | 'global';
export type TodayFocusWindowDays = 7 | 30 | 90;
export type TodayFocusItemKind = 'lead' | 'deal' | 'blocker' | 'account';
export type TodayFocusSeverity = 'urgent' | 'warn' | 'normal';

export interface TodayFocusQueryInput {
  scope?: unknown;
  windowDays?: unknown;
  productLine?: unknown;
}

export interface TodayFocusPriorityItem {
  key: string;
  kind: TodayFocusItemKind;
  entityId: string;
  actionLabel: string;
  subject: string;
  reason: string;
  overdue: boolean;
  remainingMinutes: number;
  severity: TodayFocusSeverity;
  path: string;
}

export interface TodayFocusChannelItem {
  code: string;
  label: string;
  enabled: boolean;
  validCount: number;
  invalidCount: number;
  totalCount: number;
  validRate: number | null;
}

export interface TodayFocusChannelGroup {
  groupCode: string;
  groupLabel: string;
  enabled: boolean;
  validCount: number;
  invalidCount: number;
  totalCount: number;
  validRate: number | null;
  items: TodayFocusChannelItem[];
}

export interface TodayFocusResponse {
  scope: TodayFocusScope;
  view: LeadView;
  windowDays: TodayFocusWindowDays;
  windowFrom: string;
  windowTo: string;
  canSwitchTeam: boolean;
  readOnly: boolean;
  generatedAt: string;
  permissions: {
    leads: boolean;
    deals: boolean;
    blockers: boolean;
    accounts: boolean;
  };
  thresholds: {
    leadOverdueWorkHours: number;
    dealStagnantWorkdays: number;
    dealClosingWorkdays: number;
    poolReminderDays: number;
  };
  cards: {
    pendingLeads: number;
    stagnantDeals: number;
    activeBlockers: number;
    expiringAccounts: number;
  };
  priorityItems: TodayFocusPriorityItem[];
  analytics: {
    totalLeadsInWindow: number;
    funnel: {
      validCount: number;
      convertedCount: number;
      conversionRate: number | null;
      authorizedDealIds: string[];
    };
    channels: TodayFocusChannelGroup[];
  };
}

interface PlatformSnapshot {
  rbac: unknown;
  calendar: WorkCalendar;
  dealSettings: DealSettings;
  leadOverdueHours: number;
  poolPolicy: PoolPolicy;
  channels: LeadChannels;
  enabledProductLines: string[] | null;
}

const VALID_WINDOWS = new Set<number>([7, 30, 90]);
const MINUTE = 60_000;
const PERIOD_START =
  "GREATEST(COALESCE(crm_accounts.last_follow_at, crm_accounts.created_at), CASE WHEN r.status = 'claimed' THEN r.left_at END)";
const PERIOD_END =
  'GREATEST(' +
  PERIOD_START +
  " + interval '" +
  DORMANT_DAYS * 24 +
  " hours', crm_accounts.last_deal_at + interval '" +
  POOL_LOCK_DAYS * 24 +
  " hours')";

const isoNullable = (value: unknown) =>
  value === null || value === undefined ? null : iso(value);

function formatLocalDate(date: Date, utcOffsetMinutes: number): string {
  const shifted = new Date(date.getTime() + utcOffsetMinutes * MINUTE);
  return shifted.toISOString().slice(0, 10);
}

function parseWindowDays(raw: unknown): TodayFocusWindowDays {
  if (raw === undefined || raw === null || raw === '') return 30;
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isInteger(num) || !VALID_WINDOWS.has(num)) {
    throw new LeadError(400, 'INVALID_QUERY');
  }
  return num as TodayFocusWindowDays;
}

function parseRequestedScope(raw: unknown): 'self' | 'team' | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (raw === 'self' || raw === 'team') return raw;
  throw new LeadError(400, 'INVALID_QUERY');
}

function parseOptionalProductLine(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  try {
    return scopeKey(raw);
  } catch {
    throw new LeadError(400, 'INVALID_QUERY');
  }
}

function rolesPermitted(roles: readonly CrmRole[], rbac: unknown, action: string): CrmRole[] {
  return roles.filter(role => canPerformPolicyAction([role], rbac, 'crm', action));
}

function hasTeamSwitchCapability(roles: readonly CrmRole[]): boolean {
  return roles.some(role => !isReadOnlyCrmRole(role) && role !== 'crm_sales');
}

function parseChannelCatalog(raw: unknown): LeadChannels {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { groups?: unknown }).groups)) {
    return defaultChannels;
  }
  const groups = (raw as { groups: ChannelGroup[] }).groups;
  if (!groups.length) return defaultChannels;
  return channelCatalog(groups);
}

function sanitizeResponseText<T>(value: T, depth = 0): T {
  if (depth > 16 || value === null || value === undefined) return value;
  if (typeof value === 'string') return redactContactData(value) as unknown as T;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.map(item => sanitizeResponseText(item, depth + 1)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = sanitizeResponseText(item, depth + 1);
    }
    return out as T;
  }
  return value;
}

export function createTodayFocusService(db: Database, options?: { now?: () => Date }) {
  const { run } = createLeadStore(db);
  const clock = options?.now ?? (() => new Date());

  async function readConfigRow(
    namespace: string,
    module: string,
    tx: Tx,
  ): Promise<{ present: boolean; payload: unknown }> {
    try {
      const [row] = await run(
        'SELECT payload FROM wb_platform_configs WHERE namespace = $1 AND module = $2',
        [namespace, module],
        tx,
      );
      return row ? { present: true, payload: row.payload } : { present: false, payload: undefined };
    } catch {
      throw new CrmDenied('POLICY_UNAVAILABLE');
    }
  }

  async function loadPlatformSnapshot(tx: Tx): Promise<PlatformSnapshot> {
    const rbacRow = await readConfigRow('platform', 'rbac_policies', tx);
    if (!rbacRow.present || !rbacPolicies.safeParse(rbacRow.payload).success) {
      throw new CrmDenied('POLICY_UNAVAILABLE');
    }

    const linesRow = await readConfigRow('platform', 'product_lines', tx);
    let enabledProductLines: string[] | null = null;
    if (linesRow.present) {
      const parsedLines = productLines.safeParse(linesRow.payload);
      if (!parsedLines.success) throw new LeadError(503, 'PRODUCT_LINES_UNAVAILABLE');
      if (parsedLines.data.items.length > 0) {
        enabledProductLines = parsedLines.data.items
          .filter(item => item.enabled)
          .map(item => item.code);
      }
    }

    const calRow = await readConfigRow('platform', 'work_calendar', tx);
    let calendar: WorkCalendar = DEFAULT_CALENDAR;
    if (calRow.present) {
      const parsedCal = workCalendar.safeParse(calRow.payload);
      if (parsedCal.success) calendar = parsedCal.data;
    }

    const dealRow = await readConfigRow('crm', 'deal_settings', tx);
    const dealSettings: DealSettings =
      dealRow.present && validDealSettings(dealRow.payload) ? dealRow.payload : DEFAULT_DEAL_SETTINGS;

    const slaRow = await readConfigRow('crm', 'lead_sla', tx);
    let leadOverdueHours = OVERDUE_WORK_HOURS;
    if (slaRow.present) {
      const val = slaRow.payload as { ownerHours?: unknown } | null;
      if (val && typeof val === 'object' && Number.isInteger(val.ownerHours) && Number(val.ownerHours) >= 1) {
        leadOverdueHours = Number(val.ownerHours);
      }
    }

    const poolRow = await readConfigRow('crm', 'pool_policy', tx);
    const poolPolicy: PoolPolicy =
      poolRow.present && validPoolPolicy(poolRow.payload) ? poolRow.payload : DEFAULT_POOL_POLICY;

    const channelsRow = await readConfigRow('crm', 'lead_channels', tx);
    const channels = channelsRow.present ? parseChannelCatalog(channelsRow.payload) : defaultChannels;

    return {
      rbac: rbacRow.payload,
      calendar,
      dealSettings,
      leadOverdueHours,
      poolPolicy,
      channels,
      enabledProductLines,
    };
  }

  async function regionalCalendarResolver(platformCalendar: WorkCalendar, tx: Tx) {
    const rules = await run(
      "SELECT conditions, target FROM crm_routing_rules WHERE type = 'work_calendar' AND enabled = TRUE ORDER BY priority, id",
      [],
      tx,
    );
    const days = (val: unknown) =>
      Array.isArray(val) ? val.filter((d): d is string => typeof d === 'string') : [];
    return (region: string): WorkCalendar => {
      const matched = rules
        .filter(rule => matchesRule(rule.conditions, { region }))
        .map(rule => (rule.target ?? {}) as Row);
      if (!matched.length) return platformCalendar;
      const offset = matched.find(t => Number.isInteger(t.utcOffsetMinutes))?.utcOffsetMinutes;
      return {
        holidays: matched.flatMap(t => days(t.holidays)),
        workdays: matched.flatMap(t => days(t.workdays)),
        utcOffsetMinutes:
          typeof offset === 'number'
            ? offset
            : (platformCalendar.utcOffsetMinutes ?? DEFAULT_CALENDAR.utcOffsetMinutes),
      };
    };
  }

  async function getTodayFocus(
    actor: CrmActor,
    rawInput: TodayFocusQueryInput = {},
  ): Promise<TodayFocusResponse> {
    const requestedScope = parseRequestedScope(rawInput.scope);
    const windowDays = parseWindowDays(rawInput.windowDays);
    const requestedLine = parseOptionalProductLine(rawInput.productLine);
    const now = clock();

    return db.sequelize.transaction(async tx => {
      await run('SET TRANSACTION READ ONLY', [], tx);
      const platform = await loadPlatformSnapshot(tx);

      const allowedLines = platform.enabledProductLines
        ? actor.productLines.filter(line => platform.enabledProductLines!.includes(line))
        : [...actor.productLines];
      if (!allowedLines.length) throw new CrmDenied('PRODUCT_LINE_LOCKED');

      let scopedLines = allowedLines;
      if (requestedLine !== undefined) {
        if (!allowedLines.includes(requestedLine)) throw new CrmDenied('PRODUCT_LINE_LOCKED');
        scopedLines = [requestedLine];
      }

      const leadRoles = rolesPermitted(actor.roles, platform.rbac, 'lead.read');
      const dealRoles = rolesPermitted(actor.roles, platform.rbac, 'deal.read');
      const accountRoles = rolesPermitted(actor.roles, platform.rbac, 'account.read');
      const poolRoles = rolesPermitted(actor.roles, platform.rbac, 'pool.read');
      const reminderRoles = [...new Set<CrmRole>([...accountRoles, ...poolRoles])];

      if (!leadRoles.length && !dealRoles.length && !reminderRoles.length) {
        throw new CrmDenied('CRM_ACTION_DENIED');
      }

      const canSwitchTeam = [leadRoles, dealRoles, reminderRoles].some(roles =>
        hasTeamSwitchCapability(roles),
      );
      const isGlobalViewerOnly =
        !canSwitchTeam && actor.roles.includes('crm_global_viewer');

      if (requestedScope === 'team' && !canSwitchTeam) {
        throw new CrmDenied('CRM_ACCESS_DENIED');
      }

      const resolvedScope: TodayFocusScope =
        requestedScope === 'team'
          ? 'team'
          : requestedScope === 'self'
            ? 'self'
            : isGlobalViewerOnly
              ? 'global'
              : 'self';

      const view: LeadView =
        resolvedScope === 'team' || resolvedScope === 'global' ? 'management' : 'personal';

      const readOnly = actor.impersonating || actor.roles.every(isReadOnlyCrmRole);
      const offsetMinutes = platform.calendar.utcOffsetMinutes ?? DEFAULT_CALENDAR.utcOffsetMinutes;
      const windowStart = new Date(now.getTime() - windowDays * DAY);
      const windowFrom = formatLocalDate(windowStart, offsetMinutes);
      const windowTo = formatLocalDate(now, offsetMinutes);

      const pendingLeadIds = new Set<string>();
      const stagnantDealIds = new Set<string>();
      const activeBlockerIds = new Set<string>();
      const expiringAccountIds = new Set<string>();
      const priorityByKey = new Map<string, TodayFocusPriorityItem>();

      const addPriority = (item: TodayFocusPriorityItem) => {
        const existing = priorityByKey.get(item.key);
        if (!existing) {
          priorityByKey.set(item.key, item);
          return;
        }
        if (
          (item.overdue && !existing.overdue) ||
          (item.overdue === existing.overdue && item.remainingMinutes < existing.remainingMinutes)
        ) {
          priorityByKey.set(item.key, item);
        }
      };

      const calendarFor = await regionalCalendarResolver(platform.calendar, tx);

      // 1. Leads: Pending first call OR >= 48 working hours overdue (unbounded by time window)
      const validWindowLeadIds = new Set<string>();
      const convertedWindowLeadIds = new Set<string>();
      const convertedDealCandidates = new Set<string>();
      const windowLeadChannels = new Map<string, { source: string; isInvalid: boolean }>();

      const canReadLeadsInView =
        leadRoles.length > 0 &&
        (view === 'personal' || hasManagementView({ ...actor, roles: leadRoles }));

      if (canReadLeadsInView) {
        const leadActor: CrmActor = { ...actor, roles: leadRoles, productLines: scopedLines };
        const lBinds = new Binds();
        const leadRows = await run(
          'SELECT id, company, status, source, region_code, status_changed_at, created_at, deal_id, ' +
            CONTACTED +
            ' AS contacted ' +
            'FROM crm_leads WHERE ' +
            scopeFilter(leadActor, view, lBinds) +
            " AND deleted_at IS NULL AND status <> 'voided' AND NOT " +
            inPool('crm_leads.account_id') +
            ' ORDER BY id ASC',
          lBinds.values,
          tx,
        );

        const seenLeadIds = new Set<string>();
        for (const row of leadRows) {
          const lid = String(row.id);
          if (seenLeadIds.has(lid)) continue;
          seenLeadIds.add(lid);

          const st = String(row.status) as LeadStatus;
          const contacted = row.contacted === true;
          const statusChangedAt = iso(row.status_changed_at);
          const createdAtMs = Date.parse(iso(row.created_at));
          const cal = calendarFor(String(row.region_code));

          // Action card & priority list (exclude invalid, voided, deleted)
          if (st !== 'invalid') {
            const isPendingFirstCall = st === 'assigned' && !contacted;
            const overdue = isOverdue(
              { status: st, statusChangedAt },
              contacted,
              now,
              cal,
              platform.leadOverdueHours,
            );
            if (isPendingFirstCall || overdue) {
              pendingLeadIds.add(lid);
              const elapsedWorkHours = workingHoursBetween(new Date(statusChangedAt), now, cal);
              const remainingHours = platform.leadOverdueHours - elapsedWorkHours;
              const remainingMinutes = Math.round(remainingHours * 60);
              const reason = overdue
                ? `分配后已超 ${Math.floor(elapsedWorkHours)} 工作小时未跟进`
                : `待首通（距 ${platform.leadOverdueHours} 工作小时时限剩 ${Math.max(0, Math.ceil(remainingHours))} 小时）`;
              addPriority({
                key: 'lead:' + lid,
                kind: 'lead',
                entityId: lid,
                actionLabel: '联系线索',
                subject: redactContactData(String(row.company ?? '')),
                reason,
                overdue,
                remainingMinutes,
                severity: overdue ? 'urgent' : 'warn',
                path: '/crm/leads?leadId=' + lid + (view === 'management' ? '&view=management' : ''),
              });
            }
          }

          // Analytics cohort: strictly created within [windowStart, now]
          if (createdAtMs >= windowStart.getTime() && createdAtMs <= now.getTime()) {
            const isInvalid = st === 'invalid';
            windowLeadChannels.set(lid, { source: String(row.source ?? ''), isInvalid });
            if (!isInvalid) {
              validWindowLeadIds.add(lid);
              if (st === 'converted') {
                convertedWindowLeadIds.add(lid);
                if (row.deal_id !== null && row.deal_id !== undefined) {
                  convertedDealCandidates.add(String(row.deal_id));
                }
              }
            }
          }
        }
      }

      // 2. Deals & active blockers
      const authorizedDealIds: string[] = [];
      const canReadDealsInView =
        dealRoles.length > 0 &&
        (view === 'personal' || hasManagementView({ ...actor, roles: dealRoles }));

      if (canReadDealsInView) {
        const dealActor: CrmActor = { ...actor, roles: dealRoles, productLines: scopedLines };
        const dBinds = new Binds();
        const dealRows = await run(
          'SELECT id, name, stage, stage_entered_at, expected_end_date FROM crm_deals WHERE ' +
            dealScope(dealActor, dBinds, view) +
            ' AND stage <> ALL(' +
            dBinds.add(CLOSED_STAGES) +
            '::text[]) ORDER BY id ASC',
          dBinds.values,
          tx,
        );

        const openDealMap = new Map<string, { name: string }>();
        const openDealIds: string[] = [];
        for (const row of dealRows) {
          const did = String(row.id);
          if (openDealMap.has(did)) continue;
          const dealName = redactContactData(String(row.name ?? ''));
          openDealMap.set(did, { name: dealName });
          openDealIds.push(did);

          const expectedEndDate = isoNullable(row.expected_end_date);
          const health = dealHealth(
            {
              stage: String(row.stage) as DealStage,
              stageEnteredAt: iso(row.stage_entered_at),
              expectedEndDate,
            },
            now,
            platform.calendar,
            platform.dealSettings.health,
          );

          if (health.stagnant || health.closing) {
            stagnantDealIds.add(did);
            const closingMs = expectedEndDate ? Date.parse(expectedEndDate) : null;
            const closingPastDue = closingMs !== null && isPastDue(expectedEndDate!, now, platform.calendar);
            const closingRemainingMin =
              closingMs !== null ? Math.round((closingMs - now.getTime()) / MINUTE) : Number.POSITIVE_INFINITY;
            const stagnantOverMin = -(health.stageWorkdays - platform.dealSettings.health.stagnantWorkdays) * 24 * 60;

            let overdue = false;
            let remainingMinutes = 0;
            let reason = '';

            if (closingPastDue) {
              overdue = true;
              remainingMinutes = Math.min(closingRemainingMin, -1);
              reason = '预计结单日期已逾期';
            } else if (health.stagnant && health.closing) {
              overdue = true;
              remainingMinutes = Math.min(stagnantOverMin, -1);
              reason = `当前阶段已停滞 ${health.stageWorkdays} 个工作日`;
            } else if (health.stagnant) {
              overdue = true;
              remainingMinutes = Math.min(stagnantOverMin, -1);
              reason = `当前阶段已停滞 ${health.stageWorkdays} 个工作日`;
            } else {
              overdue = false;
              remainingMinutes = Math.max(0, closingRemainingMin);
              const leftDays = Math.max(
                0,
                Math.ceil((closingMs! - now.getTime()) / DAY),
              );
              reason = leftDays <= 0
                ? '预计今日结单'
                : `距预计结单剩余 ${leftDays} 天`;
            }

            addPriority({
              key: 'deal:' + did,
              kind: 'deal',
              entityId: did,
              actionLabel: '推进商机',
              subject: dealName,
              reason,
              overdue,
              remainingMinutes,
              severity: overdue ? 'urgent' : 'warn',
              path: '/crm/deals?dealId=' + did + (view === 'management' ? '&view=management' : ''),
            });
          }
        }

        if (openDealIds.length > 0) {
          const blockerRows = await run(
            "SELECT DISTINCT id, deal_id, title, due_date, priority FROM crm_deal_blockers WHERE status = 'open' AND deal_id = ANY($1::bigint[]) ORDER BY id ASC",
            [openDealIds],
            tx,
          );
          for (const b of blockerRows) {
            const bid = String(b.id);
            const did = String(b.deal_id);
            activeBlockerIds.add(bid);
            const dueDate = iso(b.due_date);
            const pastDue = isPastDue(dueDate, now, platform.calendar);
            const remainingMinutes = Math.round((Date.parse(dueDate) - now.getTime()) / MINUTE);
            const dealName = openDealMap.get(did)?.name ?? '';
            const title = redactContactData(String(b.title ?? ''));
            const subject = dealName ? `${dealName} · ${title}` : title;
            const leftDays = Math.max(0, Math.ceil((Date.parse(dueDate) - now.getTime()) / DAY));
            const reason = pastDue
              ? `卡点已超约定日期（${formatLocalDate(new Date(dueDate), offsetMinutes)}）`
              : leftDays <= 0
                ? '卡点今日到期'
                : `卡点距约定日期剩余 ${leftDays} 天`;

            addPriority({
              key: 'blocker:' + bid,
              kind: 'blocker',
              entityId: bid,
              actionLabel: '跟进卡点',
              subject,
              reason,
              overdue: pastDue,
              remainingMinutes: pastDue ? Math.min(remainingMinutes, -1) : Math.max(0, remainingMinutes),
              severity: pastDue ? 'urgent' : 'warn',
              path: '/crm/deals?dealId=' + did + (view === 'management' ? '&view=management' : ''),
            });
          }
        }

        // Verify authorized deal IDs for converted leads in funnel drilldown
        if (convertedDealCandidates.size > 0) {
          const cdBinds = new Binds();
          const authDeals = await run(
            'SELECT DISTINCT id FROM crm_deals WHERE id = ANY(' +
              cdBinds.add([...convertedDealCandidates]) +
              '::bigint[]) AND ' +
              dealScope(dealActor, cdBinds, view) +
              ' ORDER BY id ASC',
            cdBinds.values,
            tx,
          );
          for (const d of authDeals) authorizedDealIds.push(String(d.id));
        }
      }

      // 3. Gentle reminder window accounts (default 7 days before expiry, still protected, no auto-reclaim)
      const canReadAccountsInView =
        reminderRoles.length > 0 &&
        (view === 'personal' || hasManagementView({ ...actor, roles: reminderRoles }));

      if (canReadAccountsInView) {
        const remActor: CrmActor = { ...actor, roles: reminderRoles, productLines: scopedLines };
        const rBinds = new Binds();
        const from = rBinds.add(now.toISOString()) + '::timestamptz';
        const until =
          rBinds.add(new Date(now.getTime() + platform.poolPolicy.reminderDays * DAY).toISOString()) +
          '::timestamptz';
        const remRows = await run(
          'SELECT DISTINCT crm_accounts.id, crm_accounts.name, ' +
            PERIOD_END +
            ' AS expires_at FROM crm_accounts ' +
            'LEFT JOIN crm_pool_records r ON r.account_id = crm_accounts.id ' +
            "WHERE crm_accounts.owner_id > 0 AND crm_accounts.status = 'active' AND crm_accounts.merged_into_id IS NULL AND " +
            DOMESTIC +
            ' AND ' +
            PERIOD_END +
            ' > ' +
            from +
            ' AND ' +
            PERIOD_END +
            ' <= ' +
            until +
            ' AND ' +
            accountScope(remActor, 'read', rBinds, view) +
            ' ORDER BY crm_accounts.id ASC',
          rBinds.values,
          tx,
        );

        for (const a of remRows) {
          const aid = String(a.id);
          expiringAccountIds.add(aid);
          const expiresAt = iso(a.expires_at);
          const remainingMs = Math.max(0, Date.parse(expiresAt) - now.getTime());
          const remainingMinutes = Math.round(remainingMs / MINUTE);
          const leftDays = Math.max(1, Math.ceil(remainingMs / DAY));

          addPriority({
            key: 'account:' + aid,
            kind: 'account',
            entityId: aid,
            actionLabel: '维系客户',
            subject: redactContactData(String(a.name ?? '')),
            reason: `保护期剩余 ${leftDays} 天（到期仅提醒，保留原归属）`,
            overdue: false,
            remainingMinutes,
            severity: leftDays <= 2 ? 'warn' : 'normal',
            path: '/crm/accounts/' + aid,
          });
        }
      }

      // 4. Build source channel analytics from crm/lead_channels (including disabled items for historical attribution)
      const catalogEntries = channelItems(platform.channels, true);
      const byCode = new Map(catalogEntries.map(item => [item.code, item]));
      const byLabel = new Map(catalogEntries.map(item => [item.label, item]));

      type ChannelBucket = {
        groupCode: string;
        groupLabel: string;
        groupEnabled: boolean;
        groupOrder: number;
        items: Map<
          string,
          {
            code: string;
            label: string;
            enabled: boolean;
            sortOrder: number;
            validCount: number;
            invalidCount: number;
          }
        >;
      };

      const groupOrderMap = new Map(
        platform.channels.groups.map((g, idx) => [
          g.groupCode,
          { label: g.groupLabel, enabled: g.enabled, order: g.sortOrder ?? idx },
        ]),
      );

      const channelBuckets = new Map<string, ChannelBucket>();

      for (const { source, isInvalid } of windowLeadChannels.values()) {
        const matched = byCode.get(source) ?? byLabel.get(source);
        const groupCode = matched ? matched.groupCode : 'other';
        const groupMeta = groupOrderMap.get(groupCode);
        const groupLabel = matched ? matched.groupLabel : (groupMeta?.label ?? '其他');
        const groupEnabled = groupMeta ? groupMeta.enabled : false;
        const groupOrder = groupMeta ? groupMeta.order : 999999;

        const code = matched ? matched.code : source || 'other_general';
        const label = matched ? matched.label : (source || '其他渠道');
        const itemEnabled = matched ? groupEnabled && matched.enabled : false;
        const itemOrder = matched ? matched.sortOrder : 999999;

        let groupBucket = channelBuckets.get(groupCode);
        if (!groupBucket) {
          groupBucket = {
            groupCode,
            groupLabel,
            groupEnabled,
            groupOrder,
            items: new Map(),
          };
          channelBuckets.set(groupCode, groupBucket);
        }

        let itemBucket = groupBucket.items.get(code);
        if (!itemBucket) {
          itemBucket = {
            code,
            label,
            enabled: itemEnabled,
            sortOrder: itemOrder,
            validCount: 0,
            invalidCount: 0,
          };
          groupBucket.items.set(code, itemBucket);
        }

        if (isInvalid) itemBucket.invalidCount += 1;
        else itemBucket.validCount += 1;
      }

      const channels: TodayFocusChannelGroup[] = [...channelBuckets.values()]
        .sort((a, b) => a.groupOrder - b.groupOrder || a.groupCode.localeCompare(b.groupCode))
        .map(group => {
          const items: TodayFocusChannelItem[] = [...group.items.values()]
            .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
            .map(item => {
              const totalCount = item.validCount + item.invalidCount;
              return {
                code: item.code,
                label: item.label,
                enabled: item.enabled,
                validCount: item.validCount,
                invalidCount: item.invalidCount,
                totalCount,
                validRate: totalCount > 0 ? item.validCount / totalCount : null,
              };
            });
          const validCount = items.reduce((sum, item) => sum + item.validCount, 0);
          const invalidCount = items.reduce((sum, item) => sum + item.invalidCount, 0);
          const totalCount = validCount + invalidCount;
          return {
            groupCode: group.groupCode,
            groupLabel: group.groupLabel,
            enabled: group.groupEnabled,
            validCount,
            invalidCount,
            totalCount,
            validRate: totalCount > 0 ? validCount / totalCount : null,
            items,
          };
        });

      // Stable priority sort: overdue first, then remainingMinutes ascending, then key ascending
      const priorityItems = [...priorityByKey.values()].sort((a, b) => {
        if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
        if (a.remainingMinutes !== b.remainingMinutes) return a.remainingMinutes - b.remainingMinutes;
        return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
      });

      const validCount = validWindowLeadIds.size;
      const convertedCount = convertedWindowLeadIds.size;

      const response: TodayFocusResponse = {
        scope: resolvedScope,
        view,
        windowDays,
        windowFrom,
        windowTo,
        canSwitchTeam,
        readOnly,
        generatedAt: now.toISOString(),
        permissions: {
          leads: canReadLeadsInView,
          deals: canReadDealsInView,
          blockers: canReadDealsInView,
          accounts: canReadAccountsInView,
        },
        thresholds: {
          leadOverdueWorkHours: platform.leadOverdueHours,
          dealStagnantWorkdays: platform.dealSettings.health.stagnantWorkdays,
          dealClosingWorkdays: platform.dealSettings.health.closingWorkdays,
          poolReminderDays: platform.poolPolicy.reminderDays,
        },
        cards: {
          pendingLeads: pendingLeadIds.size,
          stagnantDeals: stagnantDealIds.size,
          activeBlockers: activeBlockerIds.size,
          expiringAccounts: expiringAccountIds.size,
        },
        priorityItems,
        analytics: {
          totalLeadsInWindow: windowLeadChannels.size,
          funnel: {
            validCount,
            convertedCount,
            conversionRate: validCount > 0 ? convertedCount / validCount : null,
            authorizedDealIds,
          },
          channels,
        },
      };

      return sanitizeResponseText(response);
    });
  }

  return {
    getTodayFocus,
  };
}

export type TodayFocusService = ReturnType<typeof createTodayFocusService>;
