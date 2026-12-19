import React from 'react';
import {
  StatusPill,
  WorkbenchDataCard,
  WorkbenchEmpty,
  WorkbenchPage,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import { DEFAULT_QMS_ROLE_LABEL } from '../../shared/roles';
import type { QmsPageProps } from './DashboardPage';

export function CapaPage({ roleLabel = DEFAULT_QMS_ROLE_LABEL }: QmsPageProps) {
  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="纠正预防"
        description="根因分析、纠正与预防措施制定、落地跟踪及有效性验证"
        badge={<StatusPill tone="info">Phase 2 待建</StatusPill>}
      />
      <WorkbenchDataCard
        title="纠正预防闭环台账"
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
              <p>纠正预防（CAPA）8D 分析与有效性验证业务流将在 Phase 2 建设。</p>
              <ul className="qms-skeleton-list">
                <li>根因剖析、纠正行动与防再发预防措施拆解</li>
                <li>责任分工、截止期追踪与超期自动提醒</li>
                <li>独立有效性验证签核与审计留痕</li>
              </ul>
            </div>
          }
        />
      </WorkbenchDataCard>
    </WorkbenchPage>
  );
}

export default CapaPage;
