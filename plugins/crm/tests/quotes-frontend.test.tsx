// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QuotesPage } from '../src/client/modules/quotes/QuotesPage';
import type {
  ChannelListResponse,
  QuoteDetail,
  QuoteListResponse,
  QuotePreview,
  QuoteProduct,
  QuoteSummary,
} from '../src/client/modules/quotes/api';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof Element !== 'undefined' && !Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
}
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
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

const sampleProduct: QuoteProduct = {
  productCode: 'TEST-A',
  model: 'M-01',
  line: 'alpha',
  category: '组件',
  name: '示例产品',
};

const draftSummary: QuoteSummary = {
  id: '101',
  quoteNo: 'Q-2026-001',
  versionNo: 1,
  status: 'draft',
  currency: 'CNY',
  netTotal: '200.00',
  grossTotal: '226.00',
  expiresAt: '2027-01-10T00:00:00.000Z',
  lockVersion: 2,
  dealId: '501',
  taxIncluded: false,
  requiresApproval: false,
  approvalLevel: 0,
  reason: null,
  allowedActions: ['get', 'preview', 'save', 'submit', 'void'],
};

const draftDetail: QuoteDetail = {
  ...draftSummary,
  items: [
    {
      productCode: 'TEST-A',
      product: sampleProduct,
      spec: null,
      qty: 2,
      unitPrice: '100',
      discount: '1',
      taxRate: '0.13',
      subtotal: '200.00',
      net: '200.00',
      gross: '226.00',
    },
  ],
};

const dealListPayload = {
  items: [
    {
      id: '501',
      name: '华东工业声学项目',
      account: { id: 'acc-1', name: '测试科技股份公司', masked: false },
      stage: 'proposal',
    },
  ],
  total: 1,
};

function setupFetchMock(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const spy = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    return Promise.resolve(handler(url, init));
  });
  vi.stubGlobal('fetch', spy);
  return spy;
}

describe('QuotesPage and ChannelPanel (7B frontend)', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/crm/quotes');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('blocks editing and saving while existing quote detail is loading or failed, and recovers via retry', async () => {
    const firstGet = deferred<Response>();
    let getCalls = 0;
    const previewCalls: unknown[] = [];

    setupFetchMock((url, init) => {
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({
          rows: [draftSummary],
          total: 1,
          allowedActions: ['list', 'get', 'products', 'preview', 'save', 'submit', 'revise', 'void', 'export', 'send'],
        } satisfies QuoteListResponse);
      }
      if (url.includes('/api/crmWorkbench:dealList')) return jsonResponse(dealListPayload);
      if (url.includes('/api/crmQuotes:products')) return jsonResponse({ rows: [sampleProduct], total: 1 });
      if (url.includes('/api/crmQuotes:get')) {
        getCalls += 1;
        if (getCalls === 1) return firstGet.promise;
        return jsonResponse(draftDetail);
      }
      if (url.includes('/api/crmQuotes:preview')) {
        previewCalls.push(init?.body);
        return jsonResponse({
          currency: 'CNY',
          taxIncluded: false,
          netTotal: '200.00',
          grossTotal: '226.00',
          requiresApproval: false,
          approvalLevel: 0,
          items: [
            {
              productCode: 'TEST-A',
              product: sampleProduct,
              spec: null,
              qty: '2',
              unitPrice: '100',
              discount: '1',
              taxRate: '0.13',
              subtotal: '200.00',
              net: '200.00',
              gross: '226.00',
            },
          ],
        } satisfies QuotePreview);
      }
      return jsonResponse({});
    });

    render(<QuotesPage onOpenBlueprint={vi.fn()} />);

    const rowCode = await screen.findByText('Q-2026-001');
    fireEvent.click(rowCode);

    // 1. Loading state: editing, preview, save, submit all disabled.
    const loadingBox = await screen.findByTestId('quote-editor-loading');
    expect(within(loadingBox).getByRole('button', { name: '保存草稿' }).hasAttribute('disabled')).toBe(true);
    expect(within(loadingBox).getByRole('button', { name: '提交确认' }).hasAttribute('disabled')).toBe(true);
    expect(previewCalls).toHaveLength(0);

    // 2. Non-403 error on get: NOT silently ignored, shows error + retry, still disables save/submit/editing.
    firstGet.resolve(jsonResponse({ code: 'CRM_UNAVAILABLE' }, 503));
    const errorBox = await screen.findByTestId('quote-editor-error');
    expect(within(errorBox).getByRole('button', { name: '重试' })).toBeTruthy();
    expect(within(errorBox).getByRole('button', { name: '保存草稿' }).hasAttribute('disabled')).toBe(true);
    expect(within(errorBox).getByRole('button', { name: '提交确认' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: '非标规格' })).toBeNull();
    expect(previewCalls).toHaveLength(0);

    // 3. Click retry -> detail succeeds with original items -> editor becomes ready and previews with full items.
    fireEvent.click(within(errorBox).getByRole('button', { name: '重试' }));
    const readyBox = await screen.findByTestId('quote-editor-ready');
    await waitFor(() => expect(within(readyBox).getByText('示例产品')).toBeTruthy());
    await waitFor(() => expect(previewCalls.length).toBeGreaterThanOrEqual(1));
  });

  it('clears restricted data and shows forbidden state when quote detail returns 403', async () => {
    setupFetchMock(url => {
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ rows: [draftSummary], total: 1, allowedActions: ['list', 'get', 'save'] });
      }
      if (url.includes('/api/crmWorkbench:dealList')) return jsonResponse(dealListPayload);
      if (url.includes('/api/crmQuotes:get')) {
        return jsonResponse({ code: 'CRM_ACCESS_DENIED' }, 403);
      }
      return jsonResponse({});
    });

    render(<QuotesPage onOpenBlueprint={vi.fn()} />);
    fireEvent.click(await screen.findByText('Q-2026-001'));

    const forbidden = await screen.findByTestId('quote-editor-forbidden');
    expect(forbidden.textContent).toContain('暂无访问');
    expect(screen.queryByRole('button', { name: '保存草稿' })).toBeNull();
  });

  it('preserves unsaved draft edits when switching from DetailDrawer to full-page editor', async () => {
    let getCalls = 0;
    setupFetchMock(url => {
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ rows: [draftSummary], total: 1, allowedActions: ['list', 'get', 'save', 'submit'] });
      }
      if (url.includes('/api/crmWorkbench:dealList')) return jsonResponse(dealListPayload);
      if (url.includes('/api/crmQuotes:products')) return jsonResponse({ rows: [sampleProduct], total: 1 });
      if (url.includes('/api/crmQuotes:get')) {
        getCalls += 1;
        return jsonResponse(draftDetail);
      }
      if (url.includes('/api/crmQuotes:preview')) {
        return jsonResponse({
          currency: 'CNY',
          taxIncluded: false,
          netTotal: '300.00',
          grossTotal: '339.00',
          requiresApproval: false,
          approvalLevel: 0,
          items: [
            {
              productCode: 'TEST-A', product: sampleProduct, spec: null,
              qty: '2', unitPrice: '100', discount: '1', taxRate: '0.13', subtotal: '200.00', net: '200.00', gross: '226.00',
            },
            {
              productCode: null, product: null, spec: '定制规格',
              qty: '1', unitPrice: '100', discount: '1', taxRate: '0.13', subtotal: '100.00', net: '100.00', gross: '113.00',
            },
          ],
        } satisfies QuotePreview);
      }
      return jsonResponse({});
    });

    render(<QuotesPage onOpenBlueprint={vi.fn()} />);
    fireEvent.click(await screen.findByText('Q-2026-001'));
    const readyDrawer = await screen.findByTestId('quote-editor-ready');
    await waitFor(() => expect(within(readyDrawer).getByText('示例产品')).toBeTruthy());

    // Add a custom spec line in drawer.
    fireEvent.click(within(readyDrawer).getByRole('button', { name: '非标规格' }));
    await waitFor(() => expect(within(readyDrawer).getByText('定制规格')).toBeTruthy());

    // Expand to full-page editor without losing the unsaved custom line or re-fetching.
    fireEvent.click(within(readyDrawer).getByRole('button', { name: '整页编辑' }));
    const fullPage = await screen.findByTestId('quote-fullpage-editor');
    expect(within(fullPage).getByText('示例产品')).toBeTruthy();
    expect(within(fullPage).getByText('定制规格')).toBeTruthy();
    expect(getCalls).toBe(1);
  });

  it('locks editing during in-flight draft save and re-saves subsequent edits before submit', async () => {
    const firstSave = deferred<Response>();
    const savePayloads: Array<{ lockVersion?: number; items?: unknown[] }> = [];
    const submitPayloads: Array<{ id?: string; lockVersion?: number }> = [];

    setupFetchMock((url, init) => {
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ rows: [draftSummary], total: 1, allowedActions: ['list', 'get', 'save', 'submit'] });
      }
      if (url.includes('/api/crmWorkbench:dealList')) return jsonResponse(dealListPayload);
      if (url.includes('/api/crmQuotes:products')) return jsonResponse({ rows: [sampleProduct], total: 1 });
      if (url.includes('/api/crmQuotes:get')) return jsonResponse(draftDetail);
      if (url.includes('/api/crmQuotes:preview')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { items?: unknown[] };
        const count = body.items?.length ?? 1;
        return jsonResponse({
          currency: 'CNY',
          taxIncluded: false,
          netTotal: count > 1 ? '300.00' : '200.00',
          grossTotal: count > 1 ? '339.00' : '226.00',
          requiresApproval: false,
          approvalLevel: 0,
          items: (body.items ?? []).map(() => ({
            productCode: 'TEST-A',
            product: sampleProduct,
            spec: null,
            qty: '1',
            unitPrice: '100',
            discount: '1',
            taxRate: '0.13',
            subtotal: '100.00',
            net: '100.00',
            gross: '113.00',
          })),
        } satisfies QuotePreview);
      }
      if (url.includes('/api/crmQuotes:save')) {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { lockVersion?: number; items?: unknown[] };
        savePayloads.push(payload);
        if (savePayloads.length === 1) return firstSave.promise;
        return jsonResponse({ ...draftSummary, lockVersion: 4, netTotal: '300.00', grossTotal: '339.00' });
      }
      if (url.includes('/api/crmQuotes:submit')) {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { id?: string; lockVersion?: number };
        submitPayloads.push(payload);
        return jsonResponse({ ...draftSummary, status: 'approved', lockVersion: 5, allowedActions: ['get'] });
      }
      return jsonResponse({});
    });

    render(<QuotesPage onOpenBlueprint={vi.fn()} />);
    fireEvent.click(await screen.findByText('Q-2026-001'));
    const readyDrawer = await screen.findByTestId('quote-editor-ready');
    await waitFor(() => expect(within(readyDrawer).getByText('示例产品')).toBeTruthy());

    fireEvent.click(within(readyDrawer).getByRole('button', { name: '整页编辑' }));
    const fullPage = await screen.findByTestId('quote-fullpage-editor');
    await waitFor(() => expect(within(fullPage).getByRole('button', { name: '提交确认' }).hasAttribute('disabled')).toBe(false));

    // Start saving draft; while in flight, all edit controls must be locked.
    fireEvent.click(within(fullPage).getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(savePayloads).toHaveLength(1));

    const addSpecBtn = within(fullPage).getByRole('button', { name: '非标规格' });
    expect(addSpecBtn.hasAttribute('disabled')).toBe(true);
    expect(within(fullPage).getByLabelText('有效期至').hasAttribute('disabled')).toBe(true);
    expect(within(fullPage).getByRole('button', { name: /移除行/ }).hasAttribute('disabled')).toBe(true);

    // Attempting to click add custom spec during save must not add a row.
    fireEvent.click(addSpecBtn);
    expect(within(fullPage).queryByText('定制规格')).toBeNull();

    // Finish first save -> editing unlocks.
    firstSave.resolve(jsonResponse({ ...draftSummary, lockVersion: 3 }));
    await waitFor(() => expect(within(fullPage).getByRole('button', { name: '非标规格' }).hasAttribute('disabled')).toBe(false));

    // Add a new line after save finishes, wait for preview, then submit.
    fireEvent.click(within(fullPage).getByRole('button', { name: '非标规格' }));
    await waitFor(() => expect(within(fullPage).getByText('定制规格')).toBeTruthy());
    await waitFor(() => expect(within(fullPage).getByTestId('quote-gross-total').textContent).toBe('¥339.00'));
    await waitFor(() => expect(within(fullPage).getByRole('button', { name: '提交确认' }).hasAttribute('disabled')).toBe(false));

    fireEvent.click(within(fullPage).getByRole('button', { name: '提交确认' }));
    await waitFor(() => expect(submitPayloads).toHaveLength(1));

    // Submit must save the 2-line draft first (lockVersion 3 -> 4), then submit lockVersion 4.
    expect(savePayloads).toHaveLength(2);
    expect(savePayloads[1].lockVersion).toBe(3);
    expect(savePayloads[1].items).toHaveLength(2);
    expect(submitPayloads[0]).toEqual({ id: '101', lockVersion: 4 });
  });

  it('discards out-of-order preview responses, displays floor approval without leaking rules, and guards submit while pending', async () => {
    const preview1 = deferred<Response>();
    const preview2 = deferred<Response>();
    let previewCount = 0;

    setupFetchMock(url => {
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ rows: [draftSummary], total: 1, allowedActions: ['list', 'get', 'save', 'submit'] });
      }
      if (url.includes('/api/crmWorkbench:dealList')) return jsonResponse(dealListPayload);
      if (url.includes('/api/crmQuotes:products')) return jsonResponse({ rows: [sampleProduct], total: 1 });
      if (url.includes('/api/crmQuotes:get')) return jsonResponse(draftDetail);
      if (url.includes('/api/crmQuotes:preview')) {
        previewCount += 1;
        return previewCount === 1 ? preview1.promise : preview2.promise;
      }
      return jsonResponse({});
    });

    render(<QuotesPage onOpenBlueprint={vi.fn()} />);
    fireEvent.click(await screen.findByText('Q-2026-001'));
    const editor = await screen.findByTestId('quote-editor-ready');

    // Preview #1 is pending -> submit must be disabled.
    await waitFor(() => expect(previewCount).toBe(1));
    expect(within(editor).getByRole('button', { name: '提交确认' }).hasAttribute('disabled')).toBe(true);

    // Trigger Preview #2 before Preview #1 finishes.
    fireEvent.click(within(editor).getByRole('button', { name: '非标规格' }));
    await waitFor(() => expect(previewCount).toBe(2));

    // Resolve newer Preview #2 first with approval required.
    preview2.resolve(jsonResponse({
      currency: 'CNY',
      taxIncluded: false,
      netTotal: '260.00',
      grossTotal: '293.80',
      requiresApproval: true,
      approvalLevel: 2,
      items: [],
    } satisfies QuotePreview));

    await waitFor(() => {
      expect(within(editor).getByTestId('quote-gross-total').textContent).toBe('¥293.80');
      expect(within(editor).getByTestId('floor-approval-banner').textContent).toContain('触发底价特批');
      expect(within(editor).getByTestId('floor-approval-banner').textContent).toContain('L2');
      expect(within(editor).getByRole('button', { name: '提交特批' }).hasAttribute('disabled')).toBe(false);
    });

    // Now resolve older Preview #1 with stale total -> MUST be discarded.
    preview1.resolve(jsonResponse({
      currency: 'CNY',
      taxIncluded: false,
      netTotal: '999.00',
      grossTotal: '999.00',
      requiresApproval: false,
      approvalLevel: 0,
      items: [],
    } satisfies QuotePreview));

    await new Promise(resolve => setTimeout(resolve, 20));
    expect(within(editor).getByTestId('quote-gross-total').textContent).toBe('¥293.80');
    expect(editor.textContent).not.toMatch(/floor|cost|margin|minDiscount|toDealRate/i);
  });

  it('preserves user input on 409 STALE and compares with latest version without auto-overwriting', async () => {
    let getCount = 0;
    setupFetchMock(url => {
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ rows: [draftSummary], total: 1, allowedActions: ['list', 'get', 'save', 'submit'] });
      }
      if (url.includes('/api/crmWorkbench:dealList')) return jsonResponse(dealListPayload);
      if (url.includes('/api/crmQuotes:products')) return jsonResponse({ rows: [sampleProduct], total: 1 });
      if (url.includes('/api/crmQuotes:get')) {
        getCount += 1;
        return jsonResponse(getCount === 1 ? draftDetail : { ...draftDetail, lockVersion: 5, grossTotal: '500.00' });
      }
      if (url.includes('/api/crmQuotes:preview')) {
        return jsonResponse({
          currency: 'CNY', taxIncluded: false, netTotal: '300.00', grossTotal: '339.00',
          requiresApproval: false, approvalLevel: 0, items: [],
        });
      }
      if (url.includes('/api/crmQuotes:save')) {
        return jsonResponse({ code: 'STALE' }, 409);
      }
      return jsonResponse({});
    });

    render(<QuotesPage onOpenBlueprint={vi.fn()} />);
    fireEvent.click(await screen.findByText('Q-2026-001'));
    const editor = await screen.findByTestId('quote-editor-ready');
    fireEvent.click(within(editor).getByRole('button', { name: '非标规格' }));
    await waitFor(() => expect(within(editor).getByText('定制规格')).toBeTruthy());

    fireEvent.click(within(editor).getByRole('button', { name: '保存草稿' }));
    const staleAlert = await screen.findByTestId('quote-stale-alert');
    expect(within(editor).getByText('定制规格')).toBeTruthy();

    fireEvent.click(within(staleAlert).getByRole('button', { name: '拉取最新版本对比' }));
    const diffBox = await screen.findByTestId('quote-version-diff');
    expect(diffBox.textContent).toContain('v5');
    // Local input is still preserved until user explicitly adopts latest.
    expect(within(editor).getByText('定制规格')).toBeTruthy();
  });

  it('hides export/send before approval and refreshes status on 409 BLOCKED', async () => {
    const pendingQuote: QuoteSummary = {
      ...draftSummary,
      id: '201',
      quoteNo: 'Q-2026-PEND',
      status: 'pending',
      allowedActions: ['get'],
    };
    const approvedQuote: QuoteSummary = {
      ...draftSummary,
      id: '202',
      quoteNo: 'Q-2026-APPR',
      status: 'approved',
      allowedActions: ['get', 'revise', 'void', 'export', 'send'],
    };
    let approvedGets = 0;

    setupFetchMock(url => {
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ rows: [pendingQuote, approvedQuote], total: 2, allowedActions: ['list', 'get', 'export', 'send'] });
      }
      if (url.includes('/api/crmWorkbench:dealList')) return jsonResponse(dealListPayload);
      if (url.includes('/api/crmQuotes:get?id=201')) return jsonResponse({ ...pendingQuote, items: draftDetail.items });
      if (url.includes('/api/crmQuotes:get?id=202')) {
        approvedGets += 1;
        return jsonResponse({
          ...approvedQuote,
          status: approvedGets > 1 ? 'expired' : 'approved',
          allowedActions: approvedGets > 1 ? ['get'] : approvedQuote.allowedActions,
          items: draftDetail.items,
        });
      }
      if (url.includes('/api/crmQuotes:send')) return jsonResponse({ code: 'BLOCKED' }, 409);
      return jsonResponse({});
    });

    render(<QuotesPage onOpenBlueprint={vi.fn()} />);

    // Pending quote has no export/send controls.
    fireEvent.click(await screen.findByText('Q-2026-PEND'));
    const pendingEditor = await screen.findByTestId('quote-editor-ready');
    expect(within(pendingEditor).queryByRole('button', { name: '正式导出' })).toBeNull();
    expect(within(pendingEditor).queryByRole('button', { name: '正式发出' })).toBeNull();

    // Approved quote hitting 409 BLOCKED refreshes status.
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    fireEvent.click(await screen.findByText('Q-2026-APPR'));
    const approvedEditor = await screen.findByTestId('quote-editor-ready');
    fireEvent.click(within(approvedEditor).getByRole('button', { name: '正式发出' }));
    await waitFor(() => expect(approvedGets).toBeGreaterThanOrEqual(2));
  });

  it('handles channel registration soft/hard conflict, out-of-order check, 409 DUPLICATE, and mandatory reject reason', async () => {
    const check1 = deferred<Response>();
    const check2 = deferred<Response>();
    let checkCalls = 0;
    const rejectBodies: Array<{ id: string; reason: string }> = [];

    const channelList: ChannelListResponse = {
      rows: [
        {
          id: '301',
          status: 'pending',
          customerName: '杭州样例机电有限公司',
          countryCode: 'CN',
          province: '浙江',
          city: '杭州',
          productCode: 'TEST-A',
          amount: '50000.00',
          expiresAt: '2027-02-01T00:00:00.000Z',
          allowedActions: ['get', 'approve', 'reject'],
        },
      ],
      total: 1,
      allowedActions: ['list', 'get', 'check', 'submit', 'approve', 'reject'],
    };

    setupFetchMock((url, init) => {
      if (url.includes('/api/crmQuotes:list')) return jsonResponse({ rows: [], total: 0, allowedActions: ['list', 'get'] });
      if (url.includes('/api/crmWorkbench:dealList')) return jsonResponse(dealListPayload);
      if (url.includes('/api/crmQuotes:products')) return jsonResponse({ rows: [sampleProduct], total: 1 });
      if (url.includes('/api/crmChannelRegistrations:list')) return jsonResponse(channelList);
      if (url.includes('/api/crmChannelRegistrations:check')) {
        checkCalls += 1;
        return checkCalls === 1 ? check1.promise : check2.promise;
      }
      if (url.includes('/api/crmChannelRegistrations:submit')) {
        return jsonResponse({ code: 'DUPLICATE' }, 409);
      }
      if (url.includes('/api/crmChannelRegistrations:reject')) {
        rejectBodies.push(JSON.parse(String(init?.body ?? '{}')));
        return jsonResponse({ ...channelList.rows[0], status: 'rejected', reason: '材料不全', allowedActions: ['get'] });
      }
      return jsonResponse({});
    });

    window.history.replaceState({}, '', '/crm/quotes?tab=channel');
    render(<QuotesPage onOpenBlueprint={vi.fn()} />);

    const panel = await screen.findByTestId('channel-panel');
    await waitFor(() => expect(within(panel).getByText('杭州样例机电有限公司')).toBeTruthy());

    // 1. Reject requires non-blank reason.
    fireEvent.click(within(panel).getByRole('button', { name: '驳回' }));
    const confirmReject = await screen.findByRole('button', { name: '确认驳回' });
    expect(confirmReject.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('驳回原因'), { target: { value: '材料不全' } });
    expect(confirmReject.hasAttribute('disabled')).toBe(false);
    fireEvent.click(confirmReject);
    await waitFor(() => expect(rejectBodies).toEqual([{ id: '301', reason: '材料不全' }]));

    // 2. Open new channel registration drawer and verify out-of-order check + 409 DUPLICATE form preservation.
    fireEvent.click(screen.getByRole('button', { name: '新建报备' }));
    const customerInput = await screen.findByLabelText('客户全称') as HTMLInputElement;
    const amountInput = screen.getByLabelText('预计金额') as HTMLInputElement;

    // Select product via hidden/select trigger.
    const productTrigger = screen.getByLabelText('选择产品型号');
    fireEvent.click(productTrigger);
    const productOption = await screen.findByRole('option', { name: /TEST-A/ });
    fireEvent.click(productOption);

    fireEvent.change(amountInput, { target: { value: '88000' } });
    fireEvent.change(customerInput, { target: { value: '测试客户甲公司' } });
    await waitFor(() => expect(checkCalls).toBe(1));

    // Change customer name -> triggers check #2.
    fireEvent.change(customerInput, { target: { value: '测试客户乙公司' } });
    await waitFor(() => expect(checkCalls).toBe(2));

    // Resolve check #2 (soft) first, then stale check #1 (hard).
    check2.resolve(jsonResponse({ conflict: 'soft' }));
    await screen.findByTestId('channel-conflict-soft');
    check1.resolve(jsonResponse({ conflict: 'hard' }));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.getByTestId('channel-conflict-soft')).toBeTruthy();

    // Submit hits 409 DUPLICATE -> preserves form input and prompts re-check.
    const submitBtn = screen.getByRole('button', { name: '提交报备' });
    expect(submitBtn.hasAttribute('disabled')).toBe(false);
    fireEvent.click(submitBtn);
    await screen.findByTestId('channel-duplicate-notice');
    expect(customerInput.value).toBe('测试客户乙公司');
  });

  it('enforces read-only masked summary for crm_global_viewer with zero write/approval/export controls', async () => {
    const maskedQuote: QuoteSummary = {
      id: '401',
      quoteNo: 'Q-2026-MASK',
      versionNo: 1,
      status: 'approved',
      currency: 'CNY',
      netTotal: '1000.00',
      grossTotal: '1130.00',
      expiresAt: '2027-03-01T00:00:00.000Z',
      allowedActions: ['get'],
    };

    setupFetchMock(url => {
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ rows: [maskedQuote], total: 1, allowedActions: ['list', 'get'] });
      }
      if (url.includes('/api/crmQuotes:get')) {
        return jsonResponse(maskedQuote);
      }
      if (url.includes('/api/crmWorkbench:dealList')) return jsonResponse({ items: [], total: 0 });
      return jsonResponse({});
    });

    render(<QuotesPage onOpenBlueprint={vi.fn()} />);
    const row = await screen.findByText('Q-2026-MASK');
    expect(screen.queryByRole('button', { name: '新建报价' })).toBeNull();

    fireEvent.click(row);
    const maskedView = await screen.findByTestId('quote-masked-view');
    expect(maskedView.textContent).toContain('Q-2026-MASK');
    expect(screen.queryByRole('button', { name: '保存草稿' })).toBeNull();
    expect(screen.queryByRole('button', { name: '提交确认' })).toBeNull();
    expect(screen.queryByRole('button', { name: '正式导出' })).toBeNull();
    expect(screen.queryByRole('button', { name: '正式发出' })).toBeNull();
    expect(screen.queryByRole('button', { name: '修订新版本' })).toBeNull();
  });
});
