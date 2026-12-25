import React, { useLayoutEffect, useMemo } from 'react';
import {
  CollectionView,
  StatusPill,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionSortOption,
  type CollectionViewPreset,
  type StatusPillProps,
} from '@soundworkbench/workbench-kit';
import type { PlmEcn, PlmEcr } from '../../shared/plm/index.js';
import { deferPanel } from '../deferPanel';
import { TabList } from '../ui/TabList';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';

export { PlmEcnDetailContent, PlmNewEcnFormContent } from './PlmEcnDetailDrawers.js';

const EcnImpactPanel = deferPanel(() => import('../ecn-impact/index.js').then((m) => m.EcnImpactPanel));
const PlmEcrBoard = deferPanel(() => import('./PlmEcrBoard.js').then((m) => m.PlmEcrBoard));

export type PlmChangeSubTab = 'ecr' | 'ecn' | 'impact';

const ECN_VIEWS: readonly CollectionViewPreset<PlmEcn>[] = [
  { id: 'all', label: '全部变更' },
  { id: 'review', label: '评审中', matches: (e) => e.status === '评审中' },
  { id: 'sap', label: '待推 SAP', matches: (e) => e.status === '待推 SAP' },
  { id: 'effective', label: '已生效', matches: (e) => e.status === '已生效' },
];

const ECN_STATUS_OPTIONS = [
  { value: '评审中', label: '评审中' },
  { value: '待推 SAP', label: '待推 SAP' },
  { value: '已生效', label: '已生效' },
  { value: '草稿', label: '草稿' },
  { value: '已驳回', label: '已驳回' },
];

const ECN_FILTERS: readonly CollectionFilterDef<PlmEcn>[] = [
  {
    key: 'status',
    label: '变更状态',
    pinned: true,
    options: ECN_STATUS_OPTIONS,
    getValue: (e) => e.status,
  },
  {
    key: 'tool',
    label: '涉及工具',
    pinned: true,
    getValue: (e) => e.tool,
  },
  {
    key: 'closed',
    label: '闭环状态',
    pinned: false,
    options: [
      { value: 'verified', label: '已闭环核验' },
      { value: 'pending', label: '未闭环' },
    ],
    getValue: (e) => (e.closedVerifiedAt ? 'verified' : 'pending'),
  },
];

const ECN_SORT_OPTIONS: readonly CollectionSortOption<PlmEcn>[] = [
  { key: 'id', label: '变更单号', getValue: (e) => e.id },
  { key: 'status', label: '状态', getValue: (e) => e.status },
  { key: 'date', label: '发起日期', getValue: (e) => e.date },
];

function getEcnSearchText(e: PlmEcn): string {
  return [
    e.id,
    e.title,
    e.tool,
    e.feishuLink,
    e.sourceEcrNo,
    e.owner,
    ...e.changes.map((c) => c.sap),
  ]
    .filter(Boolean)
    .join(' ');
}

function getEcnStatusTone(status: PlmEcn['status']): StatusPillProps['tone'] {
  if (status === '已生效') return 'ok';
  if (status === '待推 SAP') return 'info';
  if (status === '已驳回') return 'danger';
  return 'warn';
}

export interface PlmEcnBoardProps {
  ecns: PlmEcn[];
  ecrs: PlmEcr[];
  subTab: PlmChangeSubTab;
  searchQuery: string;
  onSearchChange?: (q: string) => void;
  selectedEcnId: string | null;
  selectedEcrNo: string | null;
  loading?: boolean;
  autoNotifyEnabled?: boolean;
  canWrite?: boolean;
  onChangeSubTab: (next: PlmChangeSubTab) => void;
  onSelectEcn: (ecn: PlmEcn) => void;
  onOpenNewEcn: () => void;
  onSelectEcr: (ecr: PlmEcr) => void;
  onOpenNewEcr?: () => void;
  onOpenEcrNotify?: (ecr: PlmEcr) => void;
}

const ECN_PAGE_SIZE = 20;

export function PlmEcnBoard({
  ecns,
  ecrs,
  subTab,
  searchQuery,
  onSearchChange,
  selectedEcnId,
  selectedEcrNo,
  loading = false,
  autoNotifyEnabled = false,
  canWrite = false,
  onChangeSubTab,
  onSelectEcn,
  onSelectEcr,
  onOpenNewEcr,
  onOpenEcrNotify,
}: PlmEcnBoardProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const openEcrCount = useMemo(
    () =>
      ecrs.filter(
        (e) => e.status === 'evaluating' || e.status === 'approved' || e.status === 'draft',
      ).length,
    [ecrs],
  );

  const ecnColumns = useMemo<readonly CollectionColumnOption<PlmEcn>[]>(
    () => [
      {
        key: 'id',
        label: '变更单号',
        primary: true,
        locked: true,
        pinned: 'left',
        sortKey: 'id',
        width: 156,
        minWidth: 132,
        maxWidth: 220,
        filter: 'text',
        filterValueGetter: (ecn) => [ecn.id, ecn.sourceEcrNo].filter(Boolean).join(' '),
        render: (ecn) => (
          <span className="inline-flex flex-col items-start gap-1">
            <span className="plm-code" style={{ fontWeight: 600 }}>
              {ecn.id}
            </span>
            {ecn.sourceEcrNo && (
              <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
                来源 {ecn.sourceEcrNo}
              </span>
            )}
          </span>
        ),
      },
      {
        key: 'title',
        label: '变更主题与关联项目',
        minWidth: 240,
        filter: 'text',
        filterValueGetter: (ecn) => [ecn.title, ecn.feishuLink].filter(Boolean).join(' '),
        render: (ecn) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 500 }}>{ecn.title}</span>
              {ecn.closedVerifiedAt && <StatusPill tone="ok">批次闭环</StatusPill>}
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
              <span>{ecn.feishuLink}</span>
              <span>·</span>
              <span>变更 {ecn.changes.length} 项</span>
              <span>·</span>
              <span>影响 {ecn.impact.length} 条</span>
            </div>
          </div>
        ),
      },
      {
        key: 'status',
        label: '状态',
        sortKey: 'status',
        width: 104,
        minWidth: 88,
        maxWidth: 140,
        filter: 'text',
        filterValueGetter: (ecn) => ecn.status,
        render: (ecn) => <StatusPill tone={getEcnStatusTone(ecn.status)}>{ecn.status}</StatusPill>,
      },
      {
        key: 'steps',
        label: 'CCB 审批进度',
        width: 220,
        minWidth: 176,
        maxWidth: 320,
        filter: 'text',
        filterValueGetter: (ecn) => ecn.steps.map((s) => s.name).join(' '),
        render: (ecn) => {
          const ccbApproved = (ecn.ccbSignoffs ?? []).filter(
            (s) => s.decision === 'approved',
          ).length;
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 160 }}>
              <div className="plm-steps" aria-label="CCB 审批进度">
                {ecn.steps.map((step) => (
                  <div
                    key={step.name}
                    className={`plm-step ${
                      step.state === 'done'
                        ? 'is-done'
                        : step.state === 'doing'
                          ? 'is-doing'
                          : step.state === 'rejected'
                            ? 'is-rejected'
                            : ''
                    }`}
                  >
                    {step.name}
                  </div>
                ))}
              </div>
              {ecn.ccbSignoffs && ecn.ccbSignoffs.length > 0 && (
                <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
                  CCB 会签 {ccbApproved}/{ecn.ccbSignoffs.length}
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: 'tool',
        label: '涉及工具',
        width: 104,
        minWidth: 84,
        maxWidth: 148,
        filter: 'text',
        filterValueGetter: (ecn) => ecn.tool,
        render: (ecn) => <span className="plm-tool">{ecn.tool}</span>,
      },
      {
        key: 'sapSync',
        label: 'SAP 同步',
        width: 108,
        minWidth: 88,
        maxWidth: 156,
        filter: 'text',
        filterValueGetter: (ecn) => ecn.sapSync,
        render: (ecn) => (
          <span className="rd-col-nowrap" style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
            {ecn.sapSync}
          </span>
        ),
      },
      {
        key: 'date',
        label: '发起人 / 日期',
        align: 'right',
        sortKey: 'date',
        width: 148,
        minWidth: 124,
        maxWidth: 200,
        filter: 'date',
        filterValueGetter: (ecn) => ecn.date,
        render: (ecn) => (
          <span
            className="rd-col-nowrap"
            style={{ fontSize: 12, color: 'var(--sw-muted-text)', fontVariantNumeric: 'tabular-nums' }}
          >
            {ecn.owner} · {ecn.date}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <>
      <div style={{ marginBottom: 12 }}>
        <TabList className="sw-tabs" data-plm-change-subtab="true" aria-label="变更视图">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'ecr'}
            data-plm-subtab="ecr"
            data-state={subTab === 'ecr' ? 'active' : 'inactive'}
            onClick={() => onChangeSubTab('ecr')}
          >
            变更申请
            {openEcrCount > 0 && <span className="plm-facet-cnt">{openEcrCount}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'ecn'}
            data-plm-subtab="ecn"
            data-state={subTab === 'ecn' ? 'active' : 'inactive'}
            onClick={() => onChangeSubTab('ecn')}
          >
            变更执行
            {ecns.length > 0 && <span className="plm-facet-cnt">{ecns.length}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'impact'}
            data-plm-subtab="impact"
            data-state={subTab === 'impact' ? 'active' : 'inactive'}
            onClick={() => onChangeSubTab('impact')}
          >
            影响与替料
          </button>
        </TabList>
      </div>

      {subTab === 'impact' ? (
        <section className="cs-enter min-w-0" data-plm-panel="ecn">
          <div data-plm-ecn-impact-mount="true">
            <EcnImpactPanel />
          </div>
        </section>
      ) : (
        <div className="cs-enter" data-plm-panel="ecn">
          {subTab === 'ecr' ? (
            <PlmEcrBoard
              ecrs={ecrs}
              searchQuery={searchQuery}
              onSearchChange={onSearchChange}
              selectedEcrNo={selectedEcrNo}
              loading={loading}
              autoNotifyEnabled={autoNotifyEnabled}
              canWrite={canWrite}
              onSelectEcr={onSelectEcr}
              onOpenNewEcr={onOpenNewEcr}
              onOpenNotifyPreview={onOpenEcrNotify}
            />
          ) : (
            <div data-plm-ecn-filter="true" data-plm-ecn-board="true">
              <CollectionView<PlmEcn>
                label="变更单与 ECR"
                items={ecns}
                getItemId={(ecn) => ecn.id}
                views={ECN_VIEWS}
                savedViews={[]}
                searchable
                searchPlaceholder="搜索变更单号、ECR、主题或料号…"
                getSearchText={getEcnSearchText}
                search={onSearchChange ? searchQuery : undefined}
                defaultSearch={onSearchChange ? undefined : searchQuery}
                onSearchChange={onSearchChange}
                filters={ECN_FILTERS}
                sortOptions={ECN_SORT_OPTIONS}
                columns={ecnColumns}
                pageSize={ECN_PAGE_SIZE}
                density="compact"
                tableEngine="grid"
                exportable={{ fileName: '工程变更单ECN.csv' }}
                activeId={selectedEcnId}
                onActiveIdChange={(id) => {
                  if (!id) return;
                  const found = ecns.find((e) => e.id === id);
                  if (found) onSelectEcn(found);
                }}
                loading={loading && ecns.length === 0}
                loadingMessage="正在加载工程变更单…"
                emptyTitle="暂无工程变更单（ECN）"
                emptyDescription="点击右上角「+ 发起工程变更」或由 ECR 审批转化创建"
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}
