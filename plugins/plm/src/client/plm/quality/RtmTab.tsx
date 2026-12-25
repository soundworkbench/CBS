import React, { useCallback, useLayoutEffect, useMemo } from 'react';
import {
  Button,
  CollectionView,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { RdSelect } from '../../ui/RdSelect';
import { ensureKitRecordsStyles } from '../../ui/WorkbenchDensity';
import type {
  PlmRequirementRecord,
  PlmRequirementTestResult,
} from '../../../shared/plm/index.js';
import { TEST_RESULT_LABELS } from './qualityShared.js';

export interface RtmTabProps {
  loading: boolean;
  totalCount?: number;
  filteredRtm: PlmRequirementRecord[];
  rtmStats: { passCount: number; failCount: number; pendingCount: number; passRate: number };
  busyKey: string | null;
  onOpenCreateRtm: () => void;
  onOpenEditRtm: (rec: PlmRequirementRecord) => void;
  onQuickResultChange: (rec: PlmRequirementRecord, nextResult: PlmRequirementTestResult) => void;
}

const getRtmId = (r: PlmRequirementRecord) => r.reqNo;

export function RtmTab({
  loading,
  totalCount,
  filteredRtm,
  rtmStats,
  busyKey,
  onOpenCreateRtm,
  onOpenEditRtm,
  onQuickResultChange,
}: RtmTabProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const handleActiveIdChange = useCallback(
    (id: string | null) => {
      if (!id) return;
      const found = filteredRtm.find((r) => r.reqNo === id);
      if (found) onOpenEditRtm(found);
    },
    [filteredRtm, onOpenEditRtm],
  );

  const columns = useMemo<readonly CollectionColumnOption<PlmRequirementRecord>[]>(
    () => [
      {
        key: 'reqNo',
        label: '需求编号',
        primary: true,
        locked: true,
        pinned: 'left',
        width: 136,
        minWidth: 116,
        maxWidth: 180,
        filter: true,
        filterValueGetter: (r) => r.reqNo,
        render: (r) => (
          <span className="plm-code rd-col-nowrap" data-plm-req-row={r.reqNo}>
            {r.reqNo}
          </span>
        ),
      },
      {
        key: 'material',
        label: '关联物料',
        width: 132,
        minWidth: 108,
        maxWidth: 180,
        filter: true,
        filterValueGetter: (r) => r.material || r.productId || '',
        render: (r) => (
          <span className="plm-muted rd-col-nowrap">{r.material || r.productId || '—'}</span>
        ),
      },
      {
        key: 'title',
        label: '需求规格',
        minWidth: 240,
        filter: true,
        filterValueGetter: (r) => [r.title, r.specTarget].filter(Boolean).join(' '),
        render: (r) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <strong className="rd-cell-clamp-2" title={r.title}>
              {r.title}
            </strong>
            {r.specTarget && <small className="plm-muted">{r.specTarget}</small>}
          </div>
        ),
      },
      {
        key: 'designRef',
        label: '设计交付',
        width: 148,
        minWidth: 116,
        maxWidth: 220,
        filter: true,
        filterValueGetter: (r) => r.designRef || '',
        render: (r) => <span className="plm-muted">{r.designRef || '—'}</span>,
      },
      {
        key: 'testCaseRef',
        label: '测试用例',
        width: 148,
        minWidth: 116,
        maxWidth: 220,
        filter: true,
        filterValueGetter: (r) => r.testCaseRef || '',
        render: (r) => <span className="plm-code">{r.testCaseRef || '—'}</span>,
      },
      {
        key: 'testResult',
        label: '验证结果',
        width: 136,
        minWidth: 120,
        maxWidth: 168,
        filter: true,
        filterValueGetter: (r) => TEST_RESULT_LABELS[r.testResult] ?? r.testResult,
        render: (r) => (
          <div onClick={(e) => e.stopPropagation()}>
            <RdSelect
              className="cs-select plm-select-compact"
              aria-label={`${r.reqNo} 验证结果`}
              disabled={busyKey === r.reqNo}
              value={r.testResult}
              onValueChange={(nextValue) =>
                onQuickResultChange(r, nextValue as PlmRequirementTestResult)
              }
              options={[
                { value: 'pending', label: '待验证' },
                { value: 'pass', label: '通过' },
                { value: 'fail', label: '不通过' },
              ]}
            />
          </div>
        ),
      },
    ],
    [busyKey, onQuickResultChange],
  );

  const emptyText =
    (totalCount ?? filteredRtm.length) === 0
      ? '暂无需求追踪记录，点击右上角「+ 新增需求条目」建立需求—设计—测试闭环'
      : '当前筛选条件下暂无匹配的需求追踪条目';

  return (
    <div data-plm-rtm-section="true" data-plm-table="rtm">
      <CollectionView<PlmRequirementRecord>
        label="需求追踪矩阵"
        items={filteredRtm}
        getItemId={getRtmId}
        columns={columns}
        searchable={false}
        tableEngine="grid"
        density="compact"
        exportable={{ fileName: 'rtm-requirements' }}
        onActiveIdChange={handleActiveIdChange}
        loading={loading && filteredRtm.length === 0}
        loadingMessage="正在加载需求追踪矩阵…"
        emptyTitle={emptyText}
        contextBar={
          <div className="plm-meta-line">
            <span>
              验证通过率 <strong>{rtmStats.passRate}%</strong>
            </span>
            <span>·</span>
            <span>通过 {rtmStats.passCount}</span>
            <span>·</span>
            <span>不通过 {rtmStats.failCount}</span>
            <span>·</span>
            <span>待验证 {rtmStats.pendingCount}</span>
          </div>
        }
        actions={
          <Button
            type="button"
            size="sm"
            data-plm-drawer-trigger="true"
            onClick={onOpenCreateRtm}
          >
            + 新增需求条目
          </Button>
        }
      />
    </div>
  );
}
