import type { ShellSearchResult } from './registration';

const priceLabel = '(?:实采底价|采购底价|成交单价|合同(?:单价|价(?:格)?)|(?:含税|未税|不含税)单价|采购(?:成本价?|单价|价(?:格)?)|成本(?:价|单价))';
const currency = '(?:[A-Z]{0,3}\\p{Sc}|人民币|港币|美元|欧元|RMB|CNY|USD|EUR|HKD|GBP|JPY|TWD|SGD)';
const sign = '[+−-]?';
const amount = sign + '(?:(?:\\d{1,3}(?:[ ,’]\\d{3})+|\\d+)(?:[.,]\\d+)?|\\.\\d+)';
const completeAmount = amount + '(?![\\dA-Za-z_/-]|[.,]\\d|\\s*(?:[年月日版期页号]|元件))';
const monetaryAmount = '(?:' + sign + currency + '\\s*' + completeAmount + '|' +
  amount + '\\s*(?:' + currency + '|[万千]?[元块](?!件)|/\\s*[件台套个支只米]))';
const spacing = String.raw`\s"'“”‘’[\]()【】「」『』,，;；~≈—–`;
const assignment = ':=为约';
const separator = '[' + spacing + assignment + ']*';
const priceValue = '(?:' + monetaryAmount + '|' + completeAmount + ')';
const unit = '(?:每[件台套个支只米]|(?:' + currency + '|元)(?:/\\s*[件台套个支只米])?)';
const sensitivePrice = new RegExp(priceLabel + separator + '(?:' + unit + separator + ')?' + priceValue +
  '|底价(?:' + separator + monetaryAmount + '|[' + spacing + ']*[' + assignment + ']' + separator + completeAmount + ')', 'iu');
const priceField = new RegExp('^(?:(?:供应商)?' + priceLabel +
  '|底价|(?:purchase|procurement|supplier|contract|transaction|cost|tax)[ _-]*(?:unit[ _-]*)?price|unit[ _-]*price|price)$', 'iu');
const amountField = /^(?:amount|value|money|金额|数值)$/iu;
const startsWithPriceValue = new RegExp('^' + separator + priceValue, 'iu');

export const FINANCIAL_SEARCH_ROLES = [
  'root', 'finance', 'finance_admin', 'finance_reader', 'cfo',
  'executive', 'hub_executive', 'hub-system-owner', 'planning_admin', 'planning_approver',
] as const;

const financialLabel =
  '(?:净收入|毛利率|毛利额|净利润|年化经常性收入|订阅收入|研发投入|(?<![A-Za-z0-9_])(?:ARR|NPV|IRR)(?![A-Za-z0-9_]))';
const paybackLabel = '回本周期';
const financialScale = '(?:[万千亿][元块]?|[KMB](?![A-Za-z0-9_]))';
const financialPercent = '(?:%|‰|个百分点|百分点)';
const financialNumber = '(?:' + monetaryAmount + '|' +
  amount + '\\s*(?:' + financialPercent + '|' + financialScale + ')|' + completeAmount + ')';
const paybackDuration = '(?:(?!20\\d{2}\\s*年)' + amount +
  '\\s*(?:个?月|年|months?(?![A-Za-z0-9_])|years?(?![A-Za-z0-9_]))|' + completeAmount + ')';
const financialPrefixUnit = '(?:(?:' + currency + '|[万千亿]?元)(?:/\\s*(?:年|月|人))?)';
const sensitiveFinancial = new RegExp(
  '(?:' + financialLabel + separator + '(?:' + financialPrefixUnit + '[' + spacing + ']*)?' + financialNumber +
  '|' + paybackLabel + separator + paybackDuration + ')', 'iu');
const financialField = new RegExp(
  '^(?:净收入|毛利率|毛利额|净利润|回本周期|年化经常性收入|订阅收入|研发投入|' +
  'net[ _-]*revenue|gross[ _-]*margin|gross[ _-]*profit|net[ _-]*profit|' +
  'payback(?:[ _-]*period)?|arr|npv|irr|subscription[ _-]*revenue|rd[ _-]*(?:spend|investment))$', 'iu');
const startsWithFinancialValue = new RegExp('^' + separator + '(?:' + financialNumber + '|' + paybackDuration + ')', 'iu');

export function isFinancialCaller(roles?: readonly string[]): boolean {
  return Array.isArray(roles) && roles.some((r) => (FINANCIAL_SEARCH_ROLES as readonly string[]).includes(r));
}

function normalizePriceText(text: string): string {
  return text.normalize('NFKC').replace(/\p{Cf}/gu, '')
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '');
}

function decodeSearchText(text: string): string {
  // Nested search parameters may already contain an encoded value.
  while (/%[\da-f]{2}/i.test(text)) {
    try {
      text = decodeURIComponent(text);
    } catch {
      break;
    }
  }
  return normalizePriceText(text);
}

export function hasSensitivePriceData(text: string): boolean {
  return sensitivePrice.test(normalizePriceText(text));
}

export function hasSensitiveFinancialData(text: string): boolean {
  return sensitiveFinancial.test(normalizePriceText(text));
}

export interface SearchPrivacyOptions {
  allowFinancial?: boolean;
  roles?: readonly string[];
}

export function isPriceFreeSearchResult(
  { id, label, detail, path }: ShellSearchResult,
  options?: SearchPrivacyOptions,
): boolean {
  const allowFinancial = options?.allowFinancial === true || isFinancialCaller(options?.roles);
  const texts = [id, label, detail ?? '', label + ' ' + (detail ?? '')];
  if (texts.some(hasSensitivePriceData)) return false;
  if (!allowFinancial && texts.some(hasSensitiveFinancialData)) return false;
  try {
    const url = new URL(path, 'https://example.invalid');
    const hash = decodeSearchText(url.hash);
    if (sensitivePrice.test(hash)) return false;
    if (!allowFinancial && sensitiveFinancial.test(hash)) return false;
    const params = [...url.searchParams].map(([key, value]) => [decodeSearchText(key), decodeSearchText(value)] as const);
    const hasPriceField = params.some(([key, value]) => priceField.test(key) || priceField.test(value));
    const hasFinancialField = !allowFinancial && params.some(([key, value]) => financialField.test(key) || financialField.test(value));
    return params.every(([key, value]) => {
      if (sensitivePrice.test(key + '=' + value)) return false;
      if ((priceField.test(key) || (hasPriceField && amountField.test(key))) && startsWithPriceValue.test(value)) return false;
      if (!allowFinancial) {
        if (sensitiveFinancial.test(key + '=' + value)) return false;
        if ((financialField.test(key) || (hasFinancialField && amountField.test(key))) && startsWithFinancialValue.test(value)) return false;
      }
      return true;
    });
  } catch {
    return false;
  }
}
