import React, { useMemo } from 'react';
import {
  SavedViewsBar,
  type CollectionViewPreset,
  type SavedView,
} from '@soundworkbench/workbench-kit';
import type {
  IpdIssueRecord,
  RdDashboardModule,
  RdDashboardResponse,
} from '../../shared/ipd-ops/index';
import { deferPanel } from '../deferPanel';

const RdSubmoduleOverviewBoard = deferPanel(() =>
  import('../components/ProjectsView').then((m) => m.RdSubmoduleOverviewBoard),
);

export interface UnifiedIssuesOverviewSectionProps {
  issueViews: readonly CollectionViewPreset<IpdIssueRecord>[];
  onSwitchView: (viewId: string) => void;
  onFetchDashboard?: (params: { module: RdDashboardModule; productLine?: string }) => Promise<RdDashboardResponse>;
}

export function UnifiedIssuesOverviewSection({
  issueViews,
  onSwitchView,
  onFetchDashboard,
}: UnifiedIssuesOverviewSectionProps) {
  const boardPresets = useMemo<readonly [SavedView<Record<string, never>>, ...SavedView<Record<string, never>>[]]>(
    () =>
      issueViews.map((v) => ({ id: v.id, label: v.label, value: {} })) as [
        SavedView<Record<string, never>>,
        ...SavedView<Record<string, never>>[],
      ],
    [issueViews],
  );

  return (
    <div className="sw-cv">
      <div className="sw-cv-main">
        <SavedViewsBar<Record<string, never>>
          label="问题视图"
          density="compact"
          presets={boardPresets}
          activeId="board"
          currentValue={{}}
          readOnly
          onChange={(view) => onSwitchView(view.id)}
        />
        <RdSubmoduleOverviewBoard module="issues" onFetchDashboard={onFetchDashboard} />
      </div>
    </div>
  );
}
