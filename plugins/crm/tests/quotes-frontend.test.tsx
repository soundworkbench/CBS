// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuotesWorkspace } from '../src/client/modules/quotes/QuotesWorkspace';
import {
  getCityOptions,
  normalizeCityValue,
  normalizeProvinceValue,
} from '../src/client/modules/quotes/geography-options';
import type {
  ChannelRegistrationRecord,
  QuotePreviewResponse,
  QuoteProduct,
  QuoteRecord,
} from '../src/client/modules/quotes/types';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_PRODUCTS: QuoteProduct[] = [
  {
    productCode: 'SPK-100',
    name: '主控声学模块',
    line: 'alpha',
    category: '核心模组',
    model: 'M-100',
  },
  {
    productCode: 'AMP-200',
    name: '功放驱动单元',
    line: 'alpha',
    category: '功放系列',
    model: 'M-200',
  },
];

const SAMPLE_DEALS = [
  {
    id: '10',
    name: '华东声学总成项目',
    accountId: '101',
    account: { id: '101', name: '华东声学制造有限公司', masked: false },
    productLine: 'alpha',
    stage: 'proposal',
    amount: 120000,
  },
];

function makeQuote(overrides: Partial<QuoteRecord> = {}): QuoteRecord {
  return {
    id: '1',
    quoteNo: 'Q-2026121601',
    versionNo: 1,
    status: 'draft',
    currency: 'CNY',
    netTotal: '100.00',
    grossTotal: '113.00',
    expiresAt: '2027-01-15T23:59:59.000Z',
    lockVersion: 1,
    dealId: '10',
    taxIncluded: false,
    requiresApproval: false,
    approvalLevel: 0,
    reason: null,
    allowedActions: ['get', 'preview', 'save', 'submit', 'void'],
    items: [
      {
        productCode: 'SPK-100',
        product: SAMPLE_PRODUCTS[0],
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

function makeChannel(
  overrides: Partial<ChannelRegistrationRecord> = {},
): ChannelRegistrationRecord {
  return {
    id: '201',
    status: 'pending',
    customerName: '浙江示例音频科技有限公司',
    countryCode: 'CN',
    province: '浙江',
    city: '杭州',
    productCode: 'SPK-100',
    amount: '88000.00',
    ownerId: '4',
    reason: null,
    startsAt: null,
    expiresAt: '2027-03-01T23:59:59.000Z',
    allowedActions: ['get', 'approve', 'reject'],
    ...overrides,
  };
}

function makePreview(overrides: Partial<QuotePreviewResponse> = {}): QuotePreviewResponse {
  return {
    currency: 'CNY',
    taxIncluded: false,
    items: [
      {
        productCode: 'SPK-100',
        product: SAMPLE_PRODUCTS[0],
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
    netTotal: '100.00',
    grossTotal: '113.00',
    requiresApproval: false,
    approvalLevel: 0,
    ...overrides,
  };
}

function setupDefaultRouter(handlers: {
  quotes?: QuoteRecord[];
  quoteActions?: string[];
  channels?: ChannelRegistrationRecord[];
  channelActions?: string[];
  products?: QuoteProduct[];
  onPreview?: (body: Record<string, unknown>, callIndex: number) => Promise<Response> | Response;
  onSave?: (body: Record<string, unknown>) => Promise<Response> | Response;
  onSubmitQuote?: (body: Record<string, unknown>) => Promise<Response> | Response;
  onRevise?: (body: Record<string, unknown>) => Promise<Response> | Response;
  onVoid?: (body: Record<string, unknown>) => Promise<Response> | Response;
  onExport?: (body: Record<string, unknown>) => Promise<Response> | Response;
  onSend?: (body: Record<string, unknown>) => Promise<Response> | Response;
  onGetQuote?: (id: string) => Promise<Response> | Response;
  onGetChannel?: (id: string) => Promise<Response> | Response;
  onChannelCheck?: (body: Record<string, unknown>, callIndex: number) => Promise<Response> | Response;
  onChannelSubmit?: (body: Record<string, unknown>) => Promise<Response> | Response;
  onChannelApprove?: (body: Record<string, unknown>) => Promise<Response> | Response;
  onChannelReject?: (body: Record<string, unknown>) => Promise<Response> | Response;
  onGetDeal?: (dealId: string) => Promise<Response> | Response;
  onTimeline?: () => Promise<Response> | Response;
}) {
  let previewCount = 0;
  let channelCheckCount = 0;
  const quotes = handlers.quotes ?? [makeQuote()];
  const channels = handlers.channels ?? [makeChannel()];
  const products = handlers.products ?? SAMPLE_PRODUCTS;

  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const body =
      init?.body && typeof init.body === 'string'
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};

    if (url.includes('/api/crmQuotes:list')) {
      return jsonResponse({
        rows: quotes,
        total: quotes.length,
        allowedActions: handlers.quoteActions ?? [
          'list',
          'get',
          'products',
          'preview',
          'save',
          'submit',
          'revise',
          'void',
          'export',
          'send',
        ],
      });
    }
    if (url.includes('/api/crmQuotes:get')) {
      const id = new URL(url, 'http://localhost').searchParams.get('id') ?? '';
      if (handlers.onGetQuote) return handlers.onGetQuote(id);
      const found = quotes.find(item => item.id === id) ?? quotes[0];
      return jsonResponse(found);
    }
    if (url.includes('/api/crmQuotes:products')) {
      return jsonResponse({ rows: products, total: products.length });
    }
    if (url.includes('/api/crmQuotes:preview')) {
      previewCount += 1;
      if (handlers.onPreview) return handlers.onPreview(body, previewCount);
      return jsonResponse(makePreview());
    }
    if (url.includes('/api/crmQuotes:save')) {
      if (handlers.onSave) return handlers.onSave(body);
      return jsonResponse(makeQuote({ lockVersion: 2 }));
    }
    if (url.includes('/api/crmQuotes:submit')) {
      if (handlers.onSubmitQuote) return handlers.onSubmitQuote(body);
      return jsonResponse(
        makeQuote({
          status: 'approved',
          lockVersion: 3,
          allowedActions: ['get', 'revise', 'void', 'export', 'send'],
        }),
      );
    }
    if (url.includes('/api/crmQuotes:revise')) {
      if (handlers.onRevise) return handlers.onRevise(body);
      return jsonResponse(
        makeQuote({
          id: '2',
          versionNo: 2,
          status: 'draft',
          lockVersion: 1,
          allowedActions: ['get', 'preview', 'save', 'submit', 'void'],
        }),
      );
    }
    if (url.includes('/api/crmQuotes:void')) {
      if (handlers.onVoid) return handlers.onVoid(body);
      return jsonResponse(makeQuote({ status: 'void', reason: String(body.reason ?? ''), allowedActions: ['get'] }));
    }
    if (url.includes('/api/crmQuotes:export')) {
      if (handlers.onExport) return handlers.onExport(body);
      return jsonResponse({
        id: '1',
        quoteNo: 'Q-2026121601',
        versionNo: 1,
        lockVersion: 3,
        status: 'approved',
        expiresAt: '2027-01-15T23:59:59.000Z',
        currency: 'CNY',
        taxIncluded: false,
        netTotal: '100.00',
        grossTotal: '113.00',
        items: makeQuote().items,
      });
    }
    if (url.includes('/api/crmQuotes:send')) {
      if (handlers.onSend) return handlers.onSend(body);
      return jsonResponse({ id: '1', status: 'approved', sent: true });
    }
    if (url.includes('/api/crmChannelRegistrations:list')) {
      return jsonResponse({
        rows: channels,
        total: channels.length,
        allowedActions: handlers.channelActions ?? ['list', 'get', 'check', 'submit', 'approve', 'reject'],
      });
    }
    if (url.includes('/api/crmChannelRegistrations:get')) {
      const id = new URL(url, 'http://localhost').searchParams.get('id') ?? '';
      if (handlers.onGetChannel) return handlers.onGetChannel(id);
      const found = channels.find(item => item.id === id) ?? channels[0];
      return jsonResponse(found);
    }
    if (url.includes('/api/crmChannelRegistrations:check')) {
      channelCheckCount += 1;
      if (handlers.onChannelCheck) return handlers.onChannelCheck(body, channelCheckCount);
      return jsonResponse({ conflict: 'none' });
    }
    if (url.includes('/api/crmChannelRegistrations:submit')) {
      if (handlers.onChannelSubmit) return handlers.onChannelSubmit(body);
      return jsonResponse(makeChannel({ id: '202', status: 'pending', conflict: 'none' }));
    }
    if (url.includes('/api/crmChannelRegistrations:approve')) {
      if (handlers.onChannelApprove) return handlers.onChannelApprove(body);
      return jsonResponse(
        makeChannel({
          status: 'approved',
          startsAt: '2026-12-16T02:00:00.000Z',
          expiresAt: '2027-03-01T23:59:59.000Z',
          allowedActions: ['get'],
        }),
      );
    }
    if (url.includes('/api/crmChannelRegistrations:reject')) {
      if (handlers.onChannelReject) return handlers.onChannelReject(body);
      return jsonResponse(
        makeChannel({
          status: 'rejected',
          reason: String(body.reason ?? ''),
          allowedActions: ['get'],
        }),
      );
    }
    if (url.includes('/api/crmWorkbench:listDeals')) {
      return jsonResponse({ items: SAMPLE_DEALS, total: SAMPLE_DEALS.length });
    }
    if (url.includes('/api/crmWorkbench:getDeal')) {
      const dealId = new URL(url, 'http://localhost').searchParams.get('dealId') ?? '10';
      if (handlers.onGetDeal) return handlers.onGetDeal(dealId);
      return jsonResponse({ deal: { ...SAMPLE_DEALS[0], amount: 11300 } });
    }
    if (url.includes('/api/crmWorkbench:timeline')) {
      if (handlers.onTimeline) return handlers.onTimeline();
      return jsonResponse({ items: [] });
    }
    return jsonResponse({ code: 'NOT_FOUND' }, 404);
  });
}

describe('quotes-frontend', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/crm/quotes');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('groups multi-version quotes by quoteNo, renders monospace code and opens DetailDrawer to full-page edit', async () => {
    setupDefaultRouter({
      quotes: [
        makeQuote({ id: '1', quoteNo: 'Q-2026121601', versionNo: 1, status: 'expired' }),
        makeQuote({ id: '2', quoteNo: 'Q-2026121601', versionNo: 2, status: 'draft' }),
      ],
    });

    render(<QuotesWorkspace />);

    const listSection = await screen.findByTestId('quotes-list-section');
    await waitFor(() => {
      expect(within(listSection).getAllByText('Q-2026121601')).toHaveLength(2);
      expect(within(listSection).getAllByText(/华东声学制造有限公司/)).toHaveLength(2);
    });
    expect(within(listSection).getByText('共 2 版')).toBeTruthy();
    expect(within(listSection).getByText('已失效')).toBeTruthy();
    expect(within(listSection).getByText('草稿')).toBeTruthy();

    fireEvent.click(within(listSection).getAllByText('Q-2026121601')[0]);
    const editor = await screen.findByTestId('quote-editor-panel');
    expect(within(editor).getByText('只读产品树')).toBeTruthy();

    fireEvent.click(within(editor).getByRole('button', { name: '整页编辑' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '返回列表' })).toBeTruthy();
    });
  });

  it('discards out-of-order preview responses, blocks submit on preview error, and shows floor-price approval without leaking rules', async () => {
    let resolveFirst!: (res: Response) => void;
    let resolveSecond!: (res: Response) => void;

    setupDefaultRouter({
      quotes: [],
      onPreview: (_body, index) => {
        if (index === 1) {
          return new Promise<Response>(resolve => {
            resolveFirst = resolve;
          });
        }
        if (index === 2) {
          return new Promise<Response>(resolve => {
            resolveSecond = resolve;
          });
        }
        return jsonResponse({ code: 'PRICING_UNAVAILABLE', message: 'floor=80 cost=50 margin=0.2' }, 503);
      },
    });

    render(<QuotesWorkspace />);

    const createBtn = await screen.findByRole('button', { name: '新建报价' });
    fireEvent.click(createBtn);

    const tree = await screen.findByTestId('quote-product-tree');
    fireEvent.click(within(tree).getByRole('button', { name: /主控声学模块/ }));

    // Trigger second preview before first finishes.
    const priceInput = await screen.findByLabelText('第 1 行单价');
    fireEvent.change(priceInput, { target: { value: '75' } });

    // Resolve newer request first (triggers floor-price approval).
    resolveSecond(
      jsonResponse(
        makePreview({
          netTotal: '75.00',
          grossTotal: '84.75',
          requiresApproval: true,
          approvalLevel: 2,
        }),
      ),
    );

    const banner = await screen.findByTestId('floor-price-approval-banner');
    expect(banner.textContent).toContain('触发底价特批');
    expect(banner.textContent).toContain('审批级别：L2');
    expect(screen.getByRole('button', { name: '提交特批' })).toBeTruthy();

    // Now resolve the stale first request; it MUST be discarded.
    resolveFirst(
      jsonResponse(
        makePreview({
          netTotal: '999.00',
          grossTotal: '1128.87',
          requiresApproval: false,
          approvalLevel: 0,
        }),
      ),
    );

    await waitFor(() => {
      const summary = screen.getByTestId('quote-sticky-summary');
      expect(summary.textContent).toContain('84.75');
      expect(summary.textContent).not.toContain('1128.87');
    });

    // Trigger 3rd preview which fails with raw backend pricing terms; UI must NOT leak them and must disable submit.
    fireEvent.change(priceInput, { target: { value: '70' } });
    await waitFor(() => {
      expect(screen.getByText('当前币种报价计算服务暂不可用，请稍后重试')).toBeTruthy();
    });
    const editorText = screen.getByTestId('quote-editor-panel').textContent ?? '';
    expect(editorText).not.toMatch(/floor|cost|margin|minDiscount|toDealRate/i);
    const submitBtn = screen.getByRole('button', { name: /提交/ }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
  });

  it('preserves user input on 409 STALE conflict and loads latest version diff without auto-overwriting', async () => {
    const serverLatest = makeQuote({
      id: '1',
      lockVersion: 4,
      grossTotal: '226.00',
      expiresAt: '2027-02-20T23:59:59.000Z',
    });

    setupDefaultRouter({
      quotes: [makeQuote()],
      onSave: () => jsonResponse({ code: 'STALE' }, 409),
      onGetQuote: () => jsonResponse(serverLatest),
    });

    render(<QuotesWorkspace />);
    const listSection = await screen.findByTestId('quotes-list-section');
    fireEvent.click(within(listSection).getByText('Q-2026121601'));

    const qtyInput = (await screen.findByLabelText('第 1 行数量')) as HTMLInputElement;
    fireEvent.change(qtyInput, { target: { value: '5' } });

    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    const conflictAlert = await screen.findByTestId('quote-stale-conflict');
    expect(conflictAlert.textContent).toContain('您的输入已保留');
    expect(qtyInput.value).toBe('5');

    fireEvent.click(within(conflictAlert).getByRole('button', { name: '拉取最新版本对比' }));
    const diff = await screen.findByTestId('quote-version-diff');
    expect(diff.textContent).toContain('226.00');
    // User input is still preserved, never auto-overwritten.
    expect(qtyInput.value).toBe('5');
  });

  it('blocks export/send before approved, handles 409 BLOCKED on export by refreshing status, and refreshes deal & timeline on approval', async () => {
    const getDealSpy = vi.fn(() => jsonResponse({ deal: { ...SAMPLE_DEALS[0], amount: 11300 } }));
    const timelineSpy = vi.fn(() => jsonResponse({ items: [] }));
    let quoteState: QuoteRecord = makeQuote({ status: 'draft', lockVersion: 1 });

    setupDefaultRouter({
      quotes: [quoteState],
      onGetQuote: () => jsonResponse(quoteState),
      onSave: () => {
        quoteState = makeQuote({ status: 'draft', lockVersion: 2 });
        return jsonResponse(quoteState);
      },
      onSubmitQuote: () => {
        quoteState = makeQuote({
          status: 'approved',
          lockVersion: 3,
          allowedActions: ['get', 'revise', 'void', 'export', 'send'],
        });
        return jsonResponse(quoteState);
      },
      onExport: () => {
        quoteState = makeQuote({
          status: 'expired',
          lockVersion: 4,
          allowedActions: ['get'],
        });
        return jsonResponse({ code: 'BLOCKED' }, 409);
      },
      onGetDeal: getDealSpy,
      onTimeline: timelineSpy,
    });

    render(<QuotesWorkspace />);
    const listSection = await screen.findByTestId('quotes-list-section');
    fireEvent.click(within(listSection).getByText('Q-2026121601'));

    await screen.findByTestId('quote-editor-panel');
    // Before approval, export & send buttons MUST NOT be rendered.
    expect(screen.queryByRole('button', { name: '正式导出' })).toBeNull();
    expect(screen.queryByRole('button', { name: '正式发出' })).toBeNull();

    // Wait for preview ready then submit.
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: '提交报价' }) as HTMLButtonElement;
      expect(btn.disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: '提交报价' }));

    await waitFor(() => {
      expect(getDealSpy).toHaveBeenCalledWith('10');
      expect(timelineSpy).toHaveBeenCalledTimes(1);
    });

    // Now approved: export button is visible; clicking triggers 409 BLOCKED and refreshes status to expired.
    const exportBtn = await screen.findByRole('button', { name: '正式导出' });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(screen.getByText(/禁止执行正式导出或发出/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: '正式导出' })).toBeNull();
    });
  });

  it('handles channel registration 4-dimension dedup (hard/soft/out-of-order), 409 DUPLICATE, and manager approve/reject', async () => {
    let resolveSlowCheck!: (res: Response) => void;
    let resolveFastCheck!: (res: Response) => void;

    setupDefaultRouter({
      channels: [makeChannel({ id: '201', status: 'pending' })],
      onChannelCheck: (_body, idx) => {
        if (idx === 1) {
          return new Promise<Response>(resolve => {
            resolveSlowCheck = resolve;
          });
        }
        if (idx === 2) {
          return new Promise<Response>(resolve => {
            resolveFastCheck = resolve;
          });
        }
        return jsonResponse({ conflict: 'soft' });
      },
      onChannelSubmit: () => jsonResponse({ code: 'DUPLICATE' }, 409),
    });

    render(<QuotesWorkspace />);
    fireEvent.click(await screen.findByRole('tab', { name: '渠道报备' }));

    const channelTab = await screen.findByTestId('channel-registration-tab');
    fireEvent.click(within(channelTab).getByRole('button', { name: '新建渠道报备' }));

    const customerInput = await screen.findByLabelText('客户全称');
    const amountInput = screen.getByLabelText('预计金额');
    fireEvent.change(amountInput, { target: { value: '50000' } });
    fireEvent.change(customerInput, { target: { value: '甲渠道示例客户' } });

    // Change dimension before first check finishes: clears old hint & starts second check.
    fireEvent.change(customerInput, { target: { value: '乙渠道示例客户' } });

    // Resolve 2nd check as hard conflict.
    resolveFastCheck(jsonResponse({ conflict: 'hard' }));
    const hardBanner = await screen.findByTestId('channel-conflict-banner');
    expect(hardBanner.textContent).toContain('硬冲突');
    expect((screen.getByRole('button', { name: '提交报备' }) as HTMLButtonElement).disabled).toBe(true);

    // Resolve stale 1st check as none; MUST be ignored.
    resolveSlowCheck(jsonResponse({ conflict: 'none' }));
    await waitFor(() => {
      expect(screen.getByTestId('channel-conflict-banner').textContent).toContain('硬冲突');
    });

    // Change dimension again -> 3rd check returns soft conflict -> submit allowed, but 409 DUPLICATE preserves form.
    fireEvent.change(customerInput, { target: { value: '丙渠道示例客户' } });
    await waitFor(() => {
      expect(screen.getByTestId('channel-conflict-banner').textContent).toContain('软预警');
    });
    const submitBtn = screen.getByRole('button', { name: '提交报备' }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(false);
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText(/提交时检测到重复报备冲突/)).toBeTruthy();
      expect((screen.getByLabelText('客户全称') as HTMLInputElement).value).toBe('丙渠道示例客户');
      expect(screen.getByRole('button', { name: '重新查重' })).toBeTruthy();
    });

    // Close create drawer and test manager rejection requiring non-blank reason.
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByLabelText('客户全称')).toBeNull();
    });
    fireEvent.click(within(channelTab).getByText('CH-201'));
    const rejectBtn = await screen.findByRole('button', { name: '驳回报备' });
    fireEvent.click(rejectBtn);

    const confirmRejectBtn = (await screen.findByRole('button', { name: '确认驳回' })) as HTMLButtonElement;
    expect(confirmRejectBtn.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('驳回原因'), { target: { value: '缺少终端客户确认函' } });
    expect(confirmRejectBtn.disabled).toBe(false);
    fireEvent.click(confirmRejectBtn);

    await waitFor(() => {
      expect(screen.getByTestId('channel-reject-reason').textContent).toContain('缺少终端客户确认函');
    });
  });

  it('enforces read-only crm_global_viewer restrictions, blocks deep-link writes, and handles 403/401', async () => {
    window.history.replaceState({}, '', '/crm/quotes?dealId=10&action=new');
    setupDefaultRouter({
      quotes: [
        makeQuote({
          id: '1',
          status: 'approved',
          allowedActions: ['get'],
          dealId: undefined,
          customerName: undefined,
        }),
      ],
      quoteActions: ['list', 'get'],
      channels: [
        makeChannel({
          id: '201',
          status: 'approved',
          customerName: undefined,
          province: undefined,
          city: undefined,
          productCode: undefined,
          amount: undefined,
          allowedActions: ['get'],
        }),
      ],
      channelActions: ['list', 'get'],
    });

    const onOpenAccount = vi.fn();
    const { unmount } = render(<QuotesWorkspace onOpenAccount={onOpenAccount} />);

    await waitFor(() => {
      expect(screen.getByText('全量只读')).toBeTruthy();
    });
    expect(screen.getByText(/当前账号为只读权限/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '新建报价' })).toBeNull();
    expect(screen.queryByRole('button', { name: '正式导出' })).toBeNull();
    expect(screen.queryByRole('button', { name: '正式发出' })).toBeNull();
    unmount();

    // 403 clears restricted data and shows WorkbenchForbidden.
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ code: 'CRM_ACCESS_DENIED' }, 403),
    );
    const view403 = render(<QuotesWorkspace onOpenAccount={onOpenAccount} />);
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('无权访问');
    });
    expect(screen.queryByTestId('quotes-list-section')).toBeNull();
    view403.unmount();

    // 401 redirects to unified login.
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ code: 'UNAUTHENTICATED' }, 401),
    );
    render(<QuotesWorkspace onOpenAccount={onOpenAccount} />);
    await waitFor(() => {
      expect(onOpenAccount).toHaveBeenCalledWith('/signin');
    });
  });

  it('discards stale channel detail response and binds reject confirmation to the opened record', async () => {
    const channelA = makeChannel({ id: '201', customerName: '甲渠道客户' });
    const channelB = makeChannel({ id: '202', customerName: '乙渠道客户' });
    let resolveChannelA!: (res: Response) => void;
    const rejectPayloads: Record<string, unknown>[] = [];

    setupDefaultRouter({
      channels: [channelA, channelB],
      onGetChannel: id => {
        if (id === '201') {
          return new Promise<Response>(resolve => {
            resolveChannelA = resolve;
          });
        }
        return jsonResponse(channelB);
      },
      onChannelReject: body => {
        rejectPayloads.push(body);
        return jsonResponse(
          makeChannel({
            id: String(body.id),
            customerName: '乙渠道客户',
            status: 'rejected',
            reason: String(body.reason ?? ''),
            allowedActions: ['get'],
          }),
        );
      },
    });

    render(<QuotesWorkspace />);
    fireEvent.click(await screen.findByRole('tab', { name: '渠道报备' }));
    const channelTab = await screen.findByTestId('channel-registration-tab');

    // Open A (detail fetch hangs), then switch to B and open B's reject dialog.
    fireEvent.click(await within(channelTab).findByText('CH-201'));
    fireEvent.click(within(channelTab).getByText('CH-202'));

    const rejectBtn = await screen.findByRole('button', { name: '驳回报备' });
    fireEvent.click(rejectBtn);
    fireEvent.change(await screen.findByLabelText('驳回原因'), {
      target: { value: '针对乙渠道的驳回原因' },
    });

    // Stale detail response for A arrives while B's reject dialog is open; must be ignored.
    resolveChannelA(jsonResponse({ ...channelA, customerName: '甲渠道详情延迟返回' }));
    await Promise.resolve();

    fireEvent.click(screen.getByRole('button', { name: '确认驳回' }));
    await waitFor(() => {
      expect(rejectPayloads).toEqual([{ id: '202', reason: '针对乙渠道的驳回原因' }]);
    });
  });

  it('discards stale quote detail response and binds void confirmation to the opened record', async () => {
    const quoteA = makeQuote({
      id: '1',
      quoteNo: 'Q-2026121601',
      lockVersion: 1,
      status: 'draft',
    });
    const quoteB = makeQuote({
      id: '2',
      quoteNo: 'Q-2026121602',
      lockVersion: 3,
      status: 'draft',
    });
    let resolveQuoteA!: (res: Response) => void;
    const voidPayloads: Record<string, unknown>[] = [];

    setupDefaultRouter({
      quotes: [quoteA, quoteB],
      onGetQuote: id => {
        if (id === '1') {
          return new Promise<Response>(resolve => {
            resolveQuoteA = resolve;
          });
        }
        return jsonResponse(quoteB);
      },
      onVoid: body => {
        voidPayloads.push(body);
        return jsonResponse(
          makeQuote({
            id: String(body.id),
            quoteNo: 'Q-2026121602',
            lockVersion: 4,
            status: 'void',
            reason: String(body.reason ?? ''),
            allowedActions: ['get'],
          }),
        );
      },
    });

    render(<QuotesWorkspace />);
    const listSection = await screen.findByTestId('quotes-list-section');

    // Open quote A (detail fetch hangs), then switch to quote B and open B's void dialog.
    fireEvent.click(await within(listSection).findByText('Q-2026121601'));
    fireEvent.click(within(listSection).getByText('Q-2026121602'));

    const editor = await screen.findByTestId('quote-editor-panel');
    const moreBtn = await within(editor).findByRole('button', { name: '更多操作' });
    fireEvent.keyDown(moreBtn, { key: 'Enter' });
    const voidItem = await screen.findByText('作废报价单');
    fireEvent.click(voidItem);

    fireEvent.change(await screen.findByLabelText('作废原因'), {
      target: { value: '针对B单的作废原因' },
    });

    // Stale detail response for A arrives while B's void dialog is open; must be ignored.
    resolveQuoteA(jsonResponse({ ...quoteA, lockVersion: 9 }));
    await Promise.resolve();

    fireEvent.click(screen.getByRole('button', { name: '确认作废' }));
    await waitFor(() => {
      expect(voidPayloads).toEqual([
        { id: '2', lockVersion: 3, reason: '针对B单的作废原因', confirmed: true },
      ]);
    });
  });

  it('normalizes domestic province/city cascade options including homonyms', () => {
    expect(normalizeProvinceValue('浙江省')).toBe('浙江');
    expect(normalizeProvinceValue('江苏省')).toBe('江苏');
    expect(normalizeCityValue('浙江省', '台州市')).toBe('台州');
    expect(normalizeCityValue('江苏省', '泰州市')).toBe('泰州');
    expect(getCityOptions('浙江').some(item => item.value === '台州')).toBe(true);
    expect(getCityOptions('江苏').some(item => item.value === '泰州')).toBe(true);
  });
});
