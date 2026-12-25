import { CollectionView, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import { Input } from '@soundworkbench/workbench-kit/patterns';
import { signalLineLabel } from '../../shared/product-lines';
import { usePlatformLines } from '../admin-config/runtime';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  GitPullRequestCreate,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import {
  computeWeightedScore,
  INTEL_CATEGORIES,
  INTEL_CATEGORY_LABELS,
  INTEL_PRODUCT_LINES,
  INTEL_SOURCE_CHANNELS,
  INTEL_SOURCE_CHANNEL_LABELS,
  INTEL_STATUSES,
  INTEL_STATUS_LABELS,
  type IntelCategory,
  type IntelProductLine,
  type IntelScoreDimensions,
  type IntelSignalRecord,
  type IntelSignalUpsertInput,
  type IntelSourceChannel,
  type IntelStatus,
} from '../../shared/intel-intake/index';
import { useIntelIntakeApi, type IntelIntakeApiClient } from './intelIntakeApi';
import { IntelIntakeModal } from './IntelIntakeModal';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_PURPLE_STYLE,
  BTN_SECONDARY_STYLE,
  getScoreBarColor,
  INPUT_STYLE,
  PANEL_CARD_STYLE,
  StatusDot,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './intelIntakeStyles';
import type { IntelDraftScore } from './IntelScorecardRow';

const SCORE_DIMENSIONS: ReadonlyArray<{
  key: keyof IntelScoreDimensions;
  label: string;
  ariaLabel: string;
  testIdPrefix: string;
}> = [
  { key: 'score_strategic', label: '战略契合度', ariaLabel: '战略契合度', testIdPrefix: 'slider-strategic' },
  { key: 'score_revenue', label: '商业收益潜力', ariaLabel: '商业收益潜力', testIdPrefix: 'slider-revenue' },
  { key: 'score_urgency', label: '市场紧迫性', ariaLabel: '市场紧迫性', testIdPrefix: 'slider-urgency' },
  { key: 'score_effort', label: '投入难度（越小越省力）', ariaLabel: '投入难度', testIdPrefix: 'slider-effort' },
];

export interface IntelIntakePanelProps {
  apiClient?: APIClientLike | null;
  api?: IntelIntakeApiClient;
  onToast?: (msg: string) => void;
}

const LIST_ONLY_MODES = ['list'] as const;
const getIntelRowId = (row: IntelSignalRecord) => String(row.id);

interface IntelCellCtx {
  expandedId: number | null;
  toggleExpand: (row: IntelSignalRecord) => void;
}

const IntelCellContext = createContext<IntelCellCtx | null>(null);

function IntelExpandCell({ row }: { row: IntelSignalRecord }) {
  const ctx = useContext(IntelCellContext);
  return (
    <button
      type="button"
      ref={(el) => {
        const gridRow = el?.closest<HTMLElement>('[role="row"][row-id]');
        if (gridRow) gridRow.dataset.testid = `intel-row-${row.id}`;
      }}
      aria-label={`展开评分卡 ${row.signal_code}`}
      data-testid={`btn-expand-${row.id}`}
      onClick={() => ctx?.toggleExpand(row)}
      style={{ ...BTN_SECONDARY_STYLE, padding: 3 }}
    >
      {ctx?.expandedId === row.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
    </button>
  );
}

function IntelActionCell({ row }: { row: IntelSignalRecord }) {
  const ctx = useContext(IntelCellContext);
  return (
    <button type="button" onClick={() => ctx?.toggleExpand(row)} style={BTN_SECONDARY_STYLE}>
      {ctx?.expandedId === row.id ? '收起' : '评分 / 转化'}
    </button>
  );
}

export function IntelIntakePanel({
  apiClient,
  api: explicitApi,
  onToast,
}: IntelIntakePanelProps) {
  const platformLines = usePlatformLines();
  // Resolve labels here so the existing filter control, tracked by the UI guard, stays unchanged.
  const INTEL_PRODUCT_LINE_LABELS = Object.fromEntries(
    INTEL_PRODUCT_LINES.map((line) => [line, signalLineLabel(line, platformLines)]),
  ) as Record<IntelProductLine, string>;
  const hookApi = useIntelIntakeApi(apiClient);
  const api = explicitApi ?? hookApi;

  const [signals, setSignals] = useState<IntelSignalRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [avgScore, setAvgScore] = useState(0);
  const [countsByStatus, setCountsByStatus] = useState<Record<IntelStatus, number>>({
    new: 0,
    triaging: 0,
    shortlisted: 0,
    converted_req: 0,
    converted_project: 0,
    parked: 0,
  });

  const [lineFilter, setLineFilter] = useState<IntelProductLine | 'ALL'>('ALL');
  const [channelFilter, setChannelFilter] = useState<IntelSourceChannel | 'ALL'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<IntelCategory | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<IntelStatus | 'ALL'>('ALL');
  const [searchQ, setSearchQ] = useState('');

  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [draftScores, setDraftScores] = useState<Record<number, IntelDraftScore>>({});
  const [busyRowId, setBusyRowId] = useState<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [savingModal, setSavingModal] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadSignals = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.listSignals({
        product_line: lineFilter,
        source_channel: channelFilter,
        category: categoryFilter,
        status: statusFilter,
        q: searchQ.trim() || undefined,
      });
      setSignals(res.rows);
      setTotal(res.total);
      setAvgScore(res.avgWeightedScore);
      setCountsByStatus(res.countsByStatus);
    } catch (err) {
      setErrorMsg(errorText(err, '加载上游洞察情报失败'));
    } finally {
      setLoading(false);
    }
  }, [api, lineFilter, channelFilter, categoryFilter, statusFilter, searchQ]);

  useEffect(() => {
    void loadSignals();
  }, [loadSignals]);

  const toggleExpand = (row: IntelSignalRecord) => {
    if (expandedId === row.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(row.id);
    const editableStatus =
      row.status === 'converted_req' || row.status === 'converted_project'
        ? 'shortlisted'
        : row.status;
    setDraftScores((prev) => ({
      ...prev,
      [row.id]: {
        score_strategic: row.score_strategic,
        score_revenue: row.score_revenue,
        score_urgency: row.score_urgency,
        score_effort: row.score_effort,
        status: editableStatus,
      },
    }));
  };

  const updateDraftField = (
    id: number,
    key: keyof IntelScoreDimensions | 'status',
    value: number | string,
  ) => {
    setDraftScores((prev) => {
      const curr = prev[id];
      if (!curr) return prev;
      return { ...prev, [id]: { ...curr, [key]: value } };
    });
  };

  const handleSyncInsightCenter = async () => {
    setSyncing(true);
    setErrorMsg(null);
    setSyncNotice(null);
    try {
      const res = await api.syncFromInsightCenter({ mode: 'remote' });
      setSyncNotice(res.message);
      onToast?.(res.message);
      if (res.synced > 0) {
        await loadSignals();
      }
    } catch (err) {
      setErrorMsg(errorText(err, '同步洞察中心失败'));
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateSignal = async (input: IntelSignalUpsertInput) => {
    setSavingModal(true);
    setModalError(null);
    try {
      const created = await api.upsertSignal(input);
      setModalOpen(false);
      onToast?.(`已录入情报 ${created.signal_code}`);
      await loadSignals();
    } catch (err) {
      setModalError(errorText(err, '录入情报失败'));
    } finally {
      setSavingModal(false);
    }
  };

  const handleSaveScore = async (row: IntelSignalRecord) => {
    const draft = draftScores[row.id];
    if (!draft) return;
    setBusyRowId(row.id);
    setErrorMsg(null);
    try {
      const isConverted = row.status === 'converted_req' || row.status === 'converted_project';
      const updated = await api.scoreSignal({
        id: row.id,
        score_strategic: draft.score_strategic,
        score_revenue: draft.score_revenue,
        score_urgency: draft.score_urgency,
        score_effort: draft.score_effort,
        status: isConverted ? undefined : draft.status,
        expected_lock_version: row.lock_version,
      });
      onToast?.(`${updated.signal_code} 综合价值分已更新为 ${updated.weighted_score.toFixed(1)}`);
      await loadSignals();
    } catch (err) {
      setErrorMsg(errorText(err, '更新价值评分失败'));
    } finally {
      setBusyRowId(null);
    }
  };

  const handleConvert = async (row: IntelSignalRecord, targetType: 'requirement' | 'project') => {
    setBusyRowId(row.id);
    setErrorMsg(null);
    try {
      const res = await api.convertSignal({
        id: row.id,
        target_type: targetType,
        expected_lock_version: row.lock_version,
        product_id: row.product_line,
      });
      const msg =
        targetType === 'requirement' && res.requirement
          ? `${row.signal_code} 已一键转为 PLM 研发需求 ${res.requirement.req_no}`
          : `${row.signal_code} 已标记转入 IPD 立项池`;
      setSyncNotice(msg);
      onToast?.(msg);
      await loadSignals();
    } catch (err) {
      setErrorMsg(errorText(err, '一键转化失败'));
    } finally {
      setBusyRowId(null);
    }
  };

  const expandedRow = useMemo(
    () => (expandedId === null ? null : signals.find((r) => r.id === expandedId) ?? null),
    [expandedId, signals],
  );
  const expandedDraft = expandedRow ? draftScores[expandedRow.id] : undefined;

  const handleDelegatedRowClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('button, a, input, select, textarea, label, [role="button"], [role="checkbox"], [role="columnheader"], .ag-header')) return;
    const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
    if (!rowId) return;
    const matched = signals.find((r) => String(r.id) === rowId);
    if (matched) toggleExpand(matched);
  }, [signals, expandedId]);

  const cellCtx: IntelCellCtx = { expandedId, toggleExpand };

  const columns = useMemo<readonly CollectionColumnOption<IntelSignalRecord>[]>(() => [
    { key: 'expand', label: '', width: 52, minWidth: 44, render: (row) => <IntelExpandCell row={row} /> },
    {
      key: 'signal_code', label: '编号 / 来源', width: 140, minWidth: 120,
      render: (row) => (
        <div>
          <div style={{ fontWeight: 600, color: TEXT_PRIMARY }}>{row.signal_code}</div>
          <div style={{ fontSize: 12, color: TEXT_MUTED }}>{INTEL_SOURCE_CHANNEL_LABELS[row.source_channel]}</div>
        </div>
      ),
    },
    {
      key: 'product_line', label: '产线 / 分类', width: 124, minWidth: 108,
      render: (row) => (
        <div>
          <div style={{ fontWeight: 500, color: TEXT_PRIMARY }}>{row.product_line}</div>
          <div style={{ fontSize: 12, color: TEXT_MUTED }}>{INTEL_CATEGORY_LABELS[row.category]}</div>
        </div>
      ),
    },
    {
      key: 'title', label: '情报与创意标题', primary: true, minWidth: 220,
      render: (row) => (
        <div>
          <div style={{ fontWeight: 500, color: TEXT_PRIMARY }}>{row.title}</div>
          {row.summary && <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>{row.summary}</div>}
          {row.source_url && (
            <a href={row.source_url} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 12, color: 'var(--primary)', marginTop: 2, textDecoration: 'none' }}>
              来源链接 <ArrowUpRight size={11} />
            </a>
          )}
        </div>
      ),
    },
    {
      key: 'weighted_score', label: '综合价值分', width: 136, minWidth: 120,
      render: (row) => (
        <div style={{ minWidth: 104 }}>
          <div data-testid={`intel-score-${row.id}`} style={{ fontWeight: 600, color: TEXT_PRIMARY, marginBottom: 4 }}>{row.weighted_score.toFixed(1)}</div>
          <div style={{ width: '100%', height: 6, borderRadius: 99, backgroundColor: 'var(--border)', overflow: 'hidden' }}>
            <div style={{ width: `${Math.min(Math.max(row.weighted_score, 0), 100)}%`, height: '100%', backgroundColor: getScoreBarColor(row.weighted_score) }} />
          </div>
        </div>
      ),
    },
    {
      key: 'status', label: '状态', width: 124, minWidth: 108,
      render: (row) => (
        <div>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
            <StatusDot status={row.status} /><span>{INTEL_STATUS_LABELS[row.status]}</span>
          </span>
          {row.linked_requirement_id && <div style={{ fontSize: 12, color: 'var(--primary)', marginTop: 2 }}>需求 #{row.linked_requirement_id}</div>}
        </div>
      ),
    },
    { key: 'actions', label: '操作', align: 'right', width: 120, minWidth: 104, render: (row) => <IntelActionCell row={row} /> },
  ], []);

  return (
    <div className="cry-rd-root" data-testid="intel-intake-panel" style={PANEL_CARD_STYLE}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: TEXT_PRIMARY }}>上游洞察情报与创意价值评分池</div>
          <div style={{ fontSize: 12, color: TEXT_MUTED }}>
            共 {total} 条 · 平均价值分 {avgScore.toFixed(1)} · 已转需求 {countsByStatus.converted_req} · 已转立项池 {countsByStatus.converted_project}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" data-testid="btn-sync-insight-center" onClick={handleSyncInsightCenter} disabled={syncing} style={BTN_SECONDARY_STYLE}>
            <RefreshCw size={14} />
            {syncing ? '同步中...' : '同步洞察中心'}
          </button>
          <button type="button" data-testid="btn-create-intel" onClick={() => { setModalError(null); setModalOpen(true); }} style={BTN_PRIMARY_PURPLE_STYLE}>
            <Plus size={14} />
            录入情报/创意
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 8, padding: 10, borderRadius: 8, border: BORDER_SUBTLE, backgroundColor: SURFACE_MUTED }}>
        <RdSelect aria-label="按产线筛选" data-testid="filter-product-line" value={lineFilter} onValueChange={(v) => setLineFilter(v as IntelProductLine | 'ALL')} style={INPUT_STYLE} options={[{ value: 'ALL', label: '全部产线' }, ...INTEL_PRODUCT_LINES.map((line) => ({ value: line, label: INTEL_PRODUCT_LINE_LABELS[line] }))]} />
        <RdSelect aria-label="按来源渠道筛选" data-testid="filter-source-channel" value={channelFilter} onValueChange={(v) => setChannelFilter(v as IntelSourceChannel | 'ALL')} style={INPUT_STYLE} options={[{ value: 'ALL', label: '全部来源渠道' }, ...INTEL_SOURCE_CHANNELS.map((ch) => ({ value: ch, label: INTEL_SOURCE_CHANNEL_LABELS[ch] }))]} />
        <RdSelect aria-label="按分类筛选" data-testid="filter-category" value={categoryFilter} onValueChange={(v) => setCategoryFilter(v as IntelCategory | 'ALL')} style={INPUT_STYLE} options={[{ value: 'ALL', label: '全部分类' }, ...INTEL_CATEGORIES.map((cat) => ({ value: cat, label: INTEL_CATEGORY_LABELS[cat] }))]} />
        <RdSelect aria-label="按状态筛选" data-testid="filter-status" value={statusFilter} onValueChange={(v) => setStatusFilter(v as IntelStatus | 'ALL')} style={INPUT_STYLE} options={[{ value: 'ALL', label: '全部状态' }, ...INTEL_STATUSES.map((st) => ({ value: st, label: INTEL_STATUS_LABELS[st] }))]} />
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <Search size={13} style={{ position: 'absolute', left: 9, color: TEXT_MUTED, pointerEvents: 'none' }} />
          <input type="search" aria-label="搜索情报关键词" placeholder="搜索编号 / 标题..." value={searchQ} onChange={(e) => setSearchQ(e.target.value)} style={{ ...INPUT_STYLE, paddingLeft: 28 }} />
        </div>
      </div>

      {syncNotice && (
        <div role="status" data-testid="intel-sync-notice" style={{ padding: '8px 12px', borderRadius: 6, border: BORDER_SUBTLE, backgroundColor: SURFACE_MUTED, color: TEXT_SECONDARY, fontSize: 12.5 }}>
          {syncNotice}
        </div>
      )}

      {errorMsg && (
        <div role="alert" data-testid="intel-error-alert" style={{ padding: '8px 12px', borderRadius: 6, border: '1px solid var(--border)', backgroundColor: 'var(--cs-danger-bg)', color: 'var(--cs-danger-fg)', fontSize: 12.5 }}>
          {errorMsg}
        </div>
      )}

      <div style={{ overflowX: 'auto', border: BORDER_SUBTLE, borderRadius: 8 }} onClick={handleDelegatedRowClick}>
        <IntelCellContext.Provider value={cellCtx}>
          <CollectionView<IntelSignalRecord>
            label="外部情报评分池"
            manual
            items={signals}
            getItemId={getIntelRowId}
            totalCount={signals.length}
            activeId={expandedId !== null ? String(expandedId) : undefined}
            columns={columns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            searchable={false}
            loading={loading && signals.length === 0}
            loadingMessage="正在加载上游洞察情报..."
            emptyTitle="暂无符合条件的情报或创意，可点击右上角「+ 录入情报/创意」或同步上游洞察中心"
          />
        </IntelCellContext.Provider>
      </div>

      {expandedRow && expandedDraft && (() => {
        const isConverted = expandedRow.status === 'converted_req' || expandedRow.status === 'converted_project';
        const isBusy = busyRowId === expandedRow.id;
        const livePreviewScore = computeWeightedScore(expandedDraft);
        return (
          <form
            data-testid={`intel-expanded-${expandedRow.id}`}
            onSubmit={(e) => { e.preventDefault(); void handleSaveScore(expandedRow); }}
            style={{ padding: 14, borderRadius: 8, border: BORDER_SUBTLE, backgroundColor: SURFACE_MUTED, display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: TEXT_PRIMARY }}>
                {expandedRow.signal_code} · Aha! 风格四维价值评分卡（战略 35% · 收益 35% · 紧迫 20% · 省力 10%）
              </div>
              <div style={{ fontSize: 12.5, color: TEXT_SECONDARY }}>
                实时预览分：<strong data-testid={`live-score-${expandedRow.id}`} style={{ color: TEXT_PRIMARY, marginLeft: 4 }}>{livePreviewScore.toFixed(1)}</strong>{' / 100'}
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
              {SCORE_DIMENSIONS.map((dim) => (
                <label key={dim.key} style={{ fontSize: 12, color: TEXT_PRIMARY }}>
                  {dim.label}：{expandedDraft[dim.key]}
                  <Input type="range" aria-label={dim.ariaLabel} data-testid={`${dim.testIdPrefix}-${expandedRow.id}`} min={1} max={5} value={expandedDraft[dim.key]} onChange={(e) => updateDraftField(expandedRow.id, dim.key, Number(e.target.value))} style={{ width: '100%' }} />
                </label>
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {!isConverted && (
                  <RdSelect
                    aria-label="流转状态"
                    value={expandedDraft.status}
                    onValueChange={(v) => updateDraftField(expandedRow.id, 'status', v)}
                    style={{ ...INPUT_STYLE, width: 140 }}
                    options={[
                      { value: 'new', label: '新录入' },
                      { value: 'triaging', label: '初筛评估中' },
                      { value: 'shortlisted', label: '高价值入围' },
                      { value: 'parked', label: '暂缓搁置' },
                    ]}
                  />
                )}
                <button type="button" data-testid={`btn-save-score-${expandedRow.id}`} disabled={isBusy} onClick={() => void handleSaveScore(expandedRow)} style={BTN_SECONDARY_STYLE}>
                  {isBusy ? '提交中...' : '保存评分'}
                </button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button type="button" data-testid={`btn-convert-req-${expandedRow.id}`} disabled={isBusy || isConverted} onClick={() => void handleConvert(expandedRow, 'requirement')} style={BTN_SECONDARY_STYLE}>
                  <GitPullRequestCreate size={14} />
                  {expandedRow.status === 'converted_req' ? '已转研发需求' : '一键转研发需求'}
                </button>
                <button type="button" data-testid={`btn-convert-proj-${expandedRow.id}`} disabled={isBusy || isConverted} onClick={() => void handleConvert(expandedRow, 'project')} style={BTN_SECONDARY_STYLE}>
                  <FolderPlus size={14} />
                  {expandedRow.status === 'converted_project' ? '已转立项池' : '转入立项池'}
                </button>
              </div>
            </div>
          </form>
        );
      })()}

      <IntelIntakeModal open={modalOpen} saving={savingModal} error={modalError} onClose={() => setModalOpen(false)} onSubmit={handleCreateSignal} />
    </div>
  );
}
