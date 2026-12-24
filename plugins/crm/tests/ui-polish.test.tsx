// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LEAD_GRADES, LEAD_STAGES, STAGE_TRANSITIONS } from '../src/shared/lead-domain';
import {
  CONTROL_LEVELS,
  DEAL_COLUMNS,
  DEAL_STAGES,
  DEAL_TRANSITIONS,
  DEFAULT_DEAL_SETTINGS,
  PRIORITY_GRADES,
} from '../src/shared/deal-domain';
import { DEFAULT_POOL_POLICY, RETURN_REASONS } from '../src/shared/pool-domain';
import { AccountsPage } from '../src/client/AccountsPage';
import { LeadsPage } from '../src/client/LeadsPage';
import { DealsPage, PoolPage } from '../src/client/DealsPage';
import { AccountContactsSection } from '../src/client/components/AccountContactsSection';
import type {
  AccountRecord,
  ContactRecord,
  DealRecord,
  LeadRecord,
  PoolItem,
} from '../src/client/api';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const poolJson = (data: unknown, status = 200) =>
  Response.json(status === 200 ? { data } : data, { status });

function makeContact(overrides: Partial<ContactRecord> = {}): ContactRecord {
  return {
    id: '301',
    accountId: '201',
    name: '示例工程师',
    title: '研发总监',
    department: '技术部',
    decisionRole: '技术评估',
    phoneMasked: '138****0301',
    emailMasked: ['z***', 'example.com'].join('@'),
    imHandleMasked: 'z***',
    reportsToContactId: null,
    isDeparted: false,
    linkedDealIds: [],
    version: 2,
    createdBy: '10',
    createdAt: '2026-11-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= vi.fn();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

describe('CRM four main tables dual-line spacing and typography classes', () => {
  it('defines 14px vertical cell padding, 4px stack gap, 13px medium primary, and 12px muted secondary in styles.css', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/client/styles.css'), 'utf8');
    expect(css).toMatch(/\.sw-crm-main-table\s+tbody\s+td\s*\{[^}]*padding-block:\s*14px;/s);
    expect(css).toMatch(/\.sw-crm-cell-stack\s*\{[^}]*gap:\s*4px;/s);
    expect(css).toMatch(/\.sw-crm-cell-primary\s*\{[^}]*font-size:\s*13px;[^}]*font-weight:\s*500;[^}]*color:\s*var\(--foreground/s);
    expect(css).toMatch(/\.sw-crm-cell-sub\s*\{[^}]*font-size:\s*12px;[^}]*color:\s*var\(--muted-foreground/s);
    expect(css).toMatch(/\.sw-crm-contact-meta\s+dd\.sw-crm-contact-phone\s*\{[^}]*white-space:\s*nowrap;/s);
    expect(css).toMatch(/\.sw-crm-deal-mini-title\s*\{[^}]*min-width:\s*0;[^}]*flex:\s*1\s+1\s+auto;/s);
    expect(css).toMatch(/\.sw-crm-deal-mini-amount\s*\{[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;[^}]*font-variant-numeric:\s*tabular-nums;/s);
  });

  it('applies sw-crm-main-table and dual-line cell classes on /crm/accounts', async () => {
    const account: AccountRecord = {
      id: '201',
      accountCode: 'AC-000201',
      name: '示例声学研究院',
      legalEntityName: '示例声学研究所有限公司',
      creditCode: '91310000MA1FL0001X',
      erpBpCode: 'BP-201',
      parentGroupId: null,
      bgName: '智能传感事业群',
      bgRegionFocus: '华东',
      buName: '工业检测 BU',
      ownershipType: 'wholly_owned',
      entityIsolated: false,
      grade: 'A',
      status: 'active',
      region: 'cn-east',
      productLine: 'line_alpha',
      department: '华东大区',
      team: '一组',
      ownerId: '10',
      ownerName: '示例销售',
      lastFollowAt: '2026-12-20T08:00:00.000Z',
      version: 1,
      mergedIntoId: null,
      createdBy: '10',
      createdAt: '2026-10-01T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
      isGroup: false,
      childCount: 0,
      signable: true,
      isolation: null,
      erpSummary: {
        readOnly: true,
        bpCode: 'BP-201',
        historicalDealAmount: 1_500_000,
        activeDealCount: 2,
        lastDealAt: '2026-11-15T08:00:00.000Z',
        hasOverseasDeal: false,
        domesticPoolAllowed: false,
        poolLocks: ['RECENT_DEAL'],
      },
    };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(':leadMetadata')) {
        return json({
          productLines: ['line_alpha'],
          region: 'cn-east',
          roles: ['crm_sales'],
          views: ['personal'],
          stages: LEAD_STAGES,
          transitions: STAGE_TRANSITIONS,
          grades: LEAD_GRADES,
          capabilities: { registryVerify: false, convertToDeal: false, dedupSources: ['leads'] },
        });
      }
      if (url.includes(':access')) return json({ roles: ['crm_sales'], productLines: ['line_alpha'], readOnly: false });
      if (url.includes(':listAccounts')) return json({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [account] });
      return json({});
    }));

    render(<AccountsPage onOpenBlueprint={vi.fn()} />);
    await screen.findByRole('button', { name: '示例声学研究院' });
    const table = screen.getByRole('table');
    expect(table.classList.contains('sw-crm-main-table')).toBe(true);
    expect(table.querySelectorAll('.sw-crm-cell-stack').length).toBeGreaterThanOrEqual(4);
    expect(table.querySelectorAll('.sw-crm-cell-primary').length).toBeGreaterThanOrEqual(4);
    expect(table.querySelectorAll('.sw-crm-cell-sub').length).toBeGreaterThanOrEqual(4);
  });

  it('applies sw-crm-main-table and dual-line cell classes on /crm/leads', async () => {
    const lead: LeadRecord = {
      id: '101',
      leadCode: 'LD-000101',
      company: '示例精密制造',
      contactName: '示例联系人',
      phone: '139****0101',
      source: '官网咨询',
      proxyPurchase: false,
      designatedBrand: null,
      terminalCompany: null,
      region: 'cn-east',
      productLine: 'line_alpha',
      department: '华东大区',
      team: '一组',
      ownerId: '10',
      leaderId: '20',
      createdBy: '10',
      status: 'assigned',
      intent: 'high',
      nextFollowAt: '2026-12-28T08:00:00.000Z',
      needsConfirmation: [],
      registryStatus: 'unverified',
      score: 80,
      grade: 'A',
      factors: [],
      dealId: null,
      version: 1,
      statusChangedAt: '2026-12-20T08:00:00.000Z',
      createdAt: '2026-12-22T08:00:00.000Z',
      updatedAt: '2026-12-22T08:00:00.000Z',
      requirementSummary: '新建产线检测需求',
      firstCallAdvice: '确认测试节拍',
      overdue: false,
    };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(':leadMetadata')) {
        return json({
          productLines: ['line_alpha'],
          region: 'cn-east',
          roles: ['crm_sales'],
          views: ['personal'],
          stages: LEAD_STAGES,
          transitions: STAGE_TRANSITIONS,
          grades: LEAD_GRADES,
          capabilities: { registryVerify: false, convertToDeal: false, dedupSources: ['leads'] },
        });
      }
      if (url.includes(':access')) return json({ roles: ['crm_sales'], productLines: ['line_alpha'], readOnly: false });
      if (url.includes(':leadList')) {
        return json({ view: 'personal', page: 1, pageSize: 50, total: 1, emptyReason: null, items: [lead] });
      }
      return json({});
    }));

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    const table = await screen.findByRole('table', { name: '销售线索列表' });
    await within(table).findByText('示例精密制造');
    expect(table.classList.contains('sw-crm-main-table')).toBe(true);
    expect(table.querySelectorAll('.sw-crm-cell-stack').length).toBeGreaterThanOrEqual(4);
    expect(table.querySelectorAll('.sw-crm-cell-primary').length).toBeGreaterThanOrEqual(4);
    expect(table.querySelectorAll('.sw-crm-cell-sub').length).toBeGreaterThanOrEqual(4);
  });

  it('applies sw-crm-main-table and dual-line cell classes on /crm/deals', async () => {
    const deal: DealRecord = {
      id: '501',
      dealCode: 'OP-20261201A',
      name: '示例二期检测线项目',
      accountId: '201',
      account: { id: '201', name: '示例声学研究院', masked: false },
      sourceLeadId: null,
      ownerId: '10',
      ownerName: '示例销售',
      department: '华东大区',
      team: '一组',
      region: 'cn-east',
      productLine: 'line_alpha',
      amount: 500_000,
      weightedAmount: 150_000,
      stage: 'solution',
      probability: 30,
      expectedEndDate: '2026-12-28T00:00:00.000Z',
      stageEnteredAt: '2026-12-10T00:00:00.000Z',
      nextAction: '安排现场评审',
      nextActionDueAt: '2026-12-25T00:00:00.000Z',
      controlLevel: 'department',
      priorityGrade: 'A',
      isKeyDeal: true,
      strategicTags: [],
      milestones: [],
      attachments: [],
      aiScore: 76,
      aiScoreFactors: [],
      requirementSummary: null,
      winLossReason: null,
      reviewSummary: null,
      contractAmount: null,
      orderNo: null,
      closedAt: null,
      version: 1,
      createdBy: '10',
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
      health: { stageWorkdays: 3, stagnant: false, closing: true },
    };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(':dealMetadata')) {
        return json({
          stages: DEAL_STAGES,
          transitions: DEAL_TRANSITIONS,
          controlLevels: CONTROL_LEVELS,
          priorityGrades: PRIORITY_GRADES,
          columns: DEAL_COLUMNS,
          settings: DEFAULT_DEAL_SETTINGS,
          productLines: ['line_alpha'],
          views: ['personal'],
          actions: ['deal.read', 'deal.write', 'deal.stage', 'deal.mark'],
        });
      }
      if (url.includes(':access')) return json({ roles: ['crm_sales'], productLines: ['line_alpha'], readOnly: false });
      if (url.includes(':listDeals')) return json({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [deal] });
      return json({});
    }));

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    await screen.findByRole('button', { name: '示例二期检测线项目' });
    const table = screen.getByRole('table');
    expect(table.classList.contains('sw-crm-main-table')).toBe(true);
    expect(table.querySelectorAll('.sw-crm-cell-stack').length).toBeGreaterThanOrEqual(4);
    expect(table.querySelectorAll('.sw-crm-cell-primary').length).toBeGreaterThanOrEqual(3);
    expect(table.querySelectorAll('.sw-crm-cell-sub').length).toBeGreaterThanOrEqual(4);
  });

  it('applies sw-crm-main-table and dual-line cell classes on /crm/pool', async () => {
    const item: PoolItem = {
      accountId: '21',
      accountCode: 'hidden-code',
      name: '上海样本声学仪器有限公司',
      grade: 'A',
      ownershipType: 'independent',
      region: '东区',
      productLine: '甲类',
      dormantDays: 200,
      lastDealMonth: '2022-01',
      dealBand: '100 万以上',
      contactCount: 3,
      reason: 'dormant_unowned',
      reasonLabel: '无负责人且长期沉睡',
      enteredAt: '2026-01-10T12:00:00Z',
      version: 4,
      claimableAt: null,
    };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(':access')) return poolJson({ roles: ['crm_sales'], readOnly: false });
      if (url.includes(':poolMetadata')) {
        return poolJson({
          quota: { holding: 3, claimedThisMonth: 2 },
          policy: DEFAULT_POOL_POLICY,
          dormantDays: 90,
          entry: { paused: false },
          actions: ['pool.read', 'pool.claim'],
          productLines: ['甲类'],
          returnReasons: Object.entries(RETURN_REASONS).map(([key, label]) => ({ key, label })),
        });
      }
      if (url.includes(':listPool')) return poolJson({ items: [item], total: 1, page: 1, pageSize: 20 });
      return poolJson({});
    }));

    render(<PoolPage onOpenBlueprint={vi.fn()} />);
    const table = await screen.findByRole('table', { name: '国内公海' });
    await within(table).findByText('上海样本声学仪器有限公司');
    expect(within(table).getByRole('button', { name: '认领跟进' }).getAttribute('data-variant')).toBe('outline');
    expect(table.classList.contains('sw-crm-main-table')).toBe(true);
    expect(table.querySelectorAll('.sw-crm-cell-stack').length).toBeGreaterThanOrEqual(2);
    expect(table.querySelectorAll('.sw-crm-cell-primary').length).toBeGreaterThanOrEqual(5);
    expect(table.querySelectorAll('.sw-crm-cell-sub').length).toBeGreaterThanOrEqual(2);
  });
});

describe('AccountContactsSection overflow menu and single-line phone', () => {
  it('keeps reveal/copy inline with nowrap phone, folds edit & mark-departed into ··· menu with confirm dialog', async () => {
    const contact = makeContact();
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const onChanged = vi.fn();

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, body });
      if (url.includes(':updateContact')) {
        return json({ contact: { ...contact, isDeparted: true, version: contact.version + 1 } });
      }
      return json({});
    }));

    render(
      <AccountContactsSection
        accountId="201"
        contacts={[contact]}
        readOnly={false}
        canEdit={true}
        onChanged={onChanged}
      />,
    );

    const card = document.querySelector('[data-contact-id="301"]') as HTMLElement;
    expect(card).toBeTruthy();

    // Phone stays single-line with nowrap class & tabular figures
    const phoneDd = within(card).getByText('138****0301');
    expect(phoneDd.classList.contains('sw-crm-nowrap')).toBe(true);
    expect(phoneDd.classList.contains('sw-crm-contact-phone')).toBe(true);

    // High-frequency actions remain directly visible; low-frequency/high-risk actions are folded
    expect(within(card).getByRole('button', { name: '查看明文' })).toBeTruthy();
    expect(within(card).getByRole('button', { name: '复制' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: '编辑' })).toBeNull();
    expect(within(card).queryByRole('button', { name: '标记离职' })).toBeNull();

    // Open ··· overflow menu and trigger 编辑
    const moreBtn = within(card).getByRole('button', { name: '更多操作 示例工程师' });
    fireEvent.keyDown(moreBtn, { key: 'Enter' });
    const menu1 = await screen.findByRole('menu');
    expect(within(menu1).getAllByRole('menuitem').map(el => el.textContent)).toEqual(['编辑', '标记离职']);
    fireEvent.click(within(menu1).getByRole('menuitem', { name: '编辑' }));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(within(card).getByLabelText('姓名')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: '取消' }));
    expect(within(card).queryByLabelText('姓名')).toBeNull();

    // Open ··· overflow menu and trigger 标记离职 -> requires confirmation before calling API
    fireEvent.keyDown(within(card).getByRole('button', { name: '更多操作 示例工程师' }), { key: 'Enter' });
    const menu2 = await screen.findByRole('menu');
    fireEvent.click(within(menu2).getByRole('menuitem', { name: '标记离职' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.getAttribute('data-slot')).toBe('confirm-danger-dialog');
    expect(calls).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: '确认标记离职' }));
    await waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    expect(calls[0].url).toContain(':updateContact');
    expect(calls[0].body).toMatchObject({
      contactId: '301',
      version: 2,
      isDeparted: true,
    });
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/已将联系人「示例工程师」标记为离职/)).toBeTruthy();
  });

  it('hides ··· overflow menu when readOnly or without edit permission', () => {
    const contact = makeContact();
    const { rerender } = render(
      <AccountContactsSection
        accountId="201"
        contacts={[contact]}
        readOnly={false}
        canEdit={false}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '查看明文' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '复制' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '更多操作 示例工程师' })).toBeNull();

    rerender(
      <AccountContactsSection
        accountId="201"
        contacts={[contact]}
        readOnly={true}
        canEdit={true}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: '查看明文' })).toBeNull();
    expect(screen.getByRole('button', { name: '复制' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '更多操作 示例工程师' })).toBeNull();
  });
});
