import React, { useEffect, useState } from 'react';
import { WorkbenchPage } from '@soundworkbench/workbench-kit/patterns';
import { WorkbenchPage as ShellPage } from './WorkbenchPage';
import { TabList } from '../ui/TabList';
import { INSIGHTS_SUB_TAB_LABELS, type InsightsSubTab } from './insightNavigation';
import type { APIClientLike } from '@nocobase/client';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import type { ProjectOption } from '../insight-actions/RecommendationCard';
import { INSIGHT_ACTIONS_WRITE_ROLES } from '../../shared/insight-actions';
import type { InsightsSummaryCounters } from '../../shared/types';
import type { PlmDrawerPayload } from '../plm/PlmDetailContent';
import { CommandPaletteTrigger } from './TopBar';
import { deferPanel } from '../deferPanel';

const InsightRecommendationsPanel = deferPanel(() => import('../insight-actions').then(m => m.InsightRecommendationsPanel));
const IdeaPool = deferPanel(() => import('../insight-actions').then(m => m.IdeaPool));

export interface InsightsViewProps {
  apiClient?: APIClientLike | null;
  projects?: ProjectOption[];
  scrolled?: boolean;
  initialSubTab?: InsightsSubTab;
  navigationInSidebar?: boolean;
  onSubTabChange?: (tab: InsightsSubTab) => void;
  inset?: boolean;
  onToggleMobileNav?: () => void;
  onOpenDrawer: (payload: PlmDrawerPayload | null, immediate?: boolean) => void;
  onSummaryChange?: (summary: InsightsSummaryCounters) => void;
  onJumpToBom?: (sapCode: string) => void;
  onJumpToFlow?: (projectId: string) => void;
  onJumpToQualityCerts?: () => void;
  onToast?: (msg: string) => void;
  onOpenCommandPalette?: () => void;
}

export function InsightsView({
  apiClient,
  projects,
  scrolled = false,
  initialSubTab = 'recommendations',
  onSubTabChange,
  inset,
  onToggleMobileNav,
  onOpenDrawer,
  onToast,
  onOpenCommandPalette,
}: InsightsViewProps) {
  const { capabilities, roles } = useWorkbenchCapabilities();
  const [subTab, setSubTab] = useState<InsightsSubTab>(initialSubTab);
  useEffect(() => setSubTab(initialSubTab), [initialSubTab]);

  return (
    <div className="rd-module-root" data-insights-view="true">
      <ShellPage inset={inset} scrolled={scrolled} onToggleMobileNav={onToggleMobileNav}
        title="机会洞察" actions={<CommandPaletteTrigger onOpen={onOpenCommandPalette} />}>
        <WorkbenchPage style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <TabList className="sw-tabs" data-variant="pill" aria-label="洞察子视图">
            {(Object.keys(INSIGHTS_SUB_TAB_LABELS) as InsightsSubTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={subTab === tab}
                data-insights-subtab={tab}
                data-state={subTab === tab ? 'active' : 'inactive'}
                onClick={() => {
                  onOpenDrawer(null, true);
                  setSubTab(tab);
                  onSubTabChange?.(tab);
                }}
              >
                {INSIGHTS_SUB_TAB_LABELS[tab]}
              </button>
            ))}
          </TabList>
          {subTab === 'recommendations' ? (
            <InsightRecommendationsPanel
              apiClient={apiClient}
              projects={projects}
              onToast={onToast}
              canWrite={INSIGHT_ACTIONS_WRITE_ROLES.some((role) => roles.includes(role))}
              canAdoptToRequirement={capabilities.canWriteWorkbench}
            />
          ) : <IdeaPool apiClient={apiClient} projects={projects} />}
        </WorkbenchPage>
      </ShellPage>
    </div>
  );
}

export { INSIGHTS_SUB_TAB_LABELS } from './insightNavigation';
