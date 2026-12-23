import { scanMeegleSyncPii, type PiiViolation } from '../pii-guard';
import { IpdOpsServiceError } from './errors';

const CUSTOMER_PII_FORBIDDEN_KEYS = new Set([
  'customer_name',
  'customername',
  'customer_phone',
  'customerphone',
  'customer_email',
  'customeremail',
  'contact_name',
  'contactname',
  'contact_phone',
  'contactphone',
  'contact_email',
  'contactemail',
  'address',
  'customer_address',
  'customeraddress',
  'id_card',
  'idcard',
  'national_id',
  'nationalid',
  'mobile',
  'phone',
  'email',
  'open_id',
  'openid',
  'union_id',
  'unionid',
  'chat_id',
  'chatid',
  'feishu_open_id',
  'feishu_union_id',
  'feishu_chat_id',
  'wechat',
  'wx_id',
]);

// Matches 18-digit CN national IDs, formatted CN mobile numbers, and Feishu ou_/on_/oc_ identifiers
const CN_ID_PATTERN = /(?<![\da-f])(?<!\d\.)\d{17}[\dX](?![\da-f])/i;
const CN_MOBILE_FORMATTED_PATTERN = /(?:^|[^\d])1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}(?:$|[^\d])/;
const FEISHU_ENTITY_ID_PATTERN = /\b(?:ou|on|oc)_[A-Za-z0-9]{10,}\b/;

export interface WorkItemPiiViolation {
  path: string;
  kind:
    | PiiViolation['kind']
    | 'customer_pii_key'
    | 'national_id_pattern'
    | 'feishu_chat_id_pattern';
  detail: string;
}

function normalizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '');
}

function scanExtraPiiRecursive(input: unknown, currentPath = '$'): WorkItemPiiViolation[] {
  const out: WorkItemPiiViolation[] = [];

  if (typeof input === 'string') {
    if (CN_MOBILE_FORMATTED_PATTERN.test(input)) {
      out.push({
        path: currentPath,
        kind: 'phone_pattern',
        detail: '检测到手机号/电话号码格式字符串',
      });
    }
    if (CN_ID_PATTERN.test(input)) {
      out.push({
        path: currentPath,
        kind: 'national_id_pattern',
        detail: '检测到疑似居民身份证号格式字符串',
      });
    }
    if (FEISHU_ENTITY_ID_PATTERN.test(input)) {
      out.push({
        path: currentPath,
        kind: 'feishu_chat_id_pattern',
        detail: '检测到飞书个人或群组标识（ou_/on_/oc_）',
      });
    }
    return out;
  }

  if (Array.isArray(input)) {
    for (let i = 0; i < input.length; i++) {
      out.push(...scanExtraPiiRecursive(input[i], `${currentPath}[${i}]`));
    }
    return out;
  }

  if (input && typeof input === 'object') {
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      const norm = normalizeKey(key);
      const compact = norm.replace(/_/g, '');
      const childPath = `${currentPath}.${key}`;
      if (CUSTOMER_PII_FORBIDDEN_KEYS.has(norm) || CUSTOMER_PII_FORBIDDEN_KEYS.has(compact)) {
        out.push({
          path: childPath,
          kind: 'customer_pii_key',
          detail: `禁止包含客户或个人敏感 PII 字段：${key}`,
        });
      }
      out.push(...scanExtraPiiRecursive(val, childPath));
    }
  }

  return out;
}

/**
 * Unified Zero-PII scanner for IPD work-items sync and customer-facing/complaint inputs.
 * Combines `scanMeegleSyncPii` with strict customer PII key denylist, 18-digit CN ID,
 * and Feishu `ou_`/`on_`/`oc_` ID detection.
 */
export function scanWorkItemsSyncPii(input: unknown): WorkItemPiiViolation[] {
  const baseViolations = scanMeegleSyncPii(input);
  const extraViolations = scanExtraPiiRecursive(input);

  const seen = new Set<string>();
  const combined: WorkItemPiiViolation[] = [];
  for (const v of [...baseViolations, ...extraViolations]) {
    const key = `${v.path}|${v.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(v);
  }
  return combined;
}

/**
 * Throws 400 `PII_REJECTED` when any forbidden PII key or pattern is detected.
 */
export function assertZeroPiiWorkItemPayload(
  input: unknown,
  contextLabel = '工作项载荷',
): void {
  const violations = scanWorkItemsSyncPii(input);
  if (violations.length > 0) {
    throw new IpdOpsServiceError(
      'PII_REJECTED',
      400,
      `${contextLabel}包含禁止的敏感 PII 字段或格式（邮箱/手机号/身份证号/飞书个人标识/客户联系方式），已拒绝写入`,
      { violations: violations.slice(0, 12) },
    );
  }
}
