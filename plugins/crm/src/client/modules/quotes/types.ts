import type { CategoryTreeNode } from '@soundworkbench/workbench-kit';

export type QuoteStatus = 'draft' | 'pending' | 'approved' | 'expired' | 'void';
export type ChannelStatus = 'pending' | 'approved' | 'rejected' | 'expired';
export type ConflictLevel = 'none' | 'soft' | 'hard';

export interface QuoteProduct {
  productCode: string;
  name: string;
  model: string | null;
  line: string;
  category: string;
}

export interface QuoteItemInput {
  productCode: string | null;
  spec: string | null;
  qty: string;
  unitPrice: string;
  discount: string;
  taxRate: string;
}

export interface QuoteItemRecord extends QuoteItemInput {
  product?: QuoteProduct | null;
  subtotal: string;
  net: string;
  gross: string;
}

export interface QuotePreview {
  currency: string;
  taxIncluded: boolean;
  items: QuoteItemRecord[];
  netTotal: string;
  grossTotal: string;
  requiresApproval: boolean;
  approvalLevel: number;
}

export interface QuoteRecord {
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
  items?: QuoteItemRecord[];
}

export interface QuoteListResponse {
  rows: QuoteRecord[];
  total: number;
  allowedActions: string[];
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
  items: QuoteItemRecord[];
}

export interface QuoteSendResponse {
  id: string;
  status: QuoteStatus;
  sent: boolean;
}

export interface QuoteGroupRow {
  quoteNo: string;
  latest: QuoteRecord;
  versions: QuoteRecord[];
}

export interface ChannelRegistrationInput {
  customerName: string;
  countryCode: string;
  province: string;
  city: string;
  productCode: string;
  amount: string;
  expiresAt: string;
}

export interface ChannelRegistrationRecord {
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
  allowedActions: string[];
  conflict?: ConflictLevel;
}

export interface ChannelListResponse {
  rows: ChannelRegistrationRecord[];
  total: number;
  allowedActions: string[];
}

export const QUOTE_STATUS_META: Record<
  QuoteStatus,
  { label: string; tone: 'neutral' | 'info' | 'ok' | 'warn' | 'danger' | 'quiet' }
> = {
  draft: { label: '草稿', tone: 'neutral' },
  pending: { label: '审批中', tone: 'info' },
  approved: { label: '已批准', tone: 'ok' },
  expired: { label: '已失效', tone: 'quiet' },
  void: { label: '已作废', tone: 'danger' },
};

export const CHANNEL_STATUS_META: Record<
  ChannelStatus,
  { label: string; tone: 'neutral' | 'info' | 'ok' | 'warn' | 'danger' | 'quiet' }
> = {
  pending: { label: '待审', tone: 'info' },
  approved: { label: '已批准', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  expired: { label: '已到期', tone: 'quiet' },
};

export const CURRENCY_OPTIONS = [
  { value: 'CNY', label: '人民币 (CNY)' },
  { value: 'USD', label: '美元 (USD)' },
  { value: 'EUR', label: '欧元 (EUR)' },
  { value: 'JPY', label: '日元 (JPY)' },
] as const;

export const COUNTRY_OPTIONS = [
  { value: 'CN', label: '中国 (CN)' },
] as const;

const PREFECTURE_ROWS = [
  '北京市 北京市',
  '上海市 上海市',
  '天津市 天津市',
  '重庆市 重庆市',
  '河北省 石家庄市 唐山市 秦皇岛市 邯郸市 邢台市 保定市 张家口市 承德市 沧州市 廊坊市 衡水市',
  '山西省 太原市 大同市 阳泉市 长治市 晋城市 朔州市 晋中市 运城市 忻州市 临汾市 吕梁市',
  '内蒙古自治区 呼和浩特市 包头市 乌海市 赤峰市 通辽市 鄂尔多斯市 呼伦贝尔市 巴彦淖尔市 乌兰察布市',
  '辽宁省 沈阳市 大连市 鞍山市 抚顺市 本溪市 丹东市 锦州市 营口市 阜新市 辽阳市 盘锦市 铁岭市 朝阳市 葫芦岛市',
  '吉林省 长春市 吉林市 四平市 辽源市 通化市 白山市 松原市 白城市',
  '黑龙江省 哈尔滨市 齐齐哈尔市 鸡西市 鹤岗市 双鸭山市 大庆市 伊春市 佳木斯市 七台河市 牡丹江市 黑河市 绥化市',
  '江苏省 南京市 无锡市 徐州市 常州市 苏州市 南通市 连云港市 淮安市 盐城市 扬州市 镇江市 泰州市 宿迁市',
  '浙江省 杭州市 宁波市 温州市 嘉兴市 湖州市 绍兴市 金华市 衢州市 舟山市 台州市 丽水市',
  '安徽省 合肥市 芜湖市 蚌埠市 淮南市 马鞍山市 淮北市 铜陵市 安庆市 黄山市 滁州市 阜阳市 宿州市 六安市 亳州市 池州市 宣城市',
  '福建省 福州市 厦门市 莆田市 三明市 泉州市 漳州市 南平市 龙岩市 宁德市',
  '江西省 南昌市 景德镇市 萍乡市 九江市 新余市 鹰潭市 赣州市 吉安市 宜春市 抚州市 上饶市',
  '山东省 济南市 青岛市 淄博市 枣庄市 东营市 烟台市 潍坊市 济宁市 泰安市 威海市 日照市 临沂市 德州市 聊城市 滨州市 菏泽市',
  '河南省 郑州市 开封市 洛阳市 平顶山市 安阳市 鹤壁市 新乡市 焦作市 濮阳市 许昌市 漯河市 三门峡市 南阳市 商丘市 信阳市 周口市 驻马店市',
  '湖北省 武汉市 黄石市 十堰市 宜昌市 襄阳市 鄂州市 荆门市 孝感市 荆州市 黄冈市 咸宁市 随州市',
  '湖南省 长沙市 株洲市 湘潭市 衡阳市 邵阳市 岳阳市 常德市 张家界市 益阳市 郴州市 永州市 怀化市 娄底市',
  '广东省 广州市 韶关市 深圳市 珠海市 汕头市 佛山市 江门市 湛江市 茂名市 肇庆市 惠州市 梅州市 汕尾市 河源市 阳江市 清远市 东莞市 中山市 潮州市 揭阳市 云浮市',
  '广西壮族自治区 南宁市 柳州市 桂林市 梧州市 北海市 防城港市 钦州市 贵港市 玉林市 百色市 贺州市 河池市 来宾市 崇左市',
  '海南省 海口市 三亚市 三沙市 儋州市',
  '四川省 成都市 自贡市 攀枝花市 泸州市 德阳市 绵阳市 广元市 遂宁市 内江市 乐山市 南充市 眉山市 宜宾市 广安市 达州市 雅安市 巴中市 资阳市',
  '贵州省 贵阳市 六盘水市 遵义市 安顺市 毕节市 铜仁市',
  '云南省 昆明市 曲靖市 玉溪市 保山市 昭通市 丽江市 普洱市 临沧市',
  '西藏自治区 拉萨市 日喀则市 昌都市 林芝市 山南市 那曲市',
  '陕西省 西安市 铜川市 宝鸡市 咸阳市 渭南市 延安市 汉中市 榆林市 安康市 商洛市',
  '甘肃省 兰州市 嘉峪关市 金昌市 白银市 天水市 武威市 张掖市 平凉市 酒泉市 庆阳市 定西市 陇南市',
  '青海省 西宁市 海东市',
  '宁夏回族自治区 银川市 石嘴山市 吴忠市 固原市 中卫市',
  '新疆维吾尔自治区 乌鲁木齐市 克拉玛依市 吐鲁番市 哈密市',
] as const;

export const CHINA_PROVINCE_CITIES: Record<string, readonly string[]> = Object.fromEntries(
  PREFECTURE_ROWS.map(row => {
    const [province, ...cities] = row.split(' ');
    return [province, cities] as const;
  }),
);

export const CHINA_PROVINCE_OPTIONS = Object.keys(CHINA_PROVINCE_CITIES).map(province => ({
  value: province,
  label: province,
}));

export function cityOptionsForProvince(province: string) {
  return (CHINA_PROVINCE_CITIES[province] ?? []).map(city => ({ value: city, label: city }));
}

export function formatIsoDate(value?: string | null): string {
  if (!value) return '';
  return value.length >= 10 ? value.slice(0, 10) : value;
}

export function defaultExpiryDate(): string {
  const date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

export function toEndOfDayIso(dateText: string): string {
  const trimmed = dateText.trim();
  if (!trimmed) return '';
  if (trimmed.includes('T')) return trimmed;
  return `${trimmed}T23:59:59.000Z`;
}

export function groupQuotesByNo(rows: readonly QuoteRecord[]): QuoteGroupRow[] {
  const map = new Map<string, QuoteRecord[]>();
  for (const row of rows) {
    const bucket = map.get(row.quoteNo);
    if (bucket) bucket.push(row);
    else map.set(row.quoteNo, [row]);
  }
  const groups: QuoteGroupRow[] = [];
  for (const [quoteNo, list] of map.entries()) {
    const versions = [...list].sort((a, b) => b.versionNo - a.versionNo);
    groups.push({ quoteNo, latest: versions[0]!, versions });
  }
  return groups;
}

export function buildProductTreeNodes(products: readonly QuoteProduct[]): CategoryTreeNode[] {
  const byLine = new Map<string, Map<string, QuoteProduct[]>>();
  for (const item of products) {
    let categories = byLine.get(item.line);
    if (!categories) {
      categories = new Map();
      byLine.set(item.line, categories);
    }
    const list = categories.get(item.category);
    if (list) list.push(item);
    else categories.set(item.category, [item]);
  }
  const nodes: CategoryTreeNode[] = [];
  for (const [line, categories] of byLine.entries()) {
    const categoryNodes: CategoryTreeNode[] = [];
    let lineCount = 0;
    for (const [category, items] of categories.entries()) {
      lineCount += items.length;
      categoryNodes.push({
        id: `cat:${line}:${category}`,
        label: category,
        selectable: false,
        count: items.length,
        children: items.map(prod => ({
          id: `prod:${prod.productCode}`,
          label: prod.model ? `${prod.model} · ${prod.name}` : `${prod.productCode} · ${prod.name}`,
          keywords: [prod.productCode, prod.model ?? '', prod.name, prod.line, prod.category],
        })),
      });
    }
    nodes.push({
      id: `line:${line}`,
      label: line,
      selectable: false,
      count: lineCount,
      children: categoryNodes,
    });
  }
  return nodes;
}

export function hasAction(actions: readonly string[] | undefined, action: string): boolean {
  return Array.isArray(actions) && actions.includes(action);
}
