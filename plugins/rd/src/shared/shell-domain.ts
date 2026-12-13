import type { ViewerScope } from '@soundworkbench/workbench-kit/viewer';
import type { WorkbenchCapabilities } from './access-control';
import { GTM_SUB_TAB_LABELS } from './gtm/types';

export const INSIGHTS_SUB_TAB_LABELS = {
  issues: '问题洞察',
  recommendations: '行动建议',
  intel: '外部情报',
  escalation: '超期催办',
} as const;

export type InsightsSubTab = keyof typeof INSIGHTS_SUB_TAB_LABELS;

export const RD_MENU_LABELS = {
  insights: INSIGHTS_SUB_TAB_LABELS,
  planning: { waist: '产品规划', ptree: '产品树', ttree: '技术树', cbb: 'CBB货架' },
  ipd: {
    workbox: '个人工作台', projects: '研发项目', flow: '研发流程',
    tasks: '研发任务', issues: '问题与缺陷', timesheet: '日工时',
  },
  gtm: GTM_SUB_TAB_LABELS,
  plm: { parts: '物料', bom: 'EBOM', ecn: '变更', cad: '图档', quality: '质量与合规', sap: 'SAP边界' },
} as const;

const menuIcons = { insights: 'chart', planning: 'network', ipd: 'tasks', gtm: 'dashboard', plm: 'database' } as const;

function menu<K extends keyof typeof RD_MENU_LABELS>(key: K, label: string) {
  const path = `/rd/${key}`;
  const children = Object.entries(RD_MENU_LABELS[key]).map(([tab, title]) => ({
    key: key === 'insights' || key === 'plm' ? `${key}-${tab}` : tab,
    label: title,
    path: `${path}/${tab}`,
  }));
  return { key, label, path, icon: menuIcons[key], children };
}

const rdDomainMetadata = {
  id: 'rd',
  layoutMode: 'inset',
  displayTitle: '研发工作台',
  shortName: '研发',
  group: 'core-process',
  basePath: '/rd',
  legacyPaths: ['/rd-workbench'],
  requiredRoles: ['root', 'rd_builder', 'rd_pmo', 'plm_admin', 'doc_control', 'rd_member', 'rd_viewer', 'admin'],
} as const;

export const RD_SHELL_DOMAIN = {
  ...rdDomainMetadata,
  menus: [
    menu('insights', '洞察'), menu('planning', '规划'), menu('ipd', 'IPD'),
    menu('gtm', 'GTM'), menu('plm', 'PLM'),
  ],
  settings: [
    { key: 'access', label: '权限与成员', path: '/rd/access', scope: 'workbench', requiredRoles: ['rd_builder', 'admin'] },
    { key: 'overview', label: '模块说明', path: '/rd/overview', scope: 'workbench' },
  ],
} as const;

// 个人权限仅用于当前页面的回退导航及接管核验。
export function rdSettingsNavigation({ canManageAccess }: Pick<WorkbenchCapabilities, 'canManageAccess'>) {
  return {
    menus: RD_SHELL_DOMAIN.menus,
    settings: RD_SHELL_DOMAIN.settings.filter(({ key }) => key !== 'access' || canManageAccess === true),
  };
}

interface ShellSearchResult {
  id: string;
  label: string;
  path: string;
  detail?: string;
}

interface ShellPendingSummary {
  count: number;
  items: Array<ShellSearchResult & { count: number }>;
}

export interface RdViewer extends ViewerScope {
  readonly roles: readonly string[];
  readonly permissions: readonly string[];
  readonly bootstrap: { viewerKey?: string; domains: readonly { id: string }[] };
}

interface ShellAdapters {
  prefetch?: (path: string) => Promise<void>;
  searchAdapter?: (query: string) => Promise<ShellSearchResult[]>;
  pendingCountAdapter?: () => Promise<ShellPendingSummary>;
}

const legacyDomain = {
  ...rdDomainMetadata,
  menus: RD_SHELL_DOMAIN.menus.map(({ key, label, path }) => ({ key, label, path })),
};

export interface RdShellRegistry {
  readonly viewerV1?: {
    getSnapshot(): RdViewer | null;
    subscribe(listener: () => void): () => void;
  };
  register(registration: (typeof RD_SHELL_DOMAIN | typeof legacyDomain) & ShellAdapters): () => void;
  getSnapshot(): readonly { id: string }[];
}

export function registerRdNavigation(registry?: RdShellRegistry, adapters: ShellAdapters = {}) {
  if (!registry) return;
  try {
    const registered = () => registry.getSnapshot().some(({ id }) => id === rdDomainMetadata.id);
    if (registered()) return;
    try {
      return registry.register({ ...RD_SHELL_DOMAIN, ...adapters });
    } catch {
      // 旧版严格校验不接受 settings 和 children，保留本地侧栏及原服务端适配器。
      if (!registered()) return registry.register({ ...legacyDomain, ...adapters });
    }
  } catch {
    // 可选外壳不可用时仍须加载研发路由。
    return;
  }
}
