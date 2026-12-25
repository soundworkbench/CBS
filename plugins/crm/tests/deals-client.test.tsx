// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  CONTROL_LEVELS,
  DEAL_COLUMNS,
  DEAL_STAGES,
  DEAL_TRANSITIONS,
  DEFAULT_DEAL_SETTINGS,
  PRIORITY_GRADES,
} from '../src/shared/deal-domain';
import { DealsPage } from '../src/client/DealsPage';
import {
  computeIndustrialKpis,
  recalculateBoardOnMove,
} from '../src/client/deal-helpers';
import type {
  ContactRecord,
  CrmAccess,
  DealBlocker,
  DealBoardResponse,
  DealDetailResponse,
  DealListResponse,
  DealMetadata,
  DealRecord,
  DealTimelineResponse,
} from '../src/client/api';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeMetadata(overrides: Partial<DealMetadata> = {}): DealMetadata {
  return {
    stages: DEAL_STAGES,
    transitions: DEAL_TRANSITIONS,
    controlLevels: CONTROL_LEVELS,
    priorityGrades: PRIORITY_GRADES,
    columns: DEAL_COLUMNS,
    settings: DEFAULT_DEAL_SETTINGS,
    productLines: ['line_alpha', 'line_beta'],
    views: ['personal', 'management'],
    actions: [
      'deal.read',
      'deal.write',
      'deal.stage',
      'deal.mark',
      'deal.reopen',
      'deal.blocker',
      'deal.blocker_resolve',
      'deal.nudge',
    ],
    ...overrides,
  };
}

function makeAccess(overrides: Partial<CrmAccess> = {}): CrmAccess {
  return {
    roles: ['crm_admin', 'crm_sales'],
    productLines: ['line_alpha', 'line_beta'],
    readOnly: false,
    ...overrides,
  };
}

function makeDeal(overrides: Partial<DealRecord> = {}): DealRecord {
  return {
    id: '501',
    dealCode: 'OP-20261201A',
    name: '华科声学二期检测线项目',
    accountId: '201',
    account: { id: '201', name: '华科声学研究院', masked: false },
    sourceLeadId: null,
    ownerId: '10',
    ownerName: '陈明',
    department: '华东大区',
    team: '工业一组',
    region: 'cn-east',
    productLine: 'line_alpha',
    amount: 500_000,
    weightedAmount: 150_000,
    stage: 'solution',
    probability: 30,
    expectedEndDate: '2026-12-28T00:00:00.000Z',
    stageEnteredAt: '2026-12-10T00:00:00.000Z',
    nextAction: '安排客户技术总监现场评审',
    nextActionDueAt: '2026-12-25T00:00:00.000Z',
    controlLevel: 'department',
    priorityGrade: 'A',
    isKeyDeal: true,
    strategicTags: ['工业标杆'],
    milestones: DEFAULT_DEAL_SETTINGS.playbook.steps.map((step, idx) => ({
      key: step.key,
      label: step.label,
      done: idx < 2,
      doneAt: idx < 2 ? '2026-12-12T00:00:00.000Z' : null,
      note: idx === 0 ? '资料已齐' : null,
    })),
    attachments: [],
    aiScore: 76,
    aiScoreFactors: [
      { key: 'stage', label: '阶段进展', weight: 30, points: 9, reason: '当前阶段成交概率 30%' },
      { key: 'amount', label: '金额规模', weight: 15, points: 10, reason: '部门级金额' },
      { key: 'milestones', label: '推进步骤', weight: 20, points: 7, reason: '已完成 2/6 步' },
      { key: 'next', label: '下一步计划', weight: 15, points: 15, reason: '已约定下一步及时间' },
      { key: 'items', label: '产品明细', weight: 10, points: 10, reason: '已补充意向产品' },
      { key: 'contacts', label: '关键联系人', weight: 10, points: 10, reason: '已关联客户联系人' },
    ],
    requirementSummary: '多通道工业声学在线检测系统',
    winLossReason: null,
    reviewSummary: null,
    contractAmount: null,
    orderNo: null,
    closedAt: null,
    version: 3,
    createdBy: '10',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    starred: false,
    health: { stageWorkdays: 8, stagnant: false, closing: true },
    openBlockerCount: 1,
    ...overrides,
  };
}

function makeContact(overrides: Partial<ContactRecord> = {}): ContactRecord {
  return {
    id: '301',
    accountId: '201',
    name: '赵工',
    title: '研发总监',
    department: '技术部',
    decisionRole: '技术评估',
    phoneMasked: '138****0301',
    emailMasked: 'z***@example.com',
    imHandleMasked: 'z***',
    reportsToContactId: null,
    isDeparted: false,
    linkedDealIds: ['501'],
    version: 1,
    createdBy: '10',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeBlocker(overrides: Partial<DealBlocker> = {}): DealBlocker {
  return {
    id: '801',
    dealId: '501',
    title: '非标探头防爆认证确认',
    description: '需研发部确认防爆等级',
    targetDepartment: '研发部',
    assigneeId: '42',
    dueDate: '2026-12-18T00:00:00.000Z',
    priority: 'high',
    status: 'open',
    resolution: null,
    resolvedBy: null,
    resolvedAt: null,
    nudgedAt: null,
    nudgedBy: null,
    version: 1,
    createdBy: '10',
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    pastDue: true,
    ...overrides,
  };
}

function makeBoard(deals: DealRecord[]): DealBoardResponse {
  return {
    view: 'personal',
    stages: DEAL_STAGES.map(({ key, label }) => {
      const colDeals = deals.filter(d => d.stage === key);
      return {
        key,
        label,
        probability: DEFAULT_DEAL_SETTINGS.stageProbabilities[key],
        transitions: DEAL_TRANSITIONS[key],
        count: colDeals.length,
        amount: colDeals.reduce((s, d) => s + d.amount, 0),
        weightedAmount: colDeals.reduce((s, d) => s + d.weightedAmount, 0),
        items: colDeals,
      };
    }),
  };
}

describe('DealsPage client workbench', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    Element.prototype.scrollIntoView ??= vi.fn();
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => {};
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.history.replaceState({}, '', '/');
  });

  it('renders minimal 5-column table, toggles personal star, shows AI factors, and rolls back on 409 version conflict', async () => {
    const deal1 = makeDeal();
    const deal2 = makeDeal({
      id: '502',
      dealCode: 'OP-20261202B',
      name: '星辰精密产线改造',
      amount: 200_000,
      weightedAmount: 20_000,
      stage: 'discovery',
      probability: 10,
      milestones: [],
      aiScore: 52,
      starred: true,
      openBlockerCount: 0,
    });

    const starPayloads: unknown[] = [];
    let advanceAttempts = 0;

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        const res: DealListResponse = { view: 'personal', page: 1, pageSize: 50, total: 2, items: [deal1, deal2] };
        return jsonResponse(res);
      }
      if (url.includes('crmWorkbench:starDeal')) {
        starPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        return jsonResponse({ dealId: '501', starred: true });
      }
      if (url.includes('crmWorkbench:advanceDeal')) {
        advanceAttempts += 1;
        return jsonResponse({ errors: [{ message: 'VERSION_CONFLICT' }] }, 409);
      }
      return jsonResponse({});
    });

    const onOpenBlueprint = vi.fn();
    render(<DealsPage onOpenBlueprint={onOpenBlueprint} />);

    // Wait for 5-column table to render
    await waitFor(() => {
      expect(screen.getByText('华科声学二期检测线项目')).toBeTruthy();
    });

    const headers = screen.getAllByRole('columnheader');
    expect(headers).toHaveLength(5);

    // Blueprint button works
    fireEvent.click(screen.getByRole('button', { name: '系统蓝图' }));
    expect(onOpenBlueprint).toHaveBeenCalledTimes(1);

    // Personal star toggle calls starDeal
    const starBtn = screen.getByRole('button', { name: '收藏 华科声学二期检测线项目' });
    fireEvent.click(starBtn);
    await waitFor(() => {
      expect(starPayloads).toEqual([{ dealId: '501', starred: true }]);
    });

    // AI score trigger shows explainable factors on focus
    const aiTrigger = screen.getByRole('button', { name: '华科声学二期检测线项目 AI 分 76' });
    fireEvent.focus(aiTrigger);
    await waitFor(() => {
      expect(screen.getByText(/AI 赢单评估：76 分/)).toBeTruthy();
      expect(screen.getByText(/阶段进展/)).toBeTruthy();
    });

    // InlineStatusSelect stage change hitting 409 VERSION_CONFLICT rolls back automatically
    const stageTrigger = screen.getByRole('button', { name: '切换 华科声学二期检测线项目 阶段' });
    fireEvent.keyDown(stageTrigger, { key: 'Enter' });
    const quoteOption = await screen.findByRole('menuitemradio', { name: '报价' });
    fireEvent.click(quoteOption);

    await waitFor(() => {
      expect(advanceAttempts).toBe(1);
      expect(screen.getByText(/已自动回滚/)).toBeTruthy();
    });
    // Rolled back to original stage '方案技术'
    expect(stageTrigger.textContent).toContain('方案技术');
  });

  it('recalculates Kanban board column totals immediately on move and toggles Won column collapse', async () => {
    const deal1 = makeDeal({ id: '501', stage: 'solution', amount: 500_000, weightedAmount: 150_000 });
    const wonDeal = makeDeal({
      id: '503',
      dealCode: 'OP-20261203W',
      name: '已签年度框架项目',
      stage: 'won',
      probability: 100,
      amount: 800_000,
      weightedAmount: 800_000,
    });

    const boardData = makeBoard([deal1, wonDeal]);
    // Pure helper check: instant recalculation
    const moved = recalculateBoardOnMove(boardData.stages, deal1, 'quote', DEFAULT_DEAL_SETTINGS);
    expect(moved.find(c => c.key === 'solution')?.count).toBe(0);
    expect(moved.find(c => c.key === 'solution')?.amount).toBe(0);
    expect(moved.find(c => c.key === 'quote')?.count).toBe(1);
    expect(moved.find(c => c.key === 'quote')?.amount).toBe(500_000);
    expect(moved.find(c => c.key === 'quote')?.weightedAmount).toBe(250_000);

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 2, items: [deal1, wonDeal] });
      }
      if (url.includes('crmWorkbench:dealBoard')) return jsonResponse(boardData);
      if (url.includes('crmWorkbench:advanceDeal')) {
        return jsonResponse({
          deal: { ...deal1, stage: 'quote', probability: 50, weightedAmount: 250_000, version: 4 },
        });
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('华科声学二期检测线项目')).toBeTruthy());

    // Switch to board view
    fireEvent.click(screen.getByRole('tab', { name: '分阶段看板' }));
    await waitFor(() => {
      expect(screen.getByTestId('deal-board-view')).toBeTruthy();
    });

    const boardView = screen.getByTestId('deal-board-view');
    // No tutorial copy on board header
    expect(within(boardView).queryByText(/按阶段展示预计总额/)).toBeNull();
    // No duplicate 停留天数 field in card
    expect(within(boardView).queryByText('停留天数')).toBeNull();

    // Won column is collapsed by default
    expect(screen.queryByText('已签年度框架项目')).toBeNull();
    const expandWonBtn = screen.getByRole('button', { name: /展开已赢单 · 100%/ });
    expect(expandWonBtn.getAttribute('aria-expanded')).toBe('false');

    // Expand Won column
    fireEvent.click(expandWonBtn);
    expect(screen.getByText('已签年度框架项目')).toBeTruthy();

    // Collapse Won column back
    fireEvent.click(screen.getByRole('button', { name: '收起已赢单 · 100%' }));
    expect(screen.queryByText('已签年度框架项目')).toBeNull();
    expect(screen.getByRole('button', { name: /展开已赢单 · 100%/ })).toBeTruthy();

    // Advance deal via single card button (no duplicate 移至下一阶段 button)
    expect(screen.queryByRole('button', { name: /移至下一阶段/ })).toBeNull();
    const advanceButtons = screen.getAllByRole('button', { name: '推进至下一阶段' });
    expect(advanceButtons).toHaveLength(1);
    fireEvent.click(advanceButtons[0]);
    await waitFor(() => {
      expect(screen.getByText(/推进至「报价」/)).toBeTruthy();
    });
  });

  it('renders Industrial 6-step view with >30w milestones, missing-node backfill, and inline milestone update', async () => {
    const largeWithNodes = makeDeal({ id: '501', amount: 600_000 });
    const largeMissingNodes = makeDeal({
      id: '504',
      dealCode: 'OP-20261204M',
      name: '东海能源大单漏建节点',
      amount: 450_000,
      milestones: [],
      stage: 'solution',
    });

    const kpis = computeIndustrialKpis([largeWithNodes, largeMissingNodes], DEFAULT_DEAL_SETTINGS);
    expect(kpis.openLargeTotalAmount).toBe(1_050_000);
    expect(kpis.missingNodeCount).toBe(1);

    let backfilled = false;
    let milestoneUpdated = false;

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({
          view: 'personal',
          page: 1,
          pageSize: 50,
          total: 2,
          items: [largeWithNodes, largeMissingNodes],
        });
      }
      if (url.includes('crmWorkbench:updateDeal')) {
        backfilled = true;
        return jsonResponse({
          deal: {
            ...largeMissingNodes,
            version: 4,
            milestones: DEFAULT_DEAL_SETTINGS.playbook.steps.map(s => ({
              key: s.key,
              label: s.label,
              done: false,
              doneAt: null,
              note: null,
            })),
          },
        });
      }
      if (url.includes('crmWorkbench:updateMilestone')) {
        milestoneUpdated = true;
        return jsonResponse({
          deal: {
            ...largeWithNodes,
            version: 4,
            milestones: largeWithNodes.milestones.map(m =>
              m.key === 'market' ? { ...m, done: true, doneAt: '2026-12-23T00:00:00.000Z' } : m,
            ),
          },
        });
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('华科声学二期检测线项目')).toBeTruthy());

    fireEvent.click(screen.getByRole('tab', { name: '工业六步' }));
    await waitFor(() => {
      expect(screen.getByTestId('deal-industrial-view')).toBeTruthy();
      expect(screen.getByText('在途工业大单总额')).toBeTruthy();
      expect(screen.getByRole('button', { name: '补建节点' })).toBeTruthy();
    });

    // Backfill missing nodes
    fireEvent.click(screen.getByRole('button', { name: '补建节点' }));
    await waitFor(() => {
      expect(backfilled).toBe(true);
    });

    // Click milestone node #3 (市场) and mark complete
    const marketBtn = screen.getByRole('button', {
      name: /华科声学二期检测线项目 节点 3 市场/,
    });
    fireEvent.click(marketBtn);
    const markDoneBtn = await screen.findByRole('button', { name: '标记已完成' });
    fireEvent.click(markDoneBtn);
    await waitFor(() => {
      expect(milestoneUpdated).toBe(true);
    });
  });

  it('supports 720px DetailDrawer ↑/↓ switching, dirty-form guard, blocker creation, and 429 nudge warning', async () => {
    const deal1 = makeDeal({ id: '501', dealCode: 'OP-20261201A', name: '华科声学二期检测线项目' });
    const deal2 = makeDeal({ id: '502', dealCode: 'OP-20261202B', name: '星辰精密产线改造' });
    const blocker = makeBlocker({ id: '801', dealId: '501', pastDue: true });
    let blockerCreated = false;

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 2, items: [deal1, deal2] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        const isSecond = url.includes('dealId=502');
        const detail: DealDetailResponse = {
          deal: isSecond ? deal2 : deal1,
          transitions: DEAL_TRANSITIONS[(isSecond ? deal2 : deal1).stage],
          items: [],
          itemsTotal: 0,
          contacts: [makeContact()],
          blockers: isSecond ? [] : [blocker],
        };
        return jsonResponse(detail);
      }
      if (url.includes('crmWorkbench:timeline')) {
        const tl: DealTimelineResponse = { accountId: '201', dealId: '501', items: [] };
        return jsonResponse(tl);
      }
      if (url.includes('crmWorkbench:listContacts')) {
        return jsonResponse({ accountId: '201', total: 1, items: [makeContact()] });
      }
      if (url.includes('crmWorkbench:createBlocker')) {
        blockerCreated = true;
        return jsonResponse({ blocker: makeBlocker({ id: '802', title: '新卡点' }), replayed: false, notice: { status: 'sent' } });
      }
      if (url.includes('crmWorkbench:nudgeBlocker')) {
        return jsonResponse({ errors: [{ message: 'NUDGE_LIMIT' }] }, 429);
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('华科声学二期检测线项目')).toBeTruthy());

    // Open drawer by clicking row
    fireEvent.click(screen.getAllByText('华科声学研究院 · 陈明')[0]);
    await waitFor(() => {
      expect(screen.getByText('OP-20261201A')).toBeTruthy();
      expect(screen.getByText('非标探头防爆认证确认')).toBeTruthy();
    });

    // Nudge blocker hitting 429 shows clear 24h warning
    fireEvent.click(screen.getByRole('button', { name: '催办' }));
    await waitFor(() => {
      expect(screen.getByText('24 小时内已催办过该卡点，请稍后再试')).toBeTruthy();
    });

    // Create a new blocker
    fireEvent.click(screen.getByRole('button', { name: '+ 发起卡点' }));
    fireEvent.change(screen.getByLabelText('卡点标题'), { target: { value: '交付周期评审' } });
    fireEvent.change(screen.getByLabelText('处理人编号'), { target: { value: '55' } });
    fireEvent.change(screen.getByLabelText('约定解决日期'), { target: { value: '2026-12-30' } });
    fireEvent.click(screen.getByRole('button', { name: '提交卡点' }));
    await waitFor(() => {
      expect(blockerCreated).toBe(true);
      expect(screen.queryByLabelText('卡点标题')).toBeNull();
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Keyboard ArrowDown switches to second deal
    const drawer = screen.getByRole('dialog');
    drawer.focus();
    fireEvent.keyDown(drawer, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(screen.getByText('OP-20261202B')).toBeTruthy();
    });

    // Make form dirty, then attempt to close -> dirty confirm dialog intercepts
    const nextActionInput = screen.getByLabelText('编辑下一步行动');
    fireEvent.change(nextActionInput, { target: { value: '已修改未保存的行动' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => {
      expect(screen.getByText('放弃未保存的更改？')).toBeTruthy();
    });
  });

  it('locks closed deals and supports special reopen via reopenDeal', async () => {
    const closedDeal = makeDeal({
      id: '509',
      dealCode: 'OP-20261209W',
      name: '已赢单锁定项目',
      stage: 'won',
      probability: 100,
      amount: 900_000,
      weightedAmount: 900_000,
      winLossReason: '技术领先',
      contractAmount: 880_000,
      orderNo: 'SO-2026-099',
    });

    let reopenPayload: unknown = null;

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [closedDeal] });
      }
      if (url.includes('crmWorkbench:reopenDeal')) {
        reopenPayload = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse({
          deal: { ...closedDeal, stage: 'negotiation', probability: 70, version: 4 },
        });
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('已赢单锁定项目')).toBeTruthy());

    // Terminal stage does not render InlineStatusSelect trigger, instead shows 特批重启
    expect(screen.queryByRole('button', { name: '切换 已赢单锁定项目 阶段' })).toBeNull();
    const reopenBtn = screen.getByRole('button', { name: '特批重启' });
    fireEvent.click(reopenBtn);

    const dialog = await screen.findByRole('dialog', { name: '特批重启商机' });
    fireEvent.change(within(dialog).getByLabelText('特批重启原因'), {
      target: { value: '客户变更二期增购条款' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '确认特批重启' }));

    await waitFor(() => {
      expect(reopenPayload).toEqual({
        dealId: '509',
        version: 3,
        toStage: 'negotiation',
        reason: '客户变更二期增购条款',
      });
    });
  });

  it('defaults AI score factors to collapsed in full detail and never leaks raw user IDs', async () => {
    const unnamedDeal = makeDeal({
      id: '510',
      dealCode: 'OP-20261210X',
      name: '示例商机详览项目',
      ownerId: '990941',
      ownerName: null,
      aiScore: 78,
      aiScoreFactors: [
        { key: 'stage', label: '阶段推进', points: 20, weight: 20, reason: '处于方案阶段' },
        { key: 'amount', label: '预算清晰', points: 10, weight: 10, reason: '预算已明确' },
        { key: 'contact', label: '关键联系人', points: 3, weight: 30, reason: '待补充决策人' },
        { key: 'activity', label: '跟进频率', points: 15, weight: 15, reason: '本周有更新' },
        { key: 'blocker', label: '卡点健康', points: 20, weight: 15, reason: '无超期卡点' },
        { key: 'timeline', label: '周期匹配', points: 10, weight: 10, reason: '预计本季签约' },
      ],
    });

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [unnamedDeal] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        return jsonResponse({
          deal: unnamedDeal,
          transitions: ['quote', 'lost'],
          items: [],
          itemsTotal: 0,
          contacts: [],
          blockers: [
            {
              id: 'b-1',
              dealId: '510',
              title: '示例卡点',
              description: null,
              targetDepartment: '技术支持部',
              assigneeId: '990942',
              assigneeName: null,
              dueDate: '2026-12-30T00:00:00.000Z',
              priority: 'medium',
              status: 'open',
              resolution: null,
              resolvedBy: null,
              resolvedAt: null,
              nudgedAt: null,
              nudgedBy: null,
              version: 1,
              createdBy: '990941',
              createdAt: '2026-12-20T00:00:00.000Z',
              updatedAt: '2026-12-20T00:00:00.000Z',
              pastDue: false,
            },
          ],
        });
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({
          accountId: '201',
          dealId: '510',
          items: [
            {
              eventKey: 'evt-1',
              source: 'deal',
              kind: 'create',
              dealId: '510',
              actorId: '990941',
              actorName: null,
              at: '2026-12-20T00:00:00.000Z',
              note: null,
            },
          ],
        });
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    const nameBtn = await screen.findByRole('button', { name: '示例商机详览项目' });
    expect(document.body.textContent).not.toMatch(/负责人 #|成员 #|处理人 #/);

    fireEvent.click(nameBtn);
    const fullDetail = await screen.findByTestId('deal-full-detail');
    expect(fullDetail.textContent).not.toMatch(/负责人 #|成员 #|处理人 #/);

    // AI score factors collapsed by default with title + score badge
    const factorsBox = within(fullDetail).getByTestId('deal-ai-factors');
    const toggleBtn = within(factorsBox).getByRole('button', { name: /AI 评分因子/ });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(within(factorsBox).getByText('78 分')).toBeTruthy();
    expect(within(factorsBox).queryByText('3/30')).toBeNull();

    // Expand to reveal all 6 factors with non-wrapping score class
    fireEvent.click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    const scoreNode = within(factorsBox).getByText('3/30');
    expect(scoreNode.className).toContain('sw-crm-factor-score');
    expect(within(factorsBox).getAllByRole('listitem')).toHaveLength(6);

    // Timeline renders single semantic badge (商机动态) without duplicate 动态 badge
    const timeline = within(fullDetail).getByRole('list', { name: '商机共享时间轴' });
    expect(within(timeline).getByText('商机动态')).toBeTruthy();
    expect(within(timeline).queryByText('动态')).toBeNull();
  });

  it('applies P2 subtraction polish: no list/grid toggle, clear filter labels, clean empty cells, account link, sidebar quick-add, and empty contact fields hidden', async () => {
    const emptyFieldsDeal = makeDeal({
      id: '520',
      dealCode: 'OP-20261220Z',
      name: '示例精简商机项目',
      accountId: '201',
      account: { id: '201', name: '示例制造客户甲', masked: false },
      nextAction: null,
      nextActionDueAt: null,
      expectedEndDate: null,
      health: { stageWorkdays: 5, stagnant: false, closing: false },
      openBlockerCount: 0,
    });

    const sparseContact = makeContact({
      id: '320',
      name: '示例联系人甲',
      title: null,
      phoneMasked: '139****0000',
      imHandleMasked: null,
      emailMasked: null,
    });

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [emptyFieldsDeal] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        return jsonResponse({
          deal: emptyFieldsDeal,
          transitions: ['quote', 'lost'],
          items: [],
          itemsTotal: 0,
          contacts: [sparseContact],
          blockers: [],
        });
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({ accountId: '201', dealId: '520', items: [] });
      }
      if (url.includes('crmWorkbench:listContacts')) {
        return jsonResponse({ accountId: '201', total: 1, items: [sparseContact] });
      }
      return jsonResponse({});
    });

    const onOpenAccount = vi.fn();
    render(<DealsPage onOpenBlueprint={vi.fn()} onOpenAccount={onOpenAccount} />);
    const nameBtn = await screen.findByRole('button', { name: '示例精简商机项目' });

    // 1. No isolated list/grid view toggle below toolbar
    expect(screen.queryByRole('button', { name: '列表视图' })).toBeNull();
    expect(screen.queryByRole('button', { name: '卡片视图' })).toBeNull();

    // 2. Distinct filter labels: 管控级别 & 重点标注 (never 全部级别 / 全部分级)
    expect(screen.getByText('管控级别')).toBeTruthy();
    expect(screen.getByText('重点标注')).toBeTruthy();
    expect(screen.queryByText('全部级别')).toBeNull();
    expect(screen.queryByText('全部分级')).toBeNull();

    // 6. Clean single-line empty placeholders in table
    expect(screen.getByText('待补充下一步')).toBeTruthy();
    expect(screen.queryByText('未定到期日')).toBeNull();
    expect(screen.getByText('停 5 天')).toBeTruthy();
    expect(screen.queryByText(/预计 未定/)).toBeNull();

    // 5. Open full detail -> account click-through + quick actions + hidden empty contact fields
    fireEvent.click(nameBtn);
    const fullDetail = await screen.findByTestId('deal-full-detail');

    const accountLink = within(fullDetail).getByRole('link', { name: '示例制造客户甲' });
    expect(accountLink.getAttribute('href')).toBe('/crm/accounts/201');
    fireEvent.click(accountLink);
    expect(onOpenAccount).toHaveBeenCalledWith('/crm/accounts/201');

    // Right sidebar + 新建卡点 switches to blockers tab & opens blocker form
    fireEvent.click(within(fullDetail).getByRole('button', { name: '+ 新建卡点' }));
    const blockerInput = await within(fullDetail).findByLabelText('卡点标题');
    expect(blockerInput).toBeTruthy();

    // Right sidebar + 添加联系人 expands inline contact form and hides empty contact fields
    fireEvent.click(within(fullDetail).getByRole('button', { name: '+ 添加联系人' }));
    const contactInput = await within(fullDetail).findByLabelText('联系人姓名');
    expect(contactInput).toBeTruthy();
    const contactCard = within(fullDetail).getByText('139****0000').closest('.sw-crm-contact-card') as HTMLElement;
    expect(contactCard).toBeTruthy();
    expect(within(contactCard).getByText('手机')).toBeTruthy();
    expect(within(contactCard).getByText('139****0000')).toBeTruthy();
    expect(within(contactCard).queryByText('IM')).toBeNull();
    expect(within(contactCard).queryByText('邮箱')).toBeNull();
    expect(within(contactCard).queryByText('—')).toBeNull();
  });

  it('aligns /crm/deals/:id with CBS v2 3-column layout, suppresses RecordFocusBanner when risk-free, supports rightCollapsible, independent star/key/grade, and preserves draft on 409 conflict', async () => {
    window.history.replaceState({}, '', '/crm/deals/531');
    const safeDeal = makeDeal({
      id: '531',
      dealCode: 'OP-20261231S',
      name: '示例无风险三栏商机',
      accountId: '201',
      account: { id: '201', name: '示例签约客户甲', masked: false },
      terminalAccount: { id: '209', name: '示例代采终端乙', masked: false },
      amount: 300_000,
      weightedAmount: 90_000,
      stage: 'solution',
      probability: 30,
      expectedEndDate: '2027-06-30T00:00:00.000Z',
      stageEnteredAt: '2026-12-22T00:00:00.000Z',
      nextAction: '确认现场勘察时间',
      nextActionDueAt: '2027-01-15T00:00:00.000Z',
      controlLevel: 'department',
      priorityGrade: 'B',
      isKeyDeal: false,
      starred: false,
      milestones: [],
      health: { stageWorkdays: 3, stagnant: false, closing: false },
      openBlockerCount: 0,
    });

    const starCalls: unknown[] = [];
    const markCalls: unknown[] = [];
    let updateAttempts = 0;

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [safeDeal] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        return jsonResponse({
          deal: safeDeal,
          transitions: DEAL_TRANSITIONS.solution,
          items: [],
          itemsTotal: 0,
          contacts: [makeContact({ id: '331', name: '示例联系人丙' })],
          blockers: [],
        });
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({ accountId: '201', dealId: '531', items: [] });
      }
      if (url.includes('crmWorkbench:getAccount')) {
        return jsonResponse({ account: null, parent: null, collaborators: [], partners: [] });
      }
      if (url.includes('crmWorkbench:starDeal')) {
        starCalls.push(body);
        return jsonResponse({ dealId: '531', starred: true });
      }
      if (url.includes('crmWorkbench:markDeal')) {
        markCalls.push(body);
        return jsonResponse({
          deal: {
            ...safeDeal,
            ...(body.isKeyDeal !== undefined ? { isKeyDeal: body.isKeyDeal } : {}),
            ...(body.priorityGrade !== undefined ? { priorityGrade: body.priorityGrade } : {}),
            version: safeDeal.version + markCalls.length,
          },
        });
      }
      if (url.includes('crmWorkbench:updateDeal')) {
        updateAttempts += 1;
        return jsonResponse({ errors: [{ message: 'VERSION_CONFLICT' }] }, 409);
      }
      return jsonResponse({});
    });

    const onOpenAccount = vi.fn();
    render(<DealsPage onOpenBlueprint={vi.fn()} onOpenAccount={onOpenAccount} />);

    const fullDetail = await screen.findByTestId('deal-full-detail');
    expect(fullDetail.querySelector('[data-slot="record-detail-layout"]')).toBeTruthy();
    expect(fullDetail.querySelector('[data-slot="record-mini-metrics"]')).toBeTruthy();
    expect(fullDetail.querySelector('[data-slot="record-detail-stepper"]')).toBeTruthy();

    // No risk -> RecordFocusBanner must NOT render
    expect(fullDetail.querySelector('[data-slot="record-focus-banner"]')).toBeNull();

    // Signing account & proxy terminal links navigate to respective /crm/accounts/:id
    const terminalLink = within(fullDetail).getByRole('link', { name: '示例代采终端乙' });
    expect(terminalLink.getAttribute('href')).toBe('/crm/accounts/209');
    fireEvent.click(terminalLink);
    expect(onOpenAccount).toHaveBeenCalledWith('/crm/accounts/209');

    // Three standard tabs exist
    expect(within(fullDetail).getByRole('tab', { name: /时间轴/ })).toBeTruthy();
    expect(within(fullDetail).getByRole('tab', { name: /报价明细/ })).toBeTruthy();
    expect(within(fullDetail).getByRole('tab', { name: /跨部门卡点/ })).toBeTruthy();

    // Right column collapsible toggle works
    const collapseBtn = within(fullDetail).getByRole('button', { name: '收起关联记录' });
    fireEvent.click(collapseBtn);
    expect(within(fullDetail).getByRole('button', { name: '展开关联记录' })).toBeTruthy();

    // Personal star & team key deal save independently
    fireEvent.click(within(fullDetail).getByRole('button', { name: '个人标星' }));
    await waitFor(() => expect(starCalls).toEqual([{ dealId: '531', starred: true }]));

    fireEvent.click(within(fullDetail).getByRole('button', { name: '标为重点' }));
    await waitFor(() => expect(markCalls).toHaveLength(1));
    expect(markCalls[0]).toMatchObject({ dealId: '531', isKeyDeal: true });
    expect(markCalls[0]).not.toHaveProperty('priorityGrade');

    // Inline property edit hitting 409 preserves draft and offers refresh
    fireEvent.click(within(fullDetail).getByRole('button', { name: '编辑属性' }));
    const nextActionField = within(fullDetail).getByLabelText('编辑下一步') as HTMLInputElement;
    fireEvent.change(nextActionField, { target: { value: '保留草稿等待刷新' } });
    fireEvent.click(within(fullDetail).getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(updateAttempts).toBe(1);
      expect(within(fullDetail).getByText(/409 版本冲突/)).toBeTruthy();
      expect(within(fullDetail).getByRole('button', { name: '刷新最新数据' })).toBeTruthy();
    });
    expect((within(fullDetail).getByLabelText('编辑下一步') as HTMLInputElement).value).toBe('保留草稿等待刷新');

    // 300,000 exact amount exempts industrial 6-step
    fireEvent.click(within(fullDetail).getByRole('tab', { name: /报价明细/ }));
    expect(within(fullDetail).getByText(/≤ 30 万免填/)).toBeTruthy();
  });

  it('validates quote items before entering quote stage, records progress without stage mutation, resolves/nudges overdue blockers, and reveals audited contacts', async () => {
    window.history.replaceState({}, '', '/crm/deals/532');
    const deal = makeDeal({
      id: '532',
      dealCode: 'OP-20261232Q',
      name: '示例大单推进商机',
      amount: 600_000,
      weightedAmount: 180_000,
      stage: 'solution',
      probability: 30,
      expectedEndDate: '2027-06-30T00:00:00.000Z',
      stageEnteredAt: '2026-12-22T00:00:00.000Z',
      health: { stageWorkdays: 4, stagnant: false, closing: false },
      openBlockerCount: 2,
    });
    const overdueBlocker = makeBlocker({
      id: '831',
      dealId: '532',
      title: '超期结构评审卡点',
      pastDue: true,
      status: 'open',
    });
    const normalBlocker = makeBlocker({
      id: '832',
      dealId: '532',
      title: '未超期方案确认卡点',
      pastDue: false,
      status: 'open',
      dueDate: '2027-02-01T00:00:00.000Z',
    });
    const contact = makeContact({ id: '332', name: '示例总工' });
    const dynamicPhone = ['138', '0013', '8332'].join('');
    const dynamicEmail = ['chief', 'example.com'].join('@');

    let advanceCalled = false;
    let noteAdded = false;
    let resolvedPayload: unknown = null;
    let nudgeCount = 0;

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [deal] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        return jsonResponse({
          deal,
          transitions: DEAL_TRANSITIONS.solution,
          items: [],
          itemsTotal: 0,
          contacts: [contact],
          blockers: [overdueBlocker, normalBlocker],
        });
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({ accountId: '201', dealId: '532', items: [] });
      }
      if (url.includes('crmWorkbench:getAccount')) {
        return jsonResponse({ account: null, parent: null, collaborators: [], partners: [] });
      }
      if (url.includes('crmWorkbench:advanceDeal')) {
        advanceCalled = true;
        return jsonResponse({ deal });
      }
      if (url.includes('crmWorkbench:addTimelineNote')) {
        noteAdded = true;
        return jsonResponse({ accountId: '201', eventKey: body.eventKey, replayed: false });
      }
      if (url.includes('crmWorkbench:nudgeBlocker')) {
        nudgeCount += 1;
        if (nudgeCount === 1) {
          return jsonResponse({
            blocker: overdueBlocker,
            notice: { status: 'deferred', deliverAt: '2026-12-26T01:05:00.000Z' },
          });
        }
        return jsonResponse({ errors: [{ message: 'NUDGE_LIMIT' }] }, 429);
      }
      if (url.includes('crmWorkbench:resolveBlocker')) {
        resolvedPayload = body;
        return jsonResponse({
          blocker: { ...normalBlocker, status: 'resolved', resolution: body.resolution },
          notice: { status: 'sent' },
        });
      }
      if (url.includes('crmWorkbench:revealContact')) {
        return jsonResponse({
          contactId: '332',
          phone: dynamicPhone,
          email: dynamicEmail,
          imHandle: null,
        });
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    const fullDetail = await screen.findByTestId('deal-full-detail');

    // Focus banner renders because of active blockers
    expect(fullDetail.querySelector('[data-slot="record-focus-banner"]')).toBeTruthy();

    // Clicking quote step when items empty blocks transition and jumps to 报价明细 tab
    const stepper = fullDetail.querySelector('[data-slot="record-detail-stepper"]') as HTMLElement;
    fireEvent.click(within(stepper).getByRole('button', { name: /报价/ }));
    await waitFor(() => {
      expect(within(fullDetail).getByText(/请先在报价明细中补充产品型号与有效金额/)).toBeTruthy();
    });
    expect(advanceCalled).toBe(false);
    expect(fullDetail.querySelector('[data-slot="deal-quote-tab"]')).toBeTruthy();

    // Progress composer submits note without changing stage
    const submitProgressBtn = within(fullDetail).getByRole('button', { name: '记入时间轴' });
    expect((submitProgressBtn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(fullDetail).getByLabelText('录入推进记录'), {
      target: { value: '客户技术团队已确认声学通道数要求' },
    });
    expect((submitProgressBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submitProgressBtn);
    await waitFor(() => {
      expect(noteAdded).toBe(true);
      expect((within(fullDetail).getByLabelText('录入推进记录') as HTMLTextAreaElement).value).toBe('');
    });
    expect(advanceCalled).toBe(false);

    // Switch to 跨部门卡点 tab: only overdue blocker shows 私催; non-overdue hides 私催
    fireEvent.click(within(fullDetail).getByRole('tab', { name: /跨部门卡点/ }));
    const overdueCard = fullDetail.querySelector('[data-blocker-id="831"]') as HTMLElement;
    const normalCard = fullDetail.querySelector('[data-blocker-id="832"]') as HTMLElement;
    expect(within(overdueCard).getByRole('button', { name: '私催' })).toBeTruthy();
    expect(within(normalCard).queryByRole('button', { name: '私催' })).toBeNull();

    // First nudge returns quiet-hours deferred notice (21:00-09:00 -> 09:05)
    fireEvent.click(within(overdueCard).getByRole('button', { name: '私催' }));
    await waitFor(() => {
      expect(within(fullDetail).getByText(/21:00–09:00 静默时段/)).toBeTruthy();
    });

    // Resolve blocker with resolution conclusion
    fireEvent.click(within(normalCard).getByRole('button', { name: '填写结论解决' }));
    fireEvent.change(within(normalCard).getByLabelText('卡点解决结论'), {
      target: { value: '研发已给出标准接口图纸' },
    });
    fireEvent.click(within(normalCard).getByRole('button', { name: '确认解决' }));
    await waitFor(() => {
      expect(resolvedPayload).toEqual({
        blockerId: '832',
        version: 1,
        resolution: '研发已给出标准接口图纸',
      });
    });

    // Right column contact reveal shows plaintext phone with nowrap class
    const contactCard = fullDetail.querySelector('[data-contact-id="332"]') as HTMLElement;
    fireEvent.click(within(contactCard).getByRole('button', { name: '查看明文' }));
    await waitFor(() => {
      const phoneEl = within(contactCard).getByText(dynamicPhone);
      expect(phoneEl.classList.contains('sw-crm-nowrap')).toBe(true);
    });
  });

  it('enforces strict read-only projection for crm_global_viewer on /crm/deals/:id with zero write controls and zero PII reveal', async () => {
    window.history.replaceState({}, '', '/crm/deals/533');
    const deal = makeDeal({
      id: '533',
      dealCode: 'OP-20261233V',
      name: '示例全局只读商机',
      expectedEndDate: '2027-06-30T00:00:00.000Z',
      stageEnteredAt: '2026-12-22T00:00:00.000Z',
      health: { stageWorkdays: 2, stagnant: false, closing: false },
      openBlockerCount: 1,
    });
    const postCalls: string[] = [];

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') postCalls.push(url);
      if (url.includes('crmWorkbench:dealMetadata')) {
        return jsonResponse(makeMetadata({ actions: ['deal.read'] }));
      }
      if (url.includes('crmWorkbench:access')) {
        return jsonResponse(makeAccess({ roles: ['crm_global_viewer'], readOnly: true, actions: ['deal.read'] }));
      }
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'management', page: 1, pageSize: 50, total: 1, items: [deal] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        return jsonResponse({
          deal,
          transitions: DEAL_TRANSITIONS.solution,
          items: [],
          itemsTotal: 0,
          contacts: [makeContact({ id: '333', name: '示例脱敏联系人' })],
          blockers: [makeBlocker({ id: '833', dealId: '533', pastDue: true })],
        });
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({ accountId: '201', dealId: '533', items: [] });
      }
      if (url.includes('crmWorkbench:getAccount')) {
        return jsonResponse({ account: null, parent: null, collaborators: [], partners: [] });
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    const fullDetail = await screen.findByTestId('deal-full-detail');

    // Stepper is strictly readonly
    const stepper = fullDetail.querySelector('[data-slot="record-detail-stepper"]') as HTMLElement;
    expect(stepper.getAttribute('data-readonly')).toBe('true');

    // Zero write / quick-action / composer / comment / star / reveal / copy / overflow controls
    expect(fullDetail.querySelector('[data-slot="record-quick-actions"]')).toBeNull();
    expect(fullDetail.querySelector('[data-slot="deal-progress-composer"]')).toBeNull();
    expect(fullDetail.querySelector('[data-slot="mention-composer"]')).toBeNull();
    expect(within(fullDetail).queryByRole('button', { name: '个人标星' })).toBeNull();
    expect(within(fullDetail).queryByRole('button', { name: '编辑属性' })).toBeNull();
    expect(within(fullDetail).queryByRole('button', { name: '查看明文' })).toBeNull();
    expect(within(fullDetail).queryByRole('button', { name: '复制' })).toBeNull();
    expect(within(fullDetail).queryByRole('button', { name: /添加联系人/ })).toBeNull();
    expect(within(fullDetail).queryByRole('button', { name: /更多操作/ })).toBeNull();

    // Blockers tab also hides create / resolve / nudge
    fireEvent.click(within(fullDetail).getByRole('tab', { name: /跨部门卡点/ }));
    expect(within(fullDetail).queryByRole('button', { name: '+ 发起卡点' })).toBeNull();
    expect(within(fullDetail).queryByRole('button', { name: '私催' })).toBeNull();
    expect(within(fullDetail).queryByRole('button', { name: '填写结论解决' })).toBeNull();

    // Masked phone is displayed, zero POST requests made
    expect(within(fullDetail).getByText('138****0301')).toBeTruthy();
    expect(postCalls).toHaveLength(0);
  });

  it('syncs latest quote items on 409 conflict refresh so saving quote does not overwrite concurrent edits', async () => {
    window.history.replaceState({}, '', '/crm/deals/534');
    const initialDeal = makeDeal({
      id: '534',
      dealCode: 'OP-20261234C',
      name: '示例并发报价商机',
      amount: 100_000,
      weightedAmount: 30_000,
      stage: 'solution',
      probability: 30,
      version: 1,
      expectedEndDate: '2027-06-30T00:00:00.000Z',
      stageEnteredAt: '2026-12-22T00:00:00.000Z',
      health: { stageWorkdays: 2, stagnant: false, closing: false },
    });
    const concurrentDeal = {
      ...initialDeal,
      amount: 500_000,
      weightedAmount: 150_000,
      version: 2,
    };

    const initialItems = [
      {
        id: 'item-old',
        dealId: '534',
        productLine: '声学检测',
        product: 'MODEL-OLD',
        spec: null,
        isNonstandard: false,
        quantity: 1,
        unitPrice: 100_000,
        subtotal: 100_000,
        sortOrder: 0,
      },
    ];
    const concurrentItems = [
      {
        id: 'item-new',
        dealId: '534',
        productLine: '声学检测',
        product: 'MODEL-NEW',
        spec: '定制 24 通道',
        isNonstandard: true,
        quantity: 2,
        unitPrice: 250_000,
        subtotal: 500_000,
        sortOrder: 0,
      },
    ];

    let getDealCount = 0;
    const savedQuotePayloads: Array<{ dealId: string; version: number; items: Array<{ product: string; quantity: number; unitPrice: string }> }> = [];

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [initialDeal] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        getDealCount += 1;
        if (getDealCount === 1) {
          return jsonResponse({
            deal: initialDeal,
            transitions: DEAL_TRANSITIONS.solution,
            items: initialItems,
            itemsTotal: 100_000,
            contacts: [],
            blockers: [],
          });
        }
        return jsonResponse({
          deal: concurrentDeal,
          transitions: DEAL_TRANSITIONS.solution,
          items: concurrentItems,
          itemsTotal: 500_000,
          contacts: [],
          blockers: [],
        });
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({ accountId: '201', dealId: '534', items: [] });
      }
      if (url.includes('crmWorkbench:getAccount')) {
        return jsonResponse({ account: null, parent: null, collaborators: [], partners: [] });
      }
      if (url.includes('crmWorkbench:updateDeal')) {
        return jsonResponse({ errors: [{ message: 'VERSION_CONFLICT' }] }, 409);
      }
      if (url.includes('crmWorkbench:setDealItems')) {
        savedQuotePayloads.push(body);
        return jsonResponse({ deal: { ...concurrentDeal, version: 3 } });
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    const fullDetail = await screen.findByTestId('deal-full-detail');

    // User A edits core property and triggers 409 conflict
    fireEvent.click(within(fullDetail).getByRole('button', { name: '编辑属性' }));
    const nextActionField = within(fullDetail).getByLabelText('编辑下一步') as HTMLInputElement;
    fireEvent.change(nextActionField, { target: { value: '保留草稿并同步最新报价' } });
    fireEvent.click(within(fullDetail).getByRole('button', { name: '保存' }));

    const refreshBtn = await within(fullDetail).findByRole('button', { name: '刷新最新数据' });
    fireEvent.click(refreshBtn);

    await waitFor(() => {
      expect(within(fullDetail).getByText(/已同步最新版本/)).toBeTruthy();
    });
    // Property draft remains preserved after conflict refresh
    expect((within(fullDetail).getByLabelText('编辑下一步') as HTMLInputElement).value).toBe(
      '保留草稿并同步最新报价',
    );

    // Switch to quote tab and save: must submit refreshed MODEL-NEW with version 2, NOT stale MODEL-OLD
    fireEvent.click(within(fullDetail).getByRole('tab', { name: /报价明细/ }));
    expect(within(fullDetail).getByDisplayValue('MODEL-NEW')).toBeTruthy();
    expect(within(fullDetail).queryByDisplayValue('MODEL-OLD')).toBeNull();

    fireEvent.click(within(fullDetail).getByRole('button', { name: '保存明细' }));
    await waitFor(() => expect(savedQuotePayloads).toHaveLength(1));
    expect(savedQuotePayloads[0]).toMatchObject({
      dealId: '534',
      version: 2,
      items: [
        {
          product: 'MODEL-NEW',
          quantity: 2,
          unitPrice: '250000',
        },
      ],
    });
  });
});
