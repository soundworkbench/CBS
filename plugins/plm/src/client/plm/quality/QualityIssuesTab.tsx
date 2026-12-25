import React, { useCallback, useLayoutEffect, useMemo } from 'react';
import {
  Button,
  CollectionView,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { RdSelect } from '../../ui/RdSelect';
import { ensureKitRecordsStyles } from '../../ui/WorkbenchDensity';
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

const getIssueId = (it: PlmQualityIssue) => it.issueNo;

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
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const handleActiveIdChange = useCallback(
    (id: string | null) => {
      if (!id) return;
      const found = filteredIssues.find((it) => it.issueNo === id);
      if (found) onOpenQualityDetail(found);
    },
    [filteredIssues, onOpenQualityDetail],
  );

  const columns = useMemo<readonly CollectionColumnOption<PlmQualityIssue>[]>(
    () => [
      {
        key: 'issueNo',
        label: '缺陷编号',
        primary: true,
        locked: true,
        pinned: 'left',
        width: 136,
        minWidth: 116,
        maxWidth: 180,
        filter: true,
        filterValueGetter: (it) => it.issueNo,
        render: (it) => (
          <span className="plm-code rd-col-nowrap" data-plm-quality-row={it.issueNo}>
            {it.issueNo}
          </span>
        ),
      },
      {
        key: 'title',
        label: '缺陷现象',
        minWidth: 220,
        filter: true,
        filterValueGetter: (it) => it.title,
        render: (it) => (
          <strong className="rd-cell-clamp-2" title={it.title}>
            {it.title}
          </strong>
        ),
      },
      {
        key: 'material',
        label: '关联物料',
        width: 132,
        minWidth: 112,
        maxWidth: 180,
        filter: true,
        filterValueGetter: (it) => it.material,
        render: (it) => <span className="plm-code rd-col-nowrap">{it.material}</span>,
      },
      {
        key: 'stage',
        label: '阶段',
        width: 84,
        minWidth: 72,
        maxWidth: 112,
        filter: true,
        filterValueGetter: (it) => it.stage,
        render: (it) => <span className="plm-tool rd-col-nowrap">{it.stage}</span>,
      },
      {
        key: 'severity',
        label: '等级',
        width: 100,
        minWidth: 88,
        maxWidth: 132,
        filter: true,
        filterValueGetter: (it) => it.severity,
        render: (it) => renderSeverityBadge(it.severity),
      },
      {
        key: 'status',
        label: '状态',
        width: 120,
        minWidth: 100,
        maxWidth: 160,
        filter: true,
        filterValueGetter: (it) => QUALITY_STATUS_LABELS[it.status] ?? it.status,
        render: (it) => renderQualityStatusBadge(it.status),
      },
      {
        key: 'linkedEcrNo',
        label: '关联变更',
        width: 132,
        minWidth: 108,
        maxWidth: 180,
        filter: true,
        filterValueGetter: (it) => it.linkedEcrNo ?? '',
        render: (it) =>
          it.linkedEcrNo ? (
            <span className="plm-code rd-col-nowrap">{it.linkedEcrNo}</span>
          ) : (
            <span className="plm-muted">—</span>
          ),
      },
      {
        key: 'ownerName',
        label: '责任人',
        width: 108,
        minWidth: 88,
        maxWidth: 152,
        filter: true,
        filterValueGetter: (it) => it.ownerName || '',
        render: (it) => <span className="plm-muted rd-col-nowrap">{it.ownerName || '—'}</span>,
      },
    ],
    [],
  );

  const emptyText =
    (totalCount ?? filteredIssues.length) === 0
      ? '暂无 DVT 质量缺陷记录，点击右上角「+ 登记缺陷」新建 8D 根因追踪'
      : '当前筛选条件下暂无匹配的质量缺陷记录';

  return (
    <div data-plm-quality-section="true" data-plm-table="quality">
      <CollectionView<PlmQualityIssue>
        label="质量整改缺陷"
        items={filteredIssues}
        getItemId={getIssueId}
        columns={columns}
        searchable={false}
        tableEngine="grid"
        density="compact"
        exportable={{ fileName: 'quality-issues' }}
        onActiveIdChange={handleActiveIdChange}
        loading={loading && filteredIssues.length === 0}
        loadingMessage="正在加载质量缺陷列表…"
        emptyTitle={emptyText}
        contextBar={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
                ...(Object.keys(QUALITY_STATUS_LABELS) as PlmQualityStatus[]).map((k) => ({
                  value: k,
                  label: QUALITY_STATUS_LABELS[k],
                })),
              ]}
            />
            <span className="plm-meta-line">
              未闭环 <strong>{openCount}</strong> · S0/S1 阻塞{' '}
              <strong style={{ color: criticalOpenCount > 0 ? 'var(--cs-danger-fg)' : undefined }}>
                {criticalOpenCount}
              </strong>
            </span>
          </div>
        }
        actions={
          <Button
            type="button"
            size="sm"
            data-plm-drawer-trigger="true"
            onClick={onOpenNewQuality}
          >
            + 登记缺陷
          </Button>
        }
      />
    </div>
  );
}
