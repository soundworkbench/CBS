export const SYNTHETIC_PROFILES = {
  admin: {
    token: 'test-token-admin-v1',
    viewerKey: 'u-admin-1001',
    id: 'u-admin-1001',
    nickname: 'Alex Rivera',
    role: 'root',
    email: 'admin@example.org',
    allowedDomains: ['hub', 'insights', 'planning', 'rd', 'platform'],
  },
  member: {
    token: 'test-token-member-v1',
    viewerKey: 'u-member-2002',
    id: 'u-member-2002',
    nickname: 'Sam Chen',
    role: 'member',
    email: 'member@example.org',
    allowedDomains: ['hub', 'rd'],
  },
};

export const ALL_DOMAINS = [
  {
    id: 'hub',
    layoutMode: 'inset',
    displayTitle: 'Business Hub',
    shortName: 'Hub',
    group: 'strategy',
    basePath: '/hub',
    menus: [
      { key: 'hub-overview', label: 'Overview', path: '/hub', icon: 'overview' },
      { key: 'hub-kpis', label: 'Scorecards', path: '/hub/scorecards', icon: 'chart', badge: 3 },
      {
        key: 'hub-ops',
        label: 'Operations',
        path: '/hub/operations',
        icon: 'tasks',
        group: 'Core Operations',
        children: [
          { key: 'hub-tasks', label: 'Action Queue', path: '/hub/operations/tasks', badge: 5 },
          { key: 'hub-reports', label: 'Weekly Briefs', path: '/hub/operations/briefs' },
        ],
      },
    ],
    settings: [
      { key: 'hub-prefs', label: 'Hub Preferences', path: '/hub/settings', scope: 'workbench' },
    ],
  },
  {
    id: 'insights',
    layoutMode: 'inset',
    displayTitle: 'Market Insights',
    shortName: 'Insights',
    group: 'strategy',
    basePath: '/insights',
    menus: [
      { key: 'ins-digests', label: 'Daily Briefings', path: '/insights', icon: 'digests' },
      {
        key: 'ins-intel',
        label: 'Intelligence',
        path: '/insights/intel',
        icon: 'radar',
        group: 'Signals',
        children: [
          { key: 'ins-signals', label: 'Market Signals', path: '/insights/intel/signals' },
          { key: 'ins-tenders', label: 'Public Tenders', path: '/insights/intel/tenders', alert: 'orange' },
        ],
      },
    ],
  },
  {
    id: 'planning',
    layoutMode: 'inset',
    displayTitle: 'Strategy Planning',
    shortName: 'Planning',
    group: 'strategy',
    basePath: '/planning',
    menus: [
      { key: 'plan-roadmap', label: 'Annual Roadmap', path: '/planning', icon: 'planning' },
      {
        key: 'plan-programs',
        label: 'Programs',
        path: '/planning/programs',
        icon: 'kanban',
        group: 'Execution',
        children: [
          { key: 'plan-portfolio', label: 'Portfolio Mix', path: '/planning/programs/portfolio' },
          { key: 'plan-milestones', label: 'Milestones', path: '/planning/programs/milestones' },
        ],
      },
      {
        key: 'plan-resources',
        label: 'Resources',
        path: '/planning/resources',
        icon: 'budget',
        group: 'Capacity',
        children: [
          { key: 'plan-capacity', label: 'Team Capacity', path: '/planning/resources/capacity' },
          { key: 'plan-budget', label: 'Budget Plan', path: '/planning/resources/budget' },
        ],
      },
    ],
  },
  {
    id: 'rd',
    layoutMode: 'inset',
    displayTitle: 'R&D Workspace',
    shortName: 'R&D',
    group: 'core-process',
    basePath: '/plm',
    legacyPaths: ['/rd', '/rd-workbench'],
    menus: [
      {
        key: 'rd-ipd',
        label: 'IPD Delivery',
        path: '/plm/ipd',
        icon: 'ipd',
        group: 'Delivery',
        children: [
          { key: 'rd-projects', label: 'Active Projects', path: '/plm/ipd/projects', badge: 4 },
          { key: 'rd-reviews', label: 'Gate Reviews', path: '/plm/ipd/reviews' },
        ],
      },
      {
        key: 'rd-plm',
        label: 'PLM Library',
        path: '/plm/plm',
        icon: 'plm',
        group: 'Engineering',
        children: [
          { key: 'rd-specs', label: 'Technical Specs', path: '/plm/plm/specs' },
          { key: 'rd-bom', label: 'BOM Baselines', path: '/plm/plm/bom' },
        ],
      },
      { key: 'rd-quality', label: 'Quality Metrics', path: '/plm/quality', icon: 'quality' },
    ],
  },
  {
    id: 'platform',
    layoutMode: 'inset',
    displayTitle: 'Platform Services',
    shortName: 'Platform',
    group: 'enabling',
    basePath: '/platform',
    menus: [
      { key: 'plat-overview', label: 'Directory', path: '/platform', icon: 'ontology' },
      { key: 'plat-audit', label: 'Audit Trail', path: '/platform/audit', icon: 'audit' },
    ],
    settings: [
      { key: 'plat-sys', label: 'System Directory', path: '/platform/system', scope: 'system' },
    ],
  },
];

export function buildBootstrapForProfile(profileKey, preferences = { defaultHome: null, favorites: [], theme: 'light' }) {
  const profile = SYNTHETIC_PROFILES[profileKey] ?? SYNTHETIC_PROFILES.admin;
  const domains = ALL_DOMAINS.filter((d) => profile.allowedDomains.includes(d.id));
  const normalizedPrefs = {
    defaultHome: preferences.defaultHome ?? null,
    favorites: Array.isArray(preferences.favorites) ? preferences.favorites : [],
    theme: preferences.theme ?? 'light',
  };
  return {
    viewerKey: profile.viewerKey,
    defaultLandingPath: normalizedPrefs.defaultHome ?? '/hub',
    roleLandingPath: '/hub',
    preferences: normalizedPrefs,
    domains,
    pending: {
      count: profileKey === 'admin' ? 2 : 1,
      items: [
        { id: 'rev-1', label: 'Release readiness review', path: '/plm/ipd/reviews', count: 1 },
        ...(profileKey === 'admin'
          ? [{ id: 'plan-1', label: 'Quarterly capacity check', path: '/planning/resources/capacity', count: 1 }]
          : []),
      ],
    },
  };
}
