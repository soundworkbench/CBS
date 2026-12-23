import { signalLineLabel } from '../../shared/product-lines';
import { usePlatformLines } from '../admin-config/runtime';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Search } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import {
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
  INPUT_STYLE,
  PANEL_CARD_STYLE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './intelIntakeStyles';
import { IntelScorecardRow, type IntelDraftScore } from './IntelScorecardRow';

export interface IntelIntakePanelProps {
  apiClient?: APIClientLike | null;
  api?: IntelIntakeApiClient;
  onToast?: (msg: string) => void;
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

  return (
    <div className="cry-rd-root" data-testid="intel-intake-panel" style={PANEL_CARD_STYLE}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: TEXT_PRIMARY }}>
            上游洞察情报与创意价值评分池
          </div>
          <div style={{ fontSize: 12, color: TEXT_MUTED }}>
            共 {total} 条 · 平均价值分 {avgScore.toFixed(1)} · 已转需求 {countsByStatus.converted_req} ·
            已转立项池 {countsByStatus.converted_project}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            data-testid="btn-sync-insight-center"
            onClick={handleSyncInsightCenter}
            disabled={syncing}
            style={BTN_SECONDARY_STYLE}
          >
            <RefreshCw size={14} />
            {syncing ? '同步中...' : '同步洞察中心'}
          </button>
          <button
            type="button"
            data-testid="btn-create-intel"
            onClick={() => {
              setModalError(null);
              setModalOpen(true);
            }}
            style={BTN_PRIMARY_PURPLE_STYLE}
          >
            <Plus size={14} />
            录入情报/创意
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
          gap: 8,
          padding: 10,
          borderRadius: 8,
          border: BORDER_SUBTLE,
          backgroundColor: SURFACE_MUTED,
        }}
      >
        <RdSelect
          aria-label="按产线筛选"
          data-testid="filter-product-line"
          value={lineFilter}
          onValueChange={(nextValue) => setLineFilter(nextValue as IntelProductLine | 'ALL')}
          style={INPUT_STYLE}
          options={[
            { value: 'ALL', label: '全部产线' },
            ...INTEL_PRODUCT_LINES.map((line) => ({ value: line, label: INTEL_PRODUCT_LINE_LABELS[line] })),
          ]}
        />

        <RdSelect
          aria-label="按来源渠道筛选"
          data-testid="filter-source-channel"
          value={channelFilter}
          onValueChange={(nextValue) => setChannelFilter(nextValue as IntelSourceChannel | 'ALL')}
          style={INPUT_STYLE}
          options={[
            { value: 'ALL', label: '全部来源渠道' },
            ...INTEL_SOURCE_CHANNELS.map((ch) => ({ value: ch, label: INTEL_SOURCE_CHANNEL_LABELS[ch] })),
          ]}
        />

        <RdSelect
          aria-label="按分类筛选"
          data-testid="filter-category"
          value={categoryFilter}
          onValueChange={(nextValue) => setCategoryFilter(nextValue as IntelCategory | 'ALL')}
          style={INPUT_STYLE}
          options={[
            { value: 'ALL', label: '全部分类' },
            ...INTEL_CATEGORIES.map((cat) => ({ value: cat, label: INTEL_CATEGORY_LABELS[cat] })),
          ]}
        />

        <RdSelect
          aria-label="按状态筛选"
          data-testid="filter-status"
          value={statusFilter}
          onValueChange={(nextValue) => setStatusFilter(nextValue as IntelStatus | 'ALL')}
          style={INPUT_STYLE}
          options={[
            { value: 'ALL', label: '全部状态' },
            ...INTEL_STATUSES.map((st) => ({ value: st, label: INTEL_STATUS_LABELS[st] })),
          ]}
        />

        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <Search
            size={13}
            style={{ position: 'absolute', left: 9, color: TEXT_MUTED, pointerEvents: 'none' }}
          />
          <input
            type="search"
            aria-label="搜索情报关键词"
            placeholder="搜索编号 / 标题..."
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            style={{ ...INPUT_STYLE, paddingLeft: 28 }}
          />
        </div>
      </div>

      {syncNotice && (
        <div
          role="status"
          data-testid="intel-sync-notice"
          style={{
            padding: '8px 12px',
            borderRadius: 6,
            border: BORDER_SUBTLE,
            backgroundColor: SURFACE_MUTED,
            color: TEXT_SECONDARY,
            fontSize: 12.5,
          }}
        >
          {syncNotice}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          data-testid="intel-error-alert"
          style={{
            padding: '8px 12px',
            borderRadius: 6,
            border: '1px solid var(--border)',
            backgroundColor: 'var(--cs-danger-bg)',
            color: 'var(--cs-danger-fg)',
            fontSize: 12.5,
          }}
        >
          {errorMsg}
        </div>
      )}

      <div style={{ overflowX: 'auto', border: BORDER_SUBTLE, borderRadius: 8 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
          <thead>
            <tr
              style={{
                backgroundColor: SURFACE_MUTED,
                borderBottom: BORDER_SUBTLE,
                color: TEXT_MUTED,
                textAlign: 'left',
              }}
            >
              <th style={{ padding: '9px 10px', width: 32 }} />
              <th style={{ padding: '9px 10px' }}>编号 / 来源</th>
              <th style={{ padding: '9px 10px' }}>产线 / 分类</th>
              <th style={{ padding: '9px 10px' }}>情报与创意标题</th>
              <th style={{ padding: '9px 10px', width: 145 }}>综合价值分</th>
              <th style={{ padding: '9px 10px', width: 120 }}>状态</th>
              <th style={{ padding: '9px 10px', width: 150, textAlign: 'right' }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading && signals.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: 24, textAlign: 'center', color: TEXT_MUTED }}>
                  正在加载洞察情报评分卡...
                </td>
              </tr>
            ) : signals.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: 28, textAlign: 'center', color: TEXT_MUTED }}>
                  暂无符合条件的情报或创意，可点击右上角「+ 录入情报/创意」或同步上游洞察中心
                </td>
              </tr>
            ) : (
              signals.map((row) => (
                <IntelScorecardRow
                  key={row.id}
                  row={row}
                  isExpanded={expandedId === row.id}
                  isBusy={busyRowId === row.id}
                  draft={draftScores[row.id]}
                  onToggleExpand={toggleExpand}
                  onUpdateDraft={updateDraftField}
                  onSaveScore={(r) => void handleSaveScore(r)}
                  onConvert={(r, t) => void handleConvert(r, t)}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      <IntelIntakeModal
        open={modalOpen}
        saving={savingModal}
        error={modalError}
        onClose={() => setModalOpen(false)}
        onSubmit={handleCreateSignal}
      />
    </div>
  );
}
