import { TabList } from '../ui/TabList';
import React, { useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type { RdProject, WorkflowData } from '../../shared/types';
import { AiPrereviewPanel } from '../ai-prereview/index';
import { CapacityBaselinePanel } from '../capacity-baseline/index';
import type { ActivityPackage } from '../lib/ipd';
import { FlowView } from './FlowView';

export type FlowDomainSubTab = 'flow' | 'ai_prereview' | 'capacity_baseline';

export interface FlowDomainContainerProps {
  apiClient?: APIClientLike | null;
  currentProject?: RdProject;
  workflow?: WorkflowData;
  flowMode: 'l2' | 'l3';
  roleFilter: string;
  selectedPkgId: string | null;
  onSelectPkg: (
    pkg: ActivityPackage,
    pkgById: Record<string, ActivityPackage>,
    focusKey: string | null,
  ) => void;
  onToast?: (msg: string) => void;
}

const FLOW_DOMAIN_TABS: ReadonlyArray<{
  key: FlowDomainSubTab;
  label: string;
  hint: string;
}> = [
  {
    key: 'flow',
    label: '流程视图',
    hint: 'IPD 阶段泳道矩阵与 L2/L3 评审关口（点击任意节点可一键 AI 预评审）',
  },
  {
    key: 'ai_prereview',
    label: 'AI 预审',
    hint: '6 源零幻觉核验（9 项 PMO 一票否决 + 同库 PLM 风险）与一页纸高管简报',
  },
  {
    key: 'capacity_baseline',
    label: '产能与基线',
    hint: '部门 FTE 产能负荷热力图 + PDCP 计划基线冻结与延期偏差监控',
  },
];

export function FlowDomainContainer({
  apiClient,
  currentProject,
  workflow,
  flowMode,
  roleFilter,
  selectedPkgId,
  onSelectPkg,
  onToast,
}: FlowDomainContainerProps) {
  const [subTab, setSubTab] = useState<FlowDomainSubTab>('flow');
  const activeMeta =
    FLOW_DOMAIN_TABS.find((t) => t.key === subTab) ?? FLOW_DOMAIN_TABS[0]!;

  return (
    <div className="rd-domain" data-flow-domain-container="true" data-flow-subtab={subTab}>
      <div className="plm-bar plm-bar--subhead">
        <div className="plm-bar-left">
          <TabList className="cs-tabs-pill" aria-label="研发流程子视图">
            {FLOW_DOMAIN_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={subTab === t.key}
                className="cs-tab-pill"
                data-flow-subtab-btn={t.key}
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

      {subTab === 'ai_prereview' ? (
        <div data-flow-ai-prereview-mount="true">
          <AiPrereviewPanel
            apiClient={apiClient}
            initialProjectCode={currentProject?.id ?? ''}
            onToast={onToast}
          />
        </div>
      ) : subTab === 'capacity_baseline' ? (
        <div data-flow-capacity-baseline-mount="true">
          <CapacityBaselinePanel apiClient={apiClient} />
        </div>
      ) : workflow ? (
        <FlowView
          workflow={workflow}
          flowMode={flowMode}
          roleFilter={roleFilter}
          selectedPkgId={selectedPkgId}
          onSelectPkg={onSelectPkg}
        />
      ) : (
        <section className="cs-sheet-panel" style={{ padding: 24, color: 'var(--muted-foreground)' }}>
          当前项目暂未拉取完整流程快照，可切换上方「AI 预审」或「产能与基线」查看跨项目核验数据。
        </section>
      )}
    </div>
  );
}
