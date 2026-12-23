import type { Json, JsonObject } from '../server/sync/contracts';

export const readerTabs = { all: '全部', featured: '精选', following: '关注', starred: '收藏' } as const;
export type ReaderTab = keyof typeof readerTabs;

export const channels = {
  official: '官网', linkedin: '领英', wechat: '公众号', youtube: 'YouTube', media: '媒体', standard: '标准机构', earnings: '上市公司公告',
} as const;
export type Channel = keyof typeof channels;
const channelAliases: Record<string, Channel> = {
  标准: 'standard', 财报: 'earnings', website: 'official', filing: 'earnings',
};

export const categoryGroups = [
  { label: '产品技术', items: { product: '新品', technology: '技术', 'case-study': '案例' } },
  { label: '公司动态', items: { merger: '并购', partnership: '合作', expansion: '布局', award: '荣誉', earnings: '财报' } },
  { label: '市场', items: { tender: '招标', event: '活动', market: '市场' } },
  { label: '规范', items: { standard: '标准', policy: '政策' } },
] as const;
export const categoryLabels: Record<string, string> = Object.assign({ personnel: '人事' }, ...categoryGroups.map(({ items }) => items));
const legacyCategories: Record<string, string> = {
  'competitor-product': 'product', 'competitor-corp': 'partnership', 'customer-market': 'case-study',
  tech: 'technology', opinion: 'technology', 'standard-policy': 'standard', finance: 'earnings',
  financial: 'earnings', filing: 'earnings', 'people-change': 'personnel', customer: 'case-study',
  corp: 'partnership', tip: 'technology',
};
const categoryKeys = new Map(Object.entries(categoryLabels).map(([key, label]) => [label, key]));

export const stringValue = (value: unknown) => typeof value === 'string' ? value : '';
export const normalized = (value: unknown) => stringValue(value).normalize('NFKC').trim().toLowerCase();
export function categoryKey(category: unknown) {
  const key = normalized(category);
  return categoryKeys.get(key) ?? (Object.hasOwn(legacyCategories, key) ? legacyCategories[key] : key);
}
export function categoryName(category: unknown) {
  const key = categoryKey(category);
  return Object.hasOwn(categoryLabels, key) ? categoryLabels[key] : stringValue(category) || '未分类';
}

export function externalLink(value: unknown) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\\\s\p{Cc}]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url.href;
  } catch { return null; }
}

export function namedRefs(value: Json | undefined): { id: string; name: string }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry === 'string' && entry.trim()) return [{ id: entry, name: entry }];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const id = stringValue(entry.id ?? entry.companyId ?? entry.code);
    const name = stringValue(entry.name ?? entry.companyName ?? entry.label) || id;
    return id || name ? [{ id, name }] : [];
  });
}

export const insightFields = ['insight', 'aiInsight', 'oneLineInsight', 'takeaway'] as const;
export const newsInsight = (payload: JsonObject) =>
  insightFields.map((key) => stringValue(payload[key]).trim()).find(Boolean) ?? '';

export function newsSearchFields(payload: JsonObject, companies = namedRefs(payload.companies)) {
  return [payload.title, payload.summary, newsInsight(payload), payload.sourceName, ...companies.map(({ name }) => name)].map(normalized);
}

export const newsTopicFields = {
  product_family: ['familyId', 'productFamilyId', 'productFamilies'],
  industry: ['industryId', 'industries'],
  application: ['applicationId', 'applications'],
} as const;

export function newsTopicIds(payload: JsonObject, type: keyof typeof newsTopicFields) {
  return newsTopicFields[type].flatMap((field) => {
    const value = payload[field];
    return typeof value === 'string' ? [value] : namedRefs(value).map(({ id }) => id).filter(Boolean);
  });
}

export function newsChannel(payload: JsonObject, officialHosts?: ReadonlySet<string>): Channel {
  const explicit = normalized(payload.sourceChannel ?? payload.sourceType);
  if (Object.hasOwn(channelAliases, explicit)) return channelAliases[explicit];
  for (const [key, label] of Object.entries(channels) as [Channel, string][]) {
    if (explicit === key || explicit === label.toLowerCase()) return key;
  }
  const href = externalLink(payload.url);
  const hostname = href ? new URL(href).hostname.replace(/^www\./, '') : '';
  const source = normalized(payload.sourceName);
  if (/(?:^|\.)(?:youtube\.com|youtu\.be)$/.test(hostname) || /youtube/.test(source)) return 'youtube';
  if (/(?:^|\.)linkedin\.com$/.test(hostname) || /linkedin|领英/.test(source)) return 'linkedin';
  if (/(?:^|\.)weixin\.qq\.com$/.test(hostname) || /公众号|wechat/.test(source)) return 'wechat';
  const category = categoryKey(payload.category);
  if (category === 'standard' || /(?:^|\.)(?:iso\.org|iec\.ch|standards\.ieee\.org)$/.test(hostname)) return 'standard';
  if (category === 'earnings' || /(?:^|\.)sec\.gov$/.test(hostname)) return 'earnings';
  if (officialHosts?.has(hostname) || /官网|official/.test(source) ||
      namedRefs(payload.companies).some(({ name }) => normalized(name) === source)) return 'official';
  return 'media';
}

export const followTypes = ['company', 'product_family', 'industry', 'application', 'keyword'] as const;
export type FollowType = typeof followTypes[number];
export interface FollowTarget { target_type: FollowType; target_key: string; label: string }
export const followTypeLabels: Record<FollowType, string> = {
  company: '公司', product_family: '产品类', industry: '行业', application: '应用', keyword: '关键词',
};
export const SOURCE_FOLLOW_PREFIX = 'source:';
export const followKey = (target: Pick<FollowTarget, 'target_type' | 'target_key'>) => target.target_type + ':' + target.target_key;

export function newsFollowTarget(payload: JsonObject): FollowTarget | undefined {
  const company = namedRefs(payload.companies).find(({ id }) => id);
  if (company) return { target_type: 'company', target_key: company.id, label: company.name.slice(0, 100) };
  const source = stringValue(payload.sourceName).trim();
  if (source && source.length <= 100) return { target_type: 'keyword', target_key: SOURCE_FOLLOW_PREFIX + source, label: source };
}
