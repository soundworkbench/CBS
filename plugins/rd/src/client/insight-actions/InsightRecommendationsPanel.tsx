import { PromoteCase } from './IdeaPool';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { FilterBar } from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  StatusPill,
  WorkbenchDataCard,
  WorkbenchFacetedFilter,
} from '@soundworkbench/workbench-kit/patterns';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import {
  INSIGHT_CONVERT_TARGET_LABELS,
  INSIGHT_REC_PRIORITIES,
  INSIGHT_REC_STATUS_LABELS,
  INSIGHT_REC_STATUSES,
  INSIGHT_REC_TYPE_SHORT_LABELS,
  INSIGHT_REC_TYPES,
  type InsightRecListResponse,
  type InsightRecommendationRecord,
  type InsightRecPriority,
  type InsightRecStatus,
  type InsightRecType,
  type InsightSyncStatusResponse,
} from '../../shared/insight-actions/index';
import {
  useInsightActionsApi,
  type InsightActionsApiClient,
} from './insightActionsApi';
import {
  TEXT_MUTED,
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
  const swrScopeKey = useSwrScopeKey(apiClient);
  const useSwr = !explicitApi;

  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [selectedPriorities, setSelectedPriorities] = useState<string[]>([]);
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>(['open']);
  const [searchQ, setSearchQ] = useState('');

  useEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const queryRecType: InsightRecType | 'ALL' =
    selectedTypes.length === 1 ? (selectedTypes[0] as InsightRecType) : 'ALL';
  const queryStatus: InsightRecStatus | 'ALL' =
    selectedStatuses.length === 1 ? (selectedStatuses[0] as InsightRecStatus) : 'ALL';

  const listCacheKey = `insights:recs:${queryRecType}:${queryStatus}:${searchQ.trim()}`;
  const syncCacheKey = 'insights:sync-status';
  const initialListCached = useSwr ? getCached<InsightRecListResponse>(swrScopeKey, listCacheKey) : undefined;
  const initialSyncCached = useSwr ? getCached<InsightSyncStatusResponse>(swrScopeKey, syncCacheKey) : undefined;

  const [recs, setRecs] = useState<InsightRecommendationRecord[]>(() =>
    Array.isArray(initialListCached?.rows) ? initialListCached.rows : [],
  );
  const [countsByType, setCountsByType] = useState<Record<InsightRecType, number>>(() =>
    initialListCached?.countsByType ?? {
      new_charter: 0,
      product_upgrade: 0,
      tech_preresearch: 0,
      tender_compliance: 0,
    },
  );
  const [countsByStatus, setCountsByStatus] = useState<Record<InsightRecStatus, number>>(() =>
    initialListCached?.countsByStatus ?? {
      open: 0,
      adopted: 0,
      snoozed: 0,
      dismissed: 0,
    },
  );
  const [syncStatus, setSyncStatus] = useState<InsightSyncStatusResponse | null>(() => initialSyncCached ?? null);

  const [loading, setLoading] = useState(!initialListCached);
  const [scanning, setScanning] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [listRevision, setListRevision] = useState(0);
  const [syncRevision, setSyncRevision] = useState(0);
  const lastListRevRef = useRef(0);
  const lastSyncRevRef = useRef(0);
  const lastListScopeRef = useRef(swrScopeKey);
  const lastSyncScopeRef = useRef(swrScopeKey);
  const [converted, setConverted] = useState<InsightRecommendationRecord | null>(null);
  const [convertedToReqIds, setConvertedToReqIds] = useState<Record<number, string>>({});
  const [syncUnavailable, setSyncUnavailable] = useState(false);
  const refreshList = () => setListRevision((n) => n + 1);

  useLayoutEffect(() => {
    let current = true;
    const forceRefresh = listRevision !== lastListRevRef.current;
    lastListRevRef.current = listRevision;
    const scopeChanged = swrScopeKey !== lastListScopeRef.current;
    lastListScopeRef.current = swrScopeKey;
    const cached = useSwr && !forceRefresh
      ? getCached<InsightRecListResponse>(swrScopeKey, listCacheKey)
      : undefined;
    if (cached) {
      setRecs(Array.isArray(cached.rows) ? cached.rows : []);
      setCountsByType(cached.countsByType ?? {
        new_charter: 0,
        product_upgrade: 0,
        tech_preresearch: 0,
        tender_compliance: 0,
      });
      setCountsByStatus(cached.countsByStatus ?? {
        open: 0,
        adopted: 0,
        snoozed: 0,
        dismissed: 0,
      });
      setLoading(false);
    } else {
      if (scopeChanged) {
        setRecs([]);
        setCountsByType({
          new_charter: 0,
          product_upgrade: 0,
          tech_preresearch: 0,
          tender_compliance: 0,
        });
        setCountsByStatus({
          open: 0,
          adopted: 0,
          snoozed: 0,
          dismissed: 0,
        });
        setNoticeMsg(null);
        setConverted(null);
        setConvertedToReqIds({});
      }
      setLoading(true);
    }
    setErrorMsg(null);
    const run = useSwr
      ? swrFetch<InsightRecListResponse>(
          swrScopeKey,
          listCacheKey,
          () => api.listRecs({ rec_type: queryRecType, status: queryStatus, q: searchQ.trim() || undefined }),
          { forceRefresh },
        )
      : api.listRecs({ rec_type: queryRecType, status: queryStatus, q: searchQ.trim() || undefined });
    run.then((data) => {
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
  }, [api, queryRecType, queryStatus, searchQ, listRevision, listCacheKey, swrScopeKey, useSwr]);

  const countsByPriority = useMemo(() => {
    const counts: Record<InsightRecPriority, number> = { P0: 0, P1: 0, P2: 0 };
    for (const r of recs) {
      if (r.priority in counts) counts[r.priority] += 1;
    }
    return counts;
  }, [recs]);

  const visibleRecs = useMemo(
    () => {
      if (selectedTypes.length <= 1 && selectedStatuses.length <= 1 && selectedPriorities.length === 0) return recs;
      return recs.filter((r) => {
        if (selectedTypes.length > 1 && !selectedTypes.includes(r.rec_type)) return false;
        if (selectedStatuses.length > 1 && !selectedStatuses.includes(r.status)) return false;
        if (selectedPriorities.length > 0 && !selectedPriorities.includes(r.priority)) return false;
        return true;
      });
    },
    [recs, selectedTypes, selectedStatuses, selectedPriorities],
  );

  useEffect(() => {
    let current = true;
    const forceRefresh = syncRevision !== lastSyncRevRef.current;
    lastSyncRevRef.current = syncRevision;
    const scopeChanged = swrScopeKey !== lastSyncScopeRef.current;
    lastSyncScopeRef.current = swrScopeKey;
    const cached = useSwr && !forceRefresh
      ? getCached<InsightSyncStatusResponse>(swrScopeKey, syncCacheKey)
      : undefined;
    if (cached) {
      setSyncStatus(cached);
      setSyncUnavailable(false);
    } else if (scopeChanged) {
      setSyncStatus(null);
      setSyncUnavailable(false);
    }
    const run = useSwr
      ? swrFetch<InsightSyncStatusResponse>(swrScopeKey, syncCacheKey, () => api.getSyncStatus(), { forceRefresh })
      : api.getSyncStatus();
    run.then((status) => {
      if (!current) return;
      setSyncStatus(status);
      setSyncUnavailable(false);
    }, () => {
      if (current) setSyncUnavailable(true);
    });
    return () => { current = false; };
  }, [api, syncRevision, syncCacheKey, swrScopeKey, useSwr]);

  const handleScan = async () => {
    setScanning(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    setConverted(null);
    try {
      const res = await api.generateRecs({});
      invalidateSwr('insights:');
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
      invalidateSwr('insights:');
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
      invalidateSwr('ipd:requirements');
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
      invalidateSwr('insights:');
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
      invalidateSwr('insights:');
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
      invalidateSwr('insights:');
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

  const isLive = syncStatus?.mode === 'live_api';
  const activeFilterCount =
    (searchQ.trim() ? 1 : 0) +
    (selectedTypes.length > 0 ? 1 : 0) +
    (selectedPriorities.length > 0 ? 1 : 0) +
    (!(selectedStatuses.length === 1 && selectedStatuses[0] === 'open') ? 1 : 0);

  return (
    <WorkbenchDataCard
      data-testid="insight-recommendations-panel"
      style={{ minWidth: 0 }}
      toolbar={
        <div
          data-insight-recs-toolbar="true"
          style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              minWidth: 0,
            }}
          >
            <FilterBar
              search={searchQ}
              onSearchChange={setSearchQ}
              searchLabel="搜索建议"
              placeholder="搜索单号、标题或型号..."
              filters={
                <>
                  <WorkbenchFacetedFilter
                    title="建议类型"
                    value={selectedTypes}
                    onChange={setSelectedTypes}
                    options={INSIGHT_REC_TYPES.map((t) => ({
                      value: t,
                      label: INSIGHT_REC_TYPE_SHORT_LABELS[t],
                      count: countsByType[t],
                    }))}
                  />
                  <WorkbenchFacetedFilter
                    title="优先级"
                    value={selectedPriorities}
                    onChange={setSelectedPriorities}
                    options={INSIGHT_REC_PRIORITIES.map((p) => ({
                      value: p,
                      label: p,
                      count: countsByPriority[p],
                    }))}
                  />
                  <WorkbenchFacetedFilter
                    title="处理状态"
                    value={selectedStatuses}
                    onChange={setSelectedStatuses}
                    options={INSIGHT_REC_STATUSES.map((st) => ({
                      value: st,
                      label: INSIGHT_REC_STATUS_LABELS[st],
                      count: countsByStatus[st],
                    }))}
                  />
                </>
              }
              quickFilters={INSIGHT_REC_STATUSES.map((st) => ({
                id: st,
                label: INSIGHT_REC_STATUS_LABELS[st],
                count: countsByStatus[st],
                selected: selectedStatuses.length === 1 && selectedStatuses[0] === st,
                onClick: () => setSelectedStatuses([st]),
              }))}
              activeCount={activeFilterCount}
              onReset={() => {
                setSearchQ('');
                setSelectedTypes([]);
                setSelectedPriorities([]);
                setSelectedStatuses(['open']);
              }}
            />
            {canWrite && (
              <Button
                variant="default"
                size="sm"
                data-testid="btn-generate-recs"
                disabled={scanning}
                onClick={handleScan}
                style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
              >
                <RefreshCw size={13} />
                {scanning ? '正在扫描...' : '刷新扫描建议'}
              </Button>
            )}
          </div>
          <div
            data-testid="sync-connection-status"
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: TEXT_MUTED }}
          >
            {isLive && !syncUnavailable ? (
              <StatusPill tone="ok">
                <Wifi size={12} aria-hidden />
                <span>
                  已连实时洞察 API（{syncStatus?.endpoint_host ?? 'insights'}）· 零幻觉确定性规则
                </span>
              </StatusPill>
            ) : (
              <StatusPill tone="neutral">
                <WifiOff size={12} aria-hidden />
                <span>
                  {syncUnavailable
                    ? '同步状态暂不可用'
                    : syncStatus
                      ? '仅本地情报模式（基于本地情报/RMA/认证/TRL 实数生成）'
                      : '正在获取同步状态…'}
                </span>
              </StatusPill>
            )}
          </div>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        {noticeMsg && (
          <Alert data-testid="insight-actions-notice" variant="default">
            {noticeMsg}
            {converted && <ConvertedDocumentAction rec={converted} />}
          </Alert>
        )}

        {errorMsg && (
          <Alert data-testid="insight-actions-error" variant="destructive">
            {errorMsg}
          </Alert>
        )}

        <div aria-label="行动建议列表" aria-busy={loading} role="region">
          {loading && visibleRecs.length === 0 ? (
            <div role="status" style={{ padding: 24, textAlign: 'center', fontSize: 13, color: TEXT_MUTED }}>
              正在加载研发洞察行动建议...
            </div>
          ) : visibleRecs.length === 0 ? (
            <div
              data-testid="insight-recs-empty"
              style={{
                padding: 28,
                textAlign: 'center',
                fontSize: 13,
                color: TEXT_SECONDARY,
                border: '1px solid var(--border)',
                borderRadius: 8,
                backgroundColor: 'var(--card)',
              }}
            >
              当前筛选条件下暂无建议卡，可点击右上角「刷新扫描建议」触发最新实数比对。
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {visibleRecs.map((rec) => (
                <RecommendationCard
                  canWrite={canWrite}
                  key={rec.id}
                  rec={rec}
                  busy={busyId === rec.id}
                  projects={projects}
                  onAdopt={handleAdopt}
                  onAdoptToRequirement={canAdoptToRequirement ? handleAdoptToRequirement : undefined}
                  promotion={<PromoteCase apiClient={apiClient} code={'REC-' + rec.id} title={rec.title} line={rec.product_line} />}
                  convertedReqCode={convertedToReqIds[rec.id]}
                  onSnooze={handleSnooze}
                  onDismiss={handleDismiss}
                  onReopen={handleReopen}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </WorkbenchDataCard>
  );
}
