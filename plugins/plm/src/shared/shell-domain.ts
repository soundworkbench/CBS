import type { ViewerScope } from '@soundworkbench/workbench-kit/viewer';
import type { ResolveWorkbenchMenus } from '../../../workbench-shell/src/shared/registration';
import { RD_BLUEPRINT_ROLES, rdGovernanceRoles, type WorkbenchCapabilities } from './access-control/types';
import { GTM_SUB_TAB_LABELS } from './gtm/types';

export { RD_BLUEPRINT_ROLES };

export const RD_GOVERNANCE_ROLES = rdGovernanceRoles;

export function hasRdGovernanceRole(roles?: readonly string[]): boolean {
  return Array.isArray(roles) && roles.some((role) => (RD_GOVERNANCE_ROLES as readonly string[]).includes(role));
}

export const INSIGHTS_SUB_TAB_LABELS = {
  recommendations: '行动建议',
  ideas: '创意需求',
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
    'rd-dashboard': '研发看板',
    projects: '项目清单',
    weekly: '项目周会',
    tasks: '研发任务',
    risks: '项目风险',
    issues: '问题缺陷',
    tests: '测试验证',
    reviews: '阶段评审',
    'plan-changes': '计划变更审批',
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
    'rd-dashboard': '研发看板',
    projects: '项目清单',
    weekly: '项目周会',
    tasks: '研发任务',
    requirements: '创意需求',
    risks: '项目风险',
    issues: '问题缺陷',
    tests: '测试验证',
    timesheet: '研发工时',
    schedule: '人员排期',
    reviews: '阶段评审',
    'plan-changes': '计划变更审批',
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
  basePath: '/plm',
  legacyPaths: ['/rd', '/rd-workbench'],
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
  readonly children: readonly RdShellMenuLink[];
}

export const RD_SHELL_DOMAIN = {
  ...rdDomainMetadata,
  menus: [
    {
      key: 'biz',
      label: '经营增长',
      path: '/plm/biz',
      icon: 'dashboard',
      children: [
        { key: 'biz-overview', label: '经营总览', path: '/plm/biz/overview' },
        { key: 'biz-products', label: '产品目录', path: '/plm/biz/products' },
        { key: 'biz-growth', label: '上市增长', path: '/plm/biz/growth' },
      ],
    },
    {
      key: 'plan',
      label: '产品规划',
      path: '/plm/plan',
      icon: 'compass',
      children: [
        { key: 'insights', label: '机会洞察', path: '/plm/plan/insights' },
        { key: 'plan-portfolio', label: '投资组合', path: '/plm/plan/portfolio' },
        { key: 'plan-roadmap', label: '产品路标', path: '/plm/plan/roadmap' },
        { key: 'plan-business-case', label: '商业论证', path: '/plm/plan/business-case' },
      ],
    },
    {
      key: 'dev',
      label: '研发项目',
      path: '/plm/dev',
      icon: 'ipd',
      children: [
        { key: 'rd-dashboard', label: '研发看板', path: '/plm/ipd/rd-dashboard' },
        { key: 'projects', label: '项目清单', path: '/plm/ipd/projects' },
        { key: 'weekly', label: '项目周会', path: '/plm/ipd/weekly' },
        { key: 'tasks', label: '研发任务', path: '/plm/ipd/tasks' },
        { key: 'risks', label: '项目风险', path: '/plm/ipd/risks' },
        { key: 'issues', label: '问题缺陷', path: '/plm/ipd/issues' },
        { key: 'tests', label: '测试验证', path: '/plm/ipd/tests' },
        { key: 'reviews', label: '阶段评审', path: '/plm/ipd/reviews' },
        { key: 'plan-changes', label: '计划变更审批', path: '/plm/ipd/plan-changes' },
        { key: 'schedule', label: '人员排期', path: '/plm/ipd/schedule' },
        { key: 'timesheet', label: '研发工时', path: '/plm/ipd/timesheet' },
      ],
    },
    {
      key: 'eng',
      label: '工程数据',
      path: '/plm/eng',
      icon: 'plm',
      children: [
        { key: 'plm-parts', label: '物料器件', path: '/plm/plm/parts' },
        { key: 'plm-bom', label: '工程BOM', path: '/plm/plm/bom' },
        { key: 'plm-cad', label: '受控图档', path: '/plm/plm/docs' },
        { key: 'plm-ecn', label: '工程变更', path: '/plm/plm/changes' },
        { key: 'eng-prototypes', label: '样机试制', path: '/plm/eng/prototypes' },
        { key: 'eng-certs', label: '合规认证', path: '/plm/eng/certs' },
        { key: 'eng-reuse', label: '平台复用', path: '/plm/eng/reuse' },
      ],
    },
  ] as readonly RdShellMenuGroup[],
  settings: [
    {
      key: 'admin', label: '产品台配置', path: '/plm/admin', scope: 'workbench', section: 'admin', icon: 'shield',
      meta: '5 项', consolidatesSystemKeys: ['audit'], requiredRoles: [...RD_GOVERNANCE_ROLES],
    },
  ],
} as const;

export const RD_PRE_RESEARCH_LINK = {
  key: 'plan-pre-research', label: '技术预研', path: '/plm/planning/pre-research',
} as const;

export function buildRdShellDomain(includePreResearch = false): typeof RD_SHELL_DOMAIN {
  if (!includePreResearch) return RD_SHELL_DOMAIN;
  return {
    ...RD_SHELL_DOMAIN,
    menus: RD_SHELL_DOMAIN.menus.map(group => group.key !== 'plan' ? group : {
      ...group,
      children: [...group.children, { ...RD_PRE_RESEARCH_LINK }],
    }),
  };
}

// 个人权限仅用于当前页面的回退导航及接管核验。
export function rdSettingsNavigation({
  canManageAccess,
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
    settings: allowGovernance ? RD_SHELL_DOMAIN.settings : [],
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
  readonly bootstrap: { viewerKey?: string; domains: readonly { id: string; basePath?: string }[] };
}

export interface ShellActorContext {
  userId?: string | number | null;
  roles?: readonly string[];
}

interface ShellAdapters {
  resolveMenus?: ResolveWorkbenchMenus;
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
  getSnapshot(): readonly { id: string; basePath?: string }[];
}

export function registerRdNavigation(registry?: RdShellRegistry, adapters: ShellAdapters = {}, includePreResearch = false) {
  if (!registry) return;
  try {
    const registered = () => registry.getSnapshot().some(({ id }) => id === rdDomainMetadata.id);
    if (registered()) return;
    try {
      return registry.register({ ...buildRdShellDomain(includePreResearch), ...adapters });
    } catch {
      // 旧版严格校验不接受 settings 和 children，保留本地侧栏及原服务端适配器。
      const { resolveMenus: _resolveMenus, ...legacyAdapters } = adapters;
      if (!registered()) return registry.register({ ...legacyDomain, ...legacyAdapters });
    }
  } catch {
    // 可选外壳不可用时仍须加载研发路由。
    return;
  }
}
