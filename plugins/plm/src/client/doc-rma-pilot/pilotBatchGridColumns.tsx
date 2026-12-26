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
];

export function buildPilotBatchFilterValues(
  phaseFilter: PilotPhase | 'ALL',
  statusFilter: PilotBatchStatus | 'ALL',
): CollectionFilterValues {
  const next: Record<string, readonly string[]> = {};
  if (phaseFilter !== 'ALL') next.phase = [phaseFilter];
  if (statusFilter !== 'ALL') next.status = [statusFilter];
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
              分 {row.run_count} 次 · {row.remaining_qty ? `差 ${row.remaining_qty} 台` : '已齐套'}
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

  cols.push({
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
  });

  return cols;
}
