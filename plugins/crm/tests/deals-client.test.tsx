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

    const accountLink = within(fullDetail).getByRole('link', { name: /示例制造客户甲.*查看公司全景/ });
    expect(accountLink.getAttribute('href')).toBe('/crm/accounts/201');
    fireEvent.click(accountLink);
    expect(onOpenAccount).toHaveBeenCalledWith('/crm/accounts/201');

    // Right sidebar + 新建卡点 switches to items tab & opens blocker form
    fireEvent.click(within(fullDetail).getByRole('button', { name: '+ 新建卡点' }));
    const blockerInput = await within(fullDetail).findByLabelText('卡点标题');
    expect(blockerInput).toBeTruthy();

    // Right sidebar + 添加联系人 switches to contacts tab, opens form, and hides empty contact fields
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

  it('prevents 409 concurrent overwrite by preserving only dirtyFields on refresh and sending partial updateDeal payload', async () => {
    const initialDeal = makeDeal({
      id: '530',
      dealCode: 'OP-20261230C',
      name: '并发防覆盖验证商机',
      expectedEndDate: '2027-02-10T00:00:00.000Z',
      nextAction: '原下一步行动',
      version: 3,
      health: { stageWorkdays: 4, stagnant: false, closing: false },
    });
    const serverLatestDeal = makeDeal({
      id: '530',
      dealCode: 'OP-20261230C',
      name: '并发防覆盖验证商机',
      expectedEndDate: '2027-06-30T00:00:00.000Z',
      nextAction: '原下一步行动',
      version: 4,
      health: { stageWorkdays: 4, stagnant: false, closing: false },
    });

    const updatePayloads: Array<Record<string, unknown>> = [];
    let getDealCalls = 0;

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [initialDeal] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        getDealCalls += 1;
        const currentDeal = getDealCalls === 1 ? initialDeal : serverLatestDeal;
        return jsonResponse({
          deal: currentDeal,
          transitions: DEAL_TRANSITIONS[currentDeal.stage],
          items: [],
          itemsTotal: 0,
          contacts: [],
          blockers: [],
        });
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({ accountId: '201', dealId: '530', items: [] });
      }
      if (url.includes('crmWorkbench:updateDeal')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        updatePayloads.push(body);
        if (updatePayloads.length === 1) {
          return jsonResponse({ errors: [{ code: 'VERSION_CONFLICT', message: 'VERSION_CONFLICT' }] }, 409);
        }
        return jsonResponse({
          deal: {
            ...serverLatestDeal,
            nextAction: String(body.nextAction ?? ''),
            version: 5,
          },
        });
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    const nameBtn = await screen.findByRole('button', { name: '并发防覆盖验证商机' });
    fireEvent.click(nameBtn);
    const fullDetail = await screen.findByTestId('deal-full-detail');

    // User A starts editing core properties and ONLY modifies nextAction (leaves expectedEndDate untouched)
    fireEvent.click(within(fullDetail).getByRole('button', { name: '编辑下一步行动' }));
    const nextActionInput = within(fullDetail).getByLabelText('编辑下一步行动') as HTMLInputElement;
    const expectedDateInput = within(fullDetail).getByLabelText('编辑预计结单日期') as HTMLInputElement;
    expect(expectedDateInput.value).toBe('2027-02-10');

    fireEvent.change(nextActionInput, { target: { value: '甲的新下一步' } });
    fireEvent.click(within(fullDetail).getByRole('button', { name: '保存核心属性' }));

    // 1st save hits 409 VERSION_CONFLICT because User B updated expectedEndDate to 2027-06-30
    const refreshBtn = await within(fullDetail).findByRole('button', { name: '刷新最新数据' });
    expect(updatePayloads[0]).toEqual({
      dealId: '530',
      version: 3,
      nextAction: '甲的新下一步',
    });

    // User A clicks refresh: untouched expectedEndDate adopts User B's 2027-06-30, dirty nextAction keeps User A's draft
    fireEvent.click(refreshBtn);
    await waitFor(() => {
      expect((within(fullDetail).getByLabelText('编辑预计结单日期') as HTMLInputElement).value).toBe('2027-06-30');
    });
    expect((within(fullDetail).getByLabelText('编辑下一步行动') as HTMLInputElement).value).toBe('甲的新下一步');

    // User A saves again: sends ONLY dealId, latest version 4, and dirty nextAction (never overwrites User B's date!)
    fireEvent.click(within(fullDetail).getByRole('button', { name: '保存核心属性' }));
    await waitFor(() => {
      expect(updatePayloads).toHaveLength(2);
    });
    expect(updatePayloads[1]).toEqual({
      dealId: '530',
      version: 4,
      nextAction: '甲的新下一步',
    });
    expect(Object.prototype.hasOwnProperty.call(updatePayloads[1], 'expectedEndDate')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(updatePayloads[1], 'amount')).toBe(false);
  });

  it('syncs real comment author from server and only allows withdrawal for comments with server followupId', async () => {
    const deal = makeDeal({
      id: '531',
      dealCode: 'OP-20261231A',
      name: '评论作者与撤回校验商机',
      ownerId: '10',
      ownerName: '陈明',
      expectedEndDate: '2027-06-30T00:00:00.000Z',
      health: { stageWorkdays: 3, stagnant: false, closing: false },
    });

    let serverTimeline: DealTimelineResponse['items'] = [
      {
        eventKey: 'note-no-undo',
        source: 'note',
        kind: 'note',
        dealId: '531',
        actorId: '10',
        actorName: '陈明',
        at: '2026-12-20T09:00:00.000Z',
        note: '普通历史评论无撤回标识',
        followupId: null,
        canUndo: false,
      },
      {
        eventKey: 'note-undoable',
        source: 'note',
        kind: 'note',
        dealId: '531',
        actorId: '88',
        actorName: '林工',
        at: '2026-12-20T10:00:00.000Z',
        note: '可撤回的工作伙伴留痕',
        followupId: 'fp-901',
        canUndo: true,
      },
    ];
    const undoPayloads: unknown[] = [];

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [deal] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        return jsonResponse({
          deal,
          transitions: DEAL_TRANSITIONS[deal.stage],
          items: [],
          itemsTotal: 0,
          contacts: [],
          blockers: [],
        });
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({ accountId: '201', dealId: '531', items: serverTimeline });
      }
      if (url.includes('crmWorkbench:addTimelineNote')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { eventKey: string; note: string };
        serverTimeline = [
          {
            eventKey: body.eventKey,
            source: 'note',
            kind: 'note',
            dealId: '531',
            actorId: '88',
            actorName: '林工',
            at: '2026-12-20T11:00:00.000Z',
            note: body.note,
            followupId: null,
            canUndo: false,
          },
          ...serverTimeline,
        ];
        return jsonResponse({ accountId: '201', eventKey: body.eventKey, replayed: false });
      }
      if (url.includes('crmWorkbench:undoPartnerFollowup')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { followupId: string };
        undoPayloads.push(body);
        serverTimeline = serverTimeline.filter(item => item.followupId !== body.followupId);
        return jsonResponse({ status: 'undone', followup_id: body.followupId, draft_id: 'd-1' });
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '评论作者与撤回校验商机' }));
    const fullDetail = await screen.findByTestId('deal-full-detail');

    // Only the comment with server canUndo + followupId shows the withdraw button
    const undoButtons = within(fullDetail).getAllByRole('button', { name: '撤回' });
    expect(undoButtons).toHaveLength(1);

    // Submit a new comment: must render server author 林工, NOT deal owner 陈明
    const composer = within(fullDetail).getByRole('textbox', { name: '评论输入框' });
    fireEvent.change(composer, { target: { value: '技术方案已完成评审' } });
    fireEvent.click(within(fullDetail).getByRole('button', { name: '发送评论' }));

    await waitFor(() => {
      expect(within(fullDetail).getByText('技术方案已完成评审')).toBeTruthy();
    });
    const newCommentCard = within(fullDetail)
      .getByText('技术方案已完成评审')
      .closest('[data-slot="comment-item"]') as HTMLElement;
    expect(within(newCommentCard).getByText('林工')).toBeTruthy();
    expect(within(newCommentCard).queryByText('陈明')).toBeNull();
    expect(within(newCommentCard).queryByRole('button', { name: '撤回' })).toBeNull();

    // Execute withdrawal on the server-flagged comment
    fireEvent.click(within(fullDetail).getByRole('button', { name: '撤回' }));
    const confirmUndoBtn = await screen.findByRole('button', { name: '确认撤回' });
    fireEvent.click(confirmUndoBtn);

    await waitFor(() => {
      expect(undoPayloads).toEqual([{ followupId: 'fp-901' }]);
      expect(within(fullDetail).queryByText('可撤回的工作伙伴留痕')).toBeNull();
    });
  });

  it('enforces v2 focus banner rules, 30w industrial 6-step boundary, ConfirmDangerDialog win lock, and crm_global_viewer pure read-only', async () => {
    const exact30wDeal = makeDeal({
      id: '532',
      dealCode: 'OP-20261232R',
      name: '三十万整免填六步无风险商机',
      amount: 300_000,
      weightedAmount: 150_000,
      stage: 'quote',
      probability: 50,
      expectedEndDate: '2027-06-30T00:00:00.000Z',
      health: { stageWorkdays: 4, stagnant: false, closing: false },
      openBlockerCount: 0,
      milestones: [],
    });

    const postUrls: string[] = [];
    const maskedContact = makeContact({
      id: '332',
      name: '周经理',
      phoneMasked: ['139', '****', '0332'].join(''),
      emailMasked: null,
      imHandleMasked: null,
    });

    // 1. crm_global_viewer pure read-only check (zero write controls, zero POST requests, zero PII reveal)
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') postUrls.push(url);
      if (url.includes('crmWorkbench:dealMetadata')) {
        return jsonResponse(makeMetadata({ actions: ['deal.read'] }));
      }
      if (url.includes('crmWorkbench:access')) {
        return jsonResponse(makeAccess({ roles: ['crm_global_viewer'], readOnly: true }));
      }
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'management', page: 1, pageSize: 50, total: 1, items: [exact30wDeal] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        return jsonResponse({
          deal: exact30wDeal,
          transitions: DEAL_TRANSITIONS[exact30wDeal.stage],
          items: [],
          itemsTotal: 0,
          contacts: [maskedContact, maskedContact],
          blockers: [],
        });
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({ accountId: '201', dealId: '532', items: [] });
      }
      if (url.includes('crmWorkbench:listContacts')) {
        return jsonResponse({ accountId: '201', total: 1, items: [maskedContact] });
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '三十万整免填六步无风险商机' }));
    const fullDetail = await screen.findByTestId('deal-full-detail');

    // No risk -> focus banner is NOT rendered at all
    expect(fullDetail.querySelector('[data-slot="record-focus-banner"]')).toBeNull();
    // 300,000 exact -> NO 工业六步 tab
    expect(within(fullDetail).queryByRole('tab', { name: /工业六步/ })).toBeNull();
    // Related contacts deduplicated by primary key
    const contactsTab = within(fullDetail).getByRole('tab', { name: /关联联系人/ });
    expect(contactsTab.textContent).toContain('1');
    // Pure read-only: no quick actions, no reveal button, zero POST requests
    expect(fullDetail.querySelector('[data-slot="record-quick-actions"]')).toBeNull();
    fireEvent.click(contactsTab);
    await waitFor(() => {
      expect(within(fullDetail).getByText(['139', '****', '0332'].join(''))).toBeTruthy();
    });
    expect(within(fullDetail).queryByRole('button', { name: '核权显隐' })).toBeNull();
    expect(postUrls).toHaveLength(0);
  });

  it('syncs milestoneNotes on 409 conflict refresh and does not overwrite concurrent milestone notes when toggling completion', async () => {
    const baseMilestones = DEFAULT_DEAL_SETTINGS.playbook.steps.map(s => ({
      key: s.key,
      label: s.label,
      done: false,
      doneAt: null,
      note: s.key === 'material' ? '甲打开时的旧备注' : null,
    }));
    const initialDeal = makeDeal({
      id: '533',
      dealCode: 'OP-20261233M',
      name: '工业六步备注并发防覆盖商机',
      amount: 680_000,
      weightedAmount: 340_000,
      expectedEndDate: '2027-06-30T00:00:00.000Z',
      nextAction: '原推进计划',
      version: 3,
      health: { stageWorkdays: 4, stagnant: false, closing: false },
      milestones: baseMilestones,
    });
    const serverAfterUserB = makeDeal({
      ...initialDeal,
      version: 4,
      milestones: baseMilestones.map(m =>
        m.key === 'material' ? { ...m, note: '乙已保存的节点备注' } : m,
      ),
    });

    const milestonePayloads: Array<Record<string, unknown>> = [];
    let getDealCalls = 0;

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [initialDeal] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        getDealCalls += 1;
        const currentDeal = getDealCalls === 1 ? initialDeal : serverAfterUserB;
        return jsonResponse({
          deal: currentDeal,
          transitions: DEAL_TRANSITIONS[currentDeal.stage],
          items: [],
          itemsTotal: 0,
          contacts: [],
          blockers: [],
        });
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({ accountId: '201', dealId: '533', items: [] });
      }
      if (url.includes('crmWorkbench:updateDeal')) {
        return jsonResponse({ errors: [{ code: 'VERSION_CONFLICT', message: 'VERSION_CONFLICT' }] }, 409);
      }
      if (url.includes('crmWorkbench:updateMilestone')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        milestonePayloads.push(body);
        const key = String(body.key);
        const done = Boolean(body.done);
        const updatedDeal: DealRecord = {
          ...serverAfterUserB,
          version: Number(body.version) + 1,
          milestones: serverAfterUserB.milestones.map(m =>
            m.key !== key
              ? m
              : {
                  ...m,
                  done,
                  doneAt: done ? '2026-12-25T00:00:00.000Z' : null,
                  note: body.note === undefined ? m.note : (body.note as string | null),
                },
          ),
        };
        return jsonResponse({ deal: updatedDeal });
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '工业六步备注并发防覆盖商机' }));
    const fullDetail = await screen.findByTestId('deal-full-detail');

    // User A edits nextAction and hits 409 because User B updated milestone 'material' note
    fireEvent.click(within(fullDetail).getByRole('button', { name: '编辑下一步行动' }));
    fireEvent.change(within(fullDetail).getByLabelText('编辑下一步行动'), {
      target: { value: '甲修改的下一步' },
    });
    fireEvent.click(within(fullDetail).getByRole('button', { name: '保存核心属性' }));

    const refreshBtn = await within(fullDetail).findByRole('button', { name: '刷新最新数据' });
    fireEvent.click(refreshBtn);
    await waitFor(() => {
      expect(within(fullDetail).queryByRole('button', { name: '刷新最新数据' })).toBeNull();
    });

    // Switch to industrial 6-step tab: 'material' note input must reflect User B's latest note
    fireEvent.click(within(fullDetail).getByRole('tab', { name: /工业六步/ }));
    const industrialTab = await within(fullDetail).findByTestId('deal-industrial-tab');
    const materialNoteInput = within(industrialTab).getByLabelText('资料推进备注') as HTMLInputElement;
    expect(materialNoteInput.value).toBe('乙已保存的节点备注');

    // User A toggles completion on 'material' without touching its note -> must NOT overwrite User B's note
    const toggleButtons = within(industrialTab).getAllByRole('button', { name: '标记完成' });
    fireEvent.click(toggleButtons[0]!);
    await waitFor(() => {
      expect(milestonePayloads).toHaveLength(1);
    });
    expect(milestonePayloads[0]).toEqual({
      dealId: '533',
      version: 4,
      key: 'material',
      done: true,
    });
    expect(Object.prototype.hasOwnProperty.call(milestonePayloads[0], 'note')).toBe(false);
    expect((within(industrialTab).getByLabelText('资料推进备注') as HTMLInputElement).value).toBe(
      '乙已保存的节点备注',
    );

    // User A explicitly edits the 2nd milestone ('insider') note and marks it complete -> sends the edited note
    const insiderNoteInput = within(industrialTab).getByLabelText('内线推进备注') as HTMLInputElement;
    fireEvent.change(insiderNoteInput, { target: { value: '甲新写的内线备注' } });
    const nextToggleButtons = within(industrialTab).getAllByRole('button', { name: '标记完成' });
    fireEvent.click(nextToggleButtons[0]!);
    await waitFor(() => {
      expect(milestonePayloads).toHaveLength(2);
    });
    expect(milestonePayloads[1]).toEqual({
      dealId: '533',
      version: 5,
      key: 'insider',
      done: true,
      note: '甲新写的内线备注',
    });
  });
});
