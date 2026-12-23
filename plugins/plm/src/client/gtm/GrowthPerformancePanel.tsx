import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { AlertTriangle, Lock, RefreshCw } from 'lucide-react';
import type { PostLaunchReviewRecord } from '../../shared/commercial-loop/index';
import type {
  RdDataGapRegistryItem,
  RdMetricGapActionRecord,
  RdProductLeadAttributionRecord,
} from '../../shared/product-workbench/index';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import type {
  GrowthSummaryResponse,
  GtmApiClient,
  LeadAttributionUpsertInput,
  PlrConvertGapToActionInput,
} from './gtmApi';
import {
  GrowthGapLoopSection,
  GrowthLeadAttributionSection,
  type GapLoopDisplayMeta,
} from './GrowthPerformanceSections';

export interface GrowthPerformancePanelProps {
  api: GtmApiClient;
  canWrite?: boolean;
  canViewBusinessFinancials?: boolean;
  productId?: string | number | null;
  productName?: string | null;
  onNavigatePath?: (path: string) => void;
  onDataChanged?: () => void;
}

const COMPLETENESS_META = {
  verified: { label: '已核实', tone: 'ok' as const },
  partial: { label: '待核实', tone: 'warn' as const },
  unconnected: { label: '未接入', tone: 'neutral' as const },
};

function parsePositiveInt(value: string | number | null | undefined): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

function formatMoneyK(v: number): string {
  const sign = v < 0 ? '-' : '';
  return `${sign}¥${Math.abs(v).toLocaleString('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}k`;
}

function formatPct(v: number): string {
  return `${v.toFixed(1)}%`;
}

function formatInt(v: number): string {
  return v.toLocaleString('zh-CN');
}

export const GrowthPerformancePanel: React.FC<GrowthPerformancePanelProps> = ({
  api,
  canWrite = false,
  canViewBusinessFinancials = false,
  productId,
  productName,
  onNavigatePath,
  onDataChanged,
}) => {
  const numericProductId = parsePositiveInt(productId);
  const swrScopeKey = useSwrScopeKey();
  const cacheKey = `gtm:perf:${canViewBusinessFinancials ? '1' : '0'}:${numericProductId ?? 'all'}`;

  type PerfBundle = {
    growthSummary: GrowthSummaryResponse | null;
    plrs: PostLaunchReviewRecord[];
    leadItems: RdProductLeadAttributionRecord[];
    leadNotice: string;
    leadAssistRevK: number | null;
    gapActions: RdMetricGapActionRecord[];
    dataGaps: RdDataGapRegistryItem[];
  };
  const initialCached = getCached<PerfBundle>(swrScopeKey, cacheKey);

  const [growthSummary, setGrowthSummary] = useState<GrowthSummaryResponse | null>(initialCached?.growthSummary ?? null);
  const [plrs, setPlrs] = useState<PostLaunchReviewRecord[]>(initialCached?.plrs ?? []);
  const [leadItems, setLeadItems] = useState<RdProductLeadAttributionRecord[]>(initialCached?.leadItems ?? []);
  const [leadNotice, setLeadNotice] = useState(initialCached?.leadNotice ?? '引流协同单独列示，不重复计入产品净收入');
  const [leadAssistRevK, setLeadAssistRevK] = useState<number | null>(initialCached?.leadAssistRevK ?? null);
  const [gapActions, setGapActions] = useState<RdMetricGapActionRecord[]>(initialCached?.gapActions ?? []);
  const [gapMetaById, setGapMetaById] = useState<Record<number, GapLoopDisplayMeta>>({});
  const [dataGaps, setDataGaps] = useState<RdDataGapRegistryItem[]>(initialCached?.dataGaps ?? []);

  const [loading, setLoading] = useState(!initialCached);
  const hasDataRef = useRef(Boolean(initialCached));
  hasDataRef.current = Boolean(growthSummary || plrs.length > 0 || leadItems.length > 0);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const loadData = useCallback(async (forceRefresh = false) => {
    if (!hasDataRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const bundle = await swrFetch<PerfBundle>(
        swrScopeKey,
        cacheKey,
        async () => {
          // Strictly fail-closed: when !canViewBusinessFinancials, fire ZERO financial APIs!
          if (!canViewBusinessFinancials) {
            const summaryRes = api.getGrowthSummary
              ? await api.getGrowthSummary({ includeFinancials: false })
              : null;
            return {
              growthSummary: summaryRes,
              plrs: [],
              leadItems: [],
              leadNotice: '引流协同单独列示，不重复计入产品净收入',
              leadAssistRevK: null,
              gapActions: [],
              dataGaps: [],
            };
          }

          const [summaryRes, plrRes, leadRes, gapActionRes, gapRegRes] = await Promise.all([
            api.getGrowthSummary ? api.getGrowthSummary({ includeFinancials: true }) : Promise.resolve(null),
            api.listPostLaunchReviews
              ? api.listPostLaunchReviews(numericProductId ? { product_id: numericProductId } : {})
              : Promise.resolve({ items: [], total: 0 }),
            api.listLeadAttributions
              ? api.listLeadAttributions(numericProductId ? { source_product_id: numericProductId } : {})
              : Promise.resolve({
                  items: [],
                  total: 0,
                  nonAdditiveNotice: '引流协同单独列示，不重复计入产品净收入',
                  proLeadAssistRevenueK: null,
                }),
            api.listPlrGapActions
              ? api.listPlrGapActions(numericProductId ? { product_id: numericProductId } : {})
              : Promise.resolve({ items: [], total: 0 }),
            api.listDataGapRegistry
              ? api.listDataGapRegistry({ domain: 'commercial' })
              : Promise.resolve({
                  items: [],
                  total: 0,
                  summary: { connected: 0, pending_verify: 0, not_connected: 0 },
                  financialsRestricted: false,
                }),
          ]);

          return {
            growthSummary: summaryRes,
            plrs: plrRes.items,
            leadItems: leadRes.items,
            leadNotice: leadRes.nonAdditiveNotice || '引流协同单独列示，不重复计入产品净收入',
            leadAssistRevK: leadRes.proLeadAssistRevenueK,
            gapActions: gapActionRes.items,
            dataGaps: gapRegRes.items,
          };
        },
        { forceRefresh },
      );

      setGrowthSummary(bundle.growthSummary);
      setPlrs(bundle.plrs);
      setLeadItems(bundle.leadItems);
      setLeadNotice(bundle.leadNotice);
      setLeadAssistRevK(bundle.leadAssistRevK);
      setGapActions(bundle.gapActions);
      setDataGaps(bundle.dataGaps);
    } catch (err) {
      setErrorMsg(errorText(err, '加载产品商业表现数据失败'));
    } finally {
      setLoading(false);
    }
  }, [api, cacheKey, canViewBusinessFinancials, numericProductId, swrScopeKey]);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const activePlr = useMemo(
    () => plrs.find((p) => p.review_window === 'day_90') ?? plrs[0] ?? null,
    [plrs],
  );

  const gapRegistryMap = useMemo(() => {
    const map = new Map<string, RdDataGapRegistryItem>();
    for (const item of dataGaps) map.set(item.metric_key, item);
    return map;
  }, [dataGaps]);

  const renderNullableMetric = (
    value: number | null | undefined,
    formatter: (v: number) => string,
    registryKey: string,
    fallbackSource: string,
  ) => {
    if (value !== null && value !== undefined && Number.isFinite(value)) {
      return {
        node: <span className="sw-growth-kpi-value">{formatter(value)}</span>,
        sourceHint: null,
      };
    }
    const gap = gapRegistryMap.get(registryKey);
    const pending = gap?.status === 'pending_verify';
    return {
      node: (
        <StatusPill tone={pending ? 'warn' : 'neutral'}>
          {pending ? '待核实' : '未接入'}
        </StatusPill>
      ),
      sourceHint: gap
        ? `来源：${gap.sourceSystem} · ${gap.gapDescription}`
        : `来源：${fallbackSource} · 实绩字段为空（严禁折算为 0）`,
    };
  };

  const handleLeadUpsert = async (input: LeadAttributionUpsertInput) => {
    if (!api.upsertLeadAttribution) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      await api.upsertLeadAttribution(input);
      setStatusNotice('已保存专业设备导流协同归因记录（非叠加口径）');
      await loadData();
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '保存专业设备导流归因失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleConvertGap = async (input: PlrConvertGapToActionInput) => {
    if (!api.convertPlrGapToAction) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const res = await api.convertPlrGapToAction(input);
      const reqCode = typeof res.requirement?.req_code === 'string' ? res.requirement.req_code : undefined;
      const taskCode = typeof res.task?.task_code === 'string' ? res.task.task_code : undefined;
      setGapMetaById((prev) => ({
        ...prev,
        [res.gapAction.id]: { reqCode, taskCode, idempotentHit: res.idempotentHit },
      }));
      setGapActions((prev) => {
        const exists = prev.some((g) => g.id === res.gapAction.id);
        return exists
          ? prev.map((g) => (g.id === res.gapAction.id ? res.gapAction : g))
          : [res.gapAction, ...prev];
      });
      setStatusNotice(
        res.idempotentHit
          ? `幂等命中：已复用既有改进闭环（${reqCode ?? `需求 #${res.gapAction.requirement_id}`} / ${taskCode ?? `任务 #${res.gapAction.verification_task_id}`}），未重复建单`
          : `已创建改进需求 ${reqCode ?? `#${res.gapAction.requirement_id}`} 与验证任务 ${taskCode ?? `#${res.gapAction.verification_task_id}`}`,
      );
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '转改进需求并指派验证任务失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleReopenVerification = async (ga: RdMetricGapActionRecord) => {
    if (!api.reopenPlrGapVerification) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const res = await api.reopenPlrGapVerification({
        gap_action_id: ga.id,
        expected_lock_version: ga.lock_version,
        assignee_user_id: ga.assignee_user_id || undefined,
        reason: '复测实绩仍未达基线，发起独立复验',
      });
      const taskCode = typeof res.task?.task_code === 'string' ? res.task.task_code : undefined;
      setGapMetaById((prev) => ({
        ...prev,
        [res.gapAction.id]: {
          ...prev[res.gapAction.id],
          taskCode: taskCode ?? prev[res.gapAction.id]?.taskCode,
          idempotentHit: false,
        },
      }));
      setGapActions((prev) => prev.map((item) => (item.id === res.gapAction.id ? res.gapAction : item)));
      setStatusNotice(`已发起第 ${res.verificationRound} 轮独立复验（${taskCode ?? `任务 #${res.gapAction.verification_task_id}`}）`);
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '发起独立复验失败'));
    } finally {
      setBusy(false);
    }
  };

  if (!canViewBusinessFinancials) {
    const lr = growthSummary?.launchReadiness;
    const vp = growthSummary?.valuePropositions;
    return (
      <div className="sw-growth-root" data-growth-panel="performance">
        <section className="sw-growth-card" data-growth-nonfinancial-milestones="true">
          <div className="sw-growth-card-header">
            <div>
              <h2 className="sw-growth-title">
                上市交付与采用里程碑{productName ? ` · ${productName}` : ''}
              </h2>
              <p className="sw-growth-subtitle">工程与研发角色可见非财务上市就绪度、卖点核验与交付进展</p>
            </div>
            <Button variant="outline" size="sm" disabled={loading} onClick={() => void loadData()}>
              <RefreshCw size={14} />刷新
            </Button>
          </div>
          <div className="sw-growth-kpi-grid">
            <div className="sw-growth-kpi-card">
              <div className="sw-growth-kpi-label">上市计划总数</div>
              <div className="sw-growth-kpi-value">{lr ? formatInt(lr.total) : '--'}</div>
              <div className="sw-growth-kpi-meta">已上市 {lr ? lr.launched : '--'} · GA 就绪 {lr ? lr.ready_for_ga : '--'}</div>
            </div>
            <div className="sw-growth-kpi-card">
              <div className="sw-growth-kpi-label">平均 GA 就绪度</div>
              <div className="sw-growth-kpi-value">{lr ? `${lr.avg_readiness_score}%` : '--'}</div>
              <div className="sw-growth-kpi-meta">当前阻塞项 {lr ? lr.total_blocking_items : '--'}</div>
            </div>
            <div className="sw-growth-kpi-card">
              <div className="sw-growth-kpi-label">已核验卖点资产</div>
              <div className="sw-growth-kpi-value">{vp ? formatInt(vp.verified) : '--'}</div>
              <div className="sw-growth-kpi-meta">共 {vp ? vp.total : '--'} 条价值主张</div>
            </div>
          </div>
        </section>

        <section className="sw-growth-locked-box" data-growth-financials-locked="true">
          <Lock size={20} />
          <StatusPill tone="warn">财务与经营实绩受限</StatusPill>
          <strong>90 天财务实绩、毛利率、订阅 ARR 与导流金额仅限经营/规划/管理角色可见</strong>
          <p className="sw-growth-subtitle">当前角色仅加载非财务上市交付与采用里程碑，不发起任何财务与复盘金额接口请求。</p>
        </section>
      </div>
    );
  }

  const completenessKey = activePlr?.data_completeness_status ?? 'unconnected';
  const completenessBadge = COMPLETENESS_META[completenessKey] ?? COMPLETENESS_META.unconnected;

  const kpiCards = [
    {
      key: 'actual_units',
      label: '90 天实际销量',
      ...renderNullableMetric(activePlr?.actual_units, (v) => `${formatInt(v)} 台`, 'post_launch_90d_actuals', 'ERP 发货实绩'),
      meta: activePlr?.planned_units != null ? `计划 ${formatInt(activePlr.planned_units)} 台` : '计划销量待补充',
    },
    {
      key: 'actual_activated_units',
      label: '激活设备数',
      ...renderNullableMetric(activePlr?.actual_activated_units, (v) => `${formatInt(v)} 台`, 'post_launch_90d_actuals', '设备激活台账'),
      meta: '上市 90 天窗口累计激活',
    },
    {
      key: 'actual_net_revenue_k',
      label: '单品净营收（直营口径）',
      ...renderNullableMetric(activePlr?.actual_net_revenue_k, formatMoneyK, 'sku_net_revenue', 'ERP / 财务核算'),
      meta: '不含专业设备引流协同',
    },
    {
      key: 'actual_gross_margin_pct',
      label: '实际毛利率',
      ...renderNullableMetric(activePlr?.actual_gross_margin_pct, formatPct, 'sku_gross_margin', 'ERP / 成本核算'),
      meta: activePlr ? `商业论证计划 ${formatPct(activePlr.planned_margin_pct)}` : '待绑定商业论证',
    },
    {
      key: 'actual_investment_k',
      label: '研发 + GTM 实际投入',
      ...renderNullableMetric(
        activePlr?.actual_rd_investment_k != null || activePlr?.actual_gtm_investment_k != null
          ? (activePlr?.actual_rd_investment_k ?? 0) + (activePlr?.actual_gtm_investment_k ?? 0)
          : null,
        formatMoneyK,
        'product_rd_investment',
        '财务项目核算',
      ),
      meta: `研发 ${activePlr?.actual_rd_investment_k != null ? formatMoneyK(activePlr.actual_rd_investment_k) : '未接入'} · GTM ${activePlr?.actual_gtm_investment_k != null ? formatMoneyK(activePlr.actual_gtm_investment_k) : '未接入'}`,
    },
    {
      key: 'actual_sub_conversion_pct',
      label: '订阅转化率',
      ...renderNullableMetric(activePlr?.actual_sub_conversion_pct, formatPct, 'subscription_conversion_arr', '订阅计费平台'),
      meta: activePlr?.actual_paid_subscribers != null
        ? `付费订阅 ${formatInt(activePlr.actual_paid_subscribers)} 户`
        : '付费订阅数未接入',
    },
    {
      key: 'actual_arr_k',
      label: '年度经常性收入 (ARR)',
      ...renderNullableMetric(activePlr?.actual_arr_k, formatMoneyK, 'subscription_conversion_arr', '订阅计费平台'),
      meta: activePlr?.actual_recognized_sub_rev_k != null
        ? `已确认订阅收入 ${formatMoneyK(activePlr.actual_recognized_sub_rev_k)}`
        : '订阅确认收入未接入',
    },
  ];

  return (
    <div className="sw-growth-root" data-growth-panel="performance">
      {errorMsg && (
        <div role="alert" className="sw-growth-notice sw-growth-notice-danger">
          <AlertTriangle size={15} />
          <span>{errorMsg}</span>
        </div>
      )}
      {statusNotice && (
        <div role="status" className="sw-growth-notice sw-growth-notice-info">
          <span>{statusNotice}</span>
        </div>
      )}

      <section className="sw-growth-card" data-growth-actuals-section="true">
        <div className="sw-growth-card-header">
          <div>
            <h2 className="sw-growth-title">
              上市 90 天产品商业实绩{productName ? ` · ${productName}` : ''}
              <StatusPill tone={completenessBadge.tone}>{completenessBadge.label}</StatusPill>
            </h2>
            <p className="sw-growth-subtitle">
              严守零伪造实绩红线：未接入数据一律显式标记「未接入 / 待核实」，严禁折算为 0。
            </p>
          </div>
          <Button variant="outline" size="sm" disabled={loading} onClick={() => void loadData()}>
            <RefreshCw size={14} />刷新实绩
          </Button>
        </div>

        <div className="sw-growth-kpi-grid" data-growth-actuals-grid="true">
          {kpiCards.map((kpi) => (
            <div key={kpi.key} className="sw-growth-kpi-card" data-growth-kpi={kpi.key}>
              <div className="sw-growth-kpi-label">{kpi.label}</div>
              <div>{kpi.node}</div>
              <div className="sw-growth-kpi-meta">{kpi.sourceHint ?? kpi.meta}</div>
            </div>
          ))}
        </div>
      </section>

      <GrowthLeadAttributionSection
        leadItems={leadItems}
        leadNotice={leadNotice}
        leadAssistRevK={leadAssistRevK}
        numericProductId={numericProductId}
        canWrite={canWrite}
        busy={busy}
        onUpsert={api.upsertLeadAttribution ? handleLeadUpsert : undefined}
      />

      <GrowthGapLoopSection
        plrs={plrs}
        activePlr={activePlr}
        numericProductId={numericProductId}
        gapActions={gapActions}
        gapMetaById={gapMetaById}
        canWrite={canWrite}
        busy={busy}
        onConvert={api.convertPlrGapToAction ? handleConvertGap : undefined}
        onReopen={api.reopenPlrGapVerification ? handleReopenVerification : undefined}
        onNavigatePath={onNavigatePath}
      />
    </div>
  );
};
