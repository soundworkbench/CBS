import type { ViewerScope } from '@soundworkbench/workbench-kit/viewer';
import { RD_BLUEPRINT_ROLES, type WorkbenchCapabilities } from './access-control';
import { GTM_SUB_TAB_LABELS } from './gtm/types';

export { RD_BLUEPRINT_ROLES };

export const RD_GOVERNANCE_ROLES = ['root', 'admin', 'rd_admin', 'rd_builder', 'rd_pmo', 'pmo'] as const;

export function hasRdGovernanceRole(roles?: readonly string[]): boolean {
  return Array.isArray(roles) && roles.some((role) => (RD_GOVERNANCE_ROLES as readonly string[]).includes(role));
}

export const INSIGHTS_SUB_TAB_LABELS = {
  recommendations: '行动建议',
  requirements: '创意需求',
  issues: '数据对账',
} as const;

export type InsightsSubTab = keyof typeof INSIGHTS_SUB_TAB_LABELS;

export const RD_MENU_LABELS = {
  biz: {
    'biz-overview': '经营总览',
    'biz-products': '产品目录',
    'biz-growth': '上市增长',
  },
  plan: {
    insights: '机会洞察',
    'plan-portfolio': '投资组合',
    'plan-roadmap': '产品路标',
    'plan-business-case': '商业论证',
  },
  dev: {
    projects: '项目清单',
    tasks: '研发任务',
    risks: '项目风险',
    issues: '问题缺陷',
    tests: '测试验证',
    reviews: '阶段评审',
    schedule: '人员排期',
    timesheet: '研发工时',
  },
  eng: {
    'plm-parts': '物料器件',
    'plm-bom': '工程BOM',
    'plm-cad': '受控图档',
    'plm-ecn': '工程变更',
    'eng-prototypes': '样机试制',
    'eng-certs': '合规认证',
    'eng-reuse': '平台复用',
  },
  insights: INSIGHTS_SUB_TAB_LABELS,
  ipd: {
    projects: '项目清单',
    tasks: '研发任务',
    requirements: '创意需求',
    risks: '项目风险',
    issues: '问题缺陷',
    tests: '测试验证',
    timesheet: '研发工时',
    schedule: '人员排期',
    reviews: '阶段评审',
  },
  gtm: GTM_SUB_TAB_LABELS,
  plm: { parts: '物料器件', bom: '工程BOM', ecn: '工程变更', cad: '受控图档', quality: '质量与合规', sap: 'SAP边界' },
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
      label: '经营增长',
      path: '/rd/biz',
      icon: 'dashboard',
      children: [
        { key: 'biz-overview', label: '经营总览', path: '/rd/biz/overview' },
        { key: 'biz-products', label: '产品目录', path: '/rd/biz/products' },
        { key: 'biz-growth', label: '上市增长', path: '/rd/biz/growth' },
      ],
    },
    {
      key: 'plan',
      label: '产品规划',
      path: '/rd/plan',
      icon: 'compass',
      children: [
        { key: 'insights', label: '机会洞察', path: '/rd/plan/insights' },
        { key: 'plan-portfolio', label: '投资组合', path: '/rd/plan/portfolio' },
        { key: 'plan-roadmap', label: '产品路标', path: '/rd/plan/roadmap' },
        { key: 'plan-business-case', label: '商业论证', path: '/rd/plan/business-case' },
      ],
    },
    {
      key: 'dev',
      label: '研发项目',
      path: '/rd/dev',
      icon: 'ipd',
      defaultCollapsed: true,
      children: [
        { key: 'projects', label: '项目清单', path: '/rd/ipd/projects' },
        { key: 'tasks', label: '研发任务', path: '/rd/ipd/tasks' },
        { key: 'risks', label: '项目风险', path: '/rd/ipd/risks' },
        { key: 'issues', label: '问题缺陷', path: '/rd/ipd/issues' },
        { key: 'tests', label: '测试验证', path: '/rd/ipd/tests' },
        { key: 'reviews', label: '阶段评审', path: '/rd/ipd/reviews' },
        { key: 'schedule', label: '人员排期', path: '/rd/ipd/schedule' },
        { key: 'timesheet', label: '研发工时', path: '/rd/ipd/timesheet' },
      ],
    },
    {
      key: 'eng',
      label: '产品数据',
      path: '/rd/eng',
      icon: 'plm',
      defaultCollapsed: true,
      children: [
        { key: 'plm-parts', label: '物料器件', path: '/rd/plm/parts' },
        { key: 'plm-bom', label: '工程BOM', path: '/rd/plm/bom' },
        { key: 'plm-cad', label: '受控图档', path: '/rd/plm/docs' },
        { key: 'plm-ecn', label: '工程变更', path: '/rd/plm/changes' },
        { key: 'eng-prototypes', label: '样机试制', path: '/rd/eng/prototypes' },
        { key: 'eng-certs', label: '合规认证', path: '/rd/eng/certs' },
        { key: 'eng-reuse', label: '平台复用', path: '/rd/eng/reuse' },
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
