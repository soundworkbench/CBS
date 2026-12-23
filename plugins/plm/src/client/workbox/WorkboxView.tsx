import { WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { Skeleton } from '../ui/WorkbenchDensity';
import { WORKBOX_SOURCE_LABELS, isWorkboxSource, type WorkboxSource } from '../../shared/workbox/index.js';
import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Plus, RefreshCw } from 'lucide-react';
import type {
  UpsertDelegationInput,
  WorkboxDelegationRecord,
  WorkboxDelegationsListResponse,
  WorkboxNavigateTarget,
  WorkboxSummaryResponse,
  WorkboxTabKey,
} from '../../shared/workbox/index.js';
import { DelegationDrawer } from './DelegationDrawer.js';
import {
  fetchWorkboxDelegationsApi,
  fetchWorkboxSummaryApi,
  revokeWorkboxDelegationApi,
  retryWorkboxSourceApi,
  upsertWorkboxDelegationApi,
  useNocoBaseWorkboxAuth,
  type WorkboxApiClientConfig,
} from './workboxApi.js';
import {
  WorkboxApprovalsPanel,
  WorkboxDelegationsPanel,
  WorkboxDeliverablesPanel,
  WorkboxTasksPanel,
} from './WorkboxPanels.js';
import {
  KpiCard,
  WB_BORDER,
  WB_CARD_STYLE,
  WB_PRIMARY_BTN_STYLE,
  WB_SECONDARY_BTN_STYLE,
  WB_TOKENS,
} from './workboxStyles.js';

export interface WorkboxViewProps {
  apiClient?: APIClientLike | null;
  apiConfig?: WorkboxApiClientConfig;
  initialTab?: WorkboxTabKey;
  onNavigate?: (target: WorkboxNavigateTarget) => void;
}

export function WorkboxView({
  apiClient,
  apiConfig,
  initialTab = 'tasks',
  onNavigate,
}: WorkboxViewProps) {
  useNocoBaseWorkboxAuth(apiClient);
  const { canWriteWorkbench } = useWorkbenchCapabilities().capabilities;
  const swrScopeKey = useSwrScopeKey(apiClient);
  const useSwr = !apiConfig?.fetcher;
  const initialSummary = useSwr ? getCached<WorkboxSummaryResponse>(swrScopeKey, 'workbox:summary') : undefined;
  const initialDelegations = useSwr ? getCached<WorkboxDelegationsListResponse>(swrScopeKey, 'workbox:delegations') : undefined;

  const [activeTab, setActiveTab] = useState<WorkboxTabKey>(initialTab);
  const [summary, setSummary] = useState<WorkboxSummaryResponse | null>(() => initialSummary ?? null);
  const [delegationsOut, setDelegationsOut] = useState<WorkboxDelegationRecord[]>(() => initialDelegations?.items ?? []);
  const [delegationsIn, setDelegationsIn] = useState<WorkboxDelegationRecord[]>(() => initialDelegations?.incoming ?? []);
  const [summaryLoading, setSummaryLoading] = useState(!initialSummary);
  const [delegationsLoading, setDelegationsLoading] = useState(!initialDelegations);
  const [delegationsReady, setDelegationsReady] = useState(Boolean(initialDelegations));
  const [summaryError, setSummaryError] = useState(false);
  const [delegationsError, setDelegationsError] = useState(false);
  const [retryingSource, setRetryingSource] = useState<WorkboxSource | null>(null);
  const [unavailableSource, setUnavailableSource] = useState<WorkboxSource | null>(null);
  const summaryRequest = useRef(0);
  const delegationsRequest = useRef(0);
  const hasSummaryRef = useRef(Boolean(initialSummary));
  hasSummaryRef.current = Boolean(summary);
  const hasDelegationsRef = useRef(Boolean(initialDelegations));
  hasDelegationsRef.current = delegationsReady;
  const loading = summaryLoading || delegationsLoading;
  const [error, setError] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingDelegation, setEditingDelegation] = useState<WorkboxDelegationRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<number | null>(null);

  const loadSummary = useCallback(async (forceRefresh = false) => {
    const request = ++summaryRequest.current;
    if (!hasSummaryRef.current || forceRefresh) setSummaryLoading(true);
    setSummaryError(false);
    try {
      const response = useSwr
        ? await swrFetch(swrScopeKey, 'workbox:summary', () => fetchWorkboxSummaryApi({}, apiConfig), { forceRefresh })
        : await fetchWorkboxSummaryApi({}, apiConfig);
      if (request === summaryRequest.current) setSummary(response);
      return response;
    } catch {
      if (request === summaryRequest.current) setSummaryError(true);
      return null;
    } finally {
      if (request === summaryRequest.current) setSummaryLoading(false);
    }
  }, [apiConfig, swrScopeKey, useSwr]);

  const loadDelegations = useCallback(async (forceRefresh = false) => {
    const request = ++delegationsRequest.current;
    if (!hasDelegationsRef.current || forceRefresh) setDelegationsLoading(true);
    setDelegationsError(false);
    try {
      const response = useSwr
        ? await swrFetch(swrScopeKey, 'workbox:delegations', () => fetchWorkboxDelegationsApi({}, apiConfig), { forceRefresh })
        : await fetchWorkboxDelegationsApi({}, apiConfig);
      if (request !== delegationsRequest.current) return;
      setDelegationsOut(response.items);
      setDelegationsIn(response.incoming);
      setDelegationsReady(true);
    } catch {
      if (request === delegationsRequest.current) setDelegationsError(true);
    } finally {
      if (request === delegationsRequest.current) setDelegationsLoading(false);
    }
  }, [apiConfig, swrScopeKey, useSwr]);

  const loadWorkbox = useCallback(async (forceRefresh = false) => {
    setError(null);
    setUnavailableSource(null);
    await Promise.all([loadSummary(forceRefresh), loadDelegations(forceRefresh)]);
  }, [loadSummary, loadDelegations]);

  useEffect(() => {
    void loadWorkbox(false);
    return () => { summaryRequest.current += 1; delegationsRequest.current += 1; };
  }, [loadWorkbox]);

  async function retrySource(source: WorkboxSource) {
    setRetryingSource(source);
    setUnavailableSource(null);
    try {
      const result = await retryWorkboxSourceApi(source, apiConfig);
      if (!result.available) {
        setUnavailableSource(source);
        return;
      }
      invalidateSwr('workbox:');
      if (source === 'rd_approval_delegations') await loadDelegations(true);
      const updated = await loadSummary(true);
      if (!updated || updated.degradedSources.includes(source)) setUnavailableSource(source);
    } catch {
      setUnavailableSource(source);
    } finally {
      setRetryingSource(null);
    }
  }

  const handleOpenCreateDrawer = () => {
    setEditingDelegation(null);
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const handleOpenEditDrawer = (record: WorkboxDelegationRecord) => {
    setEditingDelegation(record);
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const handleUpsertDelegation = async (payload: UpsertDelegationInput) => {
    setSubmitting(true);
    setDrawerError(null);
    try {
      await upsertWorkboxDelegationApi(payload, apiConfig);
      invalidateSwr('workbox:');
      setDrawerOpen(false);
      setEditingDelegation(null);
      await loadWorkbox(true);
    } catch (err) {
      setDrawerError(errorText(err, '保存代理转签配置失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevokeDelegation = async (record: WorkboxDelegationRecord) => {
    setRevokingId(record.id);
    setError(null);
    try {
      await revokeWorkboxDelegationApi(
        { id: record.id, expected_lock_version: record.lock_version },
        apiConfig,
      );
      invalidateSwr('workbox:');
      await loadWorkbox(true);
    } catch (err) {
      setError(errorText(err, '撤销代理转签失败'));
    } finally {
      setRevokingId(null);
    }
  };

  const kpi = summary?.kpi;
  const degraded = summary?.degradedSources ?? [];
  const pendingData = activeTab === 'delegations' ? delegationsLoading && !delegationsReady : summaryLoading && !summary;
  const hasData = activeTab === 'delegations' ? delegationsReady : !!summary;
  const allClear = !!summary && summary.kpi.totalOpen === 0 && !degraded.length && !summaryError;
  const incomplete = activeTab === 'tasks' ? ['rd_tasks', 'rd_issues'].some((source) => degraded.includes(source))
    : activeTab === 'approvals' ? ['rd_workflow_nodes', 'rd_plm_ecrs', 'rd_plm_ecns', 'rd_plm_drawing_signoffs'].some((source) => degraded.includes(source))
    : activeTab === 'deliverables' ? degraded.includes('rd_node_deliverables')
    : degraded.includes('rd_approval_delegations');
  const updatedAt = summary && new Date(summary.generatedAt);


  const tabs: ReadonlyArray<{ key: WorkboxTabKey; label: string; count: number | undefined }> = [
    { key: 'tasks', label: '我的待办', count: summary?.myTasks.length },
    { key: 'approvals', label: '我的待审', count: summary?.myApprovals.length },
    { key: 'deliverables', label: '到期交付件', count: summary?.dueDeliverables.length },
    {
      key: 'delegations',
      label: '代理转签',
      count:
        delegationsReady ? delegationsOut.filter((d) => d.effective_status === 'active').length + delegationsIn.length : undefined,
    },
  ];

  return (
    <div
      data-testid="workbox-root"
      style={{
        background: WB_TOKENS.canvas,
        minHeight: '100%',
        padding: 20,
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        color: WB_TOKENS.textPrimary,
        fontSize: 13,
      }}
    >
      <WorkbenchPageHeader title="个人工作台"
        description={updatedAt && Number.isFinite(updatedAt.valueOf()) &&
          <time dateTime={summary?.generatedAt}>更新于 {updatedAt.toLocaleString('zh-CN', { hour12: false })}</time>}
        actions={
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            data-testid="workbox-refresh-btn"
            onClick={() => void loadWorkbox(true)}
            disabled={loading}
            style={WB_SECONDARY_BTN_STYLE}
          >
            <RefreshCw size={14} />
            <span>刷新</span>
          </button>
          {canWriteWorkbench && (
            <button
              type="button"
              data-testid="workbox-new-delegation-btn"
              data-primary-cta="true"
              onClick={handleOpenCreateDrawer}
              style={WB_PRIMARY_BTN_STYLE}
            >
              <Plus size={14} />
              <span>配置出差代理</span>
            </button>
          )}
        </div>
        }
      />

      {kpi && <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 12,
        }}
      >
        <KpiCard
          testId="wb-kpi-overdue"
          label="已逾期事项"
          value={kpi.overdueCount}
          tone={kpi.overdueCount > 0 ? 'danger' : 'neutral'}

        />
        <KpiCard
          testId="wb-kpi-due-soon"
          label="3日内临期"
          value={kpi.dueSoonCount}
          tone={kpi.dueSoonCount > 0 ? 'warning' : 'neutral'}

        />
        <KpiCard
          testId="wb-kpi-approvals"
          label="我的待审与会签"
          value={kpi.pendingApprovals}
          tone={kpi.pendingApprovals > 0 ? 'info' : 'neutral'}
          subLabel={
            kpi.delegatedToMeCount > 0
              ? `含他人出差代理转签 ${kpi.delegatedToMeCount} 项`
              : undefined
          }
        />
        <KpiCard
          testId="wb-kpi-total"
          label="个人在途总计"
          value={kpi.totalOpen}
          tone={kpi.totalOpen > 0 ? 'success' : 'neutral'}

        />
      </div>}

      {error ? (
        <div
          role="alert"
          data-testid="workbox-error"
          style={{
            ...WB_CARD_STYLE,
            padding: '12px 14px',
            color: WB_TOKENS.danger,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span>{error}</span>
          <button type="button" onClick={() => void loadWorkbox()} style={WB_SECONDARY_BTN_STYLE}>
            重试
          </button>
        </div>
      ) : null}

      {(summaryError || delegationsError || degraded.length > 0) && (
        <section aria-label="暂未取得的数据" data-testid="workbox-degraded-notice"
          style={{ ...WB_CARD_STYLE, padding: '8px 12px', color: WB_TOKENS.textSecondary }}>
          {summaryError && <p>待办与交付件暂未取得 <button type="button" style={WB_SECONDARY_BTN_STYLE}
            disabled={summaryLoading} onClick={() => void loadSummary(true)}>重试汇总</button></p>}
          {delegationsError && !degraded.includes('rd_approval_delegations') &&
            <p>代理转签暂未取得 <button type="button" style={WB_SECONDARY_BTN_STYLE}
              disabled={delegationsLoading} onClick={() => void loadDelegations(true)}>重试代理转签</button></p>}
          {degraded.map((source) => {
            const known = isWorkboxSource(source);
            const label = known ? WORKBOX_SOURCE_LABELS[source] : '其他来源';
            return <div key={source} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBlock: 4 }}>
              <span>{label}暂未取得</span>
              {known && <button type="button" style={WB_SECONDARY_BTN_STYLE} aria-label={`重试${label}`}
                disabled={loading || retryingSource !== null} onClick={() => void retrySource(source)}>
                {retryingSource === source ? '重试中…' : '重试'}
              </button>}
              {unavailableSource === source && <span role="status">仍无法取得，请稍后重试。</span>}
            </div>;
          })}
        </section>
      )}

      {/* 4-Segment Tab Bar */}
      <TabList
        aria-label="个人工作台视图切换"
        style={{
          display: 'inline-flex',
          flexWrap: 'wrap',
          gap: 6,
          padding: 4,
          background: WB_TOKENS.surfaceSubtle,
          border: WB_BORDER,
          borderRadius: 9,
          alignSelf: 'flex-start',
        }}
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`wb-tab-${tab.key}`}
              onClick={() => setActiveTab(tab.key)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                height: 30,
                padding: '0 12px',
                border: isActive ? WB_BORDER : '1px solid transparent',
                borderRadius: 6,
                background: isActive ? WB_TOKENS.surface : 'transparent',
                color: isActive ? WB_TOKENS.brand : WB_TOKENS.textSecondary,
                fontSize: 13,
                fontWeight: isActive ? 600 : 500,
                cursor: 'pointer',
              }}
            >
              <span>{tab.label}</span>
              <span
                style={{
                  fontSize: 11,
                  fontVariantNumeric: 'tabular-nums',
                  color: isActive ? WB_TOKENS.brand : WB_TOKENS.textSecondary,
                }}
              >
                {tab.count ?? '—'}
              </span>
            </button>
          );
        })}
      </TabList>

      {/* Active Segment Panel */}
      <div style={{ ...WB_CARD_STYLE, overflow: 'hidden' }}>
        {pendingData ? (
          <div role="status" aria-label="正在加载个人工作台">
            {[0, 1, 2].map((row) => <div key={row} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              padding: '12px 16px', minHeight: 54, borderBottom: WB_BORDER }}>
              <div style={{ width: '55%', display: 'grid', gap: 8 }}><Skeleton width="75%" /><Skeleton width="48%" /></div>
              <Skeleton width="16%" />
            </div>)}
          </div>
        ) : !hasData || (incomplete && !tabs.find((entry) => entry.key === activeTab)?.count) ? (
          <p style={{ padding: '4px 16px', color: WB_TOKENS.textSecondary }}>该视图的数据暂未取得。</p>
        ) : allClear && activeTab === 'tasks' ? (
          <div style={{ padding: 20, textAlign: 'center' }}>
            <p role="status">当前无待办。</p>
            {onNavigate && <button type="button" style={WB_SECONDARY_BTN_STYLE}
              onClick={() => onNavigate({ kind: 'ipd_task', refId: '' })}>查看任务</button>}
            {' '}
            <button type="button" style={WB_SECONDARY_BTN_STYLE} disabled={loading} onClick={() => void loadWorkbox()}>刷新</button>
          </div>
        ) : activeTab === 'tasks' ? (
          <WorkboxTasksPanel items={summary?.myTasks ?? []} onNavigate={onNavigate} />
        ) : activeTab === 'approvals' ? (
          <WorkboxApprovalsPanel items={summary?.myApprovals ?? []} onNavigate={onNavigate} />
        ) : activeTab === 'deliverables' ? (
          <WorkboxDeliverablesPanel items={summary?.dueDeliverables ?? []} onNavigate={onNavigate} />
        ) : (
          <WorkboxDelegationsPanel
            canWrite={canWriteWorkbench}
            delegationsOut={delegationsOut}
            delegationsIn={delegationsIn}
            revokingId={revokingId}
            onEdit={handleOpenEditDrawer}
            onRevoke={(rec) => void handleRevokeDelegation(rec)}
          />
        )}
      </div>

      <DelegationDrawer
        open={canWriteWorkbench && drawerOpen}
        currentUserId={summary?.actor.userId}
        initialRecord={editingDelegation}
        submitting={submitting}
        errorMessage={drawerError}
        onClose={() => {
          setDrawerOpen(false);
          setEditingDelegation(null);
        }}
        onSubmit={handleUpsertDelegation}
      />
    </div>
  );
}
