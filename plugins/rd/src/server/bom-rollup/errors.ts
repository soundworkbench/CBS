import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export class BomRollupServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'BomRollupServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as {
    name?: string;
    code?: string;
    parent?: { code?: string };
    original?: { code?: string };
  };
  if (anyErr.name === 'SequelizeUniqueConstraintError') return true;
  const pgCode = anyErr.code ?? anyErr.parent?.code ?? anyErr.original?.code;
  return pgCode === '23505';
}

export function isSerializationConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as {
    code?: string;
    parent?: { code?: string };
    original?: { code?: string };
  };
  const pgCode = anyErr.code ?? anyErr.parent?.code ?? anyErr.original?.code;
  return pgCode === '40001' || pgCode === '40P01';
}

export async function runInTransaction<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
  options: { isolationLevel?: 'REPEATABLE READ' | 'READ COMMITTED' } = {},
): Promise<T> {
  if (!db.sequelize || typeof db.sequelize.transaction !== 'function') {
    throw new BomRollupServiceError(
      'TRANSACTION_UNAVAILABLE',
      500,
      '数据库事务引擎不可用，拒绝执行非事务写操作',
    );
  }
  return db.sequelize.transaction(async (t: unknown) => {
    if (
      options.isolationLevel === 'REPEATABLE READ' &&
      isPostgresDb(db) &&
      typeof db.sequelize.query === 'function'
    ) {
      await (db.sequelize.query as (sql: string, opts?: Record<string, unknown>) => Promise<unknown>)(
        'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ',
        { transaction: t },
      );
    }
    return fn(t);
  });
}

export function buildLockTxOpts(transaction: unknown): Record<string, unknown> {
  if (!transaction) return {};
  const tx = transaction as { LOCK?: { UPDATE?: unknown } };
  return {
    transaction,
    lock: tx.LOCK?.UPDATE ?? 'UPDATE',
  };
}

export function buildTxOpts(transaction: unknown): Record<string, unknown> {
  return transaction ? { transaction } : {};
}

export function extractAffectedCount(updateResult: unknown): number {
  if (typeof updateResult === 'number') return updateResult;
  if (Array.isArray(updateResult) && typeof updateResult[0] === 'number') {
    return updateResult[0];
  }
  return 0;
}

export function assertCasAffectedOne(
  updateResult: unknown,
  entityLabel: string,
  expectedLockVersion: number,
): void {
  const affected = extractAffectedCount(updateResult);
  if (affected !== 1) {
    throw new BomRollupServiceError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `${entityLabel} 已被其他管理员并发修改，请刷新后重试`,
      { entityLabel, expectedLockVersion, affectedCount: affected },
    );
  }
}

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const CN_MOBILE_PATTERN = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const FEISHU_ID_PATTERN = /\b(?:ou|on)_[A-Za-z0-9]{10,}\b/;

const ALLOWED_ROLE_TITLES = new Set([
  'PLM管理员',
  '研发配置员',
  '系统管理员',
  'PDT经理',
  '硬件工程师',
  '结构工程师',
  '安规工程师',
  '测试负责人',
  '研发工程师',
]);

/**
 * Runtime Zero-PII enforcement:
 * NEVER persists arbitrary personal nicknames, display names, usernames, emails, phones, or Feishu IDs.
 * Always resolves to a canonical institutional role title derived strictly from verified DB roles
 * (or an explicit allowlisted role title).
 */
export function sanitizeBomRollupActorName(
  rawName: string | undefined | null,
  roles: readonly string[] = [],
  fallback = '研发工程师',
): string {
  if (roles.includes('plm_admin')) return 'PLM管理员';
  if (roles.includes('rd_builder')) return '研发配置员';
  if (roles.includes('admin') || roles.includes('root')) return '系统管理员';
  if (roles.includes('pdt_manager') || roles.includes('rd_pm')) return 'PDT经理';
  if (roles.includes('rd_hardware') || roles.includes('hardware_engineer')) return '硬件工程师';
  if (roles.includes('rd_structural') || roles.includes('structural_engineer')) return '结构工程师';
  if (roles.includes('rd_qa') || roles.includes('qa_engineer')) return '测试负责人';

  const trimmed = (rawName ?? '').trim();
  if (trimmed && ALLOWED_ROLE_TITLES.has(trimmed)) {
    return trimmed;
  }
  return ALLOWED_ROLE_TITLES.has(fallback) ? fallback : '研发工程师';
}

/**
 * P0 Commercial Confidentiality Redline:
 * Strictly blocks any real procurement price / floor price / contract price / settlement price /
 * vendor quote terminology or payload fields from entering engineering target reference costs.
 */
const FORBIDDEN_PROCUREMENT_TEXT_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  {
    label: '采购价/采购底价/采购合同',
    regex:
      /(?:采购(?:底|单|合同|实际|真实|含税|未税|报|协议|历史|结算|参考)?价|采购(?:合同|成本|订单|报价|发票)|(?:真实|实际)采购|含税价|未税价|进货价|进价)/i,
  },
  {
    label: '合同价/财务结算价/供应商报价',
    regex:
      /(?:合同(?:底|单|结算)?价|财务(?:结算|成本|单|核算)?价|财务成本|结算(?:底|单)?价|发票价|报价底价|成本底价|底价|成交价|协议价|中标价|议价|供应商(?:报价|单价|底价)|(?:ERP|SAP|PO)\s*(?:采购|标准|单|成本)?价)/i,
  },
  {
    label: 'confidential procurement cost term',
    regex:
      /\b(?:procurement|purchase|contract|settlement|invoice|bottom|floor|vendor|supplier|po|erp|sap)\s*(?:unit\s*)?(?:price|cost|quote|rate)\b|\b(?:actual|real|financial)\s*(?:unit\s*)?(?:cost|price)\b/i,
  },
];

const ALLOWED_EXPLICIT_KEYS = new Set(['confirm_non_procurement']);

const FORBIDDEN_KEY_PATTERN =
  /(?:procurement|purchase|contract|settlement|invoice|bottom|floor|vendor_quote|supplier_price|po_price|actual_cost|real_cost|financial_cost|unit_purchase)/i;

function normalizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '');
}

export function assertNoConfidentialProcurementData(
  rawPayload: Record<string, unknown> | null | undefined,
  textValues: ReadonlyArray<string | null | undefined> = [],
): void {
  if (rawPayload && typeof rawPayload === 'object') {
    for (const key of Object.keys(rawPayload)) {
      const normalized = normalizeKey(key);
      if (ALLOWED_EXPLICIT_KEYS.has(normalized)) continue;
      if (FORBIDDEN_KEY_PATTERN.test(normalized)) {
        throw new BomRollupServiceError(
          'CONFIDENTIAL_COST_FORBIDDEN',
          400,
          `禁止传入商业机密采购底价/合同价字段（${key}），本模块仅维护研发工程目标参考成本`,
          { rejectedKey: key },
        );
      }
    }
  }

  for (const text of textValues) {
    if (!text) continue;
    for (const rule of FORBIDDEN_PROCUREMENT_TEXT_PATTERNS) {
      if (rule.regex.test(text)) {
        throw new BomRollupServiceError(
          'CONFIDENTIAL_COST_FORBIDDEN',
          400,
          `备注内容命中商业机密红线（${rule.label}），严禁录入采购价、合同底价或财务结算价信息`,
          { matchedRule: rule.label },
        );
      }
    }
    if (EMAIL_PATTERN.test(text) || CN_MOBILE_PATTERN.test(text) || FEISHU_ID_PATTERN.test(text)) {
      throw new BomRollupServiceError(
        'PII_FORBIDDEN',
        400,
        '备注内容不得包含个人邮箱、手机号或飞书个人标识（零 PII 红线）',
      );
    }
  }
}
