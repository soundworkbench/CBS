// ==================== Recursive Zero-PII Scanner ====================

const FORBIDDEN_PII_KEYS = new Set([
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
  'employee_id',
  'employeeid',
  'customer_name',
  'customername',
  'customer_email',
  'customeremail',
  'customer_phone',
  'customerphone',
  'supplier_name',
  'suppliername',
  'vendor_name',
  'vendorname',
  'vendor_email',
  'vendoremail',
  'vendor_phone',
  'vendorphone',
  'buyer_name',
  'buyername',
  'person_name',
  'personname',
  'owner_email',
  'owneremail',
  'owner_name',
  'ownername',
  'assignee_name',
  'assigneename',
  'assignee_email',
  'assigneeemail',
  'reporter_name',
  'reportername',
  'reporter_email',
  'reporteremail',
  'creator_name',
  'creatorname',
  'creator_email',
  'creatoremail',
  'contact_name',
  'contactname',
  'contact_phone',
  'contactphone',
  'id_card',
  'idcard',
  'passport',
  'address',
  'salary',
  'base_salary',
  'basesalary',
  'personal_bonus',
  'personalbonus',
  'bank_account',
  'bankaccount',
  'tax_id',
  'taxid',
]);

const EMAIL_PATTERN = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/u;
const PHONE_PATTERNS = [
  /(?<!\d)1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)/,
  /(?<!\d)(?:\(0\d{2,3}\)|0\d{2,3}[ -])\s*[2-9]\d{6,7}(?!\d)/,
  /(?<!\d)(?:\([2-9]\d{2}\)\s*|[2-9]\d{2}[ .-])[2-9]\d{2}[ .-]\d{4}(?!\d)/,
  /\+[1-9]\d{0,2}[ .-]?(?:\(\d{1,4}\)|\d{2,4})[ .-]?\d{2,4}[ .-]?\d{3,4}(?!\d)/,
];
const PERSONAL_ID_PATTERNS = [
  /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dX](?!\d)/i,
  /(?<!\d)[1-9]\d{7}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}(?!\d)/,
];
const FEISHU_USER_ID_PATTERN = /\b(?:ou|on)_[a-z\d]{10,}\b/i;

export interface PiiViolation {
  path: string;
  kind: 'forbidden_key' | 'email_pattern' | 'phone_pattern' | 'feishu_id_pattern' | 'personal_id_pattern';
  detail: string;
}

function normalizeKeyName(key: string): string {
  return key.normalize('NFKC')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '');
}

export function scanForPii(input: unknown, currentPath = '$'): PiiViolation[] {
  const violations: PiiViolation[] = [];

  if (typeof input === 'number' && Number.isSafeInteger(input)) input = String(input);
  if (typeof input === 'string') {
    const text = input.normalize('NFKC').replace(/\p{Cf}/gu, '');
    if (EMAIL_PATTERN.test(text)) {
      violations.push({
        path: currentPath,
        kind: 'email_pattern',
        detail: '检测到邮箱格式字符串',
      });
    }
    if (PHONE_PATTERNS.some((pattern) => pattern.test(text))) {
      violations.push({
        path: currentPath,
        kind: 'phone_pattern',
        detail: '检测到手机号格式字符串',
      });
    }
    if (FEISHU_USER_ID_PATTERN.test(text)) {
      violations.push({
        path: currentPath,
        kind: 'feishu_id_pattern',
        detail: '检测到飞书个人标识（open_id / union_id）',
      });
    }
    if (PERSONAL_ID_PATTERNS.some((pattern) => pattern.test(text))) {
      violations.push({ path: currentPath, kind: 'personal_id_pattern', detail: '检测到个人证件标识' });
    }
    return violations;
  }

  if (Array.isArray(input)) {
    input.forEach((item, index) => {
      violations.push(...scanForPii(item, `${currentPath}[${index}]`));
    });
    return violations;
  }

  if (input && typeof input === 'object') {
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      violations.push(...scanForPii(key, currentPath));
      const normalized = normalizeKeyName(key);
      const compact = normalized.replace(/_/g, '');
      const childPath = `${currentPath}.*`;
      if (FORBIDDEN_PII_KEYS.has(normalized) || FORBIDDEN_PII_KEYS.has(compact)) {
        violations.push({
          path: currentPath,
          kind: 'forbidden_key',
          detail: '检测到禁止字段',
        });
      }
      violations.push(...scanForPii(value, childPath));
    }
  }

  return violations;
}
