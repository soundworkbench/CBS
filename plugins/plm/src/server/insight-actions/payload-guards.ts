import { InsightActionsError } from './errors';

const FORMULA_INJECTION_RE = /^[\t\r]|^[\s\uFEFF\u200B]*[=+\-@]/;
const FORMULA_CONTROL_PREFIX_RE = /^[ \uFEFF\u200B]*[\t\r]/;
const DANGEROUS_FORMULA_CALL_RE = /\b(?:HYPERLINK|WEBSERVICE|IMPORTXML|IMPORTDATA|IMPORTFEED|IMPORTHTML|IMPORTRANGE)\s*\(/i;
const COMMAND_PIPE_RE = /(?:^|[^A-Za-z0-9_])(?:CMD|POWERSHELL|MSHTA|WSCRIPT)\s*\|/i;
const NUMBER = String.raw`\d+(?:\.\d+)?(?:[eE][+-]?\d+)?`;
const QUANTITY = String.raw`${NUMBER}(?: *[\p{L}%°Ω]+(?:[·/][\p{L}%°Ω]+)*)?`;
const SIGNED_ENGINEERING_VALUE_RE = new RegExp(
  String.raw`^[+-]${QUANTITY}(?: *(~|–|—|-|\bto\b) *[+−-]?${QUANTITY})?$`, 'iu',
);
const TEMPERATURE = String.raw`${NUMBER}(?: *°[CF])?`;
const ASCII_TEMPERATURE_RANGE_RE = new RegExp(
  String.raw`^(?=.*°[CF])[+-]${TEMPERATURE} *- *[+−-]?${TEMPERATURE}$`, 'i',
);

function isFormula(value: string, allowSignedEngineeringValue = true): boolean {
  const normalized = value.normalize('NFKC');
  if (DANGEROUS_FORMULA_CALL_RE.test(normalized) || COMMAND_PIPE_RE.test(normalized)
    || FORMULA_CONTROL_PREFIX_RE.test(normalized)) return true;
  if (!FORMULA_INJECTION_RE.test(normalized)) return false;
  if (!allowSignedEngineeringValue) return true;
  const trimmed = normalized.replace(/^[\s\u200B]*/, '').trimEnd();
  const engineeringValue = SIGNED_ENGINEERING_VALUE_RE.exec(trimmed);
  return !engineeringValue || (engineeringValue[1] === '-'
    && (/[\r\n]/.test(normalized) || !ASCII_TEMPERATURE_RANGE_RE.test(trimmed)));
}
const EMAIL_INLINE_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const CN_MOBILE_INLINE_RE = /(?<!\d)(?:\+?86[\s-]?)?1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g;
const CN_ID_INLINE_RE = /(?<!\d)\d{17}[\dXx](?!\d)/g;
const LABELED_NAME_RE = /(?:姓名|联系人|对接人|owner[ _-]?name|contact(?:[ _-]?name)?)[ \t]*[:=：][^、，,。;；\r\n]+/gi;
const INTL_PHONE_INLINE_RE = /\+\d{1,3}[\s-]?\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}/g;
const CN_LANDLINE_INLINE_RE = /(?<!\d)0\d{2,3}[-\s]\d{7,8}(?!\d)/g;
const FEISHU_ID_INLINE_RE = /(?<![a-z0-9])(?:ou|on)_[a-z0-9]+/gi;
const MEEGLE_KEY_INLINE_RE = /\b7[0-9]{18}\b/g;

const STRIPPED_PII_KEYS = new Set([
  'name',
  'owner_name',
  'ownername',
  'assignee_name',
  'username',
  'nickname',
  'real_name',
  'employee_name',
  'full_name',
  'contacts',
  'contact',
  'contact_name',
  'contactname',
  'contact_phone',
  'contactphone',
  'contact_email',
  'contactemail',
  'contact_info',
  'contactinfo',
  'phone',
  'mobile',
  'tel',
  'telephone',
  'cellphone',
  'fax',
  'email',
  'mail',
  'wechat',
  'qq',
  'open_id',
  'openid',
  'union_id',
  'unionid',
  'user_key',
  'userkey',
  'people',
  'persons',
  'person_name',
  'personname',
  'id_card',
  'idcard',
  'passport',
  'address',
  'salary',
  'bank_account',
  'bankaccount',
]);

const STRIPPED_PII_CN_SUBSTRINGS = [
  '姓名',
  '联系人',
  '联系电话',
  '联系方式',
  '对接人',
  '手机号',
  '邮箱',
  '微信',
  '身份证',
  '住址',
];

function normalizeKey(key: string): string {
  return key
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '');
}

function isStrippedPiiKey(rawKey: string): boolean {
  const trimmed = rawKey.trim();
  if (!trimmed) return false;
  for (const cn of STRIPPED_PII_CN_SUBSTRINGS) {
    if (trimmed.includes(cn)) return true;
  }
  const norm = normalizeKey(trimmed);
  return STRIPPED_PII_KEYS.has(norm) || STRIPPED_PII_KEYS.has(norm.replace(/_/g, ''));
}

export function scrubInlinePiiText(text: string): string {
  const normalized = text.normalize('NFKC');
  const result = normalized
    .replace(LABELED_NAME_RE, '[已脱敏]')
    .replace(CN_ID_INLINE_RE, '[已脱敏]')
    .replace(EMAIL_INLINE_RE, '[已脱敏]')
    .replace(CN_MOBILE_INLINE_RE, '[已脱敏]')
    .replace(INTL_PHONE_INLINE_RE, '[已脱敏]')
    .replace(CN_LANDLINE_INLINE_RE, '[已脱敏]')
    .replace(FEISHU_ID_INLINE_RE, '[已脱敏]')
    .replace(MEEGLE_KEY_INLINE_RE, '[已脱敏]');
  return result === normalized ? text : result;
}

/**
 * Recursively strips forbidden PII / `contacts` fields and redacts inline personal identifiers.
 */
export function stripUpstreamPii<T>(input: T, depth = 0): T {
  if (depth > 16) return null as T;
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    return scrubInlinePiiText(input) as unknown as T;
  }
  if (Array.isArray(input)) {
    return input.map((item) => stripUpstreamPii(item, depth + 1)) as unknown as T;
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (isStrippedPiiKey(k) || hasInlinePii(k) ||
          k === '__proto__' || k === 'prototype' || k === 'constructor') continue;
      out[k] = stripUpstreamPii(v, depth + 1);
    }
    return out as T;
  }
  if (typeof input === 'number' && hasInlinePii(String(input))) return null as T;
  return input;
}

export function hasInlinePii(value: string): boolean {
  return scrubInlinePiiText(value) !== value;
}

export function hasPayloadPii(value: unknown, depth = 0): boolean {
  if (depth > 16) return true;
  if (typeof value === 'string' || typeof value === 'number') return hasInlinePii(String(value));
  if (Array.isArray(value)) return value.some((child) => hasPayloadPii(child, depth + 1));
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) =>
    isStrippedPiiKey(key) || hasInlinePii(key) || hasPayloadPii(child, depth + 1));
}

export function safeBusinessId(value: unknown, limit = 128): string | null {
  const text = typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : typeof value === 'string' ? value.trim() : '';
  return text.length <= limit && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(text) &&
    !hasInlinePii(text) ? text : null;
}

export function safeCursor(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_-][A-Za-z0-9._~=-]{0,254}$/.test(value) &&
    !hasInlinePii(value) ? value : null;
}

export function safeDate(value: unknown): string | null {
  if (!(value instanceof Date) &&
      (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2}))?$/.test(value))) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function decodeUrlPath(value: string): string {
  let decoded = value;
  while (/%[0-9a-f]{2}/i.test(decoded)) {
    const next = decodeURIComponent(decoded);
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}

export function hasPeoplePath(path: string): boolean {
  return decodeUrlPath(path).split(/[\\/]/).some((part) => /^people(?:$|[;?#])/i.test(part));
}

function scanFormulaRecursive(
  val: unknown,
  path: string,
  violations: Array<{ path: string; detail: string }>,
  depth = 0,
): void {
  if (depth > 16 || val === null || val === undefined) return;
  if (typeof val === 'string') {
    if (isFormula(val)) {
      violations.push({
        path,
        detail: `字段 ${path} 包含危险公式`,
      });
    }
    return;
  }
  if (Array.isArray(val)) {
    val.forEach((item, idx) => scanFormulaRecursive(item, `${path}[${idx}]`, violations, depth + 1));
    return;
  }
  if (typeof val === 'object') {
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (isFormula(k, false)) {
        violations.push({ path: `${path}.${k}`, detail: `键名 ${k} 包含危险公式` });
      }
      scanFormulaRecursive(v, `${path}.${k}`, violations, depth + 1);
    }
  }
}

export function assertNoFormulaInjection(payload: unknown, contextLabel: string): void {
  const violations: Array<{ path: string; detail: string }> = [];
  scanFormulaRecursive(payload, '$', violations);
  if (violations.length > 0) {
    throw new InsightActionsError(
      'FORMULA_INJECTION_DETECTED',
      400,
      `${contextLabel}拦截潜在公式注入（共 ${violations.length} 处）`,
    );
  }
}

export function sanitizeUpstreamRows(
  rawRows: Array<Record<string, unknown>>,
  contextLabel: string,
): Array<Record<string, unknown>> {
  const cleaned = rawRows.map((row) => stripUpstreamPii(row));
  assertNoFormulaInjection(cleaned, contextLabel);
  return cleaned;
}
