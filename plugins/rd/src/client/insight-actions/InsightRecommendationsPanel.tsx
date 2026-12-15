import { errorText } from '../api/feedback';
import { TabList } from '../ui/TabList';
import React, { useEffect, useLayoutEffect, useState } from 'react';
import { RefreshCw, Search, Wifi, WifiOff } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import {
  INSIGHT_CONVERT_TARGET_LABELS,
  INSIGHT_REC_STATUS_LABELS,
  INSIGHT_REC_STATUSES,
  INSIGHT_REC_TYPE_SHORT_LABELS,
  INSIGHT_REC_TYPES,
  type InsightRecommendationRecord,
  type InsightRecStatus,
  type InsightRecType,
  type InsightSyncStatusResponse,
} from '../../shared/insight-actions/index';
import {
  useInsightActionsApi,
  type InsightActionsApiClient,
} from './insightActionsApi';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_PURPLE_STYLE,
  getFilterCapsuleStyle,
  INPUT_COMPACT_STYLE,
  PANEL_SHELL_STYLE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './insightActionsStyles';
import { ConvertedDocumentAction, RecommendationCard, type ProjectOption } from './RecommendationCard';
import { createIpdRequirementApi } from '../ipd-ops/ipdOpsApi';
import type { IpdRequirementCreateInput, IpdRequirementRecord } from '../../shared/ipd-ops/index';

export interface InsightRecommendationsPanelProps {
  canWrite?: boolean;
  canAdoptToRequirement?: boolean;
  apiClient?: APIClientLike | null;
  api?: InsightActionsApiClient;
  projects?: ProjectOption[];
  onToast?: (msg: string) => void;
  onCreateRequirement?: (input: IpdRequirementCreateInput) => Promise<IpdRequirementRecord>;
}

export function InsightRecommendationsPanel({
  canWrite = true,
  canAdoptToRequirement = canWrite,
  apiClient,
  api: explicitApi,
  projects,
  onToast,
  onCreateRequirement = createIpdRequirementApi,
}: InsightRecommendationsPanelProps) {
  const hookApi = useInsightActionsApi(apiClient);
  const api = explicitApi ?? hookApi;

  const [recs, setRecs] = useState<InsightRecommendationRecord[]>([]);
  const [countsByType, setCountsByType] = useState<Record<InsightRecType, number>>({
    new_charter: 0,
    product_upgrade: 0,
    tech_preresearch: 0,
    tender_compliance: 0,
  });
  const [countsByStatus, setCountsByStatus] = useState<Record<InsightRecStatus, number>>({
    open: 0,
    adopted: 0,
    snoozed: 0,
    dismissed: 0,
  });
  const [syncStatus, setSyncStatus] = useState<InsightSyncStatusResponse | null>(null);

  const [typeFilter, setTypeFilter] = useState<InsightRecType | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<InsightRecStatus | 'ALL'>('open');
  const [searchQ, setSearchQ] = useState('');

  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [listRevision, setListRevision] = useState(0);
  const [syncRevision, setSyncRevision] = useState(0);
  const [converted, setConverted] = useState<InsightRecommendationRecord | null>(null);
  const [convertedToReqIds, setConvertedToReqIds] = useState<Record<number, string>>({});
  const [syncUnavailable, setSyncUnavailable] = useState(false);
  const refreshList = () => setListRevision((n) => n + 1);

  useLayoutEffect(() => {
    let current = true;
    setLoading(true);
    setErrorMsg(null);
    api.listRecs({ rec_type: typeFilter, status: statusFilter, q: searchQ.trim() || undefined }).then((data) => {
      if (!current) return;
      setRecs(Array.isArray(data?.rows) ? data.rows : []);
      setCountsByType(data?.countsByType ?? {
        new_charter: 0,
        product_upgrade: 0,
        tech_preresearch: 0,
        tender_compliance: 0,
      });
      setCountsByStatus(data?.countsByStatus ?? {
        open: 0,
        adopted: 0,
        snoozed: 0,
        dismissed: 0,
      });
    }, (err: unknown) => {
      if (current) setErrorMsg(errorText(err, '加载研发洞察行动建议失败'));
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [api, typeFilter, statusFilter, searchQ, listRevision]);

  useEffect(() => {
    let current = true;
    api.getSyncStatus().then((status) => {
      if (!current) return;
      setSyncStatus(status);
      setSyncUnavailable(false);
    }, () => {
      if (current) setSyncUnavailable(true);
    });
    return () => { current = false; };
  }, [api, syncRevision]);

  const handleScan = async () => {
    setScanning(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    setConverted(null);
    try {
      const res = await api.generateRecs({});
      setSyncRevision((n) => n + 1);
      setNoticeMsg(res.message);
      onToast?.(res.message);
      refreshList();
    } catch (err) {
      setErrorMsg(errorText(err, '刷新扫描建议失败'));
    } finally {
      setScanning(false);
    }
  };

  const handleAdopt = async (
    rec: InsightRecommendationRecord,
    opts?: { project_id?: string },
  ) => {
    setBusyId(rec.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    setConverted(null);
    try {
      const res = await api.adoptConvert({
        id: rec.id,
        expected_lock_version: rec.lock_version,
        project_id: opts?.project_id,
      });
      const msg = `${rec.rec_code} 已采纳并转化为${INSIGHT_CONVERT_TARGET_LABELS[res.target_type]} ${res.target_code}`;
      setNoticeMsg(msg);
      setConverted(res.recommendation);
      onToast?.(msg);
      refreshList();
    } catch (err) {
      setErrorMsg(errorText(err, '采纳并转化失败'));
    } finally {
      setBusyId(null);
    }
  };

  const handleAdoptToRequirement = async (
    rec: InsightRecommendationRecord,
    opts?: { project_id?: string },
  ) => {
    if (!canAdoptToRequirement || convertedToReqIds[rec.id]) return;
    setBusyId(rec.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    setConverted(null);
    try {
      const priority = rec.priority === 'P0' || rec.priority === 'P1' || rec.priority === 'P2' ? rec.priority : 'P1';
      const created = await onCreateRequirement({
        projectId: opts?.project_id || null,
        title: rec.title,
        description: `${rec.rationale}\n建议行动：${rec.recommended_action}`.slice(0, 4000),
        reqLayer: 'product',
        source: '洞察转化',
        priority,
        status: '待评审',
      });
      setConvertedToReqIds((prev) => ({ ...prev, [rec.id]: created.reqCode }));
      const msg = `${rec.rec_code} 已采纳转为研发需求 ${created.reqCode}`;
      setNoticeMsg(msg);
      onToast?.(msg);
    } catch (err) {
      setErrorMsg(errorText(err, '采纳转需求失败'));
    } finally {
      setBusyId(null);
    }
  };

  const handleSnooze = async (rec: InsightRecommendationRecord) => {
    setBusyId(rec.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    setConverted(null);
    try {
      await api.snoozeRec({
        id: rec.id,
        expected_lock_version: rec.lock_version,
        days: 30,
      });
      const msg = `${rec.rec_code} 已暂缓 30 天`;
      setNoticeMsg(msg);
      onToast?.(msg);
      refreshList();
    } catch (err) {
      setErrorMsg(errorText(err, '暂缓操作失败'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (rec: InsightRecommendationRecord, reason: string) => {
    setBusyId(rec.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    setConverted(null);
    try {
      await api.dismissRec({
        id: rec.id,
        expected_lock_version: rec.lock_version,
        decision_reason: reason,
      });
      const msg = `${rec.rec_code} 已忽略`;
      setNoticeMsg(msg);
      onToast?.(msg);
      refreshList();
    } catch (err) {
      setErrorMsg(errorText(err, '忽略操作失败'));
    } finally {
      setBusyId(null);
    }
  };

  const handleReopen = async (rec: InsightRecommendationRecord) => {
    setBusyId(rec.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    setConverted(null);
    try {
      await api.reopenRec({
        id: rec.id,
        expected_lock_version: rec.lock_version,
      });
      const msg = `${rec.rec_code} 已重新打开`;
      setNoticeMsg(msg);
      onToast?.(msg);
      refreshList();
    } catch (err) {
      setErrorMsg(errorText(err, '重新打开失败'));
    } finally {
      setBusyId(null);
    }
  };

  const totalAllTypes =
    countsByType.new_charter +
    countsByType.product_upgrade +
    countsByType.tech_preresearch +
    countsByType.tender_compliance;

  const isLive = syncStatus?.mode === 'live_api';

  return (
    <section
      data-testid="insight-recommendations-panel"
      style={PANEL_SHELL_STYLE}
    >
      {/* Top status bar with single deep-purple primary CTA */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: TEXT_PRIMARY }}>
            研发洞察行动建议引擎
          </div>
          <div
            data-testid="sync-connection-status"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: TEXT_MUTED,
            }}
          >
            {isLive && !syncUnavailable ? (
              <>
                <Wifi size={13} color="var(--cs-success-fg)" />
                <span>
                  已连实时洞察 API（{syncStatus?.endpoint_host ?? 'insights'}）· 零幻觉确定性规则
                </span>
              </>
            ) : (
              <>
                <WifiOff size={13} color="var(--muted-foreground)" />
                <span>{syncUnavailable ? '同步状态暂不可用' : syncStatus
                  ? '仅本地情报模式（基于本地情报/RMA/认证/TRL 实数生成）' : '正在获取同步状态…'}</span>
              </>
            )}
          </div>
        </div>

        {canWrite && <button
          type="button"
          data-testid="btn-generate-recs"
          disabled={scanning}
          onClick={handleScan}
          style={{ ...BTN_PRIMARY_PURPLE_STYLE, opacity: scanning ? 0.65 : 1 }}
        >
          <RefreshCw size={13} />
          {scanning ? '正在扫描...' : '刷新扫描建议'}
        </button>}
      </div>

      {/* 4-type KPI filter capsules */}
      <TabList
        aria-label="建议类型筛选"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}
      >
        <button
          type="button"
          data-testid="filter-type-ALL"
          onClick={() => setTypeFilter('ALL')}
          style={getFilterCapsuleStyle(typeFilter === 'ALL')}
        >
          <span>全部</span>
          <span style={{ color: TEXT_MUTED }}>{totalAllTypes}</span>
        </button>
        {INSIGHT_REC_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            data-testid={`filter-type-${t}`}
            onClick={() => setTypeFilter(t)}
            style={getFilterCapsuleStyle(typeFilter === t)}
          >
            <span>{INSIGHT_REC_TYPE_SHORT_LABELS[t]}</span>
            <span style={{ color: TEXT_MUTED }}>{countsByType[t]}</span>
          </button>
        ))}
      </TabList>

      {/* Status filter pills + search */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '8px 10px',
          borderRadius: 8,
          backgroundColor: SURFACE_MUTED,
          border: BORDER_SUBTLE,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {INSIGHT_REC_STATUSES.map((st) => (
            <button
              key={st}
              type="button"
              data-testid={`filter-status-${st}`}
              onClick={() => setStatusFilter(st)}
              style={getFilterCapsuleStyle(statusFilter === st)}
            >
              <span>{INSIGHT_REC_STATUS_LABELS[st]}</span>
              <span style={{ color: TEXT_MUTED }}>{countsByStatus[st]}</span>
            </button>
          ))}
          <button
            type="button"
            data-testid="filter-status-ALL"
            onClick={() => setStatusFilter('ALL')}
            style={getFilterCapsuleStyle(statusFilter === 'ALL')}
          >
            <span>全部状态</span>
          </button>
        </div>

        <div style={{ position: 'relative', minWidth: 200 }}>
          <Search
            size={13}
            color="var(--muted-foreground)"
            style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="text"
            aria-label="搜索建议"
            data-testid="input-search-recs"
            placeholder="搜索单号、标题或型号..."
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            style={{ ...INPUT_COMPACT_STYLE, paddingLeft: 28, width: '100%' }}
          />
        </div>
      </div>

      {noticeMsg && (
        <div
          data-testid="insight-actions-notice"
          style={{
            padding: '8px 12px',
            borderRadius: 6,
            border: '1px solid var(--border)',
            backgroundColor: 'var(--cs-success-bg)',
            color: 'var(--cs-success-fg)',
            fontSize: 12.5,
          }}
        >
          {noticeMsg}
          {converted && <ConvertedDocumentAction rec={converted} />}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          data-testid="insight-actions-error"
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

      <div aria-label="行动建议列表" aria-busy={loading} role="region">
        {loading && recs.length === 0 ? (
          <div role="status" style={{ padding: 24, textAlign: 'center', fontSize: 13, color: TEXT_MUTED }}>
            正在加载研发洞察行动建议...
          </div>
        ) : recs.length === 0 ? (
          <div
            data-testid="insight-recs-empty"
            style={{
              padding: 28,
              textAlign: 'center',
              fontSize: 13,
              color: TEXT_SECONDARY,
              border: BORDER_SUBTLE,
              borderRadius: 8,
              backgroundColor: SURFACE_MUTED,
            }}
          >
            当前筛选条件下暂无建议卡，可点击右上角「刷新扫描建议」触发最新实数比对。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {recs.map((rec) => (
              <RecommendationCard
                canWrite={canWrite}
                key={rec.id}
                rec={rec}
                busy={busyId === rec.id}
                projects={projects}
                onAdopt={handleAdopt}
                onAdoptToRequirement={canAdoptToRequirement ? handleAdoptToRequirement : undefined}
                convertedReqCode={convertedToReqIds[rec.id]}
                onSnooze={handleSnooze}
                onDismiss={handleDismiss}
                onReopen={handleReopen}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
