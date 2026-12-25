import React, { useCallback, useLayoutEffect, useMemo } from 'react';
import {
  Button,
  CollectionView,
  StatusPill,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionSortOption,
  type CollectionViewPreset,
  type RecordCardProps,
  type StageKanbanBoardProps,
  type StageKanbanColumn,
} from '@soundworkbench/workbench-kit';
import type { PlmEcr } from '../../shared/plm/index.js';
import { useDictionary } from '../admin-config/runtime';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { EcrCreateButton } from './EcrCreateButton';
import { ECR_STATUS_META } from './ecrPresentation';

export * from './PlmNewEcrForm';
export * from './PlmEcrDetail';
export { PlmEcrNotifyPreviewDrawer } from './PlmEcrNotifyDrawer.js';

const ECR_VIEWS: readonly CollectionViewPreset<PlmEcr>[] = [
  { id: 'apply', label: '变更申请' },
  {
    id: 'approve',
    label: '变更审批',
    matches: (e) => e.status === 'in_review' || e.status === 'evaluating',
  },
  {
    id: 'notify',
    label: '变更通知',
    matches: (e) => e.status === 'approved_pending_notify' || e.status === 'notified_archived',
  },
];

const ECR_STATUS_OPTIONS = [
  { value: 'draft', label: '草稿' },
  { value: 'in_review', label: '会签评审中' },
  { value: 'approved_pending_notify', label: '通过待通告' },
  { value: 'notified_archived', label: '已通告归档' },
  { value: 'rejected', label: '不予变更' },
  { value: 'evaluating', label: '影响评估中' },
  { value: 'approved', label: '评估通过' },
  { value: 'converted', label: '已转 ECN' },
];

const CERT_FILTER_OPTIONS = [
  { value: 'yes', label: '涉及认证变更' },
  { value: 'no', label: '不涉及认证' },
];

const NOTIFY_FILTER_OPTIONS = [
  { value: 'unnotified', label: '待通知' },
  { value: 'notified', label: '已通知' },
];

const ECR_FILTERS: readonly CollectionFilterDef<PlmEcr>[] = [
  {
    key: 'status',
    label: '评审状态',
    pinned: true,
    options: ECR_STATUS_OPTIONS,
    getValue: (e) => e.status,
  },
  {
    key: 'cert',
    label: '涉及认证',
    pinned: true,
    options: CERT_FILTER_OPTIONS,
    getValue: (e) => (e.involvesCertification ? 'yes' : 'no'),
  },
  {
    key: 'notify',
    label: '通知状态',
    pinned: true,
    options: NOTIFY_FILTER_OPTIONS,
    getValue: (e) => e.notifyStatus ?? 'unnotified',
  },
];

const ECR_SORT_OPTIONS: readonly CollectionSortOption<PlmEcr>[] = [
  { key: 'applyDate', label: '申请日期', getValue: (e) => e.applyDate || e.createdAt.slice(0, 10) },
  { key: 'ecrNo', label: '变更单号', getValue: (e) => e.originalEcrNo ?? e.ecrNo },
  { key: 'status', label: '状态', getValue: (e) => ECR_STATUS_META[e.status]?.label ?? e.status },
];

const ECR_DISPLAY_MODES = ['list', 'board'] as const;

const ECR_KANBAN_COLUMNS: readonly StageKanbanColumn[] = [
  { id: 'draft', title: '草稿', tone: 'neutral', emptyText: '暂无草稿' },
  { id: 'in_review', title: '会签中', tone: 'warn', emptyText: '暂无会签中变更' },
  { id: 'pending_notify', title: '待通告', tone: 'info', emptyText: '暂无待通告变更' },
  { id: 'archived', title: '已归档', tone: 'ok', emptyText: '暂无已归档变更' },
  { id: 'rejected', title: '不予变更', tone: 'danger', emptyText: '暂无驳回记录' },
];

function getEcrKanbanColumnId(ecr: PlmEcr): string {
  switch (ecr.status) {
    case 'draft':
      return 'draft';
    case 'in_review':
    case 'evaluating':
      return 'in_review';
    case 'approved_pending_notify':
    case 'approved':
      return 'pending_notify';
    case 'notified_archived':
    case 'converted':
      return 'archived';
    case 'rejected':
      return 'rejected';
    default:
      return 'draft';
  }
}

const ECR_KANBAN_BOARD: Omit<
  StageKanbanBoardProps<PlmEcr>,
  'items' | 'getItemId' | 'getCardProps' | 'selectedId' | 'onSelectItem'
> = {
  columns: ECR_KANBAN_COLUMNS,
  getColumnId: getEcrKanbanColumnId,
};

function getReviewProgress(ecr: PlmEcr): {
  approved: number;
  total: number;
  pct: number;
  pendingLabel: string;
} {
  const nodes = ecr.reviewNodes ?? [];
  if (nodes.length === 0) {
    if (ecr.status === 'notified_archived' || ecr.status === 'approved' || ecr.status === 'converted') {
      return { approved: 1, total: 1, pct: 100, pendingLabel: '已完成' };
    }
    if (ecr.status === 'rejected') {
      return { approved: 0, total: 1, pct: 0, pendingLabel: '不予变更' };
    }
    return { approved: 0, total: 1, pct: 0, pendingLabel: '待评估' };
  }
  const approved = nodes.filter((n) => n.status === 'approved').length;
  const pending = nodes.find((n) => n.status === 'pending');
  const rejected = nodes.find((n) => n.status === 'rejected');
  const pct = Math.round((approved / nodes.length) * 100);
  const pendingLabel = rejected
    ? `已驳回(${rejected.assigneeName})`
    : pending
      ? `待${pending.assigneeName}`
      : '已全签';
  return { approved, total: nodes.length, pct, pendingLabel };
}

function getEcrSearchText(e: PlmEcr): string {
  return [
    e.ecrNo,
    e.originalEcrNo,
    e.title,
    e.productModel,
    e.projectName,
    e.reasonType,
    e.applicant,
    ...e.targetMaterials,
    e.convertedEcnNo,
    e.beforeChangeDesc,
    e.afterChangePlan,
  ]
    .filter(Boolean)
    .join(' ');
}

// ==================== ECR List Board ====================

export interface PlmEcrBoardProps {
  ecrs: PlmEcr[];
  searchQuery: string;
  onSearchChange?: (q: string) => void;
  selectedEcrNo: string | null;
  loading?: boolean;
  autoNotifyEnabled?: boolean;
  canWrite?: boolean;
  onSelectEcr: (ecr: PlmEcr) => void;
  onOpenNewEcr?: () => void;
  /** True when host top bar already provides the create CTA, preventing duplicate buttons. */
  hasExternalCreateAction?: boolean;
  onOpenNotifyPreview?: (ecr: PlmEcr) => void;
}

const PAGE_SIZE = 10;

export function PlmEcrBoard({
  ecrs,
  searchQuery,
  onSearchChange,
  selectedEcrNo,
  loading = false,
  autoNotifyEnabled = false,
  canWrite = false,
  onSelectEcr,
  onOpenNewEcr,
  hasExternalCreateAction = false,
  onOpenNotifyPreview,
}: PlmEcrBoardProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const scopes = useDictionary('change_scope');

  const columns = useMemo<readonly CollectionColumnOption<PlmEcr>[]>(
    () => [
      {
        key: 'ecrNo',
        label: '变更单号',
        primary: true,
        locked: true,
        pinned: 'left',
        sortKey: 'ecrNo',
        width: 148,
        minWidth: 120,
        maxWidth: 200,
        filter: 'text',
        filterValueGetter: (ecr) => ecr.originalEcrNo ?? ecr.ecrNo,
        render: (ecr) => (
          <span className="inline-flex flex-col items-start gap-1">
            <span className="plm-code" style={{ fontWeight: 600 }}>
              {ecr.originalEcrNo ?? ecr.ecrNo}
            </span>
            {ecr.isHistoricalImport && <StatusPill tone="quiet">历史导入</StatusPill>}
          </span>
        ),
      },
      {
        key: 'summary',
        label: '变更概要与关联产品',
        minWidth: 240,
        filter: 'text',
        filterValueGetter: (ecr) =>
          [ecr.title, ecr.productModel, ecr.applicant, ...ecr.targetMaterials].filter(Boolean).join(' '),
        render: (ecr) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
            <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {ecr.title}
              {ecr.changeScope && <small> · {scopes.label(ecr.changeScope)}</small>}
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                flexWrap: 'wrap',
                fontSize: 12,
                color: 'var(--sw-muted-text)',
              }}
            >
              {ecr.productModel && <span>型号 {ecr.productModel}</span>}
              {ecr.targetMaterials.slice(0, 3).map((sap) => (
                <span key={sap} className="cs-rel-chip plm-code">
                  {sap}
                </span>
              ))}
              {ecr.targetMaterials.length > 3 && <span>+{ecr.targetMaterials.length - 3}</span>}
              <span>申请人：{ecr.applicant || '—'}</span>
            </div>
          </div>
        ),
      },
      {
        key: 'status',
        label: '状态',
        sortKey: 'status',
        width: 112,
        minWidth: 96,
        maxWidth: 150,
        filter: 'text',
        filterValueGetter: (ecr) => (ECR_STATUS_META[ecr.status] ?? ECR_STATUS_META.draft).label,
        render: (ecr) => {
          const st = ECR_STATUS_META[ecr.status] ?? ECR_STATUS_META.draft;
          return <StatusPill tone={st.tone}>{st.label}</StatusPill>;
        },
      },
      {
        key: 'progress',
        label: '会签进度',
        width: 156,
        minWidth: 136,
        maxWidth: 220,
        filter: 'number',
        filterValueGetter: (ecr) => getReviewProgress(ecr).pct,
        render: (ecr) => {
          const prog = getReviewProgress(ecr);
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 124 }}>
              <div style={{ fontSize: 12, color: 'var(--sw-text)' }}>
                {prog.approved}/{prog.total} · {prog.pendingLabel}
              </div>
              <div
                style={{
                  height: 6,
                  width: '100%',
                  borderRadius: 999,
                  background: 'var(--sw-muted-surface)',
                  border: '1px solid var(--sw-border)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${prog.pct}%`,
                    background: 'var(--sw-accent)',
                    borderRadius: 999,
                  }}
                />
              </div>
            </div>
          );
        },
      },
      {
        key: 'cert',
        label: '涉及认证',
        align: 'center',
        width: 96,
        minWidth: 84,
        maxWidth: 128,
        filter: 'text',
        filterValueGetter: (ecr) => (ecr.involvesCertification ? '涉及认证' : '否'),
        render: (ecr) =>
          ecr.involvesCertification ? (
            <StatusPill tone="danger">涉及认证</StatusPill>
          ) : (
            <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>否</span>
          ),
      },
      {
        key: 'notify',
        label: '通知状态',
        align: 'center',
        width: 92,
        minWidth: 84,
        maxWidth: 124,
        filter: 'text',
        filterValueGetter: (ecr) => ((ecr.notifyStatus ?? 'unnotified') === 'notified' ? '已通知' : '待通知'),
        render: (ecr) => {
          const isNotified = (ecr.notifyStatus ?? 'unnotified') === 'notified';
          return (
            <StatusPill tone={isNotified ? 'ok' : 'warn'}>
              {isNotified ? '已通知' : '待通知'}
            </StatusPill>
          );
        },
      },
      {
        key: 'applyDate',
        label: '申请日期',
        align: 'right',
        sortKey: 'applyDate',
        width: 108,
        minWidth: 96,
        maxWidth: 140,
        filter: 'date',
        filterValueGetter: (ecr) => ecr.applyDate || ecr.createdAt.slice(0, 10),
        render: (ecr) => (
          <span
            className="rd-col-nowrap"
            style={{ fontSize: 12, color: 'var(--sw-muted-text)', fontVariantNumeric: 'tabular-nums' }}
          >
            {ecr.applyDate || ecr.createdAt.slice(0, 10)}
          </span>
        ),
      },
      {
        key: 'actions',
        label: '操作',
        align: 'right',
        width: 168,
        minWidth: 150,
        maxWidth: 220,
        render: (ecr) => (
          <div
            style={{ display: 'inline-flex', gap: 6, flexWrap: 'nowrap', justifyContent: 'flex-end' }}
            onClick={(e) => e.stopPropagation()}
          >
            <Button
              variant="outline"
              size="sm"
              data-plm-drawer-trigger="true"
              data-plm-ecr-open-detail={ecr.ecrNo}
              onClick={() => onSelectEcr(ecr)}
            >
              {canWrite && ecr.status === 'draft' && !ecr.isHistoricalImport ? '编辑草稿' : '会签详情'}
            </Button>
            {onOpenNotifyPreview && (
              <Button
                variant="outline"
                size="sm"
                data-plm-drawer-trigger="true"
                data-plm-ecr-open-notify={ecr.ecrNo}
                onClick={() => onOpenNotifyPreview(ecr)}
              >
                通告预览
              </Button>
            )}
          </div>
        ),
      },
    ],
    [scopes, canWrite, onSelectEcr, onOpenNotifyPreview],
  );

  const getCardProps = useCallback(
    (ecr: PlmEcr): Omit<RecordCardProps, 'selected' | 'onClick'> => {
      const st = ECR_STATUS_META[ecr.status] ?? ECR_STATUS_META.draft;
      const prog = getReviewProgress(ecr);
      const isNotified = (ecr.notifyStatus ?? 'unnotified') === 'notified';
      const fields: NonNullable<RecordCardProps['fields']> = [
        ...(ecr.productModel ? [{ label: '产品型号', value: ecr.productModel, mono: true }] : []),
        { label: '申请人', value: ecr.applicant || '—' },
        { label: '会签进度', value: `${prog.approved}/${prog.total} · ${prog.pendingLabel}` },
        { label: '申请日期', value: ecr.applyDate || ecr.createdAt.slice(0, 10), mono: true },
        { label: '通知状态', value: isNotified ? '已通知' : '待通知' },
      ];
      return {
        code: ecr.originalEcrNo ?? ecr.ecrNo,
        title: ecr.title,
        subtitle: ecr.changeScope ? scopes.label(ecr.changeScope) : undefined,
        status: { label: st.label, tone: st.tone },
        alerts: ecr.involvesCertification ? [{ label: '涉及认证', tone: 'danger' }] : undefined,
        fields,
        tags: ecr.targetMaterials.slice(0, 3),
        actions: (
          <div style={{ display: 'inline-flex', gap: 6 }}>
            <Button
              variant="outline"
              size="sm"
              data-plm-drawer-trigger="true"
              data-plm-ecr-open-detail={ecr.ecrNo}
              onClick={() => onSelectEcr(ecr)}
            >
              {canWrite && ecr.status === 'draft' && !ecr.isHistoricalImport ? '编辑草稿' : '会签详情'}
            </Button>
            {onOpenNotifyPreview && (
              <Button
                variant="outline"
                size="sm"
                data-plm-drawer-trigger="true"
                data-plm-ecr-open-notify={ecr.ecrNo}
                onClick={() => onOpenNotifyPreview(ecr)}
              >
                通告预览
              </Button>
            )}
          </div>
        ),
      };
    },
    [scopes, canWrite, onSelectEcr, onOpenNotifyPreview],
  );

  return (
    <div data-plm-ecr-board="true">
      <CollectionView<PlmEcr>
        label="变更申请"
        items={ecrs}
        getItemId={(ecr) => ecr.ecrNo}
        views={ECR_VIEWS}
        savedViews={[]}
        modes={ECR_DISPLAY_MODES}
        defaultDisplayMode="list"
        board={ECR_KANBAN_BOARD}
        getCardProps={getCardProps}
        searchable
        searchPlaceholder="搜索变更单号 / 标题 / 产品型号 / 料号…"
        getSearchText={getEcrSearchText}
        search={onSearchChange ? searchQuery : undefined}
        defaultSearch={onSearchChange ? undefined : searchQuery}
        onSearchChange={onSearchChange}
        filters={ECR_FILTERS}
        sortOptions={ECR_SORT_OPTIONS}
        columns={columns}
        pageSize={PAGE_SIZE}
        density="compact"
        tableEngine="grid"
        exportable={{ fileName: '设计变更申请ECR.csv' }}
        activeId={selectedEcrNo}
        onActiveIdChange={(id) => {
          if (!id) return;
          const found = ecrs.find((e) => e.ecrNo === id);
          if (found) onSelectEcr(found);
        }}
        loading={loading && ecrs.length === 0}
        loadingMessage="正在加载设计变更评审单（JL-QA-005 V1.5）…"
        emptyTitle="暂无设计变更申请"
        emptyDescription={
          canWrite
            ? '点击右上角「+ 发起变更申请」创建《设计变更评审单 (JL-QA-005 V1.5)》'
            : undefined
        }
        actions={
          <>
            <span data-plm-auto-notify-badge="true">
              <StatusPill tone={autoNotifyEnabled ? 'ok' : 'warn'}>
                {autoNotifyEnabled ? '自动发信：已开启' : '自动发信：已关闭'}
              </StatusPill>
            </span>
            {onOpenNewEcr && !hasExternalCreateAction && (
              <EcrCreateButton canWrite={canWrite} onOpen={onOpenNewEcr} />
            )}
          </>
        }
      />
    </div>
  );
}
