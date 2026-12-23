import { scanZeroPiiStrict } from '../pii-guard';
import { Wave2OpsError } from './errors';

// P0-2: CSV Formula / DDE injection detection (checked BEFORE trim on raw cells and JSON strings)
const CSV_FORMULA_INJECTION_RE = /^[\t\r]|^[\s\uFEFF\u200B]*[=+\-@]/;

// P0-3: Strict token-based & compound-key price/contact/PII column guard (EN + CN)
const FORBIDDEN_EN_KEY_TOKENS = new Set([
  'price',
  'cost',
  'quote',
  'quotation',
  'amount',
  'currency',
  'discount',
  'tax',
  'salary',
  'fee',
  'rate',
  'rmb',
  'cny',
  'usd',
  'eur',
  'phone',
  'mobile',
  'tel',
  'telephone',
  'cellphone',
  'fax',
  'email',
  'mail',
  'contact',
  'wechat',
  'qq',
  'address',
  'bank',
  'idcard',
  'passport',
  'openid',
  'unionid',
  'userkey',
  'employeeid',
]);

const FORBIDDEN_EN_COMPACT_RE =
  /(?:price|cost|quote|quotation|amount|currency|discount|salary|phone|mobile|telephone|cellphone|email|contact|wechat|address|bankaccount|idcard|passport|openid|unionid|userkey)/;

const FORBIDDEN_PRICE_AND_CONTACT_CN = [
  '底价',
  '单价',
  '价格',
  '含税价',
  '未税价',
  '不含税',
  '含税',
  '未税',
  '税前',
  '税后',
  '报价',
  '采购价',
  '目标价',
  '协议价',
  '阶梯价',
  '核价',
  '指导价',
  '总价',
  '净价',
  '结算价',
  '出厂价',
  '成本',
  '金额',
  '币种',
  '折扣',
  '税率',
  '费用',
  '费率',
  '薪资',
  '联系人',
  '联系电话',
  '联系方式',
  '对接人',
  '业务员',
  '手机号',
  '手机',
  '电话',
  '座机',
  '固话',
  '传真',
  '邮箱',
  '电子邮箱',
  '微信',
  '微信号',
  '住址',
  '地址',
  '银行账号',
  '身份证',
  '工号',
];

// P0-3: Cell content scanners for prices, currency amounts, landlines, and contact descriptors
const CELL_CURRENCY_SYMBOL_RE = /(?:¥|￥|\$|€|£)\s*\d+(?:\.\d+)?/;
const CELL_CURRENCY_CODE_RE =
  /(?:\b(?:RMB|CNY|USD|EUR|HKD|JPY)\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:RMB|CNY|USD|EUR|HKD|JPY)\b)/i;
const CELL_CN_MONEY_UNIT_RE = /\d+(?:\.\d+)?\s*(?:元|人民币|美金|美元|欧元)/;
const CELL_CN_PRICE_KEYWORD_RE =
  /(?:底价|单价|含税价|未税价|不含税价|报价|采购价|目标价|协议价|阶梯价|核价|指导价|总价|净价|结算价|出厂价|成本价|含税\s*\d|未税\s*\d|折扣\s*\d)/;
const CELL_CN_LANDLINE_RE = /(?:^|[^\d])0\d{2,3}[-\s]\d{7,8}(?:$|[^\d])/;
const CELL_CONTACT_LABEL_RE =
  /(?:联系人|对接人|业务员|销售代表|联系电话|联系方式|微信号?|QQ号?)\s*[:：]/i;

function normalizeEnKey(key: string): string {
  return key
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '');
}

export function isForbiddenPriceOrContactKey(rawKey: string): string | null {
  const trimmed = rawKey.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return null;

  for (const cnWord of FORBIDDEN_PRICE_AND_CONTACT_CN) {
    if (trimmed.includes(cnWord)) {
      return `禁止导入价格或个人联系方式字段：${trimmed}`;
    }
  }

  const normEn = normalizeEnKey(trimmed);
  if (normEn) {
    const tokens = normEn.split('_').filter(Boolean);
    if (tokens.some((tok) => FORBIDDEN_EN_KEY_TOKENS.has(tok))) {
      return `禁止导入价格或个人联系方式字段：${trimmed}`;
    }
    const compactEn = normEn.replace(/_/g, '');
    if (FORBIDDEN_EN_COMPACT_RE.test(compactEn)) {
      return `禁止导入价格或个人联系方式字段：${trimmed}`;
    }
  }

  return null;
}

export function scanCellValueForPriceOrContact(value: string): string | null {
  if (CELL_CURRENCY_SYMBOL_RE.test(value) || CELL_CURRENCY_CODE_RE.test(value)) {
    return '单元格内容包含敏感货币价格信息';
  }
  if (CELL_CN_MONEY_UNIT_RE.test(value) || CELL_CN_PRICE_KEYWORD_RE.test(value)) {
    return '单元格内容包含敏感价格/底价/报价描述';
  }
  if (CELL_CN_LANDLINE_RE.test(value)) {
    return '单元格内容包含固定电话号码 PII';
  }
  if (CELL_CONTACT_LABEL_RE.test(value)) {
    return '单元格内容包含个人联系人信息 PII';
  }
  return null;
}

export function assertNoCsvFormulaInjection(
  rawHeaders: string[],
  rawRows: Record<string, unknown>[],
  contextLabel: string,
): void {
  const violations: Array<{ path: string; detail: string }> = [];

  rawHeaders.forEach((h, idx) => {
    if (CSV_FORMULA_INJECTION_RE.test(h)) {
      violations.push({
        path: `header[${idx}]`,
        detail: `表头包含危险公式前缀（= / + / - / @ / \\t / \\r）`,
      });
    }
  });

  rawRows.forEach((row, rowIdx) => {
    for (const [key, val] of Object.entries(row)) {
      if (typeof val === 'string' && CSV_FORMULA_INJECTION_RE.test(val)) {
        violations.push({
          path: `rows[${rowIdx}].${key}`,
          detail: `字段 ${key} 包含危险 CSV 公式注入前缀（= / + / - / @ / \\t / \\r）`,
        });
      }
    }
  });

  if (violations.length > 0) {
    throw new Wave2OpsError(
      'CSV_FORMULA_INJECTION_DETECTED',
      400,
      `${contextLabel}拦截潜在 CSV 公式注入：${violations[0]!.detail}（共 ${violations.length} 处危险单元格）`,
      { violations: violations.slice(0, 10) },
    );
  }
}

export function assertNoForbiddenFieldsOrPii(
  rawHeaders: string[],
  rawRows: Record<string, unknown>[],
  contextLabel: string,
): void {
  const violations: Array<{ path: string; detail: string }> = [];

  for (const h of rawHeaders) {
    const reason = isForbiddenPriceOrContactKey(h);
    if (reason) {
      violations.push({ path: `header.${h.trim()}`, detail: reason });
    }
  }

  rawRows.forEach((row, idx) => {
    for (const [key, value] of Object.entries(row)) {
      const keyReason = isForbiddenPriceOrContactKey(key);
      if (keyReason) {
        violations.push({ path: `rows[${idx}].${key}`, detail: keyReason });
      }
      if (typeof value === 'string' && value.trim().length > 0) {
        const valReason = scanCellValueForPriceOrContact(value);
        if (valReason) {
          violations.push({ path: `rows[${idx}].${key}`, detail: valReason });
        }
      }
    }
    const piiHits = scanZeroPiiStrict(row);
    for (const hit of piiHits) {
      violations.push({
        path: `rows[${idx}]${hit.path.slice(1)}`,
        detail: hit.detail,
      });
    }
  });

  if (violations.length > 0) {
    throw new Wave2OpsError(
      'FORBIDDEN_PII_OR_PRICE_FIELD',
      400,
      `${contextLabel}拦截敏感字段或内容：${violations[0]!.detail}（共 ${violations.length} 处违规，严禁导入价格或个人联系方式 PII）`,
      { violations: violations.slice(0, 10) },
    );
  }
}

/**
 * RFC4180 compliant CSV parser preserving raw cells before trimming so formula injection
 * prefixes (\t, \r, leading spaces + =) are detected accurately.
 * Strictly rejects empty headers, duplicate headers, and extra unnamed columns.
 */
export function parseRfc4180Csv(csvText: string): {
  rawHeaders: string[];
  headers: string[];
  records: Record<string, string>[];
} {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const table: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((v) => v.trim().length > 0)) table.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((v) => v.trim().length > 0)) table.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some((v) => v.trim().length > 0)) {
    table.push(row);
  }

  if (table.length === 0) {
    return { rawHeaders: [], headers: [], records: [] };
  }

  const rawHeaders = table[0]!.map((h) => h.replace(/^\uFEFF/, ''));
  const headers: string[] = [];
  const seenHeaders = new Set<string>();

  rawHeaders.forEach((rawH, colIdx) => {
    const trimmed = rawH.trim();
    if (!trimmed) {
      throw new Wave2OpsError(
        'INVALID_CSV_STRUCTURE',
        400,
        `CSV 表头第 ${colIdx + 1} 列为空，禁止导入未命名列`,
        { columnIndex: colIdx + 1 },
      );
    }
    const lower = trimmed.toLowerCase();
    if (seenHeaders.has(lower)) {
      throw new Wave2OpsError(
        'INVALID_CSV_STRUCTURE',
        400,
        `CSV 表头存在重复列名：${trimmed}`,
        { header: trimmed },
      );
    }
    seenHeaders.add(lower);
    headers.push(trimmed);
  });

  const records: Record<string, string>[] = [];
  for (let r = 1; r < table.length; r++) {
    const cols = table[r]!;
    if (cols.length > headers.length) {
      throw new Wave2OpsError(
        'INVALID_CSV_STRUCTURE',
        400,
        `CSV 第 ${r + 1} 行包含超出表头定义的未命名多余列（表头 ${headers.length} 列，实际 ${cols.length} 列），已拦截`,
        { rowNumber: r + 1, expectedColumns: headers.length, actualColumns: cols.length },
      );
    }
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const h = headers[c]!;
      obj[h] = cols[c] ?? '';
    }
    records.push(obj);
  }

  return { rawHeaders, headers, records };
}
