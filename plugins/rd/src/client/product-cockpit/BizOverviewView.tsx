import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  EmptyState,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import {
  Activity,
  ArrowUpRight,
  FolderKanban,
  Layers,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import type {
  ProductLifecycleKind,
  ProductLifecycleStage,
  RdDataGapRegistryItem,
  RdProductRecord,
} from '../../shared/product-workbench/index';
import { canceled, errorText } from '../api/feedback';
import { getCached, swrFetch, useSwrScopeKey } from '../api/routeCache';
import {
  fetchBizOverviewSummary,
  fetchDataGapRegistry,
  fetchProductCatalogForCockpit,
  type BizOverviewNonFinancialSummary,
  type BizOverviewSummaryResponse,
  type DataGapRegistryListResponse,
  type ProductCatalogListResponse,
} from './cockpitApi';
import {
  DataGapBanner,
  DataGapDrawer,
  DataGapTable,
  filterDataGapsByRole,
  pill,
  summarizeDataGaps,
  useProductCockpitStyles,
} from './DataGapPanel';

export interface BizOverviewViewProps {
  canViewBusinessFinancials: boolean;
  canWrite?: boolean;
  onNavigateProduct?: (productId: string | number) => void;
  onNavigateGrowth?: (productId?: string | number, tab?: string) => void;
  onNavigatePath?: (path: string) => void;
  initialSummary?: BizOverviewSummaryResponse;
  initialGaps?: DataGapRegistryListResponse | RdDataGapRegistryItem[];
  initialProducts?: ProductCatalogListResponse | RdProductRecord[];
}

const KIND: Record<ProductLifecycleKind, { label: string; tone: 'ok' | 'info' }> = {
  formal: { label: '正式产品', tone: 'ok' },
  candidate: { label: '候选产品', tone: 'info' },
};
const STAGE: Record<ProductLifecycleStage, string> = {
  planning: '规划中', developing: '研发中', on_sale: '在售', eos: '停售 (EOS)', eol: '退市 (EOL)', retired: '已归档',
};
const PROD_COLS = ['产品名称 / 编码', '所属产品线', '产品形态', '生命周期阶段', '绑定项目', '版本轨道'] as const;

const fmtK = (v: number | null | undefined) =>
  typeof v === 'number' && Number.isFinite(v) ? `¥${v.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 千元` : null;
const fmtPct = (v: number | null | undefined) =>
  typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(1)}%` : null;

const DATE_METRIC_COL_RE = /(?:日|日期|时间|起始|截止|date|time|_at$|At$)/i;
const CST_OFFSET_MS = 8 * 60 * 60 * 1000;
function formatLineMetricCell(colKey: string, value: number): string {
  if (
    DATE_METRIC_COL_RE.test(colKey) && Number.isInteger(value) && value > 0 && value <= 4_102_444_800_000
  ) {
    const d = new Date(value + CST_OFFSET_MS);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function LineCards({ summary, canFin }: { summary: BizOverviewSummaryResponse; canFin: boolean }) {
  const lines = summary.lineSummaries ?? [];
  return (
    <div className="ck-lines">
      {lines.map((line) => {
        const row = canFin ? summary.lineFinancials?.find((r) => r.lineCode === line.lineCode) : undefined;
        return (
          <article className="ck-k" key={line.lineCode} data-testid={`ck-line-${line.lineCode}`}>
            <h3 className="ck-line-title"><span>{line.lineCode}/{line.abbreviation}</span> {line.lineName}</h3>
            <div className="ck-pair">
              <div>产品<strong>{line.productCount}</strong></div>
              <div>在研项目<strong>{line.activeProjectCount}</strong></div>
            </div>
            {canFin && (
              <div className="ck-actual">
                <div className="ck-h ck-m">
                  <span>产线实绩</span>
                  {row ? <span>{row.fiscalYear ? `${row.fiscalYear} 年` : '期间未标注'}{row.month ? ` ${row.month} 月` : ''}</span> : pill('warn', '未接入')}
                </div>
                {row && Object.entries(row.metrics).map(([key, value]) => (
                  <div className="ck-h ck-metric" key={key}>
                    <span>{METRIC_LABELS[key] ?? key}</span>
                    <strong>{typeof value === 'number' && Number.isFinite(value) ? formatLineMetricCell(key, value) : pill('warn', '未接入')}</strong>
                  </div>
                ))}
              </div>
            )}
          </article>
        );
      })}
      {!lines.length && <span className="ck-m">产线汇总未接入</span>}
    </div>
  );
}

const METRIC_LABELS: Record<string, string> = {
  '金额（人民币）': '当月费用（元）',
  net_revenue_k: '净营收（千元）', gross_margin_pct: '毛利率（%）',
  累计出货额: '累计出货额（万元）', '累计出货额（不含税）': '不含税累计出货额（万元）',
  累计毛利额: '累计毛利额（万元）', 累计实际费用: '累计实际费用（万元）', 实际费用: '实际费用（万元）',
};

function Delivery({ health }: { health: BizOverviewNonFinancialSummary['deliveryHealth'] }) {
  const m = health.milestones;
  return (
    <div className="ck-delivery">
      <article className="ck-k">
        <div className="ck-h"><h3 className="ck-t">在研项目 · IPD 阶段</h3><span className="ck-m">共 {health.activeProjectsTotal} 个</span></div>
        <div className="ck-stages">
          {health.stageDistribution?.map(({ stage, count }) => (
            <div key={stage} className="ck-stage">
              <span className="ck-m">{stage}</span><strong>{count}</strong>
              <div className="ck-track" aria-hidden><div style={{ width: `${health.activeProjectsTotal ? 100 * count / health.activeProjectsTotal : 0}%` }} /></div>
            </div>
          )) ?? '未接入'}
        </div>
      </article>
      <article className="ck-k">
        <div className="ck-h"><h3 className="ck-t">评审里程碑与逾期</h3><span className="ck-m">仅统计在研项目</span></div>
        <div className="ck-stages">
          <div><span className="ck-m">里程碑完成</span><strong>{m ? `${m.completed} / ${m.total}` : '未接入'}</strong></div>
          <div><span className="ck-m">逾期里程碑</span><strong>{m?.overdue ?? '未接入'}</strong></div>
          <div><span className="ck-m">逾期项目</span><strong>{health.overdueProjects ?? '未接入'}</strong></div>
        </div>
      </article>
    </div>
  );
}

export function BizOverviewView(props: BizOverviewViewProps) {
  const scope = useSwrScopeKey();
  const restricted = !props.canViewBusinessFinancials || props.initialSummary?.financialsRestricted ||
    (!Array.isArray(props.initialGaps) && props.initialGaps?.financialsRestricted) ||
    (!Array.isArray(props.initialProducts) && props.initialProducts?.financialsRestricted);
  return <Cockpit key={`${scope}:${!!restricted}`} {...props} swrScopeKey={scope} />;
}

function Cockpit({
  canViewBusinessFinancials,
  swrScopeKey,
  onNavigateProduct,
  onNavigatePath,
  initialSummary,
  initialGaps,
  initialProducts,
}: BizOverviewViewProps & { swrScopeKey: string }) {
  useProductCockpitStyles();

  const cachedSummary = initialSummary === undefined
    ? getCached<BizOverviewSummaryResponse>(swrScopeKey, 'biz:overview')
    : undefined;
  const cachedGaps = initialGaps === undefined
    ? getCached<DataGapRegistryListResponse>(swrScopeKey, 'biz:gaps:all')
    : undefined;
  const cachedCatalog = initialProducts === undefined && initialSummary === undefined
    ? getCached<ProductCatalogListResponse>(swrScopeKey, 'product:catalog')
    : undefined;

  const [summary, setSummary] = useState(initialSummary ?? cachedSummary);
  const [registry, setRegistry] = useState(initialGaps ?? cachedGaps);
  const [catalog, setCatalog] = useState(initialProducts ?? cachedCatalog);
  const canFin = canViewBusinessFinancials && summary?.financialsRestricted === false &&
    (Array.isArray(registry) || !registry?.financialsRestricted) &&
    (Array.isArray(catalog) || !catalog?.financialsRestricted);
  const gaps = useMemo(() => filterDataGapsByRole(Array.isArray(registry) ? registry : registry?.items, canFin), [registry, canFin]);
  const products = Array.isArray(catalog) ? catalog : catalog?.items;
  const [loading, setLoading] = useState(!initialSummary && !cachedSummary);
  const [refreshing, setRefreshing] = useState(false);
  const [gapsLoading, setGapsLoading] = useState(!initialGaps && !cachedGaps);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gapsError, setGapsError] = useState<string | null>(null);
  const [showProducts, setShowProducts] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const genRef = useRef(0);
  const hasSummaryRef = useRef(Boolean(initialSummary || cachedSummary));
  hasSummaryRef.current = Boolean(summary);
  const hasGapsRef = useRef(Boolean(initialGaps || cachedGaps));
  hasGapsRef.current = gaps.length > 0 || Boolean(initialGaps || cachedGaps);

  const loadData = useCallback(async (force = false) => {
    const gen = ++genRef.current;
    const jobs: Promise<void>[] = [];
    if (force) setRefreshing(true);
    if (force || initialSummary === undefined) {
      if (!hasSummaryRef.current) setLoading(true);
      setErrorMsg(null);
      jobs.push(
        swrFetch(
          swrScopeKey,
          'biz:overview',
          ({ forceRefresh }) => fetchBizOverviewSummary(forceRefresh ? { refresh: '1' } : undefined),
          { forceRefresh: force },
        )
          .then((r) => { if (gen === genRef.current) setSummary(r); })
          .catch((e) => { if (gen === genRef.current && !canceled(e)) setErrorMsg(errorText(e, '总览加载失败')); })
          .finally(() => { if (gen === genRef.current) setLoading(false); }),
      );
    }
    if (force || initialGaps === undefined) {
      if (!hasGapsRef.current) setGapsLoading(true);
      setGapsError(null);
      jobs.push(
        swrFetch(
          swrScopeKey,
          'biz:gaps:all',
          ({ forceRefresh }) => fetchDataGapRegistry(forceRefresh ? { refresh: '1' } : undefined),
          { forceRefresh: force },
        )
          .then((r) => { if (gen === genRef.current) setRegistry(r); })
          .catch((e) => { if (gen === genRef.current && !canceled(e)) setGapsError(errorText(e, '数据缺口台账加载失败')); })
          .finally(() => { if (gen === genRef.current) setGapsLoading(false); }),
      );
    }
    if (force || (initialProducts === undefined && initialSummary === undefined)) {
      jobs.push(
        swrFetch(
          swrScopeKey,
          'product:catalog',
          ({ forceRefresh }) => fetchProductCatalogForCockpit(forceRefresh ? { refresh: '1' } : undefined),
          { forceRefresh: force },
        )
          .then((r) => { if (gen === genRef.current) setCatalog(r); })
          .catch(() => undefined),
      );
    }
    await Promise.all(jobs);
    if (gen === genRef.current) setRefreshing(false);
  }, [initialSummary, initialGaps, initialProducts, swrScopeKey]);

  useEffect(() => { void loadData(); }, [loadData]);

  const gapSummary = useMemo(() => summarizeDataGaps(gaps), [gaps]);
  const openGaps = gapSummary.not_connected + gapSummary.pending_verify;
  const sorted = useMemo(
    () => [...(products ?? [])].sort((a, b) => a.lifecycle_kind !== b.lifecycle_kind ? (a.lifecycle_kind === 'formal' ? -1 : 1) : (b.linked_project_count ?? 0) - (a.linked_project_count ?? 0)),
    [products],
  );
  const goProduct = (prod: RdProductRecord) => {
    const id = prod.id ?? prod.product_code;
    if (onNavigateProduct) onNavigateProduct(id);
    else onNavigatePath?.(`/rd/biz/products/${encodeURIComponent(String(id))}`);
  };

  const d = summary?.deliveryHealth;
  const q = summary?.qualityHealth;
  const linkPct = d && d.activeProjectsTotal > 0 ? Math.round((d.explicitlyLinkedProjects / d.activeProjectsTotal) * 100) : null;
  const revText = canFin ? fmtK(summary?.portfolioNetRevenueK) : null;
  const marginText = canFin ? fmtPct(summary?.avgActualGrossMarginPct) : null;
  const leadText = canFin ? fmtK(summary?.proLeadAssistRevenueK) : null;
  const leadGap = canFin ? gaps.find((i) => i.metric_key === 'pro_device_lead_attribution') : undefined;
  const cards = useMemo(() => {
    if (!summary) return [];
    const lines = summary.lineSummaries;
    const sum = (key: 'productCount' | 'formalCount' | 'candidateCount') =>
      lines?.reduce((total, line) => total + line[key], 0);
    const prodTotal = sum('productCount');
    const prodCard = {
      id: canFin ? 'kpi-product-portfolio' : 'kpi-eng-products', t: '在管 5 线产品组合总数', i: <Layers size={15} aria-hidden />,
      v: prodTotal === undefined ? pill('warn', '未接入') : <><span className="ck-n">{prodTotal}</span>{pill('ok', `正式 ${sum('formalCount')}`)}{pill('info', `候选 ${sum('candidateCount')}`)}</>,
      m: `按产品编码去重 · 五线外 ${prodTotal === undefined ? '未接入' : summary.productPortfolio.governedProductsTotal - prodTotal} 款`,
    };
    const qualCard = {
      id: canFin ? 'kpi-quality-health' : 'kpi-eng-quality', t: '质量与缺陷健康', i: <Activity size={15} aria-hidden />,
      v: <><span className="ck-n">{q?.openIpdIssues ?? '未接入'}</span>{pill(q?.openIpdIssues ? 'warn' : 'ok', '待闭环问题')}</>,
      m: `售后 RMA 质量反馈 ${q?.rmaFeedbacksCount ?? '未接入'} 条`,
    };
    if (canFin) {
      const plr = summary.plr90dSummary;
      return [
        {
          id: 'kpi-portfolio-revenue', t: '组合净营收实绩', i: <TrendingUp size={15} aria-hidden />,
          v: revText ? <span className="ck-n">{revText}</span> : pill('warn', '未接入'),
          m: <>90 天平均实绩毛利率 {marginText ? <span>{marginText}</span> : pill('warn', '未接入')}</>,
        },
        prodCard,
        {
          id: 'kpi-plr-90d', t: '上市 90 天复盘实绩', i: <FolderKanban size={15} aria-hidden />,
          v: plr && plr.totalActualReviews > 0
            ? <><span className="ck-n">{plr.totalActualReviews}</span>{plr.verifiedCount > 0 ? pill('ok', `已核实 ${plr.verifiedCount}`) : plr.partialCount > 0 ? pill('info', '待核实') : pill('warn', '未接入')}</>
            : pill('warn', '未接入'),
          m: '按上市 90 天窗口统计已有实绩的复盘',
        },
        qualCard,
      ];
    }
    return [
      prodCard,
      {
        id: 'kpi-eng-delivery', t: '项目交付推进', i: <FolderKanban size={15} aria-hidden />,
        v: <><span className="ck-n">{d?.activeProjectsTotal ?? 0}</span>{pill('info', `已绑定 ${d?.explicitlyLinkedProjects ?? 0}`)}</>,
        m: `未绑定产品的在研项目 ${d?.unlinkedProjects ?? 0} 个`,
      },
      {
        id: 'kpi-eng-readiness', t: '项目绑定率', i: <ShieldCheck size={15} aria-hidden />,
        v: linkPct !== null ? <><span className="ck-n">{`${linkPct}%`}</span>{pill(linkPct === 100 ? 'ok' : 'warn', linkPct === 100 ? '绑定完整' : '待完善')}</> : pill('neutral', '待建项'),
        m: '已明确绑定产品的项目占在研项目的比例',
      },
      qualCard,
    ];
  }, [summary, canFin, d, q, revText, marginText, linkPct]);

  return (
    <div className="ck" data-testid="rd-biz-overview-view">
      <WorkbenchPageHeader
        title="总览"
        actions={
          <div className="ck-a">
            <Button variant="outline" size="sm" disabled={refreshing} onClick={() => void loadData(true)}>
              <RefreshCw size={13} aria-hidden />
              <span>刷新</span>
            </Button>
            <Button variant="default" size="sm" onClick={() => setDrawerOpen(true)} data-testid="rd-cockpit-open-gaps-btn">
              {openGaps > 0 ? `数据缺口清单 (${openGaps})` : '数据缺口清单'}
            </Button>
          </div>
        }
      />

      {summary && !canFin && (
        <div className="ck-sc" role="status" data-testid="rd-cockpit-engineer-scope-banner">
          <ShieldCheck size={16} aria-hidden />
          <span>当前为研发/工程视角，受限经营与财务指标已按权限隔离，仅展示产品交付与质量态</span>
        </div>
      )}

      {errorMsg && <Alert variant="destructive" onRetry={() => void loadData(true)}>{errorMsg}</Alert>}

      {loading ? (
        <div className="ck-g" role="status" aria-label="正在加载总览数据">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="ck-sk" />)}</div>
      ) : summary ? (
        <>
          <section className="ck-layer" aria-label={canFin ? '经营战略总览' : '研发交付与质量总览'}>
            <h2 className="ck-t">{canFin ? '经营战略总览' : '研发交付与质量总览'}</h2>
            <div className="ck-g">
              {cards.map((c) => (
                <article key={c.id} className="ck-k" data-testid={c.id}>
                  <div className="ck-h ck-kh"><span>{c.t}</span>{c.i}</div>
                  <div className="ck-v">{c.v}</div>
                  <div className="ck-m">{c.m}</div>
                </article>
              ))}
            </div>
          </section>

          <section className="ck-layer" aria-label={canFin ? '5 线产线经营透视' : '5 线产线交付透视'}>
            <div className="ck-h">
              <h2 className="ck-t">{canFin ? '5 线产线经营透视' : '5 线产线交付透视'}</h2>
              {canFin && <span className="ck-m">各线最近一期实绩 · planning.base_sync_records</span>}
              <Button variant="ghost" size="sm" onClick={() => onNavigatePath?.('/rd/biz/products')}>全部产品<ArrowUpRight size={14} aria-hidden /></Button>
            </div>
            <LineCards summary={summary} canFin={canFin} />
            <details className="ck-list" onToggle={(e) => setShowProducts(e.currentTarget.open)}>
              <summary>产品组合下钻 · {sorted.length} 款</summary>
              {showProducts && <Table aria-label="产品组合下钻表">
                <TableHeader><TableRow>{[...PROD_COLS, '质量态'].map((h) => <TableHead key={h} scope="col">{h}</TableHead>)}</TableRow></TableHeader>
                <TableBody>
                  {sorted.length === 0 ? (
                    <TableRow><TableCell colSpan={7}><EmptyState title="暂无可下钻产品记录" /></TableCell></TableRow>
                  ) : (
                    sorted.map((prod) => {
                      const kind = KIND[prod.lifecycle_kind] ?? KIND.candidate;
                      const cells = [
                        <button type="button" className="ck-pl" onClick={(e) => { e.stopPropagation(); goProduct(prod); }}>
                          <span>{prod.display_name}</span><span className="ck-m">{prod.product_code}</span>
                        </button>,
                        prod.parent_line_name || prod.planning_line_code || '未归属',
                        pill(kind.tone, kind.label),
                        STAGE[prod.lifecycle_stage] ?? prod.lifecycle_stage,
                        <span className="ck-num">{prod.linked_project_count ?? 0}</span>,
                        <span className="ck-num">{prod.version_count ?? 0}</span>,
                        pill(prod.quality_health_override ? 'info' : 'neutral', prod.quality_health_override || '未标注'),
                      ];
                      return (
                        <TableRow key={`${prod.product_code}:${String(prod.id ?? prod.product_code)}`} className="ck-r" onClick={() => goProduct(prod)}>
                          {cells.map((c, idx) => <TableCell key={idx}>{c}</TableCell>)}
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>}
            </details>
          </section>

          <section className="ck-layer" aria-label="研发交付与上市健康">
            <h2 className="ck-t">研发交付与上市健康</h2>
            <Delivery health={summary.deliveryHealth} />
            {canFin && (
              <div className="ck-at" data-testid="rd-cockpit-lead-attribution">
                <div className="ck-h">
                  <strong>专业设备导流归因（非叠加）</strong>
                  {leadText ? <span className="ck-num">{leadText}</span> : pill(leadGap?.status === 'not_connected' ? 'warn' : 'info', leadGap?.status === 'not_connected' ? '未接入' : '待核实')}
                </div>
                <span className="ck-m">辅助归因单独列示，不叠加计入总营收。实绩不含沙盘测算。</span>
              </div>
            )}
          </section>

          <section className="ck-layer" aria-label="数据缺口与实数接入全景">
            <h2 className="ck-t">数据缺口与实数接入全景</h2>
            <DataGapBanner
              items={gaps}
              loading={gapsLoading}
              canViewBusinessFinancials={canFin}
              title="接入状态"
              ctaLabel="展开清单"
              onOpenDetail={() => setDrawerOpen(true)}
            />
            <DataGapTable items={gaps} loading={gapsLoading} error={gapsError} canViewBusinessFinancials={canFin} onRetry={() => void loadData(true)} />
          </section>
        </>
      ) : null}

      <DataGapDrawer open={drawerOpen} onOpenChange={setDrawerOpen} items={gaps} loading={gapsLoading} error={gapsError} canViewBusinessFinancials={canFin} onRetry={() => void loadData(true)} />
    </div>
  );
}
