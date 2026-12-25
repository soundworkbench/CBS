import type {
  CollectionColumnOption,
  CollectionFilterDef,
  CollectionSort,
  CollectionSortOption,
} from '@soundworkbench/workbench-kit';
import { StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { ChevronDown, ChevronRight } from 'lucide-react';
import React from 'react';
import {
  IPD_RISK_LEVELS,
  IPD_RISK_LEVEL_LABELS,
  IPD_RISK_STATUSES,
  IPD_RISK_STATUS_LABELS,
  type IpdRiskLevel,
  type IpdRiskRecord,
  type IpdRiskStatus,
} from '../../shared/ipd-ops/index';
import { personName } from '../../shared/ipd-ops/person';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import {
  groupItems,
  groupItemsByOwner,
  type ListGroup,
  type ListGroupBy,
} from '../ui/listGrouping';

export type RiskViewScope = 'all' | 'open' | 'high' | 'triggered' | 'board';

const RISK_LEVEL_TONE = { high: 'danger', medium: 'warn', low: 'quiet' } as const;
const RISK_STATUS_TONE: Record<IpdRiskStatus, 'danger' | 'warn' | 'info' | 'ok'> = {
  triggered: 'danger',
  mitigating: 'info',
  monitoring: 'warn',
  closed: 'ok',
};
const RISK_LEVEL_RANK: Record<IpdRiskLevel, number> = { high: 0, medium: 1, low: 2 };
const RISK_STATUS_RANK: Record<IpdRiskStatus, number> = {
  triggered: 0,
  mitigating: 1,
  monitoring: 2,
  closed: 3,
};

export const DEFAULT_RISK_VISIBLE_COLUMNS = [
  'title',
  'project',
  'riskLevel',
  'riskType',
  'mitigationPlan',
  'owner',
  'dueDate',
  'status',
  'taskAction',
] as const;

export const RISK_SORT_OPTIONS: readonly CollectionSortOption<IpdRiskRecord>[] = [
  { key: 'riskLevel', label: '风险等级' },
  { key: 'dueDate', label: '截止日期' },
  { key: 'status', label: '状态' },
  { key: 'title', label: '风险标题' },
];

export function compareRisks(a: IpdRiskRecord, b: IpdRiskRecord, sort: CollectionSort): number {
  const sign = sort.direction === 'asc' ? 1 : -1;
  if (sort.key === 'riskLevel') return sign * (RISK_LEVEL_RANK[a.riskLevel] - RISK_LEVEL_RANK[b.riskLevel]);
  if (sort.key === 'status') return sign * (RISK_STATUS_RANK[a.status] - RISK_STATUS_RANK[b.status]);
  if (sort.key === 'dueDate') {
    if (!a.dueDate || !b.dueDate) return Number(!a.dueDate) - Number(!b.dueDate);
    return sign * a.dueDate.localeCompare(b.dueDate, 'zh-CN', { numeric: true });
  }
  return sort.key === 'title' ? sign * a.title.localeCompare(b.title, 'zh-CN', { numeric: true }) : 0;
}

export function matchesRiskViewScope(item: IpdRiskRecord, scope: RiskViewScope): boolean {
  if (scope === 'open') return item.status !== 'closed';
  if (scope === 'high') return item.riskLevel === 'high' && item.status !== 'closed';
  return scope === 'triggered' ? item.status === 'triggered' : true;
}

const stopClick = (event: React.MouseEvent) => event.stopPropagation();

export const projectLabelFor = (projectId: string | null | undefined, map: ReadonlyMap<string, string>) =>
  formatProjectDisplayName(projectId, projectId ? map.get(projectId) : undefined);

export function buildRiskCollectionFilters({
  scopedBaseItems,
  projectId,
  projectFacetOptions,
}: {
  scopedBaseItems: readonly IpdRiskRecord[];
  projectId?: string;
  projectFacetOptions: ReadonlyArray<{ value: string; label: string; count: number }>;
}): CollectionFilterDef<IpdRiskRecord>[] {
  const defs: CollectionFilterDef<IpdRiskRecord>[] = [
    {
      key: 'level',
      label: '风险等级',
      pinned: true,
      options: IPD_RISK_LEVELS.map((value) => ({
        value,
        label: IPD_RISK_LEVEL_LABELS[value],
        count: scopedBaseItems.filter((r) => r.riskLevel === value).length,
      })),
    },
    {
      key: 'status',
      label: '状态',
      pinned: true,
      options: IPD_RISK_STATUSES.map((value) => ({
        value,
        label: IPD_RISK_STATUS_LABELS[value],
        count: scopedBaseItems.filter((r) => r.status === value).length,
      })),
    },
  ];
  if (!projectId && projectFacetOptions.length > 0) {
    defs.push({ key: 'project', label: '项目', pinned: true, options: [...projectFacetOptions] });
  }
  return defs;
}

export function groupRisksForList(
  rows: readonly IpdRiskRecord[],
  groupBy: ListGroupBy,
  projectLineMap: ReadonlyMap<string, string>,
  projectMap: ReadonlyMap<string, string>,
): ListGroup<IpdRiskRecord>[] | null {
  if (groupBy === 'none') return null;
  if (groupBy === 'productLine') {
    return groupItems(rows, (item) => (item.projectId ? projectLineMap.get(item.projectId) : ''), '未分类产品线');
  }
  if (groupBy === 'project') {
    return groupItems(rows, (item) => (item.projectId ? projectLabelFor(item.projectId, projectMap) : ''), '未关联项目');
  }
  return groupItemsByOwner(rows, (item) => ({ userId: item.ownerUserId, name: item.ownerName }), '待分配');
}

export interface BuildRiskColumnsParams {
  projectMap: ReadonlyMap<string, string>;
  riskTypeLabel: (code: string) => string;
  renderTaskAction: (item: IpdRiskRecord) => React.ReactNode;
}

export function buildRiskCollectionColumns({
  projectMap,
  riskTypeLabel,
  renderTaskAction,
}: BuildRiskColumnsParams): CollectionColumnOption<IpdRiskRecord>[] {
  return [
    {
      key: 'title',
      label: '风险标题',
      primary: true,
      locked: true,
      pinned: 'left',
      minWidth: 220,
      filter: 'text',
      filterValueGetter: (item) => item.title,
      render: (item) => (
        <div className="rd-cell-clamp-2" data-risk-row={item.riskCode} title={item.title} style={{ fontWeight: 500 }}>
          {item.title}
        </div>
      ),
    },
    {
      key: 'project',
      label: '所属项目',
      width: 150,
      minWidth: 120,
      filter: 'text',
      filterValueGetter: (item) => projectLabelFor(item.projectId, projectMap),
      render: (item) => <span className="rd-col-nowrap">{projectLabelFor(item.projectId, projectMap)}</span>,
    },
    {
      key: 'riskLevel',
      label: '风险等级',
      width: 100,
      minWidth: 88,
      filter: 'text',
      filterValueGetter: (item) => IPD_RISK_LEVEL_LABELS[item.riskLevel],
      render: (item) => (
        <span className="rd-col-nowrap">
          <StatusPill tone={RISK_LEVEL_TONE[item.riskLevel]}>{IPD_RISK_LEVEL_LABELS[item.riskLevel]}</StatusPill>
        </span>
      ),
    },
    {
      key: 'riskType',
      label: '风险类型',
      width: 110,
      minWidth: 96,
      filter: 'text',
      filterValueGetter: (item) => (item.riskType ? riskTypeLabel(item.riskType) : ''),
      render: (item) => <span className="rd-col-nowrap">{item.riskType ? riskTypeLabel(item.riskType) : '—'}</span>,
    },
    {
      key: 'mitigationPlan',
      label: '缓解措施',
      width: 240,
      minWidth: 180,
      filter: 'text',
      filterValueGetter: (item) => item.mitigationPlan || '',
      render: (item) => (
        <div className="rd-cell-clamp-2" title={item.mitigationPlan || '—'}>
          {item.mitigationPlan || '—'}
        </div>
      ),
    },
    {
      key: 'owner',
      label: '责任人',
      width: 110,
      minWidth: 96,
      filter: 'text',
      filterValueGetter: (item) => personName(item.ownerName) || '待分配',
      render: (item) => <span className="rd-col-nowrap">{personName(item.ownerName) || '待分配'}</span>,
    },
    {
      key: 'dueDate',
      label: '截止日期',
      width: 112,
      minWidth: 104,
      filter: 'date',
      filterValueGetter: (item) => item.dueDate ?? '',
      render: (item) => <span className="rd-col-nowrap">{item.dueDate || '—'}</span>,
    },
    {
      key: 'status',
      label: '状态',
      width: 100,
      minWidth: 88,
      filter: 'text',
      filterValueGetter: (item) => IPD_RISK_STATUS_LABELS[item.status],
      render: (item) => (
        <span className="rd-col-nowrap">
          <StatusPill tone={RISK_STATUS_TONE[item.status]}>{IPD_RISK_STATUS_LABELS[item.status]}</StatusPill>
        </span>
      ),
    },
    {
      key: 'taskAction',
      label: '处置任务',
      width: 130,
      minWidth: 116,
      render: (item) => <span className="rd-col-nowrap" onClick={stopClick}>{renderTaskAction(item)}</span>,
    },
  ];
}

export function RisksGroupedList({
  groups,
  columns,
  collapsedGroups,
  selectedIds,
  onToggleGroup,
  onOpenDetail,
}: {
  groups: readonly ListGroup<IpdRiskRecord>[];
  columns: readonly CollectionColumnOption<IpdRiskRecord>[];
  collapsedGroups: ReadonlySet<string>;
  selectedIds: ReadonlySet<number>;
  onToggleGroup: (key: string) => void;
  onOpenDetail: (item: IpdRiskRecord) => void;
}) {
  return (
    <div data-slot="collection-grouped-list" className="rd-ledger-table-wrap">
      {groups.map((group) => {
        const isCollapsed = collapsedGroups.has(group.key);
        return (
          <div key={group.key} style={{ borderBottom: '1px solid var(--border)' }}>
            <div
              data-list-group-header={group.key}
              data-collapsed={isCollapsed ? 'true' : 'false'}
              style={{ background: 'var(--muted)', padding: '6px 12px' }}
            >
              <button
                type="button"
                aria-expanded={!isCollapsed}
                data-group-toggle={group.key}
                onClick={() => onToggleGroup(group.key)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  width: '100%',
                  border: 0,
                  background: 'transparent',
                  padding: 0,
                  cursor: 'pointer',
                  color: 'var(--foreground)',
                  fontWeight: 600,
                  fontSize: 12.5,
                  textAlign: 'left',
                }}
              >
                {isCollapsed ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
                <span>{group.label}</span>
                <span
                  data-group-count={group.items.length}
                  style={{
                    fontSize: 12,
                    fontWeight: 500,
                    color: 'var(--muted-foreground)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  ({group.items.length})
                </span>
              </button>
            </div>
            {!isCollapsed && group.items.map((item) => (
              <div
                key={item.id}
                role="row"
                data-selected={selectedIds.has(item.id)}
                data-clickable="true"
                onClick={(event) => {
                  const target = event.target as Element;
                  if (target.closest('button, a, input, [role="checkbox"]')) return;
                  onOpenDetail(item);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '6px 12px',
                  borderTop: '1px solid var(--border)',
                  cursor: 'pointer',
                }}
              >
                {columns.map((col) => (
                  <div
                    key={col.key}
                    role="gridcell"
                    style={{
                      flex: col.primary ? '1 1 200px' : `0 0 ${col.width ?? col.minWidth ?? 120}px`,
                      minWidth: col.minWidth ?? col.width ?? 76,
                      overflow: 'hidden',
                    }}
                  >
                    {col.primary ? (
                      <button
                        type="button"
                        className="sw-cv-open"
                        data-record-id={String(item.id)}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenDetail(item);
                        }}
                      >
                        {col.render ? col.render(item) : String((item as any)[col.key] ?? '')}
                      </button>
                    ) : (
                      col.render ? col.render(item) : String((item as any)[col.key] ?? '')
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
