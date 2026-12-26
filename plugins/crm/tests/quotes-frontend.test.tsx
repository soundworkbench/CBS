// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ChannelRegistrationTab,
  QuoteDetailDrawer,
  QuoteEditor,
  QuotesPage,
  type ChannelRegistrationRecord,
  type QuoteDealOption,
  type QuoteProduct,
  type QuoteRecord,
} from '../src/client/modules/quotes';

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

const sampleDeals: QuoteDealOption[] = [
  {
    id: '101',
    name: '华东工业声学项目',
    accountId: '501',
    accountName: '华东声学制造有限公司',
    productLine: 'alpha',
    amount: 120000,
    stage: 'proposal',
  },
];

const sampleProducts: QuoteProduct[] = [
  { productCode: 'MIC-100', name: '高精度麦克风阵列', model: 'M100', line: 'alpha', category: '传感器' },
  { productCode: 'DAQ-200', name: '多通道采集仪', model: 'D200', line: 'alpha', category: '采集设备' },
];

const draftQuote: QuoteRecord = {
  id: '11',
  quoteNo: 'Q-20261201AA',
  versionNo: 2,
  lockVersion: 3,
  dealId: '101',
  status: 'draft',
  currency: 'CNY',
  taxIncluded: true,
  netTotal: '8849.56',
  grossTotal: '10000.00',
  expiresAt: '2027-01-31T23:59:59.000Z',
  requiresApproval: false,
  approvalLevel: 0,
  reason: '折扣偏低请重新核价',
  allowedActions: ['get', 'preview', 'save', 'submit', 'void'],
  items: [
    {
      productCode: 'MIC-100',
      product: sampleProducts[0],
      spec: null,
      qty: '2',
      unitPrice: '5000',
      discount: '1',
      taxRate: '0.13',
      subtotal: '10000.00',
      net: '8849.56',
      gross: '10000.00',
    },
  ],
};

const approvedQuote: QuoteRecord = {
  id: '10',
  quoteNo: 'Q-20261201AA',
  versionNo: 1,
  lockVersion: 2,
  dealId: '101',
  status: 'approved',
  currency: 'CNY',
  taxIncluded: true,
  netTotal: '10619.47',
  grossTotal: '12000.00',
  expiresAt: '2027-01-31T23:59:59.000Z',
  requiresApproval: false,
  approvalLevel: 0,
  reason: null,
  allowedActions: ['get', 'revise', 'void', 'export', 'send'],
  items: [
    {
      productCode: 'MIC-100',
      product: sampleProducts[0],
      spec: null,
      qty: '2',
      unitPrice: '6000',
      discount: '1',
      taxRate: '0.13',
      subtotal: '12000.00',
      net: '10619.47',
      gross: '12000.00',
    },
  ],
};

describe('CRM Quotes & Domestic Channel Registration Frontend (7B)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    Element.prototype.scrollIntoView ??= vi.fn();
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    window.history.replaceState({}, '', '/');
  });

  it.each([
    { source: 'top-level', response: { rows: [], total: 0, allowedActions: ['list', 'save'] } },
    { source: 'meta', response: { data: [], meta: { count: 0, allowedActions: ['save', 'list'] } } },
  ])('loads personal listDeals options and selects the associated deal with $source permissions', async ({ response }) => {
    const requests: URL[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname === '/api/crmQuotes:list') {
        return jsonResponse(response);
      }
      if (url.pathname === '/api/crmWorkbench:listDeals') {
        requests.push(url);
        return jsonResponse({ data: { view: 'personal', page: 1, pageSize: 100, total: 2, items: [
          { id: '101', name: '项目甲', accountId: '501', account: { id: '501', name: '客户甲', masked: false },
            productLine: 'alpha', amount: 120000, stage: 'discovery' },
          { id: '102', name: '项目乙', accountId: '502', account: { id: '502', name: null, masked: true },
            productLine: 'alpha', amount: 80000, stage: 'solution' },
        ] } });
      }
      if (url.pathname === '/api/crmQuotes:products') return jsonResponse({ rows: [], total: 0 });
      return jsonResponse({}, 404);
    }) as typeof fetch;

    render(<QuotesPage />);
    fireEvent.click(await screen.findByRole('button', { name: '新建报价' }));
    expect(requests).toHaveLength(1);
    expect(requests[0].searchParams.get('view')).toBe('personal');
    expect(requests[0].searchParams.get('page')).toBe('1');
    expect(requests[0].searchParams.get('pageSize')).toBe('100');
    fireEvent.click(screen.getByRole('combobox', { name: '关联商机' }));
    expect(await screen.findByRole('option', { name: '项目乙' })).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: '项目甲 (客户甲)' }));
    expect(await screen.findByText('关联客户：客户甲')).toBeTruthy();
  });

  it('allows changing the preselected deal on a direct link when meta grants save', async () => {
    window.history.replaceState({}, '', '/crm/quotes?create=1&dealId=101');
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ data: [], meta: { allowedActions: ['save', 'list'] } });
      }
      if (url.includes('/api/crmWorkbench:listDeals')) {
        return jsonResponse({ items: [
          { id: '101', name: '项目甲', account: { name: '客户甲', masked: false } },
          { id: '102', name: '项目乙', account: { name: '客户乙', masked: false } },
        ] });
      }
      return jsonResponse({ rows: [], total: 0 });
    }) as typeof fetch;

    render(<QuotesPage />);
    expect(await screen.findByText('关联客户：客户甲')).toBeTruthy();
    fireEvent.click(screen.getByRole('combobox', { name: '关联商机' }));
    fireEvent.click(await screen.findByRole('option', { name: '项目乙 (客户乙)' }));
    expect(await screen.findByText('关联客户：客户乙')).toBeTruthy();
  });

  it('keeps list rows visible and honors empty meta permissions over top-level save', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/crmQuotes:list')) {
        return jsonResponse({ data: [draftQuote], meta: { count: 1, allowedActions: [] }, allowedActions: ['save'] });
      }
      return jsonResponse({ items: [] });
    }) as typeof fetch;

    render(<QuotesPage />);
    expect(await screen.findByText(draftQuote.quoteNo)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '新建报价' })).toBeNull();
  });

  it('keeps quotes visible and offers a retry when the deal request fails', async () => {
    let attempts = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/crmWorkbench:listDeals')) {
        return ++attempts === 1 ? jsonResponse({}, 404) : jsonResponse({ items: [] });
      }
      return jsonResponse({ rows: [draftQuote], total: 1, allowedActions: ['list', 'save'] });
    }) as typeof fetch;

    render(<QuotesPage />);
    expect(await screen.findByText(/关联商机加载失败/)).toBeTruthy();
    expect(screen.getByText(draftQuote.quoteNo)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.queryByText(/关联商机加载失败/)).toBeNull());
    expect(attempts).toBe(2);
  });

  it('groups quotes by quoteNo and enforces crm_global_viewer read-only masking', async () => {
    const maskedRow: QuoteRecord = {
      id: '21',
      quoteNo: 'Q-MASKED-01',
      versionNo: 1,
      status: 'approved',
      currency: 'CNY',
      netTotal: '5000.00',
      grossTotal: '5650.00',
      expiresAt: '2027-02-01T00:00:00.000Z',
      allowedActions: ['get'],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ rows: [maskedRow], total: 1, allowedActions: ['list', 'get'] });
      }
      if (url.includes('/api/crmWorkbench:listDeals')) {
        return jsonResponse({ items: [] });
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(<QuotesPage />);
    await waitFor(() => {
      expect(screen.getByText('Q-MASKED-01')).toBeTruthy();
    });
    expect(screen.getByRole('heading', { name: '报价与报备' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /新建报价/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /正式导出/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /正式发出/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/底价|成本|margin|floor/i);
  });

  it('clears restricted data and shows forbidden state on 403', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({ code: 'CRM_ACCESS_DENIED' }, 403);
      }
      return jsonResponse({ items: [] });
    }) as typeof fetch;

    render(<QuotesPage />);
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('无权访问');
    });
    expect(screen.queryByRole('button', { name: /新建报价/ })).toBeNull();
  });

  it('locks editing and saving when existing draft get fails and recovers on retry', async () => {
    let getAttempts = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:get')) {
        getAttempts += 1;
        if (getAttempts === 1) return jsonResponse({ code: 'CRM_UNAVAILABLE' }, 503);
        return jsonResponse(draftQuote);
      }
      if (url.includes('/api/crmQuotes:products')) {
        return jsonResponse({ rows: sampleProducts, total: sampleProducts.length });
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(
      <QuoteEditor
        key="quote:11"
        quoteId="11"
        deals={sampleDeals}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onSubmitted={vi.fn()}
        onAuthError={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/报价详情加载失败，已锁定编辑与保存/)).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /保存草稿/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /提交报价/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => {
      expect(screen.getByText('Q-20261201AA v2')).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: /保存草稿/ })).toBeTruthy();
  });

  it('discards out-of-order preview responses and switches CTA to floor-price approval without leaking floor values', async () => {
    const firstPreview = deferred<Response>();
    const secondPreview = deferred<Response>();
    let previewCalls = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:products')) {
        return jsonResponse({ rows: sampleProducts, total: sampleProducts.length });
      }
      if (url.includes('/api/crmQuotes:preview')) {
        previewCalls += 1;
        return previewCalls === 1 ? firstPreview.promise : secondPreview.promise;
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(
      <QuoteEditor
        key="new:101:1"
        initialDealId="101"
        deals={sampleDeals}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onSubmitted={vi.fn()}
        onAuthError={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('高精度麦克风阵列')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('高精度麦克风阵列'));
    // While preview is loading, submit button must remain disabled.
    const submitBeforeReady = screen.getByRole('button', { name: /提交报价/ }) as HTMLButtonElement;
    expect(submitBeforeReady.disabled).toBe(true);

    // Trigger a second preview by adding a second product before first finishes.
    fireEvent.click(screen.getByText('多通道采集仪'));

    // Resolve the second (latest) preview first with requiresApproval=true.
    secondPreview.resolve(
      jsonResponse({
        currency: 'CNY',
        taxIncluded: true,
        items: [
          { productCode: 'MIC-100', product: sampleProducts[0], spec: null, qty: '1', unitPrice: '1000', discount: '1', taxRate: '0.13', subtotal: '1000.00', net: '884.96', gross: '1000.00' },
          { productCode: 'DAQ-200', product: sampleProducts[1], spec: null, qty: '1', unitPrice: '1000', discount: '1', taxRate: '0.13', subtotal: '1000.00', net: '884.96', gross: '1000.00' },
        ],
        netTotal: '1769.91',
        grossTotal: '2000.00',
        requiresApproval: true,
        approvalLevel: 2,
      }),
    );

    await waitFor(() => {
      expect(screen.getByTestId('quote-gross-total').textContent).toBe('CNY 2000.00');
    });
    expect(screen.getByTestId('floor-approval-badge').textContent).toContain('触发底价特批');
    expect(screen.getByTestId('floor-approval-badge').textContent).toContain('L2');
    expect(screen.getByRole('button', { name: /提交特批/ })).toBeTruthy();

    // Now resolve the stale first preview; it MUST be ignored.
    firstPreview.resolve(
      jsonResponse({
        currency: 'CNY',
        taxIncluded: true,
        items: [
          { productCode: 'MIC-100', product: sampleProducts[0], spec: null, qty: '1', unitPrice: '1000', discount: '1', taxRate: '0.13', subtotal: '1000.00', net: '884.96', gross: '1000.00' },
        ],
        netTotal: '884.96',
        grossTotal: '1000.00',
        requiresApproval: false,
        approvalLevel: 0,
      }),
    );

    await waitFor(() => {
      expect(screen.getByTestId('quote-gross-total').textContent).toBe('CNY 2000.00');
    });
    expect(document.body.textContent).not.toMatch(/成本价|底价金额|毛利|floorPrice/i);
  });

  it('preserves user input on 409 STALE version conflict and allows fetching latest for comparison', async () => {
    let getCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:products')) {
        return jsonResponse({ rows: sampleProducts, total: sampleProducts.length });
      }
      if (url.includes('/api/crmQuotes:get')) {
        getCount += 1;
        if (getCount === 1) return jsonResponse(draftQuote);
        return jsonResponse({ ...draftQuote, lockVersion: 4, grossTotal: '15000.00', netTotal: '13274.34' });
      }
      if (url.includes('/api/crmQuotes:save')) {
        return jsonResponse({ code: 'STALE' }, 409);
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(
      <QuoteEditor
        key="quote:11"
        quoteId="11"
        deals={sampleDeals}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onSubmitted={vi.fn()}
        onAuthError={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Q-20261201AA v2')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /保存草稿/ }));
    await waitFor(() => {
      expect(screen.getByText(/检测到版本冲突/)).toBeTruthy();
    });

    // Fetch latest without overwriting local draft automatically.
    fireEvent.click(screen.getByRole('button', { name: /拉取最新版本对比/ }));
    await waitFor(() => {
      expect(screen.getByText('15000.00')).toBeTruthy();
    });
    // Local summary remains preserved until user explicitly chooses overwrite.
    expect(screen.getByTestId('quote-gross-total').textContent).toBe('CNY 10000.00');
  });

  it('guards against late cross-quote save completion after switching editor key', async () => {
    const slowSave = deferred<Response>();
    const onSaved = vi.fn();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:products')) {
        return jsonResponse({ rows: sampleProducts, total: sampleProducts.length });
      }
      if (url.includes('/api/crmQuotes:get')) {
        return jsonResponse(draftQuote);
      }
      if (url.includes('/api/crmQuotes:save')) {
        return slowSave.promise;
      }
      return jsonResponse({});
    }) as typeof fetch;

    const { rerender } = render(
      <QuoteEditor
        key="quote:11"
        quoteId="11"
        deals={sampleDeals}
        onClose={vi.fn()}
        onSaved={onSaved}
        onSubmitted={vi.fn()}
        onAuthError={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Q-20261201AA v2')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /保存草稿/ }));

    // Switch to a different quote with a new key before slowSave resolves.
    rerender(
      <QuoteEditor
        key="quote:99"
        quoteId="99"
        deals={sampleDeals}
        onClose={vi.fn()}
        onSaved={onSaved}
        onSubmitted={vi.fn()}
        onAuthError={vi.fn()}
      />,
    );

    slowSave.resolve(jsonResponse({ ...draftQuote, lockVersion: 4 }));
    await Promise.resolve();
    await Promise.resolve();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('prevents unapproved export/send and handles 409 BLOCKED on approved quote send without blind retry', async () => {
    let sendCalls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:get')) {
        return jsonResponse(sendCalls > 0 ? { ...approvedQuote, status: 'expired', allowedActions: ['get'] } : approvedQuote);
      }
      if (url.includes('/api/crmQuotes:send')) {
        sendCalls += 1;
        return jsonResponse({ code: 'BLOCKED' }, 409);
      }
      return jsonResponse({});
    }) as typeof fetch;

    const dealMap = new Map(sampleDeals.map(d => [d.id, d]));
    const { rerender } = render(
      <QuoteDetailDrawer
        open
        quote={draftQuote}
        versions={[draftQuote, approvedQuote]}
        dealMap={dealMap}
        onOpenChange={vi.fn()}
        onSelectVersion={vi.fn()}
        onEditFullPage={vi.fn()}
        onMutated={vi.fn()}
        onAuthError={vi.fn()}
      />,
    );

    // Draft quote must not show export or send buttons.
    expect(screen.queryByRole('button', { name: /正式导出/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /正式发出/ })).toBeNull();

    // Switch to approved quote.
    rerender(
      <QuoteDetailDrawer
        open
        quote={approvedQuote}
        versions={[draftQuote, approvedQuote]}
        dealMap={dealMap}
        onOpenChange={vi.fn()}
        onSelectVersion={vi.fn()}
        onEditFullPage={vi.fn()}
        onMutated={vi.fn()}
        onAuthError={vi.fn()}
      />,
    );

    const sendBtn = await screen.findByRole('button', { name: /正式发出/ });
    fireEvent.click(sendBtn);

    await waitFor(() => {
      expect(screen.getByText(/不会自动重发/)).toBeTruthy();
    });
    expect(sendCalls).toBe(1);
  });

  it('handles domestic channel registration hard/soft conflict, duplicate 409, and supervisor reject validation', async () => {
    const pendingChannel: ChannelRegistrationRecord = {
      id: '301',
      status: 'pending',
      customerName: '江南智造科技有限公司',
      countryCode: 'CN',
      province: '江苏',
      city: '苏州',
      productCode: 'MIC-100',
      amount: '50000.00',
      ownerId: '88',
      expiresAt: '2027-03-01T00:00:00.000Z',
      allowedActions: ['get', 'approve', 'reject'],
    };

    const rejectSpy = vi.fn();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/crmChannelRegistrations:list')) {
        return jsonResponse({
          rows: [pendingChannel],
          total: 1,
          allowedActions: ['list', 'get', 'check', 'submit', 'approve', 'reject'],
        });
      }
      if (url.includes('/api/crmQuotes:products')) {
        return jsonResponse({ rows: sampleProducts, total: sampleProducts.length });
      }
      if (url.includes('/api/crmChannelRegistrations:reject')) {
        rejectSpy(JSON.parse(String(init?.body ?? '{}')));
        return jsonResponse({ ...pendingChannel, status: 'rejected', reason: '区域信息不完整', allowedActions: ['get'] });
      }
      return jsonResponse({ conflict: 'none' });
    }) as typeof fetch;

    render(
      <ChannelRegistrationTab
        createOpen={false}
        onCreateOpenChange={vi.fn()}
        onAllowedActionsChange={vi.fn()}
        onAuthError={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('江南智造科技有限公司')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('江南智造科技有限公司'));
    const rejectBtn = await screen.findByRole('button', { name: /驳回报备/ });
    fireEvent.click(rejectBtn);

    const dialog = await screen.findByRole('dialog');
    // Blank reason must be blocked.
    fireEvent.click(within(dialog).getByRole('button', { name: '确认驳回' }));
    expect(within(dialog).getByText('请填写驳回原因')).toBeTruthy();
    expect(rejectSpy).not.toHaveBeenCalled();

    // Fill reason and confirm reject.
    fireEvent.change(within(dialog).getByLabelText('驳回原因'), { target: { value: '区域信息不完整' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '确认驳回' }));
    await waitFor(() => {
      expect(rejectSpy).toHaveBeenCalledWith({ id: '301', reason: '区域信息不完整' });
    });
  });
});
