export const INSIGHTS_MENUS = [
  { key: 'overview', path: '/insights', label: '概览', group: '情报', icon: 'home' },
  { key: 'news', path: '/insights/news', label: '动态', group: '情报', icon: 'list' },
  { key: 'digests', path: '/insights/digests', label: '日报', group: '情报', icon: 'file' },
  { key: 'tenders', path: '/insights/tenders', label: '招标', group: '市场研究', icon: 'tasks' },
  { key: 'products', path: '/insights/products', label: '产品', group: '市场研究', icon: 'grid' },
  {
    key: 'companies', path: '/insights/companies', label: '公司', group: '市场研究', icon: 'users',
    children: [{ key: 'exhibitions', path: '/insights/exhibitions', label: '展会' }],
  },
  { key: 'markets', path: '/insights/markets', label: '行业', group: '市场研究', icon: 'chart' },
] as const;
