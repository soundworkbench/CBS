import React, { useEffect, useState } from 'react';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { WorkbenchPage } from './WorkbenchPage';
import { TabList } from '../ui/TabList';
import { INSIGHTS_SUB_TAB_LABELS, type InsightsRouteTab, type InsightsSubTab } from './insightNavigation';
import type { APIClientLike } from '@nocobase/client';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import type { ProjectOption } from '../insight-actions/RecommendationCard';
import { INSIGHT_ACTIONS_WRITE_ROLES } from '../../shared/insight-actions';
import type { InsightsSummaryCounters } from '../../shared/types';
import type { PlmDrawerPayload } from '../plm/PlmDetailContent';
import { CommandPaletteTrigger } from './TopBar';
import { deferPanel } from '../deferPanel';

const InsightRecommendationsPanel = deferPanel(() => import('../insight-actions').then(m => m.InsightRecommendationsPanel));
const RequirementsView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then(m => m.RequirementsView));
const IdeaPool = deferPanel(() => import('../insight-actions').then(m => m.IdeaPool));

export interface InsightsViewProps {
  apiClient?: APIClientLike | null;
  projects?: ProjectOption[];
  scrolled?: boolean;
  initialSubTab?: InsightsRouteTab;
  navigationInSidebar?: boolean;
  onSubTabChange?: (tab: InsightsRouteTab) => void;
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
  const [view, setView] = useState<InsightsRouteTab>(initialSubTab);
  useEffect(() => setView(initialSubTab), [initialSubTab]);
  const subTab = view === 'requirements' ? 'ideas' : view;

  function selectView(next: InsightsRouteTab) {
    onOpenDrawer(null, true);
    setView(next);
    onSubTabChange?.(next);
  }

  return (
    <div className="rd-module-root" style={{ minWidth: 0 }} data-insights-view="true">
      <WorkbenchPage inset={inset} scrolled={scrolled} onToggleMobileNav={onToggleMobileNav}
        title="机会洞察" actions={<CommandPaletteTrigger onOpen={onOpenCommandPalette} />}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <TabList className="sw-tabs" data-variant="pill" aria-label="洞察子视图">
            {(Object.keys(INSIGHTS_SUB_TAB_LABELS) as InsightsSubTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={subTab === tab}
                data-insights-subtab={tab}
                data-state={subTab === tab ? 'active' : 'inactive'}
                onClick={() => selectView(tab)}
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
          ) : (
            <>
              <div>
                <Button variant="outline" onClick={() => selectView(view === 'requirements' ? 'ideas' : 'requirements')}>
                  {view === 'requirements' ? '返回需求池' : '管理需求'}
                </Button>
              </div>
              {view === 'requirements' ? (
                <RequirementsView
                  embedded
                  readOnly={!capabilities.canWriteWorkbench}
                  projectOptions={(projects ?? []).map(({ id, name }) => ({ projectId: id, projectName: name }))}
                />
              ) : <IdeaPool apiClient={apiClient} projects={projects} />}
            </>
          )}
        </div>
      </WorkbenchPage>
    </div>
  );
}

export { INSIGHTS_SUB_TAB_LABELS } from './insightNavigation';
