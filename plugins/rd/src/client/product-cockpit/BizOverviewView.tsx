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

const n = (v: unknown) => Number(v ?? 0);
const fmtK = (v: number | null | undefined) =>
  typeof v === 'number' && Number.isFinite(v) ? `¥${v.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 千元` : null;
const fmtPct = (v: number | null | undefined) =>
  typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(1)}%` : null;

const DATE_METRIC_COL_RE = /(?:日|日期|时间|起始|截止|date|time|_at$|At$)/i;
const CST_OFFSET_MS = 8 * 60 * 60 * 1000;
function formatLineMetricCell(colKey: string, value: number): string {
  if (
    Number.isInteger(value) &&
    value >= 1_000_000_000_000 &&
    value <= 4_102_444_800_000 &&
    DATE_METRIC_COL_RE.test(colKey)
  ) {
    const d = new Date(value + CST_OFFSET_MS);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function sanitizeSummary(raw: BizOverviewSummaryResponse | undefined, canFin: boolean): BizOverviewSummaryResponse | null {
  if (!raw) return null;
  const { productPortfolio: p, deliveryHealth: d, qualityHealth: q } = raw;
  const governedCards = p?.governedCardsCount !== undefined ? n(p.governedCardsCount) : n(p?.governedProductsTotal);
  const base: BizOverviewNonFinancialSummary = {
    financialsRestricted: !canFin || Boolean(raw.financialsRestricted),
    productPortfolio: {
      governedProductsTotal: n(p?.governedProductsTotal), formalCount: n(p?.formalCount),
      candidateCount: n(p?.candidateCount), governedCardsCount: governedCards,
      authoritativeLinesCount: n(p?.authoritativeLinesCount),
      authoritativeModelsCount: n(p?.authoritativeModelsCount),
    },
    deliveryHealth: {
      activeProjectsTotal: n(d?.activeProjectsTotal), explicitlyLinkedProjects: n(d?.explicitlyLinkedProjects),
      unlinkedProjects: n(d?.unlinkedProjects),
    },
    qualityHealth: { openIpdIssues: n(q?.openIpdIssues), rmaFeedbacksCount: n(q?.rmaFeedbacksCount) },
  };
  return canFin
    ? {
        ...base, dataMode: raw.dataMode ?? 'actual',
        portfolioNetRevenueK: raw.portfolioNetRevenueK ?? null,
        directProductRevenueK: raw.directProductRevenueK ?? null,
        proLeadAssistRevenueK: raw.proLeadAssistRevenueK ?? null,
        avgActualGrossMarginPct: raw.avgActualGrossMarginPct ?? null,
        plr90dSummary: raw.plr90dSummary,
        lineFinancials: Array.isArray(raw.lineFinancials) ? raw.lineFinancials : [],
      }
    : base;
}

export function BizOverviewView({
  canViewBusinessFinancials: canFin,
  onNavigateProduct,
  onNavigateGrowth,
  onNavigatePath,
  initialSummary,
  initialGaps,
  initialProducts,
}: BizOverviewViewProps) {
  useProductCockpitStyles();
  const swrScopeKey = useSwrScopeKey();

  const cachedSummary = initialSummary === undefined
    ? getCached<BizOverviewSummaryResponse>(swrScopeKey, 'biz:overview')
    : undefined;
  const cachedGaps = initialGaps === undefined
    ? getCached<DataGapRegistryListResponse>(swrScopeKey, 'biz:gaps:all')
    : undefined;
  const cachedCatalog = initialProducts === undefined && initialSummary === undefined
    ? getCached<ProductCatalogListResponse>(swrScopeKey, 'product:catalog')
    : undefined;

  const [summary, setSummary] = useState<BizOverviewSummaryResponse | null>(() =>
    sanitizeSummary(initialSummary ?? cachedSummary, canFin),
  );
  const [gaps, setGaps] = useState<RdDataGapRegistryItem[]>(() =>
    filterDataGapsByRole(
      Array.isArray(initialGaps) ? initialGaps : (initialGaps?.items ?? cachedGaps?.items),
      canFin,
    ),
  );
  const [products, setProducts] = useState<RdProductRecord[]>(() =>
    Array.isArray(initialProducts)
      ? initialProducts
      : (initialProducts?.items ?? cachedCatalog?.items ?? []),
  );
  const [loading, setLoading] = useState(!initialSummary && !cachedSummary);
  const [refreshing, setRefreshing] = useState(false);
  const [gapsLoading, setGapsLoading] = useState(!initialGaps && !cachedGaps);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gapsError, setGapsError] = useState<string | null>(null);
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
          .then((r) => { if (gen === genRef.current) setSummary(sanitizeSummary(r, canFin)); })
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
          .then((r) => { if (gen === genRef.current) setGaps(filterDataGapsByRole(r.items, canFin)); })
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
          .then((r) => { if (gen === genRef.current) setProducts(Array.isArray(r.items) ? r.items : []); })
          .catch(() => undefined),
      );
    }
    await Promise.all(jobs);
    if (gen === genRef.current) setRefreshing(false);
  }, [canFin, initialSummary, initialGaps, initialProducts, swrScopeKey]);

  useEffect(() => {
    setSummary((prev) => (prev ? sanitizeSummary(prev, canFin) : prev));
    setGaps((prev) => filterDataGapsByRole(prev, canFin));
  }, [canFin]);
  useEffect(() => { void loadData(); }, [loadData]);

  const gapSummary = useMemo(() => summarizeDataGaps(gaps), [gaps]);
  const openGaps = gapSummary.not_connected + gapSummary.pending_verify;
  const sorted = useMemo(
    () => [...products].sort((a, b) => a.lifecycle_kind !== b.lifecycle_kind ? (a.lifecycle_kind === 'formal' ? -1 : 1) : (b.linked_project_count ?? 0) - (a.linked_project_count ?? 0)),
    [products],
  );
  const goProduct = (prod: RdProductRecord) => {
    const id = prod.id ?? prod.product_code;
    if (onNavigateProduct) onNavigateProduct(id);
    else onNavigatePath?.(`/rd/biz/products/${encodeURIComponent(String(id))}`);
  };

  const p = summary?.productPortfolio;
  const d = summary?.deliveryHealth;
  const q = summary?.qualityHealth;
  const linkPct = d && d.activeProjectsTotal > 0 ? Math.round((d.explicitlyLinkedProjects / d.activeProjectsTotal) * 100) : null;
  const revText = canFin ? fmtK(summary?.portfolioNetRevenueK) : null;
  const marginText = canFin ? fmtPct(summary?.avgActualGrossMarginPct) : null;
  const leadText = canFin ? fmtK(summary?.proLeadAssistRevenueK) : null;
  const leadGap = canFin ? gaps.find((i) => i.metric_key === 'pro_device_lead_attribution') : undefined;
  const lineRows = canFin ? (summary?.lineFinancials ?? []) : [];
  const lineCols = useMemo(() => [...new Set(lineRows.flatMap((r) => Object.keys(r.metrics ?? {})))], [lineRows]);

  const cards = useMemo(() => {
    if (!summary) return [];
    const prodTotal = (p?.governedProductsTotal ?? 0) > 0 ? (p?.governedProductsTotal ?? 0) : (p?.authoritativeModelsCount ?? 0);
    const prodCard = {
      id: canFin ? 'kpi-product-portfolio' : 'kpi-eng-products', t: '在管产品组合', i: <Layers size={15} aria-hidden />,
      v: <><span className="ck-n">{prodTotal}</span>{pill('ok', `正式 ${p?.formalCount ?? 0}`)}{pill('info', `候选 ${p?.candidateCount ?? 0}`)}</>,
      m: `权威产品线 ${p?.authoritativeLinesCount ?? 0} 条 · 已建治理卡 ${p?.governedCardsCount ?? 0} 款`,
    };
    const qualCard = {
      id: canFin ? 'kpi-quality-health' : 'kpi-eng-quality', t: '质量与缺陷健康', i: <Activity size={15} aria-hidden />,
      v: <><span className="ck-n">{q?.openIpdIssues ?? 0}</span>{pill((q?.openIpdIssues ?? 0) > 0 ? 'warn' : 'ok', (q?.openIpdIssues ?? 0) > 0 ? '待闭环问题' : canFin ? '无阻塞问题' : '健康')}</>,
      m: `售后 RMA 质量反馈 ${q?.rmaFeedbacksCount ?? 0} 条`,
    };
    if (canFin) {
      const plr = summary.plr90dSummary;
      return [
        {
          id: 'kpi-portfolio-revenue', t: '组合直接净营收（实绩）', i: <TrendingUp size={15} aria-hidden />,
          v: revText ? <span className="ck-n">{revText}</span> : pill('warn', '未接入'),
          m: <>平均实绩毛利率：{marginText ? <span>{marginText}</span> : pill('warn', '未接入')}</>,
        },
        prodCard,
        {
          id: 'kpi-plr-90d', t: '上市 90 天复盘实绩', i: <FolderKanban size={15} aria-hidden />,
          v: plr && plr.totalActualReviews > 0
            ? <><span className="ck-n">{plr.totalActualReviews}</span>{plr.verifiedCount > 0 ? pill('ok', `已核实 ${plr.verifiedCount}`) : plr.partialCount > 0 ? pill('info', '待核实') : pill('warn', '未接入')}</>
            : pill('warn', '未接入'),
          m: `在研项目 ${d?.activeProjectsTotal ?? 0} 个（显式绑定 ${d?.explicitlyLinkedProjects ?? 0} · 未绑定 ${d?.unlinkedProjects ?? 0}）`,
        },
        qualCard,
      ];
    }
    return [
      prodCard,
      {
        id: 'kpi-eng-delivery', t: '项目交付推进', i: <FolderKanban size={15} aria-hidden />,
        v: <><span className="ck-n">{d?.activeProjectsTotal ?? 0}</span>{pill('info', `已绑定 ${d?.explicitlyLinkedProjects ?? 0}`)}</>,
        m: `待建立产品显式绑定项目 ${d?.unlinkedProjects ?? 0} 个`,
      },
      {
        id: 'kpi-eng-readiness', t: '评审与绑定就绪', i: <ShieldCheck size={15} aria-hidden />,
        v: linkPct !== null ? <><span className="ck-n">{`${linkPct}%`}</span>{pill(linkPct >= 80 ? 'ok' : 'warn', linkPct >= 80 ? '绑定完整' : '待完善')}</> : pill('neutral', '待建项'),
        m: '依据产品-项目显式桥表实时统计，不按名称模糊关联',
      },
      qualCard,
    ];
  }, [summary, canFin, p, d, q, revText, marginText, linkPct]);

  return (
    <div className="ck" data-testid="rd-biz-overview-view">
      <WorkbenchPageHeader
        title="经营总览"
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

      {!canFin && (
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
          <section className="ck-g" aria-label={canFin ? '经营与组合关键指标' : '产品交付与质量概览'}>
            {cards.map((c) => (
              <div key={c.id} className="ck-k" data-testid={c.id}>
                <div className="ck-h ck-kh"><span>{c.t}</span>{c.i}</div>
                <div className="ck-v">{c.v}</div>
                <div className="ck-m">{c.m}</div>
              </div>
            ))}
          </section>

          {canFin && (
            <>
              <div className="ck-at" data-testid="rd-cockpit-lead-attribution">
                <div className="ck-h">
                  <strong>专业设备导流归因（非叠加）</strong>
                  {leadText ? <span className="ck-num">{leadText}</span> : pill(leadGap?.status === 'not_connected' ? 'warn' : 'info', leadGap?.status === 'not_connected' ? '未接入' : '待核实')}
                </div>
                <span className="ck-m">辅助归因严格与组合直接净营收分列，不叠加计入总营收；商业沙盘测算亦不计入实绩汇总。</span>
              </div>

              <section className="ck-s" aria-label="产品线实绩同步">
                <div className="ck-h">
                  <div>
                    <h2 className="ck-t">产品线级实绩（规划底座只读同步）</h2>
                    <div className="ck-m">来源：planning.base_sync_records；缺失字段保持空值并标记未接入</div>
                  </div>
                  {lineRows.length === 0 && pill('warn', '未接入')}
                </div>
                {lineRows.length > 0 ? (
                  <Table aria-label="产品线级实绩表">
                    <TableHeader><TableRow>{['产品线', '财年', ...lineCols].map((h) => <TableHead key={h} scope="col">{h}</TableHead>)}</TableRow></TableHeader>
                    <TableBody>
                      {lineRows.map((row) => (
                        <TableRow key={`${row.tableId}:${row.recordId}`}>
                          <TableCell>{row.lineName || '未标注'}</TableCell>
                          <TableCell className="ck-num">{row.fiscalYear || '—'}</TableCell>
                          {lineCols.map((k) => {
                            const v = row.metrics?.[k];
                            return (
                              <TableCell key={k} className="ck-num">
                                {typeof v === 'number' && Number.isFinite(v) ? formatLineMetricCell(k, v) : pill('warn', '未接入')}
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : <EmptyState title="暂未同步产品线级规划实绩" description="未接入期间保持空值而不以 0 替代。" />}
              </section>
            </>
          )}

          <section className="ck-s" aria-label="产品组合下钻清单">
            <div className="ck-h">
              <div>
                <h2 className="ck-t">{canFin ? '产品组合与投资矩阵下钻' : '产品组合与交付清单'}</h2>
                <div className="ck-m">点击任意产品直接进入产品主档详情与版本轨道</div>
              </div>
              <Button variant="ghost" size="sm" onClick={() => onNavigatePath?.('/rd/biz/products')}>全部产品<ArrowUpRight size={14} aria-hidden /></Button>
            </div>
            <Table aria-label="产品组合下钻表">
              <TableHeader><TableRow>{[...PROD_COLS, canFin ? '实绩 / 质量态' : '质量态'].map((h) => <TableHead key={h} scope="col">{h}</TableHead>)}</TableRow></TableHeader>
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
                      pill(prod.quality_health_override ? 'info' : 'ok', prod.quality_health_override || '正常'),
                    ];
                    return (
                      <TableRow key={`${prod.product_code}:${String(prod.id ?? prod.product_code)}`} className="ck-r" onClick={() => goProduct(prod)}>
                        {cells.map((c, idx) => <TableCell key={idx}>{c}</TableCell>)}
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
            {canFin && <div className="ck-m">注：专业设备导流归因单独核算，不与上述单品直接净营收叠加；未接入财务实绩保持空值而非 0。</div>}
          </section>

          <DataGapBanner
            items={gaps}
            loading={gapsLoading}
            canViewBusinessFinancials={canFin}
            title={canFin ? '经营与研发数据接入缺口动态台账' : '工程与质量数据接入缺口动态台账'}
            onOpenDetail={() => setDrawerOpen(true)}
          />
        </>
      ) : null}

      <DataGapDrawer open={drawerOpen} onOpenChange={setDrawerOpen} items={gaps} loading={gapsLoading} error={gapsError} canViewBusinessFinancials={canFin} onRetry={() => void loadData(true)} />
    </div>
  );
}
