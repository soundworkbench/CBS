export const INSIGHTS_MENUS = [
  { key: 'overview', path: '/insights', label: '概览', icon: 'radar' },
  { key: 'news', path: '/insights/news', label: '动态', icon: 'newspaper' },
  { key: 'digests', path: '/insights/digests', label: '日报', icon: 'book' },
  { key: 'tenders', path: '/insights/tenders', label: '招标', icon: 'gavel' },
  { key: 'products', path: '/insights/products', label: '产品', icon: 'package' },
  { key: 'companies', path: '/insights/companies', label: '公司', icon: 'building' },
  { key: 'markets', path: '/insights/markets', label: '行业', icon: 'trending' },
] as const;

// Keep direct links and native page bindings independent of sidebar visibility.
export const COMPANY_ROUTES = [
  { key: 'exhibitions', path: '/insights/exhibitions', label: '公司' },
  { key: 'company-directory', path: '/insights/company-directory', label: '公司' },
] as const;
