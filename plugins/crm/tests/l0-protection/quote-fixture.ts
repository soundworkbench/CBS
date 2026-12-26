import { expect } from 'vitest';
import type { Row } from '../deal-fixture';

export const product = { productCode: 'TEST-A', model: 'M-01', line: 'alpha', category: '组件', name: '示例产品' };
export const catalog = { items: [product, { ...product, model: 'M-02', productCode: 'TEST-B' }] };
export const pricing = { currencies: [{ currency: 'CNY', minDiscount: '0.75', approvalLevel: 2, toDealRate: 1,
  floors: [{ productCode: product.productCode, floor: '80' }] }] };
export const line = { productCode: product.productCode, qty: 1, unitPrice: '100', discount: '1', taxRate: '0.13' };
export const expiresAt = '2027-01-20T02:00:00.000Z';
export const draft = { currency: 'CNY', taxIncluded: false, expiresAt, items: [line] };
export const registration = { customerName: '合成渠道企业', countryCode: '中国', province: '浙江省', city: '杭州市',
  productCode: product.model, amount: '100.05', expiresAt };
export const key = (row: Row) => ({ id: row.id, lockVersion: row.lockVersion });
const discounted = (discount: string) => ({ ...line, unitPrice: '200', discount });
export const special: { label: string; items: Row[] }[] = [
  { label: 'unit equal', items: [{ ...line, unitPrice: '80' }] },
  { label: 'unit below', items: [{ ...line, unitPrice: '79.99' }] },
  { label: 'net equal', items: [{ ...line, discount: '0.8' }] },
  { label: 'net below', items: [{ ...line, discount: '0.799999' }] },
  { label: 'line equal', items: [discounted('0.75'), line] },
  { label: 'line below', items: [discounted('0.749999'), line] },
  { label: 'order equal', items: [discounted('0.7'), discounted('0.8')] },
  { label: 'order below', items: [discounted('0.699999'), discounted('0.8')] },
  { label: 'missing floor', items: [{ ...line, productCode: 'TEST-B' }] },
  { label: 'G10 shadow custom without code or cost', items: [{ spec: '合成定制样品', qty: 1, unitPrice: '120', discount: '1', taxRate: '0' }] },
];
export function publicOnly(value: unknown) {
  expect(JSON.stringify(value)).not.toMatch(/floor|cost|margin|minDiscount|toDealRate|底价|成本|毛利/i);
}
