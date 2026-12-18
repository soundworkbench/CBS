import { createHash, timingSafeEqual } from 'node:crypto';

const FORBIDDEN_SYNC_PII_KEYS = new Set([
  'email',
  'mail',
  'phone',
  'mobile',
  'tel',
  'telephone',
  'cellphone',
  'open_id',
  'openid',
  'union_id',
  'unionid',
  'user_id',
  'userid',
  'user_key',
  'userkey',
  'employee_id',
  'employeeid',
  'owner_email',
  'owneremail',
  'assignee_email',
  'assigneeemail',
  'reporter_email',
  'reporteremail',
  'creator_email',
  'creatoremail',
  'contact_phone',
  'contactphone',
  'id_card',
  'idcard',
  'passport',
  'address',
  'salary',
  'bank_account',
  'bankaccount',
  'tax_id',
  'taxid',
]);

const FORBIDDEN_STRICT_ZERO_NAME_KEYS = new Set([
  ...FORBIDDEN_SYNC_PII_KEYS,
  'ow',
  'owner',
  'owners',
  'owner_name',
  'ownername',
  'assignee',
  'assignees',
  'assignee_name',
  'assigneename',
  'person_name',
  'personname',
  'member_name',
  'membername',
  'creator_name',
  'creatorname',
  'reporter_name',
  'reportername',
  'user_name',
  'username',
  'contact_name',
  'contactname',
]);

// A single local-part character suffices for this unanchored substring check.
// Domain runs following distinct @ markers cannot overlap.
function containsEmail(text: string): boolean {
  for (let at = text.indexOf('@', 1); at !== -1; at = text.indexOf('@', at + 1)) {
    if (!/[a-zA-Z0-9._%+-]/.test(text[at - 1])) continue;
    for (let i = at + 1; i < text.length && /[a-zA-Z0-9.-]/.test(text[i]); i++) {
      if (i > at + 1 && text[i] === '.' && /^[a-zA-Z]{2}$/.test(text.slice(i + 1, i + 3))) {
        return true;
      }
    }
  }
  return false;
}

const CN_MOBILE_PATTERN = /(?:^|[^\d])1[3-9]\d{9}(?:$|[^\d])/;
const INTL_PHONE_PATTERN = /\+\d{1,3}[\s-]?\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}/;
const FEISHU_USER_ID_PATTERN = /\b(?:ou|on)_[a-zA-Z0-9]{10,}\b/;
const MEEGLE_USER_KEY_PATTERN = /\b7[0-9]{18}\b/;

export interface PiiViolation {
  path: string;
  kind:
    | 'forbidden_key'
    | 'email_pattern'
    | 'phone_pattern'
    | 'feishu_id_pattern'
    | 'meegle_user_key_pattern';
  detail: string;
}

function normalizeKeyName(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '');
}

export interface PiiScanOptions {
  skipPhonePatternKeys?: ReadonlySet<string>;
}

function scanRecursive(
  input: unknown,
  forbiddenKeys: Set<string>,
  currentPath = '$',
  options?: PiiScanOptions,
  currentKey?: string,
): PiiViolation[] {
  const violations: PiiViolation[] = [];

  if (typeof input === 'string') {
    if (containsEmail(input)) {
      violations.push({
        path: currentPath,
        kind: 'email_pattern',
        detail: '检测到邮箱格式字符串',
      });
    }
    const skipPhone = Boolean(currentKey && options?.skipPhonePatternKeys?.has(currentKey));
    if (!skipPhone && (CN_MOBILE_PATTERN.test(input) || INTL_PHONE_PATTERN.test(input))) {
      violations.push({
        path: currentPath,
        kind: 'phone_pattern',
        detail: '检测到手机号/电话号码格式字符串',
      });
    }
    if (FEISHU_USER_ID_PATTERN.test(input)) {
      violations.push({
        path: currentPath,
        kind: 'feishu_id_pattern',
        detail: '检测到飞书个人标识（open_id / union_id）',
      });
    }
    if (MEEGLE_USER_KEY_PATTERN.test(input)) {
      violations.push({
        path: currentPath,
        kind: 'meegle_user_key_pattern',
        detail: '检测到飞书项目个人 user_key 标识',
      });
    }
    return violations;
  }

  if (Array.isArray(input)) {
    input.forEach((item, index) => {
      violations.push(
        ...scanRecursive(item, forbiddenKeys, `${currentPath}[${index}]`, options, currentKey),
      );
    });
    return violations;
  }

  if (input && typeof input === 'object') {
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      const normalized = normalizeKeyName(key);
      const compact = normalized.replace(/_/g, '');
      const childPath = `${currentPath}.${key}`;
      if (forbiddenKeys.has(normalized) || forbiddenKeys.has(compact)) {
        violations.push({
          path: childPath,
          kind: 'forbidden_key',
          detail: `禁止字段名: ${key}`,
        });
      }
      violations.push(...scanRecursive(value, forbiddenKeys, childPath, options, key));
    }
  }

  return violations;
}

export function scanMeegleSyncPii(input: unknown, options?: PiiScanOptions): PiiViolation[] {
  return scanRecursive(input, FORBIDDEN_SYNC_PII_KEYS, '$', options);
}

export function scanZeroPiiStrict(input: unknown, options?: PiiScanOptions): PiiViolation[] {
  return scanRecursive(input, FORBIDDEN_STRICT_ZERO_NAME_KEYS, '$', options);
}

/** Only a plain display label can be copied into a form or its audit trail. */
export function safeDisplayName(raw: string): string | undefined {
  const name = raw.trim();
  const normalized = name.normalize('NFKC');
  if (!name || name.length > 80 || /[\p{Cc}\p{Cf}@<>]/u.test(normalized)) return undefined;
  if (scanZeroPiiStrict(normalized).length || /\d{7}/.test(normalized.replace(/[\s().-]/g, ''))) return undefined;
  return name;
}

export function constantTimeTokenEqual(expected: string, actual: string): boolean {
  if (!expected || !actual) return false;
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  const actualDigest = createHash('sha256').update(actual, 'utf8').digest();
  const digestEqual = timingSafeEqual(expectedDigest, actualDigest);
  return digestEqual && expected.length === actual.length;
}
