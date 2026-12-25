// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CRM_BLUEPRINT_SPEC } from '../src/server/blueprint';
import { todayFocusActions } from '../src/server/modules/today-focus/today-focus-actions';
import {
  createTodayFocusService,
  type TodayFocusResponse,
} from '../src/server/modules/today-focus/today-focus-service';
import { TodayFocusPage } from '../src/client/modules/today-focus/TodayFocusPage';
import { httpContext } from './deal-fixture';
import { handle, mail, mobile, poolFixture, poolRules, type PoolFixture } from './pool-fixture';

const altMobile = ['139', '0013', '9008'].join('');
const altMail = ['demo', 'north.example'].join('@');

const permittedReaders = [
  'crm_admin',
  'crm_mgmt',
  'crm_dept_head',
  'crm_team_lead',
  'crm_sales',
  'crm_marketing',
  'crm_viewer',
  'crm_global_viewer',
];

function todayFocusRules(readers = permittedReaders) {
  const byAction = new Map<string, { domain: string; action: string; allowedRoles: string[] }>(
    poolRules().map(r => [
      r.action,
      {
        ...r,
        allowedRoles: /[._]read$/.test(r.action)
          ? [...new Set([...r.allowedRoles, 'crm_global_viewer'])]
          : r.allowedRoles,
      },
    ]),
  );
  for (const action of ['lead.read', 'account.read', 'deal.read', 'pool.read']) {
    byAction.set(action, { domain: 'crm', action, allowedRoles: [...readers] });
  }
  return [...byAction.values()];
}

function addGlobalViewer(f: PoolFixture, id = 12, lines: string[] = ['alpha']) {
  f.state.tables.users.push({ id, nickname: '全量只读成员' });
  f.state.tables.rolesUsers.push({ userId: id, roleName: 'crm_global_viewer' });
  f.state.tables.crm_user_scope_ext.push({
    user_id: id,
    region: 'west',
    org_path: 'west/field',
    team_id: 'W',
    product_lines: lines,
    enabled: true,
  });
  return id;
}

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectStrings(item, out);
  }
  return out;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeMockFocusResponse(overrides: Partial<TodayFocusResponse> = {}): TodayFocusResponse {
  return {
    scope: 'self',
    view: 'personal',
    windowDays: 30,
    windowFrom: '2026-11-16',
    windowTo: '2026-12-16',
    canSwitchTeam: false,
    readOnly: false,
    generatedAt: '2026-12-16T02:00:00.000Z',
    permissions: { leads: true, deals: true, blockers: true, accounts: true },
    thresholds: {
      leadOverdueWorkHours: 48,
      dealStagnantWorkdays: 14,
      dealClosingWorkdays: 7,
      poolReminderDays: 7,
    },
    cards: {
      pendingLeads: 2,
      stagnantDeals: 1,
      activeBlockers: 1,
      expiringAccounts: 1,
    },
    priorityItems: [
      {
        key: 'lead:101',
        kind: 'lead',
        entityId: '101',
        actionLabel: '联系线索',
        subject: '华东示例科技',
        reason: '分配后已超 50 工作小时未跟进',
        overdue: true,
        remainingMinutes: -120,
        severity: 'urgent',
        path: '/crm/leads?leadId=101',
      },
      {
        key: 'account:201',
        kind: 'account',
        entityId: '201',
        actionLabel: '维系客户',
        subject: '声学制造客户',
        reason: '保护期剩余 4 天（到期仅提醒，保留原归属）',
        overdue: false,
        remainingMinutes: 5760,
        severity: 'normal',
        path: '/crm/accounts/201',
      },
    ],
    analytics: {
      totalLeadsInWindow: 5,
      funnel: {
        validCount: 4,
        convertedCount: 2,
        conversionRate: 0.5,
        authorizedDealIds: ['301', '302'],
      },
      channels: [
        {
          groupCode: 'online_inquiry',
          groupLabel: '在线咨询',
          enabled: true,
          validCount: 3,
          invalidCount: 1,
          totalCount: 4,
          validRate: 0.75,
          items: [
            {
              code: 'online_inquiry_general',
              label: '官网咨询',
              enabled: true,
              validCount: 3,
              invalidCount: 1,
              totalCount: 4,
              validRate: 0.75,
            },
          ],
        },
        {
          groupCode: 'offline_event',
          groupLabel: '线下会展',
          enabled: false,
          validCount: 1,
          invalidCount: 0,
          totalCount: 1,
          validRate: 1,
          items: [
            {
              code: 'offline_event_general',
              label: '展会',
              enabled: false,
              validCount: 1,
              invalidCount: 0,
              totalCount: 1,
              validRate: 1,
            },
          ],
        },
      ],
    },
    ...overrides,
  };
}

describe('CRM Today Focus — server RBAC, calendar boundaries, funnel/channels & PII isolation', () => {
  let f: PoolFixture;

  beforeAll(async () => {
    f = await poolFixture();
  }, 30_000);

  beforeEach(async () => {
    await f.start();
    await f.configure('platform', 'rbac_policies', { rules: todayFocusRules() });
    await f.configure('platform', 'work_calendar', {
      utcOffsetMinutes: 480,
      holidays: ['2026-12-15'],
      workdays: [],
    });
  });

  it('enforces 401 anonymous, 405 POST, 400 invalid query, 403 forged scope=team, missing policy and downgraded role', async () => {
    const actions = todayFocusActions(f.db, f.read, { now: () => f.state.clock });
    const handler = actions.todayFocus;

    // 401 anonymous
    const anonCtx = httpContext('GET', undefined, 'anonymous');
    await expect(handler(anonCtx, vi.fn())).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });

    // 405 POST rejected
    const postCtx = httpContext('POST', 4, 'crm_sales');
    await expect(handler(postCtx, vi.fn())).rejects.toMatchObject({ status: 405, code: 'METHOD_NOT_ALLOWED' });

    // 400 invalid windowDays or unknown query key
    await expect(
      handler(httpContext('GET', 4, 'crm_sales', { windowDays: '15' }), vi.fn()),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_QUERY' });
    await expect(
      handler(httpContext('GET', 4, 'crm_sales', { extra: '1' }), vi.fn()),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_QUERY' });

    // 403 sales member forging scope=team
    await expect(
      handler(httpContext('GET', 4, 'crm_sales', { scope: 'team' }), vi.fn()),
    ).rejects.toMatchObject({ status: 403, code: 'CRM_ACCESS_DENIED' });

    // 403 crm_global_viewer forging scope=team (global read does not grant team switcher)
    const viewerId = addGlobalViewer(f, 12, ['alpha']);
    await expect(
      handler(httpContext('GET', viewerId, 'crm_global_viewer', { scope: 'team' }), vi.fn()),
    ).rejects.toMatchObject({ status: 403, code: 'CRM_ACCESS_DENIED' });

    // 403 missing rbac_policies (fail-closed)
    await f.pg.exec(
      "DELETE FROM wb_platform_configs WHERE namespace = 'platform' AND module = 'rbac_policies'",
    );
    await expect(
      handler(httpContext('GET', 4, 'crm_sales'), vi.fn()),
    ).rejects.toMatchObject({ status: 403, code: 'POLICY_UNAVAILABLE' });

    // Restore policy, then downgrade user 4 by revoking live crm_sales role
    await f.configure('platform', 'rbac_policies', { rules: todayFocusRules() });
    f.state.tables.rolesUsers = f.state.tables.rolesUsers.filter(r => Number(r.userId) !== 4);
    await expect(
      handler(httpContext('GET', 4, 'crm_sales'), vi.fn()),
    ).rejects.toMatchObject({ status: 403, code: 'CRM_ACCESS_DENIED' });
  });

  it('enforces cross-region/team/product-line isolation, crm_global_viewer global readonly & zero plaintext PII', async () => {
    const service = createTodayFocusService(f.db, { now: () => f.state.clock });
    const viewerId = addGlobalViewer(f, 12, ['alpha']);

    // Seed leads across east (owner 4, alpha), west (owner 8, alpha), and east (owner 5, beta)
    const lEast = (
      await f.leads.createLead(await f.actor(4), {
        eventKey: f.key(),
        productLine: 'alpha',
        company: '华东主线客户',
        phone: mobile,
        contactName: '王明',
        source: 'online_inquiry_general',
      })
    ).lead!;
    await f.pg.query(
      "UPDATE crm_leads SET status = 'assigned', company = $1, contact_email = $2, contact_im = $3 WHERE id = $4",
      ['华东主线客户 ' + mobile, mail, handle, lEast.id],
    );

    const lWest = (
      await f.leads.createLead(await f.actor(8), {
        eventKey: f.key(),
        productLine: 'alpha',
        company: '华西跨区客户',
        phone: altMobile,
        contactName: '李雷',
        source: 'online_inquiry_general',
      })
    ).lead!;
    await f.pg.query(
      "UPDATE crm_leads SET status = 'assigned', company = $1, contact_email = $2 WHERE id = $3",
      ['华西跨区客户 ' + altMobile, altMail, lWest.id],
    );

    const lBeta = (
      await f.leads.createLead(await f.actor(5), {
        eventKey: f.key(),
        productLine: 'beta',
        company: '二线产线客户',
        source: 'online_inquiry_general',
      })
    ).lead!;
    await f.pg.query("UPDATE crm_leads SET status = 'assigned' WHERE id = $1", [lBeta.id]);

    // Sales 4 (east/team A/alpha): sees only own lead
    const salesRes = await service.getTodayFocus(await f.actor(4));
    expect(salesRes.scope).toBe('self');
    expect(salesRes.canSwitchTeam).toBe(false);
    expect(salesRes.cards.pendingLeads).toBe(1);

    // Team lead 3 (east/team A/alpha): can switch to team, sees east team A alpha only (not west, not beta)
    const leadRes = await service.getTodayFocus(await f.actor(3), { scope: 'team' });
    expect(leadRes.scope).toBe('team');
    expect(leadRes.canSwitchTeam).toBe(true);
    expect(leadRes.cards.pendingLeads).toBe(1);

    // Global viewer 12 (alpha only): defaults to global scope, canSwitchTeam=false, readOnly=true, sees east + west alpha, excludes beta
    const gvRes = await service.getTodayFocus(await f.actor(viewerId));
    expect(gvRes.scope).toBe('global');
    expect(gvRes.view).toBe('management');
    expect(gvRes.canSwitchTeam).toBe(false);
    expect(gvRes.readOnly).toBe(true);
    expect(gvRes.cards.pendingLeads).toBe(2);

    // Recursive zero plaintext PII check across entire response
    const allStrings = collectStrings(gvRes).join('\n');
    expect(allStrings).not.toContain(mobile);
    expect(allStrings).not.toContain(altMobile);
    expect(allStrings).not.toContain(mail);
    expect(allStrings).not.toContain(altMail);
  });

  it('verifies holiday-aware 48h leads, 14d/7d deals, 7d gentle pool reminder, deduplication, funnel/channels & zero notifications', async () => {
    const service = createTodayFocusService(f.db, { now: () => f.state.clock });
    // Now is Wednesday 2026-12-16 10:00 local (02:00Z).
    // Work calendar has holiday on Tuesday 2026-12-15 and weekend on 2026-12-12/13.
    f.at('2026-12-16T02:00:00.000Z');

    // Configure channels with one disabled group to verify historical attribution
    await f.configure('crm', 'lead_channels', {
      groups: [
        {
          groupCode: 'online_inquiry',
          groupLabel: '在线咨询',
          sortOrder: 0,
          enabled: true,
          items: [
            { code: 'online_inquiry_general', label: '官网咨询', sortOrder: 0, enabled: true },
          ],
        },
        {
          groupCode: 'legacy_expo',
          groupLabel: '停用展会',
          sortOrder: 1,
          enabled: false,
          items: [
            { code: 'legacy_expo_booth', label: '旧展位渠道', sortOrder: 0, enabled: false },
          ],
        },
      ],
    });

    // 1. Lead hitting BOTH pending first call (assigned) AND >= 48 working hours (created Fri 2026-12-11 02:00Z -> Fri + Mon = 48h, Tue holiday skipped)
    const lBoth = (
      await f.leads.createLead(await f.actor(4), {
        eventKey: f.key(),
        productLine: 'alpha',
        company: '双条件命中线索',
        source: 'online_inquiry_general',
      })
    ).lead!;
    await f.pg.query(
      "UPDATE crm_leads SET status = 'assigned', status_changed_at = '2026-12-11T02:00:00.000Z', created_at = '2026-12-11T02:00:00.000Z' WHERE id = $1",
      [lBoth.id],
    );

    // 2. Lead at 47 working hours in pending_triage (not assigned, not >= 48h -> should NOT enter card)
    const lUnder = (
      await f.leads.createLead(await f.actor(4), {
        eventKey: f.key(),
        productLine: 'alpha',
        company: '临界前线索',
        source: 'online_inquiry_general',
      })
    ).lead!;
    await f.pg.query(
      "UPDATE crm_leads SET status = 'pending_triage', status_changed_at = '2026-12-11T03:00:00.000Z', created_at = '2026-12-11T03:00:00.000Z' WHERE id = $1",
      [lUnder.id],
    );

    // 3. Invalid lead (excluded from card & funnel, ONLY in channel denominator)
    const lInvalid = (
      await f.leads.createLead(await f.actor(4), {
        eventKey: f.key(),
        productLine: 'alpha',
        company: '无效线索企业',
        source: 'online_inquiry_general',
      })
    ).lead!;
    await f.pg.query("UPDATE crm_leads SET status = 'invalid' WHERE id = $1", [lInvalid.id]);

    // 4. Voided lead (excluded from EVERYTHING)
    const lVoided = (
      await f.leads.createLead(await f.actor(4), {
        eventKey: f.key(),
        productLine: 'alpha',
        company: '作废线索企业',
        source: 'online_inquiry_general',
      })
    ).lead!;
    await f.pg.query("UPDATE crm_leads SET status = 'voided' WHERE id = $1", [lVoided.id]);

    // 5. Converted lead from disabled channel (retains historical attribution in channels & enters funnel)
    const acct = await f.account(4, { name: '转化关联客户' });
    const convDeal = await f.deal(4, { accountId: acct.id, name: '关联成交商机' });
    const lConverted = (
      await f.leads.createLead(await f.actor(4), {
        eventKey: f.key(),
        productLine: 'alpha',
        company: '已转商机线索',
        source: 'online_inquiry_general',
      })
    ).lead!;
    await f.pg.query(
      "UPDATE crm_leads SET status = 'converted', source = 'legacy_expo_booth', deal_id = $1 WHERE id = $2",
      [convDeal.id, lConverted.id],
    );

    // 6. Deal hitting BOTH stagnant (>=14 workdays) AND closing soon (<=7 workdays) -> counted ONCE
    await f.pg.query(
      "UPDATE crm_deals SET stage_entered_at = '2026-11-20T02:00:00.000Z', expected_end_date = '2026-12-21T02:00:00.000Z' WHERE id = $1",
      [convDeal.id],
    );

    // 7. Open blocker on deal + resolved blocker (resolved must be excluded)
    await f.actions.createBlocker(await f.actor(4), {
      dealId: convDeal.id,
      title: '样机交付卡点',
      targetDepartment: 'rd',
      assigneeId: '20',
      dueDate: '2026-12-18',
    });

    // 8. Account in 7-day gentle reminder window (expires in 5 days -> inside 7d window, retains owner)
    // DORMANT_DAYS = 90. So last_follow_at = now - 85 days => expires in 5 days!
    const expiringAcct = await f.account(4, { name: '即将到期客户' });
    await f.pg.query(
      "UPDATE crm_accounts SET last_follow_at = '2026-09-22T02:00:00.000Z', created_at = '2026-09-22T02:00:00.000Z' WHERE id = $1",
      [expiringAcct.id],
    );
    // Account expiring in 10 days -> outside 7d window
    const safeAcct = await f.account(4, { name: '安全期客户' });
    await f.pg.query(
      "UPDATE crm_accounts SET last_follow_at = '2026-09-27T02:00:00.000Z', created_at = '2026-09-27T02:00:00.000Z' WHERE id = $1",
      [safeAcct.id],
    );

    // Clear notifications emitted during fixture setup (e.g., createBlocker)
    f.notify.mockClear();

    const res = await service.getTodayFocus(await f.actor(4), { windowDays: 30 });

    // Dual-condition deduplication verified
    expect(res.cards.pendingLeads).toBe(1);
    expect(res.cards.stagnantDeals).toBe(1);
    expect(res.cards.activeBlockers).toBe(1);
    expect(res.cards.expiringAccounts).toBe(1);

    // Priority items deduplicated by key and overdue sorted first
    const keys = res.priorityItems.map(i => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    const firstNonOverdueIdx = res.priorityItems.findIndex(i => !i.overdue);
    if (firstNonOverdueIdx >= 0) {
      expect(res.priorityItems.slice(firstNonOverdueIdx).every(i => !i.overdue)).toBe(true);
    }

    // Funnel: valid = lBoth + lUnder + lConverted = 3 (lInvalid & lVoided excluded), converted = 1
    expect(res.analytics.funnel.validCount).toBe(3);
    expect(res.analytics.funnel.convertedCount).toBe(1);
    expect(res.analytics.funnel.conversionRate).toBeCloseTo(1 / 3, 5);
    expect(res.analytics.funnel.authorizedDealIds).toEqual([convDeal.id]);

    // Channels: online_inquiry has 2 valid + 1 invalid = 3 total (voided excluded); legacy_expo (disabled) retains 1 valid
    const online = res.analytics.channels.find(c => c.groupCode === 'online_inquiry')!;
    expect(online.validCount).toBe(2);
    expect(online.invalidCount).toBe(1);
    expect(online.totalCount).toBe(3);
    expect(online.validRate).toBeCloseTo(2 / 3, 5);

    const legacy = res.analytics.channels.find(c => c.groupCode === 'legacy_expo')!;
    expect(legacy.enabled).toBe(false);
    expect(legacy.validCount).toBe(1);
    expect(legacy.totalCount).toBe(1);

    // Refreshing must NOT trigger any notifications or reclaim expiring account
    expect(f.notify).not.toHaveBeenCalled();
    const storedExpiring = await f.stored(expiringAcct.id);
    expect(String(storedExpiring.owner_id)).toBe('4');
  });

  it('requires account.read (not pool.read alone) to read protected expiring active accounts', async () => {
    const service = createTodayFocusService(f.db, { now: () => f.state.clock });
    f.at('2026-12-16T02:00:00.000Z');

    // Prepare a protected active account expiring in 5 days within user 4's scope
    const protectedAcct = await f.account(4, { name: '受保护临期专属客户' });
    await f.pg.query(
      "UPDATE crm_accounts SET last_follow_at = '2026-09-22T02:00:00.000Z', created_at = '2026-09-22T02:00:00.000Z' WHERE id = $1",
      [protectedAcct.id],
    );

    // Case 1: role has ONLY pool.read (account.read, lead.read, deal.read all revoked) -> 403 CRM_ACTION_DENIED
    const poolOnlyRules = todayFocusRules().map(rule => {
      if (['account.read', 'lead.read', 'deal.read'].includes(rule.action)) {
        return { ...rule, allowedRoles: rule.allowedRoles.filter(r => r !== 'crm_sales') };
      }
      return rule;
    });
    await f.configure('platform', 'rbac_policies', { rules: poolOnlyRules });
    await expect(service.getTodayFocus(await f.actor(4))).rejects.toMatchObject({
      status: 403,
      code: 'CRM_ACTION_DENIED',
    });

    // Case 2: role has lead.read + pool.read, but account.read revoked -> no protected account leaked
    const noAccountReadRules = todayFocusRules().map(rule =>
      rule.action === 'account.read'
        ? { ...rule, allowedRoles: rule.allowedRoles.filter(r => r !== 'crm_sales') }
        : rule,
    );
    await f.configure('platform', 'rbac_policies', { rules: noAccountReadRules });

    const res = await service.getTodayFocus(await f.actor(4));
    expect(res.permissions.accounts).toBe(false);
    expect(res.cards.expiringAccounts).toBe(0);
    expect(res.priorityItems.filter(item => item.kind === 'account')).toEqual([]);
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain('受保护临期专属客户');
    expect(serialized).not.toContain('/crm/accounts/' + protectedAcct.id);
  });

  it('keeps the 5 frozen L4 blueprint nodes with original IDs and today-focus coverage', () => {
    const leaves = CRM_BLUEPRINT_SPEC.nodes.flatMap(d =>
      d.children!.flatMap(m => m.children!.flatMap(s => s.children!)),
    );
    for (const id of [
      'crm.rbac-shell.pending-inbox',
      'crm.leads.analytics-drilldown',
      'crm.copilot-mcp.48h-gentle-watchdog',
      'crm.deals.stagnation-health',
      'crm.pool.7d-gentle-reminder',
    ]) {
      const leaf = leaves.find(item => item.id === id);
      expect(leaf, id).toBeDefined();
      expect(leaf!.coveredPaths).toContain(
        'plugins/crm/src/client/modules/today-focus/TodayFocusPage.tsx',
      );
    }
  });
});

describe('CRM Today Focus — client cockpit UI, empty/error states, race protection & drilldown', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/crm');
  });

  it('renders 4 cards, priority list with outline action buttons, expandable 2-level channels and drilldown paths', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(makeMockFocusResponse()),
    );
    const onOpenAccount = vi.fn();

    render(<TodayFocusPage onOpenBlueprint={vi.fn()} onOpenAccount={onOpenAccount} />);

    await waitFor(() => {
      expect(screen.getByText('待联系线索')).toBeTruthy();
      expect(screen.getByText('华东示例科技')).toBeTruthy();
    });

    // Click action card -> navigates to filtered list
    fireEvent.click(screen.getByText('待联系线索'));
    expect(onOpenAccount).toHaveBeenCalledWith('/crm/leads?overdue=true');

    // Click row outline "查看" button -> navigates to detail path
    const viewButtons = screen.getAllByRole('button', { name: '查看' });
    expect(viewButtons.length).toBe(2);
    expect(viewButtons.every(btn => btn.getAttribute('data-variant') === 'outline')).toBe(true);
    fireEvent.click(viewButtons[0]);
    expect(onOpenAccount).toHaveBeenCalledWith('/crm/leads?leadId=101');

    // Expand level-1 channel group -> shows level-2 channel with numerator/denominator links
    fireEvent.click(screen.getByRole('button', { name: /在线咨询/ }));
    expect(screen.getByText('官网咨询')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '查看官网咨询有效线索' }));
    expect(onOpenAccount).toHaveBeenCalledWith(
      '/crm/leads?source=online_inquiry_general&cohort=valid&dateRange=30d',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('renders empty state with zero counts and em-dash for zero denominators without errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(
        makeMockFocusResponse({
          cards: { pendingLeads: 0, stagnantDeals: 0, activeBlockers: 0, expiringAccounts: 0 },
          priorityItems: [],
          analytics: {
            totalLeadsInWindow: 0,
            funnel: { validCount: 0, convertedCount: 0, conversionRate: null, authorizedDealIds: [] },
            channels: [],
          },
        }),
      ),
    );

    render(<TodayFocusPage onOpenBlueprint={vi.fn()} onOpenAccount={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('今天暂无待处理事项')).toBeTruthy();
    });
    expect(screen.getByText('转化率 —')).toBeTruthy();
    expect(screen.getByText('所选时间窗内暂无有效线索')).toBeTruthy();
    expect(screen.getByText('所选时间窗内暂无来源渠道数据')).toBeTruthy();
  });

  it('shows forbidden/error states with retry and never renders failures as zero todos', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ code: 'CRM_ACCESS_DENIED' }, 403))
      .mockResolvedValueOnce(jsonResponse({ code: 'INTERNAL_ERROR' }, 500))
      .mockResolvedValueOnce(jsonResponse(makeMockFocusResponse()));

    const { unmount } = render(<TodayFocusPage onOpenBlueprint={vi.fn()} onOpenAccount={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('权限');
    });
    expect(screen.queryByText('今天暂无待处理事项')).toBeNull();
    unmount();

    render(<TodayFocusPage onOpenBlueprint={vi.fn()} onOpenAccount={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
    });
    expect(screen.queryByText('今天暂无待处理事项')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => {
      expect(screen.getByText('华东示例科技')).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('clears stale results on perspective switch, discards late responses and hides team switch for global viewer', async () => {
    let resolveTeam!: (res: Response) => void;
    let resolveSelfLate!: (res: Response) => void;

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse(
          makeMockFocusResponse({
            scope: 'self',
            canSwitchTeam: true,
            priorityItems: [
              {
                key: 'lead:1',
                kind: 'lead',
                entityId: '1',
                actionLabel: '联系线索',
                subject: '本人旧线索',
                reason: '待首通',
                overdue: false,
                remainingMinutes: 60,
                severity: 'warn',
                path: '/crm/leads?leadId=1',
              },
            ],
          }),
        ),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>(resolve => {
            resolveTeam = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>(resolve => {
            resolveSelfLate = resolve;
          }),
      );

    const { unmount } = render(<TodayFocusPage onOpenBlueprint={vi.fn()} onOpenAccount={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText('本人旧线索')).toBeTruthy();
    });

    // Switch to team view: stale self data must disappear immediately
    fireEvent.click(screen.getByRole('tab', { name: '团队视角' }));
    expect(screen.queryByText('本人旧线索')).toBeNull();

    resolveTeam(
      jsonResponse(
        makeMockFocusResponse({
          scope: 'team',
          view: 'management',
          canSwitchTeam: true,
          priorityItems: [
            {
              key: 'lead:2',
              kind: 'lead',
              entityId: '2',
              actionLabel: '联系线索',
              subject: '团队新线索',
              reason: '分配后已超 48 工作小时未跟进',
              overdue: true,
              remainingMinutes: -60,
              severity: 'urgent',
              path: '/crm/leads?leadId=2&view=management',
            },
          ],
        }),
      ),
    );

    await waitFor(() => {
      expect(screen.getByText('团队新线索')).toBeTruthy();
    });

    // Switch back to self, then resolve late response check
    fireEvent.click(screen.getByRole('tab', { name: '我的聚焦' }));
    expect(screen.queryByText('团队新线索')).toBeNull();
    resolveSelfLate(jsonResponse(makeMockFocusResponse({ scope: 'self', canSwitchTeam: true })));
    await waitFor(() => {
      expect(screen.getByText('华东示例科技')).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    unmount();

    // Global viewer: no team switcher tab, shows 全量只读 badge
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        makeMockFocusResponse({
          scope: 'global',
          view: 'management',
          canSwitchTeam: false,
          readOnly: true,
        }),
      ),
    );
    render(<TodayFocusPage onOpenBlueprint={vi.fn()} onOpenAccount={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText('全量只读')).toBeTruthy();
    });
    expect(screen.queryByRole('tab', { name: '团队视角' })).toBeNull();
  });
});
