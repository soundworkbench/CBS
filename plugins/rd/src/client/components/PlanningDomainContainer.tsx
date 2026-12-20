import { TabList } from '../ui/TabList';
import { injectPlmUiStyles } from '../plm/plm-ui.theme';

injectPlmUiStyles();
import React, { useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type { PlanningBundleResponse } from '../../shared/types';
import { CbbTrlScorePanel } from '../cbb-trl-score/index';
import { CommercialLoopPanel } from '../commercial-loop/index';
import type { WaistKind, WaistSelection } from '../lib/ipd';
import { WaistView } from './WaistView';
export { PreResearchWorkspace } from '../pre-research/PreResearchWorkspace';

export type PlanningDomainSubTab = 'waist' | 'commercial_loop' | 'cbb_trl';

export interface PlanningDomainContainerProps {
  apiClient?: APIClientLike | null;
  planning: PlanningBundleResponse;
  waistSel: WaistSelection | null;
  onSelectNode: (kind: WaistKind, id: string) => void;
}

const PLANNING_TABS: ReadonlyArray<{
  key: PlanningDomainSubTab;
  label: string;
  hint: string;
}> = [
  {
    key: 'waist',
    label: '细腰架构',
    hint: '需求洞察 × 平台技术 × 产品家族细腰架构视图',
  },
  {
    key: 'commercial_loop',
    label: '商业闭环',
    hint: '商业论证 P&L/NPV 测算、多代路标依赖红线与上市后复盘（PLR）',
  },
  {
    key: 'cbb_trl',
    label: '复用与评级',
    hint: '整机 BOM 平台 CBB 复用评分与核心技术 TRL 1–9 成熟度治理',
  },
];

export function PlanningDomainContainer({
  apiClient,
  planning,
  waistSel,
  onSelectNode,
}: PlanningDomainContainerProps) {
  const [subTab, setSubTab] = useState<PlanningDomainSubTab>('waist');
  const activeMeta = PLANNING_TABS.find((t) => t.key === subTab) ?? PLANNING_TABS[0]!;

  return (
    <div className="rd-domain" data-planning-domain-container="true" data-planning-subtab={subTab}>
      <div className="plm-bar plm-bar--subhead">
        <div className="plm-bar-left">
          <TabList className="cs-tabs-pill" aria-label="产品规划子视图">
            {PLANNING_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={subTab === t.key}
                className="cs-tab-pill"
                data-planning-subtab-btn={t.key}
                data-state={subTab === t.key ? 'active' : 'inactive'}
                onClick={() => setSubTab(t.key)}
              >
                {t.label}
              </button>
            ))}
          </TabList>
        </div>
        <div className="plm-bar-right">
          <span className="plm-muted" style={{ fontSize: 12 }}>
            {activeMeta.hint}
          </span>
        </div>
      </div>

      {subTab === 'commercial_loop' ? (
        <div data-planning-commercial-loop-mount="true">
          <CommercialLoopPanel />
        </div>
      ) : subTab === 'cbb_trl' ? (
        <div data-planning-cbb-trl-mount="true">
          <CbbTrlScorePanel apiClient={apiClient} />
        </div>
      ) : (
        <WaistView planning={planning} waistSel={waistSel} onSelectNode={onSelectNode} />
      )}
    </div>
  );
}
