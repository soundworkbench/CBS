import { fetchDealDetail, fetchDealList, type DealRecord } from '../../api';

export type QuoteStatus = 'draft' | 'pending' | 'approved' | 'expired' | 'void';
export type ChannelStatus = 'pending' | 'approved' | 'rejected' | 'expired';
export type ChannelConflict = 'none' | 'soft' | 'hard';

export interface QuoteProduct {
  productCode: string;
  model: string | null;
  line: string;
  category: string;
  name: string;
}

export interface QuoteItem {
  productCode?: string | null;
  product?: Partial<QuoteProduct> | null;
  spec?: string | null;
  qty: number | string;
  unitPrice: number | string;
  discount: number | string;
  taxRate: number | string;
  subtotal?: string;
  net?: string;
  gross?: string;
}

export interface QuoteSummary {
  id: string;
  quoteNo: string;
  versionNo: number;
  status: QuoteStatus;
  currency: string;
  netTotal: string;
  grossTotal: string;
  expiresAt: string;
  lockVersion?: number;
  dealId?: string;
  taxIncluded?: boolean;
  requiresApproval?: boolean;
  approvalLevel?: number;
  reason?: string | null;
  allowedActions: string[];
}

export interface QuoteDetail extends QuoteSummary {
  items?: QuoteItem[];
}

export interface QuotePreviewItem {
  productCode: string | null;
  product: Partial<QuoteProduct> | null;
  spec: string | null;
  qty: string;
  unitPrice: string;
  discount: string;
  taxRate: string;
  subtotal: string;
  net: string;
  gross: string;
}

export interface QuotePreview {
  currency: string;
  taxIncluded: boolean;
  netTotal: string;
  grossTotal: string;
  requiresApproval: boolean;
  approvalLevel: number;
  items: QuotePreviewItem[];
}

export interface QuoteExportDocument {
  id: string;
  quoteNo: string;
  versionNo: number;
  lockVersion: number;
  status: QuoteStatus;
  expiresAt: string;
  currency: string;
  taxIncluded: boolean;
  netTotal: string;
  grossTotal: string;
  items: QuotePreviewItem[];
}

export interface QuoteListResponse {
  rows: QuoteSummary[];
  total: number;
  allowedActions: string[];
}

export interface QuoteProductListResponse {
  rows: QuoteProduct[];
  total: number;
}

export interface QuoteDraftItemInput {
  id: string;
  productCode?: string;
  productLabel?: string;
  spec?: string;
  qty: string;
  unitPrice: string;
  discount: string;
  taxRate: string;
  subtotal?: string;
}

export interface QuoteDraftInput {
  id?: string;
  lockVersion?: number;
  dealId: string;
  currency: string;
  taxIncluded: boolean;
  expiresAt: string;
  items: QuoteDraftItemInput[];
}

export interface ChannelRegistration {
  id: string;
  status: ChannelStatus;
  customerName?: string;
  countryCode?: string;
  province?: string;
  city?: string;
  productCode?: string;
  amount?: string;
  ownerId?: string;
  reason?: string | null;
  startsAt?: string | null;
  expiresAt?: string;
  conflict?: ChannelConflict;
  allowedActions: string[];
}

export interface ChannelListResponse {
  rows: ChannelRegistration[];
  total: number;
  allowedActions: string[];
}

export interface ChannelCheckInput {
  customerName: string;
  countryCode: string;
  province: string;
  city: string;
  productCode: string;
  amount: string;
  expiresAt: string;
}

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  draft: '草稿',
  pending: '审批中',
  approved: '已批准',
  expired: '已失效',
  void: '已作废',
};

export const QUOTE_STATUS_TONES: Record<QuoteStatus, 'neutral' | 'warn' | 'ok' | 'quiet' | 'danger'> = {
  draft: 'neutral',
  pending: 'warn',
  approved: 'ok',
  expired: 'quiet',
  void: 'danger',
};

export const CHANNEL_STATUS_LABELS: Record<ChannelStatus, string> = {
  pending: '待审',
  approved: '已批准',
  rejected: '已驳回',
  expired: '已到期',
};

export const CHANNEL_STATUS_TONES: Record<ChannelStatus, 'warn' | 'ok' | 'danger' | 'quiet'> = {
  pending: 'warn',
  approved: 'ok',
  rejected: 'danger',
  expired: 'quiet',
};

export const CURRENCY_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'CNY', label: '人民币 (CNY)' },
  { value: 'USD', label: '美元 (USD)' },
  { value: 'EUR', label: '欧元 (EUR)' },
  { value: 'JPY', label: '日元 (JPY)' },
];

export const COUNTRY_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'CN', label: '中国 (CN)' },
];

const PREFECTURE_ROWS = [
  '北京 北京', '上海 上海', '天津 天津', '重庆 重庆',
  '河北 石家庄 唐山 秦皇岛 邯郸 邢台 保定 张家口 承德 沧州 廊坊 衡水',
  '山西 太原 大同 阳泉 长治 晋城 朔州 晋中 运城 忻州 临汾 吕梁',
  '内蒙古 呼和浩特 包头 乌海 赤峰 通辽 鄂尔多斯 呼伦贝尔 巴彦淖尔 乌兰察布 兴安盟 锡林郭勒盟 阿拉善盟',
  '辽宁 沈阳 大连 鞍山 抚顺 本溪 丹东 锦州 营口 阜新 辽阳 盘锦 铁岭 朝阳 葫芦岛',
  '吉林 长春 吉林 四平 辽源 通化 白山 松原 白城 延边朝鲜族自治州',
  '黑龙江 哈尔滨 齐齐哈尔 鸡西 鹤岗 双鸭山 大庆 伊春 佳木斯 七台河 牡丹江 黑河 绥化 大兴安岭地区',
  '江苏 南京 无锡 徐州 常州 苏州 南通 连云港 淮安 盐城 扬州 镇江 泰州 宿迁',
  '浙江 杭州 宁波 温州 嘉兴 湖州 绍兴 金华 衢州 舟山 台州 丽水',
  '安徽 合肥 芜湖 蚌埠 淮南 马鞍山 淮北 铜陵 安庆 黄山 滁州 阜阳 宿州 六安 亳州 池州 宣城',
  '福建 福州 厦门 莆田 三明 泉州 漳州 南平 龙岩 宁德',
  '江西 南昌 景德镇 萍乡 九江 新余 鹰潭 赣州 吉安 宜春 抚州 上饶',
  '山东 济南 青岛 淄博 枣庄 东营 烟台 潍坊 济宁 泰安 威海 日照 临沂 德州 聊城 滨州 菏泽',
  '河南 郑州 开封 洛阳 平顶山 安阳 鹤壁 新乡 焦作 濮阳 许昌 漯河 三门峡 南阳 商丘 信阳 周口 驻马店 济源',
  '湖北 武汉 黄石 十堰 宜昌 襄阳 鄂州 荆门 孝感 荆州 黄冈 咸宁 随州 恩施土家族苗族自治州 仙桃 潜江 天门 神农架林区',
  '湖南 长沙 株洲 湘潭 衡阳 邵阳 岳阳 常德 张家界 益阳 郴州 永州 怀化 娄底 湘西土家族苗族自治州',
  '广东 广州 韶关 深圳 珠海 汕头 佛山 江门 湛江 茂名 肇庆 惠州 梅州 汕尾 河源 阳江 清远 东莞 中山 潮州 揭阳 云浮',
  '广西 南宁 柳州 桂林 梧州 北海 防城港 钦州 贵港 玉林 百色 贺州 河池 来宾 崇左',
  '海南 海口 三亚 三沙 儋州 五指山 琼海 文昌 万宁 东方',
  '四川 成都 自贡 攀枝花 泸州 德阳 绵阳 广元 遂宁 内江 乐山 南充 眉山 宜宾 广安 达州 雅安 巴中 资阳 阿坝藏族羌族自治州 甘孜藏族自治州 凉山彝族自治州',
  '贵州 贵阳 六盘水 遵义 安顺 毕节 铜仁 黔西南布依族苗族自治州 黔东南苗族侗族自治州 黔南布依族苗族自治州',
  '云南 昆明 曲靖 玉溪 保山 昭通 丽江 普洱 临沧 楚雄彝族自治州 红河哈尼族彝族自治州 文山壮族苗族自治州 西双版纳傣族自治州 大理白族自治州 德宏傣族景颇族自治州 怒江傈僳族自治州 迪庆藏族自治州',
  '西藏 拉萨 日喀则 昌都 林芝 山南 那曲 阿里地区',
  '陕西 西安 铜川 宝鸡 咸阳 渭南 延安 汉中 榆林 安康 商洛',
  '甘肃 兰州 嘉峪关 金昌 白银 天水 武威 张掖 平凉 酒泉 庆阳 定西 陇南 临夏回族自治州 甘南藏族自治州',
  '青海 西宁 海东 海北藏族自治州 黄南藏族自治州 海南藏族自治州 果洛藏族自治州 玉树藏族自治州 海西蒙古族自治州',
  '宁夏 银川 石嘴山 吴忠 固原 中卫',
  '新疆 乌鲁木齐 克拉玛依 吐鲁番 哈密 昌吉回族自治州 博尔塔拉蒙古自治州 巴音郭楞蒙古自治州 阿克苏地区 克孜勒苏柯尔克孜自治州 喀什地区 和田地区 伊犁哈萨克自治州 塔城地区 阿勒泰地区 石河子',
  '香港 香港', '澳门 澳门', '台湾 台北 新北 台中 台南 高雄 桃园 基隆 新竹 嘉义',
];

export const PROVINCE_CITIES: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  PREFECTURE_ROWS.map(row => {
    const [province, ...cities] = row.split(' ');
    return [province, cities];
  }),
);

export const PROVINCE_OPTIONS = Object.keys(PROVINCE_CITIES).map(province => ({
  value: province,
  label: province,
}));

const QUOTE_ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: '请先登录后再访问报价与渠道报备',
  CRM_ACCESS_DENIED: '当前账号暂无访问该报价或报备记录的权限',
  CRM_ACTION_DENIED: '当前账号无权执行该操作',
  INVALID_ARGUMENTS: '请核对必填项、数值范围与日期格式后再试',
  STALE: '记录已被他人更新，请拉取最新版本对比后再操作',
  BLOCKED: '当前记录状态不允许执行此操作，已为您刷新最新状态',
  DUPLICATE: '存在四维重合的有效报备，请保留当前输入并重新查重',
  PRICING_UNAVAILABLE: '计价服务暂不可用，请稍后重试',
  CRM_UNAVAILABLE: '服务暂不可用，请稍后重试',
  REQUEST_FAILED: '请求未能完成，请稍后重试',
};

export class QuotesApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'QuotesApiError';
    this.status = status;
    this.code = code;
  }
}

export function isQuotesUnauthorized(error: unknown): error is QuotesApiError {
  return error instanceof QuotesApiError && error.status === 401;
}

export function isQuotesForbidden(error: unknown): error is QuotesApiError {
  return error instanceof QuotesApiError && error.status === 403;
}

export function isQuotesConflict(error: unknown, code: 'STALE' | 'BLOCKED' | 'DUPLICATE'): boolean {
  return error instanceof QuotesApiError && error.status === 409 && error.code === code;
}

export function isQuotesValidation(error: unknown): error is QuotesApiError {
  return error instanceof QuotesApiError && error.status === 422;
}

export function formatSafeError(error: unknown): string {
  if (error instanceof QuotesApiError) {
    return QUOTE_ERROR_MESSAGES[error.code] ?? defaultStatusText(error.status);
  }
  return QUOTE_ERROR_MESSAGES.REQUEST_FAILED;
}

function defaultStatusText(status: number): string {
  if (status === 401) return QUOTE_ERROR_MESSAGES.UNAUTHENTICATED;
  if (status === 403) return QUOTE_ERROR_MESSAGES.CRM_ACCESS_DENIED;
  if (status === 422) return QUOTE_ERROR_MESSAGES.INVALID_ARGUMENTS;
  if (status === 409) return QUOTE_ERROR_MESSAGES.BLOCKED;
  return QUOTE_ERROR_MESSAGES.REQUEST_FAILED;
}

export function redirectToLogin(): void {
  if (typeof window === 'undefined') return;
  try {
    const current = window.location.pathname + window.location.search;
    const target = `/signin?redirect=${encodeURIComponent(current || '/crm/quotes')}`;
    if (typeof window.location.assign === 'function') {
      window.location.assign(target);
    }
  } catch {
    // Ignore navigation errors in test environments without navigation support.
  }
}

function hostAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const token = window.localStorage.getItem('NOCOBASE_TOKEN')?.trim();
      const authenticator = window.localStorage.getItem('NOCOBASE_AUTH')?.trim();
      if (token) headers.Authorization = `Bearer ${token}`;
      if (authenticator) headers['X-Authenticator'] = authenticator;
    }
  } catch {
    // Host cookie authentication remains available when localStorage is blocked.
  }
  return headers;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

async function parseError(response: Response): Promise<QuotesApiError> {
  try {
    const payload = (await response.json()) as {
      code?: unknown;
      message?: unknown;
      errors?: Array<{ code?: unknown; message?: unknown }>;
    };
    const item = payload?.errors?.[0];
    const rawCode = String(item?.code ?? payload?.code ?? item?.message ?? payload?.message ?? 'REQUEST_FAILED');
    const code = Object.hasOwn(QUOTE_ERROR_MESSAGES, rawCode) ? rawCode : 'REQUEST_FAILED';
    const message = QUOTE_ERROR_MESSAGES[code] ?? defaultStatusText(response.status);
    return new QuotesApiError(response.status, code, message);
  } catch {
    return new QuotesApiError(response.status, 'REQUEST_FAILED', defaultStatusText(response.status));
  }
}

async function requestQuotesJson<T>(
  url: string,
  options?: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal },
): Promise<T> {
  const response = await fetch(url, {
    method: options?.method ?? 'GET',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...hostAuthHeaders(),
      ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: options?.signal,
  });
  if (!response.ok) {
    const err = await parseError(response);
    if (err.status === 401) redirectToLogin();
    throw err;
  }
  const payload: unknown = await response.json();
  if (
    payload &&
    typeof payload === 'object' &&
    Object.keys(payload).length === 1 &&
    'data' in payload &&
    payload.data !== null &&
    typeof payload.data === 'object' &&
    !Array.isArray(payload.data)
  ) {
    return payload.data as T;
  }
  return payload as T;
}

export function fetchQuoteList(
  query: { page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<QuoteListResponse> {
  return requestQuotesJson<QuoteListResponse>(
    `/api/crmQuotes:list${buildQuery({ page: query.page ?? 1, pageSize: query.pageSize ?? 20 })}`,
    { signal },
  );
}

export function fetchQuoteDetail(id: string, signal?: AbortSignal): Promise<QuoteDetail> {
  return requestQuotesJson<QuoteDetail>(`/api/crmQuotes:get${buildQuery({ id })}`, { signal });
}

export function fetchQuoteProducts(
  query: { line?: string; category?: string } = {},
  signal?: AbortSignal,
): Promise<QuoteProductListResponse> {
  return requestQuotesJson<QuoteProductListResponse>(
    `/api/crmQuotes:products${buildQuery({ line: query.line, category: query.category })}`,
    { signal },
  );
}

function serializeDraftPayload(draft: QuoteDraftInput) {
  return {
    ...(draft.id ? { id: draft.id, lockVersion: draft.lockVersion } : {}),
    dealId: draft.dealId,
    currency: draft.currency,
    taxIncluded: draft.taxIncluded,
    expiresAt: draft.expiresAt,
    items: draft.items.map(item => ({
      ...(item.productCode ? { productCode: item.productCode } : { spec: item.spec?.trim() ?? '' }),
      qty: Number(item.qty),
      unitPrice: String(item.unitPrice).trim(),
      discount: String(item.discount).trim(),
      taxRate: String(item.taxRate).trim(),
    })),
  };
}

export function previewQuote(draft: QuoteDraftInput, signal?: AbortSignal): Promise<QuotePreview> {
  return requestQuotesJson<QuotePreview>('/api/crmQuotes:preview', {
    method: 'POST',
    body: serializeDraftPayload(draft),
    signal,
  });
}

export function saveQuote(draft: QuoteDraftInput): Promise<QuoteSummary> {
  return requestQuotesJson<QuoteSummary>('/api/crmQuotes:save', {
    method: 'POST',
    body: serializeDraftPayload(draft),
  });
}

export function submitQuote(id: string, lockVersion: number): Promise<QuoteSummary> {
  return requestQuotesJson<QuoteSummary>('/api/crmQuotes:submit', {
    method: 'POST',
    body: { id, lockVersion },
  });
}

export function reviseQuote(id: string, lockVersion: number): Promise<QuoteSummary> {
  return requestQuotesJson<QuoteSummary>('/api/crmQuotes:revise', {
    method: 'POST',
    body: { id, lockVersion },
  });
}

export function voidQuote(id: string, lockVersion: number, reason: string): Promise<QuoteSummary> {
  return requestQuotesJson<QuoteSummary>('/api/crmQuotes:void', {
    method: 'POST',
    body: { id, lockVersion, reason: reason.trim(), confirmed: true },
  });
}

export function exportQuote(id: string, lockVersion: number): Promise<QuoteExportDocument> {
  return requestQuotesJson<QuoteExportDocument>('/api/crmQuotes:export', {
    method: 'POST',
    body: { id, lockVersion },
  });
}

export function sendQuote(id: string, lockVersion: number): Promise<{ id: string; status: QuoteStatus; sent: boolean }> {
  return requestQuotesJson<{ id: string; status: QuoteStatus; sent: boolean }>('/api/crmQuotes:send', {
    method: 'POST',
    body: { id, lockVersion },
  });
}

export function fetchChannelList(
  query: { page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<ChannelListResponse> {
  return requestQuotesJson<ChannelListResponse>(
    `/api/crmChannelRegistrations:list${buildQuery({ page: query.page ?? 1, pageSize: query.pageSize ?? 20 })}`,
    { signal },
  );
}

export function fetchChannelDetail(id: string, signal?: AbortSignal): Promise<ChannelRegistration> {
  return requestQuotesJson<ChannelRegistration>(`/api/crmChannelRegistrations:get${buildQuery({ id })}`, { signal });
}

export function checkChannelRegistration(
  input: ChannelCheckInput,
  signal?: AbortSignal,
): Promise<{ conflict: ChannelConflict }> {
  return requestQuotesJson<{ conflict: ChannelConflict }>('/api/crmChannelRegistrations:check', {
    method: 'POST',
    body: input,
    signal,
  });
}

export function submitChannelRegistration(input: ChannelCheckInput): Promise<ChannelRegistration> {
  return requestQuotesJson<ChannelRegistration>('/api/crmChannelRegistrations:submit', {
    method: 'POST',
    body: input,
  });
}

export function approveChannelRegistration(id: string): Promise<ChannelRegistration> {
  return requestQuotesJson<ChannelRegistration>('/api/crmChannelRegistrations:approve', {
    method: 'POST',
    body: { id },
  });
}

export function rejectChannelRegistration(id: string, reason: string): Promise<ChannelRegistration> {
  return requestQuotesJson<ChannelRegistration>('/api/crmChannelRegistrations:reject', {
    method: 'POST',
    body: { id, reason: reason.trim() },
  });
}

export async function fetchAuthorizedDeals(signal?: AbortSignal): Promise<DealRecord[]> {
  try {
    const res = await fetchDealList({ view: 'personal', page: 1, pageSize: 100 }, signal);
    return Array.isArray(res.items) ? res.items : [];
  } catch {
    return [];
  }
}

export async function refreshRelatedDeal(dealId: string): Promise<void> {
  if (!dealId) return;
  try {
    await fetchDealDetail(dealId);
  } catch {
    // Deal refresh is best-effort; the server has already written the single immutable event.
  }
}

export function toDateInputValue(isoValue?: string | null): string {
  if (!isoValue) return '';
  return isoValue.slice(0, 10);
}

export function defaultExpiryDate(): string {
  const next = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  return next.toISOString().slice(0, 10);
}

export function formatMoney(value: string | number | undefined | null, currency = 'CNY'): string {
  if (value === undefined || value === null || value === '') return '--';
  const symbol = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : currency === 'JPY' ? '¥' : '¥';
  return `${symbol}${value}`;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}
