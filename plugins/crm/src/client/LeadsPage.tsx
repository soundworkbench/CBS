import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BulkActionBar,
  Button,
  CellCode,
  CellEmpty,
  CellText,
  Checkbox,
  ConfirmDangerDialog,
  DetailDrawer,
  EmptyState,
  FilterBar,
  InlineStatusSelect,
  Input,
  RecordCollectionView,
  SavedViewsBar,
  StageKanbanBoard,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TimelineList,
  WorkbenchEmpty,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchLoading,
  WorkbenchPage,
  WorkbenchPageHeader,
  type SavedView,
  type StageKanbanColumn,
  type TimelineItem,
} from '@soundworkbench/workbench-kit';
import {
  LEAD_STAGE_LABELS,
  LEAD_STAGE_ORDER,
  LEAD_STATUS_LABELS,
  LEAD_STATUS_TONES,
  SCORE_GRADE_TONES,
  normalizePhone,
  type DedupMatch,
  type LeadAnalyticsSummary,
  type LeadEventRecord,
  type LeadRecord,
  type LeadStage,
  type LeadStatus,
} from '../shared/leads';
import { createBrowserLeadsApi, LeadsApiError, type LeadsClientApi } from './leads-api';

interface LeadsFilterState {
  status: LeadStatus | 'all';
  ownerId: string;
  overdueBucket: 'gt_48h' | 'gt_72h' | '';
  overdueOnly: boolean;
  mineOnly: boolean;
}

const DEFAULT_FILTER: LeadsFilterState = {
  status: 'all',
  ownerId: '',
  overdueBucket: '',
  overdueOnly: false,
  mineOnly: false,
};

const PRESET_VIEWS: readonly [SavedView<LeadsFilterState>, ...SavedView<LeadsFilterState>[]] = [
  { id: 'all', label: '全部线索', value: DEFAULT_FILTER, isDefault: true, locked: true },
  { id: 'triage', label: '待分拣', value: { ...DEFAULT_FILTER, status: 'pending_triage' }, locked: true },
  { id: 'dispatch', label: '待改派', value: { ...DEFAULT_FILTER, status: 'pending_dispatch' }, locked: true },
  { id: 'overdue', label: '超时未跟进', value: { ...DEFAULT_FILTER, overdueOnly: true }, locked: true },
];

const INLINE_STAGE_OPTIONS: readonly { value: LeadStage; label: string; tone: 'neutral' | 'info' | 'warn' | 'ok' }[] = [
  { value: 'awaiting_first_call', label: LEAD_STAGE_LABELS.awaiting_first_call, tone: 'warn' },
  { value: 'contacting', label: LEAD_STAGE_LABELS.contacting, tone: 'info' },
  { value: 'connected', label: LEAD_STAGE_LABELS.connected, tone: 'neutral' },
  { value: 'converted', label: LEAD_STAGE_LABELS.converted, tone: 'ok' },
];

const KANBAN_COLUMNS: readonly StageKanbanColumn[] = LEAD_STAGE_ORDER.map(stage => ({
  id: stage,
  title: LEAD_STAGE_LABELS[stage],
  tone: stage === 'converted' ? 'ok' : stage === 'awaiting_first_call' ? 'warn' : 'info',
}));

function mapEventsToTimeline(events: readonly LeadEventRecord[]): TimelineItem[] {
  const kindLabel: Record<string, string> = {
    create: '新建线索',
    asr_extract: '录音转写',
    callback_merge: '24h 回电合并',
    multimodal_capture: '多模态采集',
    registry_verify: '主体核验',
    market_confirm: '市场初审确认',
    market_archive: '非询盘归档',
    leader_reassign: '组长改派',
    stage_change: '阶段推进',
    followup: '跟进记录',
    watchdog_remind: '48h 超时提醒',
    convert: '转为商机',
  };
  return events.map(ev => ({
    id: ev.id,
    status: ev.kind === 'convert' || ev.kind === 'market_confirm' ? 'approved'
      : ev.kind === 'market_archive' ? 'rejected'
        : ev.kind === 'watchdog_remind' ? 'pending'
          : 'info',
    actor: `成员 #${ev.actor_id}`,
    role: kindLabel[ev.kind] ?? ev.kind,
    time: ev.created_at.slice(0, 16).replace('T', ' '),
    dateTime: ev.created_at,
    detail: ev.sync_status === 'failed'
      ? '外部同步失败，已留痕待重试'
      : typeof ev.delta.reason === 'string'
        ? ev.delta.reason
        : kindLabel[ev.kind] ?? ev.kind,
  }));
}

export interface LeadsPageProps {
  api?: LeadsClientApi;
  onOpenBlueprint?: () => void;
  defaultProductLine?: string;
  initialState?: {
    loading?: boolean;
    forbidden?: boolean;
    error?: string | null;
    items?: LeadRecord[];
    analytics?: LeadAnalyticsSummary;
    conversionReady?: boolean;
  };
}

export function LeadsPage({
  api: injectedApi,
  onOpenBlueprint,
  defaultProductLine = 'alpha',
  initialState,
}: LeadsPageProps) {
  const api = useMemo(() => injectedApi ?? createBrowserLeadsApi(), [injectedApi]);

  const [items, setItems] = useState<LeadRecord[]>(initialState?.items ?? []);
  const [analytics, setAnalytics] = useState<LeadAnalyticsSummary>(
    initialState?.analytics ?? {
      total: 0,
      pendingTriage: 0,
      pendingDispatch: 0,
      assigned: 0,
      converted: 0,
      overdueCount: 0,
      byOwner: [],
      overdueBuckets: [
        { key: 'gt_48h', label: '超 48 工作小时', count: 0 },
        { key: 'gt_72h', label: '超 72 工作小时', count: 0 },
      ],
    },
  );
  const [conversionReady, setConversionReady] = useState<boolean>(initialState?.conversionReady ?? false);
  const [loading, setLoading] = useState<boolean>(initialState?.loading ?? !initialState);
  const [forbidden, setForbidden] = useState<boolean>(initialState?.forbidden ?? false);
  const [error, setError] = useState<string | null>(initialState?.error ?? null);

  // Filters & view state
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<LeadsFilterState>(DEFAULT_FILTER);
  const [activeViewId, setActiveViewId] = useState('all');
  const [displayMode, setDisplayMode] = useState<'list' | 'kanban'>('list');
  const [insightOpen, setInsightOpen] = useState(false);

  // Inline quick create state (zero-modal, preserves draft on error)
  const [draftCompany, setDraftCompany] = useState('');
  const [draftPhone, setDraftPhone] = useState('');
  const [draftModel, setDraftModel] = useState('');
  const [draftRequirement, setDraftRequirement] = useState('');
  const [dedupMatches, setDedupMatches] = useState<DedupMatch[]>([]);
  const [dedupBlocked, setDedupBlocked] = useState(false);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

  // Selection & bulk triage
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  // Detail drawer with request sequence guard to prevent out-of-order overwrites
  const [activeLeadId, setActiveLeadId] = useState<string | null>(null);
  const [detailLead, setDetailLead] = useState<LeadRecord | null>(null);
  const [detailTimeline, setDetailTimeline] = useState<LeadEventRecord[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [drawerDirty, setDrawerDirty] = useState(false);
  const [reassignTargetId, setReassignTargetId] = useState('');
  const [drawerCompanyEdit, setDrawerCompanyEdit] = useState('');
  const [convertDialogOpen, setConvertDialogOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const detailRequestSeqRef = useRef(0);

  const hasActiveFilter = Boolean(
    search.trim() ||
    filter.status !== 'all' ||
    filter.ownerId ||
    filter.overdueOnly ||
    filter.overdueBucket ||
    filter.mineOnly,
  );

  const activeFilterCount =
    (search.trim() ? 1 : 0) +
    (filter.status !== 'all' ? 1 : 0) +
    (filter.ownerId ? 1 : 0) +
    (filter.overdueOnly ? 1 : 0) +
    (filter.overdueBucket ? 1 : 0) +
    (filter.mineOnly ? 1 : 0);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await api.list({
        status: filter.status,
        search: search.trim() || undefined,
        ownerId: filter.ownerId || undefined,
        overdueOnly: filter.overdueOnly || undefined,
        overdueBucket: filter.overdueBucket || undefined,
        mineOnly: filter.mineOnly || undefined,
      });
      setItems(res.items);
      setAnalytics(res.analytics);
      setConversionReady(res.conversionReady);
    } catch (err) {
      if (err instanceof LeadsApiError && (err.status === 401 || err.status === 403)) {
        setForbidden(true);
      } else {
        setError(err instanceof Error ? err.message : '加载线索列表失败，请重试');
      }
    } finally {
      setLoading(false);
    }
  }, [api, filter, search]);

  useEffect(() => {
    if (initialState) return;
    void loadList();
  }, [loadList, initialState]);

  const openLeadDetail = useCallback((lead: LeadRecord) => {
    const seq = ++detailRequestSeqRef.current;
    setActiveLeadId(lead.id);
    setDetailLead(lead);
    setDrawerCompanyEdit(lead.company_name);
    setReassignTargetId(lead.routed_owner_id ?? '');
    setDrawerDirty(false);
    setDetailLoading(true);

    void api.getDetail(lead.id).then(
      res => {
        if (seq !== detailRequestSeqRef.current) return;
        setDetailLead(res.lead);
        setDetailTimeline(res.timeline);
        setConversionReady(res.conversionReady);
        setDrawerCompanyEdit(res.lead.company_name);
        setDetailLoading(false);
      },
      err => {
        if (seq !== detailRequestSeqRef.current) return;
        setDetailLoading(false);
        setFeedbackNotice(err instanceof Error ? err.message : '加载线索详情失败');
      },
    );
  }, [api]);

  const activeIndex = useMemo(
    () => (activeLeadId ? items.findIndex(item => item.id === activeLeadId) : -1),
    [items, activeLeadId],
  );

  const handlePrevRow = activeIndex > 0 ? () => openLeadDetail(items[activeIndex - 1]) : undefined;
  const handleNextRow = activeIndex >= 0 && activeIndex < items.length - 1
    ? () => openLeadDetail(items[activeIndex + 1])
    : undefined;

  // Real-time phone / company dedup check
  const handlePhoneCheck = useCallback(async (phoneVal: string, companyVal: string) => {
    const normalized = normalizePhone(phoneVal);
    if (!normalized && !companyVal.trim()) {
      setDedupMatches([]);
      setDedupBlocked(false);
      return;
    }
    try {
      const res = await api.dedup({ phone: phoneVal, companyName: companyVal });
      setDedupMatches(res.matches);
      setDedupBlocked(res.blocked || res.reviewRequired);
    } catch {
      // Non-fatal during live preview; server still enforces on submit
    }
  }, [api]);

  // Inline create submit (preserves draft on error!)
  const handleInlineCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draftCompany.trim() || createSubmitting) return;
    setCreateSubmitting(true);
    setFeedbackNotice(null);
    try {
      const res = await api.create({
        companyName: draftCompany.trim(),
        phone: draftPhone.trim() || undefined,
        modelHint: draftModel.trim() || undefined,
        requirement: draftRequirement.trim() || undefined,
        productLine: defaultProductLine,
      });
      if (!res.created && res.duplicate) {
        setDedupMatches(res.matches ?? []);
        setDedupBlocked(true);
        setFeedbackNotice(res.reviewRequired
          ? '命中超过 24 小时同手机号线索，请人工复核，未自动合并'
          : '命中同手机号重复线索，已免重录');
        return;
      }
      if (res.lead) {
        setItems(prev => [res.lead!, ...prev]);
        setDraftCompany('');
        setDraftPhone('');
        setDraftModel('');
        setDraftRequirement('');
        setDedupMatches([]);
        setDedupBlocked(false);
        setFeedbackNotice(`已创建线索 ${res.lead.lead_code}`);
      }
    } catch (err) {
      // Preserve draft inputs on failure
      setFeedbackNotice(err instanceof Error ? err.message : '新建线索失败，草稿已保留');
    } finally {
      setCreateSubmitting(false);
    }
  };

  // Bulk triage: processes ALL selected pending_triage leads
  const selectedPendingTriageIds = useMemo(
    () => items.filter(item => selectedIds.has(item.id) && item.status === 'pending_triage').map(item => item.id),
    [items, selectedIds],
  );

  const handleBulkTriage = async (decision: 'confirm' | 'archive') => {
    if (!selectedPendingTriageIds.length || bulkBusy) return;
    setBulkBusy(true);
    setFeedbackNotice(null);
    try {
      const res = await api.bulkMarketConfirm({
        leadIds: selectedPendingTriageIds,
        decision,
      });
      setFeedbackNotice(
        `批量分拣完成：成功 ${res.succeeded.length} 条` +
        (res.failed.length ? `，失败 ${res.failed.length} 条` : ''),
      );
      setSelectedIds(new Set());
      await loadList();
    } catch (err) {
      setFeedbackNotice(err instanceof Error ? err.message : '批量分拣失败，请重试');
    } finally {
      setBulkBusy(false);
    }
  };

  // Stage transition with optimistic update and version-conflict rollback
  const handleStageMove = async (lead: LeadRecord, targetStage: LeadStage) => {
    if (lead.stage === targetStage || targetStage === 'converted') return;
    const previousItems = items;
    setItems(prev => prev.map(row => (row.id === lead.id ? { ...row, stage: targetStage } : row)));
    try {
      const res = await api.updateStage({
        leadId: lead.id,
        stage: targetStage,
        version: lead.version,
      });
      setItems(prev => prev.map(row => (row.id === lead.id ? res.lead : row)));
      if (detailLead?.id === lead.id) setDetailLead(res.lead);
      setFeedbackNotice(res.gentleHint ?? `已推进阶段至「${LEAD_STAGE_LABELS[targetStage]}」`);
    } catch (err) {
      // Rollback optimistic update on version conflict or error
      setItems(previousItems);
      setFeedbackNotice(err instanceof Error ? err.message : '阶段推进失败，已回滚');
    }
  };

  const handleMarketConfirmSingle = async (decision: 'confirm' | 'archive') => {
    if (!detailLead || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await api.marketConfirm({
        leadId: detailLead.id,
        decision,
        companyName: drawerCompanyEdit.trim() || undefined,
      });
      setDetailLead(res.lead);
      setDrawerDirty(false);
      setItems(prev => prev.map(row => (row.id === res.lead.id ? res.lead : row)));
      setFeedbackNotice(decision === 'confirm' ? '初审已确认，进入待组长改派' : '已归档非询盘线索');
    } catch (err) {
      setFeedbackNotice(err instanceof Error ? err.message : '分拣操作失败');
    } finally {
      setActionBusy(false);
    }
  };

  const handleLeaderReassign = async () => {
    if (!detailLead || !reassignTargetId.trim() || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await api.leaderReassign({
        leadId: detailLead.id,
        targetOwnerId: reassignTargetId.trim(),
        version: detailLead.version,
        eventKey: `web-reassign:${detailLead.id}:${detailLead.version}:${reassignTargetId.trim()}`,
      });
      setDetailLead(res.lead);
      setDrawerDirty(false);
      setItems(prev => prev.map(row => (row.id === res.lead.id ? res.lead : row)));
      setFeedbackNotice(`已改派至成员 #${res.lead.owner_id}`);
    } catch (err) {
      setFeedbackNotice(err instanceof Error ? err.message : '改派失败');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConvertConfirm = async () => {
    if (!detailLead || !conversionReady || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await api.convertToDeal({
        leadId: detailLead.id,
        version: detailLead.version,
        eventKey: `convert:${detailLead.id}`,
      });
      setDetailLead(res.lead);
      setItems(prev => prev.map(row => (row.id === res.lead.id ? res.lead : row)));
      setConvertDialogOpen(false);
      setFeedbackNotice(`已转化为商机 #${res.dealId}`);
    } catch (err) {
      setFeedbackNotice(err instanceof Error ? err.message : '转化商机失败');
    } finally {
      setActionBusy(false);
    }
  };

  const resetAllFilters = () => {
    setSearch('');
    setFilter(DEFAULT_FILTER);
    setActiveViewId('all');
  };

  const toggleSelectRow = (id: string, checked: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds(checked ? new Set(items.map(i => i.id)) : new Set());
  };

  return (
    <WorkbenchPage>
      <WorkbenchPageHeader
        title="线索"
        description="线索采集、查重、两级分派与阶段转化。"
        actions={
          <div className="sw-crm-header-actions">
            {!forbidden && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDisplayMode(m => (m === 'list' ? 'kanban' : 'list'))}
                >
                  {displayMode === 'list' ? '阶段看板' : '五列清单'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  aria-pressed={insightOpen}
                  onClick={() => setInsightOpen(open => !open)}
                >
                  {insightOpen ? '收起洞察' : '洞察抽屉'}
                </Button>
              </>
            )}
            {onOpenBlueprint && (
              <Button variant="outline" size="sm" onClick={onOpenBlueprint}>
                系统蓝图
              </Button>
            )}
          </div>
        }
      />

      {forbidden ? (
        <WorkbenchForbidden message="您当前没有销售线索工作区的访问权限，请联系管理员核对组织范围与产品线授权。" />
      ) : (
        <>

      {/* Zero-modal top inline create strip (single primary solid CTA on screen) */}
      <section className="sw-crm-panel sw-crm-inline-create" aria-label="行内新建线索">
        <form className="sw-crm-inline-form" onSubmit={handleInlineCreate}>
          <Input
            name="companyName"
            aria-label="公司名称"
            placeholder="公司名称（必填）"
            value={draftCompany}
            onChange={e => setDraftCompany(e.target.value)}
            onBlur={() => void handlePhoneCheck(draftPhone, draftCompany)}
          />
          <Input
            name="phone"
            aria-label="联系电话"
            placeholder="手机号（实时查重）"
            value={draftPhone}
            onChange={e => setDraftPhone(e.target.value)}
            onBlur={() => void handlePhoneCheck(draftPhone, draftCompany)}
          />
          <Input
            name="modelHint"
            aria-label="意向型号"
            placeholder="意向型号"
            value={draftModel}
            onChange={e => setDraftModel(e.target.value)}
          />
          <Input
            name="requirement"
            aria-label="需求摘要"
            placeholder="需求摘要"
            value={draftRequirement}
            onChange={e => setDraftRequirement(e.target.value)}
          />
          <Button
            type="submit"
            variant="default"
            disabled={!draftCompany.trim() || createSubmitting || dedupBlocked}
          >
            {createSubmitting ? '提交中…' : '新建线索'}
          </Button>
        </form>

        {dedupMatches.length > 0 && (
          <div className="sw-crm-dedup-banner" role="status" data-slot="dedup-banner">
            {dedupMatches.map((match, index) => (
              <div key={`${match.source}-${index}`} className="sw-crm-dedup-item">
                <span>{match.reason}</span>
                {!match.masked && match.companyName && <span> · {match.companyName}</span>}
                {!match.masked && match.chatTargetOwnerId && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setFeedbackNotice(`已发起与原跟进人 #${match.chatTargetOwnerId} 的私聊会话`)}
                  >
                    私聊原跟进人
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}

        {feedbackNotice && (
          <div className="sw-crm-feedback" role="status">
            <span>{feedbackNotice}</span>
            <Button variant="ghost" size="sm" onClick={() => setFeedbackNotice(null)}>
              关闭
            </Button>
          </div>
        )}
      </section>

      <div className={insightOpen ? 'sw-crm-workspace sw-crm-workspace-split' : 'sw-crm-workspace'}>
        <div className="sw-crm-main-column sw-crm-panel">
          <SavedViewsBar
            presets={PRESET_VIEWS}
            currentValue={filter}
            activeId={activeViewId}
            onChange={view => {
              setActiveViewId(view.id);
              setFilter(view.value);
            }}
          />

          <FilterBar
            search={search}
            onSearchChange={setSearch}
            searchLabel="搜索线索"
            placeholder="按单号、公司或型号搜索…"
            activeCount={activeFilterCount}
            onReset={resetAllFilters}
            quickFilters={[
              {
                id: 'overdue',
                label: '48h 超时',
                count: analytics.overdueCount,
                selected: filter.overdueOnly,
                onClick: () => setFilter(prev => ({ ...prev, overdueOnly: !prev.overdueOnly, overdueBucket: '' })),
              },
              {
                id: 'mine',
                label: '仅看我的',
                selected: filter.mineOnly,
                onClick: () => setFilter(prev => ({ ...prev, mineOnly: !prev.mineOnly })),
              },
            ]}
          />

          <BulkActionBar
            selectedCount={selectedIds.size}
            onClear={() => setSelectedIds(new Set())}
            actions={
              <div className="sw-crm-bulk-actions">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!selectedPendingTriageIds.length || bulkBusy}
                  onClick={() => void handleBulkTriage('confirm')}
                >
                  批量分拣确认（{selectedPendingTriageIds.length}）
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!selectedPendingTriageIds.length || bulkBusy}
                  onClick={() => void handleBulkTriage('archive')}
                >
                  批量归档
                </Button>
              </div>
            }
          />

          {loading ? (
            <WorkbenchLoading message="正在加载线索列表…" />
          ) : error ? (
            <WorkbenchError message={error} retryLabel="重新加载" onRetry={() => void loadList()} />
          ) : items.length === 0 ? (
            hasActiveFilter ? (
              <EmptyState
                title="当前筛选条件下无匹配线索"
                description="请调整搜索词或清除筛选条件后重试。"
                action={<Button variant="outline" onClick={resetAllFilters}>重置筛选</Button>}
              />
            ) : (
              <WorkbenchEmpty message="暂无线索记录，可在上方行内表单快速新建第一条线索。" />
            )
          ) : displayMode === 'kanban' ? (
            <StageKanbanBoard
              aria-label="线索阶段看板"
              columns={KANBAN_COLUMNS}
              items={items}
              getItemId={item => item.id}
              getColumnId={item => item.stage}
              selectedId={activeLeadId}
              onSelectItem={openLeadDetail}
              canMoveItem={(_item, targetCol) => targetCol !== 'converted'}
              onMoveItem={(item, targetCol) => void handleStageMove(item, targetCol as LeadStage)}
              getCardProps={item => ({
                code: item.lead_code,
                title: item.company_name,
                subtitle: item.model_hint ?? item.source,
                status: { label: `${item.score_grade} 级`, tone: SCORE_GRADE_TONES[item.score_grade] },
                nextActivity: item.next_action
                  ? { label: item.next_action }
                  : { label: '尚未安排下次动作', missing: true },
              })}
            />
          ) : (
            <RecordCollectionView
              items={items}
              getItemId={item => item.id}
              viewMode="list"
              showViewToggle={false}
              selectedId={activeLeadId}
              renderList={rows => (
                <Table stickyHeader>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="sw-crm-col-check">
                        <Checkbox
                          aria-label="全选当前线索"
                          checked={rows.length > 0 && selectedIds.size === rows.length}
                          onCheckedChange={checked => toggleSelectAll(Boolean(checked))}
                        />
                      </TableHead>
                      <TableHead>线索与公司</TableHead>
                      <TableHead>意向评分</TableHead>
                      <TableHead>下次动作</TableHead>
                      <TableHead>渠道来源</TableHead>
                      <TableHead>当前状态</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map(lead => (
                      <TableRow
                        key={lead.id}
                        data-record-id={lead.id}
                        aria-selected={lead.id === activeLeadId}
                        onClick={() => openLeadDetail(lead)}
                      >
                        <TableCell onClick={e => e.stopPropagation()}>
                          <Checkbox
                            aria-label={`选择 ${lead.company_name}`}
                            checked={selectedIds.has(lead.id)}
                            onCheckedChange={checked => toggleSelectRow(lead.id, Boolean(checked))}
                          />
                        </TableCell>
                        <TableCell>
                          <div className="sw-crm-lead-cell">
                            <CellText>{lead.company_name}</CellText>
                            <div className="sw-crm-lead-meta">
                              <CellCode>{lead.lead_code}</CellCode>
                              {lead.phone_display && <span className="sw-crm-nums">{lead.phone_display}</span>}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="sw-crm-score-cell">
                            <StatusPill tone={SCORE_GRADE_TONES[lead.score_grade]}>{lead.score_grade} 级</StatusPill>
                            <span className="sw-crm-nums">{lead.score_total} 分</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          {lead.next_action ? (
                            <CellText>{lead.next_action}</CellText>
                          ) : (
                            <CellEmpty />
                          )}
                          {lead.overdue_48h && (
                            <div className="sw-crm-overdue-note sw-crm-nums">
                              超 {Math.floor(lead.overdue_working_hours ?? 48)} 工作小时未跟进
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <CellText>{lead.source}</CellText>
                        </TableCell>
                        <TableCell onClick={e => e.stopPropagation()}>
                          {lead.status === 'assigned' ? (
                            <InlineStatusSelect
                              label="推进阶段"
                              value={lead.stage}
                              options={INLINE_STAGE_OPTIONS.filter(opt => opt.value !== 'converted')}
                              onValueChange={nextStage => void handleStageMove(lead, nextStage)}
                            />
                          ) : (
                            <StatusPill tone={LEAD_STATUS_TONES[lead.status]}>
                              {LEAD_STATUS_LABELS[lead.status]}
                            </StatusPill>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            />
          )}
        </div>

        {/* Collapsible right insight drawer for marketing & management drilldown */}
        {insightOpen && (
          <section className="sw-crm-insight-rail sw-crm-panel" aria-label="线索洞察抽屉">
            <header className="sw-crm-rail-head">
              <h2>线索洞察与下钻</h2>
              {hasActiveFilter && (
                <Button variant="ghost" size="sm" onClick={resetAllFilters}>
                  重置筛选
                </Button>
              )}
            </header>

            <div className="sw-crm-kpi-grid sw-crm-nums">
              <div className="sw-crm-kpi-cell">
                <span>线索总量</span>
                <strong>{analytics.total}</strong>
              </div>
              <div className="sw-crm-kpi-cell">
                <span>待分拣</span>
                <strong>{analytics.pendingTriage}</strong>
              </div>
              <div className="sw-crm-kpi-cell">
                <span>待改派</span>
                <strong>{analytics.pendingDispatch}</strong>
              </div>
              <div className="sw-crm-kpi-cell">
                <span>48h 超时</span>
                <strong>{analytics.overdueCount}</strong>
              </div>
            </div>

            <div className="sw-crm-drill-group">
              <h3>承接分布</h3>
              {analytics.byOwner.length === 0 ? (
                <p className="sw-crm-muted">暂无承接汇总数据</p>
              ) : (
                analytics.byOwner.map(row => (
                  <button
                    key={row.ownerId}
                    type="button"
                    className="sw-crm-drill-row"
                    aria-pressed={filter.ownerId === row.ownerId}
                    onClick={() => {
                      const numericOwner = /^\d+$/.test(row.ownerId) ? row.ownerId : '';
                      setFilter(prev => ({
                        ...prev,
                        ownerId: prev.ownerId === numericOwner ? '' : numericOwner,
                      }));
                    }}
                  >
                    <span>{row.label}</span>
                    <span className="sw-crm-nums">{row.total} 条（超时 {row.overdue}）</span>
                  </button>
                ))
              )}
            </div>

            <div className="sw-crm-drill-group">
              <h3>超时分布</h3>
              {analytics.overdueBuckets.map(bucket => (
                <button
                  key={bucket.key}
                  type="button"
                  className="sw-crm-drill-row"
                  aria-pressed={filter.overdueBucket === bucket.key}
                  onClick={() => setFilter(prev => ({
                    ...prev,
                    overdueOnly: prev.overdueBucket !== bucket.key,
                    overdueBucket: prev.overdueBucket === bucket.key ? '' : bucket.key,
                  }))}
                >
                  <span>{bucket.label}</span>
                  <span className="sw-crm-nums">{bucket.count} 条</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Single DetailDrawer with 40px top chrome bar, ArrowUp/ArrowDown navigation, dirty guard */}
      <DetailDrawer
        open={activeLeadId !== null && detailLead !== null}
        onOpenChange={open => {
          if (!open) {
            detailRequestSeqRef.current++;
            setActiveLeadId(null);
            setDetailLead(null);
            setDrawerDirty(false);
          }
        }}
        recordKey={detailLead?.id}
        code={detailLead?.lead_code}
        title={detailLead?.company_name ?? ''}
        status={detailLead ? (
          <StatusPill tone={LEAD_STATUS_TONES[detailLead.status]}>
            {LEAD_STATUS_LABELS[detailLead.status]}
          </StatusPill>
        ) : undefined}
        onPrev={handlePrevRow}
        onNext={handleNextRow}
        position={activeIndex >= 0 ? { current: activeIndex + 1, total: items.length } : undefined}
        dirty={drawerDirty}
        busy={actionBusy}
      >
        {detailLead && (
          <div className="sw-crm-drawer-body">
            {detailLoading && <WorkbenchLoading message="正在同步线索最新详情…" />}

            <section className="sw-crm-drawer-section">
              <h3>核定与分派</h3>
              <label className="sw-crm-field">
                <span>公司名称</span>
                <Input
                  value={drawerCompanyEdit}
                  onChange={e => {
                    setDrawerCompanyEdit(e.target.value);
                    setDrawerDirty(e.target.value !== detailLead.company_name);
                  }}
                />
              </label>

              <div className="sw-crm-meta-pair">
                <span>路由说明</span>
                <span>{detailLead.route_reason ?? '待规则判定'}</span>
              </div>
              <div className="sw-crm-meta-pair">
                <span>意向评分</span>
                <span className="sw-crm-nums">{detailLead.score_grade} 级（{detailLead.score_total} 分）</span>
              </div>

              {detailLead.score_factors.length > 0 && (
                <ul className="sw-crm-factor-list">
                  {detailLead.score_factors.map(factor => (
                    <li key={factor.key}>
                      <span>{factor.label}：{factor.basis}</span>
                      <span className="sw-crm-nums">{factor.score} / {factor.maxScore}</span>
                    </li>
                  ))}
                </ul>
              )}

              {detailLead.status === 'pending_triage' && (
                <div className="sw-crm-drawer-actions">
                  <Button variant="outline" disabled={actionBusy} onClick={() => void handleMarketConfirmSingle('confirm')}>
                    初审确认
                  </Button>
                  <Button variant="ghost" disabled={actionBusy} onClick={() => void handleMarketConfirmSingle('archive')}>
                    非询盘归档
                  </Button>
                </div>
              )}

              {(detailLead.status === 'pending_dispatch' || detailLead.status === 'assigned') && (
                <div className="sw-crm-reassign-row">
                  <Input
                    aria-label="目标承接销售编号"
                    placeholder="输入承接销售编号"
                    value={reassignTargetId}
                    onChange={e => {
                      setReassignTargetId(e.target.value);
                      setDrawerDirty(true);
                    }}
                  />
                  <Button
                    variant="outline"
                    disabled={!reassignTargetId.trim() || actionBusy}
                    onClick={() => void handleLeaderReassign()}
                  >
                    组长改派
                  </Button>
                </div>
              )}

              {detailLead.status !== 'converted' && detailLead.status !== 'archived' && (
                <div className="sw-crm-convert-box">
                  <Button
                    variant="outline"
                    disabled={!conversionReady || actionBusy}
                    onClick={() => setConvertDialogOpen(true)}
                  >
                    转为商机
                  </Button>
                  {!conversionReady && (
                    <span className="sw-crm-muted">客户与商机服务尚未就绪，暂不可提交转化。</span>
                  )}
                </div>
              )}
            </section>

            <section className="sw-crm-drawer-section">
              <h3>跟进时间轴</h3>
              {detailTimeline.length === 0 ? (
                <p className="sw-crm-muted">暂无跟进事件记录</p>
              ) : (
                <TimelineList items={mapEventsToTimeline(detailTimeline)} label="线索事件时间轴" />
              )}
            </section>
          </div>
        )}
      </DetailDrawer>

      <ConfirmDangerDialog
        open={convertDialogOpen}
        onOpenChange={setConvertDialogOpen}
        title="确认将线索转为商机？"
        description="转化后将原子绑定客户并生成关联商机，同时继承当前附件与时间轴，且同一线索不可重复转化。"
        impactSummary="将生成关联客户档案与商机并锁定原线索状态"
        confirmLabel="确认转化"
        cancelLabel="取消"
        onConfirm={handleConvertConfirm}
      />
        </>
      )}
    </WorkbenchPage>
  );
}
