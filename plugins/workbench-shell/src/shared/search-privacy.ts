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

export function isPriceFreeSearchResult({ id, label, detail, path }: ShellSearchResult): boolean {
  if ([id, label, detail ?? '', label + ' ' + (detail ?? '')].some(hasSensitivePriceData)) return false;
  try {
    const url = new URL(path, 'https://example.invalid');
    if (sensitivePrice.test(decodeSearchText(url.hash))) return false;
    const params = [...url.searchParams].map(([key, value]) => [decodeSearchText(key), decodeSearchText(value)] as const);
    const hasPriceField = params.some(([key, value]) => priceField.test(key) || priceField.test(value));
    return params.every(([key, value]) => !sensitivePrice.test(key + '=' + value) &&
      !((priceField.test(key) || (hasPriceField && amountField.test(key))) && startsWithPriceValue.test(value)));
  } catch {
    return false;
  }
}
