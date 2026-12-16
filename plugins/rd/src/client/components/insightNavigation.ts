import type { InsightsSubTab } from '../../shared/shell-domain';

export { INSIGHTS_SUB_TAB_LABELS, type InsightsSubTab } from '../../shared/shell-domain';

// Requirement management is a nested view of the ideas tab.
export type InsightsRouteTab = InsightsSubTab | 'requirements';
