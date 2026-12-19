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

export function TrainingPage({ roleLabel = DEFAULT_QMS_ROLE_LABEL }: QmsPageProps) {
  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="培训签收"
        description="受控质量体系文件发布宣贯、阅读确认与合规签收留痕"
        badge={<StatusPill tone="info">Phase 2 待建</StatusPill>}
      />
      <WorkbenchDataCard
        title="体系培训与签收台账"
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
              <p>质量体系文件宣贯计划与电子签收留痕流将在 Phase 2 建设。</p>
              <ul className="qms-skeleton-list">
                <li>受控文件版本变更自动生成培训与签收任务</li>
                <li>岗位应学清单、签收完成率与逾期提醒</li>
                <li>内审与外审合规证据不可变归档</li>
              </ul>
            </div>
          }
        />
      </WorkbenchDataCard>
    </WorkbenchPage>
  );
}

export default TrainingPage;
