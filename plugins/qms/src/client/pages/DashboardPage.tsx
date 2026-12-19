import React from 'react';
import {
  StatusPill,
  WorkbenchDataCard,
  WorkbenchEmpty,
  WorkbenchPage,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import { DEFAULT_QMS_ROLE_LABEL } from '../../shared/roles';

export interface QmsPageProps {
  readonly roleLabel?: string;
}

export function DashboardPage({ roleLabel = DEFAULT_QMS_ROLE_LABEL }: QmsPageProps) {
  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="质量总览"
        description="汇总质量健康指标、待办闭环与跨模块质量态势"
        badge={<StatusPill tone="info">Phase 2 待建</StatusPill>}
      />
      <WorkbenchDataCard
        title="质量总览指标面板"
        footerSummary={
          <div className="qms-skeleton-meta">
            <span>当前身份：{roleLabel}</span>
            <span>当前为 Phase 1 基础骨架，不展示模拟数据</span>
          </div>
        }
      >
        <WorkbenchEmpty
          message={
            <div>
              <p>质量总览聚合看板将在 Phase 2 接入真实业务数据流。</p>
              <ul className="qms-skeleton-list">
                <li>不合格品（NCR）未关闭数量与超期预警</li>
                <li>纠正预防（CAPA）措施按期关闭率与有效性验证</li>
                <li>供应改善（SCAR）与体系培训签收达成率</li>
              </ul>
            </div>
          }
        />
      </WorkbenchDataCard>
    </WorkbenchPage>
  );
}

export default DashboardPage;
