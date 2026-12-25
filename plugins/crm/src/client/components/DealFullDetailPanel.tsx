import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Flag,
  PenLine,
  RotateCcw,
  Star,
  UserPlus,
} from 'lucide-react';
import {
  CommentThread,
  InlineStatusSelect,
  MentionComposer,
  RecordDetailLayout,
  RecordDetailStepper,
  RecordFocusBanner,
  RecordPropertyGroup,
  RecordQuickActions,
  RecordRelatedGroup,
  TimelineList,
  type CommentItem,
  type MentionCandidate,
  type RecordDetailStep,
  type RecordDetailTab,
  type RecordMiniMetricItem,
  type RecordPropertyItem,
  type RecordQuickActionItem,
  type RecordRelatedItem,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ConfirmDangerDialog,
  Input,
  Select,
  StatusPill,
  Textarea,
  WorkbenchError,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import {
  DEAL_STAGES,
  isClosed,
  PRIORITY_GRADES,
  type DealStage,
  type PriorityGrade,
} from '../../shared/deal-domain';
import {
  accountDetailPath,
  addTimelineNote,
  advanceDeal,
  CrmApiError,
  fetchDealDetail,
  fetchDealTimeline,
  makeEventKey,
  markDeal,
  starDeal,
  undoPartnerFollowup,
  updateDeal,
  updateMilestone,
  type DealDetailResponse,
  type DealMetadata,
  type DealRecord,
  type DealTimelineEntry,
  type UpdateDealPayload,
} from '../api';
import {
  computeDealRiskBanner,
  CONTROL_LEVEL_LABELS,
  DEAL_STAGE_LABELS,
  DEAL_STAGE_TONES,
  dedupeById,
  findUndoableFollowupId,
  formatDealAccountLabel,
  formatDealMoney,
  formatDealOwnerLabel,
  formatExpectedMonth,
  hasDealAction,
  needsPlaybookMilestones,
  toDealComments,
  toDealTimelineItems,
} from '../deal-helpers';
import { formatProductLineLabel, formatShortDate, type PillTone } from '../lead-helpers';
import { DealDetailContent } from './DealDetailContent';
import { DealSamplesSection } from '../modules/deal-samples-forecast';

type CoreFieldKey =
  | 'amount'
  | 'expectedEndDate'
  | 'nextAction'
  | 'nextActionDueAt'
  | 'requirementSummary';

interface CoreFieldDraft {
  amount: string;
  expectedEndDate: string;
  nextAction: string;
  nextActionDueAt: string;
  requirementSummary: string;
}

const ALL_CORE_FIELDS: readonly CoreFieldKey[] = [
  'amount',
  'expectedEndDate',
  'nextAction',
  'nextActionDueAt',
  'requirementSummary',
];

function draftFromDeal(deal: DealRecord): CoreFieldDraft {
  return {
    amount: String(deal.amount ?? 0),
    expectedEndDate: deal.expectedEndDate ? deal.expectedEndDate.slice(0, 10) : '',
    nextAction: deal.nextAction ?? '',
    nextActionDueAt: deal.nextActionDueAt ? deal.nextActionDueAt.slice(0, 10) : '',
    requirementSummary: deal.requirementSummary ?? '',
  };
}

function milestoneNotesFromDeal(deal: DealRecord): Record<string, string> {
  return Object.fromEntries(deal.milestones.map(m => [m.key, m.note ?? '']));
}

function mergeMilestoneNotes(
  nextDeal: DealRecord,
  currentNotes: Record<string, string>,
  dirtyKeys: ReadonlySet<string>,
): { notes: Record<string, string>; dirty: Set<string> } {
  const fresh = milestoneNotesFromDeal(nextDeal);
  const merged: Record<string, string> = { ...fresh };
  const preservedDirty = new Set<string>();
  for (const m of nextDeal.milestones) {
    if (dirtyKeys.has(m.key)) {
      const draft = currentNotes[m.key] ?? '';
      merged[m.key] = draft;
      if (draft !== fresh[m.key]) {
        preservedDirty.add(m.key);
      }
    }
  }
  return { notes: merged, dirty: preservedDirty };
}

type PriorityOptionValue = PriorityGrade | '__none__';

const PRIORITY_OPTIONS: ReadonlyArray<{ value: PriorityOptionValue; label: string; tone: PillTone }> = [
  { value: '__none__', label: '未标注', tone: 'neutral' },
  ...PRIORITY_GRADES.map(grade => ({
    value: grade as PriorityOptionValue,
    label: `${grade} 级`,
    tone: (grade === 'A' ? 'danger' : grade === 'B' ? 'warn' : 'info') as PillTone,
  })),
];

export interface DealFullDetailPanelProps {
  dealId: string;
  metadata: DealMetadata;
  readOnly: boolean;
  onBack(): void;
  onOpenAccount?(path: string): void;
  onRequestStageChange(deal: DealRecord, toStage: DealStage): void;
  onRequestReopen(deal: DealRecord): void;
  onDealMutated(updated?: DealRecord): void;
}

export function DealFullDetailPanel({
  dealId,
  metadata,
  readOnly,
  onBack,
  onOpenAccount,
  onRequestStageChange: _onRequestStageChange,
  onRequestReopen,
  onDealMutated,
}: DealFullDetailPanelProps) {
  const [detail, setDetail] = useState<DealDetailResponse | null>(null);
  const [timeline, setTimeline] = useState<DealTimelineEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [aiFactorsOpen, setAiFactorsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('timeline');
  const [openBlockerRequest, setOpenBlockerRequest] = useState(0);
  const [openContactRequest, setOpenContactRequest] = useState(0);

  // Core property inline edit with explicit dirtyFields & 409 conflict merge
  const [editingCore, setEditingCore] = useState(false);
  const [coreDraft, setCoreDraft] = useState<CoreFieldDraft>({
    amount: '0',
    expectedEndDate: '',
    nextAction: '',
    nextActionDueAt: '',
    requirementSummary: '',
  });
  const [dirtyFields, setDirtyFields] = useState<Set<CoreFieldKey>>(() => new Set());
  const [savingCore, setSavingCore] = useState(false);
  const [coreConflict, setCoreConflict] = useState(false);
  const [refreshingConflict, setRefreshingConflict] = useState(false);
  const [coreError, setCoreError] = useState<string | null>(null);
  const [coreNotice, setCoreNotice] = useState<string | null>(null);

  // Stage transition & Win/Loss ConfirmDangerDialog state
  const [stageBusy, setStageBusy] = useState(false);
  const [stageError, setStageError] = useState<string | null>(null);
  const [stageNotice, setStageNotice] = useState<string | null>(null);
  const [closeTarget, setCloseTarget] = useState<'won' | 'lost' | null>(null);
  const [closeReason, setCloseReason] = useState('');
  const [closeReviewSummary, setCloseReviewSummary] = useState('');
  const [closeReviewConfirmed, setCloseReviewConfirmed] = useState(false);
  const [closeContractAmount, setCloseContractAmount] = useState('');
  const [closeOrderNo, setCloseOrderNo] = useState('');
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const closeValidationBlockedRef = useRef(false);

  // Priority mark & star state
  const [markBusy, setMarkBusy] = useState(false);
  const [starBusy, setStarBusy] = useState(false);

  // Industrial 6-step milestone state
  const [milestoneBusyKey, setMilestoneBusyKey] = useState<string | null>(null);
  const [milestoneNotes, setMilestoneNotes] = useState<Record<string, string>>({});
  const [dirtyMilestoneKeys, setDirtyMilestoneKeys] = useState<Set<string>>(() => new Set());
  const [milestoneError, setMilestoneError] = useState<string | null>(null);
  const [milestoneNotice, setMilestoneNotice] = useState<string | null>(null);

  // Comments & timeline note composer state
  const [commentValue, setCommentValue] = useState('');
  const [commentMentions, setCommentMentions] = useState<string[]>([]);
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentNotice, setCommentNotice] = useState<string | null>(null);

  const seqRef = useRef(0);
  const editingCoreRef = useRef(false);
  const composerAnchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    editingCoreRef.current = editingCore;
  }, [editingCore]);

  useEffect(() => {
    setAiFactorsOpen(false);
    setActiveTab('timeline');
    setOpenBlockerRequest(0);
    setOpenContactRequest(0);
    setEditingCore(false);
    setDirtyFields(new Set());
    setCoreConflict(false);
    setCoreError(null);
    setCoreNotice(null);
    setStageError(null);
    setStageNotice(null);
    setCloseTarget(null);
    setCloseError(null);
    setDirtyMilestoneKeys(new Set());
    setMilestoneError(null);
    setMilestoneNotice(null);
    setCommentValue('');
    setCommentMentions([]);
    setCommentError(null);
    setCommentNotice(null);
  }, [dealId]);

  useEffect(() => {
    const seq = ++seqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    Promise.all([
      fetchDealDetail(dealId, controller.signal),
      fetchDealTimeline({ dealId }, controller.signal).catch(() => ({
        accountId: '',
        dealId,
        items: [],
      })),
    ])
      .then(([detailRes, timelineRes]) => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setDetail(detailRes);
        setTimeline(timelineRes.items);
        if (!editingCoreRef.current) {
          setCoreDraft(draftFromDeal(detailRes.deal));
          setDirtyFields(new Set());
        }
        setMilestoneNotes(milestoneNotesFromDeal(detailRes.deal));
        setDirtyMilestoneKeys(new Set());
      })
      .catch(err => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setLoadError(err instanceof Error ? err.message : '加载完整详情失败');
      })
      .finally(() => {
        if (seq === seqRef.current) setLoading(false);
      });

    return () => controller.abort();
  }, [dealId, reloadTick]);

  const timelineItems = useMemo(() => toDealTimelineItems(timeline), [timeline]);
  const comments = useMemo(() => toDealComments(timeline), [timeline]);

  if (loading && !detail) {
    return <WorkbenchLoading message="正在加载商机完整详情…" />;
  }
  if (loadError || !detail) {
    return (
      <WorkbenchError
        message={loadError ?? '未找到商机详情'}
        retryLabel="重试"
        onRetry={() => setReloadTick(t => t + 1)}
      />
    );
  }

  const { deal, transitions } = detail;
  const closed = isClosed(deal.stage);
  const canWrite = !readOnly && hasDealAction(metadata, 'deal.write');
  const canStage = !readOnly && hasDealAction(metadata, 'deal.stage');
  const canMark = !readOnly && hasDealAction(metadata, 'deal.mark');
  const canBlocker = !readOnly && hasDealAction(metadata, 'deal.blocker');
  const canReopen = !readOnly && hasDealAction(metadata, 'deal.reopen');

  const uniqueBlockers = dedupeById(detail.blockers);
  const openBlockers = uniqueBlockers.filter(b => b.status === 'open');
  const uniqueContacts = dedupeById(detail.contacts);
  const accountHref = deal.accountId && !deal.account?.masked ? accountDetailPath(deal.accountId) : null;
  const showIndustrial = needsPlaybookMilestones(deal, metadata.settings);
  const riskBanner = computeDealRiskBanner(deal, openBlockers, metadata.settings);

  const mentionCandidates: MentionCandidate[] = [
    { id: deal.ownerId, name: formatDealOwnerLabel(deal), role: '商机负责人' },
    ...uniqueBlockers.map(b => ({
      id: b.assigneeId,
      name: b.assigneeName?.trim() || '待指定',
      department: b.targetDepartment,
    })),
  ];

  async function refreshTimelineQuietly() {
    try {
      const refreshed = await fetchDealTimeline({ dealId: deal.id });
      setTimeline(refreshed.items);
    } catch {
      // Keep current timeline if refresh fails transiently
    }
  }

  function handleOpenAccount(event: React.MouseEvent, path: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (onOpenAccount) onOpenAccount(path);
    else window.location.assign(path);
  }

  function startCoreEdit() {
    if (!canWrite) return;
    setCoreDraft(draftFromDeal(deal));
    setDirtyFields(new Set());
    setCoreConflict(false);
    setCoreError(null);
    setCoreNotice(null);
    setEditingCore(true);
  }

  function cancelCoreEdit() {
    setCoreDraft(draftFromDeal(deal));
    setDirtyFields(new Set());
    setCoreConflict(false);
    setCoreError(null);
    setEditingCore(false);
  }

  function updateCoreField(field: CoreFieldKey, value: string) {
    setCoreDraft(prev => ({ ...prev, [field]: value }));
    const baseline = draftFromDeal(deal)[field];
    setDirtyFields(prev => {
      const next = new Set(prev);
      if (value === baseline) next.delete(field);
      else next.add(field);
      return next;
    });
  }

  async function handleSaveCore(event: React.FormEvent) {
    event.preventDefault();
    if (!canWrite || savingCore) return;

    const payload: UpdateDealPayload = {
      dealId: deal.id,
      version: deal.version,
    };
    let hasChanges = false;

    if (dirtyFields.has('amount') && !closed) {
      payload.amount = coreDraft.amount.trim() || '0';
      hasChanges = true;
    }
    if (dirtyFields.has('expectedEndDate') && !closed) {
      payload.expectedEndDate = coreDraft.expectedEndDate
        ? new Date(coreDraft.expectedEndDate).toISOString()
        : null;
      hasChanges = true;
    }
    if (dirtyFields.has('nextAction')) {
      payload.nextAction = coreDraft.nextAction.trim() || null;
      hasChanges = true;
    }
    if (dirtyFields.has('nextActionDueAt')) {
      payload.nextActionDueAt = coreDraft.nextActionDueAt
        ? new Date(coreDraft.nextActionDueAt).toISOString()
        : null;
      hasChanges = true;
    }
    if (dirtyFields.has('requirementSummary')) {
      payload.requirementSummary = coreDraft.requirementSummary.trim() || null;
      hasChanges = true;
    }

    if (!hasChanges) {
      setEditingCore(false);
      setCoreNotice('未检测到修改，无需保存');
      return;
    }

    setSavingCore(true);
    setCoreError(null);
    setCoreNotice(null);
    try {
      const res = await updateDeal(payload);
      const mergedMilestones = mergeMilestoneNotes(res.deal, milestoneNotes, dirtyMilestoneKeys);
      setDetail(prev => (prev ? { ...prev, deal: res.deal } : prev));
      setCoreDraft(draftFromDeal(res.deal));
      setDirtyFields(new Set());
      setMilestoneNotes(mergedMilestones.notes);
      setDirtyMilestoneKeys(mergedMilestones.dirty);
      setEditingCore(false);
      setCoreConflict(false);
      setCoreNotice('商机核心属性已保存');
      onDealMutated(res.deal);
      void refreshTimelineQuietly();
    } catch (err) {
      if (err instanceof CrmApiError && (err.status === 409 || err.code === 'VERSION_CONFLICT')) {
        setCoreConflict(true);
        setCoreError('该商机已被他人更新，请点击「刷新最新数据」合并最新字段后再保存');
      } else {
        setCoreError(err instanceof Error ? err.message : '保存核心属性失败');
      }
    } finally {
      setSavingCore(false);
    }
  }

  async function handleRefreshAfterConflict() {
    if (refreshingConflict) return;
    setRefreshingConflict(true);
    setCoreError(null);
    try {
      const [latestDetail, latestTimeline] = await Promise.all([
        fetchDealDetail(deal.id),
        fetchDealTimeline({ dealId: deal.id }).catch(() => ({
          accountId: deal.accountId,
          dealId: deal.id,
          items: timeline,
        })),
      ]);
      const fresh = draftFromDeal(latestDetail.deal);
      const preservedDirty = new Set<CoreFieldKey>();
      const merged: CoreFieldDraft = { ...fresh };
      for (const key of ALL_CORE_FIELDS) {
        if (dirtyFields.has(key)) {
          merged[key] = coreDraft[key];
          if (coreDraft[key] !== fresh[key]) {
            preservedDirty.add(key);
          }
        }
      }
      const mergedMilestones = mergeMilestoneNotes(
        latestDetail.deal,
        milestoneNotes,
        dirtyMilestoneKeys,
      );
      setDetail(latestDetail);
      setTimeline(latestTimeline.items);
      setCoreDraft(merged);
      setDirtyFields(preservedDirty);
      setMilestoneNotes(mergedMilestones.notes);
      setDirtyMilestoneKeys(mergedMilestones.dirty);
      setCoreConflict(false);
      setCoreNotice('已刷新服务端最新数据并保留您修改的字段，确认后可重新保存');
      onDealMutated(latestDetail.deal);
    } catch (err) {
      setCoreError(err instanceof Error ? err.message : '刷新最新数据失败，请稍后重试');
    } finally {
      setRefreshingConflict(false);
    }
  }

  async function handleSelectStage(stepId: string) {
    if (!canStage || closed || stageBusy) return;
    const nextStage = stepId as DealStage;
    if (nextStage === deal.stage) return;
    setStageError(null);
    setStageNotice(null);

    if (!transitions.includes(nextStage)) {
      setStageError(`当前处于「${DEAL_STAGE_LABELS[deal.stage]}」，不支持直接切换至「${DEAL_STAGE_LABELS[nextStage]}」`);
      return;
    }

    if (nextStage === 'won' || nextStage === 'lost') {
      const reasons = nextStage === 'won' ? metadata.settings.winReasons : metadata.settings.lossReasons;
      setCloseTarget(nextStage);
      setCloseReason(reasons[0] ?? '');
      setCloseReviewSummary(deal.reviewSummary ?? '');
      setCloseReviewConfirmed(false);
      setCloseContractAmount(deal.amount > 0 ? String(deal.amount) : '');
      setCloseOrderNo(deal.orderNo ?? '');
      setCloseError(null);
      return;
    }

    setStageBusy(true);
    try {
      const res = await advanceDeal({
        dealId: deal.id,
        version: deal.version,
        toStage: nextStage,
      });
      const mergedMilestones = mergeMilestoneNotes(res.deal, milestoneNotes, dirtyMilestoneKeys);
      setDetail(prev =>
        prev
          ? {
              ...prev,
              deal: res.deal,
              transitions: metadata.transitions[res.deal.stage] ?? [],
            }
          : prev,
      );
      setMilestoneNotes(mergedMilestones.notes);
      setDirtyMilestoneKeys(mergedMilestones.dirty);
      setStageNotice(`已将商机推进至「${DEAL_STAGE_LABELS[nextStage]}」`);
      onDealMutated(res.deal);
      void refreshTimelineQuietly();
    } catch (err) {
      if (err instanceof CrmApiError && (err.status === 409 || err.code === 'VERSION_CONFLICT')) {
        setStageError('该商机已被他人更新，正在刷新最新状态，请确认后重试');
        setReloadTick(t => t + 1);
      } else {
        setStageError(err instanceof Error ? err.message : '阶段流转失败，请稍后重试');
      }
    } finally {
      setStageBusy(false);
    }
  }

  async function handleConfirmClose() {
    if (!closeTarget || closeBusy) return;
    const isWon = closeTarget === 'won';
    if (!closeReason) {
      closeValidationBlockedRef.current = true;
      setCloseError(isWon ? '请选择赢单原因' : '请选择输单原因');
      queueMicrotask(() => {
        closeValidationBlockedRef.current = false;
      });
      return;
    }
    if (!closeReviewSummary.trim() || !closeReviewConfirmed) {
      closeValidationBlockedRef.current = true;
      setCloseError('请填写结单复盘总结并勾选确认复盘');
      queueMicrotask(() => {
        closeValidationBlockedRef.current = false;
      });
      return;
    }
    if (isWon && (!closeContractAmount.trim() || !closeOrderNo.trim())) {
      closeValidationBlockedRef.current = true;
      setCloseError('赢单结案必须填写签约金额与合同/订单号');
      queueMicrotask(() => {
        closeValidationBlockedRef.current = false;
      });
      return;
    }

    closeValidationBlockedRef.current = true;
    setCloseBusy(true);
    setCloseError(null);
    try {
      const res = await advanceDeal({
        dealId: deal.id,
        version: deal.version,
        toStage: closeTarget,
        reason: closeReason,
        reviewSummary: closeReviewSummary.trim(),
        reviewConfirmed: true,
        ...(isWon ? { contractAmount: closeContractAmount.trim(), orderNo: closeOrderNo.trim() } : {}),
      });
      const mergedMilestones = mergeMilestoneNotes(res.deal, milestoneNotes, dirtyMilestoneKeys);
      setDetail(prev =>
        prev
          ? {
              ...prev,
              deal: res.deal,
              transitions: [],
            }
          : prev,
      );
      setMilestoneNotes(mergedMilestones.notes);
      setDirtyMilestoneKeys(mergedMilestones.dirty);
      closeValidationBlockedRef.current = false;
      setCloseTarget(null);
      setStageNotice(`已完成${isWon ? '赢单' : '输单'}结案并锁定阶段与金额`);
      onDealMutated(res.deal);
      void refreshTimelineQuietly();
    } catch (err) {
      closeValidationBlockedRef.current = false;
      if (err instanceof CrmApiError && (err.status === 409 || err.code === 'VERSION_CONFLICT')) {
        setCloseTarget(null);
        setStageError('该商机已被他人更新，已自动刷新最新数据，请核对后重试');
        setReloadTick(t => t + 1);
      } else {
        setCloseError(err instanceof Error ? err.message : '结案提交失败，请稍后重试');
      }
    } finally {
      setCloseBusy(false);
    }
  }

  async function handlePriorityChange(nextVal: PriorityOptionValue) {
    if (!canMark || markBusy) return;
    setMarkBusy(true);
    setCoreError(null);
    try {
      const nextGrade: PriorityGrade | null = nextVal === '__none__' ? null : nextVal;
      const res = await markDeal({
        dealId: deal.id,
        version: deal.version,
        priorityGrade: nextGrade,
      });
      const mergedMilestones = mergeMilestoneNotes(res.deal, milestoneNotes, dirtyMilestoneKeys);
      setDetail(prev => (prev ? { ...prev, deal: res.deal } : prev));
      setMilestoneNotes(mergedMilestones.notes);
      setDirtyMilestoneKeys(mergedMilestones.dirty);
      setCoreNotice(nextGrade ? `已标注为 ${nextGrade} 级重点` : '已清除重点标注');
      onDealMutated(res.deal);
    } catch (err) {
      setCoreError(err instanceof Error ? err.message : '更新重点标注失败');
    } finally {
      setMarkBusy(false);
    }
  }

  async function handleToggleStar() {
    if (readOnly || starBusy) return;
    const nextStarred = !deal.starred;
    setStarBusy(true);
    setDetail(prev => (prev ? { ...prev, deal: { ...prev.deal, starred: nextStarred } } : prev));
    try {
      await starDeal({ dealId: deal.id, starred: nextStarred });
      onDealMutated({ ...deal, starred: nextStarred });
    } catch {
      setDetail(prev => (prev ? { ...prev, deal: { ...prev.deal, starred: deal.starred } } : prev));
    } finally {
      setStarBusy(false);
    }
  }

  function updateMilestoneNote(key: string, value: string) {
    setMilestoneNotes(prev => ({ ...prev, [key]: value }));
    const baseline = deal.milestones.find(m => m.key === key)?.note ?? '';
    setDirtyMilestoneKeys(prev => {
      const next = new Set(prev);
      if (value === baseline) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleToggleMilestone(key: string, nextDone: boolean) {
    if (!canWrite || closed || milestoneBusyKey) return;
    setMilestoneBusyKey(key);
    setMilestoneError(null);
    setMilestoneNotice(null);
    try {
      const isNoteDirty = dirtyMilestoneKeys.has(key);
      const res = await updateMilestone({
        dealId: deal.id,
        version: deal.version,
        key,
        done: nextDone,
        ...(isNoteDirty ? { note: milestoneNotes[key]?.trim() || null } : {}),
      });
      const remainingDirty = new Set(dirtyMilestoneKeys);
      remainingDirty.delete(key);
      const mergedMilestones = mergeMilestoneNotes(res.deal, milestoneNotes, remainingDirty);
      setDetail(prev => (prev ? { ...prev, deal: res.deal } : prev));
      setMilestoneNotes(mergedMilestones.notes);
      setDirtyMilestoneKeys(mergedMilestones.dirty);
      setMilestoneNotice('已更新工业六步推进节点');
      onDealMutated(res.deal);
      void refreshTimelineQuietly();
    } catch (err) {
      setMilestoneError(err instanceof Error ? err.message : '更新工业六步节点失败');
    } finally {
      setMilestoneBusyKey(null);
    }
  }

  async function handleSubmitComment(payload: { content: string; mentions: string[] }) {
    if (!canWrite || !payload.content.trim() || commentBusy) return;
    setCommentBusy(true);
    setCommentError(null);
    setCommentNotice(null);
    try {
      const eventKey = makeEventKey(`deal_note_${deal.id}`);
      await addTimelineNote({
        dealId: deal.id,
        eventKey,
        note: payload.content.trim(),
      });
      const refreshed = await fetchDealTimeline({ dealId: deal.id });
      setTimeline(refreshed.items);
      setCommentValue('');
      setCommentMentions([]);
      setCommentNotice('推进记录已发布并同步至时间轴');
      onDealMutated();
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : '提交推进记录失败');
    } finally {
      setCommentBusy(false);
    }
  }

  async function handleDeleteComment(comment: CommentItem) {
    if (!canWrite) return;
    const followupId = findUndoableFollowupId(timeline, comment.id);
    if (!followupId) return;
    setCommentError(null);
    setCommentNotice(null);
    try {
      await undoPartnerFollowup({ followupId });
      const refreshed = await fetchDealTimeline({ dealId: deal.id });
      setTimeline(refreshed.items);
      setCommentNotice('已撤回该条记录并同步刷新');
      onDealMutated();
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : '撤回记录失败，请稍后重试');
    }
  }

  // Top 6-stage lifecycle stepper (unique stage bar & transition entry)
  const stageSteps: RecordDetailStep[] = DEAL_STAGES.map(stage => {
    const status =
      deal.stage === 'lost' && stage.key === 'lost'
        ? 'blocked'
        : deal.stage === 'won' && stage.key === 'won'
          ? 'completed'
          : undefined;
    return {
      id: stage.key,
      label: stage.label,
      meta: `${metadata.settings.stageProbabilities[stage.key]}%`,
      ...(status ? { status } : {}),
    };
  });

  // Left frameless mini metrics: win rate / estimated amount / weighted amount
  const miniMetrics: RecordMiniMetricItem[] = [
    {
      id: 'probability',
      label: '赢率',
      value: `${deal.probability}%`,
      tone: deal.stage === 'won' ? 'ok' : deal.stage === 'lost' ? 'danger' : 'accent',
      tabular: true,
    },
    {
      id: 'amount',
      label: '预估金额',
      value: formatDealMoney(deal.amount),
      tone: 'default',
      tabular: true,
    },
    {
      id: 'weighted',
      label: '加权额',
      value: formatDealMoney(deal.weightedAmount),
      tone: 'ok',
      tabular: true,
    },
  ];

  // Left 4 quick actions (all lucide-react icons; omitted in readOnly mode)
  const quickActionItems: RecordQuickActionItem[] = [
    {
      id: 'followup',
      label: '记推进',
      icon: <PenLine size={15} aria-hidden />,
      disabled: !canWrite,
      onClick: () => {
        setActiveTab('timeline');
        composerAnchorRef.current?.scrollIntoView?.({ block: 'nearest' });
      },
    },
    {
      id: 'blocker',
      label: '挂卡点',
      icon: <Flag size={15} aria-hidden />,
      disabled: !canBlocker || closed,
      onClick: () => {
        setActiveTab('blockers');
        setOpenBlockerRequest(n => n + 1);
      },
    },
    {
      id: 'contact',
      label: '加联系人',
      icon: <UserPlus size={15} aria-hidden />,
      disabled: !canWrite,
      onClick: () => {
        setActiveTab('contacts');
        setOpenContactRequest(n => n + 1);
      },
    },
    closed && canReopen
      ? {
          id: 'reopen',
          label: '特批重启',
          icon: <RotateCcw size={15} aria-hidden />,
          tone: 'accent',
          onClick: () => onRequestReopen(deal),
        }
      : {
          id: 'star',
          label: deal.starred ? '已收藏' : '收藏商机',
          icon: <Star size={15} aria-hidden />,
          active: Boolean(deal.starred),
          disabled: starBusy,
          onClick: () => void handleToggleStar(),
        },
  ];

  // Left core properties via RecordPropertyGroup
  const corePropertyItems: RecordPropertyItem[] = [
    {
      id: 'controlLevel',
      label: '管控级别',
      value: <Badge variant="secondary">{CONTROL_LEVEL_LABELS[deal.controlLevel]}</Badge>,
    },
    {
      id: 'priorityGrade',
      label: '重点标注',
      value: (
        <InlineStatusSelect<PriorityOptionValue>
          label="设置重点标注"
          value={(deal.priorityGrade ?? '__none__') as PriorityOptionValue}
          options={PRIORITY_OPTIONS}
          readOnly={!canMark || markBusy}
          onValueChange={next => void handlePriorityChange(next)}
        />
      ),
    },
    {
      id: 'expectedEndDate',
      label: '预计结单',
      value: formatExpectedMonth(deal.expectedEndDate),
      tabular: true,
      editable: canWrite && !closed,
      onEdit: canWrite && !closed ? startCoreEdit : undefined,
      editLabel: '编辑预计结单',
    },
    {
      id: 'nextAction',
      label: '下一步行动',
      value: deal.nextAction || undefined,
      emptyText: '待补充下一步',
      editable: canWrite,
      onEdit: canWrite ? startCoreEdit : undefined,
      editLabel: '编辑下一步行动',
    },
    ...(deal.nextActionDueAt
      ? [
          {
            id: 'nextActionDueAt',
            label: '下一步到期',
            value: formatShortDate(deal.nextActionDueAt),
            tabular: true,
            editable: canWrite,
            onEdit: canWrite ? startCoreEdit : undefined,
            editLabel: '编辑下一步到期',
          },
        ]
      : []),
    {
      id: 'stageWorkdays',
      label: '本阶段停留',
      value: `${deal.health?.stageWorkdays ?? 0} 天`,
      tabular: true,
    },
    {
      id: 'productLine',
      label: '产品线',
      value: formatProductLineLabel(deal.productLine),
    },
    {
      id: 'owner',
      label: '负责人',
      value: formatDealOwnerLabel(deal),
    },
    ...(deal.requirementSummary
      ? [
          {
            id: 'requirementSummary',
            label: '需求摘要',
            value: deal.requirementSummary,
            editable: canWrite,
            onEdit: canWrite ? startCoreEdit : undefined,
            editLabel: '编辑需求摘要',
          },
        ]
      : []),
  ];

  const handleSubReload = () => {
    setReloadTick(t => t + 1);
    onDealMutated();
  };

  const handleSubPatched = (patched: DealRecord) => {
    const mergedMilestones = mergeMilestoneNotes(patched, milestoneNotes, dirtyMilestoneKeys);
    setDetail(prev => (prev ? { ...prev, deal: patched } : prev));
    setMilestoneNotes(mergedMilestones.notes);
    setDirtyMilestoneKeys(mergedMilestones.dirty);
    onDealMutated(patched);
  };

  const tabs: RecordDetailTab[] = [
    {
      id: 'timeline',
      label: '推进与评论',
      count: timeline.length,
      content: (
        <div className="sw-crm-stack">
          {commentError && <Alert variant="destructive">{commentError}</Alert>}
          {commentNotice && <Alert>{commentNotice}</Alert>}
          <div ref={composerAnchorRef}>
            <CommentThread
              comments={comments}
              showFilter={false}
              onDelete={canWrite ? comment => void handleDeleteComment(comment) : undefined}
              labels={{
                delete: '撤回',
                deleteConfirmTitle: '确认撤回这条记录？',
                deleteConfirmDescription: '撤回后将同步更新服务端时间轴。',
                deleteConfirmAction: '确认撤回',
              }}
              footer={
                canWrite ? (
                  <MentionComposer
                    value={commentValue}
                    mentions={commentMentions}
                    onChange={(val, mentions) => {
                      setCommentValue(val);
                      setCommentMentions(mentions);
                    }}
                    candidates={mentionCandidates}
                    submitting={commentBusy}
                    onSubmit={handleSubmitComment}
                  />
                ) : undefined
              }
            />
          </div>
          <section className="sw-crm-drawer-section" aria-label="共享时间轴">
            <h4 className="sw-crm-drawer-heading">共享时间轴（{timelineItems.length}）</h4>
            {timelineItems.length === 0 ? (
              <span className="sw-crm-cell-sub">暂无时间轴动态</span>
            ) : (
              <TimelineList label="商机共享时间轴" items={timelineItems} />
            )}
          </section>
        </div>
      ),
    },
    ...(showIndustrial
      ? [
          {
            id: 'industrial',
            label: '工业六步',
            count: deal.milestones.filter(m => m.done).length,
            content: (
              <div className="sw-crm-stack" data-testid="deal-industrial-tab">
                {milestoneError && <Alert variant="destructive">{milestoneError}</Alert>}
                {milestoneNotice && <Alert>{milestoneNotice}</Alert>}
                <p className="sw-crm-cell-sub">
                  大额工业商机（金额超过 30 万）启用六步法节点推进，已完成{' '}
                  <strong className="sw-crm-num">
                    {deal.milestones.filter(m => m.done).length}/{deal.milestones.length}
                  </strong>{' '}
                  步。
                </p>
                {deal.milestones.length === 0 ? (
                  <p className="sw-crm-cell-sub">暂无六步推进节点</p>
                ) : (
                  <ul className="sw-crm-milestone-list">
                    {deal.milestones.map((step, idx) => (
                      <li key={step.key} className="sw-crm-milestone-card">
                        <div className="sw-crm-contact-head">
                          <div className="sw-crm-inline-row">
                            {step.done ? (
                              <CheckCircle2 size={15} aria-hidden />
                            ) : (
                              <Circle size={15} aria-hidden />
                            )}
                            <strong>
                              {idx + 1}. {step.label}
                            </strong>
                            <StatusPill tone={step.done ? 'ok' : 'neutral'}>
                              {step.done ? '已完成' : '待推进'}
                            </StatusPill>
                          </div>
                          {canWrite && !closed && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={milestoneBusyKey === step.key}
                              onClick={() => void handleToggleMilestone(step.key, !step.done)}
                            >
                              {milestoneBusyKey === step.key
                                ? '保存中…'
                                : step.done
                                  ? '取消完成'
                                  : '标记完成'}
                            </Button>
                          )}
                        </div>
                        {canWrite && !closed ? (
                          <Input
                            aria-label={`${step.label}推进备注`}
                            value={milestoneNotes[step.key] ?? ''}
                            placeholder="填写节点推进说明"
                            disabled={milestoneBusyKey === step.key}
                            onChange={e => updateMilestoneNote(step.key, e.target.value)}
                          />
                        ) : (
                          step.note && <p className="sw-crm-cell-sub">{step.note}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ),
          },
        ]
      : []),
    {
      id: 'items',
      label: '产品明细',
      count: detail.items.length,
      content: (
        <DealDetailContent
          detail={detail}
          timeline={timeline}
          metadata={metadata}
          readOnly={readOnly}
          sections="items"
          onReload={handleSubReload}
          onDealPatched={handleSubPatched}
        />
      ),
    },
    {
      id: 'blockers',
      label: '跨部门卡点',
      count: uniqueBlockers.length,
      content: (
        <DealDetailContent
          detail={detail}
          timeline={timeline}
          metadata={metadata}
          readOnly={readOnly}
          sections="blockers"
          openBlockerTrigger={openBlockerRequest}
          onReload={handleSubReload}
          onDealPatched={handleSubPatched}
        />
      ),
    },
    {
      id: 'contacts',
      label: '关联联系人',
      count: uniqueContacts.length,
      content: (
        <DealDetailContent
          detail={detail}
          timeline={timeline}
          metadata={metadata}
          readOnly={readOnly}
          sections="contacts"
          openContactTrigger={openContactRequest}
          onReload={handleSubReload}
          onDealPatched={handleSubPatched}
        />
      ),
    },
  ];

  // Right sidebar related groups (deduplicated by primary key, zero empty gray boxes)
  const accountRelatedItems: RecordRelatedItem[] = deal.accountId
    ? [
        {
          id: `account-${deal.accountId}`,
          title: accountHref ? (
            <a
              href={accountHref}
              className="sw-crm-account-link"
              onClick={event => handleOpenAccount(event, accountHref)}
            >
              <span>{formatDealAccountLabel(deal)}</span>
              <span className="sw-crm-account-link-hint">查看公司全景</span>
            </a>
          ) : (
            formatDealAccountLabel(deal)
          ),
          meta: deal.account?.masked ? '受限客户档案' : '签约主体',
        },
      ]
    : [];

  const blockerRelatedItems: RecordRelatedItem[] = openBlockers.map(b => ({
    id: b.id,
    title: b.title,
    meta: `${b.targetDepartment} · ${b.assigneeName?.trim() || '待指定'} · 约定 ${formatShortDate(b.dueDate)}`,
    status: (
      <StatusPill tone={b.pastDue ? 'danger' : 'warn'}>
        {b.pastDue ? '已超期' : '处理中'}
      </StatusPill>
    ),
    onClick: () => setActiveTab('blockers'),
  }));

  const contactRelatedItems: RecordRelatedItem[] = uniqueContacts.map(c => ({
    id: c.id,
    title: c.name,
    meta: [c.title, c.department].filter(Boolean).join(' · ') || undefined,
    status: <Badge variant="secondary">{c.decisionRole}</Badge>,
    onClick: () => setActiveTab('contacts'),
  }));

  const closeReasonOptions = (
    closeTarget === 'won' ? metadata.settings.winReasons : metadata.settings.lossReasons
  ).map(item => ({ value: item, label: item }));

  return (
    <div className="sw-crm-full-detail-shell sw-crm-deal-cockpit" data-testid="deal-full-detail">
      {stageError && <Alert variant="destructive">{stageError}</Alert>}
      {stageNotice && <Alert>{stageNotice}</Alert>}

      <RecordDetailLayout
        code={deal.dealCode}
        copyableCode
        title={deal.name}
        subtitle={`${formatDealAccountLabel(deal)} · ${formatDealOwnerLabel(deal)}`}
        status={
          <div className="sw-crm-cockpit-badges">
            <StatusPill tone={DEAL_STAGE_TONES[deal.stage]}>
              {DEAL_STAGE_LABELS[deal.stage]}
            </StatusPill>
            <Badge variant="secondary">{CONTROL_LEVEL_LABELS[deal.controlLevel]}</Badge>
            {deal.isKeyDeal && <Badge variant="outline">重点攻坚</Badge>}
          </div>
        }
        actions={!readOnly ? <RecordQuickActions items={quickActionItems} /> : undefined}
        miniMetrics={miniMetrics}
        lifecycleBar={
          <RecordDetailStepper
            aria-label="商机六阶段流转"
            steps={stageSteps}
            currentStepId={deal.stage}
            readonly={!canStage || closed || stageBusy}
            onSelectStep={stepId => void handleSelectStage(stepId)}
          />
        }
        focusBanner={
          riskBanner ? (
            <RecordFocusBanner
              tone={riskBanner.tone}
              title={riskBanner.title}
              description={riskBanner.description}
              actionLabel={riskBanner.targetTab === 'blockers' ? '查看卡点' : '去处理'}
              onAction={() => setActiveTab(riskBanner.targetTab)}
            />
          ) : undefined
        }
        onBack={onBack}
        backLabel="返回商机列表"
        rightTitle="关联对象"
        rightCollapsible
        alertCount={openBlockers.length}
        properties={[
          {
            id: 'meta',
            title: '核心属性',
            content: (
              <div className="sw-crm-stack" data-slot="deal-core-properties">
                {closed && (
                  <div className="sw-crm-readonly-banner">
                    已结案锁定（原因：{deal.winLossReason || '无'}
                    {deal.contractAmount != null ? ` · 签约额 ${formatDealMoney(deal.contractAmount)}` : ''}
                    {deal.orderNo ? ` · 订单号 ${deal.orderNo}` : ''}）
                  </div>
                )}
                {coreError && (
                  <Alert variant="destructive" role="alert">
                    <div className="sw-crm-stack">
                      <span>{coreError}</span>
                      {coreConflict && (
                        <div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={refreshingConflict}
                            onClick={() => void handleRefreshAfterConflict()}
                          >
                            {refreshingConflict ? '刷新中…' : '刷新最新数据'}
                          </Button>
                        </div>
                      )}
                    </div>
                  </Alert>
                )}
                {coreNotice && <Alert role="status">{coreNotice}</Alert>}

                {editingCore && canWrite ? (
                  <form
                    onSubmit={handleSaveCore}
                    className="sw-crm-stack"
                    data-slot="deal-core-edit-form"
                  >
                    {!closed && (
                      <>
                        <label className="sw-crm-field">
                          <span className="sw-crm-field-label">预估金额（元）</span>
                          <Input
                            aria-label="编辑预估金额"
                            type="number"
                            min={0}
                            step="0.01"
                            value={coreDraft.amount}
                            onChange={e => updateCoreField('amount', e.target.value)}
                            disabled={savingCore}
                          />
                        </label>
                        <label className="sw-crm-field">
                          <span className="sw-crm-field-label">预计结单日期</span>
                          <Input
                            aria-label="编辑预计结单日期"
                            type="date"
                            value={coreDraft.expectedEndDate}
                            onChange={e => updateCoreField('expectedEndDate', e.target.value)}
                            disabled={savingCore}
                          />
                        </label>
                      </>
                    )}
                    <label className="sw-crm-field">
                      <span className="sw-crm-field-label">下一步行动</span>
                      <Input
                        aria-label="编辑下一步行动"
                        value={coreDraft.nextAction}
                        onChange={e => updateCoreField('nextAction', e.target.value)}
                        placeholder="填写下一步推进动作"
                        disabled={savingCore}
                      />
                    </label>
                    <label className="sw-crm-field">
                      <span className="sw-crm-field-label">下一步到期日</span>
                      <Input
                        aria-label="编辑下一步到期日"
                        type="date"
                        value={coreDraft.nextActionDueAt}
                        onChange={e => updateCoreField('nextActionDueAt', e.target.value)}
                        disabled={savingCore}
                      />
                    </label>
                    <label className="sw-crm-field">
                      <span className="sw-crm-field-label">需求摘要</span>
                      <Textarea
                        aria-label="编辑需求摘要"
                        rows={2}
                        value={coreDraft.requirementSummary}
                        onChange={e => updateCoreField('requirementSummary', e.target.value)}
                        disabled={savingCore}
                      />
                    </label>
                    <div className="sw-crm-create-footer">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={savingCore}
                        onClick={cancelCoreEdit}
                      >
                        取消
                      </Button>
                      <Button type="submit" size="sm" variant="outline" disabled={savingCore}>
                        {savingCore ? '保存中…' : '保存核心属性'}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <RecordPropertyGroup items={corePropertyItems} />
                )}

                <div className="sw-crm-ai-factors-section" data-testid="deal-ai-factors">
                  <button
                    type="button"
                    className="sw-crm-ai-factors-trigger"
                    aria-expanded={aiFactorsOpen}
                    onClick={() => setAiFactorsOpen(prev => !prev)}
                  >
                    <span className="sw-crm-ai-factors-title">
                      {aiFactorsOpen ? (
                        <ChevronDown size={14} aria-hidden />
                      ) : (
                        <ChevronRight size={14} aria-hidden />
                      )}
                      <span>AI 评分因子</span>
                    </span>
                    <StatusPill tone="info">
                      <span className="sw-crm-num">{deal.aiScore} 分</span>
                    </StatusPill>
                  </button>
                  {aiFactorsOpen && (
                    <ul className="sw-crm-factor-list">
                      {deal.aiScoreFactors.map(factor => (
                        <li key={factor.key} className="sw-crm-factor-item">
                          <span>
                            {factor.label}（{factor.reason}）
                          </span>
                          <strong className="sw-crm-num sw-crm-factor-score">
                            {factor.points}/{factor.weight}
                          </strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ),
          },
        ]}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        related={
          <div className="sw-crm-stack">
            <RecordRelatedGroup
              title="签约客户"
              count={accountRelatedItems.length}
              items={accountRelatedItems}
              emptyText="暂未绑定签约客户"
            />
            <RecordRelatedGroup
              title="跨部门卡点"
              count={openBlockers.length}
              items={blockerRelatedItems}
              actionLabel={canBlocker && !closed ? '+ 新建卡点' : undefined}
              onAction={
                canBlocker && !closed
                  ? () => {
                      setActiveTab('blockers');
                      setOpenBlockerRequest(n => n + 1);
                    }
                  : undefined
              }
              emptyActionLabel={canBlocker && !closed ? '+ 新建卡点' : undefined}
              onEmptyAction={
                canBlocker && !closed
                  ? () => {
                      setActiveTab('blockers');
                      setOpenBlockerRequest(n => n + 1);
                    }
                  : undefined
              }
              emptyText="暂无活跃卡点"
            />
            <RecordRelatedGroup
              title="关联联系人"
              count={uniqueContacts.length}
              items={contactRelatedItems}
              actionLabel={canWrite ? '+ 添加联系人' : undefined}
              onAction={
                canWrite
                  ? () => {
                      setActiveTab('contacts');
                      setOpenContactRequest(n => n + 1);
                    }
                  : undefined
              }
              emptyActionLabel={canWrite ? '+ 添加联系人' : undefined}
              onEmptyAction={
                canWrite
                  ? () => {
                      setActiveTab('contacts');
                      setOpenContactRequest(n => n + 1);
                    }
                  : undefined
              }
              emptyText="暂未关联联系人"
            />
            <DealSamplesSection
              dealId={deal.id}
              defaultAssigneeId={deal.ownerId ?? null}
              readOnly={readOnly}
              canWrite={canWrite}
              onMutated={() => {
                void refreshTimelineQuietly();
                onDealMutated();
              }}
            />
          </div>
        }
      />

      <ConfirmDangerDialog
        open={Boolean(closeTarget)}
        onOpenChange={next => {
          if (!next && !closeBusy && !closeValidationBlockedRef.current) {
            setCloseTarget(null);
            setCloseError(null);
          }
        }}
        title={closeTarget === 'won' ? '赢单结案确认' : '输单结案确认'}
        impactSummary="结案后将锁定商机阶段与金额，不可直接编辑；如需重新开启，须由管理员或主管特批重启。"
        confirmLabel={closeTarget === 'won' ? '确认赢单锁定' : '确认输单锁定'}
        loading={closeBusy}
        onConfirm={handleConfirmClose}
        description={
          <div className="sw-crm-stack">
            {closeError && <Alert variant="destructive">{closeError}</Alert>}
            <label className="sw-crm-field">
              <span className="sw-crm-field-label">
                {closeTarget === 'won' ? '赢单原因 *' : '输单原因 *'}
              </span>
              <Select
                label={closeTarget === 'won' ? '赢单原因' : '输单原因'}
                value={closeReason}
                onValueChange={setCloseReason}
                options={closeReasonOptions}
                disabled={closeBusy}
              />
            </label>
            {closeTarget === 'won' && (
              <div className="sw-crm-deal-two-col">
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">签约金额（元）*</span>
                  <Input
                    aria-label="结案签约金额"
                    type="number"
                    min={0}
                    step="0.01"
                    value={closeContractAmount}
                    onChange={e => setCloseContractAmount(e.target.value)}
                    disabled={closeBusy}
                  />
                </label>
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">合同 / 订单号 *</span>
                  <Input
                    aria-label="结案订单号"
                    value={closeOrderNo}
                    onChange={e => setCloseOrderNo(e.target.value)}
                    placeholder="如 SO-2026-001"
                    disabled={closeBusy}
                  />
                </label>
              </div>
            )}
            <label className="sw-crm-field">
              <span className="sw-crm-field-label">结单复盘总结 *</span>
              <Textarea
                aria-label="结案复盘总结"
                rows={3}
                value={closeReviewSummary}
                onChange={e => setCloseReviewSummary(e.target.value)}
                placeholder="请记录关键胜负原因与决策要点"
                disabled={closeBusy}
              />
            </label>
            <label className="sw-crm-checkbox-inline">
              <Checkbox
                checked={closeReviewConfirmed}
                onCheckedChange={checked => setCloseReviewConfirmed(checked === true)}
                disabled={closeBusy}
              />
              <span>已确认复盘信息真实完整</span>
            </label>
          </div>
        }
      />
    </div>
  );
}
