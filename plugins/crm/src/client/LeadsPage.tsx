import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BulkActionBar,
  FilterBar,
  InlineStatusSelect,
  RecordCollectionView,
  SavedViewsBar,
  StageKanbanBoard,
  TimelineList,
  type SavedView,
  type StageKanbanColumn,
  type TimelineItem,
} from '@soundworkbench/workbench-kit';
import {
  Button,
  CellCode,
  CellText,
  Checkbox,
  ConfirmDangerDialog,
  DetailDrawer,
  EmptyState,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchLoading,
  WorkbenchPage,
  WorkbenchPageHeader,
  type StatusPillProps,
} from '@soundworkbench/workbench-kit/patterns';
import {
  LEAD_SOURCE_LABELS,
  LEAD_STAGE_LABELS,
  LEAD_STAGE_ORDER,
  LEAD_STATUS_LABELS,
  normalizePhone,
  type DedupResult,
  type DrilldownRow,
  type LeadEventRecord,
  type LeadGrade,
  type LeadRecord,
  type LeadSource,
  type LeadStage,
  type LeadStatus,
} from '../shared/leads';
import { createBrowserLeadsApi, LeadsApiError, type LeadActorSummary, type LeadsApiClient } from './leads-api';

interface LeadViewFilter {
  status: LeadStatus | 'all';
  regionCode: string;
  overdueOnly: boolean;
  search: string;
}

interface InlineDraft {
  phone: string;
  contactName: string;
  terminalCompany: string;
  callerCompany: string;
  modelInterest: string;
  requirementSummary: string;
  sourceChannel: LeadSource;
  isChannelProxy: boolean;
  specifiesBrandOrModel: boolean;
  nextAction: string;
}

const EMPTY_DRAFT: InlineDraft = {
  phone: '',
  contactName: '',
  terminalCompany: '',
  callerCompany: '',
  modelInterest: '',
  requirementSummary: '',
  sourceChannel: 'direct',
  isChannelProxy: false,
  specifiesBrandOrModel: false,
  nextAction: '',
};

const DEFAULT_FILTER: LeadViewFilter = {
  status: 'all',
  regionCode: '',
  overdueOnly: false,
  search: '',
};

const PRESET_VIEWS: readonly [SavedView<LeadViewFilter>, ...SavedView<LeadViewFilter>[]] = [
  { id: 'all', label: '全部线索', value: DEFAULT_FILTER, isDefault: true },
  { id: 'triage', label: '待分拣', value: { ...DEFAULT_FILTER, status: 'pending_triage' } },
  { id: 'dispatch', label: '待改派', value: { ...DEFAULT_FILTER, status: 'pending_dispatch' } },
  { id: 'overdue', label: '超时未跟进', value: { ...DEFAULT_FILTER, overdueOnly: true } },
];

const STATUS_TONES: Record<LeadStatus, StatusPillProps['tone']> = {
  pending_triage: 'warn',
  pending_dispatch: 'info',
  assigned: 'neutral',
  converted: 'ok',
  archived: 'neutral',
};

const GRADE_TONES: Record<LeadGrade, StatusPillProps['tone']> = {
  S: 'danger',
  A: 'warn',
  B: 'info',
  C: 'neutral',
};

const STAGE_OPTIONS = LEAD_STAGE_ORDER.filter(s => s !== 'converted').map(stage => ({
  value: stage,
  label: LEAD_STAGE_LABELS[stage],
  tone: (stage === 'connected' ? 'ok' : stage === 'contacting' ? 'info' : 'neutral') as StatusPillProps['tone'],
}));

const KANBAN_COLUMNS: readonly StageKanbanColumn[] = [
  { id: 'to_call', title: '待首通', tone: 'neutral' },
  { id: 'contacting', title: '联系中', tone: 'info' },
  { id: 'connected', title: '已建联', tone: 'warn' },
  { id: 'converted', title: '已转化', tone: 'ok' },
];

const MARKET_ROLES = new Set(['crm_admin', 'crm_mgmt', 'crm_marketing', 'crm_ops_channel']);
const LEADER_ROLES = new Set(['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead', 'crm_product_lead']);

export interface LeadsPageProps {
  api?: LeadsApiClient;
  onOpenBlueprint?: () => void;
  initialItems?: LeadRecord[];
  initialActor?: LeadActorSummary;
  initialDrilldown?: { rows: DrilldownRow[]; totalOverdue48h: number; conversionReady: boolean };
  initialState?: 'ready' | 'loading' | 'error' | 'forbidden';
  initialErrorMessage?: string;
}

export function LeadsPage({
  api: providedApi,
  onOpenBlueprint,
  initialItems,
  initialActor,
  initialDrilldown,
  initialState,
  initialErrorMessage,
}: LeadsPageProps) {
  const api = useMemo(() => providedApi ?? createBrowserLeadsApi(), [providedApi]);
  const [items, setItems] = useState<LeadRecord[]>(initialItems ?? []);
  const [actor, setActor] = useState<LeadActorSummary | null>(initialActor ?? null);
  const [drilldown, setDrilldown] = useState(
    initialDrilldown ?? { rows: [] as DrilldownRow[], totalOverdue48h: 0, conversionReady: false },
  );
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error' | 'forbidden'>(
    initialState ?? (initialItems ? 'ready' : 'loading'),
  );
  const [errorMessage, setErrorMessage] = useState(initialErrorMessage ?? '');
  const [notice, setNotice] = useState<{ tone: 'info' | 'warn' | 'error'; text: string } | null>(null);

  const [filter, setFilter] = useState<LeadViewFilter>(DEFAULT_FILTER);
  const [activeViewId, setActiveViewId] = useState('all');
  const [displayMode, setDisplayMode] = useState<'list' | 'board'>('list');
  const [showInsightPanel, setShowInsightPanel] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeLeadId, setActiveLeadId] = useState<string | null>(null);
  const [activeEvents, setActiveEvents] = useState<LeadEventRecord[]>([]);
  const [drawerNextAction, setDrawerNextAction] = useState('');
  const [drawerDirty, setDrawerDirty] = useState(false);
  const [reassignTargetId, setReassignTargetId] = useState('');
  const [archiveTarget, setArchiveTarget] = useState<LeadRecord | null>(null);
  const [convertTarget, setConvertTarget] = useState<LeadRecord | null>(null);

  const [draft, setDraft] = useState<InlineDraft>(EMPTY_DRAFT);
  const [dedupState, setDedupState] = useState<DedupResult | null>(null);
  const [submittingCreate, setSubmittingCreate] = useState(false);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const dedupReqRef = useRef(0);

  const roles = actor?.roles ?? [];
  const readOnly = actor?.readOnly ?? false;
  const canInsight = roles.some(r => MARKET_ROLES.has(r) || LEADER_ROLES.has(r));
  const canMarketTriage = !readOnly && roles.some(r => MARKET_ROLES.has(r));
  const canLeaderReassign = !readOnly && roles.some(r => LEADER_ROLES.has(r));

  const loadData = useCallback(async () => {
    setLoadState('loading');
    setErrorMessage('');
    try {
      const [listRes, drillRes] = await Promise.all([api.list(), api.drilldown()]);
      setItems(listRes.items);
      setActor(listRes.actor);
      setDrilldown(drillRes);
      setLoadState('ready');
    } catch (error) {
      if (error instanceof LeadsApiError && (error.status === 401 || error.status === 403)) {
        setErrorMessage(error.message);
        setLoadState('forbidden');
      } else {
        setErrorMessage(error instanceof Error ? error.message : '加载线索失败，请稍后重试。');
        setLoadState('error');
      }
    }
  }, [api]);

  useEffect(() => {
    if (initialItems || initialState) return;
    void loadData();
  }, [initialItems, initialState, loadData]);

  const filteredItems = useMemo(() => {
    const term = filter.search.trim().toLowerCase();
    return items.filter(item => {
      if (filter.status !== 'all' && item.status !== filter.status) return false;
      if (filter.regionCode && item.regionCode !== filter.regionCode) return false;
      if (filter.overdueOnly && !item.overdue48h) return false;
      if (term) {
        const hay = `${item.leadCode} ${item.terminalCompany} ${item.callerCompany} ${item.modelInterest} ${item.nextAction}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [items, filter]);

  const activeFilterCount =
    (filter.status !== 'all' ? 1 : 0)
    + (filter.regionCode ? 1 : 0)
    + (filter.overdueOnly ? 1 : 0)
    + (filter.search.trim() ? 1 : 0);

  const resetFilters = useCallback(() => {
    setFilter(DEFAULT_FILTER);
    setActiveViewId('all');
  }, []);

  const activeIndex = useMemo(
    () => (activeLeadId ? filteredItems.findIndex(item => item.id === activeLeadId) : -1),
    [activeLeadId, filteredItems],
  );
  const activeLead = activeIndex >= 0 ? filteredItems[activeIndex] : items.find(i => i.id === activeLeadId) ?? null;

  const openLead = useCallback((lead: LeadRecord) => {
    setActiveLeadId(lead.id);
    setDrawerNextAction(lead.nextAction);
    setDrawerDirty(false);
    setReassignTargetId(lead.ownerId);
    setActiveEvents([]);
    void api.get(lead.id).then(res => {
      setActiveEvents(res.events);
    }).catch(() => {
      // Keep list-level lead visible even if timeline refresh fails
    });
  }, [api]);

  const handlePhoneChange = useCallback((value: string) => {
    setDraft(prev => ({ ...prev, phone: value }));
    const normalized = normalizePhone(value);
    if (!normalized) {
      setDedupState(null);
      return;
    }
    const seq = ++dedupReqRef.current;
    void api.dedup({ phone: value, companyName: draft.terminalCompany }).then(res => {
      if (dedupReqRef.current === seq) setDedupState(res);
    }).catch(() => {
      if (dedupReqRef.current === seq) setDedupState(null);
    });
  }, [api, draft.terminalCompany]);

  const handleCreateLead = useCallback(async (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingCreate || readOnly) return;
    setSubmittingCreate(true);
    setNotice(null);
    try {
      const res = await api.create({
        phone: draft.phone.trim() || undefined,
        contactName: draft.contactName.trim(),
        terminalCompany: draft.terminalCompany.trim(),
        callerCompany: draft.callerCompany.trim(),
        modelInterest: draft.modelInterest.trim(),
        requirementSummary: draft.requirementSummary.trim(),
        sourceChannel: draft.sourceChannel,
        isChannelProxy: draft.isChannelProxy,
        specifiesBrandOrModel: draft.specifiesBrandOrModel,
        nextAction: draft.nextAction.trim(),
      });
      if (res.duplicate) {
        setDedupState(res.dedup);
        setNotice({ tone: 'warn', text: `手机号已存在线索 ${res.lead.leadCode}，已免重录并定位原记录。` });
        openLead(res.lead);
      } else {
        setItems(prev => [res.lead, ...prev]);
        setDraft(EMPTY_DRAFT);
        setDedupState(null);
        setNotice({ tone: 'info', text: `已新建线索 ${res.lead.leadCode}，当前状态：待分拣。` });
      }
    } catch (error) {
      // Preserve draft on failure!
      setNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : '新建线索失败，已为您保留草稿内容。',
      });
    } finally {
      setSubmittingCreate(false);
    }
  }, [api, draft, openLead, readOnly, submittingCreate]);

  const handleMarketConfirm = useCallback(async (lead: LeadRecord) => {
    if (pendingActionId === lead.id) return;
    setPendingActionId(lead.id);
    setNotice({ tone: 'info', text: `正在确认 ${lead.leadCode}，进入待改派队列…` });
    try {
      const res = await api.marketConfirm({
        leadId: lead.id,
        version: lead.version,
        eventKey: `mc:${lead.id}:v${lead.version}`,
      });
      setItems(prev => prev.map(item => (item.id === lead.id ? res.lead : item)));
      setNotice({ tone: 'info', text: `线索 ${lead.leadCode} 已进入待改派队列。` });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '确认分拣失败。' });
    } finally {
      setPendingActionId(null);
    }
  }, [api, pendingActionId]);

  const handleConfirmArchive = useCallback(async () => {
    if (!archiveTarget) return;
    const lead = archiveTarget;
    setPendingActionId(lead.id);
    try {
      const res = await api.marketArchive({
        leadId: lead.id,
        version: lead.version,
        eventKey: `ma:${lead.id}:v${lead.version}`,
        reason: '非有效询盘一键归档',
      });
      setItems(prev => prev.map(item => (item.id === lead.id ? res.lead : item)));
      setArchiveTarget(null);
      setNotice({ tone: 'info', text: `线索 ${lead.leadCode} 已归档（未触发外部写入）。` });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '归档失败。' });
    } finally {
      setPendingActionId(null);
    }
  }, [api, archiveTarget]);

  const handleLeaderReassign = useCallback(async (lead: LeadRecord, targetId: string) => {
    if (!targetId.trim() || pendingActionId === lead.id) return;
    setPendingActionId(lead.id);
    try {
      const res = await api.leaderReassign({
        leadId: lead.id,
        version: lead.version,
        eventKey: `lr:${lead.id}:v${lead.version}:${targetId.trim()}`,
        targetOwnerId: targetId.trim(),
      });
      setItems(prev => prev.map(item => (item.id === lead.id ? res.lead : item)));
      setNotice({
        tone: res.syncOk ? 'info' : 'warn',
        text: res.syncOk
          ? `线索 ${lead.leadCode} 已改派给成员 ${targetId.trim()} 并通知本人。`
          : `线索 ${lead.leadCode} 已改派，外部工单同步失败已留痕可重试。`,
      });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '改派失败。' });
    } finally {
      setPendingActionId(null);
    }
  }, [api, pendingActionId]);

  const handleMoveStage = useCallback(async (lead: LeadRecord, targetStage: LeadStage, nextActionOverride?: string) => {
    if (targetStage === 'converted') {
      setConvertTarget(lead);
      return;
    }
    const previous = lead;
    // Optimistic stage move
    setItems(prev => prev.map(item => (item.id === lead.id ? { ...item, stage: targetStage } : item)));
    try {
      const res = await api.moveStage({
        leadId: lead.id,
        version: lead.version,
        stage: targetStage,
        nextAction: nextActionOverride,
      });
      setItems(prev => prev.map(item => (item.id === lead.id ? res.lead : item)));
      setDrawerDirty(false);
      if (res.missingPlanHint) {
        setNotice({ tone: 'warn', text: `线索 ${lead.leadCode} 已推进至「${LEAD_STAGE_LABELS[targetStage]}」，建议补充下次跟进计划。` });
      } else {
        setNotice({ tone: 'info', text: `线索 ${lead.leadCode} 已推进至「${LEAD_STAGE_LABELS[targetStage]}」。` });
      }
    } catch (error) {
      // Roll back on version conflict or error!
      setItems(prev => prev.map(item => (item.id === lead.id ? previous : item)));
      setNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : '阶段推进冲突，已回滚至原阶段。',
      });
    }
  }, [api]);

  const handleConfirmConvert = useCallback(async () => {
    if (!convertTarget || !drilldown.conversionReady) return;
    const lead = convertTarget;
    setPendingActionId(lead.id);
    try {
      const res = await api.convert({
        leadId: lead.id,
        version: lead.version,
        eventKey: `cv:${lead.id}:v${lead.version}`,
      });
      setItems(prev => prev.map(item => (item.id === lead.id ? res.lead : item)));
      setConvertTarget(null);
      setNotice({ tone: 'info', text: `线索 ${lead.leadCode} 已转化为商机 ${res.dealId}。` });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '转化商机失败。' });
    } finally {
      setPendingActionId(null);
    }
  }, [api, convertTarget, drilldown.conversionReady]);

  const toggleSelect = (id: string, checked: boolean) => {
    setSelectedIds(prev => (checked ? [...new Set([...prev, id])] : prev.filter(item => item !== id)));
  };

  const timelineItems: TimelineItem[] = useMemo(() => activeEvents.map(ev => ({
    id: ev.id,
    status: ev.kind === 'convert' ? 'approved' : ev.kind === 'market_archive' ? 'rejected' : 'comment',
    actor: `成员 ${ev.actorId}`,
    role: ev.actorRole || undefined,
    time: ev.createdAt.slice(0, 16).replace('T', ' '),
    dateTime: ev.createdAt,
    detail: `${ev.kind}${ev.recordingId ? ` · 录音 ${ev.recordingId}` : ''}`,
  })), [activeEvents]);

  const isQueueEmpty = items.length === 0;
  const isFilteredEmpty = items.length > 0 && filteredItems.length === 0;

  return (
    <WorkbenchPage className="sw-crm-leads-page">
      <WorkbenchPageHeader
        title="线索"
        description="线索采集、四源查重、两级分派与阶段推进。"
        actions={
          <div className="sw-crm-header-actions">
            {loadState === 'ready' && canInsight && (
              <Button
                variant="outline"
                size="sm"
                aria-pressed={showInsightPanel}
                onClick={() => setShowInsightPanel(prev => !prev)}
              >
                {showInsightPanel ? '收起洞察' : '洞察抽屉'}
              </Button>
            )}
            {loadState === 'ready' && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDisplayMode(prev => (prev === 'list' ? 'board' : 'list'))}
              >
                {displayMode === 'list' ? '阶段看板' : '五列列表'}
              </Button>
            )}
            {onOpenBlueprint && (
              <Button variant="outline" size="sm" onClick={onOpenBlueprint}>
                系统蓝图
              </Button>
            )}
          </div>
        }
      />

      {loadState === 'loading' ? (
        <WorkbenchLoading message="正在加载线索工作区…" />
      ) : loadState === 'forbidden' ? (
        <WorkbenchForbidden message={errorMessage || '当前账号无权访问线索工作区，请联系管理员核对角色与产品线范围。'} />
      ) : loadState === 'error' ? (
        <WorkbenchError
          message={errorMessage || '加载线索列表失败，请检查网络或稍后重试。'}
          retryLabel="重新加载"
          onRetry={() => void loadData()}
        />
      ) : (
        <>

      {notice && (
        <div className="sw-crm-notice" data-tone={notice.tone} role="status" aria-live="polite">
          <span>{notice.text}</span>
          <Button variant="ghost" size="sm" onClick={() => setNotice(null)}>关闭</Button>
        </div>
      )}

      {!readOnly && (
        <form className="sw-crm-inline-create" onSubmit={handleCreateLead} aria-label="行内新建线索">
          <div className="sw-crm-inline-fields">
            <Input
              name="phone"
              aria-label="手机号"
              placeholder="输入手机号实时查重"
              value={draft.phone}
              onChange={e => handlePhoneChange(e.target.value)}
            />
            <Input
              name="terminalCompany"
              aria-label="终端公司"
              placeholder="终端客户公司名"
              value={draft.terminalCompany}
              onChange={e => setDraft(prev => ({ ...prev, terminalCompany: e.target.value }))}
            />
            <Input
              name="modelInterest"
              aria-label="意向型号"
              placeholder="意向型号或需求摘要"
              value={draft.modelInterest}
              onChange={e => setDraft(prev => ({ ...prev, modelInterest: e.target.value }))}
            />
            <Select
              value={draft.sourceChannel}
              onValueChange={val => setDraft(prev => ({ ...prev, sourceChannel: val as LeadSource }))}
            >
              <SelectTrigger aria-label="渠道来源">
                <SelectValue placeholder="渠道来源" />
              </SelectTrigger>
              <SelectContent>
                {(Object.entries(LEAD_SOURCE_LABELS) as [LeadSource, string][]).map(([key, label]) => (
                  <SelectItem key={key} value={key}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="submit" disabled={submittingCreate}>
              {submittingCreate ? '提交中…' : '新建线索'}
            </Button>
          </div>
          {dedupState && (dedupState.isDuplicate || dedupState.requiresReview || dedupState.recommendedOwnerId) && (
            <div className="sw-crm-dedup-banner" role="status">
              {dedupState.isDuplicate ? (
                <span>命中重复手机号（原跟进成员 {dedupState.duplicateOwnerId}），免重录并可直接私聊原跟进人。</span>
              ) : dedupState.requiresReview ? (
                <span>命中超 24 小时同号记录（原跟进成员 {dedupState.duplicateOwnerId}），请人工复核，不自动合并。</span>
              ) : (
                <span>同公司推荐原销售成员 {dedupState.recommendedOwnerId}；不同手机号将新建独立线索。</span>
              )}
            </div>
          )}
        </form>
      )}

      <div className="sw-crm-main-layout" data-insight-open={showInsightPanel ? 'true' : undefined}>
        <section className="sw-crm-primary-panel" aria-label="线索工作区">
          <SavedViewsBar
            presets={PRESET_VIEWS}
            currentValue={filter}
            activeId={activeViewId}
            readOnly={readOnly}
            onChange={view => {
              setActiveViewId(view.id);
              setFilter(view.value);
            }}
          />

          <FilterBar
            search={filter.search}
            onSearchChange={value => setFilter(prev => ({ ...prev, search: value }))}
            searchLabel="搜索线索"
            placeholder="按单号、公司名或型号筛选…"
            activeCount={activeFilterCount}
            onReset={resetFilters}
            quickFilters={[
              {
                id: 'overdue48h',
                label: '48工作小时超时',
                count: drilldown.totalOverdue48h,
                selected: filter.overdueOnly,
                onClick: () => setFilter(prev => ({ ...prev, overdueOnly: !prev.overdueOnly })),
              },
            ]}
          />

          <BulkActionBar
            selectedCount={selectedIds.length}
            onClear={() => setSelectedIds([])}
            actions={
              canMarketTriage ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const first = items.find(i => selectedIds.includes(i.id) && i.status === 'pending_triage');
                    if (first) void handleMarketConfirm(first);
                  }}
                >
                  确认分拣
                </Button>
              ) : undefined
            }
          />

          {isQueueEmpty ? (
            <EmptyState
              title="当前队列暂无线索"
              description="请在顶部行内输入框填写手机号与公司名新建线索，或等待语音/名片采集汇入。"
            />
          ) : isFilteredEmpty ? (
            <EmptyState
              title="没有符合筛选条件的线索"
              description="当前筛选条件下未找到匹配记录，可清除筛选返回全部线索。"
              action={<Button variant="outline" onClick={resetFilters}>重置筛选</Button>}
            />
          ) : displayMode === 'board' ? (
            <StageKanbanBoard
              columns={KANBAN_COLUMNS}
              items={filteredItems}
              getItemId={item => item.id}
              getColumnId={item => item.stage}
              selectedId={activeLeadId}
              onSelectItem={openLead}
              canMoveItem={(item, col) => !readOnly && item.status !== 'archived' && item.stage !== col}
              onMoveItem={(item, targetCol) => void handleMoveStage(item, targetCol as LeadStage)}
              getCardProps={item => ({
                code: <CellCode>{item.leadCode}</CellCode>,
                title: item.terminalCompany || '待核实主体',
                subtitle: item.modelInterest || item.requirementSummary || '未填写需求',
                status: { label: `${item.scoreGrade} 级 · ${item.scoreValue}分`, tone: GRADE_TONES[item.scoreGrade] },
                nextActivity: item.nextAction ? { label: item.nextAction } : { missing: true, label: '待补充跟进计划' },
              })}
            />
          ) : (
            <RecordCollectionView
              items={filteredItems}
              getItemId={item => item.id}
              viewMode="list"
              selectedId={activeLeadId}
              onSelectedIdChange={id => {
                if (!id) {
                  setActiveLeadId(null);
                  setDrawerDirty(false);
                }
              }}
              renderList={rows => (
                <Table stickyHeader>
                  <TableHeader>
                    <TableRow>
                      <TableHead>线索与公司</TableHead>
                      <TableHead>意向评分</TableHead>
                      <TableHead>下次动作</TableHead>
                      <TableHead>渠道来源</TableHead>
                      <TableHead>当前状态</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map(item => (
                      <TableRow
                        key={item.id}
                        data-selected={item.id === activeLeadId ? 'true' : undefined}
                        onClick={() => openLead(item)}
                      >
                        <TableCell>
                          <div className="sw-crm-lead-cell">
                            <Checkbox
                              aria-label={`选择 ${item.leadCode}`}
                              checked={selectedIds.includes(item.id)}
                              onClick={e => e.stopPropagation()}
                              onCheckedChange={checked => toggleSelect(item.id, checked === true)}
                            />
                            <div className="sw-crm-lead-identity">
                              <CellCode>{item.leadCode}</CellCode>
                              <CellText>{item.terminalCompany || '待核实主体'}</CellText>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="sw-crm-score-cell">
                            <StatusPill tone={GRADE_TONES[item.scoreGrade]}>{item.scoreGrade} 级</StatusPill>
                            <span className="sw-crm-num">{item.scoreValue}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <CellText>{item.nextAction || '待补充跟进计划'}</CellText>
                        </TableCell>
                        <TableCell>
                          <CellText>{LEAD_SOURCE_LABELS[item.sourceChannel]}</CellText>
                        </TableCell>
                        <TableCell>
                          <div className="sw-crm-status-cell" onClick={e => e.stopPropagation()}>
                            {item.status === 'assigned' && !readOnly ? (
                              <InlineStatusSelect
                                label={`修改 ${item.leadCode} 阶段`}
                                value={item.stage === 'converted' ? 'connected' : item.stage}
                                options={STAGE_OPTIONS}
                                onValueChange={next => void handleMoveStage(item, next)}
                              />
                            ) : (
                              <StatusPill tone={STATUS_TONES[item.status]}>
                                {LEAD_STATUS_LABELS[item.status]}
                              </StatusPill>
                            )}
                            {canMarketTriage && item.status === 'pending_triage' && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={pendingActionId === item.id}
                                onClick={() => void handleMarketConfirm(item)}
                              >
                                确认分拣
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            />
          )}
        </section>

        {canInsight && showInsightPanel && (
          <section className="sw-crm-insight-panel" aria-label="承接与超时洞察">
            <header className="sw-crm-insight-head">
              <h2>承接与超时洞察</h2>
              {(filter.regionCode || filter.overdueOnly) && (
                <Button variant="ghost" size="sm" onClick={resetFilters}>重置下钻</Button>
              )}
            </header>
            <div className="sw-crm-drilldown-list">
              {drilldown.rows.length === 0 ? (
                <p className="sw-crm-muted">暂无区域统计数据。</p>
              ) : (
                drilldown.rows.map(row => (
                  <div key={row.key} className="sw-crm-drilldown-row">
                    <button
                      type="button"
                      className="sw-crm-drill-btn"
                      aria-pressed={filter.regionCode === row.regionCode && !filter.overdueOnly}
                      onClick={() => setFilter(prev => ({
                        ...prev,
                        regionCode: prev.regionCode === row.regionCode ? '' : row.regionCode,
                        overdueOnly: false,
                      }))}
                    >
                      <span>{row.label}</span>
                      <span className="sw-crm-num">共 {row.total} 条</span>
                    </button>
                    <button
                      type="button"
                      className="sw-crm-overdue-bar"
                      aria-pressed={filter.regionCode === row.regionCode && filter.overdueOnly}
                      onClick={() => setFilter(prev => ({
                        ...prev,
                        regionCode: row.regionCode,
                        overdueOnly: true,
                      }))}
                    >
                      <span>超时</span>
                      <span className="sw-crm-num">{row.overdue48h}</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </div>

      <DetailDrawer
        open={Boolean(activeLead)}
        onOpenChange={open => {
          if (!open) {
            setActiveLeadId(null);
            setDrawerDirty(false);
          }
        }}
        recordKey={activeLead?.id}
        title={activeLead?.terminalCompany || '线索详情'}
        code={activeLead ? <CellCode>{activeLead.leadCode}</CellCode> : undefined}
        status={activeLead ? (
          <StatusPill tone={STATUS_TONES[activeLead.status]}>{LEAD_STATUS_LABELS[activeLead.status]}</StatusPill>
        ) : undefined}
        dirty={drawerDirty}
        position={activeIndex >= 0 ? { current: activeIndex + 1, total: filteredItems.length } : undefined}
        onPrev={activeIndex > 0 ? () => openLead(filteredItems[activeIndex - 1]) : undefined}
        onNext={activeIndex >= 0 && activeIndex < filteredItems.length - 1
          ? () => openLead(filteredItems[activeIndex + 1])
          : undefined}
      >
        {activeLead && (
          <div className="sw-crm-drawer-body">
            <div className="sw-crm-drawer-meta">
              <div><strong>终端主体：</strong>{activeLead.terminalCompany || '待核实'}</div>
              {activeLead.callerCompany && (
                <div><strong>来电方：</strong>{activeLead.callerCompany}</div>
              )}
              <div><strong>渠道来源：</strong>{LEAD_SOURCE_LABELS[activeLead.sourceChannel]}</div>
              <div><strong>分派依据：</strong>{activeLead.routeReason || '默认队列'}</div>
              <div>
                <strong>意向评分：</strong>
                <span className="sw-crm-num">{activeLead.scoreGrade} 级（{activeLead.scoreValue} 分）</span>
              </div>
            </div>

            {activeLead.scoreFactors.length > 0 && (
              <div className="sw-crm-score-factors">
                <h3>评分依据</h3>
                <ul>
                  {activeLead.scoreFactors.map(factor => (
                    <li key={factor.key}>
                      <span>{factor.label}</span>
                      <span className="sw-crm-num">{factor.points}/{factor.weight}</span>
                      <span>{factor.evidence}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeLead.attachments.some(att => att.audioUrl) && (
              <div className="sw-crm-audio-box">
                <h3>通话录音试听</h3>
                {activeLead.attachments.filter(att => att.audioUrl).map(att => (
                  <audio key={att.id} controls src={att.audioUrl} aria-label={att.filename} />
                ))}
              </div>
            )}

            {!readOnly && (
              <div className="sw-crm-drawer-plan">
                <label htmlFor="crm-next-action">下次跟进计划</label>
                <div className="sw-crm-inline-row">
                  <Input
                    id="crm-next-action"
                    value={drawerNextAction}
                    onChange={e => {
                      setDrawerNextAction(e.target.value);
                      setDrawerDirty(e.target.value !== activeLead.nextAction);
                    }}
                    placeholder="填写具体跟进事项"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!drawerDirty}
                    onClick={() => void handleMoveStage(activeLead, activeLead.stage === 'converted' ? 'connected' : activeLead.stage, drawerNextAction)}
                  >
                    保存计划
                  </Button>
                </div>
              </div>
            )}

            {canLeaderReassign && (activeLead.status === 'pending_dispatch' || activeLead.status === 'assigned') && (
              <div className="sw-crm-drawer-reassign">
                <label htmlFor="crm-reassign-owner">组长改派负责人编号</label>
                <div className="sw-crm-inline-row">
                  <Input
                    id="crm-reassign-owner"
                    value={reassignTargetId}
                    onChange={e => setReassignTargetId(e.target.value)}
                    placeholder="输入目标销售编号"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pendingActionId === activeLead.id}
                    onClick={() => void handleLeaderReassign(activeLead, reassignTargetId)}
                  >
                    确认改派
                  </Button>
                </div>
              </div>
            )}

            <div className="sw-crm-drawer-actions">
              {canMarketTriage && activeLead.status === 'pending_triage' && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pendingActionId === activeLead.id}
                    onClick={() => void handleMarketConfirm(activeLead)}
                  >
                    确认有效询盘
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setArchiveTarget(activeLead)}
                  >
                    非询盘归档
                  </Button>
                </>
              )}
              {!readOnly && activeLead.status !== 'archived' && activeLead.status !== 'converted' && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!drilldown.conversionReady}
                  title={drilldown.conversionReady ? '原子绑定客户并创建商机' : '客户与商机转化接口暂未就绪'}
                  onClick={() => setConvertTarget(activeLead)}
                >
                  {drilldown.conversionReady ? '转为商机' : '转为商机（接口未就绪）'}
                </Button>
              )}
            </div>

            <div className="sw-crm-drawer-timeline">
              <h3>时间轴</h3>
              <TimelineList items={timelineItems} label="线索时间轴" />
            </div>
          </div>
        )}
      </DetailDrawer>

      <ConfirmDangerDialog
        open={Boolean(archiveTarget)}
        onOpenChange={open => { if (!open) setArchiveTarget(null); }}
        title="确认归档为非询盘"
        description={archiveTarget ? `将线索 ${archiveTarget.leadCode} 归档为非有效询盘，保留完整审计记录且不向外部系统写入。` : ''}
        impactSummary="归档后该线索将移出待分拣队列，不可再继续推进阶段。"
        confirmLabel="确认归档"
        loading={Boolean(archiveTarget && pendingActionId === archiveTarget.id)}
        onConfirm={handleConfirmArchive}
      />

      <ConfirmDangerDialog
        open={Boolean(convertTarget)}
        onOpenChange={open => { if (!open) setConvertTarget(null); }}
        title="确认转化为商机"
        description={convertTarget ? `将线索 ${convertTarget.leadCode} 原子绑定客户并创建商机，同时继承全部附件与时间轴。` : ''}
        impactSummary="同一线索仅允许转化一次，转化后将锁定为已转化状态。"
        confirmLabel="确认转化"
        loading={Boolean(convertTarget && pendingActionId === convertTarget.id)}
        onConfirm={handleConfirmConvert}
      />
        </>
      )}
    </WorkbenchPage>
  );
}
