import React, { useLayoutEffect, useMemo, useState } from 'react';
import {
  CollectionView,
  DetailDrawer,
  StatusPill,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { ChevronRight, Database } from 'lucide-react';
import type {
  DataGapDomain,
  DataGapStatus,
  RdDataGapRegistryItem,
} from '../../shared/product-workbench/index';
import type { DataGapRegistrySummary } from './cockpitApi';
import css from './product-cockpit.css?raw';

const STYLE_ID = 'swb-rd-product-cockpit-styles';
const LIST_ONLY_MODES = ['list'] as const;
const getGapRowId = (item: RdDataGapRegistryItem) => item.metric_key;
const STATUS_META: Record<DataGapStatus, { label: string; tone: 'ok' | 'info' | 'warn' }> = {
  connected: { label: '已接入', tone: 'ok' },
  pending_verify: { label: '待核实', tone: 'info' },
  not_connected: { label: '未接入', tone: 'warn' },
};
const DOMAINS: Record<DataGapDomain, string> = {
  commercial: '商业经营',
  planning: '规划架构',
  engineering: '工程研发',
  quality: '质量售后',
};
const PLANS: Record<string, string> = {
  ready: '接入就绪',
  in_progress: '接入推进中',
  in_design: '方案设计中',
  planned: '已纳入规划',
};

export function useProductCockpitStyles(): void {
  useLayoutEffect(() => {
    if (typeof document === 'undefined' || !document.head) return;
    let el = document.getElementById(STYLE_ID);
    if (!el) {
      el = document.createElement('style');
      el.id = STYLE_ID;
      document.head.appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
  }, []);
}

export const pill = (tone: 'ok' | 'info' | 'warn' | 'neutral' | 'quiet', label: React.ReactNode) => (
  <StatusPill tone={tone}>{label}</StatusPill>
);

export function filterDataGapsByRole(
  items: readonly RdDataGapRegistryItem[] | undefined,
  canFin: boolean,
): RdDataGapRegistryItem[] {
  return !Array.isArray(items) ? [] : canFin ? [...items] : items.filter((i) =>
    i.is_financial === false && i.domain !== 'commercial' && i.metric_key !== 'plm_bom_cost_targets',
  );
}

export function summarizeDataGaps(items: readonly RdDataGapRegistryItem[]): DataGapRegistrySummary {
  const s: DataGapRegistrySummary = { connected: 0, pending_verify: 0, not_connected: 0 };
  for (const i of items) s[i.status in s ? i.status : 'not_connected'] += 1;
  return s;
}

export interface DataGapBannerProps {
  items?: readonly RdDataGapRegistryItem[];
  summary?: DataGapRegistrySummary;
  loading?: boolean;
  canViewBusinessFinancials?: boolean;
  title?: string;
  ctaLabel?: string;
  onOpenDetail?: () => void;
  className?: string;
}

export function DataGapBanner({
  items,
  summary,
  loading = false,
  canViewBusinessFinancials = true,
  title = '数据接入与缺口动态台账',
  ctaLabel = '查看数据缺口清单',
  onOpenDetail,
  className,
}: DataGapBannerProps) {
  useProductCockpitStyles();
  const c = useMemo(
    () => (items !== undefined ? summarizeDataGaps(filterDataGapsByRole(items, canViewBusinessFinancials)) : (summary ?? { connected: 0, pending_verify: 0, not_connected: 0 })),
    [items, summary, canViewBusinessFinancials],
  );
  return (
    <button type="button" className={className ? `dg-b ${className}` : 'dg-b'} onClick={onOpenDetail} disabled={!onOpenDetail} data-testid="rd-datagap-banner">
      <div className="dg-l">
        <Database size={16} aria-hidden />
        <span className="dg-bt">{title}</span>
        {loading ? pill('neutral', '探测中') : (
          <span className="dg-p">
            {pill('warn', `未接入 ${c.not_connected}`)}
            {pill('info', `待核实 ${c.pending_verify}`)}
            {pill('ok', `已接入 ${c.connected}`)}
          </span>
        )}
      </div>
      {onOpenDetail && <span className="dg-g">{ctaLabel}<ChevronRight size={15} aria-hidden /></span>}
    </button>
  );
}

export interface DataGapTableProps {
  items?: readonly RdDataGapRegistryItem[];
  loading?: boolean;
  error?: string | null;
  canViewBusinessFinancials?: boolean;
  initialDomainFilter?: DataGapDomain[];
  initialStatusFilter?: DataGapStatus[];
  onRetry?: () => void;
  emptyMessage?: string;
  className?: string;
}

export function DataGapTable({
  items,
  loading = false,
  error = null,
  canViewBusinessFinancials = true,
  initialDomainFilter = [],
  initialStatusFilter = [],
  onRetry,
  emptyMessage = '暂无匹配的数据接入项',
  className,
}: DataGapTableProps) {
  useProductCockpitStyles();
  const [search, setSearch] = useState('');
  const [filterValues, setFilterValues] = useState<CollectionFilterValues>(() => {
    const next: Record<string, readonly string[]> = {};
    if (initialStatusFilter.length) next.status = initialStatusFilter;
    if (initialDomainFilter.length) next.domain = initialDomainFilter;
    return next;
  });

  const visible = useMemo(() => filterDataGapsByRole(items, canViewBusinessFinancials), [items, canViewBusinessFinancials]);
  const counts = useMemo(() => summarizeDataGaps(visible), [visible]);

  const filters = useMemo<readonly CollectionFilterDef<RdDataGapRegistryItem>[]>(() => {
    const stOpts = (['not_connected', 'pending_verify', 'connected'] as const).map((k) => ({
      value: k, label: STATUS_META[k].label, count: counts[k],
    }));
    const domKeys: DataGapDomain[] = canViewBusinessFinancials
      ? ['commercial', 'planning', 'engineering', 'quality']
      : ['planning', 'engineering', 'quality'];
    const domOpts = domKeys.map((k) => ({
      value: k, label: DOMAINS[k], count: visible.filter((i) => i.domain === k).length,
    }));
    return [
      { key: 'status', label: '接入状态', pinned: true, options: stOpts, getValue: (i) => i.status },
      { key: 'domain', label: '指标领域', pinned: true, options: domOpts, getValue: (i) => i.domain },
    ];
  }, [canViewBusinessFinancials, counts, visible]);

  const columns = useMemo<readonly CollectionColumnOption<RdDataGapRegistryItem>[]>(() => [
    {
      key: 'metric_label',
      label: '指标名称',
      primary: true,
      minWidth: 200,
      filter: true,
      filterValueGetter: (i) => `${i.metric_label} ${DOMAINS[i.domain] ?? i.domain}`,
      render: (i) => (
        <div className="dg-c">
          <span className="dg-mn">{i.metric_label}</span>
          <span>{pill('quiet', DOMAINS[i.domain] ?? i.domain)}</span>
        </div>
      ),
    },
    {
      key: 'status',
      label: '状态',
      width: 100,
      minWidth: 88,
      filter: true,
      filterValueGetter: (i) => (STATUS_META[i.status] ?? STATUS_META.not_connected).label,
      render: (i) => {
        const st = STATUS_META[i.status] ?? STATUS_META.not_connected;
        return pill(st.tone, st.label);
      },
    },
    {
      key: 'sourceSystem',
      label: '来源系统',
      minWidth: 150,
      filter: true,
      filterValueGetter: (i) => i.sourceSystem || '未登记',
      render: (i) => i.sourceSystem || '未登记',
    },
    {
      key: 'sourceField',
      label: '来源字段',
      minWidth: 180,
      filter: true,
      filterValueGetter: (i) => i.sourceField || '',
      render: (i) => <span className="dg-f">{i.sourceField || '—'}</span>,
    },
    {
      key: 'definition',
      label: '指标口径',
      minWidth: 200,
      filter: true,
      filterValueGetter: (i) => i.definition || '',
      render: (i) => <div className="dg-c ck-m">{i.definition || '—'}</div>,
    },
    {
      key: 'ownerRole',
      label: '责任角色',
      width: 132,
      minWidth: 112,
      filter: true,
      filterValueGetter: (i) => i.ownerRole || '未指派',
      render: (i) => i.ownerRole || '未指派',
    },
    {
      key: 'gapDescription',
      label: '缺口说明与接入计划',
      minWidth: 220,
      filter: true,
      filterValueGetter: (i) => `${i.gapDescription || ''} ${PLANS[i.integrationPlanStatus] ?? i.integrationPlanStatus}`,
      render: (i) => (
        <div className="dg-c">
          <span className="ck-m">{i.gapDescription || '—'}</span>
          <span>{pill('neutral', PLANS[i.integrationPlanStatus] ?? (i.integrationPlanStatus || '待规划'))}</span>
        </div>
      ),
    },
  ], []);

  const getSearchText = (i: RdDataGapRegistryItem) =>
    `${i.metric_label} ${i.metric_key} ${i.sourceSystem} ${i.sourceField} ${i.ownerRole} ${i.definition} ${i.gapDescription} ${i.integrationPlanStatus} ${PLANS[i.integrationPlanStatus] ?? ''}`;

  return (
    <div className={className ? `dg-w ${className}` : 'dg-w'} data-testid="rd-datagap-table">
      <CollectionView<RdDataGapRegistryItem>
        label="指标、来源系统或字段"
        items={visible}
        getItemId={getGapRowId}
        columns={columns}
        modes={LIST_ONLY_MODES}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        exportable={{ fileName: '数据接入与缺口台账.csv' }}
        searchable
        searchPlaceholder="搜索指标、来源系统或字段…"
        search={search}
        onSearchChange={setSearch}
        getSearchText={getSearchText}
        filters={filters}
        filterValues={filterValues}
        onFilterValuesChange={setFilterValues}
        onClearAllFilters={() => { setSearch(''); setFilterValues({}); }}
        loading={loading}
        loadingMessage="正在加载数据缺口台账"
        error={error}
        onRetry={onRetry}
        emptyTitle={emptyMessage}
      />
    </div>
  );
}

export interface DataGapDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items?: readonly RdDataGapRegistryItem[];
  loading?: boolean;
  error?: string | null;
  canViewBusinessFinancials?: boolean;
  title?: string;
  description?: string;
  onRetry?: () => void;
}

export function DataGapDrawer({
  open,
  onOpenChange,
  items,
  loading = false,
  error = null,
  canViewBusinessFinancials = true,
  title = '数据接入与缺口清单',
  description = '按接入状态和指标领域筛选，查看来源字段、口径、责任角色与接入计划。',
  onRetry,
}: DataGapDrawerProps) {
  useProductCockpitStyles();
  return (
    <DetailDrawer
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={title}
      description={description}
    >
      <div className="dg-bd" data-testid="rd-datagap-drawer">
        <DataGapTable items={items} loading={loading} error={error} canViewBusinessFinancials={canViewBusinessFinancials} onRetry={onRetry} />
      </div>
    </DetailDrawer>
  );
}
