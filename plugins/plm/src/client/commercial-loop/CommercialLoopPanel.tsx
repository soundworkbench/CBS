import { Alert, Button } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type {
  BusinessCaseCreateInput,
  BusinessCaseRecord,
  PostLaunchReviewCreateInput,
  PostLaunchReviewRecord,
  RoadmapDelayPropagationAlert,
  RoadmapDependencyCreateInput,
  RoadmapDependencyRecord,
  ScenarioComparisonResult,
} from '../../shared/commercial-loop/index';
import { BusinessCaseSection } from './BusinessCaseSection';
import {
  useCommercialLoopApi,
  type CommercialLoopApiClient,
} from './commercialLoopApi';
import { PostLaunchReviewSection } from './PostLaunchReviewSection';
import { RoadmapDepsSection } from './RoadmapDepsSection';
import {
  CL_BORDER,
  CL_TOKENS,
  formatMoneyK,
  mutedBoxStyle,
} from './styles';

export type CommercialLoopTabKey = 'business_cases' | 'roadmap_deps' | 'post_launch_reviews';

export interface CommercialSaveOutcome {
  ok: boolean;
  saved: boolean;
  refreshed: boolean;
}

export interface CommercialLoopPanelProps {
  initialTab?: CommercialLoopTabKey;
  initialProjectCode?: string;
  apiClient?: CommercialLoopApiClient;
}

const TABS: Array<{ key: CommercialLoopTabKey; label: string; title: string }> = [
  { key: 'business_cases', label: '商业论证', title: '① 商业论证与 P&L/NPV' },
  { key: 'roadmap_deps', label: '路标依赖', title: '② 多代路标依赖红线' },
  { key: 'post_launch_reviews', label: '上市复盘', title: '③ 上市后商业复盘' },
];

export const CommercialLoopPanel: React.FC<CommercialLoopPanelProps> = ({
  initialTab = 'business_cases',
  initialProjectCode = '',
  apiClient,
}) => {
  const hookApi = useCommercialLoopApi();
  const api = apiClient ?? hookApi;

  const [activeTab, setActiveTab] = useState<CommercialLoopTabKey>(initialTab);
  const [selectedProjectCode, setSelectedProjectCode] = useState(initialProjectCode);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const reqSeqRef = useRef(0);
  const comparisonSeqRef = useRef(0);
  const selectedProjectCodeRef = useRef(initialProjectCode);

  const [businessCases, setBusinessCases] = useState<BusinessCaseRecord[]>([]);
  const [comparison, setComparison] = useState<ScenarioComparisonResult | null>(null);
  const [roadmapDeps, setRoadmapDeps] = useState<RoadmapDependencyRecord[]>([]);
  const [roadmapAlerts, setRoadmapAlerts] = useState<RoadmapDelayPropagationAlert[]>([]);
  const [plrs, setPlrs] = useState<PostLaunchReviewRecord[]>([]);

  const loadComparison = useCallback(
    async (code: string) => {
      const seq = ++comparisonSeqRef.current;
      const trimmed = code.trim();
      if (!trimmed) {
        setComparison(null);
        return;
      }
      try {
        const res = await api.compareBusinessCases(trimmed);
        if (seq !== comparisonSeqRef.current) return;
        setComparison(res);
      } catch {
        if (seq !== comparisonSeqRef.current) return;
        setComparison(null);
      }
    },
    [api],
  );

  const loadAll = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setErrorBanner(null);
    try {
      const [bcRes, depRes, plrRes] = await Promise.all([
        api.listBusinessCases(),
        api.listRoadmapDeps(),
        api.listPostLaunchReviews(),
      ]);
      if (seq !== reqSeqRef.current) return { ok: true };

      setBusinessCases(bcRes.items);
      setRoadmapDeps(depRes.items);
      setRoadmapAlerts(depRes.alerts);
      setPlrs(plrRes.items);

      const nextCode = selectedProjectCodeRef.current || bcRes.items[0]?.project_code || '';
      if (nextCode) {
        selectedProjectCodeRef.current = nextCode;
        setSelectedProjectCode(nextCode);
        await loadComparison(nextCode);
      } else {
        await loadComparison('');
      }
      return { ok: true };
    } catch (err) {
      if (seq !== reqSeqRef.current) return { ok: true };
      const msg = errorText(err, '加载规划×研发商业闭环数据失败');
      setErrorBanner(msg);
      return { ok: false, error: msg };
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, [api, loadComparison]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSelectProjectCode = useCallback(
    (code: string) => {
      selectedProjectCodeRef.current = code;
      setSelectedProjectCode(code);
      void loadComparison(code);
    },
    [loadComparison],
  );

  const handleCreateBusinessCase = useCallback(
    async (input: BusinessCaseCreateInput): Promise<CommercialSaveOutcome> => {
      setBusy(true);
      setErrorBanner(null);
      try {
        await api.createBusinessCase(input);
      } catch (err) {
        setErrorBanner(errorText(err, '创建商业论证失败'));
        setBusy(false);
        return { ok: false, saved: false, refreshed: false };
      }
      selectedProjectCodeRef.current = input.project_code;
      setSelectedProjectCode(input.project_code);
      const refreshRes = await loadAll();
      if (!refreshRes.ok) {
        setErrorBanner(`商业论证已写入，但刷新列表失败：${refreshRes.error ?? '请手动刷新'}`);
      }
      setBusy(false);
      return { ok: true, saved: true, refreshed: refreshRes.ok };
    },
    [api, loadAll],
  );

  const handleFreezeBusinessCase = useCallback(
    async (record: BusinessCaseRecord) => {
      setBusy(true);
      setErrorBanner(null);
      try {
        await api.freezeBusinessCase(record.id, { lock_version: record.lock_version });
      } catch (err) {
        setErrorBanner(errorText(err, '冻结商业论证基线失败'));
        setBusy(false);
        return;
      }
      const refreshRes = await loadAll();
      if (!refreshRes.ok) {
        setErrorBanner(`商业论证基线已冻结，但刷新列表失败：${refreshRes.error ?? '请手动刷新'}`);
      }
      setBusy(false);
    },
    [api, loadAll],
  );

  const handleCreateRoadmapDep = useCallback(
    async (input: RoadmapDependencyCreateInput): Promise<CommercialSaveOutcome> => {
      setBusy(true);
      setErrorBanner(null);
      try {
        await api.createRoadmapDep(input);
      } catch (err) {
        setErrorBanner(errorText(err, '新增跨项目依赖失败'));
        setBusy(false);
        return { ok: false, saved: false, refreshed: false };
      }
      const refreshRes = await loadAll();
      if (!refreshRes.ok) {
        setErrorBanner(`跨项目依赖已写入，但刷新列表失败：${refreshRes.error ?? '请手动刷新'}`);
      }
      setBusy(false);
      return { ok: true, saved: true, refreshed: refreshRes.ok };
    },
    [api, loadAll],
  );

  const handleDeleteRoadmapDep = useCallback(
    async (id: number): Promise<CommercialSaveOutcome> => {
      setBusy(true);
      setErrorBanner(null);
      try {
        await api.deleteRoadmapDep(id);
      } catch (err) {
        setErrorBanner(errorText(err, '移除跨项目依赖失败'));
        setBusy(false);
        return { ok: false, saved: false, refreshed: false };
      }
      const refreshRes = await loadAll();
      if (!refreshRes.ok) {
        setErrorBanner(`跨项目依赖已移除，但刷新列表失败：${refreshRes.error ?? '请手动刷新'}`);
      }
      setBusy(false);
      return { ok: true, saved: true, refreshed: refreshRes.ok };
    },
    [api, loadAll],
  );

  const handleCreatePlr = useCallback(
    async (input: PostLaunchReviewCreateInput): Promise<CommercialSaveOutcome> => {
      setBusy(true);
      setErrorBanner(null);
      try {
        await api.createPostLaunchReview(input);
      } catch (err) {
        setErrorBanner(errorText(err, '保存上市后复盘失败'));
        setBusy(false);
        return { ok: false, saved: false, refreshed: false };
      }
      const refreshRes = await loadAll();
      if (!refreshRes.ok) {
        setErrorBanner(`上市后复盘已写入，但刷新列表失败：${refreshRes.error ?? '请手动刷新'}`);
      }
      setBusy(false);
      return { ok: true, saved: true, refreshed: refreshRes.ok };
    },
    [api, loadAll],
  );

  const kpis = useMemo(() => {
    const frozenCount = businessCases.filter((b) => b.status === 'baseline_frozen').length;
    const totalNpvK = businessCases
      .filter((b) => b.scenario === 'base')
      .reduce((acc, b) => acc + b.npv_k, 0);
    const redlineCount = roadmapAlerts.filter((a) => a.redline_alert).length;
    const avgVariance =
      plrs.length > 0
        ? plrs.reduce((acc, r) => acc + r.variance_pct, 0) / plrs.length
        : null;
    return { frozenCount, totalNpvK, redlineCount, avgVariance };
  }, [businessCases, roadmapAlerts, plrs]);

  return (
    <div
      className="cry-rd-root"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        color: CL_TOKENS.textPrimary,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: CL_TOKENS.brand }}>
            规划 × 研发商业闭环中心
          </h2>
          <div style={{ fontSize: 12, color: CL_TOKENS.textSecondary, marginTop: 2 }}>
            单页商业论证 P&amp;L/NPV · 多代产品路标依赖红线 · 上市后 90/180/365 天商业复盘
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={loading || busy}
          onClick={() => void loadAll()}
        >
          <RefreshCw size={13} />
          {loading ? '刷新中...' : '刷新数据'}
        </Button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
        <div style={mutedBoxStyle}>
          <div style={{ fontSize: 11.5, color: CL_TOKENS.textSecondary }}>基准情景组合 NPV</div>
          <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{formatMoneyK(kpis.totalNpvK)}</div>
        </div>
        <div style={mutedBoxStyle}>
          <div style={{ fontSize: 11.5, color: CL_TOKENS.textSecondary }}>已冻结基线论证</div>
          <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{kpis.frozenCount} 份</div>
        </div>
        <div style={mutedBoxStyle}>
          <div style={{ fontSize: 11.5, color: CL_TOKENS.textSecondary }}>路标延期红线告警</div>
          <div
            style={{
              fontSize: 18,
              fontWeight: 700,
              marginTop: 4,
              fontVariantNumeric: 'tabular-nums',
              color: kpis.redlineCount > 0 ? CL_TOKENS.danger : CL_TOKENS.success,
            }}
          >
            {kpis.redlineCount} 条
          </div>
        </div>
        <div style={mutedBoxStyle}>
          <div style={{ fontSize: 11.5, color: CL_TOKENS.textSecondary }}>上市复盘平均营收偏差</div>
          <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
            {kpis.avgVariance !== null ? `${kpis.avgVariance > 0 ? '+' : ''}${kpis.avgVariance.toFixed(1)}%` : '—'}
          </div>
        </div>
      </div>

      <TabList
        aria-label="商业闭环视图切换"
        style={{
          display: 'inline-flex',
          flexWrap: 'wrap',
          gap: 6,
          padding: 4,
          borderRadius: 9,
          background: CL_TOKENS.surfaceMuted,
          border: CL_BORDER,
          alignSelf: 'flex-start',
        }}
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              title={tab.title}
              aria-selected={active}
              onClick={() => setActiveTab(tab.key)}
              style={{
                padding: '6px 14px',
                borderRadius: 7,
                border: active ? `1px solid ${CL_TOKENS.brand}` : '1px solid transparent',
                background: active ? CL_TOKENS.surface : 'transparent',
                color: active ? CL_TOKENS.brand : CL_TOKENS.textSecondary,
                fontWeight: active ? 600 : 500,
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </TabList>

      {errorBanner && (
        <Alert variant="destructive">
          {errorBanner}
        </Alert>
      )}

      {activeTab === 'business_cases' && (
        <BusinessCaseSection
          items={businessCases}
          comparison={comparison}
          selectedProjectCode={selectedProjectCode}
          busy={busy}
          onSelectProjectCode={handleSelectProjectCode}
          onCreate={handleCreateBusinessCase}
          onFreeze={handleFreezeBusinessCase}
        />
      )}

      {activeTab === 'roadmap_deps' && (
        <RoadmapDepsSection
          items={roadmapDeps}
          alerts={roadmapAlerts}
          busy={busy}
          onCreate={handleCreateRoadmapDep}
          onDelete={handleDeleteRoadmapDep}
        />
      )}

      {activeTab === 'post_launch_reviews' && (
        <PostLaunchReviewSection
          items={plrs}
          businessCases={businessCases}
          busy={busy}
          onCreate={handleCreatePlr}
        />
      )}
    </div>
  );
};
