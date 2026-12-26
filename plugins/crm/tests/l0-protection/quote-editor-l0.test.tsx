// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QuoteEditor, type QuoteRecord } from '../../src/client/modules/quotes';
import { draft, line, product } from './quote-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const record: QuoteRecord = {
  ...draft, id: '11', quoteNo: 'Q-L0', lockVersion: 3, versionNo: 2, status: 'draft', dealId: '15',
  allowedActions: ['get', 'preview', 'save', 'submit'], requiresApproval: true, approvalLevel: 2,
  items: [{ ...line, qty: '1', unitPrice: '80', spec: null, product, subtotal: '80.00', net: '80.00', gross: '90.40' }],
  netTotal: '80.00', grossTotal: '90.40',
};
const json = (body: object, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

async function open(readOnly: boolean) {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  let reads = 0;
  const writes: string[] = [];
  vi.stubGlobal('fetch', async (url: RequestInfo | URL, options?: RequestInit) => {
    const action = String(url).split('?')[0].split(':').at(-1);
    if (action === 'products') return json({ rows: [product], total: 1 });
    if (action === 'get') {
      if (readOnly) return json({ ...record, allowedActions: ['get'], items: undefined, lockVersion: undefined });
      return json(++reads === 1 ? record : { ...record, lockVersion: 4, grossTotal: '135.60' });
    }
    if (action === 'preview') return json(record);
    if (action === 'save') {
      writes.push(String(options?.body));
      return json({ code: 'STALE' }, 409);
    }
    throw new Error('Unexpected editor request');
  });
  const saved = vi.fn();
  render(<QuoteEditor quoteId={record.id} onClose={vi.fn()} onSaved={saved} onSubmitted={vi.fn()} onAuthError={vi.fn()}
    deals={[{ id: '15', name: '合成商机', accountId: '21', accountName: '合成客户', productLine: 'alpha', amount: 100, stage: 'quote' }]} />);
  await screen.findByText('Q-L0 v2');
  return { saved, writes, date: screen.getByLabelText('有效期至') as HTMLInputElement };
}

it('P0-R12 keeps the edited date through a 409 and explicit comparison without resubmission', async () => {
  const { saved, writes, date } = await open(false);
  fireEvent.change(date, { target: { value: '2027-02-08' } });
  fireEvent.click(screen.getByRole('button', { name: /保存草稿/ }));
  await screen.findByText(/检测到版本冲突/);
  fireEvent.click(screen.getByRole('button', { name: /拉取最新版本对比/ }));
  await screen.findByText('135.60');
  expect(date.value).toBe('2027-02-08');
  expect(screen.getByTestId('quote-gross-total').textContent).toBe('CNY 90.40');
  expect(writes).toHaveLength(1);
  expect(saved).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toMatch(/floorPrice|minDiscount|margin|成本|底价金额|毛利/i);
});

it('locks the editor for a global viewer with only the get grant', async () => {
  const { date, writes } = await open(true);
  expect(date.disabled).toBe(true);
  expect(screen.queryByRole('button', { name: /保存草稿|提交报价|提交特批/ })).toBeNull();
  expect(writes).toEqual([]);
});
