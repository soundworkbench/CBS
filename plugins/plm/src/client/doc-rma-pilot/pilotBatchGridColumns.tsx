import React from 'react';
import type {
  CollectionColumnOption,
  CollectionFilterDef,
  CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import {
  PILOT_BATCH_STATUSES,
  PILOT_BATCH_STATUS_LABELS,
  PILOT_PHASE_LABELS,
  PILOT_PHASES,
  type PilotBatchRecord,
  type PilotBatchStatus,
  type PilotPhase,
} from '../../shared/doc-rma-pilot/index';
import {
  PILOT_STATUS_DOT_COLOR,
  StatusDot,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './docRmaPilotStyles';

export type PilotShortageStatus = NonNullable<PilotBatchRecord['shortage_status']>;

export const PILOT_SHORTAGE_STATUSES: readonly PilotShortageStatus[] = [
  'blocking_shortage',
  'partial_shortage',
  'kitted',
];

export const PILOT_SHORTAGE_STATUS_LABELS: Record<PilotShortageStatus, string> = {
  blocking_shortage: '缺料阻塞',
  partial_shortage: '部分缺料',
  kitted: '已齐套',
};

export const PILOT_FILTERS: readonly CollectionFilterDef<PilotBatchRecord>[] = [
  {
    key: 'phase',
    label: '试制阶段',
    pinned: true,
    options: PILOT_PHASES.map((p) => ({ value: p, label: PILOT_PHASE_LABELS[p] })),
  },
  {
    key: 'status',
    label: '试制状态',
    pinned: true,
    options: PILOT_BATCH_STATUSES.map((s) => ({ value: s, label: PILOT_BATCH_STATUS_LABELS[s] })),
  },
  {
    key: 'shortage_status',
    label: '齐套状态',
    pinned: true,
    options: PILOT_SHORTAGE_STATUSES.map((s) => ({ value: s, label: PILOT_SHORTAGE_STATUS_LABELS[s] })),
  },
];

export function buildPilotBatchFilterValues(
  phaseFilter: PilotPhase | 'ALL',
  statusFilter: PilotBatchStatus | 'ALL',
  shortageStatusFilter: PilotShortageStatus | 'ALL' = 'ALL',
): CollectionFilterValues {
  const next: Record<string, readonly string[]> = {};
  if (phaseFilter !== 'ALL') next.phase = [phaseFilter];
  if (statusFilter !== 'ALL') next.status = [statusFilter];
  if (shortageStatusFilter !== 'ALL') next.shortage_status = [shortageStatusFilter];
  return next;
}

export function buildPilotBatchColumns(
  showBaseline: boolean,
): readonly CollectionColumnOption<PilotBatchRecord>[] {
  const cols: CollectionColumnOption<PilotBatchRecord>[] = [
    {
      key: 'batch_code',
      label: '批次号 / 阶段',
      primary: true,
      pinned: 'left',
      width: 176,
      minWidth: 148,
      filter: true,
      filterValueGetter: (row) => `${row.batch_code} ${PILOT_PHASE_LABELS[row.phase]}`,
      render: (row) => (
        <div style={{ lineHeight: 1.35, textAlign: 'left' }}>
          <span
            style={{
              color: TEXT_PRIMARY,
              fontFamily: 'ui-monospace, monospace',
              fontWeight: 600,
            }}
          >
            {row.batch_code}
          </span>
          <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>{PILOT_PHASE_LABELS[row.phase]}</div>
        </div>
      ),
    },
    {
      key: 'product_sap_code',
      label: '产品 SAP 料号',
      width: 184,
      minWidth: 150,
      filter: true,
      filterValueGetter: (row) => `${row.product_sap_code} ${row.project_name || ''}`,
      render: (row) => (
        <div style={{ lineHeight: 1.35 }}>
          <div style={{ fontFamily: 'ui-monospace, monospace' }}>{row.product_sap_code}</div>
          {(row.project_name || row.project_id) && (
            <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>
              {row.project_name || `#${row.project_id}`}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'qty',
      label: '计划 / 实制 / 通过',
      width: 144,
      minWidth: 124,
      render: (row) => (
        <div style={{ fontVariantNumeric: 'tabular-nums', lineHeight: 1.35 }}>
          {row.planned_qty} / {row.built_qty} / <strong>{row.passed_qty}</strong>
          {row.run_count > 0 && (
            <div style={{ fontSize: 12, color: row.remaining_qty ? TEXT_MUTED : PILOT_STATUS_DOT_COLOR.passed }}>
              分 {row.run_count} 次 · {row.remaining_qty ? `差 ${row.remaining_qty} 台` : '已投满'}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'first_pass_yield',
      label: '一次直通率',
      width: 112,
      minWidth: 96,
      filter: true,
      filterValueGetter: (row) => row.first_pass_yield,
      render: (row) => (
        <strong
          style={{
            fontVariantNumeric: 'tabular-nums',
            color:
              row.first_pass_yield >= 95
                ? PILOT_STATUS_DOT_COLOR.passed
                : row.first_pass_yield >= 85
                  ? PILOT_STATUS_DOT_COLOR.testing
                  : PILOT_STATUS_DOT_COLOR.hold,
          }}
        >
          {row.first_pass_yield.toFixed(1)}%
        </strong>
      ),
    },
  ];

  if (showBaseline) {
    cols.push({
      key: 'baseline',
      label: '软硬件基线',
      minWidth: 180,
      filter: true,
      filterValueGetter: (row) =>
        [row.hw_rev, row.fw_version, row.image_version, row.mech_rev, row.production_order_code]
          .filter(Boolean)
          .join(' '),
      render: (row) => (
        <div style={{ lineHeight: 1.35 }}>
          <div style={{ fontSize: 12 }}>HW: {row.hw_rev || '—'}</div>
          <div style={{ fontSize: 12, color: TEXT_MUTED }}>FW: {row.fw_version || '—'}</div>
          {row.image_version && <div style={{ fontSize: 12, color: TEXT_MUTED }}>镜像: {row.image_version}</div>}
          {row.mech_rev && <div style={{ fontSize: 12, color: TEXT_MUTED }}>结构: {row.mech_rev}</div>}
          {row.production_order_code && (
            <div style={{ fontSize: 12, color: TEXT_MUTED, fontFamily: 'ui-monospace, monospace' }}>
              工单: {row.production_order_code}
            </div>
          )}
        </div>
      ),
    });
  }

  cols.push(
    {
      key: 'shortage_status',
      label: '物料齐套',
      width: 148,
      minWidth: 128,
      filter: true,
      filterValueGetter: (row) => {
        if (row.voided_at) return '已作废';
        const status = row.shortage_status ?? 'kitted';
        return PILOT_SHORTAGE_STATUS_LABELS[status];
      },
      render: (row) => {
        if (row.voided_at) {
          return <span style={{ color: TEXT_MUTED }}>—</span>;
        }
        const status = row.shortage_status ?? 'kitted';
        const overdue = row.overdue_shortage_count ?? 0;
        const count = row.shortage_count ?? 0;
        if (status === 'blocking_shortage') {
          return (
            <div style={{ lineHeight: 1.35, fontVariantNumeric: 'tabular-nums' }}>
              <span style={{ color: 'var(--destructive)', fontWeight: 600 }}>
                {overdue > 0 ? `缺料阻塞·逾期${overdue}` : `缺料阻塞·${row.blocking_shortage_count ?? Math.max(1, count)}项`}
              </span>
              {typeof row.kitable_qty === 'number' && (
                <div style={{ fontSize: 12, color: TEXT_MUTED }}>
                  可齐套 {row.kitable_qty}/{row.planned_qty} 台
                </div>
              )}
            </div>
          );
        }
        if (status === 'partial_shortage') {
          return (
            <div style={{ lineHeight: 1.35, fontVariantNumeric: 'tabular-nums' }}>
              <span style={{ color: TEXT_PRIMARY, fontWeight: 500 }}>
                部分缺料·{Math.max(1, count)}项
              </span>
              {typeof row.kitable_qty === 'number' && (
                <div style={{ fontSize: 12, color: TEXT_MUTED }}>
                  可齐套 {row.kitable_qty}/{row.planned_qty} 台
                </div>
              )}
            </div>
          );
        }
        return <span style={{ color: TEXT_MUTED }}>已齐套</span>;
      },
    },
    {
      key: 'latest_eta_date',
      label: '最晚预计到料',
      width: 132,
      minWidth: 116,
      filter: true,
      filterValueGetter: (row) => row.latest_eta_date ?? '',
      render: (row) => {
        if (row.voided_at || !row.latest_eta_date) {
          return <span style={{ color: TEXT_MUTED }}>—</span>;
        }
        const isOverdue = (row.overdue_shortage_count ?? 0) > 0;
        return (
          <div style={{ lineHeight: 1.35, fontVariantNumeric: 'tabular-nums' }}>
            <span style={{ color: isOverdue ? 'var(--destructive)' : TEXT_PRIMARY, fontWeight: isOverdue ? 600 : 400 }}>
              {row.latest_eta_date}
            </span>
            {isOverdue && (
              <div style={{ fontSize: 12, color: 'var(--destructive)' }}>
                逾期 {row.overdue_shortage_count} 项
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'status',
      label: '状态 / 责任角色',
      width: 156,
      minWidth: 132,
      filter: true,
      filterValueGetter: (row) => `${row.voided_at ? '已作废' : PILOT_BATCH_STATUS_LABELS[row.status]} ${row.owner_name}`,
      render: (row) => (
        <div style={{ lineHeight: 1.35 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {!row.voided_at && <StatusDot color={PILOT_STATUS_DOT_COLOR[row.status]} />}
            <span>{row.voided_at ? '已作废' : PILOT_BATCH_STATUS_LABELS[row.status]}</span>
          </div>
          <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>{row.owner_name}</div>
        </div>
      ),
    },
  );

  return cols;
}
