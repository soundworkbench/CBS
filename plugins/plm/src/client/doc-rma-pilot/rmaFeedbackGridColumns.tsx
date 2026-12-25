import React from 'react';
import type {
  CollectionColumnOption,
  CollectionFilterDef,
  CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import {
  RMA_ROOT_CAUSE_LABELS,
  RMA_SEVERITIES,
  RMA_SEVERITY_LABELS,
  RMA_STATUSES,
  RMA_STATUS_LABELS,
  type RmaFeedbackRecord,
  type RmaSeverity,
  type RmaStatus,
} from '../../shared/doc-rma-pilot/index';
import {
  BORDER_SUBTLE,
  formatShortDate,
  RMA_SEVERITY_DOT_COLOR,
  RMA_STATUS_DOT_COLOR,
  StatusDot,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './docRmaPilotStyles';

export const RMA_FILTERS: readonly CollectionFilterDef<RmaFeedbackRecord>[] = [
  {
    key: 'status',
    label: 'RMA 状态',
    pinned: true,
    options: RMA_STATUSES.map((s) => ({ value: s, label: RMA_STATUS_LABELS[s] })),
  },
  {
    key: 'severity',
    label: '严重等级',
    pinned: true,
    options: RMA_SEVERITIES.map((s) => ({ value: s, label: RMA_SEVERITY_LABELS[s] })),
  },
];

export function buildRmaFilterValues(
  statusFilter: RmaStatus | 'ALL',
  severityFilter: RmaSeverity | 'ALL',
): CollectionFilterValues {
  const next: Record<string, readonly string[]> = {};
  if (statusFilter !== 'ALL') next.status = [statusFilter];
  if (severityFilter !== 'ALL') next.severity = [severityFilter];
  return next;
}

export function buildRmaFeedbackColumns(
  showLinks: boolean,
  renderActions: (row: RmaFeedbackRecord) => React.ReactNode,
): readonly CollectionColumnOption<RmaFeedbackRecord>[] {
  const cols: CollectionColumnOption<RmaFeedbackRecord>[] = [
    {
      key: 'rma_code',
      label: 'RMA 编号 / 上报时间',
      primary: true,
      pinned: 'left',
      width: 176,
      minWidth: 148,
      filter: true,
      filterValueGetter: (row) => `${row.rma_code} ${formatShortDate(row.reported_at)}`,
      render: (row) => (
        <div style={{ lineHeight: 1.35, textAlign: 'left' }}>
          <span
            style={{
              color: TEXT_PRIMARY,
              fontFamily: 'ui-monospace, monospace',
              fontWeight: 600,
            }}
          >
            {row.rma_code}
          </span>
          <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>
            {formatShortDate(row.reported_at)}
          </div>
        </div>
      ),
    },
    {
      key: 'product_model',
      label: '整机与批次',
      width: 184,
      minWidth: 150,
      filter: true,
      filterValueGetter: (row) => `${row.product_model} ${row.product_sap_code} ${row.batch_code || ''}`,
      render: (row) => (
        <div style={{ lineHeight: 1.35 }}>
          <div style={{ fontWeight: 500 }}>{row.product_model}</div>
          <div style={{ fontSize: 12, color: TEXT_MUTED, fontFamily: 'ui-monospace, monospace' }}>
            SAP {row.product_sap_code}
            {row.batch_code ? ` · ${row.batch_code}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'failure_symptom',
      label: '故障现象与根因',
      minWidth: 220,
      filter: true,
      filterValueGetter: (row) =>
        `${row.failure_symptom} ${RMA_ROOT_CAUSE_LABELS[row.root_cause_category]} ${row.owner_name}`,
      render: (row) => (
        <div style={{ lineHeight: 1.35 }}>
          <div>{row.failure_symptom}</div>
          <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginTop: 2 }}>
            根因：{RMA_ROOT_CAUSE_LABELS[row.root_cause_category]} · 责任：{row.owner_name}
          </div>
        </div>
      ),
    },
    {
      key: 'severity_status',
      label: '等级 / 状态',
      width: 140,
      minWidth: 120,
      filter: true,
      filterValueGetter: (row) => `${RMA_SEVERITY_LABELS[row.severity]} ${RMA_STATUS_LABELS[row.status]}`,
      render: (row) => (
        <div style={{ lineHeight: 1.35 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
            <StatusDot color={RMA_SEVERITY_DOT_COLOR[row.severity]} />
            <span>{RMA_SEVERITY_LABELS[row.severity]}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: TEXT_SECONDARY }}>
            <StatusDot color={RMA_STATUS_DOT_COLOR[row.status]} />
            <span>{RMA_STATUS_LABELS[row.status]}</span>
          </div>
        </div>
      ),
    },
  ];

  if (showLinks) {
    cols.push({
      key: 'links',
      label: '研发闭环关联',
      width: 164,
      minWidth: 140,
      filter: true,
      filterValueGetter: (row) =>
        `${row.linked_issue_id ? `#${row.linked_issue_id}` : '未转研发问题'} ${row.linked_ecr_id ? `ECR #${row.linked_ecr_id}` : ''}`,
      render: (row) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {row.linked_issue_id ? (
            <span
              data-testid={`rma-linked-issue-${row.id}`}
              style={{
                fontSize: 12,
                padding: '2px 7px',
                borderRadius: 6,
                border: BORDER_SUBTLE,
                backgroundColor: 'var(--accent)',
                color: 'var(--primary)',
                width: 'fit-content',
              }}
            >
              已转研发问题 #{row.linked_issue_id}
            </span>
          ) : (
            <span style={{ fontSize: 12, color: TEXT_MUTED }}>未转研发问题</span>
          )}
          {row.linked_ecr_id && (
            <span
              data-testid={`rma-linked-ecr-${row.id}`}
              style={{
                fontSize: 12,
                padding: '2px 7px',
                borderRadius: 6,
                border: BORDER_SUBTLE,
                backgroundColor: 'var(--accent)',
                color: RMA_STATUS_DOT_COLOR.action_assigned,
                width: 'fit-content',
              }}
            >
              已关联 ECR #{row.linked_ecr_id}
            </span>
          )}
        </div>
      ),
    });
  }

  cols.push({
    key: 'actions',
    label: '操作',
    align: 'right',
    width: 190,
    minWidth: 168,
    render: renderActions,
  });

  return cols;
}
