import type { Database } from '@nocobase/database';
import { platformConfigRegistry } from '../../../../../workbench-shell/src/shared/server-registry';
import type { CrmActor } from '../../access';
import { LeadError } from '../../lead-input';
import type { Row, Tx } from '../../lead-store';
import { fields, integer, text, valid, type Store } from './common';

const scale = 1_000_000n;
function decimal(value: unknown, max = 999_999_999_999n * scale, allowZero = false) {
  valid(typeof value === 'number' || typeof value === 'string');
  const raw = String(value);
  valid(/^\d{1,12}(?:\.\d{1,6})?$/.test(raw));
  const [units, fractional = ''] = raw.split('.');
  const result = BigInt(units + fractional.padEnd(6, '0'));
  valid(result <= max && (allowZero || result > 0n));
  return result;
}
const divide = (n: bigint, d: bigint) => (n + d / 2n) / d;
function format(value: bigint, precision: number) {
  const raw = value.toString().padStart(precision + 1, '0');
  return precision ? raw.slice(0, -precision) + '.' + raw.slice(-precision) : raw;
}
function currencyDigits(currency: string) {
  valid(/^[A-Z]{3}$/.test(currency) && Intl.supportedValuesOf('currency').includes(currency));
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export const canonical = (value: string) => value.normalize('NFKC').trim().toUpperCase();
function product(raw: unknown) {
  const item = fields(raw, ['productCode', 'name', 'model', 'line', 'category']);
  return {
    productCode: canonical(text(item.productCode, 80)), name: text(item.name), line: text(item.line, 80),
    category: text(item.category), model: item.model == null ? null : text(item.model, 80),
  };
}
export type Product = ReturnType<typeof product>;
export function productMap(products: Product[]) {
  const map = new Map<string, Product>();
  for (const item of products) {
    for (const alias of [item.productCode, item.model]) {
      if (!alias) continue;
      const key = canonical(alias);
      valid(!map.has(key) || map.get(key) === item);
      map.set(key, item);
    }
  }
  return map;
}
export async function catalog(store: Store, actor: CrmActor, tx: Tx) {
  const rows = await store.run(`SELECT item FROM wb_platform_configs c,
    LATERAL jsonb_array_elements(c.payload::jsonb->'items') item
    WHERE namespace='crm' AND module='quote_products' AND item->>'line'=ANY($1::text[])`, [actor.productLines], tx);
  return rows.map(row => product(row.item));
}

// Floors use tax-exclusive prices in the configured currency. Missing evidence for a
// product is a manual decision. A malformed policy cannot authorize even a draft.
export function parsePolicy(value: unknown) {
  try {
    const raw = fields(value, ['currencies']);
    valid(Array.isArray(raw.currencies));
    const rules = new Map<string, {
      minimum: bigint; level: number; floors: Map<string, bigint>; toDealRate: bigint;
    }>();
    for (const entry of raw.currencies) {
      const rule = fields(entry, ['currency', 'minDiscount', 'approvalLevel', 'floors', 'toDealRate']);
      const code = text(rule.currency, 3);
      currencyDigits(code);
      valid(!rules.has(code) && Array.isArray(rule.floors));
      const floors = new Map<string, bigint>();
      for (const item of rule.floors) {
        const row = fields(item, ['productCode', 'floor']);
        const key = canonical(text(row.productCode, 80));
        valid(!floors.has(key));
        floors.set(key, decimal(row.floor));
      }
      rules.set(code, { minimum: decimal(rule.minDiscount, scale, true), level: integer(rule.approvalLevel, 99),
        toDealRate: decimal(rule.toDealRate), floors });
    }
    return rules;
  } catch { throw new LeadError(503, 'PRICING_UNAVAILABLE'); }
}
export function registerSettings(db: Database) {
  const registry = platformConfigRegistry(db);
  const restricted = { namespace: 'crm', readRoles: ['root', 'admin', 'crm_admin'], editableRoles: ['root', 'admin', 'crm_admin'] };
  const removePolicy = registry.register({
    ...restricted, module: 'quote_pricing_policy', title: '报价审批规则', defaultValue: { currencies: [] },
    validate(value) { try { parsePolicy(value); return true; } catch { return false; } },
  });
  const removeCatalog = registry.register({
    ...restricted, module: 'quote_products', title: '报价产品主档', defaultValue: { items: [] },
    validate(value) {
      try {
        const { items } = fields(value, ['items']);
        valid(Array.isArray(items));
        productMap(items.map(product));
        return true;
      } catch { return false; }
    },
  });
  return () => { removePolicy(); removeCatalog(); };
}

export function calculate(input: Row, products: Product[], line: string, policy: unknown) {
  const currency = text(input.currency, 3);
  const precision = currencyDigits(currency);
  const unit = 10n ** BigInt(precision);
  const rule = parsePolicy(policy).get(currency);
  if (!rule) throw new LeadError(503, 'PRICING_UNAVAILABLE');
  const taxIncluded = input.taxIncluded;
  valid(typeof taxIncluded === 'boolean' && Array.isArray(input.items) && input.items.length && input.items.length <= 100);
  const catalog = productMap(products);
  let netTotal = 0n, grossTotal = 0n, base = 0n, discounted = 0n;
  let requiresApproval = false;
  const items = input.items.map(raw => {
    const row = fields(raw, ['productCode', 'spec', 'qty', 'unitPrice', 'discount', 'taxRate']);
    const spec = row.spec == null ? null : text(row.spec, 500);
    const key = row.productCode == null ? null : canonical(text(row.productCode, 80));
    valid(!!key !== !!spec);
    const snapshot = key ? catalog.get(key) : null;
    valid(!key || snapshot?.line === line);
    const qty = decimal(row.qty), price = decimal(row.unitPrice);
    const discount = decimal(row.discount, scale), tax = decimal(row.taxRate, scale, true);
    const amount = qty * price * discount;
    const denominator = scale ** 3n;
    const taxFactor = scale + tax;
    const subtotal = divide(amount * unit, denominator);
    const net = taxIncluded ? divide(amount * unit * scale, denominator * taxFactor) : subtotal;
    const gross = taxIncluded ? subtotal : divide(amount * unit * taxFactor, denominator * scale);
    valid(gross > 0n);
    netTotal += net;
    grossTotal += gross;
    base += qty * price;
    discounted += amount;
    const floor = snapshot && rule.floors.get(snapshot.productCode);
    const threshold = floor && floor * (taxIncluded ? taxFactor : scale);
    if (!threshold || price * scale <= threshold || price * discount <= threshold || discount <= rule.minimum) {
      requiresApproval = true;
    }
    return {
      productCode: snapshot?.productCode ?? null, product: snapshot ?? null, spec,
      qty: String(row.qty), unitPrice: String(row.unitPrice), discount: String(row.discount), taxRate: String(row.taxRate),
      subtotal: format(subtotal, precision), net: format(net, precision), gross: format(gross, precision),
    };
  });
  requiresApproval ||= discounted <= base * rule.minimum;
  const cents = divide(grossTotal * rule.toDealRate * 100n, unit * scale);
  valid(cents > 0n && cents <= 99_999_999_999_999n && grossTotal < unit * 1_000_000_000_000n);
  return {
    dealCents: Number(cents),
    preview: { currency, taxIncluded, items, netTotal: format(netTotal, precision), grossTotal: format(grossTotal, precision),
      requiresApproval, approvalLevel: requiresApproval ? rule.level : 0 },
  };
}

export async function price(store: Store, actor: CrmActor, input: Row, line: string, tx: Tx) {
  const [policy] = await store.run("SELECT version,payload FROM wb_platform_configs WHERE namespace='crm' AND module='quote_pricing_policy' FOR SHARE", [], tx);
  if (!policy || !Number.isInteger(policy.version)) throw new LeadError(503, 'PRICING_UNAVAILABLE');
  return { ...calculate(input, await catalog(store, actor, tx), line, policy.payload), policyVersion: Number(policy.version) };
}
