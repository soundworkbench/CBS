import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { hasFinancialViewRole } from '../../shared/access-control/types';
import {
  GTM_FINANCIAL_READ_ROLES,
  GTM_FINANCIAL_WRITE_ROLES,
  GTM_READ_ROLES,
  GTM_WRITE_ROLES,
  type GtmAudienceScope,
  type GtmSalesKitType,
} from '../../shared/gtm/index';
import { getBearerToken } from '../auth-helpers';
import { scanZeroPiiStrict } from '../pii-guard';

export class GtmServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: string, status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'GtmServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface GtmActor {
  userId: string;
  roles: string[];
  canViewBusinessFinancials: boolean;
}

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);
const GTM_READ_ROLE_SET = new Set<string>([
  ...GTM_READ_ROLES.map((r) => r.toLowerCase()),
  ...GTM_FINANCIAL_READ_ROLES.map((r) => r.toLowerCase()),
]);
const GTM_WRITE_ROLE_SET = new Set<string>(GTM_WRITE_ROLES.map((r) => r.toLowerCase()));
const GTM_FINANCIAL_READ_ROLE_SET = new Set<string>(
  GTM_FINANCIAL_READ_ROLES.map((r) => r.toLowerCase()),
);
const GTM_FINANCIAL_WRITE_ROLE_SET = new Set<string>(
  GTM_FINANCIAL_WRITE_ROLES.map((r) => r.toLowerCase()),
);

const PII_TEXT_PATTERNS = [
  { reason: '邮箱', pattern: /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/iu },
  { reason: '个人标识', pattern: /\b(?:ou|on)_[a-z0-9]{10,}\b|(?<!\d)7\d{18}(?!\d)/iu },
  { reason: '证件号', pattern: /(?<!\d)[1-9]\d{16}[\dX](?!\d)/iu },
  { reason: '电话号码', pattern: /(?<!\d)(?:\+|00)[1-9]\d{0,2}(?:[ .()-]*\d){7,14}(?!\d)/u },
  {
    reason: '电话号码',
    pattern: /(?<!\d)(?:1[ .-]?)?(?:\([2-9]\d{2}\)[ .-]*|[2-9]\d{2}[ .-])[2-9]\d{2}[ .-]?\d{4}(?!\d)/u,
  },
  { reason: '电话号码', pattern: /(?<!\d)(?:\(0\d{2,3}\)[ \t-]*|0\d{2,3}[ \t-]+)\d{7,8}(?!\d)/u },
  { reason: '手机号码', pattern: /(?<!\d)1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}(?!\d)/u },
  {
    reason: '电话号码',
    pattern: /(?:电话(?:号码)?|座机(?:号码)?|\b(?:tel(?:ephone)?|phone)\b\.?)[ \t:=]*\d{3}-\d{4}(?!\d|[.-]\d|[ \t]*(?:\/[ \t]*)?(?:万?元|套|台|件|\b(?:USD|CNY|RMB|Hz|kHz|V|mV|dB|mm)\b))/iu,
  },
  {
    reason: '联系人姓名',
    pattern: /(?:联系人(?:姓名)?|对接人|客户姓名|采购人(?:姓名)?|决策人|负责人(?:姓名)?|客户经理|销售代表|姓名)["'”]*(?:[ \t]*[:=][ \t]*|[ \t]+)["'“]?(?:\p{Script=Han}+|[A-Z][\p{L}.'’-]*(?:[ \t]+[A-Z][\p{L}.'’-]*){0,3})/iu,
  },
  {
    reason: '联系人姓名',
    pattern: /\b(?:contact(?:[_ ]?name)?|full[_ ]?name|customer[_ ]?name|attn\.?|attention)["'”]*[ \t]*[:=][ \t]*["'“]?[\p{L}][\p{L}.'’-]*(?:[ \t]+[\p{L}][\p{L}.'’-]*){0,3}/iu,
  },
  {
    reason: '联系人姓名',
    pattern: /\b(?:contact[_ ]name|full[_ ]name|customer[_ ]name|attn\.?|attention)[ \t]+["'“]?[\p{L}][\p{L}.'’-]*(?:[ \t]+[\p{L}][\p{L}.'’-]*){0,3}/iu,
  },
  {
    reason: '联系人姓名',
    pattern: /\b[Cc][Oo][Nn][Tt][Aa][Cc][Tt][ \t]+["'“]?[A-Z][\p{L}.'’-]*(?:[ \t]+[A-Z][\p{L}.'’-]*){0,3}/u,
  },
];

const UNLABELLED_SEGMENT_NUMBER = /\d{7,}/gu;

const COMMON_SURNAME_HONORIFIC_RE =
  /(^|[\s,，;；:：。！？、(（/])(?:张|王|李|赵|刘|陈|杨|黄|周|吴|徐|孙|马|朱|胡|郭|何|林|罗|高|郑|梁|谢|宋|唐|许|邓|冯|韩|曹|曾|彭|萧|蔡|潘|田|董|袁|于|余|叶|蒋|杜|苏|魏|程|吕|丁|沈|任|姚|卢|傅|钟|姜|崔|谭|廖|范|汪|陆|金|石|戴|贾|韦|夏|邱|方|侯|邹|熊|孟|秦|白|江|阎|薛|尹|段|雷|黎|史|龙|陶|贺|顾|毛|郝|龚|邵|万|钱|严|覃|武|戚|莫|孔|向|常)\p{Script=Han}{0,2}?(?:先生|女士|小姐|总|经理|主任|部长|科长|博士|工)(?=$|[\s,，;；:：。！？、)）/])/u;

const PROCUREMENT_TERMS = [
  /供应商|供应价|供货商|供货价|供方|原厂|代理商|采购|实[际\s]*采|进[价货]|拿货|成交|结算|底价|成本|出厂价|核价|合同价|协议价|订单价|毛利底线|\bP\.?O\.?\s*(?:单)?价/iu,
  /\b(?:suppliers?|vendors?|procurement|purchas(?:e|es|ed|ing)|wholesale)\b/iu,
  /\b(?:(?:supplier|vendor)(?:actual|net)?(?:purchase)?|(?:actual|minimum)?purchase|procurement)(?:cost|price|floor)(?:amount|cents|usd|cny|rmb|min|max)?\b/iu,
  /\b(?:cost[\s_.-]*floor|(?:unit|landed|bom|factory|net)[\s_.-]*cost|(?:invoice|settlement|transaction|contract|actual|po)[\s_.-]*price)\b/iu,
];
const QUOTE_MONEY = /[¥$€£]|\b(?:CNY|RMB|USD|EUR|GBP)\s*[+-]?\s*\d|[\d一二三四五六七八九十百千万亿两零〇壹贰叁肆伍陆柒捌玖拾佰仟]\s*(?:万\s*)?(?:元(?:整)?(?!件)|人民币|美元|欧元|港币|英镑|块钱|块(?!\p{Script=Han})|圆|RMB|CNY|USD|EUR|GBP)/iu;
const OTHER_PRICE_CONTEXT = /报价|价格|价位|单价|总价|售价|零售价|目录价|牌价|折扣|折让|费用|金额|\b(?:prices?|pricing|costs?|rates?|discount|dollars?|yuan)\b/iu;
const CATALOG_AMOUNT = /(?:(?:人民币|CNY|RMB|USD|EUR|GBP|[¥$€£])\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?\s*(?:万?元|万|人民币|美元|欧元|CNY|RMB|USD|EUR|GBP)?/iu;
const CATALOG_PRICE_RANGE = new RegExp(
  `^(?:(?:公开)?目录价(?:格)?(?:区间|范围)?|(?:public )?(?:list|catalog(?:ue)?) price(?: range)?)\\s*(?:[:=]|为)?\\s*` +
  `${CATALOG_AMOUNT.source}(?:\\s*(?:[-~–—]|至|到|to)\\s*${CATALOG_AMOUNT.source})?(?:\\s*/\\s*(?:台|套|件|个|unit))?[。.]?$`,
  'iu',
);
const SPEC_MODEL_CODE = /\b[A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)+\b|\b[A-Z]+\d[A-Z0-9]*(?:\.\d+)*\b/giu;
const SPEC_MEASUREMENT = /(?<!\d)\d+(?:\.\d+)?(?:\s*[-~–—至]\s*\d+(?:\.\d+)?)?\s*(?:mm|cm|km|m|kg|g|khz|mhz|ghz|hz|db|mpa|kpa|pa|kv|mv|v|ma|a|kw|w|ms|s|gb|mb|℃|°C|通道|路|轴|档|级|位|英寸|寸|个|套|件|台|年|个月|块(?=\p{Script=Han})|%)(?![a-z\d])/giu;

function normalizeGtmText(text: string): string {
  return text.normalize('NFKC').replace(/\p{Cf}/gu, '');
}

export function hasConfigQuoteCostFloor(value: unknown): boolean {
  if (typeof value === 'string') {
    const text = normalizeGtmText(value);
    const terms = text
      .replace(/([a-z\d])([A-Z])/g, '$1 $2')
      .replace(/(?<=\p{Script=Han})[\s._-]+(?=\p{Script=Han})/gu, '')
      .replace(/_/g, ' ');
    if (PROCUREMENT_TERMS.some((pattern) => pattern.test(terms))) return true;
    if (/^\s*[\[{]/.test(text)) {
      try {
        return hasConfigQuoteCostFloor(JSON.parse(text));
      } catch {
        return false;
      }
    }
    return false;
  }
  if (Array.isArray(value)) return value.some(hasConfigQuoteCostFloor);
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, entry]) =>
    hasConfigQuoteCostFloor(key) || hasConfigQuoteCostFloor(entry),
  );
}

export function hasConfigQuoteMoney(value: unknown): boolean {
  return typeof value === 'string' && QUOTE_MONEY.test(normalizeGtmText(value));
}

function isStandardOptionSpecification(text: string): boolean {
  if (!/\p{L}/u.test(text) || QUOTE_MONEY.test(text) || OTHER_PRICE_CONTEXT.test(text)) return false;
  // Model identifiers and measured quantities belong in specifications. Bare numbers can be unlabelled prices.
  const remainder = text.replace(SPEC_MODEL_CODE, '').replace(SPEC_MEASUREMENT, '');
  return !/\d/u.test(remainder);
}

export function configQuoteViolation(record: Record<string, unknown>) {
  if (hasConfigQuoteCostFloor(record)) return 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN';
  const content = record.summary_content;
  if (
    typeof content !== 'string' || !content.trim() ||
    ['title', 'kit_code', 'version_label', 'product_tree_node_id'].some((key) => hasConfigQuoteMoney(record[key]))
  ) return 'CONFIG_QUOTE_CONTENT_INVALID';

  const entries = normalizeGtmText(content).split(/[\r\n;；。]+/).map((entry) => entry.trim()).filter(Boolean);
  if (!entries.length || !entries.every((entry) => CATALOG_PRICE_RANGE.test(entry) || isStandardOptionSpecification(entry))) {
    return 'CONFIG_QUOTE_CONTENT_INVALID';
  }
  return null;
}

export function assertConfigQuoteCompliance(
  kitType: unknown,
  record: Record<string, unknown>,
  status: 400 | 403 = 400,
): void {
  if (kitType !== 'config_quote') return;
  const violation = configQuoteViolation(record);
  if (!violation) return;
  throw new GtmServiceError(
    violation,
    status,
    violation === 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'
      ? '标准配置与目录价指引严禁包含采购、供应商成交价或成本信息'
      : '请将金额单独标为公开目录价或目录价区间，其他行仅填写标准选配编码与规格',
  );
}

export function toPlainRow(row: unknown): Record<string, unknown> {
  if (!row || typeof row !== 'object') return {};
  if (typeof (row as { toJSON?: unknown }).toJSON === 'function') {
    return (row as { toJSON: () => Record<string, unknown> }).toJSON();
  }
  return row as Record<string, unknown>;
}

export function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; code?: string; parent?: { code?: string } };
  return (
    err.name === 'SequelizeUniqueConstraintError' ||
    err.code === '23505' ||
    err.parent?.code === '23505'
  );
}

async function queryGtmDbRoles(
  lookupDb: Database,
  rawUserId: string,
): Promise<string[] | null> {
  try {
    const model = lookupDb?.getCollection?.('rolesUsers')?.model;
    const repo = typeof model?.findAll === 'function'
      ? undefined
      : lookupDb?.getRepository?.('rolesUsers');
    const findRoles = typeof model?.findAll === 'function'
      ? (userId: string | number) => model.findAll({ where: { userId } })
      : typeof repo?.find === 'function'
        ? (userId: string | number) => repo.find({ filter: { userId } })
        : null;
    if (!findRoles) return null;

    let rows = await findRoles(rawUserId);
    const numericId = Number(rawUserId);
    if (rows.length === 0 && /^\d+$/.test(rawUserId) && Number.isSafeInteger(numericId)) {
      rows = await findRoles(numericId);
    }
    return rows.map((row: unknown) => {
      const role = toPlainRow(row);
      return String(role.roleName ?? role.role_name ?? '').trim();
    }).filter(Boolean);
  } catch {
    throw new GtmServiceError(
      'GTM_AUTH_ROLE_VERIFICATION_FAILED',
      503,
      '数据库角色核验服务异常，已按安全护栏拒绝访问 GTM 工作台',
    );
  }
}

async function getGtmAuthenticatedUser(ctx: ActionContext): Promise<Record<string, unknown>> {
  if (ctx.state?.currentUser?.id) return toPlainRow(ctx.state.currentUser);
  if (!getBearerToken(ctx) || typeof ctx.auth?.check !== 'function') return {};
  try {
    return toPlainRow(await ctx.auth.check());
  } catch {
    return {};
  }
}

/**
 * DB-only fail-closed RBAC verifier for all GTM Hub actions.
 * - Unauthenticated / anonymous / guest / empty DB roles -> 401
 * - DB role lookup failure -> 503
 * - Missing DB role lookup capability -> 403
 * - Non-allowlisted DB roles -> 403
 */
export async function requireGtmActor(
  ctx: ActionContext,
  fallbackDb: Database,
  mode: 'read' | 'write',
  actionLabel: string,
): Promise<GtmActor> {
  const user = await getGtmAuthenticatedUser(ctx);
  const rawId = user.id !== undefined && user.id !== null ? String(user.id).trim() : '';
  const rawUsername = String(user.username ?? '').trim().toLowerCase();
  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    user.isGuest === true
  ) {
    throw new GtmServiceError('UNAUTHORIZED', 401, '匿名或访客会话无权访问 GTM 商业化工作台');
  }

  const lookupDb = (ctx.db as Database | undefined) ?? fallbackDb;
  const roles = await queryGtmDbRoles(lookupDb, rawId);
  if (!roles) {
    throw new GtmServiceError(
      'GTM_AUTH_ROLE_VERIFICATION_UNAVAILABLE',
      403,
      '未能通过数据库核验有效内部角色，拒绝访问 GTM 工作台',
    );
  }
  const nonGuestRoles = roles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));

  if (nonGuestRoles.length === 0) {
    throw new GtmServiceError(
      'UNAUTHORIZED',
      401,
      '当前账号未分配有效内部研发角色，无权访问 GTM 工作台',
    );
  }

  const allowedSet = mode === 'write' ? GTM_WRITE_ROLE_SET : GTM_READ_ROLE_SET;
  const matched = nonGuestRoles.some((r) => allowedSet.has(r.toLowerCase()));
  if (!matched) {
    const required = mode === 'write' ? GTM_WRITE_ROLES.join(' / ') : GTM_READ_ROLES.join(' / ');
    throw new GtmServiceError(
      'FORBIDDEN_GTM_ROLE',
      403,
      `当前账号角色无权执行「${actionLabel}」（需要角色：${required}）`,
      { mode },
    );
  }

  return {
    userId: rawId,
    roles: nonGuestRoles,
    canViewBusinessFinancials: hasFinancialViewRole(nonGuestRoles),
  };
}

/**
 * Strict fail-closed DB-only RBAC verifier for financial / commercial-deal / restricted sales-kit pricing GTM endpoints.
 * Engineering roles (`rd_builder`, `rd_member`, `rd_engineer`, `rd_viewer`, `plm_admin`, `doc_control`)
 * are strictly rejected with `403 FORBIDDEN_FINANCIAL_ACCESS`.
 */
export async function requireGtmFinancialActor(
  ctx: ActionContext,
  fallbackDb: Database,
  mode: 'read' | 'write',
  actionLabel: string,
): Promise<GtmActor> {
  const user = await getGtmAuthenticatedUser(ctx);
  const rawId = user.id !== undefined && user.id !== null ? String(user.id).trim() : '';
  const rawUsername = String(user.username ?? '').trim().toLowerCase();
  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    user.isGuest === true
  ) {
    throw new GtmServiceError('UNAUTHORIZED', 401, '匿名或访客会话无权访问 GTM 商业化工作台');
  }

  const lookupDb = (ctx.db as Database | undefined) ?? fallbackDb;
  const roles = await queryGtmDbRoles(lookupDb, rawId);
  if (!roles) {
    throw new GtmServiceError(
      'FORBIDDEN_FINANCIAL_ACCESS',
      403,
      '未能通过数据库核验有效内部角色，已拒绝访问经营与商业财务接口',
    );
  }
  const nonGuestRoles = roles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  if (nonGuestRoles.length === 0) {
    throw new GtmServiceError(
      'UNAUTHORIZED',
      401,
      '当前账号未分配有效内部角色，无权访问 GTM 工作台',
    );
  }

  const allowedSet = mode === 'write' ? GTM_FINANCIAL_WRITE_ROLE_SET : GTM_FINANCIAL_READ_ROLE_SET;
  const matched = nonGuestRoles.some((r) => allowedSet.has(r.toLowerCase()));
  if (!matched) {
    throw new GtmServiceError(
      'FORBIDDEN_FINANCIAL_ACCESS',
      403,
      `当前账号无经营与商业财务访问权限，已拒绝执行「${actionLabel}」`,
      { mode, requiredRoles: mode === 'write' ? [...GTM_FINANCIAL_WRITE_ROLES] : [...GTM_FINANCIAL_READ_ROLES] },
    );
  }
  return {
    userId: rawId,
    roles: nonGuestRoles,
    canViewBusinessFinancials: hasFinancialViewRole(nonGuestRoles),
  };
}

function hasGtmPiiText(value: unknown): boolean {
  if (typeof value === 'string') return sanitizeGtmString(value) !== value;
  if (Array.isArray(value)) return value.some(hasGtmPiiText);
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, entry]) => hasGtmPiiText(key) || hasGtmPiiText(entry));
}

export function assertNoGtmPii(payload: unknown, label: string): void {
  if (scanZeroPiiStrict(payload).length > 0 || hasGtmPiiText(payload)) {
    throw new GtmServiceError(
      'GTM_PII_VIOLATION',
      400,
      `「${label}」触发零 PII 合规护栏：严禁录入个人姓名、电话号码、身份证号、个人邮箱或飞书个人 ID`,
    );
  }
}

export function sanitizeGtmString(text: string): string {
  const normalized = normalizeGtmText(text);
  let result = normalized;
  for (const { reason, pattern } of PII_TEXT_PATTERNS) {
    result = result.replace(new RegExp(pattern.source, `${pattern.flags}g`), `[已脱敏${reason}]`);
  }
  result = result.replace(new RegExp(COMMON_SURNAME_HONORIFIC_RE.source, 'gu'), '$1[已脱敏联系人姓名]');
  return result === normalized ? text : result;
}

export function sanitizeGtmSegmentLabel(text: string): string {
  const sanitized = sanitizeGtmString(text);
  const normalized = normalizeGtmText(sanitized);
  const result = normalized.replace(UNLABELLED_SEGMENT_NUMBER, '[已脱敏电话号码]');
  return result === normalized ? sanitized : result;
}

export function assertGtmCustomerSegmentLabel(text: string): void {
  if (sanitizeGtmSegmentLabel(text) !== text) {
    throw new GtmServiceError(
      'GTM_PII_VIOLATION',
      400,
      '客户分群仅允许企业行业或脱敏分群标签，请移除电话号码与联系人信息',
    );
  }
  if (!/\p{L}/u.test(text)) {
    throw new GtmServiceError('INVALID_CUSTOMER_SEGMENT_LABEL', 400, '请提供企业行业或脱敏分群标签');
  }
}

export function sanitizeGtmResponse<T>(data: T): T {
  if (typeof data === 'string') {
    return sanitizeGtmString(data) as unknown as T;
  }
  if (Array.isArray(data)) {
    return data.map((item) => sanitizeGtmResponse(item)) as unknown as T;
  }
  if (data && typeof data === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      out[k] = sanitizeGtmResponse(v);
    }
    return out as T;
  }
  return data;
}

export function resolveSalesKitAudience(input: {
  kit_type: GtmSalesKitType;
  audience_scope?: GtmAudienceScope;
  external_share_allowed?: boolean;
}): { audience_scope: GtmAudienceScope; external_share_allowed: boolean } {
  if (input.kit_type === 'internal_faq') {
    if (
      (input.audience_scope !== undefined && input.audience_scope !== 'internal_only') ||
      input.external_share_allowed === true
    ) {
      throw new GtmServiceError(
        'INTERNAL_FAQ_EXTERNAL_SHARE_FORBIDDEN',
        403,
        '内部 FAQ 属于红线受控资料，强制仅限内部（internal_only）且严禁外发客户或渠道',
        {
          kit_type: 'internal_faq',
          requested_audience_scope: input.audience_scope ?? null,
          requested_external_share_allowed: input.external_share_allowed ?? null,
        },
      );
    }
    return {
      audience_scope: 'internal_only',
      external_share_allowed: false,
    };
  }

  const audienceScope: GtmAudienceScope = input.audience_scope ?? 'internal_only';
  const externalShareAllowed =
    audienceScope === 'internal_only' ? false : Boolean(input.external_share_allowed ?? true);

  return {
    audience_scope: audienceScope,
    external_share_allowed: externalShareAllowed,
  };
}
