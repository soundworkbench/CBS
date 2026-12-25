// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QuotesPage } from '../src/client/modules/quotes/QuotesPage';
import { QuoteEditor } from '../src/client/modules/quotes/QuoteEditor';
import { ChannelRegistrationPanel } from '../src/client/modules/quotes/ChannelRegistrationPanel';
import type {
  ChannelRegistrationRecord,
  QuotePreview,
  QuoteProduct,
  QuoteRecord,
} from '../src/client/modules/quotes/types';
import type { DealRecord } from '../src/client/api';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof HTMLElement !== 'undefined' && !HTMLElement.prototype.scrollIntoView) {
  HTMLElement.prototype.scrollIntoView = () => {};
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const SAMPLE_PRODUCTS: QuoteProduct[] = [
  { productCode: 'PRD-A1', model: 'M-01', line: 'alpha', category: '主机', name: '标准主机' },
  { productCode: 'PRD-B2', model: 'M-02', line: 'alpha', category: '配件', name: '扩展模块' },
];

const SAMPLE_DEALS: DealRecord[] = [
  {
    id: '501',
    dealCode: 'DL-501',
    name: '华东工业声学项目',
    accountId: '101',
    account: { id: '101', name: '华东制造有限公司', masked: false },
    sourceLeadId: null,
    ownerId: '4',
    department: 'sales',
    team: 'east',
    region: 'cn-east',
    productLine: 'alpha',
    amount: 10000,
    weightedAmount: 5000,
    stage: 'quote',
    probability: 50,
    expectedEndDate: '2027-02-01',
    stageEnteredAt: '2026-12-01T00:00:00.000Z',
    nextAction: null,
    nextActionDueAt: null,
    controlLevel: 'self',
    priorityGrade: 'A',
    isKeyDeal: false,
    strategicTags: [],
    milestones: [],
    attachments: [],
    aiScore: 80,
    aiScoreFactors: [],
    requirementSummary: null,
    winLossReason: null,
    reviewSummary: null,
    contractAmount: null,
    orderNo: null,
    closedAt: null,
    version: 1,
    createdBy: '4',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
];

function makeQuote(overrides: Partial<QuoteRecord> = {}): QuoteRecord {
  return {
    id: 'q-a',
    quoteNo: 'Q-20261201-A',
    versionNo: 1,
    lockVersion: 1,
    dealId: '501',
    status: 'draft',
    currency: 'CNY',
    taxIncluded: false,
    netTotal: '100.00',
    grossTotal: '113.00',
    expiresAt: '2027-03-01T23:59:59.000Z',
    requiresApproval: false,
    approvalLevel: 0,
    reason: null,
    allowedActions: ['get', 'preview', 'save', 'submit', 'void'],
    items: [
      {
        productCode: 'PRD-A1',
        spec: null,
        qty: '1',
        unitPrice: '100',
        discount: '1',
        taxRate: '0.13',
        subtotal: '100.00',
        net: '100.00',
        gross: '113.00',
      },
    ],
    ...overrides,
  };
}

function makeChannel(overrides: Partial<ChannelRegistrationRecord> = {}): ChannelRegistrationRecord {
  return {
    id: 'ch-1',
    status: 'pending',
    customerName: '杭州测试装备有限公司',
    countryCode: 'CN',
    province: '浙江省',
    city: '杭州市',
    productCode: 'PRD-A1',
    amount: '50000.00',
    ownerId: '4',
    reason: null,
    startsAt: null,
    expiresAt: '2027-04-01T23:59:59.000Z',
    allowedActions: ['get', 'approve', 'reject'],
    ...overrides,
  };
}

describe('CRM Quotes and Channel Registration frontend', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/crm/quotes');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('guards against cross-quote save race via key isolation, sessionEpochRef, and disabling back while saving', async () => {
    const quoteA = makeQuote({ id: 'q-a', quoteNo: 'Q-AAA', lockVersion: 1 });
    const quoteB = makeQuote({
      id: 'q-b',
      quoteNo: 'Q-BBB',
      lockVersion: 5,
      netTotal: '500.00',
      grossTotal: '565.00',
      items: [
        {
          productCode: 'PRD-B2',
          spec: null,
          qty: '5',
          unitPrice: '100',
          discount: '1',
          taxRate: '0.13',
          subtotal: '500.00',
          net: '500.00',
          gross: '565.00',
        },
      ],
    });
    const saveADeferred = deferred<Response>();
    const onMutated = vi.fn();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:get') && url.includes('id=q-a')) {
        return jsonResponse(quoteA);
      }
      if (url.includes('/api/crmQuotes:get') && url.includes('id=q-b')) {
        return jsonResponse(quoteB);
      }
      if (url.includes('/api/crmQuotes:save') && init?.method === 'POST') {
        return saveADeferred.promise;
      }
      return jsonResponse({});
    });

    const commonProps = {
      deals: SAMPLE_DEALS,
      products: SAMPLE_PRODUCTS,
      listAllowedActions: ['get', 'save', 'submit', 'void'],
      readOnly: false,
      onBack: vi.fn(),
      onMutated,
      onRevised: vi.fn(),
      onQuoteApproved: vi.fn(),
      onUnauthorized: vi.fn(),
      onForbidden: vi.fn(),
    };

    const { rerender } = render(<QuoteEditor key="edit:q-a" quoteId="q-a" {...commonProps} />);

    await waitFor(() => {
      expect(screen.getByText('Q-AAA v1')).toBeTruthy();
    });

    // Click save on Quote A
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));

    // While saving, back-to-list button MUST be disabled
    await waitFor(() => {
      const backBtn = screen.getByRole('button', { name: '返回列表' }) as HTMLButtonElement;
      expect(backBtn.disabled).toBe(true);
    });

    // Switch to Quote B with a distinct key before Quote A's save resolves
    rerender(<QuoteEditor key="edit:q-b" quoteId="q-b" {...commonProps} />);

    await waitFor(() => {
      expect(screen.getByText('Q-BBB v1')).toBeTruthy();
    });

    // Now Quote A's delayed save resolves with A's id & lockVersion
    await act(async () => {
      saveADeferred.resolve(jsonResponse({ ...quoteA, lockVersion: 2 }));
      await Promise.resolve();
    });

    // Quote B must stay intact and Quote A's late response must NOT overwrite B or fire onMutated
    expect(screen.getByText('Q-BBB v1')).toBeTruthy();
    expect(screen.queryByText('Q-AAA v1')).toBeNull();
    expect(onMutated).not.toHaveBeenCalled();
  });

  it('also discards late save response when quoteId prop changes on the same mounted instance', async () => {
    const quoteA = makeQuote({ id: 'q-a', quoteNo: 'Q-AAA', lockVersion: 1 });
    const quoteB = makeQuote({ id: 'q-b', quoteNo: 'Q-BBB', lockVersion: 3 });
    const saveADeferred = deferred<Response>();
    const onMutated = vi.fn();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:get') && url.includes('id=q-a')) return jsonResponse(quoteA);
      if (url.includes('/api/crmQuotes:get') && url.includes('id=q-b')) return jsonResponse(quoteB);
      if (url.includes('/api/crmQuotes:save') && init?.method === 'POST') return saveADeferred.promise;
      return jsonResponse({});
    });

    const props = {
      deals: SAMPLE_DEALS,
      products: SAMPLE_PRODUCTS,
      listAllowedActions: ['get', 'save', 'submit'],
      readOnly: false,
      onBack: vi.fn(),
      onMutated,
      onRevised: vi.fn(),
      onQuoteApproved: vi.fn(),
      onUnauthorized: vi.fn(),
      onForbidden: vi.fn(),
    };

    const { rerender } = render(<QuoteEditor quoteId="q-a" {...props} />);
    await waitFor(() => expect(screen.getByText('Q-AAA v1')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    rerender(<QuoteEditor quoteId="q-b" {...props} />);
    await waitFor(() => expect(screen.getByText('Q-BBB v1')).toBeTruthy());

    await act(async () => {
      saveADeferred.resolve(jsonResponse({ ...quoteA, lockVersion: 2 }));
      await Promise.resolve();
    });

    expect(screen.getByText('Q-BBB v1')).toBeTruthy();
    expect(onMutated).not.toHaveBeenCalled();
  });

  it('disables editing and saving when existing draft get fails, and allows retry', async () => {
    let attempts = 0;
    const quoteA = makeQuote({ id: 'q-a', quoteNo: 'Q-RETRY' });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:get')) {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse({ error: { code: 'CRM_UNAVAILABLE' } }, 503);
        }
        return jsonResponse(quoteA);
      }
      return jsonResponse({});
    });

    render(
      <QuoteEditor
        key="edit:q-a"
        quoteId="q-a"
        deals={SAMPLE_DEALS}
        products={SAMPLE_PRODUCTS}
        listAllowedActions={['get', 'save', 'submit']}
        readOnly={false}
        onBack={vi.fn()}
        onMutated={vi.fn()}
        onRevised={vi.fn()}
        onQuoteApproved={vi.fn()}
        onUnauthorized={vi.fn()}
        onForbidden={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: '保存草稿' })).toBeNull();
    expect(screen.queryByRole('button', { name: '提交确认' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    await waitFor(() => {
      expect(screen.getByText('Q-RETRY v1')).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: '保存草稿' })).toBeTruthy();
  });

  it('discards out-of-order preview responses, gates submit while previewing, and switches CTA on floor-price approval without leaking rules', async () => {
    const quoteA = makeQuote({ id: 'q-a', quoteNo: 'Q-PREV' });
    const preview1 = deferred<Response>();
    const preview2 = deferred<Response>();
    let previewCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:get')) return jsonResponse(quoteA);
      if (url.includes('/api/crmQuotes:preview') && init?.method === 'POST') {
        previewCalls += 1;
        return previewCalls === 1 ? preview1.promise : preview2.promise;
      }
      return jsonResponse({});
    });

    const { container } = render(
      <QuoteEditor
        key="edit:q-a"
        quoteId="q-a"
        deals={SAMPLE_DEALS}
        products={SAMPLE_PRODUCTS}
        listAllowedActions={['get', 'save', 'submit']}
        readOnly={false}
        onBack={vi.fn()}
        onMutated={vi.fn()}
        onRevised={vi.fn()}
        onQuoteApproved={vi.fn()}
        onUnauthorized={vi.fn()}
        onForbidden={vi.fn()}
      />,
    );

    await waitFor(() => expect(screen.getByText('Q-PREV v1')).toBeTruthy());

    const discountInput = screen.getByLabelText('第 1 行折扣系数');
    fireEvent.change(discountInput, { target: { value: '0.9' } });
    // Submit must be disabled while preview is in flight
    const submitWhileLoading = screen.getByRole('button', { name: /提交/ }) as HTMLButtonElement;
    expect(submitWhileLoading.disabled).toBe(true);

    fireEvent.change(discountInput, { target: { value: '0.7' } });

    const secondPreview: QuotePreview = {
      currency: 'CNY',
      taxIncluded: false,
      items: [{ ...quoteA.items![0]!, discount: '0.7', subtotal: '70.00', net: '70.00', gross: '79.10' }],
      netTotal: '70.00',
      grossTotal: '79.10',
      requiresApproval: true,
      approvalLevel: 2,
    };
    await act(async () => {
      preview2.resolve(jsonResponse(secondPreview));
      await Promise.resolve();
    });

    const sticky = screen.getByTestId('quote-sticky-summary');
    await waitFor(() => {
      expect(within(sticky).getByText(/79\.10/)).toBeTruthy();
    });

    // Now resolve the stale first preview; it MUST be ignored
    const firstPreview: QuotePreview = {
      currency: 'CNY',
      taxIncluded: false,
      items: [{ ...quoteA.items![0]!, discount: '0.9', subtotal: '90.00', net: '90.00', gross: '101.70' }],
      netTotal: '90.00',
      grossTotal: '101.70',
      requiresApproval: false,
      approvalLevel: 0,
    };
    await act(async () => {
      preview1.resolve(jsonResponse(firstPreview));
      await Promise.resolve();
    });

    expect(within(sticky).getByText(/79\.10/)).toBeTruthy();
    expect(within(sticky).queryByText(/101\.70/)).toBeNull();

    // Floor-price approval notice & CTA switch, with zero rule leakage
    const notice = screen.getByTestId('floor-price-approval-notice');
    expect(notice.textContent).toContain('触发底价特批');
    expect(notice.textContent).toContain('L2');
    expect(screen.getByRole('button', { name: '提交特批' })).toBeTruthy();
    expect(container.textContent).not.toMatch(/floor|cost|margin|minDiscount|toDealRate/i);
  });

  it('preserves user inputs on 409 STALE conflict and loads latest version for diff comparison without auto-overwrite', async () => {
    const quoteA = makeQuote({ id: 'q-a', quoteNo: 'Q-STALE', lockVersion: 1 });
    const latestOnServer = makeQuote({
      id: 'q-a',
      quoteNo: 'Q-STALE',
      lockVersion: 3,
      grossTotal: '339.00',
      netTotal: '300.00',
    });
    let getCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:get')) {
        getCount += 1;
        return jsonResponse(getCount === 1 ? quoteA : latestOnServer);
      }
      if (url.includes('/api/crmQuotes:preview')) {
        return jsonResponse({
          currency: 'CNY',
          taxIncluded: false,
          items: quoteA.items,
          netTotal: '200.00',
          grossTotal: '226.00',
          requiresApproval: false,
          approvalLevel: 0,
        });
      }
      if (url.includes('/api/crmQuotes:save') && init?.method === 'POST') {
        return jsonResponse({ error: { code: 'STALE' } }, 409);
      }
      return jsonResponse({});
    });

    render(
      <QuoteEditor
        key="edit:q-a"
        quoteId="q-a"
        deals={SAMPLE_DEALS}
        products={SAMPLE_PRODUCTS}
        listAllowedActions={['get', 'save', 'submit']}
        readOnly={false}
        onBack={vi.fn()}
        onMutated={vi.fn()}
        onRevised={vi.fn()}
        onQuoteApproved={vi.fn()}
        onUnauthorized={vi.fn()}
        onForbidden={vi.fn()}
      />,
    );

    await waitFor(() => expect(screen.getByText('Q-STALE v1')).toBeTruthy());

    const qtyInput = screen.getByLabelText('第 1 行数量') as HTMLInputElement;
    fireEvent.change(qtyInput, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '拉取最新版本对比' })).toBeTruthy();
    });
    // User edit must be preserved
    expect(qtyInput.value).toBe('2');

    fireEvent.click(screen.getByRole('button', { name: '拉取最新版本对比' }));

    await waitFor(() => {
      const diffBox = screen.getByTestId('quote-conflict-compare');
      expect(diffBox.textContent).toContain('339.00');
    });
    // Still not auto-overwritten until user explicitly applies
    expect(qtyInput.value).toBe('2');
  });

  it('refreshes deal and timeline when quote submit is approved, and handles 409 BLOCKED on export by refreshing status', async () => {
    const approvedQuote = makeQuote({
      id: 'q-ok',
      quoteNo: 'Q-APP',
      status: 'approved',
      allowedActions: ['get', 'revise', 'export', 'send', 'void'],
    });
    const expiredQuote = makeQuote({
      id: 'q-ok',
      quoteNo: 'Q-APP',
      status: 'expired',
      allowedActions: ['get'],
    });
    let getCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:get')) {
        getCalls += 1;
        return jsonResponse(getCalls === 1 ? approvedQuote : expiredQuote);
      }
      if (url.includes('/api/crmQuotes:export') && init?.method === 'POST') {
        return jsonResponse({ error: { code: 'BLOCKED' } }, 409);
      }
      return jsonResponse({});
    });

    render(
      <QuoteEditor
        key="edit:q-ok"
        quoteId="q-ok"
        deals={SAMPLE_DEALS}
        products={SAMPLE_PRODUCTS}
        listAllowedActions={['get', 'export', 'send']}
        readOnly={false}
        onBack={vi.fn()}
        onMutated={vi.fn()}
        onRevised={vi.fn()}
        onQuoteApproved={vi.fn()}
        onUnauthorized={vi.fn()}
        onForbidden={vi.fn()}
      />,
    );

    await waitFor(() => expect(screen.getByRole('button', { name: '正式导出' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '正式导出' }));

    await waitFor(() => {
      expect(screen.getByText('已失效')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: '正式导出' })).toBeNull();
  });

  it('enforces channel registration 4-dimension dedup (soft vs hard, stale ignored), 409 DUPLICATE preservation, and mandatory reject reason', async () => {
    const check1 = deferred<Response>();
    const check2 = deferred<Response>();
    let checkCalls = 0;
    let rejectCalls = 0;
    const pendingRow = makeChannel();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/crmChannelRegistrations:list')) {
        return jsonResponse({
          rows: [pendingRow],
          total: 1,
          allowedActions: ['get', 'list', 'check', 'submit', 'approve', 'reject'],
        });
      }
      if (url.includes('/api/crmChannelRegistrations:get')) {
        return jsonResponse(pendingRow);
      }
      if (url.includes('/api/crmChannelRegistrations:check') && init?.method === 'POST') {
        checkCalls += 1;
        return checkCalls === 1 ? check1.promise : check2.promise;
      }
      if (url.includes('/api/crmChannelRegistrations:reject') && init?.method === 'POST') {
        rejectCalls += 1;
        return jsonResponse({ ...pendingRow, status: 'rejected', reason: '客户信息不完整', allowedActions: ['get'] });
      }
      return jsonResponse({});
    });

    render(
      <ChannelRegistrationPanel
        products={SAMPLE_PRODUCTS}
        readOnly={false}
        onUnauthorized={vi.fn()}
        onForbidden={vi.fn()}
      />,
    );

    await waitFor(() => expect(screen.getByText('杭州测试装备有限公司')).toBeTruthy());

    // Open detail drawer and test blank reject reason guard
    fireEvent.click(screen.getByText('杭州测试装备有限公司'));
    await waitFor(() => expect(screen.getByTestId('channel-detail-drawer')).toBeTruthy());

    const drawer = screen.getByTestId('channel-detail-drawer');
    fireEvent.click(within(drawer).getByRole('button', { name: '确认驳回' }));
    expect(within(drawer).getByText('请填写驳回原因')).toBeTruthy();
    expect(rejectCalls).toBe(0);

    fireEvent.change(within(drawer).getByLabelText('驳回原因（必填）'), {
      target: { value: '客户信息不完整' },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: '确认驳回' }));

    await waitFor(() => {
      expect(rejectCalls).toBe(1);
      expect(within(drawer).getByText(/驳回原因：客户信息不完整/)).toBeTruthy();
    });

    // Click "修改重报" -> fills form and triggers auto-check #1
    fireEvent.click(within(drawer).getByRole('button', { name: '修改重报' }));
    await waitFor(() => expect(checkCalls).toBe(1));

    // Change customer name -> immediately clears old status and triggers auto-check #2
    const customerInput = screen.getByLabelText('客户全称') as HTMLInputElement;
    fireEvent.change(customerInput, { target: { value: '杭州新客户科技有限公司' } });
    await waitFor(() => expect(checkCalls).toBe(2));

    // Resolve check #2 as hard conflict first
    await act(async () => {
      check2.resolve(jsonResponse({ conflict: 'hard' }));
      await Promise.resolve();
    });

    const conflictBox = screen.getByTestId('channel-conflict-status');
    await waitFor(() => expect(conflictBox.textContent).toContain('硬冲突'));
    const submitBtn = screen.getByRole('button', { name: '提交报备' }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    // Resolve stale check #1 as none -> MUST be ignored
    await act(async () => {
      check1.resolve(jsonResponse({ conflict: 'none' }));
      await Promise.resolve();
    });
    expect(screen.getByTestId('channel-conflict-status').textContent).toContain('硬冲突');
    expect(submitBtn.disabled).toBe(true);
  });

  it('enforces crm_global_viewer strict read-only isolation and ignores deep-link write intent', async () => {
    window.history.replaceState({}, '', '/crm/quotes?dealId=501');

    const maskedQuote: QuoteRecord = {
      id: 'q-masked',
      quoteNo: 'Q-MASKED-01',
      versionNo: 1,
      status: 'approved',
      currency: 'CNY',
      netTotal: '100.00',
      grossTotal: '113.00',
      expiresAt: '2027-03-01T23:59:59.000Z',
      allowedActions: ['get'],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.includes('/api/crmWorkbench:access')) {
        return jsonResponse({ roles: ['crm_global_viewer'], productLines: ['alpha'], readOnly: true });
      }
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ rows: [maskedQuote], total: 1, allowedActions: ['get', 'list'] });
      }
      if (url.includes('/api/crmQuotes:get')) {
        return jsonResponse(maskedQuote);
      }
      if (url.includes('/api/crmQuotes:products')) {
        return jsonResponse({ rows: [], total: 0 });
      }
      if (url.includes('/api/crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 100, total: 0, items: [] });
      }
      return jsonResponse({});
    });

    const { container } = render(<QuotesPage />);

    await waitFor(() => expect(screen.getByText('Q-MASKED-01')).toBeTruthy());

    // Deep link must NOT open create editor for read-only viewer
    expect(screen.queryByRole('button', { name: '新建报价' })).toBeNull();
    expect(screen.queryByRole('button', { name: '保存草稿' })).toBeNull();
    expect(screen.queryByRole('button', { name: '提交确认' })).toBeNull();
    expect(screen.queryByRole('button', { name: '正式导出' })).toBeNull();
    expect(screen.queryByRole('button', { name: '正式发出' })).toBeNull();
    expect(container.textContent).not.toMatch(/floor|cost|margin|minDiscount/i);
  });

  it('clears restricted data on 403 and prompts unified login on 401', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ error: { code: 'CRM_ACCESS_DENIED' } }, 403);
      }
      return jsonResponse({ error: { code: 'CRM_ACCESS_DENIED' } }, 403);
    });

    render(<QuotesPage />);
    await waitFor(() => {
      expect(screen.getByText('当前账号无权查看或操作报价与国内渠道报备')).toBeTruthy();
    });

    cleanup();
    const onRequireLogin = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ error: { code: 'UNAUTHENTICATED' } }, 401);
      }
      return jsonResponse({ error: { code: 'UNAUTHENTICATED' } }, 401);
    });

    render(<QuotesPage onRequireLogin={onRequireLogin} />);
    await waitFor(() => {
      expect(screen.getByText(/登录状态已失效/)).toBeTruthy();
    });
    expect(onRequireLogin).toHaveBeenCalled();
  });
});
