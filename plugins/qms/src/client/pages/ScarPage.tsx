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

export function ScarPage({ roleLabel = DEFAULT_QMS_ROLE_LABEL }: QmsPageProps) {
  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="供应改善"
        description="供应商来料与制程质量异常发起、整改回复与关闭确认"
        badge={<StatusPill tone="info">Phase 2 待建</StatusPill>}
      />
      <WorkbenchDataCard
        title="供应商改善台账"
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
              <p>供应改善（SCAR）异常下发与供应商整改验证流将在 Phase 2 建设。</p>
              <ul className="qms-skeleton-list">
                <li>来料检验异常关联发起供应改善单</li>
                <li>围堵方案、根因回复与长期改善措施审核</li>
                <li>供应商质量绩效周期复盘与关闭留痕</li>
              </ul>
            </div>
          }
        />
      </WorkbenchDataCard>
    </WorkbenchPage>
  );
}

export default ScarPage;
