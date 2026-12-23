import { Table } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../../ui/RdSelect';
import React from 'react';
import type {
  PlmQualityIssue,
  PlmQualitySeverity,
  PlmQualityStatus,
} from '../../../shared/plm/index.js';
import {
  QUALITY_SEVERITIES,
  QUALITY_STATUS_LABELS,
  renderQualityStatusBadge,
  renderSeverityBadge,
} from './qualityShared.js';

export interface QualityIssuesTabProps {
  loading: boolean;
  totalCount?: number;
  filteredIssues: PlmQualityIssue[];
  openCount: number;
  criticalOpenCount: number;
  sevFilter: 'ALL' | PlmQualitySeverity;
  statusFilter: 'ALL' | PlmQualityStatus;
  onSevFilterChange: (next: 'ALL' | PlmQualitySeverity) => void;
  onStatusFilterChange: (next: 'ALL' | PlmQualityStatus) => void;
  onOpenNewQuality: () => void;
  onOpenQualityDetail: (issue: PlmQualityIssue) => void;
}

export function QualityIssuesTab({
  loading,
  totalCount,
  filteredIssues,
  openCount,
  criticalOpenCount,
  sevFilter,
  statusFilter,
  onSevFilterChange,
  onStatusFilterChange,
  onOpenNewQuality,
  onOpenQualityDetail,
}: QualityIssuesTabProps) {
  return (
    <div data-plm-quality-section="true">
      <div className="plm-bar">
        <div className="plm-bar-left" style={{ gap: 8, flexWrap: 'wrap' }}>
          <RdSelect
            className="cs-select"
            aria-label="按严重等级筛选"
            value={sevFilter}
            onValueChange={(nextValue) => onSevFilterChange(nextValue as 'ALL' | PlmQualitySeverity)}
            options={[
              { value: 'ALL', label: '全部等级' },
              ...QUALITY_SEVERITIES.map((s) => ({ value: s, label: s })),
            ]}
          />
          <RdSelect
            className="cs-select"
            aria-label="按闭环状态筛选"
            value={statusFilter}
            onValueChange={(nextValue) => onStatusFilterChange(nextValue as 'ALL' | PlmQualityStatus)}
            options={[
              { value: 'ALL', label: '全部状态' },
              ...(Object.keys(QUALITY_STATUS_LABELS) as PlmQualityStatus[]).map((k) => ({ value: k, label: QUALITY_STATUS_LABELS[k] })),
            ]}
          />
          <span className="plm-meta-line">
            未闭环 <strong>{openCount}</strong> · S0/S1 阻塞{' '}
            <strong style={{ color: criticalOpenCount > 0 ? 'var(--cs-danger-fg)' : undefined }}>
              {criticalOpenCount}
            </strong>
          </span>
        </div>
        <div className="plm-bar-right">
          <button
            type="button"
            className="cs-btn cs-btn--primary"
            data-plm-drawer-trigger="true"
            onClick={onOpenNewQuality}
          >
            + 登记缺陷
          </button>
        </div>
      </div>

      <Table className="cs-table" data-plm-table="quality">
        <thead>
          <tr>
            <th>缺陷编号</th>
            <th>缺陷现象</th>
            <th>关联物料</th>
            <th>阶段</th>
            <th>等级</th>
            <th>状态</th>
            <th>关联变更</th>
            <th>责任人</th>
          </tr>
        </thead>
        <tbody>
          {loading && filteredIssues.length === 0 ? (
            <tr>
              <td colSpan={8} className="plm-empty">
                正在加载质量缺陷列表…
              </td>
            </tr>
          ) : filteredIssues.length === 0 ? (
            <tr>
              <td colSpan={8} className="plm-empty">
                {(totalCount ?? filteredIssues.length) === 0
                  ? '暂无 DVT 质量缺陷记录，点击右上角「+ 登记缺陷」新建 8D 根因追踪'
                  : '当前筛选条件下暂无匹配的质量缺陷记录'}
              </td>
            </tr>
          ) : (
            filteredIssues.map((it) => (
              <tr
                key={it.issueNo}
                className="is-click"
                data-plm-quality-row={it.issueNo}
                onClick={() => onOpenQualityDetail(it)}
              >
                <td className="rd-col-nowrap">
                  <span className="plm-code">{it.issueNo}</span>
                </td>
                <td>
                  <strong className="rd-cell-clamp-2" title={it.title}>{it.title}</strong>
                </td>
                <td className="rd-col-nowrap">
                  <span className="plm-code">{it.material}</span>
                </td>
                <td className="rd-col-nowrap">
                  <span className="plm-tool">{it.stage}</span>
                </td>
                <td className="rd-col-nowrap">{renderSeverityBadge(it.severity)}</td>
                <td className="rd-col-nowrap">{renderQualityStatusBadge(it.status)}</td>
                <td className="rd-col-nowrap">
                  {it.linkedEcrNo ? <span className="plm-code">{it.linkedEcrNo}</span> : <span className="plm-muted">—</span>}
                </td>
                <td className="rd-col-nowrap">
                  <span className="plm-muted">{it.ownerName || '—'}</span>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </Table>
    </div>
  );
}
