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

export function NcrPage({ roleLabel = DEFAULT_QMS_ROLE_LABEL }: QmsPageProps) {
  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="不合格品"
        description="不合格品异常登记、隔离围堵、评审处置与闭环留痕"
        badge={<StatusPill tone="info">Phase 2 待建</StatusPill>}
      />
      <WorkbenchDataCard
        title="不合格品处置台账"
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
              <p>不合格品（NCR）全流程表单与评审状态机将在 Phase 2 建设。</p>
              <ul className="qms-skeleton-list">
                <li>异常提报、批次锁定与围堵措施登记</li>
                <li>MRB 评审结论（返工、报废、让步接收）与职责分离审批</li>
                <li>一键触发纠正预防（CAPA）关联闭环</li>
              </ul>
            </div>
          }
        />
      </WorkbenchDataCard>
    </WorkbenchPage>
  );
}

export default NcrPage;
