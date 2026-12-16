import type { ViewerScope } from '@soundworkbench/workbench-kit/viewer';
import { RD_BLUEPRINT_ROLES, type WorkbenchCapabilities } from './access-control';
import { GTM_SUB_TAB_LABELS } from './gtm/types';

export { RD_BLUEPRINT_ROLES };

export const RD_GOVERNANCE_ROLES = ['root', 'admin', 'rd_admin', 'rd_builder', 'rd_pmo', 'pmo'] as const;

export function hasRdGovernanceRole(roles?: readonly string[]): boolean {
  return Array.isArray(roles) && roles.some((role) => (RD_GOVERNANCE_ROLES as readonly string[]).includes(role));
}

export const INSIGHTS_SUB_TAB_LABELS = {
  recommendations: '建议清单',
  issues: '数据对账',
} as const;

export type InsightsSubTab = keyof typeof INSIGHTS_SUB_TAB_LABELS;

export const RD_MENU_LABELS = {
  insights: INSIGHTS_SUB_TAB_LABELS,
  ipd: {
    projects: '项目',
    tasks: '任务',
    requirements: '需求',
    risks: '风险',
    issues: '问题',
    timesheet: '工时',
    schedule: '排期',
    reviews: '评审',
  },
  gtm: GTM_SUB_TAB_LABELS,
  plm: { parts: '物料', bom: 'EBOM', ecn: '变更', cad: '图档', quality: '质量与合规', sap: 'SAP边界' },
} as const;

const menuIcons = { insights: 'anomaly', ipd: 'ipd', gtm: 'gtm', plm: 'plm' } as const;

function menu<K extends 'ipd' | 'gtm' | 'plm'>(key: K, label: string, defaultCollapsed?: true) {
  const path = `/rd/${key}`;
  const children = Object.entries(RD_MENU_LABELS[key]).map(([tab, title]) => ({
    key: key === 'plm' ? `${key}-${tab}` : tab,
    label: title,
    path: `${path}/${tab}`,
  }));
  return {
    key,
    label,
    path,
    icon: menuIcons[key],
    ...(defaultCollapsed ? { defaultCollapsed } : {}),
    children,
  };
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
    { key: 'insights', label: '洞察', path: '/rd/insights', icon: menuIcons.insights },
    menu('ipd', 'IPD'),
    menu('gtm', 'GTM', true),
    menu('plm', 'PLM', true),
  ],
  settings: [
    { key: 'access', label: '权限与成员', path: '/rd/access', scope: 'workbench', requiredRoles: ['rd_builder', 'admin'] },
    { key: 'overview', label: '系统蓝图', path: '/rd/overview', scope: 'workbench', requiredRoles: [...RD_BLUEPRINT_ROLES] },
    { key: 'sunset', label: '退场指挥', path: '/rd/sunset', scope: 'workbench', requiredRoles: [...RD_GOVERNANCE_ROLES] },
    { key: 'escalation', label: '催办规则', path: '/rd/escalation', scope: 'workbench', requiredRoles: [...RD_GOVERNANCE_ROLES] },
  ],
} as const;

// 个人权限仅用于当前页面的回退导航及接管核验。
export function rdSettingsNavigation({
  canManageAccess,
  canViewBlueprint = true,
  canManageGovernance = false,
  roles,
}: Pick<WorkbenchCapabilities, 'canManageAccess'> &
  Partial<Pick<WorkbenchCapabilities, 'canViewBlueprint'>> & {
    canManageGovernance?: boolean;
    roles?: readonly string[];
  }) {
  const allowGovernance = canManageGovernance === true || hasRdGovernanceRole(roles) || canManageAccess === true;
  return {
    menus: RD_SHELL_DOMAIN.menus,
    settings: RD_SHELL_DOMAIN.settings.filter(({ key }) => {
      if (key === 'access') return canManageAccess === true;
      if (key === 'overview') return canViewBlueprint === true;
      if (key === 'sunset' || key === 'escalation') return allowGovernance;
      return true;
    }),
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

export interface ShellActorContext {
  userId?: string | number | null;
  roles?: readonly string[];
}

interface ShellAdapters {
  prefetch?: (path: string) => Promise<void>;
  searchAdapter?: (query: string, signal?: AbortSignal, context?: ShellActorContext) => Promise<ShellSearchResult[]>;
  pendingCountAdapter?: (context?: ShellActorContext) => Promise<ShellPendingSummary>;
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
