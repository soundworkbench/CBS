import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import type {
  AllocateDocNoResult,
  DocCategory,
  DocNumberSequenceRecord,
  DocTemplateListResponse,
  DocTemplateRecord,
  DocTemplateUpsertInput,
  PilotBatchListResponse,
  PilotBatchRecord,
  PilotBatchStatus,
  PilotBatchSummary,
  PilotBatchUpsertInput,
  PilotPhase,
  PilotProjectOption,
  PilotYieldTrendResponse,
  RmaFeedbackRecord,
  RmaListResponse,
  RmaSeverity,
  RmaStatus,
  RmaUpsertInput,
} from '../../shared/doc-rma-pilot/index';
import { useDocRmaPilotApi, type DocRmaPilotApiClient } from './docRmaPilotApi';
import {
  BORDER_SUBTLE,
  BTN_SECONDARY_STYLE,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './docRmaPilotStyles';
import { DocTemplateTab } from './DocTemplateTab';
import { PilotBatchTab } from './PilotBatchTab';
import type { PilotShortageStatus } from './pilotBatchGridColumns';
import { RmaFeedbackTab } from './RmaFeedbackTab';

export type DocRmaPilotTabKey = 'doc_templates' | 'rma_feedback' | 'pilot_batches';

export interface DocRmaPilotPanelProps {
  apiClient?: APIClientLike | null;
  api?: DocRmaPilotApiClient;
  initialTab?: DocRmaPilotTabKey;
  embedded?: boolean;
  onToast?: (msg: string) => void;
}

const EMPTY_RMA_STATUS: Record<RmaStatus, number> = {
  open: 0,
  analyzing: 0,
  action_assigned: 0,
  verified: 0,
  closed: 0,
};

const EMPTY_RMA_SEVERITY: Record<RmaSeverity, number> = {
  minor: 0,
  major: 0,
  critical: 0,
  safety: 0,
};

const EMPTY_PILOT_SUMMARY: PilotBatchSummary = {
  totalPlanned: 0,
  totalBuilt: 0,
  totalPassed: 0,
  avgFirstPassYield: 0,
  passedBatchCount: 0,
  holdBatchCount: 0,
  blockingShortageBatchCount: 0,
};

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  if (typeof document !== 'undefined') {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand?.('copy') ?? false;
    document.body.removeChild(el);
    return ok;
  }
  return false;
}

export function DocRmaPilotPanel({
  apiClient,
  api: explicitApi,
  initialTab = 'doc_templates',
  embedded = false,
  onToast,
}: DocRmaPilotPanelProps) {
  const hookApi = useDocRmaPilotApi(apiClient);
  const api = explicitApi ?? hookApi;
  const swrScopeKey = useSwrScopeKey(apiClient);
  const useSwr = !explicitApi;

  const [activeTab, setActiveTab] = useState<DocRmaPilotTabKey>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Segment 1: Controlled Doc Templates & Numbering
  const [docSearchQ, setDocSearchQ] = useState('');
  const [docCategory, setDocCategory] = useState<DocCategory | 'ALL'>('ALL');
  const docsKey = `doc-rma-pilot:docs:${docCategory}:${docSearchQ.trim()}`;
  const initialDocs = useSwr ? getCached<DocTemplateListResponse>(swrScopeKey, docsKey) : undefined;
  const [templates, setTemplates] = useState<DocTemplateRecord[]>(() => initialDocs?.rows ?? []);
  const [sequences, setSequences] = useState<DocNumberSequenceRecord[]>(() => initialDocs?.sequences ?? []);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [lastAllocated, setLastAllocated] = useState<AllocateDocNoResult | null>(null);

  // Segment 2: RMA Quality Feedback
  const [rmaSearchQ, setRmaSearchQ] = useState('');
  const [rmaStatusFilter, setRmaStatusFilter] = useState<RmaStatus | 'ALL'>('ALL');
  const [rmaSeverityFilter, setRmaSeverityFilter] = useState<RmaSeverity | 'ALL'>('ALL');
  const rmaKey = `doc-rma-pilot:rma:${rmaStatusFilter}:${rmaSeverityFilter}:${rmaSearchQ.trim()}`;
  const initialRma = useSwr ? getCached<RmaListResponse>(swrScopeKey, rmaKey) : undefined;
  const [rmaRows, setRmaRows] = useState<RmaFeedbackRecord[]>(() => initialRma?.rows ?? []);
  const [rmaStatusCounts, setRmaStatusCounts] = useState<Record<RmaStatus, number>>(() => initialRma?.countsByStatus ?? EMPTY_RMA_STATUS);
  const [rmaSeverityCounts, setRmaSeverityCounts] = useState<Record<RmaSeverity, number>>(() => initialRma?.countsBySeverity ?? EMPTY_RMA_SEVERITY);
  const [loadingRma, setLoadingRma] = useState(false);

  // Segment 3: Pilot Batches
  const [pilotSearchQ, setPilotSearchQ] = useState('');
  const [pilotPhaseFilter, setPilotPhaseFilter] = useState<PilotPhase | 'ALL'>('ALL');
  const [pilotStatusFilter, setPilotStatusFilter] = useState<PilotBatchStatus | 'ALL'>('ALL');
  const [pilotShortageStatusFilter, setPilotShortageStatusFilter] = useState<PilotShortageStatus | 'ALL'>('ALL');
  const [includeVoided, setIncludeVoided] = useState(false);
  const pilotRequest = React.useRef(0);
  const [pilotScope, setPilotScope] = useState(swrScopeKey);
  const pilotKey = `doc-rma-pilot:pilot:${includeVoided ? 'with-voided:' : ''}${pilotPhaseFilter}:${pilotStatusFilter}:${pilotSearchQ.trim()}`;
  const pilotTrendKey = 'doc-rma-pilot:pilot-trend';
  const initialPilot = useSwr ? getCached<PilotBatchListResponse>(swrScopeKey, pilotKey) : undefined;
  const initialPilotTrend = useSwr ? getCached<PilotYieldTrendResponse>(swrScopeKey, pilotTrendKey) : undefined;
  const [voidedCount, setVoidedCount] = useState(initialPilot?.voidedCount ?? 0);
  const [pilotRows, setPilotRows] = useState<PilotBatchRecord[]>(() => initialPilot?.rows ?? []);
  const [pilotProjects, setPilotProjects] = useState<PilotProjectOption[]>(() => initialPilot?.projects ?? []);
  const [pilotSummary, setPilotSummary] = useState<PilotBatchSummary>(() => initialPilot?.summary ?? EMPTY_PILOT_SUMMARY);
  const [pilotTrend, setPilotTrend] = useState<PilotYieldTrendResponse | null>(() => initialPilotTrend ?? null);
  const [loadingPilot, setLoadingPilot] = useState(false);

  const loadDocs = useCallback(async (forceRefresh = false) => {
    const cached = useSwr && !forceRefresh ? getCached<DocTemplateListResponse>(swrScopeKey, docsKey) : undefined;
    if (cached) {
      setTemplates(cached.rows);
      setSequences(cached.sequences);
    } else {
      setLoadingDocs(true);
    }
    setErrorBanner(null);
    try {
      const fetchFn = () => api.listDocTemplates({
        q: docSearchQ.trim() || undefined,
        doc_category: docCategory,
      });
      const res = useSwr
        ? await swrFetch(swrScopeKey, docsKey, fetchFn, { forceRefresh })
        : await fetchFn();
      setTemplates(res.rows);
      setSequences(res.sequences);
    } catch (err) {
      setErrorBanner(errorText(err, '加载受控文档模板失败'));
    } finally {
      setLoadingDocs(false);
    }
  }, [api, docSearchQ, docCategory, docsKey, swrScopeKey, useSwr]);

  const loadRma = useCallback(async (forceRefresh = false) => {
    const cached = useSwr && !forceRefresh ? getCached<RmaListResponse>(swrScopeKey, rmaKey) : undefined;
    if (cached) {
      setRmaRows(cached.rows);
      setRmaStatusCounts(cached.countsByStatus);
      setRmaSeverityCounts(cached.countsBySeverity);
    } else {
      setLoadingRma(true);
    }
    setErrorBanner(null);
    try {
      const fetchFn = () => api.listRmaFeedbacks({
        q: rmaSearchQ.trim() || undefined,
        status: rmaStatusFilter,
        severity: rmaSeverityFilter,
      });
      const res = useSwr
        ? await swrFetch(swrScopeKey, rmaKey, fetchFn, { forceRefresh })
        : await fetchFn();
      setRmaRows(res.rows);
      setRmaStatusCounts(res.countsByStatus);
      setRmaSeverityCounts(res.countsBySeverity);
    } catch (err) {
      setErrorBanner(errorText(err, '加载客诉/RMA 台账失败'));
    } finally {
      setLoadingRma(false);
    }
  }, [api, rmaSearchQ, rmaStatusFilter, rmaSeverityFilter, rmaKey, swrScopeKey, useSwr]);

  const loadPilot = useCallback(async (forceRefresh = false) => {
    const request = ++pilotRequest.current;
    const cachedList = useSwr && !forceRefresh ? getCached<PilotBatchListResponse>(swrScopeKey, pilotKey) : undefined;
    const cachedTrend = useSwr && !forceRefresh ? getCached<PilotYieldTrendResponse>(swrScopeKey, pilotTrendKey) : undefined;
    if (cachedList) {
      setPilotScope(swrScopeKey);
      setPilotRows(cachedList.rows);
      setVoidedCount(cachedList.voidedCount ?? 0);
      setPilotProjects(cachedList.projects ?? []);
      setPilotSummary(cachedList.summary);
      if (cachedTrend) setPilotTrend(cachedTrend);
    } else {
      setLoadingPilot(true);
    }
    setErrorBanner(null);
    try {
      const listFn = () => api.listPilotBatches({
        q: pilotSearchQ.trim() || undefined,
        include_voided: includeVoided,
        phase: pilotPhaseFilter,
        status: pilotStatusFilter,
      });
      const trendFn = () => api.getPilotYieldTrend({});
      const [listRes, trendRes] = await Promise.all([
        useSwr ? swrFetch(swrScopeKey, pilotKey, listFn, { forceRefresh }) : listFn(),
        useSwr ? swrFetch(swrScopeKey, pilotTrendKey, trendFn, { forceRefresh }) : trendFn(),
      ]);
      if (request !== pilotRequest.current) return;
      setVoidedCount(listRes.voidedCount);
      setPilotScope(swrScopeKey);
      setPilotRows(listRes.rows);
      setPilotProjects(listRes.projects ?? []);
      setPilotSummary(listRes.summary);
      setPilotTrend(trendRes);
    } catch (err) {
      if (request === pilotRequest.current) setErrorBanner(errorText(err, '加载样机试制批次失败'));
    } finally {
      if (request === pilotRequest.current) setLoadingPilot(false);
    }
  }, [api, includeVoided, pilotSearchQ, pilotPhaseFilter, pilotStatusFilter, pilotKey, pilotTrendKey, swrScopeKey, useSwr]);

  useEffect(() => {
    if (activeTab === 'doc_templates') void loadDocs(false);
    else if (activeTab === 'rma_feedback') void loadRma(false);
    else void loadPilot(false);
  }, [activeTab, loadDocs, loadRma, loadPilot]);

  const runMutation = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErrorBanner(null);
    try {
      await fn();
    } catch (err) {
      setErrorBanner(errorText(err, '操作执行失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleSeedDefaults = () =>
    runMutation(async () => {
      const res = await api.seedDefaultDocTemplates();
      invalidateSwr('doc-rma-pilot:');
      onToast?.(`已导入 ${res.inserted} 份标准测量模板（跳过 ${res.skipped} 份已存在）`);
      await loadDocs(true);
    });

  const handleCreateTemplate = (input: DocTemplateUpsertInput) =>
    runMutation(async () => {
      await api.upsertDocTemplate(input);
      invalidateSwr('doc-rma-pilot:');
      onToast?.(`受控模板 ${input.template_code} 已保存`);
      await loadDocs(true);
    });

  const handleAllocateDocNo = (tpl: DocTemplateRecord, yearNum?: number) =>
    runMutation(async () => {
      const res = await api.allocateDocNo({ template_id: tpl.id, year_num: yearNum });
      invalidateSwr('doc-rma-pilot:');
      setLastAllocated(res);
      onToast?.(`已分配受控文档编号：${res.doc_no}`);
      await loadDocs(true);
    });

  const handleCreateRma = (input: RmaUpsertInput) =>
    runMutation(async () => {
      const created = await api.upsertRmaFeedback(input);
      invalidateSwr('doc-rma-pilot:');
      onToast?.(`已登记客诉/RMA：${created.rma_code}`);
      await loadRma(true);
    });

  const handleConvertRma = (row: RmaFeedbackRecord) =>
    runMutation(async () => {
      const res = await api.convertRmaToIssue({
        id: row.id,
        expected_lock_version: row.lock_version,
      });
      invalidateSwr('doc-rma-pilot:');
      onToast?.(`已转化为统一研发问题：${res.issue.issue_code}`);
      await loadRma(true);
    });

  const handleLinkEcr = (row: RmaFeedbackRecord, ecrId: number) =>
    runMutation(async () => {
      await api.linkRmaToEcr({
        id: row.id,
        ecr_id: ecrId,
        expected_lock_version: row.lock_version,
      });
      invalidateSwr('doc-rma-pilot:');
      onToast?.(`RMA ${row.rma_code} 已关联 ECR #${ecrId}`);
      await loadRma(true);
    });

  // The form shows save errors next to its input, so this rejects instead of using the page banner.
  const handleSavePilot = async (input: PilotBatchUpsertInput) => {
    setBusy(true);
    setErrorBanner(null);
    try {
      const saved = await api.upsertPilotBatch(input);
      invalidateSwr('doc-rma-pilot:');
      onToast?.(`已保存试制批次 ${saved.batch_code}（FPY ${saved.first_pass_yield.toFixed(1)}%）`);
      await loadPilot(true);
      return saved;
    } catch (err) {
      if ((err as { status?: number } | null)?.status === 409) {
        // Fetch the concurrent version so that reopening the edit starts from current data.
        invalidateSwr('doc-rma-pilot:');
        void loadPilot(true);
      }
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    await copyToClipboard(text);
    onToast?.(label);
  };

  const tabButtonStyle = (active: boolean): React.CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '7px 14px',
    borderRadius: 8,
    border: active ? BORDER_SUBTLE : '1px solid transparent',
    backgroundColor: active ? SURFACE_BASE : 'transparent',
    color: active ? TEXT_PRIMARY : TEXT_SECONDARY,
    fontSize: 13,
    fontWeight: active ? 600 : 500,
    cursor: 'pointer',
  });

  return (
    <section
      className="swb-rd-root"
      data-testid="doc-rma-pilot-panel"
      style={{ display: 'flex', flexDirection: 'column', gap: 14, color: TEXT_PRIMARY }}
    >
      {!embedded && (
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>
              受控文档领号 · RMA 质量回流 · 样机试制良率
            </h2>
            <p style={{ margin: '3px 0 0', fontSize: 12, color: TEXT_MUTED }}>
              测试设备受控文档原子编号、售后客诉闭环转研发缺陷与 EVT/DVT/PVT 试制直通率爬坡追踪
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <TabList
              aria-label="文档与质量回流分段视图"
              className="sw-tabs"
              data-variant="pill"
              style={{
                display: 'inline-flex',
                padding: 3,
                borderRadius: 10,
                border: BORDER_SUBTLE,
                backgroundColor: SURFACE_MUTED,
                gap: 2,
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'doc_templates'}
                data-state={activeTab === 'doc_templates' ? 'active' : 'inactive'}
                data-testid="tab-doc-templates"
                style={tabButtonStyle(activeTab === 'doc_templates')}
                onClick={() => setActiveTab('doc_templates')}
              >
                文档领号
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'rma_feedback'}
                data-state={activeTab === 'rma_feedback' ? 'active' : 'inactive'}
                data-testid="tab-rma-feedback"
                style={tabButtonStyle(activeTab === 'rma_feedback')}
                onClick={() => setActiveTab('rma_feedback')}
              >
                客诉回流
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'pilot_batches'}
                data-state={activeTab === 'pilot_batches' ? 'active' : 'inactive'}
                data-testid="tab-pilot-batches"
                style={tabButtonStyle(activeTab === 'pilot_batches')}
                onClick={() => setActiveTab('pilot_batches')}
              >
                试制良率
              </button>
            </TabList>

            <button
              type="button"
              style={BTN_SECONDARY_STYLE}
              onClick={() => {
                if (activeTab === 'doc_templates') void loadDocs(true);
                else if (activeTab === 'rma_feedback') void loadRma(true);
                else void loadPilot(true);
              }}
            >
              <RefreshCw size={13} />
              刷新
            </button>
          </div>
        </header>
      )}

      {errorBanner && (
        <div
          role="alert"
          data-testid="doc-rma-pilot-error"
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            backgroundColor: 'var(--cs-danger-bg)',
            color: 'var(--cs-danger-fg)',
            padding: '8px 12px',
            fontSize: 12,
          }}
        >
          {errorBanner}
        </div>
      )}

      {activeTab === 'doc_templates' && (
        <DocTemplateTab
          templates={templates}
          sequences={sequences}
          loading={loadingDocs}
          busy={busy}
          searchQ={docSearchQ}
          categoryFilter={docCategory}
          lastAllocated={lastAllocated}
          onSearchChange={setDocSearchQ}
          onCategoryChange={setDocCategory}
          onSeedDefaults={handleSeedDefaults}
          onCreateTemplate={handleCreateTemplate}
          onAllocateForTemplate={handleAllocateDocNo}
          onCopyText={handleCopyText}
        />
      )}

      {activeTab === 'rma_feedback' && (
        <RmaFeedbackTab
          rows={rmaRows}
          countsByStatus={rmaStatusCounts}
          countsBySeverity={rmaSeverityCounts}
          loading={loadingRma}
          busy={busy}
          searchQ={rmaSearchQ}
          statusFilter={rmaStatusFilter}
          severityFilter={rmaSeverityFilter}
          onSearchChange={setRmaSearchQ}
          onStatusChange={setRmaStatusFilter}
          onSeverityChange={setRmaSeverityFilter}
          onCreateRma={handleCreateRma}
          onConvertToIssue={handleConvertRma}
          onLinkEcr={handleLinkEcr}
        />
      )}

      {activeTab === 'pilot_batches' && (
        <PilotBatchTab
          key={swrScopeKey}
          includeVoided={includeVoided}
          voidedCount={pilotScope === swrScopeKey ? voidedCount : 0}
          onIncludeVoided={setIncludeVoided}
          rows={pilotScope === swrScopeKey ? pilotRows : []}
          projects={pilotScope === swrScopeKey ? pilotProjects : []}
          summary={pilotScope === swrScopeKey ? pilotSummary : EMPTY_PILOT_SUMMARY}
          trend={pilotScope === swrScopeKey ? pilotTrend : null}
          loading={loadingPilot}
          busy={busy}
          searchQ={pilotSearchQ}
          phaseFilter={pilotPhaseFilter}
          statusFilter={pilotStatusFilter}
          shortageStatusFilter={pilotShortageStatusFilter}
          onSearchChange={setPilotSearchQ}
          onPhaseChange={setPilotPhaseFilter}
          onStatusChange={setPilotStatusFilter}
          onShortageStatusChange={setPilotShortageStatusFilter}
          onCreateBatch={handleSavePilot}
          onUpdateBatch={handleSavePilot}
          runApi={api}
          onRefreshRuns={() => {
            invalidateSwr('doc-rma-pilot:pilot');
            return loadPilot(true);
          }}
        />
      )}
    </section>
  );
}
