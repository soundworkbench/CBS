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
  biz: {
    'biz-overview': '总览',
    'biz-products': '产品',
    'biz-growth': '增长',
  },
  plan: {
    insights: '洞察',
    'plan-roadmap': '产品路标',
    requirements: '需求',
    'plan-business-case': '商业论证',
    'plan-portfolio': '投资组合',
  },
  dev: {
    projects: '项目',
    tasks: '任务',
    risks: '风险',
    issues: '问题',
    tests: '测试',
    reviews: '评审',
    schedule: '排期',
    timesheet: '工时',
  },
  eng: {
    'plm-parts': '物料',
    'plm-bom': 'BOM',
    'plm-cad': '图档',
    'plm-ecn': '变更',
    'eng-prototypes': '样机',
    'eng-certs': '认证',
    'eng-reuse': '复用',
  },
  insights: INSIGHTS_SUB_TAB_LABELS,
  ipd: {
    projects: '项目',
    tasks: '任务',
    requirements: '需求',
    risks: '风险',
    issues: '问题',
    tests: '测试',
    timesheet: '工时',
    schedule: '排期',
    reviews: '评审',
  },
  gtm: GTM_SUB_TAB_LABELS,
  plm: { parts: '物料', bom: 'BOM', ecn: '变更', cad: '图档', quality: '质量与合规', sap: 'SAP边界' },
} as const;

const rdDomainMetadata = {
  id: 'rd',
  layoutMode: 'inset',
  displayTitle: '产品工作台',
  shortName: '产品',
  group: 'core-process',
  basePath: '/rd',
  legacyPaths: ['/rd-workbench'],
  requiredRoles: ['root', 'rd_builder', 'rd_pmo', 'plm_admin', 'doc_control', 'rd_member', 'rd_viewer', 'admin'],
} as const;

export interface RdShellMenuLink {
  readonly key: string;
  readonly label: string;
  readonly path: string;
}

export interface RdShellMenuGroup extends RdShellMenuLink {
  readonly key: 'biz' | 'plan' | 'dev' | 'eng';
  readonly icon: string;
  readonly defaultCollapsed?: true;
  readonly children: readonly RdShellMenuLink[];
}

export const RD_SHELL_DOMAIN = {
  ...rdDomainMetadata,
  menus: [
    {
      key: 'biz',
      label: '经营',
      path: '/rd/biz',
      icon: 'dashboard',
      children: [
        { key: 'biz-overview', label: '总览', path: '/rd/biz/overview' },
        { key: 'biz-products', label: '产品', path: '/rd/biz/products' },
        { key: 'biz-growth', label: '增长', path: '/rd/biz/growth' },
      ],
    },
    {
      key: 'plan',
      label: '规划',
      path: '/rd/plan',
      icon: 'compass',
      children: [
        { key: 'insights', label: '洞察', path: '/rd/insights' },
        { key: 'plan-roadmap', label: '产品路标', path: '/rd/plan/roadmap' },
        { key: 'requirements', label: '需求', path: '/rd/ipd/requirements' },
        { key: 'plan-business-case', label: '商业论证', path: '/rd/plan/business-case' },
        { key: 'plan-portfolio', label: '投资组合', path: '/rd/plan/portfolio' },
      ],
    },
    {
      key: 'dev',
      label: '开发',
      path: '/rd/dev',
      icon: 'ipd',
      defaultCollapsed: true,
      children: [
        { key: 'projects', label: '项目', path: '/rd/ipd/projects' },
        { key: 'tasks', label: '任务', path: '/rd/ipd/tasks' },
        { key: 'risks', label: '风险', path: '/rd/ipd/risks' },
        { key: 'issues', label: '问题', path: '/rd/ipd/issues' },
        { key: 'tests', label: '测试', path: '/rd/ipd/tests' },
        { key: 'reviews', label: '评审', path: '/rd/ipd/reviews' },
        { key: 'schedule', label: '排期', path: '/rd/ipd/schedule' },
        { key: 'timesheet', label: '工时', path: '/rd/ipd/timesheet' },
      ],
    },
    {
      key: 'eng',
      label: '工程',
      path: '/rd/eng',
      icon: 'plm',
      defaultCollapsed: true,
      children: [
        { key: 'plm-parts', label: '物料', path: '/rd/plm/parts' },
        { key: 'plm-bom', label: 'BOM', path: '/rd/plm/bom' },
        { key: 'plm-cad', label: '图档', path: '/rd/plm/cad' },
        { key: 'plm-ecn', label: '变更', path: '/rd/plm/ecn' },
        { key: 'eng-prototypes', label: '样机', path: '/rd/eng/prototypes' },
        { key: 'eng-certs', label: '认证', path: '/rd/eng/certs' },
        { key: 'eng-reuse', label: '复用', path: '/rd/eng/reuse' },
      ],
    },
  ] as readonly RdShellMenuGroup[],
  settings: [
    { key: 'access', label: '权限与成员', path: '/rd/access', scope: 'workbench', requiredRoles: ['rd_builder', 'admin'] },
    { key: 'overview', label: '系统蓝图', path: '/rd/overview', scope: 'workbench', requiredRoles: [...RD_BLUEPRINT_ROLES] },
    { key: 'mcp', label: 'MCP 接入', path: '/rd/settings/mcp', scope: 'workbench', requiredRoles: [...RD_BLUEPRINT_ROLES] },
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
      if (key === 'overview' || key === 'mcp') return canViewBlueprint === true;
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
