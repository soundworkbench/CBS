import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { Button, WorkbenchPagination } from '@soundworkbench/workbench-kit/patterns';
import { hasFinancialViewRole } from '../../shared/access-control/types';
import { RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master';
import { BOM_SUBSTITUTE_WRITE_ROLES } from '../../shared/bom-substitute';
import { useWorkbenchCapabilities, useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { requestAction } from '../api/workbenchApi';
import { Overlay } from '../ui/Overlay';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { useViewer } from '../viewer';

type Props = { mode: 'normalization' | 'deadstock'; client?: APIClientLike | null };
type Member = { sap_code: string; name: string; decision?: 'Preferred' | 'NRND'; lifecycle: string };
type Cluster = { cluster_key: string; category: string; spec: string; members: Member[]; version: string };
type Stock = {
  sap_code: string; name: string; aging_days: number | null; bom_usage_count: number;
  total_stock_qty: string; unrestricted_qty: string; quality_qty: string; lock_version: number;
  unit_cost?: string; stock_value?: string; currency?: string;
};
type Target = {
  bom_row_id: string; component: string; name: string; parent: string; plant: string;
  qty: number; version: string; savings?: string; currency?: string; lock_version: number;
};
type Summary = {
  total: number; aged180: number; aged365: number; zeroBom: number; canViewFinancials: boolean;
  valuations?: { currency: string; totalDeadstockValue: number; substitutableValue: number }[];
};
type List<T> = { items: T[]; total: number; canViewFinancials: boolean };
const pageSize = 20;
const DECISION_LABELS: Record<string, string> = {
  Preferred: '优选',
  NRND: '慎用',
};
const LIFECYCLE_LABELS: Record<string, string> = {
  Active: '在用',
  NRND: '慎用',
  Obsolete: '已停产',
  LastTimeBuy: '末次采购',
};
const formatDecision = (decision?: string) => (decision ? (DECISION_LABELS[decision] ?? decision) : '');
const formatLifecycle = (lifecycle: string) => LIFECYCLE_LABELS[lifecycle] ?? lifecycle;
const money = (value?: string | number, currency?: string, maxFractionDigits = 2) => {
  if (value == null || !currency) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return currency + ' ' + num.toLocaleString('zh-CN', { maximumFractionDigits: maxFractionDigits });
};

function useData<T>(client: Props['client'], action: string, params: Record<string, unknown>, revision: number) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const query = JSON.stringify(params);
  useEffect(() => {
    if (!action) return;
    const controller = new AbortController();
    setError('');
    setData(undefined);
    requestAction<T>({ client, action, params: JSON.parse(query), signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setData(result.data); })
      .catch(e => { if (!controller.signal.aborted) setError(errorText(e)); });
    return () => controller.abort();
  }, [action, query, client, revision]);
  return { data, error, loading: !data && !error };
}

function Pager({ total, page, change }: { total: number; page: number; change: (page: number) => void }) {
  return <WorkbenchPagination label="物料分页" previous="上一页" next="下一页" alwaysShow
    pageSize={pageSize} total={total} offset={(page-1)*pageSize}
    nextOffset={page*pageSize < total ? page*pageSize : null} onChange={offset => change(offset/pageSize+1)} />;
}

function GovernanceDrawer({ row, client, financial, close, saved }: {
  row: Cluster | Stock; client: Props['client']; financial: boolean; close: () => void; saved: () => void;
}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [page,setPage] = useState(1);
  const [selection,select] = useState('');
  const stock = 'sap_code' in row;
  const edit = useWorkbenchRoleAccess(stock ? BOM_SUBSTITUTE_WRITE_ROLES : RD_PART_MASTER_EDIT_ROLES);
  const targets = useData<List<Target>>(client,stock ? 'plmDeadstockList' : '',
    { sap_code:stock ? row.sap_code : undefined,page,pageSize },0);
  const target = targets.data?.items.find(item => item.bom_row_id === selection);
  const title = stock ? 'BOM 替代' : '归一优选';
  const drawerSubtitle = stock ? `${row.sap_code} · 呆滞库存替代` : `${row.category} · 器件归一优选`;
  const drawerHeading = stock ? `${row.name || row.sap_code}` : row.spec;
  async function submit() {
    if (!edit || busy || !selection || (stock && !target)) return;
    setBusy(true);
    setError('');
    try {
      await requestAction({client, method:'POST',action:stock ? 'plmDeadstockSubstitute' : 'plmNormalizationApply',
        data:stock ? { sap_code:row.sap_code,bom_row_id:selection,version:target?.version,expected_lock_version:row.lock_version }
          : { cluster_key:row.cluster_key,version:row.version,preferred_sap_code:selection } });
      saved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return <Overlay drawer aria-label={title} onRequestClose={close} canClose={() => !busy}
    style={{position:'fixed',inset:0,display:'flex',justifyContent:'flex-end',background:'var(--sw-scrim, rgb(0 0 0 / 35%))'}}>
    <section style={{width:'min(580px,100%)',display:'flex',flexDirection:'column',overflow:'hidden',background:'var(--sw-surface)',color:'var(--sw-text)'}}>
      <header
        className="cs-sheet-head"
        data-sheet-header-variant="ghost-b"
        style={{display:'flex',flexDirection:'column',gap:6,padding:'14px 20px',borderBottom:'1px solid var(--border, var(--sw-border))'}}
      >
        <div
          className="cs-sheet-head-top"
          data-sheet-header-row="controls"
          style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12}}
        >
          <div className="cs-sheet-sub" title={drawerSubtitle} style={{fontSize:12,color:'var(--muted-foreground, var(--sw-muted-text))'}}>
            {drawerSubtitle}
          </div>
          <div className="cs-sheet-head-controls" style={{display:'inline-flex',alignItems:'center',gap:6,flexShrink:0}}>
            <button
              type="button"
              className="cs-sheet-close-btn"
              aria-label="关闭"
              disabled={busy}
              onClick={close}
              style={{width:28,height:28,padding:0,border:0,borderRadius:6,background:'transparent',color:'var(--muted-foreground, var(--sw-muted-text))',display:'inline-flex',alignItems:'center',justifyContent:'center',cursor:'pointer'}}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="15" height="15" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </div>
        <h2 className="cs-sheet-title" style={{margin:0,width:'100%',fontSize:16,fontWeight:600,lineHeight:1.35}}>
          {drawerHeading}
        </h2>
      </header>
      <div style={{flex:1,overflow:'auto',padding:'16px 20px'}}>
      {stock ? <>
        <p>{row.sap_code} · {row.name} · 可用 {row.unrestricted_qty}</p>
        <p>选择同规格在用 BOM 行，按 1∶1 建立局部替代关系。SAP 原始清单与库存保持不变。</p>
        {targets.loading && <p role="status">正在核对 BOM…</p>}
        {targets.error && <p role="alert">{targets.error}</p>}
        {targets.data?.items.length === 0 && <p>暂无可替代的在用 BOM 行。</p>}
        {targets.data?.items.map(t => <label key={t.bom_row_id} style={{display:'block',paddingBlock:12}}>
          <input type="radio" name="target" disabled={busy} checked={selection===t.bom_row_id}
            onChange={() => select(t.bom_row_id)} /> {t.parent} / 行 {t.bom_row_id} · {t.component} {t.name}
          <div>工厂 {t.plant || '—'} · 用量 {t.qty}</div>
          {financial && targets.data?.canViewFinancials && <div>预计节省（单套采购） {money(t.savings,t.currency)}</div>}
        </label>)}
        {targets.data && targets.data.total>pageSize && <Pager total={targets.data.total} page={page}
          change={n => { setPage(n); select(''); }} />}
      </> : <>
        <p>{row.category} · {row.spec}</p>
        <p>选中一项作为优选，其余标记为慎用。</p>
        {row.members.map(m => <label key={m.sap_code} style={{display:'block',paddingBlock:12}}>
          <input type="radio" name="preferred" checked={selection===m.sap_code} onChange={() => select(m.sap_code)}
            disabled={busy || ['NRND','Obsolete','LastTimeBuy'].includes(m.lifecycle)} />
          {' '}{m.sap_code} · {m.name} · {formatLifecycle(m.lifecycle)}{m.decision ? ` · ${formatDecision(m.decision)}` : ''}
        </label>)}
      </>}
      {error && <p role="alert">{error}</p>}
      {edit && <Button disabled={busy || !selection || (stock && !target)} onClick={submit}>
        {busy ? '正在保存…' : stock ? '确认替代' : '确认优选'}
      </Button>}
      </div>
    </section>
  </Overlay>;
}

function Panel({ mode, client, canView }: Props & { canView: boolean }) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const stock = mode === 'deadstock';
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const facetKey = stock ? 'deadstockScope' : 'decisionStatus';
  const [filterValues, setFilterValues] = useState<CollectionFilterValues>({});
  const selectedValues = filterValues[facetKey] ?? [];
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [selected, open] = useState<Stock | Cluster>();
  const [message, notify] = useState('');
  const [hiddenCols, setHiddenCols] = useState<ReadonlySet<string>>(() => new Set());
  const canEdit = useWorkbenchRoleAccess(RD_PART_MASTER_EDIT_ROLES);

  useEffect(() => {
    const timer = window.setTimeout(() => { setQ(query.trim()); setPage(1); }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const summary = useData<Summary>(client, stock ? 'plmOptimizationSummary' : '', {}, revision);
  const list = useData<List<Stock> | List<Cluster>>(
    client,
    stock ? 'plmDeadstockList' : 'plmNormalizationClusters',
    { page, pageSize, [facetKey]: selectedValues.join(','), q },
    revision,
  );
  const financial = canView && list.data?.canViewFinancials === true;
  const counts = summary.data;
  const reload = () => refresh((n) => n + 1);

  const stockColumns = useMemo<CollectionColumnOption<Stock>[]>(() => {
    const cols: CollectionColumnOption<Stock>[] = [
      {
        key: 'sap_code',
        label: 'SAP 料号',
        primary: true,
        pinned: 'left',
        width: 130,
        minWidth: 104,
        filter: 'text',
        filterValueGetter: (r) => r.sap_code,
        render: (r) => <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 500, whiteSpace: 'nowrap' }}>{r.sap_code}</span>,
      },
      {
        key: 'name',
        label: '物料名称',
        width: 200,
        minWidth: 140,
        filter: 'text',
        filterValueGetter: (r) => r.name || '',
        render: (r) => (
          <span
            style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            title={r.name || undefined}
          >
            {r.name || '—'}
          </span>
        ),
      },
      {
        key: 'age',
        label: '库龄',
        align: 'right',
        width: 92,
        minWidth: 76,
        filter: 'number',
        filterValueGetter: (r) => r.aging_days,
        render: (r) => <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.aging_days == null ? '未知' : `${r.aging_days} 天`}</span>,
      },
      {
        key: 'qty',
        label: '总库存',
        align: 'right',
        width: 92,
        minWidth: 76,
        filter: 'number',
        filterValueGetter: (r) => Number(r.total_stock_qty),
        render: (r) => <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.total_stock_qty}</span>,
      },
      {
        key: 'available',
        label: '可用库存',
        align: 'right',
        width: 92,
        minWidth: 76,
        filter: 'number',
        filterValueGetter: (r) => Number(r.unrestricted_qty),
        render: (r) => <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.unrestricted_qty}</span>,
      },
      {
        key: 'quality',
        label: '质检库存',
        align: 'right',
        width: 92,
        minWidth: 76,
        filter: 'number',
        filterValueGetter: (r) => Number(r.quality_qty),
        render: (r) => <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.quality_qty}</span>,
      },
      {
        key: 'usage',
        label: '在用 BOM',
        align: 'right',
        width: 96,
        minWidth: 80,
        filter: 'number',
        filterValueGetter: (r) => r.bom_usage_count,
        render: (r) => <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.bom_usage_count || '零 BOM'}</span>,
      },
    ];
    if (financial) {
      cols.push(
        {
          key: 'unit_cost',
          label: '单位成本',
          align: 'right',
          width: 120,
          minWidth: 96,
          filter: 'number',
          filterValueGetter: (r) => (r.unit_cost != null ? Number(r.unit_cost) : null),
          render: (r) => <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{money(r.unit_cost, r.currency, 6)}</span>,
        },
        {
          key: 'stock_value',
          label: '库存金额',
          align: 'right',
          width: 120,
          minWidth: 96,
          filter: 'number',
          filterValueGetter: (r) => (r.stock_value != null ? Number(r.stock_value) : null),
          render: (r) => <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{money(r.stock_value, r.currency)}</span>,
        },
      );
    }
    cols.push({
      key: 'action',
      label: '操作',
      align: 'right',
      width: 108,
      minWidth: 96,
      render: (r) => (
        <Button size="sm" variant="outline" disabled={Number(r.unrestricted_qty) <= 0} onClick={(e) => { e.stopPropagation(); open(r); }}>
          BOM 替代
        </Button>
      ),
    });
    return cols;
  }, [financial]);

  const clusterColumns = useMemo<CollectionColumnOption<Cluster>[]>(
    () => [
      {
        key: 'category',
        label: '类别',
        primary: true,
        width: 130,
        minWidth: 96,
        filter: 'text',
        filterValueGetter: (r) => r.category,
        render: (r) => <span style={{ whiteSpace: 'nowrap', fontWeight: 500 }}>{r.category}</span>,
      },
      {
        key: 'spec',
        label: '核准规格',
        width: 220,
        minWidth: 140,
        filter: 'text',
        filterValueGetter: (r) => r.spec,
        render: (r) => (
          <span
            style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            title={r.spec}
          >
            {r.spec}
          </span>
        ),
      },
      {
        key: 'members',
        label: '同规格器件',
        minWidth: 260,
        filter: 'text',
        filterValueGetter: (r) => r.members.map((m) => `${m.sap_code} ${m.name}`).join(' '),
        render: (r) => {
          const preview = r.members.slice(0, 3);
          return (
            <div>
              {preview.map((m) => {
                const dec = formatDecision(m.decision);
                const text = `${m.sap_code} · ${m.name}${dec ? ` · ${dec}` : ''}`;
                return (
                  <div
                    key={m.sap_code}
                    style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                    title={text}
                  >
                    {text}
                  </div>
                );
              })}
              {r.members.length > 3 && <small style={{ whiteSpace: 'nowrap', color: 'var(--muted-foreground)' }}>共 {r.members.length} 个器件</small>}
            </div>
          );
        },
      },
      {
        key: 'action',
        label: '操作',
        align: 'right',
        width: 120,
        minWidth: 104,
        render: (r) => (
          <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); open(r); }}>
            {canEdit ? '选择优选料' : '查看详情'}
          </Button>
        ),
      },
    ],
    [canEdit],
  );

  const stockFilters = useMemo<CollectionFilterDef<Stock>[]>(
    () => [
      {
        key: 'deadstockScope',
        label: '呆滞条件',
        pinned: true,
        options: [
          { value: '180d', label: '≥ 180 天' },
          { value: '365d', label: '≥ 365 天' },
          { value: 'zero_bom', label: '零 BOM' },
        ],
      },
    ],
    [],
  );

  const clusterFilters = useMemo<CollectionFilterDef<Cluster>[]>(
    () => [
      {
        key: 'decisionStatus',
        label: '优选状态',
        pinned: true,
        options: [
          { value: 'pending', label: '待优选' },
          { value: 'preferred', label: '已优选' },
        ],
      },
    ],
    [],
  );

  const handleFilterValuesChange = (next: CollectionFilterValues) => {
    setFilterValues(next);
    setPage(1);
  };

  const handleSearchChange = (next: string) => {
    setQuery(next);
    setPage(1);
  };

  const handleClearAll = () => {
    setFilterValues({});
    setQuery('');
    setQ('');
    setPage(1);
  };

  const handlePageChange = (nextOffset: number) => {
    setPage(Math.floor(nextOffset / pageSize) + 1);
  };

  const footerNode = counts ? (
    <div style={{ fontSize: 12, color: 'var(--muted-foreground)', padding: '6px 2px', display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
      <span>
        全部呆滞 {counts.total} · 满 180 天 {counts.aged180} · 满 365 天 {counts.aged365} · 零 BOM {counts.zeroBom}
      </span>
      {financial && counts.canViewFinancials && counts.valuations?.map((v) => (
        <span key={v.currency}>
          呆滞总额 {money(v.totalDeadstockValue, v.currency)} · 可替代金额 {money(v.substitutableValue, v.currency)}
        </span>
      ))}
    </div>
  ) : undefined;

  const visibleStockColumns = useMemo(
    () => stockColumns.filter((col) => !hiddenCols.has(col.key)).map((col) => col.key),
    [stockColumns, hiddenCols],
  );

  const handleVisibleStockColumnsChange = (keys: readonly string[]) => {
    const shown = new Set(keys);
    const nextHidden = new Set<string>();
    for (const col of stockColumns) {
      if (!col.primary && !shown.has(col.key)) nextHidden.add(col.key);
    }
    setHiddenCols(nextHidden);
  };

  const stockItems = (list.data as List<Stock> | undefined)?.items ?? [];
  const clusterItems = (list.data as List<Cluster> | undefined)?.items ?? [];

  return (
    <div data-plm-optimization={mode}>
      {message && <p role="status" style={{ margin: '0 0 8px', fontSize: 13 }}>{message}</p>}
      {summary.error && <p role="alert" style={{ margin: '0 0 8px', fontSize: 13 }}>{summary.error}</p>}
      {stock ? (
        <CollectionView<Stock>
          label="呆滞库存"
          manual
          items={stockItems}
          getItemId={(r) => r.sap_code}
          totalCount={list.data?.total ?? 0}
          pageSize={pageSize}
          offset={(page - 1) * pageSize}
          onPageChange={handlePageChange}
          searchable
          searchPlaceholder="搜索料号或名称"
          search={query}
          onSearchChange={handleSearchChange}
          filters={stockFilters}
          filterValues={filterValues}
          onFilterValuesChange={handleFilterValuesChange}
          onClearAllFilters={handleClearAll}
          columns={stockColumns}
          visibleColumns={visibleStockColumns}
          onVisibleColumnsChange={handleVisibleStockColumnsChange}
          activeId={selected && 'sap_code' in selected ? selected.sap_code : null}
          onActiveIdChange={(id) => {
            if (!id) return;
            const hit = stockItems.find((item) => item.sap_code === id);
            if (hit && Number(hit.unrestricted_qty) > 0) open(hit);
          }}
          loading={list.loading}
          error={list.error || null}
          onRetry={reload}
          emptyTitle="未找到符合条件的呆滞库存"
          density="compact"
          tableEngine="grid"
          gridHeight="max(420px, calc(100vh - 340px))"
          footer={footerNode}
          actions={<Button size="sm" variant="outline" onClick={reload}>刷新</Button>}
        />
      ) : (
        <CollectionView<Cluster>
          label="归一优选"
          manual
          items={clusterItems}
          getItemId={(r) => r.cluster_key}
          totalCount={list.data?.total ?? 0}
          pageSize={pageSize}
          offset={(page - 1) * pageSize}
          onPageChange={handlePageChange}
          searchable
          searchPlaceholder="搜索料号或名称"
          search={query}
          onSearchChange={handleSearchChange}
          filters={clusterFilters}
          filterValues={filterValues}
          onFilterValuesChange={handleFilterValuesChange}
          onClearAllFilters={handleClearAll}
          columns={clusterColumns}
          activeId={selected && 'cluster_key' in selected ? selected.cluster_key : null}
          onActiveIdChange={(id) => {
            if (!id) return;
            const hit = clusterItems.find((item) => item.cluster_key === id);
            if (hit) open(hit);
          }}
          loading={list.loading}
          error={list.error || null}
          onRetry={reload}
          emptyTitle="暂无重复的已核准规格"
          density="compact"
          tableEngine="grid"
          gridHeight="max(420px, calc(100vh - 340px))"
          actions={<Button size="sm" variant="outline" onClick={reload}>刷新</Button>}
        />
      )}
      {selected && (
        <GovernanceDrawer
          row={selected}
          client={client}
          financial={financial}
          close={() => open(undefined)}
          saved={() => {
            open(undefined);
            notify(stock ? '已建立局部替代关系' : '已保存优选决策');
            setPage(1);
            reload();
          }}
        />
      )}
    </div>
  );
}

export function OptimizationPanel(props: Props) {
  const { userId,roles } = useWorkbenchCapabilities();
  const viewer = useViewer();
  const scope = JSON.stringify([viewer?.viewerKey,viewer?.roles,userId,roles,props.mode]);
  return <Panel key={scope} {...props} canView={hasFinancialViewRole(roles)} />;
}
