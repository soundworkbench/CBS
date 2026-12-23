import {
  INTEL_CATEGORIES,
  INTEL_PRODUCT_LINES,
  INTEL_SOURCE_CHANNELS,
  type IntelCategory,
  type IntelImportItemInput,
  type IntelProductLine,
  type IntelSourceChannel,
} from '../../shared/intel-intake/index';
import { scanZeroPiiStrict } from '../pii-guard';
import { IntelIntakeError } from './errors';
import { INSIGHT_MAX_RESPONSE_BYTES, validateSafeSourceUrl } from './ssrf-guard';

export const INSIGHT_MAX_IMPORT_ROWS = 500;

// Pre-trim CSV/spreadsheet formula & DDE injection detector
const FORMULA_INJECTION_RE = /^[\t\r]|^[\s\uFEFF\u200B]*[=+\-@]/;

const FORBIDDEN_PII_EN_TOKENS = new Set([
  'email',
  'mail',
  'phone',
  'mobile',
  'tel',
  'telephone',
  'cellphone',
  'fax',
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
  'salary',
]);

const FORBIDDEN_PII_CN_WORDS = [
  '联系人',
  '联系电话',
  '联系方式',
  '对接人',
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
  '身份证',
  '银行账号',
  '工号',
];

const CN_LANDLINE_RE = /(?:^|[^\d])0\d{2,3}[-\s]\d{7,8}(?:$|[^\d])/;
const CONTACT_LABEL_RE =
  /(?:联系人|对接人|客户姓名|客户电话|联系电话|联系方式|微信号?|QQ号?)\s*[:：]/i;

const SOURCE_CHANNEL_SET = new Set<string>(INTEL_SOURCE_CHANNELS);
const PRODUCT_LINE_SET = new Set<string>(INTEL_PRODUCT_LINES);
const CATEGORY_SET = new Set<string>(INTEL_CATEGORIES);

const STRICT_STRING_FIELDS = [
  'title',
  'summary',
  'external_uid',
  'externalUid',
  'uid',
  'signal_code',
  'signalCode',
  'source_channel',
  'sourceChannel',
  'product_line',
  'productLine',
  'category',
  'source_url',
  'sourceUrl',
] as const;

const STRICT_SCORE_FIELDS = [
  'score_strategic',
  'scoreStrategic',
  'score_revenue',
  'scoreRevenue',
  'score_urgency',
  'scoreUrgency',
  'score_effort',
  'scoreEffort',
] as const;

export interface NormalizedIntelImportItem {
  external_uid: string | null;
  signal_code?: string;
  source_channel: IntelSourceChannel;
  product_line: IntelProductLine;
  category: IntelCategory;
  title: string;
  summary: string;
  source_url: string | null;
  score_strategic: number;
  score_revenue: number;
  score_urgency: number;
  score_effort: number;
}

function normalizeEnKey(key: string): string {
  return key
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '');
}

function checkForbiddenPiiKey(rawKey: string): string | null {
  const trimmed = rawKey.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return null;
  for (const cn of FORBIDDEN_PII_CN_WORDS) {
    if (trimmed.includes(cn)) return `禁止导入个人隐私/联系方式字段：${trimmed}`;
  }
  const norm = normalizeEnKey(trimmed);
  if (!norm) return null;
  const tokens = norm.split('_').filter(Boolean);
  if (tokens.some((t) => FORBIDDEN_PII_EN_TOKENS.has(t))) {
    return `禁止导入个人隐私/联系方式字段：${trimmed}`;
  }
  return null;
}

function scanFormulaRecursive(
  val: unknown,
  path: string,
  violations: Array<{ path: string; detail: string }>,
  depth = 0,
): void {
  if (depth > 16) return;
  if (typeof val === 'string') {
    if (FORMULA_INJECTION_RE.test(val)) {
      violations.push({
        path,
        detail: `字段 ${path} 包含危险 CSV 公式注入前缀（= / + / - / @ / \\t / \\r）`,
      });
    }
    return;
  }
  if (Array.isArray(val)) {
    val.forEach((item, idx) => scanFormulaRecursive(item, `${path}[${idx}]`, violations, depth + 1));
    return;
  }
  if (val && typeof val === 'object') {
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (FORMULA_INJECTION_RE.test(k)) {
        violations.push({
          path: `${path}.${k}`,
          detail: `键名 ${k} 包含危险 CSV 公式注入前缀（= / + / - / @ / \\t / \\r）`,
        });
      }
      scanFormulaRecursive(v, `${path}.${k}`, violations, depth + 1);
    }
  }
}

export function assertNoIntelFormulaInjection(
  rawHeaders: string[],
  rawRows: Array<Record<string, unknown>>,
  contextLabel: string,
): void {
  const violations: Array<{ path: string; detail: string }> = [];

  rawHeaders.forEach((h, idx) => {
    if (FORMULA_INJECTION_RE.test(h)) {
      violations.push({
        path: `header[${idx}]`,
        detail: '表头包含危险公式注入前缀（= / + / - / @ / \\t / \\r）',
      });
    }
  });

  rawRows.forEach((row, idx) => {
    scanFormulaRecursive(row, `rows[${idx}]`, violations);
  });

  if (violations.length > 0) {
    throw new IntelIntakeError(
      'CSV_FORMULA_INJECTION_DETECTED',
      400,
      `${contextLabel}拦截潜在公式注入：${violations[0]!.detail}（共 ${violations.length} 处）`,
      { violations: violations.slice(0, 10) },
    );
  }
}

function scanIntelPiiRecursive(
  val: unknown,
  path: string,
  violations: Array<{ path: string; detail: string }>,
  depth = 0,
): void {
  if (depth > 16) return;
  if (typeof val === 'string') {
    if (val.trim()) {
      if (CN_LANDLINE_RE.test(val)) {
        violations.push({ path, detail: '内容包含固定电话号码 PII' });
      }
      if (CONTACT_LABEL_RE.test(val)) {
        violations.push({ path, detail: '内容包含个人联系方式描述 PII' });
      }
    }
    return;
  }
  if (Array.isArray(val)) {
    val.forEach((item, idx) =>
      scanIntelPiiRecursive(item, `${path}[${idx}]`, violations, depth + 1),
    );
    return;
  }
  if (val && typeof val === 'object') {
    for (const [key, child] of Object.entries(val as Record<string, unknown>)) {
      const keyReason = checkForbiddenPiiKey(key);
      if (keyReason) {
        violations.push({ path: `${path}.${key}`, detail: keyReason });
      }
      scanIntelPiiRecursive(child, `${path}.${key}`, violations, depth + 1);
    }
  }
}

export function assertNoIntelPii(
  rawHeaders: string[],
  rawRows: Array<Record<string, unknown>>,
  contextLabel: string,
): void {
  const violations: Array<{ path: string; detail: string }> = [];

  for (const h of rawHeaders) {
    const reason = checkForbiddenPiiKey(h);
    if (reason) violations.push({ path: `header.${h.trim()}`, detail: reason });
  }

  rawRows.forEach((row, idx) => {
    scanIntelPiiRecursive(row, `rows[${idx}]`, violations);
    const strictHits = scanZeroPiiStrict(row);
    for (const hit of strictHits) {
      violations.push({ path: `rows[${idx}]${hit.path.slice(1)}`, detail: hit.detail });
    }
  });

  if (violations.length > 0) {
    throw new IntelIntakeError(
      'PII_VIOLATION_BLOCKED',
      400,
      `${contextLabel}拦截个人隐私信息：${violations[0]!.detail}（共 ${violations.length} 处，严禁写入客户邮箱/手机号/个人标识）`,
      { violations: violations.slice(0, 10) },
    );
  }
}

/**
 * RFC4180 CSV parser preserving raw cell values before trimming so pre-trim
 * formula injection checks cannot be bypassed with leading spaces or tabs.
 */
export function parseIntelCsvText(csvText: string): {
  rawHeaders: string[];
  headers: string[];
  records: Record<string, string>[];
} {
  if (Buffer.byteLength(csvText, 'utf8') > INSIGHT_MAX_RESPONSE_BYTES) {
    throw new IntelIntakeError('PAYLOAD_TOO_LARGE', 413, 'CSV 导入体积超过 2MB 上限');
  }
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
  if (row.some((v) => v.trim().length > 0)) table.push(row);
  if (table.length === 0) return { rawHeaders: [], headers: [], records: [] };

  const rawHeaders = table[0]!.map((h) => h.replace(/^\uFEFF/, ''));
  const headers: string[] = [];
  const seen = new Set<string>();
  rawHeaders.forEach((rawH, colIdx) => {
    const trimmed = rawH.trim();
    if (!trimmed) {
      throw new IntelIntakeError('INVALID_CSV_STRUCTURE', 400, `CSV 表头第 ${colIdx + 1} 列为空`);
    }
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) {
      throw new IntelIntakeError('INVALID_CSV_STRUCTURE', 400, `CSV 表头存在重复列名：${trimmed}`);
    }
    seen.add(lower);
    headers.push(trimmed);
  });

  const records: Record<string, string>[] = [];
  for (let r = 1; r < table.length; r++) {
    const cols = table[r]!;
    if (cols.length > headers.length) {
      throw new IntelIntakeError(
        'INVALID_CSV_STRUCTURE',
        400,
        `CSV 第 ${r + 1} 行列数（${cols.length}）超过表头定义（${headers.length}）`,
      );
    }
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]!] = cols[c] ?? '';
    }
    records.push(obj);
  }
  return { rawHeaders, headers, records };
}

function assertStrictRowPrimitiveTypes(
  row: Record<string, unknown>,
  idx: number,
  contextLabel: string,
): void {
  for (const [k, v] of Object.entries(row)) {
    if (Array.isArray(v) || (typeof v === 'object' && v !== null)) {
      throw new IntelIntakeError(
        'INVALID_INTEL_ITEM',
        400,
        `${contextLabel}第 ${idx + 1} 条字段 ${k} 禁止传入数组或对象类型`,
      );
    }
  }
  for (const field of STRICT_STRING_FIELDS) {
    if (field in row && row[field] !== undefined && row[field] !== null && typeof row[field] !== 'string') {
      throw new IntelIntakeError(
        'INVALID_INTEL_ITEM',
        400,
        `${contextLabel}第 ${idx + 1} 条字段 ${field} 必须为字符串类型`,
      );
    }
  }
  for (const field of STRICT_SCORE_FIELDS) {
    const val = row[field];
    if (
      field in row &&
      val !== undefined &&
      val !== null &&
      typeof val !== 'number' &&
      typeof val !== 'string'
    ) {
      throw new IntelIntakeError(
        'INVALID_INTEL_ITEM',
        400,
        `${contextLabel}第 ${idx + 1} 条评分字段 ${field} 必须为数字或数字字符串`,
      );
    }
  }
}

function parseScoreOrDefault(val: unknown, fallback = 3): number {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val !== 'number' && typeof val !== 'string') {
    throw new IntelIntakeError('INVALID_SCORE_RANGE', 400, '评分维度必须是 1 到 5 之间的整数');
  }
  const num = typeof val === 'number' ? val : Number(val.trim());
  if (!Number.isInteger(num) || num < 1 || num > 5) {
    throw new IntelIntakeError('INVALID_SCORE_RANGE', 400, '评分维度必须是 1 到 5 之间的整数');
  }
  return num;
}

function coerceEnum<T extends string>(
  raw: unknown,
  allowed: Set<string>,
  fallback: T,
  fieldLabel: string,
): T {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'string') {
    throw new IntelIntakeError('INVALID_ENUM_VALUE', 400, `${fieldLabel} 必须为字符串`);
  }
  const val = raw.trim();
  if (!val) return fallback;
  if (!allowed.has(val)) {
    throw new IntelIntakeError('INVALID_ENUM_VALUE', 400, `${fieldLabel} 取值无效：${val}`);
  }
  return val as T;
}

export function normalizeAndGuardIntelItems(
  rawHeaders: string[],
  rawRows: Array<Record<string, unknown>>,
  defaultChannel: IntelSourceChannel,
  contextLabel: string,
): NormalizedIntelImportItem[] {
  if (rawRows.length > INSIGHT_MAX_IMPORT_ROWS) {
    throw new IntelIntakeError(
      'IMPORT_LIMIT_EXCEEDED',
      400,
      `${contextLabel}单次最多允许 ${INSIGHT_MAX_IMPORT_ROWS} 条，当前 ${rawRows.length} 条`,
    );
  }
  // Layer 1: Recursive pre-trim formula & PII scan (catches nested/array-wrapped payloads immediately)
  assertNoIntelFormulaInjection(rawHeaders, rawRows, contextLabel);
  assertNoIntelPii(rawHeaders, rawRows, contextLabel);

  // Layer 2: Strict primitive type enforcement (never coerce arrays/objects via String())
  rawRows.forEach((row, idx) => assertStrictRowPrimitiveTypes(row, idx, contextLabel));

  const normalized = rawRows.map((row, idx) => {
    const rawTitle = row.title;
    if (typeof rawTitle !== 'string' || !rawTitle.trim()) {
      throw new IntelIntakeError('INVALID_INTEL_ITEM', 400, `${contextLabel}第 ${idx + 1} 条缺少有效字符串标题`);
    }
    const rawSummary = row.summary ?? '';
    if (typeof rawSummary !== 'string') {
      throw new IntelIntakeError('INVALID_INTEL_ITEM', 400, `${contextLabel}第 ${idx + 1} 条摘要必须为字符串`);
    }
    const externalUidRaw = row.external_uid ?? row.externalUid ?? row.uid;
    const externalUid =
      typeof externalUidRaw === 'string' && externalUidRaw.trim()
        ? externalUidRaw.trim().slice(0, 255)
        : null;
    const signalCodeRaw = row.signal_code ?? row.signalCode;
    const signalCode =
      typeof signalCodeRaw === 'string' && signalCodeRaw.trim()
        ? signalCodeRaw.trim().slice(0, 128)
        : undefined;

    const item: NormalizedIntelImportItem = {
      external_uid: externalUid,
      signal_code: signalCode,
      source_channel: coerceEnum<IntelSourceChannel>(
        row.source_channel ?? row.sourceChannel,
        SOURCE_CHANNEL_SET,
        defaultChannel,
        '来源渠道',
      ),
      product_line: coerceEnum<IntelProductLine>(
        row.product_line ?? row.productLine,
        PRODUCT_LINE_SET,
        'SHARED',
        '归属产线',
      ),
      category: coerceEnum<IntelCategory>(
        row.category,
        CATEGORY_SET,
        'customer_pain',
        '情报分类',
      ),
      title: rawTitle.trim().slice(0, 255),
      summary: rawSummary.trim().slice(0, 4000),
      source_url: validateSafeSourceUrl(row.source_url ?? row.sourceUrl),
      score_strategic: parseScoreOrDefault(row.score_strategic ?? row.scoreStrategic, 3),
      score_revenue: parseScoreOrDefault(row.score_revenue ?? row.scoreRevenue, 3),
      score_urgency: parseScoreOrDefault(row.score_urgency ?? row.scoreUrgency, 3),
      score_effort: parseScoreOrDefault(row.score_effort ?? row.scoreEffort, 3),
    };

    // Layer 3: Defense-in-depth post-normalization formula check
    assertNoIntelFormulaInjection(
      [],
      [
        {
          title: item.title,
          summary: item.summary,
          external_uid: item.external_uid ?? '',
          signal_code: item.signal_code ?? '',
          source_url: item.source_url ?? '',
        },
      ],
      contextLabel,
    );
    return item;
  });

  return normalized;
}

export function parseControlledIntelBatch(input: {
  mode?: 'csv' | 'json';
  csvText?: string;
  items?: IntelImportItemInput[];
}): { mode: 'csv' | 'json'; items: NormalizedIntelImportItem[] } {
  if (input.mode === 'csv' || (typeof input.csvText === 'string' && input.csvText.trim())) {
    const parsed = parseIntelCsvText(String(input.csvText ?? ''));
    const items = normalizeAndGuardIntelItems(
      parsed.rawHeaders,
      parsed.records,
      'customer_voc',
      'CSV 批量导入',
    );
    return { mode: 'csv', items };
  }

  if (Array.isArray(input.items)) {
    const rawRows = input.items.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new IntelIntakeError('INVALID_INTEL_ITEM', 400, 'JSON 导入项必须为对象');
      }
      return item as unknown as Record<string, unknown>;
    });
    const items = normalizeAndGuardIntelItems([], rawRows, 'insight_center_mcp', 'JSON 批量导入');
    return { mode: 'json', items };
  }

  throw new IntelIntakeError('INVALID_IMPORT_INPUT', 400, '批量导入需要提供有效的 csvText 或 items');
}
