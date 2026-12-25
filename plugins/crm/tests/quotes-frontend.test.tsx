// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuotesPage } from '../src/client/modules/quotes/QuotesPage';
import { QuoteEditorPanel } from '../src/client/modules/quotes/QuoteEditorPanel';
import { ChannelRegistrationsTab } from '../src/client/modules/quotes/ChannelRegistrationsTab';
import type { QuoteDetail, QuotePreviewResult } from '../src/client/modules/quotes/api';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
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

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('QuotesPage & QuotesWorkspace', () => {
  it('groups quote versions by quoteNo and opens detail drawer on row click', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({
          rows: [
            {
              id: '11',
              quoteNo: 'Q-20260001',
              versionNo: 2,
              status: 'draft',
              currency: 'CNY',
              netTotal: '1000.00',
              grossTotal: '1130.00',
              expiresAt: '2027-01-15T23:59:59.000Z',
              dealId: '101',
              dealName: '华东产线升级',
              accountName: '星辰精密制造',
              lockVersion: 3,
              allowedActions: ['get', 'save', 'submit', 'void'],
            },
            {
              id: '10',
              quoteNo: 'Q-20260001',
              versionNo: 1,
              status: 'approved',
              currency: 'CNY',
              netTotal: '900.00',
              grossTotal: '1017.00',
              expiresAt: '2027-01-15T23:59:59.000Z',
              dealId: '101',
              dealName: '华东产线升级',
              accountName: '星辰精密制造',
              lockVersion: 2,
              allowedActions: ['get', 'revise', 'export', 'send'],
            },
          ],
          total: 2,
          allowedActions: ['list', 'get', 'products', 'preview', 'save', 'submit'],
        });
      }
      if (url.includes('/api/crmDeals:list')) {
        return jsonResponse({ items: [{ id: '101', name: '华东产线升级', accountName: '星辰精密制造' }] });
      }
      if (url.includes('/api/crmQuotes:get')) {
        return jsonResponse({
          id: '11',
          quoteNo: 'Q-20260001',
          versionNo: 2,
          status: 'draft',
          currency: 'CNY',
          taxIncluded: true,
          netTotal: '1000.00',
          grossTotal: '1130.00',
          expiresAt: '2027-01-15T23:59:59.000Z',
          dealId: '101',
          lockVersion: 3,
          allowedActions: ['get', 'save', 'submit', 'void'],
          items: [
            {
              productCode: 'PRD-A1',
              product: { productCode: 'PRD-A1', name: '工业声学模组', model: 'A1', line: 'acoustic', category: 'module' },
              spec: null,
              qty: '2',
              unitPrice: '565',
              discount: '1',
              taxRate: '0.13',
              subtotal: '1130.00',
              net: '1000.00',
              gross: '1130.00',
            },
          ],
        });
      }
      if (url.includes('/api/crmQuotes:products')) {
        return jsonResponse({ rows: [], total: 0 });
      }
      if (url.includes('/api/crmQuotes:preview')) {
        return jsonResponse({
          currency: 'CNY',
          taxIncluded: true,
          netTotal: '1000.00',
          grossTotal: '1130.00',
          requiresApproval: false,
          approvalLevel: 0,
          items: [
            {
              productCode: 'PRD-A1',
              product: null,
              spec: null,
              qty: '2',
              unitPrice: '565',
              discount: '1',
              taxRate: '0.13',
              subtotal: '1130.00',
              net: '1000.00',
              gross: '1130.00',
            },
          ],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<QuotesPage />);

    await waitFor(() => {
      expect(screen.getAllByText('Q-20260001').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('共 2 个版本').length).toBeGreaterThan(0);
    expect(screen.getAllByText('草稿').length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByText('Q-20260001')[0]);

    await waitFor(() => {
      expect(screen.getAllByText('报价行项目').length).toBeGreaterThan(0);
      expect(screen.getAllByText('PRD-A1').length).toBeGreaterThan(0);
      expect(screen.getAllByText('工业声学模组').length).toBeGreaterThan(0);
    });
    expect((screen.getByLabelText('第1行数量') as HTMLInputElement).value).toBe('2');
    expect((screen.getByLabelText('第1行单价') as HTMLInputElement).value).toBe('565');
    await waitFor(() => {
      expect((screen.getByText('保存草稿') as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it('discards out-of-order preview responses and surfaces floor-price approval without leaking floor numbers', async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    let previewCall = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:products')) {
        return jsonResponse({ rows: [], total: 0 });
      }
      if (url.includes('/api/crmQuotes:preview')) {
        previewCall += 1;
        return previewCall === 1 ? first.promise : second.promise;
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const draftQuote: QuoteDetail = {
      id: '21',
      quoteNo: 'Q-20260002',
      versionNo: 1,
      status: 'draft',
      currency: 'CNY',
      taxIncluded: true,
      netTotal: '100.00',
      grossTotal: '113.00',
      expiresAt: '2027-03-01T23:59:59.000Z',
      dealId: '102',
      lockVersion: 1,
      allowedActions: ['get', 'save', 'submit'],
      items: [
        {
          productCode: 'PRD-A1',
          product: { productCode: 'PRD-A1', name: '模组A', model: 'A1', line: 'acoustic', category: 'module' },
          spec: null,
          qty: '1',
          unitPrice: '113',
          discount: '1',
          taxRate: '0.13',
          subtotal: '113.00',
          net: '100.00',
          gross: '113.00',
        },
      ],
    };

    const { container } = render(
      <QuoteEditorPanel
        mode="edit"
        quote={draftQuote}
        deals={[{ id: '102', name: '华南项目', accountName: '南星电子' }]}
        onSaved={vi.fn()}
        onForbidden={vi.fn()}
      />,
    );

    await waitFor(() => expect(previewCall).toBe(1));
    // Trigger a second preview before the first resolves.
    const discountInput = screen.getByLabelText('第1行折扣系数');
    fireEvent.change(discountInput, { target: { value: '0.75' } });
    await waitFor(() => expect(previewCall).toBe(2));

    const latestPreview: QuotePreviewResult = {
      currency: 'CNY',
      taxIncluded: true,
      netTotal: '75.00',
      grossTotal: '84.75',
      requiresApproval: true,
      approvalLevel: 2,
      items: [
        {
          productCode: 'PRD-A1',
          product: null,
          spec: null,
          qty: '1',
          unitPrice: '113',
          discount: '0.75',
          taxRate: '0.13',
          subtotal: '84.75',
          net: '75.00',
          gross: '84.75',
        },
      ],
    };
    second.resolve(jsonResponse(latestPreview));

    await waitFor(() => {
      expect(screen.getAllByText('触发底价特批 · 2级审批').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('提交特批').length).toBeGreaterThan(0);

    // Resolve stale first response afterwards; UI must keep latest values (84.75, not 113.00).
    first.resolve(
      jsonResponse({
        ...latestPreview,
        netTotal: '100.00',
        grossTotal: '113.00',
        requiresApproval: false,
        approvalLevel: 0,
      }),
    );

    await waitFor(() => {
      expect(screen.getAllByText('CNY 84.75').length).toBeGreaterThan(0);
    });
    expect(container.textContent).not.toContain('minDiscount');
    expect(container.textContent).not.toContain('quote_pricing_policy');
  });

  it('preserves user input on 409 STALE and pulls latest server version for comparison', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:products')) return jsonResponse({ rows: [], total: 0 });
      if (url.includes('/api/crmQuotes:preview')) {
        return jsonResponse({
          currency: 'CNY',
          taxIncluded: true,
          netTotal: '200.00',
          grossTotal: '226.00',
          requiresApproval: false,
          approvalLevel: 0,
          items: [
            {
              productCode: 'PRD-A1',
              product: null,
              spec: null,
              qty: '2',
              unitPrice: '113',
              discount: '1',
              taxRate: '0.13',
              subtotal: '226.00',
              net: '200.00',
              gross: '226.00',
            },
          ],
        });
      }
      if (url.includes('/api/crmQuotes:save')) {
        return jsonResponse({ code: 'STALE' }, 409);
      }
      if (url.includes('/api/crmQuotes:get')) {
        return jsonResponse({
          id: '31',
          quoteNo: 'Q-20260003',
          versionNo: 1,
          lockVersion: 5,
          status: 'draft',
          currency: 'CNY',
          netTotal: '300.00',
          grossTotal: '339.00',
          expiresAt: '2027-03-01T23:59:59.000Z',
          allowedActions: ['get', 'save', 'submit'],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const draftQuote: QuoteDetail = {
      id: '31',
      quoteNo: 'Q-20260003',
      versionNo: 1,
      lockVersion: 2,
      status: 'draft',
      currency: 'CNY',
      taxIncluded: true,
      netTotal: '100.00',
      grossTotal: '113.00',
      expiresAt: '2027-03-01T23:59:59.000Z',
      dealId: '103',
      allowedActions: ['get', 'save', 'submit'],
      items: [
        {
          productCode: 'PRD-A1',
          product: null,
          spec: null,
          qty: '2',
          unitPrice: '113',
          discount: '1',
          taxRate: '0.13',
          subtotal: '226.00',
          net: '200.00',
          gross: '226.00',
        },
      ],
    };

    render(
      <QuoteEditorPanel
        mode="edit"
        quote={draftQuote}
        deals={[{ id: '103', name: '西南项目', accountName: '锦城制造' }]}
        onSaved={vi.fn()}
        onForbidden={vi.fn()}
      />,
    );

    const qtyInput = screen.getByLabelText('第1行数量') as HTMLInputElement;
    await waitFor(() => {
      expect((screen.getByText('保存草稿') as HTMLButtonElement).disabled).toBe(false);
    });

    fireEvent.click(screen.getByText('保存草稿'));

    await waitFor(() => {
      expect(screen.getAllByText('拉取最新版本对比').length).toBeGreaterThan(0);
    });
    expect(qtyInput.value).toBe('2');

    fireEvent.click(screen.getByText('拉取最新版本对比'));

    await waitFor(() => {
      expect(screen.getAllByText(/锁版本 5/).length).toBeGreaterThan(0);
    });
    expect(qtyInput.value).toBe('2');
  });

  it('hides export/send before approval and refreshes status on 409 BLOCKED', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:export')) return jsonResponse({ code: 'BLOCKED' }, 409);
      if (url.includes('/api/crmQuotes:get')) {
        return jsonResponse({
          id: '41',
          quoteNo: 'Q-20260004',
          versionNo: 1,
          lockVersion: 4,
          status: 'expired',
          currency: 'CNY',
          netTotal: '100.00',
          grossTotal: '113.00',
          expiresAt: '2025-01-01T00:00:00.000Z',
          allowedActions: ['get'],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const approvedQuote: QuoteDetail = {
      id: '41',
      quoteNo: 'Q-20260004',
      versionNo: 1,
      lockVersion: 3,
      status: 'approved',
      currency: 'CNY',
      taxIncluded: true,
      netTotal: '100.00',
      grossTotal: '113.00',
      expiresAt: '2027-01-01T00:00:00.000Z',
      allowedActions: ['get', 'export', 'send'],
      items: [],
    };

    render(
      <QuoteEditorPanel
        mode="edit"
        quote={approvedQuote}
        deals={[]}
        onSaved={vi.fn()}
        onForbidden={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('正式导出'));

    await waitFor(() => {
      expect(screen.getAllByText('已失效').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('正式导出')).toBeNull();
  });

  it('enforces read-only mode for crm_global_viewer and clears data on 403', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/crmQuotes:list')) {
        return jsonResponse({
          rows: [
            {
              id: '51',
              quoteNo: 'Q-20260005',
              versionNo: 1,
              status: 'approved',
              currency: 'CNY',
              netTotal: '500.00',
              grossTotal: '565.00',
              expiresAt: '2027-06-01T00:00:00.000Z',
              allowedActions: ['get'],
            },
          ],
          total: 1,
          allowedActions: ['list', 'get'],
        });
      }
      return jsonResponse({ code: 'CRM_ACCESS_DENIED' }, 403);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<QuotesPage />);

    await waitFor(() => {
      expect(screen.getAllByText('Q-20260005').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('新建报价')).toBeNull();
    expect(screen.queryByText('正式导出')).toBeNull();
    expect(screen.queryByText('正式发出')).toBeNull();

    // Clicking row triggers 403 on detail -> clears restricted data and renders forbidden state.
    fireEvent.click(screen.getAllByText('Q-20260005')[0]);
    await waitFor(() => {
      expect(screen.getAllByText('当前账号无权查看报价数据').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('Q-20260005')).toBeNull();
  });
});

describe('ChannelRegistrationsTab', () => {
  it('handles reject reason validation and supervisor approval controls', async () => {
    const rejectMock = vi.fn();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/crmChannelRegistrations:list')) {
        return jsonResponse({
          rows: [
            {
              id: '81',
              status: 'pending',
              customerName: '华北机电公司',
              countryCode: 'CN',
              province: '北京',
              city: '北京',
              productCode: 'PRD-A1',
              amount: '120000.00',
              expiresAt: '2027-06-01T00:00:00.000Z',
              allowedActions: ['get', 'approve', 'reject'],
            },
          ],
          total: 1,
          allowedActions: ['list', 'get', 'check', 'submit', 'approve', 'reject'],
        });
      }
      if (url.includes('/api/crmChannelRegistrations:reject')) {
        rejectMock(JSON.parse(String(init?.body ?? '{}')));
        return jsonResponse({ id: '81', status: 'rejected', reason: '客户信息待补齐', allowedActions: ['get'] });
      }
      return jsonResponse({ rows: [], total: 0 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<ChannelRegistrationsTab />);

    await waitFor(() => {
      expect(screen.getAllByText('华北机电公司').length).toBeGreaterThan(0);
    });
    fireEvent.click(screen.getAllByText('驳回')[0]);

    const confirmBtn = screen.getByText('确认驳回') as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('驳回原因'), { target: { value: '客户信息待补齐' } });
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(rejectMock).toHaveBeenCalledWith({ id: '81', reason: '客户信息待补齐' });
    });
  });

  it('hides write actions for read-only viewer on channel tab', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          rows: [{ id: '91', status: 'approved', allowedActions: ['get'] }],
          total: 1,
          allowedActions: ['list', 'get'],
        }),
      ),
    );

    render(<ChannelRegistrationsTab />);

    await waitFor(() => {
      expect(screen.getAllByText('已批准').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('新建渠道报备')).toBeNull();
    expect(screen.queryByText('批准')).toBeNull();
    expect(screen.queryByText('驳回')).toBeNull();
  });
});
