import React, { useLayoutEffect, useMemo, useState } from 'react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  EmptyState,
  Skeleton,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchDataTableToolbar,
  WorkbenchFacetedFilter,
} from '@soundworkbench/workbench-kit/patterns';
import { ChevronRight, Database } from 'lucide-react';
import type {
  DataGapDomain,
  DataGapStatus,
  RdDataGapRegistryItem,
} from '../../shared/product-workbench/index';
import type { DataGapRegistrySummary } from './cockpitApi';
import css from './product-cockpit.css?raw';

const STYLE_ID = 'swb-rd-product-cockpit-styles';
const HEADS = ['指标名称', '状态', '来源系统', '来源字段', '指标口径', '责任角色', '缺口说明与接入计划'] as const;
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
  const [query, setQuery] = useState('');
  const [stF, setStF] = useState<string[]>(initialStatusFilter);
  const [domF, setDomF] = useState<string[]>(initialDomainFilter);

  const visible = useMemo(() => filterDataGapsByRole(items, canViewBusinessFinancials), [items, canViewBusinessFinancials]);
  const counts = useMemo(() => summarizeDataGaps(visible), [visible]);
  const stOpts = (['not_connected', 'pending_verify', 'connected'] as const).map((k) => ({
    value: k, label: STATUS_META[k].label, count: counts[k],
  }));
  const domKeys: DataGapDomain[] = canViewBusinessFinancials ? ['commercial', 'planning', 'engineering', 'quality'] : ['planning', 'engineering', 'quality'];
  const domOpts = domKeys.map((k) => ({ value: k, label: DOMAINS[k], count: visible.filter((i) => i.domain === k).length }));

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return visible.filter((i) =>
      (!stF.length || stF.includes(i.status)) &&
      (!domF.length || domF.includes(i.domain)) &&
      (!q || `${i.metric_label} ${i.metric_key} ${i.sourceSystem} ${i.sourceField} ${i.ownerRole} ${i.definition} ${i.gapDescription} ${i.integrationPlanStatus} ${PLANS[i.integrationPlanStatus] ?? ''}`.toLowerCase().includes(q)),
    );
  }, [visible, stF, domF, query]);

  return (
    <div className={className ? `dg-w ${className}` : 'dg-w'} data-testid="rd-datagap-table">
      <WorkbenchDataTableToolbar
        search={{ 'aria-label': '搜索指标、来源系统或字段', placeholder: '搜索指标、来源系统或字段…', value: query, onChange: (e) => setQuery(e.target.value) }}
        filters={
          <>
            <WorkbenchFacetedFilter title="接入状态" options={stOpts} value={stF} onChange={setStF} />
            <WorkbenchFacetedFilter title="指标领域" options={domOpts} value={domF} onChange={setDomF} />
          </>
        }
        hasActiveFilters={Boolean(query.trim() || stF.length || domF.length)}
        onReset={() => { setQuery(''); setStF([]); setDomF([]); }}
        summary={`共 ${rows.length} / ${visible.length} 项指标`}
      />
      {error ? (
        <Alert variant="destructive" onRetry={onRetry}>{error}</Alert>
      ) : (
        <Table aria-label="数据接入与缺口台账" aria-busy={loading}>
          <TableHeader><TableRow>{HEADS.map((h) => <TableHead key={h} scope="col">{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={7}><div role="status" aria-label="正在加载数据缺口台账"><Skeleton /><Skeleton /></div></TableCell></TableRow>
            ) : rows.length === 0 ? (
              <TableRow><TableCell colSpan={7}><EmptyState title={emptyMessage} /></TableCell></TableRow>
            ) : (
              rows.map((i) => {
                const st = STATUS_META[i.status] ?? STATUS_META.not_connected;
                const cells = [
                  <div className="dg-c"><span className="dg-mn">{i.metric_label}</span><span>{pill('quiet', DOMAINS[i.domain] ?? i.domain)}</span></div>,
                  pill(st.tone, st.label),
                  i.sourceSystem || '未登记',
                  <span className="dg-f">{i.sourceField || '—'}</span>,
                  <div className="dg-c ck-m">{i.definition || '—'}</div>,
                  i.ownerRole || '未指派',
                  <div className="dg-c"><span className="ck-m">{i.gapDescription || '—'}</span><span>{pill('neutral', PLANS[i.integrationPlanStatus] ?? (i.integrationPlanStatus || '待规划'))}</span></div>,
                ];
                return <TableRow key={i.metric_key}>{cells.map((c, idx) => <TableCell key={idx}>{c}</TableCell>)}</TableRow>;
              })
            )}
          </TableBody>
        </Table>
      )}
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
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" showCloseButton className="dg-dr" data-testid="rd-datagap-drawer">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <div className="dg-bd">
          <DataGapTable items={items} loading={loading} error={error} canViewBusinessFinancials={canViewBusinessFinancials} onRetry={onRetry} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
