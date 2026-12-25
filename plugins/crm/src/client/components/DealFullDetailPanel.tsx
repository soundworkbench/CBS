import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CommentThread,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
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
  type RecordDetailStepStatus,
  type RecordDetailTab,
  type RecordMiniMetricItem,
  type RecordPropertyItem,
  type RecordQuickActionItem,
  type RecordRelatedItem,
  type TimelineItem,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  WorkbenchError,
  WorkbenchHoverCard,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import {
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Flag,
  Lock,
  MoreHorizontal,
  PenLine,
  Plus,
  RefreshCw,
  RotateCcw,
  Star,
  UserPlus,
} from 'lucide-react';
import { CONTACT_DECISIONS, type ContactDecision } from '../../shared/account-domain';
import {
  BLOCKER_PRIORITIES,
  controlLevelOf,
  DEAL_STAGES,
  isClosed,
  OPEN_STAGES,
  PRICED_STAGES,
  toCents,
  type BlockerPriority,
  type DealSettings,
  type DealStage,
  type Milestone,
  type PriorityGrade,
} from '../../shared/deal-domain';
import { isReadOnlyCrmRole } from '../../shared/roles';
import {
  accountDetailPath,
  addTimelineNote,
  advanceDeal,
  createBlocker,
  createContact,
  CrmApiError,
  fetchAccountDetail,
  fetchDealDetail,
  fetchDealTimeline,
  makeEventKey,
  markDeal,
  nudgeBlocker,
  resolveBlocker,
  revealContact,
  setDealContacts,
  setDealItems,
  starDeal,
  undoPartnerFollowup,
  updateContact,
  updateDeal,
  updateMilestone,
  type AccountDetailResponse,
  type ContactRecord,
  type CrmAccess,
  type DealAccountSummary,
  type DealBlocker,
  type DealDetailResponse,
  type DealLineItemInput,
  type DealMetadata,
  type DealRecord,
  type DealTimelineEntry,
  type RevealContactResponse,
} from '../api';
import { parseContactCardText } from '../account-helpers';
import {
  BLOCKER_PRIORITY_LABELS,
  BLOCKER_PRIORITY_TONES,
  CONTROL_LEVEL_LABELS,
  DEAL_STAGE_LABELS,
  DEAL_STAGE_TONES,
  formatDealAccountLabel,
  formatDealMoney,
  formatDealOwnerLabel,
  hasDealAction,
  isMissingPlaybookNodes,
  needsPlaybookMilestones,
} from '../deal-helpers';
import { formatDateTime, formatProductLineLabel, formatShortDate, type PillTone } from '../lead-helpers';

const DAY_MS = 86_400_000;
const FIVE_MINUTES_MS = 5 * 60_000;
const CUSTOM_PRODUCT_VALUE = '__custom__';

const DECISION_OPTIONS = CONTACT_DECISIONS.map(role => ({ value: role, label: role }));
const BLOCKER_PRIORITY_OPTIONS = BLOCKER_PRIORITIES.map(p => ({
  value: p,
  label: BLOCKER_PRIORITY_LABELS[p],
}));

const PRIORITY_GRADE_OPTIONS: ReadonlyArray<{ value: PriorityGrade; label: string; tone: PillTone }> = [
  { value: 'A', label: 'A 级', tone: 'danger' },
  { value: 'B', label: 'B 级', tone: 'warn' },
  { value: 'C', label: 'C 级', tone: 'info' },
  { value: 'D', label: 'D 级', tone: 'neutral' },
];

const MILESTONE_STATUS_OPTIONS: ReadonlyArray<{ value: 'pending' | 'done'; label: string; tone: PillTone }> = [
  { value: 'pending', label: '待推进', tone: 'neutral' },
  { value: 'done', label: '已完成', tone: 'ok' },
];

interface ProductCatalogItem {
  code: string;
  name: string;
  productLine: string;
  defaultPrice: number;
}

const READONLY_PRODUCT_CATALOG: readonly ProductCatalogItem[] = [
  { code: 'AC-100', name: '多通道工业声学在线检测系统', productLine: 'line_alpha', defaultPrice: 180_000 },
  { code: 'AC-200', name: '高精度声学探头阵列模块', productLine: 'line_alpha', defaultPrice: 95_000 },
  { code: 'AC-300', name: '便携式工业异音诊断仪', productLine: 'line_alpha', defaultPrice: 48_000 },
  { code: 'VB-100', name: '高速产线振动监测终端', productLine: 'line_beta', defaultPrice: 120_000 },
  { code: 'VB-200', name: '旋转机械智能诊断工作站', productLine: 'line_beta', defaultPrice: 260_000 },
];

interface EditableLineItem {
  localId: string;
  productLine: string;
  product: string;
  spec: string;
  isNonstandard: boolean;
  quantity: string;
  unitPrice: string;
}

interface PropertyDraft {
  expectedEndDate: string;
  nextAction: string;
  nextActionDueAt: string;
}

interface ContactDraft {
  name: string;
  title: string;
  department: string;
  decisionRole: ContactDecision;
  phone: string;
  imHandle: string;
  email: string;
}

interface RevealedContactEntry extends RevealContactResponse {
  version: number;
}

const EMPTY_CONTACT_DRAFT: ContactDraft = {
  name: '',
  title: '',
  department: '',
  decisionRole: '日常对接',
  phone: '',
  imHandle: '',
  email: '',
};

function toIsoDateString(value: string | number | Date | null | undefined): string {
  if (value == null) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  if (typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
  }
  return value;
}

function toDateInputValue(value: string | number | Date | null | undefined): string {
  const iso = toIsoDateString(value);
  return iso ? iso.slice(0, 10) : '';
}

function countWorkdaysBetween(startIso: string | null | undefined, endDate: Date): number {
  if (!startIso) return 0;
  const startMs = Date.parse(startIso);
  if (Number.isNaN(startMs)) return 0;
  const diffDays = Math.floor((endDate.getTime() - startMs) / DAY_MS);
  if (diffDays <= 0) return 0;
  const fullWeeks = Math.floor(diffDays / 7);
  let workdays = fullWeeks * 5;
  const remainder = diffDays % 7;
  const startDay = new Date(startMs).getDay();
  for (let i = 1; i <= remainder; i += 1) {
    const dow = (startDay + i) % 7;
    if (dow !== 0 && dow !== 6) workdays += 1;
  }
  return workdays;
}

function countWorkdaysUntil(targetIso: string | null | undefined, now: Date): number | null {
  if (!targetIso) return null;
  const targetMs = Date.parse(targetIso);
  if (Number.isNaN(targetMs)) return null;
  const diffDays = Math.ceil((targetMs - now.getTime()) / DAY_MS);
  if (diffDays <= 0) return 0;
  const fullWeeks = Math.floor(diffDays / 7);
  let workdays = fullWeeks * 5;
  const remainder = diffDays % 7;
  const startDay = now.getDay();
  for (let i = 1; i <= remainder; i += 1) {
    const dow = (startDay + i) % 7;
    if (dow !== 0 && dow !== 6) workdays += 1;
  }
  return workdays;
}

function draftFromDeal(deal: DealRecord): PropertyDraft {
  return {
    expectedEndDate: toDateInputValue(deal.expectedEndDate),
    nextAction: deal.nextAction ?? '',
    nextActionDueAt: toDateInputValue(deal.nextActionDueAt),
  };
}

function itemsToEditableRows(
  items: readonly DealDetailResponse['items'][number][] | undefined,
): EditableLineItem[] {
  if (!Array.isArray(items)) return [];
  return items.map(item => ({
    localId: item.id,
    productLine: item.productLine,
    product: item.product,
    spec: item.spec ?? '',
    isNonstandard: item.isNonstandard,
    quantity: String(item.quantity),
    unitPrice: String(item.unitPrice),
  }));
}

function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

function dedupeTimelineByEventKey(entries: readonly DealTimelineEntry[]): DealTimelineEntry[] {
  const seen = new Set<string>();
  const result: DealTimelineEntry[] = [];
  for (const entry of entries) {
    if (seen.has(entry.eventKey)) continue;
    seen.add(entry.eventKey);
    result.push(entry);
  }
  return result;
}

function CollapsibleTimelineText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > 68;
  return (
    <div className="sw-crm-timeline-body">
      <p className={expanded ? 'sw-crm-timeline-text' : 'sw-crm-timeline-text sw-crm-clamp-3'}>
        {text}
      </p>
      {isLong && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="sw-crm-inline-link-btn"
          onClick={() => setExpanded(prev => !prev)}
        >
          {expanded ? '收起' : '展开全文'}
        </Button>
      )}
    </div>
  );
}

const TIMELINE_KIND_LABELS: Record<string, string> = {
  create: '创建商机',
  update: '更新商机',
  stage: '推进阶段',
  reopen: '特批重启',
  mark: '调整重点标记',
  items: '更新报价明细',
  contacts: '更新关联联系人',
  milestone: '更新工业六步节点',
  blocker_create: '发起跨部门卡点',
  blocker_nudge: '催办跨部门卡点',
  blocker_resolve: '解决跨部门卡点',
  note: '推进记录',
};

function resolveTimelineSourceRole(entry: DealTimelineEntry): string {
  if (entry.source === 'lead') return '线索阶段';
  if (entry.source === 'note') return '内部评论';
  if (!entry.dealId) return '客户动态';
  return '商机动态';
}

export interface DealRiskBannerModel {
  tone: 'danger' | 'warn';
  title: string;
  description: string;
  actionKind: 'blocker' | 'progress' | 'plan';
  actionLabel: string;
  blockerId?: string;
}

export function buildDealRiskBanner(
  deal: DealRecord,
  openBlockers: readonly DealBlocker[],
  settings: DealSettings,
  now: Date = new Date(),
): DealRiskBannerModel | null {
  if (isClosed(deal.stage)) return null;

  if (openBlockers.length > 0) {
    const overdue = openBlockers.find(b => b.pastDue);
    const focus = overdue ?? openBlockers[0];
    return {
      tone: overdue ? 'danger' : 'warn',
      title: `当前存在 ${openBlockers.length} 项活跃跨部门卡点`,
      description: `阻塞项「${focus.title}」（${focus.targetDepartment}${focus.pastDue ? '，已超期' : ''}）待闭环处理。`,
      actionKind: 'blocker',
      actionLabel: '查看卡点',
      blockerId: focus.id,
    };
  }

  const stageWorkdays =
    deal.health?.stageWorkdays ?? countWorkdaysBetween(deal.stageEnteredAt, now);
  const stagnant =
    deal.health?.stagnant === true || stageWorkdays >= settings.health.stagnantWorkdays;
  if (stagnant) {
    return {
      tone: 'warn',
      title: `当前阶段已停滞 ${stageWorkdays} 个工作日`,
      description: `超过 ${settings.health.stagnantWorkdays} 个工作日未推进，建议及时记录最新推进进展。`,
      actionKind: 'progress',
      actionLabel: '记进展',
    };
  }

  const remainingWorkdays = countWorkdaysUntil(deal.expectedEndDate, now);
  const closing =
    deal.expectedEndDate != null &&
    (deal.health?.closing === true ||
      (remainingWorkdays !== null && remainingWorkdays <= settings.health.closingWorkdays));
  if (closing && deal.expectedEndDate) {
    return {
      tone: 'warn',
      title: '商机临近预计结单日',
      description: `预计结单日 ${formatShortDate(deal.expectedEndDate)}，剩余 ${Math.max(0, remainingWorkdays ?? 0)} 个工作日，请及时核对结单计划。`,
      actionKind: 'plan',
      actionLabel: '调整计划',
    };
  }

  return null;
}

export interface DealFullDetailPanelProps {
  dealId: string;
  metadata: DealMetadata;
  access?: CrmAccess | null;
  readOnly: boolean;
  refreshTick?: number;
  onBack(): void;
  onOpenAccount?(path: string): void;
  onRequestStageChange(deal: DealRecord, toStage: DealStage): void;
  onRequestReopen(deal: DealRecord): void;
  onDealMutated(updated?: DealRecord): void;
}

export function DealFullDetailPanel({
  dealId,
  metadata,
  access,
  readOnly,
  refreshTick = 0,
  onBack,
  onOpenAccount,
  onRequestStageChange,
  onRequestReopen,
  onDealMutated,
}: DealFullDetailPanelProps) {
  const effectiveRoles = access?.roles ?? [];
  const hasMetadataWriteAction = metadata.actions.some(
    action => action !== 'deal.read' && action !== 'deal.mcp_read',
  );
  const hasAccessWriteAction = access?.actions
    ? access.actions.some(
        action => action !== 'read' && !action.endsWith('.read') && !action.endsWith(':read'),
      )
    : true;
  const effectiveReadOnly = Boolean(
    readOnly ||
      access?.readOnly ||
      !hasMetadataWriteAction ||
      !hasAccessWriteAction ||
      (effectiveRoles.length > 0 && effectiveRoles.every(isReadOnlyCrmRole)),
  );

  const canWrite = !effectiveReadOnly && hasDealAction(metadata, 'deal.write');
  const canStage = !effectiveReadOnly && hasDealAction(metadata, 'deal.stage');
  const canMark = !effectiveReadOnly && hasDealAction(metadata, 'deal.mark');
  const canBlocker = !effectiveReadOnly && hasDealAction(metadata, 'deal.blocker');
  const canResolveBlocker = !effectiveReadOnly && hasDealAction(metadata, 'deal.blocker_resolve');
  const canNudge = !effectiveReadOnly && hasDealAction(metadata, 'deal.nudge');
  const canReopen = !effectiveReadOnly && hasDealAction(metadata, 'deal.reopen');

  const [detail, setDetail] = useState<DealDetailResponse | null>(null);
  const [accountDetail, setAccountDetail] = useState<AccountDetailResponse | null>(null);
  const [timeline, setTimeline] = useState<DealTimelineEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  // Layout & navigation state
  const [activeTab, setActiveTab] = useState('timeline');
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [aiFactorsOpen, setAiFactorsOpen] = useState(false);

  // Global feedback banners
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  // Left column: star / key deal / priority grade / inline properties
  const [starBusy, setStarBusy] = useState(false);
  const [markBusy, setMarkBusy] = useState(false);
  const [editingProps, setEditingProps] = useState(false);
  const [propDraft, setPropDraft] = useState<PropertyDraft>({
    expectedEndDate: '',
    nextAction: '',
    nextActionDueAt: '',
  });
  const [propSaving, setPropSaving] = useState(false);
  const [propError, setPropError] = useState<string | null>(null);
  const [propConflict, setPropConflict] = useState(false);

  // Center top: stepper transition
  const [stageBusy, setStageBusy] = useState(false);

  // Center permanent progress composer
  const [progressText, setProgressText] = useState('');
  const [progressNextAction, setProgressNextAction] = useState('');
  const [progressNextDue, setProgressNextDue] = useState('');
  const [progressBusy, setProgressBusy] = useState(false);
  const [progressError, setProgressError] = useState<string | null>(null);
  const [progressNotice, setProgressNotice] = useState<string | null>(null);

  // Center timeline & comments
  const [optimisticNotes, setOptimisticNotes] = useState<DealTimelineEntry[]>([]);
  const [withdrawnCommentIds, setWithdrawnCommentIds] = useState<Set<string>>(() => new Set());
  const [commentValue, setCommentValue] = useState('');
  const [commentMentions, setCommentMentions] = useState<string[]>([]);
  const [commentBusy, setCommentBusy] = useState(false);

  // Center quote line items & industrial 6-step
  const [itemRows, setItemRows] = useState<EditableLineItem[]>([]);
  const [savingItems, setSavingItems] = useState(false);
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [milestoneBusyKey, setMilestoneBusyKey] = useState<string | null>(null);
  const [editingMilestoneKey, setEditingMilestoneKey] = useState<string | null>(null);
  const [milestoneNoteDraft, setMilestoneNoteDraft] = useState('');

  // Center blockers tab
  const [blockerFormOpen, setBlockerFormOpen] = useState(false);
  const [blockerTitle, setBlockerTitle] = useState('');
  const [blockerDept, setBlockerDept] = useState('技术支持部');
  const [blockerAssignee, setBlockerAssignee] = useState('');
  const [blockerDue, setBlockerDue] = useState('');
  const [blockerPriority, setBlockerPriority] = useState<BlockerPriority>('medium');
  const [blockerDesc, setBlockerDesc] = useState('');
  const [blockerBusy, setBlockerBusy] = useState(false);
  const [nudgingId, setNudgingId] = useState<string | null>(null);
  const [resolvingBlockerId, setResolvingBlockerId] = useState<string | null>(null);
  const [resolutionText, setResolutionText] = useState('');
  const [resolveBusyId, setResolveBusyId] = useState<string | null>(null);
  const [highlightedBlockerId, setHighlightedBlockerId] = useState<string | null>(null);

  // Right column: contacts inline add/edit/depart/reveal/copy
  const [contactAddOpen, setContactAddOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [contactDraft, setContactDraft] = useState<ContactDraft>(EMPTY_CONTACT_DRAFT);
  const [contactBusy, setContactBusy] = useState(false);
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [editContactDraft, setEditContactDraft] = useState<ContactDraft>(EMPTY_CONTACT_DRAFT);
  const [contactActionBusyId, setContactActionBusyId] = useState<string | null>(null);
  const [pendingDepartContact, setPendingDepartContact] = useState<ContactRecord | null>(null);
  const [revealedMap, setRevealedMap] = useState<Record<string, RevealedContactEntry>>({});
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactNotice, setContactNotice] = useState<string | null>(null);

  const seqRef = useRef(0);
  const activeDealIdRef = useRef(dealId);
  activeDealIdRef.current = dealId;
  const readOnlyRef = useRef(effectiveReadOnly);
  readOnlyRef.current = effectiveReadOnly;

  const progressInputRef = useRef<HTMLTextAreaElement | null>(null);
  const expectedEndInputRef = useRef<HTMLInputElement | null>(null);
  const blockerTitleInputRef = useRef<HTMLInputElement | null>(null);
  const contactNameInputRef = useRef<HTMLInputElement | null>(null);

  // Reset per-deal state and clear revealed secrets on dealId switch
  useEffect(() => {
    setDetail(null);
    setItemRows([]);
    setAccountDetail(null);
    setTimeline([]);
    setOptimisticNotes([]);
    setWithdrawnCommentIds(new Set());
    setActiveTab('timeline');
    setAiFactorsOpen(false);
    setBannerError(null);
    setBannerNotice(null);
    setEditingProps(false);
    setPropError(null);
    setPropConflict(false);
    setProgressText('');
    setProgressNextAction('');
    setProgressNextDue('');
    setProgressError(null);
    setProgressNotice(null);
    setCommentValue('');
    setCommentMentions([]);
    setBlockerFormOpen(false);
    setResolvingBlockerId(null);
    setResolutionText('');
    setHighlightedBlockerId(null);
    setContactAddOpen(false);
    setEditingContactId(null);
    setPendingDepartContact(null);
    setPasteText('');
    setContactDraft(EMPTY_CONTACT_DRAFT);
    setRevealedMap({});
    setContactError(null);
    setContactNotice(null);
  }, [dealId]);

  // Immediately wipe plaintext secrets & close write forms when permissions are revoked
  useEffect(() => {
    if (effectiveReadOnly) {
      setRevealedMap({});
      setEditingProps(false);
      setContactAddOpen(false);
      setEditingContactId(null);
      setPendingDepartContact(null);
      setBlockerFormOpen(false);
      setResolvingBlockerId(null);
    }
  }, [effectiveReadOnly]);

  // Fetch deal detail + timeline (+ optional account detail for proxy terminal)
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
        setTimeline(Array.isArray(timelineRes.items) ? timelineRes.items : []);
        if (!propConflict) {
          setPropDraft(draftFromDeal(detailRes.deal));
        }
        setItemRows(itemsToEditableRows(detailRes.items));
        if (detailRes.deal.accountId && !detailRes.deal.account?.masked) {
          fetchAccountDetail(detailRes.deal.accountId, controller.signal)
            .then(accRes => {
              if (!controller.signal.aborted && seq === seqRef.current) {
                setAccountDetail(accRes);
              }
            })
            .catch(() => {
              // Account detail is optional for proxy terminal enrichment
            });
        }
      })
      .catch(err => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setLoadError(err instanceof Error ? err.message : '加载商机详情失败');
      })
      .finally(() => {
        if (seq === seqRef.current) setLoading(false);
      });

    return () => controller.abort();
  }, [dealId, reloadTick, refreshTick]);

  // Invalidate cached plaintext if contact is removed or version changes
  useEffect(() => {
    if (!detail) return;
    setRevealedMap(prev => {
      const entries = Object.entries(prev);
      if (entries.length === 0) return prev;
      const versionById = new Map(detail.contacts.map(c => [c.id, c.version]));
      let changed = false;
      const next: Record<string, RevealedContactEntry> = {};
      for (const [id, entry] of entries) {
        if (versionById.get(id) === entry.version) {
          next[id] = entry;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [detail]);

  const dedupedContacts = useMemo(
    () => (detail ? dedupeById(detail.contacts) : []),
    [detail],
  );
  const dedupedBlockers = useMemo(
    () => (detail ? dedupeById(detail.blockers) : []),
    [detail],
  );

  const combinedTimeline = useMemo(() => {
    const merged = dedupeTimelineByEventKey([...optimisticNotes, ...timeline]);
    return merged.filter(entry => !withdrawnCommentIds.has(entry.eventKey));
  }, [optimisticNotes, timeline, withdrawnCommentIds]);

  const timelineItems: TimelineItem[] = useMemo(
    () =>
      combinedTimeline.map(entry => {
        const kindLabel = TIMELINE_KIND_LABELS[entry.kind] ?? entry.kind;
        const text = entry.note ? `${kindLabel}：${entry.note}` : kindLabel;
        const status: TimelineItem['status'] =
          entry.source === 'note'
            ? 'comment'
            : entry.kind === 'reopen' || entry.kind === 'blocker_create'
              ? 'pending'
              : entry.kind === 'blocker_resolve'
                ? 'approved'
                : (undefined as unknown as TimelineItem['status']);
        return {
          id: entry.eventKey,
          status,
          actor: entry.actorId === '0' ? '系统' : entry.actorName?.trim() || '系统',
          role: resolveTimelineSourceRole(entry),
          time: formatDateTime(toIsoDateString(entry.at)),
          dateTime: toIsoDateString(entry.at),
          detail: <CollapsibleTimelineText text={text} />,
        };
      }),
    [combinedTimeline],
  );

  const comments: CommentItem[] = useMemo(() => {
    const nowMs = Date.now();
    return combinedTimeline
      .filter(entry => entry.source === 'note' && entry.note)
      .map(entry => {
        const atIso = toIsoDateString(entry.at);
        const atMs = Date.parse(atIso);
        const withinUndoWindow = !Number.isNaN(atMs) && nowMs - atMs <= FIVE_MINUTES_MS;
        return {
          id: entry.eventKey,
          authorId: entry.actorId,
          authorName: entry.actorId === '0' ? '系统' : entry.actorName?.trim() || '系统',
          content: entry.note ?? '',
          createdAt: atIso,
          canDelete: !effectiveReadOnly && canWrite && (Boolean(entry.canUndo) || withinUndoWindow),
        };
      });
  }, [combinedTimeline, effectiveReadOnly, canWrite]);

  const mentionCandidates: MentionCandidate[] = useMemo(() => {
    if (!detail) return [];
    const seen = new Set<string>();
    const list: MentionCandidate[] = [];
    const addCandidate = (candidate: MentionCandidate) => {
      if (!candidate.id || seen.has(candidate.id)) return;
      seen.add(candidate.id);
      list.push(candidate);
    };
    addCandidate({
      id: detail.deal.ownerId,
      name: formatDealOwnerLabel(detail.deal),
      role: '商机负责人',
    });
    for (const blocker of dedupedBlockers) {
      addCandidate({
        id: blocker.assigneeId,
        name: blocker.assigneeName?.trim() || '协同处理人',
        department: blocker.targetDepartment,
      });
    }
    return list;
  }, [detail, dedupedBlockers]);

  const lineOptions = useMemo(
    () =>
      metadata.productLines.map(code => ({
        value: code,
        label: formatProductLineLabel(code),
      })),
    [metadata.productLines],
  );

  const computedItemsTotal = useMemo(
    () =>
      itemRows.reduce((sum, row) => {
        const q = Number(row.quantity) || 0;
        const p = Number(row.unitPrice) || 0;
        return sum + q * p;
      }, 0),
    [itemRows],
  );

  if (loading && !detail) {
    return <WorkbenchLoading message="正在加载商机三栏详情…" />;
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

  const currentDetail: DealDetailResponse = detail;
  const { deal } = currentDetail;
  const closed = isClosed(deal.stage);
  const openBlockers = dedupedBlockers.filter(b => b.status === 'open');
  const accountHref =
    deal.accountId && !deal.account?.masked ? accountDetailPath(deal.accountId) : null;

  // Proxy terminal account from deal.terminalAccount or accountDetail.partners
  const proxyPartner = accountDetail?.partners?.[0]?.partner ?? null;
  const terminalAccount: DealAccountSummary | null =
    deal.terminalAccount ??
    (proxyPartner && proxyPartner.id !== deal.accountId
      ? { id: proxyPartner.id, name: proxyPartner.name, masked: proxyPartner.masked }
      : null);
  const terminalHref =
    terminalAccount && !terminalAccount.masked ? accountDetailPath(terminalAccount.id) : null;

  const syncedWeightedAmount = Math.round(((Number(deal.amount) || 0) * deal.probability) / 100);
  const displayedWeightedAmount =
    deal.weightedAmount != null && deal.weightedAmount === syncedWeightedAmount
      ? deal.weightedAmount
      : syncedWeightedAmount;

  const riskBanner = buildDealRiskBanner(deal, openBlockers, metadata.settings);
  const thresholdWan = Math.round(metadata.settings.playbook.aboveAmount / 10_000);
  const largeDeal = needsPlaybookMilestones(deal, metadata.settings);
  const missingMilestones = isMissingPlaybookNodes(deal, metadata.settings);
  const showMilestonesTrack = deal.milestones.length > 0;
  const itemsControlCents = toCents(computedItemsTotal.toFixed(2)) ?? 0;
  const liveItemsControlLevel = controlLevelOf(itemsControlCents, metadata.settings.gradeThresholds);

  function navigateToAccount(event: React.MouseEvent, path: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (onOpenAccount) onOpenAccount(path);
    else window.location.assign(path);
  }

  function patchLocalDeal(updated: DealRecord) {
    setDetail(prev => (prev ? { ...prev, deal: { ...prev.deal, ...updated } } : prev));
    onDealMutated(updated);
  }

  async function handleToggleStar() {
    if (effectiveReadOnly || starBusy) return;
    const prevStarred = Boolean(deal.starred);
    const nextStarred = !prevStarred;
    setStarBusy(true);
    setBannerError(null);
    patchLocalDeal({ ...deal, starred: nextStarred });
    try {
      await starDeal({ dealId: deal.id, starred: nextStarred });
    } catch (err) {
      patchLocalDeal({ ...deal, starred: prevStarred });
      setBannerError(err instanceof Error ? err.message : '更新个人标星失败');
    } finally {
      setStarBusy(false);
    }
  }

  async function handleToggleKeyDeal() {
    if (!canMark || markBusy) return;
    const prevKey = deal.isKeyDeal;
    setMarkBusy(true);
    setBannerError(null);
    patchLocalDeal({ ...deal, isKeyDeal: !prevKey });
    try {
      const res = await markDeal({
        dealId: deal.id,
        version: deal.version,
        isKeyDeal: !prevKey,
      });
      patchLocalDeal(res.deal);
      setBannerNotice(!prevKey ? '已标为团队重点商机' : '已取消团队重点标记');
    } catch (err) {
      patchLocalDeal({ ...deal, isKeyDeal: prevKey });
      setBannerError(err instanceof Error ? err.message : '更新团队重点标记失败');
    } finally {
      setMarkBusy(false);
    }
  }

  async function handlePriorityGradeChange(nextGrade: PriorityGrade) {
    if (!canMark || markBusy || deal.priorityGrade === nextGrade) return;
    const prevGrade = deal.priorityGrade;
    setMarkBusy(true);
    setBannerError(null);
    patchLocalDeal({ ...deal, priorityGrade: nextGrade });
    try {
      const res = await markDeal({
        dealId: deal.id,
        version: deal.version,
        priorityGrade: nextGrade,
      });
      patchLocalDeal(res.deal);
      setBannerNotice(`已更新标注为 ${nextGrade} 级`);
    } catch (err) {
      patchLocalDeal({ ...deal, priorityGrade: prevGrade });
      setBannerError(err instanceof Error ? err.message : '更新分级标注失败');
    } finally {
      setMarkBusy(false);
    }
  }

  function startEditProperties() {
    if (!canWrite) return;
    setPropDraft(draftFromDeal(deal));
    setEditingProps(true);
    setPropError(null);
    setPropConflict(false);
  }

  async function handleSaveProperties(event: React.FormEvent) {
    event.preventDefault();
    if (!canWrite || propSaving) return;
    setPropSaving(true);
    setPropError(null);
    setPropConflict(false);
    const prevDeal = deal;
    try {
      const payload: Parameters<typeof updateDeal>[0] = {
        dealId: deal.id,
        version: deal.version,
        nextAction: propDraft.nextAction.trim() || null,
        nextActionDueAt: propDraft.nextActionDueAt
          ? new Date(propDraft.nextActionDueAt).toISOString()
          : null,
      };
      if (!closed) {
        payload.expectedEndDate = propDraft.expectedEndDate
          ? new Date(propDraft.expectedEndDate).toISOString()
          : null;
      }
      const res = await updateDeal(payload);
      patchLocalDeal(res.deal);
      setPropDraft(draftFromDeal(res.deal));
      setEditingProps(false);
      setBannerNotice('商机核心属性已保存');
      setReloadTick(t => t + 1);
    } catch (err) {
      patchLocalDeal(prevDeal);
      if (err instanceof CrmApiError && (err.status === 409 || err.code === 'VERSION_CONFLICT')) {
        // Keep the user's draft intact and prompt to refresh!
        setPropConflict(true);
        setPropError('该商机已被他人更新（409 版本冲突），当前草稿已保留，请刷新最新数据后再提交。');
      } else {
        setPropDraft(draftFromDeal(prevDeal));
        setPropError(err instanceof Error ? err.message : '保存属性失败，已回滚');
      }
    } finally {
      setPropSaving(false);
    }
  }

  async function handleRefreshAfterConflict() {
    setPropConflict(false);
    setPropError(null);
    const targetDealId = deal.id;
    try {
      const latest = await fetchDealDetail(targetDealId);
      if (activeDealIdRef.current !== targetDealId) return;
      setDetail(latest);
      setItemRows(itemsToEditableRows(latest.items));
      onDealMutated(latest.deal);
      setBannerNotice('已同步最新版本，您可以直接提交已保留的草稿。');
    } catch (err) {
      if (activeDealIdRef.current !== targetDealId) return;
      setPropError(err instanceof Error ? err.message : '刷新最新数据失败');
    }
  }

  async function handleStepperSelect(stepId: string) {
    const targetStage = stepId as DealStage;
    if (effectiveReadOnly || !canStage || closed || stageBusy || targetStage === deal.stage) return;

    // Pre-quote validation: entering quote/negotiation/won requires product items & positive amount
    if (
      PRICED_STAGES.includes(targetStage) &&
      (currentDetail.items.length === 0 || Number(deal.amount) <= 0)
    ) {
      setBannerError(
        `进入「${DEAL_STAGE_LABELS[targetStage]}」前请先在报价明细中补充产品型号与有效金额`,
      );
      setActiveTab('items');
      return;
    }

    if (targetStage === 'won' || targetStage === 'lost') {
      onRequestStageChange(deal, targetStage);
      return;
    }

    const startedAt = Date.now();
    const prevDeal = deal;
    const nextProb = metadata.settings.stageProbabilities[targetStage] ?? deal.probability;
    const nextWeighted = Math.round(((Number(deal.amount) || 0) * nextProb) / 100);
    setStageBusy(true);
    setBannerError(null);
    setBannerNotice(null);
    patchLocalDeal({
      ...deal,
      stage: targetStage,
      probability: nextProb,
      weightedAmount: nextWeighted,
    });

    try {
      const res = await advanceDeal({
        dealId: deal.id,
        version: deal.version,
        toStage: targetStage,
      });
      const elapsedMs = Math.max(1, Date.now() - startedAt);
      patchLocalDeal(res.deal);
      setBannerNotice(`已流转至「${DEAL_STAGE_LABELS[targetStage]}」（耗时 ${elapsedMs}ms）`);
      setReloadTick(t => t + 1);
    } catch (err) {
      patchLocalDeal(prevDeal);
      if (err instanceof CrmApiError && err.code === 'DEAL_ITEMS_REQUIRED') {
        setActiveTab('items');
      }
      setBannerError(err instanceof Error ? err.message : '阶段流转失败，已回滚');
    } finally {
      setStageBusy(false);
    }
  }

  async function handleSubmitProgress(event: React.FormEvent) {
    event.preventDefault();
    if (!canWrite || progressBusy) return;
    const note = progressText.trim();
    if (!note) return;

    setProgressBusy(true);
    setProgressError(null);
    setProgressNotice(null);
    const eventKey = makeEventKey('deal_prog');
    const nowIso = new Date().toISOString();
    const optimistic: DealTimelineEntry = {
      eventKey,
      source: 'note',
      kind: 'note',
      dealId: deal.id,
      actorId: deal.ownerId,
      actorName: formatDealOwnerLabel(deal),
      at: nowIso,
      note,
    };
    setOptimisticNotes(prev => [optimistic, ...prev]);

    try {
      await addTimelineNote({ dealId: deal.id, eventKey, note });
      // Optionally update nextAction / nextActionDueAt without touching stage
      if (progressNextAction.trim() || progressNextDue) {
        const res = await updateDeal({
          dealId: deal.id,
          version: deal.version,
          nextAction: progressNextAction.trim() || deal.nextAction,
          nextActionDueAt: progressNextDue
            ? new Date(progressNextDue).toISOString()
            : deal.nextActionDueAt,
        });
        patchLocalDeal(res.deal);
      }
      setProgressText('');
      setProgressNextAction('');
      setProgressNextDue('');
      setProgressNotice('推进记录已记入时间轴');
      setReloadTick(t => t + 1);
    } catch (err) {
      setOptimisticNotes(prev => prev.filter(item => item.eventKey !== eventKey));
      setProgressError(err instanceof Error ? err.message : '记入时间轴失败，请重试');
    } finally {
      setProgressBusy(false);
    }
  }

  async function handleSubmitComment(payload: { content: string; mentions: string[] }) {
    if (!canWrite || commentBusy) return;
    const text = payload.content.trim();
    if (!text) return;
    setCommentBusy(true);
    setBannerError(null);
    const eventKey = makeEventKey('deal_cmt');
    const nowIso = new Date().toISOString();
    const optimistic: DealTimelineEntry = {
      eventKey,
      source: 'note',
      kind: 'note',
      dealId: deal.id,
      actorId: deal.ownerId,
      actorName: formatDealOwnerLabel(deal),
      at: nowIso,
      note: text,
    };
    setOptimisticNotes(prev => [optimistic, ...prev]);
    try {
      await addTimelineNote({ dealId: deal.id, eventKey, note: text });
      setCommentValue('');
      setCommentMentions([]);
      setBannerNotice('评论已发布');
      setReloadTick(t => t + 1);
    } catch (err) {
      setOptimisticNotes(prev => prev.filter(item => item.eventKey !== eventKey));
      setBannerError(err instanceof Error ? err.message : '发布评论失败');
    } finally {
      setCommentBusy(false);
    }
  }

  async function handleWithdrawComment(comment: CommentItem) {
    if (!canWrite) return;
    const entry = combinedTimeline.find(e => e.eventKey === comment.id);
    if (entry?.followupId) {
      try {
        await undoPartnerFollowup({ followupId: entry.followupId });
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : '撤回评论失败');
        return;
      }
    }
    setWithdrawnCommentIds(prev => {
      const next = new Set(prev);
      next.add(comment.id);
      return next;
    });
    setBannerNotice('已撤回该条评论');
  }

  async function handleSaveItems() {
    if (!canWrite || closed || savingItems) return;
    for (let i = 0; i < itemRows.length; i += 1) {
      const row = itemRows[i];
      if (!row.product.trim()) {
        setBannerError(`第 ${i + 1} 行请先选择或填写产品型号`);
        return;
      }
      if (row.isNonstandard && !row.spec.trim()) {
        setBannerError(`第 ${i + 1} 行非标产品必须补充规格说明`);
        return;
      }
    }
    setSavingItems(true);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const payloadItems: DealLineItemInput[] = itemRows.map(row => ({
        productLine: row.productLine || metadata.productLines[0] || deal.productLine,
        product: row.product.trim(),
        spec: row.spec.trim() || null,
        isNonstandard: row.isNonstandard,
        quantity: Number(row.quantity),
        unitPrice: row.unitPrice.trim(),
      }));
      const res = await setDealItems({
        dealId: deal.id,
        version: deal.version,
        items: payloadItems,
      });
      patchLocalDeal(res.deal);
      setBannerNotice('报价明细已保存，金额与加权额已同步刷新');
      setReloadTick(t => t + 1);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : '保存报价明细失败');
    } finally {
      setSavingItems(false);
    }
  }

  async function handleBackfillMilestones() {
    if (!canWrite || closed || backfillBusy) return;
    setBackfillBusy(true);
    setBannerError(null);
    try {
      const res = await updateDeal({
        dealId: deal.id,
        version: deal.version,
        name: deal.name,
      });
      patchLocalDeal(res.deal);
      setBannerNotice('已补建工业六步节点');
      setReloadTick(t => t + 1);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : '补建工业六步节点失败');
    } finally {
      setBackfillBusy(false);
    }
  }

  async function handleMilestoneUpdate(step: Milestone, nextDone: boolean, nextNote?: string | null) {
    if (!canWrite || closed || milestoneBusyKey) return;
    setMilestoneBusyKey(step.key);
    setBannerError(null);
    try {
      const res = await updateMilestone({
        dealId: deal.id,
        version: deal.version,
        key: step.key,
        done: nextDone,
        note: nextNote !== undefined ? nextNote : step.note,
      });
      patchLocalDeal(res.deal);
      setEditingMilestoneKey(null);
      setBannerNotice(`已更新工业六步「${step.label}」状态`);
      setReloadTick(t => t + 1);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : '更新工业六步节点失败');
    } finally {
      setMilestoneBusyKey(null);
    }
  }

  async function handleCreateBlocker(event: React.FormEvent) {
    event.preventDefault();
    if (!canBlocker || closed || blockerBusy) return;
    if (!blockerTitle.trim() || !blockerDept.trim() || !blockerAssignee.trim() || !blockerDue) {
      setBannerError('请填写卡点标题、目标部门、责任人编号与约定解决日期');
      return;
    }
    setBlockerBusy(true);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const res = await createBlocker({
        dealId: deal.id,
        title: blockerTitle.trim(),
        description: blockerDesc.trim() || null,
        targetDepartment: blockerDept.trim(),
        assigneeId: blockerAssignee.trim(),
        dueDate: new Date(blockerDue).toISOString(),
        priority: blockerPriority,
      });
      setBlockerFormOpen(false);
      setBlockerTitle('');
      setBlockerDesc('');
      setBlockerAssignee('');
      setBlockerDue('');
      if (res.notice?.status === 'deferred' && res.notice.deliverAt) {
        setBannerNotice(
          `卡点已创建，当前为静默时段（21:00–09:00），通知将于 ${formatDateTime(res.notice.deliverAt)}（09:05）送达`,
        );
      } else {
        setBannerNotice('跨部门卡点已创建并通知责任人');
      }
      setReloadTick(t => t + 1);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : '创建卡点失败');
    } finally {
      setBlockerBusy(false);
    }
  }

  async function handleResolveBlocker(blocker: DealBlocker) {
    if (!canResolveBlocker || resolveBusyId) return;
    if (!resolutionText.trim()) {
      setBannerError('请填写卡点解决结论');
      return;
    }
    setResolveBusyId(blocker.id);
    setBannerError(null);
    setBannerNotice(null);
    try {
      await resolveBlocker({
        blockerId: blocker.id,
        version: blocker.version,
        resolution: resolutionText.trim(),
      });
      setResolvingBlockerId(null);
      setResolutionText('');
      setBannerNotice(`卡点「${blocker.title}」已解决并回告`);
      setReloadTick(t => t + 1);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : '提交解决结论失败');
    } finally {
      setResolveBusyId(null);
    }
  }

  async function handleNudgeBlocker(blocker: DealBlocker) {
    if (!canNudge || blocker.status !== 'open' || !blocker.pastDue || nudgingId) return;
    setNudgingId(blocker.id);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const res = await nudgeBlocker({ blockerId: blocker.id });
      if (res.notice?.status === 'deferred' && res.notice.deliverAt) {
        setBannerNotice(
          `已记录催办，当前处于 21:00–09:00 静默时段，提醒将延至 ${formatDateTime(res.notice.deliverAt)}（09:05）发送`,
        );
      } else {
        setBannerNotice(`已向${blocker.assigneeName?.trim() || '责任人'}发送超期私催提醒`);
      }
      setReloadTick(t => t + 1);
    } catch (err) {
      if (err instanceof CrmApiError && (err.status === 429 || err.code === 'NUDGE_LIMIT')) {
        const retryAt = blocker.nudgedAt
          ? formatDateTime(new Date(Date.parse(blocker.nudgedAt) + DAY_MS).toISOString())
          : null;
        setBannerError(
          retryAt
            ? `24 小时内已催办过该卡点，请于 ${retryAt} 后再试`
            : '24 小时内已催办过该卡点，请 24 小时后再试',
        );
      } else {
        setBannerError(err instanceof Error ? err.message : '催办失败，请稍后重试');
      }
    } finally {
      setNudgingId(null);
    }
  }

  // Right column contact handlers
  function getValidRevealed(contact: ContactRecord): RevealContactResponse | undefined {
    const entry = revealedMap[contact.id];
    if (!entry || entry.version !== contact.version) return undefined;
    return entry;
  }

  function handleParseContactCard() {
    if (!pasteText.trim()) {
      setContactError('请先粘贴名片或联系人文本');
      return;
    }
    const parsed = parseContactCardText(pasteText);
    setContactDraft(prev => ({
      ...prev,
      name: parsed.name || prev.name,
      title: parsed.title || prev.title,
      decisionRole: parsed.decisionRole || prev.decisionRole,
      phone: parsed.phone || prev.phone,
      email: parsed.email || prev.email,
      imHandle: parsed.imHandle || prev.imHandle,
    }));
    setContactError(null);
    setContactNotice('已从名片文本预填联系人信息，请核对后确认关联');
  }

  async function handleAddAndLinkContact(event: React.FormEvent) {
    event.preventDefault();
    if (!canWrite || contactBusy) return;
    if (!contactDraft.name.trim()) {
      setContactError('请填写联系人姓名');
      return;
    }
    setContactBusy(true);
    setContactError(null);
    setContactNotice(null);
    try {
      const created = await createContact({
        accountId: deal.accountId,
        name: contactDraft.name.trim(),
        title: contactDraft.title.trim() || null,
        department: contactDraft.department.trim() || null,
        decisionRole: contactDraft.decisionRole,
        phone: contactDraft.phone.trim() || null,
        imHandle: contactDraft.imHandle.trim() || null,
        email: contactDraft.email.trim() || null,
      });
      const nextIds = [...new Set([...dedupedContacts.map(c => c.id), created.contact.id])];
      const res = await setDealContacts({
        dealId: deal.id,
        version: deal.version,
        contactIds: nextIds,
      });
      patchLocalDeal(res.deal);
      setContactAddOpen(false);
      setPasteText('');
      setContactDraft(EMPTY_CONTACT_DRAFT);
      setContactNotice(`已新增并关联联系人「${created.contact.name}」`);
      setReloadTick(t => t + 1);
    } catch (err) {
      setContactError(err instanceof Error ? err.message : '新增并关联联系人失败');
    } finally {
      setContactBusy(false);
    }
  }

  function startEditContact(contact: ContactRecord) {
    setEditingContactId(contact.id);
    setEditContactDraft({
      name: contact.name,
      title: contact.title ?? '',
      department: contact.department ?? '',
      decisionRole: contact.decisionRole,
      phone: '',
      imHandle: '',
      email: '',
    });
    setContactError(null);
    setContactNotice(null);
  }

  async function handleUpdateContact(contact: ContactRecord) {
    if (!canWrite || contactActionBusyId) return;
    if (!editContactDraft.name.trim()) {
      setContactError('联系人姓名不能为空');
      return;
    }
    setContactActionBusyId(contact.id);
    setContactError(null);
    setContactNotice(null);
    try {
      await updateContact({
        contactId: contact.id,
        version: contact.version,
        name: editContactDraft.name.trim(),
        title: editContactDraft.title.trim() || null,
        department: editContactDraft.department.trim() || null,
        decisionRole: editContactDraft.decisionRole,
        ...(editContactDraft.phone.trim() ? { phone: editContactDraft.phone.trim() } : {}),
        ...(editContactDraft.imHandle.trim() ? { imHandle: editContactDraft.imHandle.trim() } : {}),
        ...(editContactDraft.email.trim() ? { email: editContactDraft.email.trim() } : {}),
      });
      setRevealedMap(prev => {
        if (!(contact.id in prev)) return prev;
        const next = { ...prev };
        delete next[contact.id];
        return next;
      });
      setEditingContactId(null);
      setContactNotice(`已更新联系人「${editContactDraft.name.trim()}」`);
      setReloadTick(t => t + 1);
    } catch (err) {
      setContactError(err instanceof Error ? err.message : '更新联系人失败');
    } finally {
      setContactActionBusyId(null);
    }
  }

  async function handleToggleDeparted(contact: ContactRecord) {
    if (!canWrite || contactActionBusyId) return;
    setContactActionBusyId(contact.id);
    setContactError(null);
    setContactNotice(null);
    try {
      await updateContact({
        contactId: contact.id,
        version: contact.version,
        isDeparted: !contact.isDeparted,
      });
      setContactNotice(
        contact.isDeparted
          ? `已恢复联系人「${contact.name}」在职状态`
          : `已将联系人「${contact.name}」标记为离职（保留历史记录）`,
      );
      setReloadTick(t => t + 1);
    } catch (err) {
      setContactError(err instanceof Error ? err.message : '更新离职状态失败');
    } finally {
      setContactActionBusyId(null);
    }
  }

  async function handleRevealContact(contact: ContactRecord) {
    if (effectiveReadOnly || revealingId) return;
    const reqDealId = dealId;
    setRevealingId(contact.id);
    setContactError(null);
    setContactNotice(null);
    try {
      const result = await revealContact(contact.id);
      if (activeDealIdRef.current !== reqDealId || readOnlyRef.current) return;
      setRevealedMap(prev => ({ ...prev, [contact.id]: { ...result, version: contact.version } }));
      setContactNotice(`已核权记入审计并显示「${contact.name}」明文联系方式`);
    } catch (err) {
      if (activeDealIdRef.current !== reqDealId || readOnlyRef.current) return;
      setContactError(err instanceof Error ? err.message : '核权查看明文失败');
    } finally {
      setRevealingId(null);
    }
  }

  async function handleCopyContact(contact: ContactRecord) {
    if (effectiveReadOnly || copyingId) return;
    const reqDealId = dealId;
    setCopyingId(contact.id);
    setContactError(null);
    setContactNotice(null);
    try {
      const audited = await revealContact(contact.id);
      if (activeDealIdRef.current !== reqDealId || readOnlyRef.current) return;
      const parts = [
        contact.name,
        contact.title || '',
        audited.phone ?? '',
        audited.imHandle ?? '',
        audited.email ?? '',
      ].filter(Boolean);
      const text = parts.join(' / ');
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setContactNotice(`已核权记入审计并复制「${contact.name}」联系方式`);
    } catch (err) {
      if (activeDealIdRef.current !== reqDealId || readOnlyRef.current) return;
      setContactError(err instanceof Error ? err.message : '复制联系方式失败，请确认权限');
    } finally {
      setCopyingId(null);
    }
  }

  // Build Left Column: miniMetrics, quickActions, properties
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
      value: formatDealMoney(displayedWeightedAmount),
      tone: 'ok',
      tabular: true,
    },
  ];

  const quickActionItems: RecordQuickActionItem[] = [
    {
      id: 'progress',
      label: '记进展',
      icon: <PenLine size={15} aria-hidden />,
      disabled: !canWrite,
      onClick: () => {
        progressInputRef.current?.focus();
        progressInputRef.current?.scrollIntoView?.({ block: 'nearest' });
      },
    },
    {
      id: 'add-contact',
      label: '加联系人',
      icon: <UserPlus size={15} aria-hidden />,
      disabled: !canWrite,
      onClick: () => {
        setRightCollapsed(false);
        setContactAddOpen(true);
        setTimeout(() => contactNameInputRef.current?.focus(), 0);
      },
    },
    {
      id: 'add-blocker',
      label: '挂卡点',
      icon: <Flag size={15} aria-hidden />,
      disabled: !canBlocker || closed,
      onClick: () => {
        setActiveTab('blockers');
        setBlockerFormOpen(true);
        setTimeout(() => blockerTitleInputRef.current?.focus(), 0);
      },
    },
  ];

  const corePropertyItems: RecordPropertyItem[] = [
    {
      id: 'owner',
      label: '负责人',
      value: formatDealOwnerLabel(deal),
    },
    {
      id: 'productLine',
      label: '产品线',
      value: formatProductLineLabel(deal.productLine),
    },
    ...(deal.expectedEndDate
      ? [
          {
            id: 'expectedEndDate',
            label: '预计结单日',
            value: formatShortDate(deal.expectedEndDate),
            tabular: true,
            editable: canWrite && !closed,
            onEdit: canWrite && !closed ? startEditProperties : undefined,
            editLabel: '编辑预计结单日',
          },
        ]
      : []),
    ...(deal.nextAction
      ? [
          {
            id: 'nextAction',
            label: '下一步',
            value: deal.nextActionDueAt
              ? `${deal.nextAction}（截止 ${formatShortDate(deal.nextActionDueAt)}）`
              : deal.nextAction,
            editable: canWrite,
            onEdit: canWrite ? startEditProperties : undefined,
            editLabel: '编辑下一步及期限',
          },
        ]
      : deal.nextActionDueAt
        ? [
            {
              id: 'nextActionDueAt',
              label: '下一步期限',
              value: formatShortDate(deal.nextActionDueAt),
              tabular: true,
              editable: canWrite,
              onEdit: canWrite ? startEditProperties : undefined,
              editLabel: '编辑下一步及期限',
            },
          ]
        : []),
  ];

  // Build Center Top: RecordDetailStepper (6 stages)
  const currentStageIndex = DEAL_STAGES.findIndex(s => s.key === deal.stage);
  const currentWorkdays = deal.health?.stageWorkdays ?? countWorkdaysBetween(deal.stageEnteredAt, new Date());
  const stepperSteps: RecordDetailStep[] = DEAL_STAGES.map((stage, idx) => {
    let status: RecordDetailStepStatus = 'upcoming';
    if (deal.stage === 'lost') {
      status = stage.key === 'lost' ? 'blocked' : idx < OPEN_STAGES.length ? 'completed' : 'upcoming';
    } else if (deal.stage === 'won') {
      status = stage.key === 'won' ? 'completed' : stage.key === 'lost' ? 'upcoming' : 'completed';
    } else if (idx < currentStageIndex) {
      status = 'completed';
    } else if (idx === currentStageIndex) {
      status = 'current';
    }
    const meta =
      stage.key === deal.stage
        ? closed
          ? '已结案'
          : `停留 ${currentWorkdays} 天`
        : status === 'completed'
          ? '已完成'
          : `${metadata.settings.stageProbabilities[stage.key]}%`;
    return {
      id: stage.key,
      label: stage.label,
      meta,
      status,
    };
  });

  // Build Center Top: RecordFocusBanner (only when risk exists)
  const focusBannerNode = riskBanner ? (
    <RecordFocusBanner
      tone={riskBanner.tone}
      icon={
        riskBanner.actionKind === 'blocker' ? (
          <AlertTriangle size={15} aria-hidden />
        ) : (
          <Clock size={15} aria-hidden />
        )
      }
      title={riskBanner.title}
      description={riskBanner.description}
      actionLabel={
        riskBanner.actionKind === 'blocker'
          ? riskBanner.actionLabel
          : canWrite
            ? riskBanner.actionLabel
            : undefined
      }
      onAction={
        riskBanner.actionKind === 'blocker'
          ? () => {
              setActiveTab('blockers');
              if (riskBanner.blockerId) setHighlightedBlockerId(riskBanner.blockerId);
            }
          : canWrite
            ? () => {
                if (riskBanner.actionKind === 'progress') {
                  progressInputRef.current?.focus();
                  progressInputRef.current?.scrollIntoView?.({ block: 'nearest' });
                } else {
                  startEditProperties();
                  setTimeout(() => expectedEndInputRef.current?.focus(), 0);
                }
              }
            : undefined
      }
    />
  ) : undefined;

  // Build Center Composer: Progress entry (sole solid primary button on screen)
  const composerNode = canWrite ? (
    <form
      className="sw-crm-followup-box"
      data-slot="deal-progress-composer"
      onSubmit={handleSubmitProgress}
    >
      <Textarea
        ref={progressInputRef}
        rows={2}
        aria-label="录入推进记录"
        placeholder="记录本次客户沟通进展、决策反馈或下一步推进要点…"
        value={progressText}
        disabled={progressBusy}
        onChange={e => setProgressText(e.target.value)}
      />
      <div className="sw-crm-deal-two-col">
        <Input
          aria-label="推进下次行动"
          placeholder="下次行动（选填，不改阶段）"
          value={progressNextAction}
          disabled={progressBusy}
          onChange={e => setProgressNextAction(e.target.value)}
        />
        <Input
          aria-label="推进下次行动期限"
          type="date"
          value={progressNextDue}
          disabled={progressBusy}
          onChange={e => setProgressNextDue(e.target.value)}
        />
      </div>
      {progressError && (
        <Alert variant="destructive" role="alert">
          {progressError}
        </Alert>
      )}
      {progressNotice && <Alert role="status">{progressNotice}</Alert>}
      <div className="sw-crm-followup-footer">
        <span className="sw-crm-cell-sub">仅记录推进动态，不会自动变更商机阶段</span>
        <Button
          type="submit"
          variant="default"
          size="sm"
          disabled={progressBusy || progressText.trim().length === 0}
        >
          {progressBusy ? '提交中…' : '记入时间轴'}
        </Button>
      </div>
    </form>
  ) : undefined;

  // Build Center 3 Tabs: 时间轴 / 报价明细 / 跨部门卡点
  const tabs: RecordDetailTab[] = [
    {
      id: 'timeline',
      label: '时间轴',
      count: timelineItems.length,
      content: (
        <div className="sw-crm-stack" data-slot="deal-timeline-tab">
          {timelineItems.length === 0 ? (
            <p className="sw-rc-rel-empty-text">暂无客户与商机动态</p>
          ) : (
            <TimelineList
              items={timelineItems}
              label="商机共享时间轴"
              className="sw-crm-deal-timeline"
            />
          )}

          <section className="sw-crm-drawer-section" aria-label="协作评论">
            <CommentThread
              comments={comments}
              showFilter={false}
              confirmDelete={false}
              onDelete={
                canWrite
                  ? comment => {
                      void handleWithdrawComment(comment);
                    }
                  : undefined
              }
              labels={{ delete: '撤回' }}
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
          </section>
        </div>
      ),
    },
    {
      id: 'items',
      label: '报价明细',
      count: itemRows.length,
      content: (
        <div className="sw-crm-stack" data-slot="deal-quote-tab">
          {closed && (
            <div className="sw-crm-readonly-banner sw-crm-closed-lock" data-slot="deal-closed-lock">
              <div className="sw-crm-inline-row">
                <Lock size={14} aria-hidden />
                <span>
                  已结案锁定（{DEAL_STAGE_LABELS[deal.stage]} · 原因：{deal.winLossReason || '无'}
                  {deal.contractAmount != null ? ` · 签约额 ${formatDealMoney(deal.contractAmount)}` : ''}
                  {deal.orderNo ? (
                    <>
                      {' · 订单号 '}
                      <code translate="no" className="sw-crm-mono-code">
                        {deal.orderNo}
                      </code>
                    </>
                  ) : null}
                  ）
                </span>
              </div>
              {canReopen && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onRequestReopen(deal)}
                >
                  <RotateCcw size={13} aria-hidden />
                  <span>特批重启</span>
                </Button>
              )}
            </div>
          )}

          <section className="sw-crm-drawer-section" aria-label="报价与产品明细">
            <div className="sw-crm-drawer-heading">
              <div className="sw-crm-inline-row">
                <span>
                  产品明细汇总{' '}
                  <strong className="sw-crm-num">{formatDealMoney(computedItemsTotal)}</strong>
                </span>
                <Badge variant="secondary">{CONTROL_LEVEL_LABELS[liveItemsControlLevel]}</Badge>
              </div>
              {canWrite && !closed && (
                <div className="sw-crm-inline-row">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setItemRows(prev => [
                        ...prev,
                        {
                          localId: `new-${Date.now()}-${prev.length}`,
                          productLine: metadata.productLines[0] ?? deal.productLine,
                          product: '',
                          spec: '',
                          isNonstandard: false,
                          quantity: '1',
                          unitPrice: '0',
                        },
                      ])
                    }
                  >
                    <Plus size={13} aria-hidden />
                    <span>添加产品</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={savingItems}
                    onClick={() => void handleSaveItems()}
                  >
                    {savingItems ? '保存中…' : '保存明细'}
                  </Button>
                </div>
              )}
            </div>

            {itemRows.length === 0 ? (
              <p className="sw-crm-cell-sub">
                暂无报价产品明细（进入报价阶段前须至少补充 1 项产品型号与有效金额）
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>产品主档与规格</TableHead>
                    <TableHead>数量 × 单价</TableHead>
                    <TableHead>行小计</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {itemRows.map((row, idx) => {
                    const sub = (Number(row.quantity) || 0) * (Number(row.unitPrice) || 0);
                    const catalogForLine = READONLY_PRODUCT_CATALOG.filter(
                      p => p.productLine === row.productLine,
                    );
                    const matchedCatalog = catalogForLine.find(p => p.name === row.product);
                    const catalogOptions = [
                      ...catalogForLine.map(p => ({
                        value: p.name,
                        label: `${p.code} · ${p.name}`,
                      })),
                      { value: CUSTOM_PRODUCT_VALUE, label: '非标 / 自定义型号' },
                    ];

                    return (
                      <TableRow key={row.localId}>
                        <TableCell>
                          <div className="sw-crm-stack">
                            <div className="sw-crm-deal-two-col">
                              <Select
                                label={`第${idx + 1}行产品线`}
                                value={row.productLine}
                                onValueChange={val =>
                                  setItemRows(prev =>
                                    prev.map(r =>
                                      r.localId === row.localId ? { ...r, productLine: val } : r,
                                    ),
                                  )
                                }
                                options={lineOptions}
                                disabled={!canWrite || closed}
                              />
                              <Select
                                label={`第${idx + 1}行产品主档`}
                                value={matchedCatalog ? matchedCatalog.name : CUSTOM_PRODUCT_VALUE}
                                onValueChange={val => {
                                  if (val === CUSTOM_PRODUCT_VALUE) {
                                    setItemRows(prev =>
                                      prev.map(r =>
                                        r.localId === row.localId ? { ...r, isNonstandard: true } : r,
                                      ),
                                    );
                                  } else {
                                    const picked = catalogForLine.find(p => p.name === val);
                                    setItemRows(prev =>
                                      prev.map(r =>
                                        r.localId === row.localId
                                          ? {
                                              ...r,
                                              product: val,
                                              isNonstandard: false,
                                              unitPrice:
                                                picked && Number(r.unitPrice) === 0
                                                  ? String(picked.defaultPrice)
                                                  : r.unitPrice,
                                            }
                                          : r,
                                      ),
                                    );
                                  }
                                }}
                                options={catalogOptions}
                                disabled={!canWrite || closed}
                              />
                            </div>
                            <div className="sw-crm-deal-two-col">
                              <Input
                                aria-label={`第${idx + 1}行产品名称`}
                                value={row.product}
                                placeholder="产品名称 / 型号"
                                disabled={!canWrite || closed}
                                onChange={e =>
                                  setItemRows(prev =>
                                    prev.map(r =>
                                      r.localId === row.localId ? { ...r, product: e.target.value } : r,
                                    ),
                                  )
                                }
                              />
                              <Input
                                aria-label={`第${idx + 1}行规格说明`}
                                value={row.spec}
                                placeholder={row.isNonstandard ? '非标必填规格说明' : '规格说明（选填）'}
                                disabled={!canWrite || closed}
                                onChange={e =>
                                  setItemRows(prev =>
                                    prev.map(r =>
                                      r.localId === row.localId ? { ...r, spec: e.target.value } : r,
                                    ),
                                  )
                                }
                              />
                            </div>
                            <label className="sw-crm-checkbox-inline">
                              <Checkbox
                                checked={row.isNonstandard}
                                disabled={!canWrite || closed}
                                onCheckedChange={checked =>
                                  setItemRows(prev =>
                                    prev.map(r =>
                                      r.localId === row.localId
                                        ? { ...r, isNonstandard: checked === true }
                                        : r,
                                    ),
                                  )
                                }
                              />
                              <span>非标定制（须补规格说明）</span>
                            </label>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="sw-crm-deal-two-col">
                            <Input
                              aria-label={`第${idx + 1}行数量`}
                              type="number"
                              min={1}
                              value={row.quantity}
                              disabled={!canWrite || closed}
                              onChange={e =>
                                setItemRows(prev =>
                                  prev.map(r =>
                                    r.localId === row.localId ? { ...r, quantity: e.target.value } : r,
                                  ),
                                )
                              }
                            />
                            <Input
                              aria-label={`第${idx + 1}行单价`}
                              type="number"
                              min={0}
                              step="0.01"
                              value={row.unitPrice}
                              disabled={!canWrite || closed}
                              onChange={e =>
                                setItemRows(prev =>
                                  prev.map(r =>
                                    r.localId === row.localId ? { ...r, unitPrice: e.target.value } : r,
                                  ),
                                )
                              }
                            />
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="sw-crm-inline-row">
                            <span className="sw-crm-num">{formatDealMoney(sub)}</span>
                            {canWrite && !closed && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setItemRows(prev => prev.filter(r => r.localId !== row.localId))
                                }
                              >
                                移除
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </section>

          {/* 工业六步：仅 >30 万自动启用，30 万整免填，降额保留历史 */}
          <section
            className="sw-crm-drawer-section"
            data-slot="deal-industrial-playbook"
            aria-label="工业六步推进"
          >
            <div className="sw-crm-drawer-heading">
              <div className="sw-crm-inline-row">
                <span>工业六步推进</span>
                <Badge variant="secondary">
                  {largeDeal
                    ? `大于 ${thresholdWan} 万自动启用`
                    : showMilestonesTrack
                      ? '已降额 · 保留历史节点'
                      : `≤ ${thresholdWan} 万免填`}
                </Badge>
              </div>
              {missingMilestones && canWrite && !closed && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={backfillBusy}
                  onClick={() => void handleBackfillMilestones()}
                >
                  {backfillBusy ? '补建中…' : '补建工业六步'}
                </Button>
              )}
            </div>

            {!showMilestonesTrack ? (
              <p className="sw-crm-cell-sub">
                {largeDeal
                  ? `金额已超过 ${thresholdWan} 万，可点击「补建工业六步」自动生成资料/内线/市场/技术/高层/成单六步节点。`
                  : `当前金额 ≤ ${thresholdWan} 万，免填工业六步推进节点。`}
              </p>
            ) : (
              <ol className="sw-crm-industrial-rail" aria-label="工业六步无框连线">
                {deal.milestones.map((step, idx) => {
                  const isEditingNote = editingMilestoneKey === step.key;
                  const stepDisabled = !canWrite || closed || milestoneBusyKey === step.key;
                  return (
                    <li
                      key={step.key}
                      className="sw-crm-industrial-step"
                      data-done={step.done ? 'true' : 'false'}
                      data-step-key={step.key}
                    >
                      <div className="sw-crm-industrial-step-head">
                        <span className="sw-crm-industrial-dot sw-crm-num" aria-hidden="true">
                          {idx + 1}
                        </span>
                        <strong className="sw-crm-industrial-label">{step.label}</strong>
                        <InlineStatusSelect<'pending' | 'done'>
                          label={`工业六步 ${step.label} 状态`}
                          value={step.done ? 'done' : 'pending'}
                          options={MILESTONE_STATUS_OPTIONS}
                          readOnly={stepDisabled}
                          onValueChange={val => void handleMilestoneUpdate(step, val === 'done')}
                        />
                        {step.doneAt && (
                          <span className="sw-crm-cell-sub sw-crm-num">
                            {formatShortDate(step.doneAt)}
                          </span>
                        )}
                        {canWrite && !closed && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              if (isEditingNote) {
                                setEditingMilestoneKey(null);
                              } else {
                                setEditingMilestoneKey(step.key);
                                setMilestoneNoteDraft(step.note ?? '');
                              }
                            }}
                          >
                            {isEditingNote ? '收起' : '备注'}
                          </Button>
                        )}
                      </div>
                      {step.note && !isEditingNote && (
                        <p className="sw-crm-cell-sub sw-crm-industrial-note">{step.note}</p>
                      )}
                      {isEditingNote && canWrite && !closed && (
                        <div className="sw-crm-inline-row sw-crm-industrial-note-edit">
                          <Input
                            aria-label={`${step.label}节点备注`}
                            value={milestoneNoteDraft}
                            onChange={e => setMilestoneNoteDraft(e.target.value)}
                            placeholder="填写关键结论或推进说明"
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={milestoneBusyKey === step.key}
                            onClick={() =>
                              void handleMilestoneUpdate(
                                step,
                                step.done,
                                milestoneNoteDraft.trim() || null,
                              )
                            }
                          >
                            保存
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      ),
    },
    {
      id: 'blockers',
      label: '跨部门卡点',
      count: dedupedBlockers.length,
      content: (
        <div className="sw-crm-stack" data-slot="deal-blockers-tab">
          <div className="sw-crm-drawer-heading">
            <span>跨部门卡点闭环（活跃 {openBlockers.length} / 合计 {dedupedBlockers.length}）</span>
            {canBlocker && !closed && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setBlockerFormOpen(prev => !prev)}
              >
                {blockerFormOpen ? '收起表单' : '+ 发起卡点'}
              </Button>
            )}
          </div>

          {blockerFormOpen && canBlocker && !closed && (
            <form onSubmit={handleCreateBlocker} className="sw-crm-surface sw-crm-stack">
              <div className="sw-crm-deal-two-col">
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">卡点标题 *</span>
                  <Input
                    ref={blockerTitleInputRef}
                    aria-label="卡点标题"
                    value={blockerTitle}
                    onChange={e => setBlockerTitle(e.target.value)}
                    placeholder="如：声学定制探头结构评审"
                    disabled={blockerBusy}
                  />
                </label>
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">协同部门 *</span>
                  <Input
                    aria-label="协同部门"
                    value={blockerDept}
                    onChange={e => setBlockerDept(e.target.value)}
                    disabled={blockerBusy}
                  />
                </label>
              </div>
              <div className="sw-crm-create-grid">
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">责任人编号 *</span>
                  <Input
                    aria-label="处理人编号"
                    value={blockerAssignee}
                    onChange={e => setBlockerAssignee(e.target.value)}
                    placeholder="输入成员编号"
                    disabled={blockerBusy}
                  />
                </label>
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">约定解决日期 *</span>
                  <Input
                    aria-label="约定解决日期"
                    type="date"
                    value={blockerDue}
                    onChange={e => setBlockerDue(e.target.value)}
                    disabled={blockerBusy}
                  />
                </label>
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">优先级</span>
                  <Select
                    label="卡点优先级"
                    value={blockerPriority}
                    onValueChange={val => setBlockerPriority(val as BlockerPriority)}
                    options={BLOCKER_PRIORITY_OPTIONS}
                    disabled={blockerBusy}
                  />
                </label>
              </div>
              <label className="sw-crm-field">
                <span className="sw-crm-field-label">卡点说明</span>
                <Textarea
                  aria-label="卡点说明"
                  rows={2}
                  value={blockerDesc}
                  onChange={e => setBlockerDesc(e.target.value)}
                  disabled={blockerBusy}
                />
              </label>
              <div className="sw-crm-create-footer">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setBlockerFormOpen(false)}
                >
                  取消
                </Button>
                <Button type="submit" size="sm" variant="outline" disabled={blockerBusy}>
                  {blockerBusy ? '提交中…' : '提交卡点'}
                </Button>
              </div>
            </form>
          )}

          {dedupedBlockers.length === 0 ? (
            <p className="sw-rc-rel-empty-text">当前无跨部门卡点</p>
          ) : (
            <div className="sw-crm-contact-list">
              {dedupedBlockers.map(blocker => {
                const isHighlighted = highlightedBlockerId === blocker.id;
                const isResolving = resolvingBlockerId === blocker.id;
                return (
                  <div
                    key={blocker.id}
                    data-blocker-id={blocker.id}
                    data-highlighted={isHighlighted ? 'true' : undefined}
                    className="sw-crm-contact-card"
                  >
                    <div className="sw-crm-contact-head">
                      <div className="sw-crm-inline-row">
                        <strong>{blocker.title}</strong>
                        <StatusPill
                          tone={
                            blocker.status === 'resolved'
                              ? 'ok'
                              : blocker.pastDue
                                ? 'danger'
                                : 'warn'
                          }
                        >
                          {blocker.status === 'resolved'
                            ? '已解决'
                            : blocker.pastDue
                              ? '已超期'
                              : '处理中'}
                        </StatusPill>
                        <StatusPill tone={BLOCKER_PRIORITY_TONES[blocker.priority]}>
                          {BLOCKER_PRIORITY_LABELS[blocker.priority]}
                        </StatusPill>
                      </div>
                      <div className="sw-crm-inline-row">
                        {blocker.status === 'open' && blocker.pastDue && canNudge && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={nudgingId === blocker.id}
                            onClick={() => void handleNudgeBlocker(blocker)}
                          >
                            <Bell size={13} aria-hidden />
                            <span>{nudgingId === blocker.id ? '催办中…' : '私催'}</span>
                          </Button>
                        )}
                        {blocker.status === 'open' && canResolveBlocker && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              if (isResolving) {
                                setResolvingBlockerId(null);
                                setResolutionText('');
                              } else {
                                setResolvingBlockerId(blocker.id);
                                setResolutionText('');
                              }
                            }}
                          >
                            {isResolving ? '取消' : '填写结论解决'}
                          </Button>
                        )}
                      </div>
                    </div>
                    <span className="sw-crm-cell-sub sw-crm-num">
                      {blocker.targetDepartment} · {blocker.assigneeName?.trim() || '待指定'} · 约定{' '}
                      {formatShortDate(blocker.dueDate)}
                      {blocker.resolution ? ` · 解决结论：${blocker.resolution}` : ''}
                    </span>
                    {isResolving && canResolveBlocker && (
                      <div className="sw-crm-inline-field-form">
                        <Textarea
                          aria-label="卡点解决结论"
                          rows={2}
                          placeholder="请填写跨部门处理结论并回告商机负责人"
                          value={resolutionText}
                          onChange={e => setResolutionText(e.target.value)}
                          disabled={resolveBusyId === blocker.id}
                        />
                        <div className="sw-crm-create-footer">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={resolveBusyId === blocker.id}
                            onClick={() => void handleResolveBlocker(blocker)}
                          >
                            {resolveBusyId === blocker.id ? '提交中…' : '确认解决'}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ),
    },
  ];

  // Build Right Column (272px, collapsible): 1. 签约客户 (+ 代采终端), 2. 关联联系人, 3. 跨部门卡点
  const relatedAccountItems: RecordRelatedItem[] = [];
  if (deal.accountId) {
    relatedAccountItems.push({
      id: `sign-${deal.accountId}`,
      title: formatDealAccountLabel(deal),
      meta: '签约客户',
      status: <StatusPill tone="info">签约</StatusPill>,
      onClick: accountHref
        ? () => {
            if (onOpenAccount) onOpenAccount(accountHref);
            else window.location.assign(accountHref);
          }
        : undefined,
    });
  }
  if (terminalAccount && terminalAccount.id !== deal.accountId) {
    relatedAccountItems.push({
      id: `term-${terminalAccount.id}`,
      title: terminalAccount.masked ? '受限终端客户' : terminalAccount.name?.trim() || '代采终端',
      meta: '代采终端',
      status: <StatusPill tone="neutral">终端</StatusPill>,
      onClick: terminalHref
        ? () => {
            if (onOpenAccount) onOpenAccount(terminalHref);
            else window.location.assign(terminalHref);
          }
        : undefined,
    });
  }

  const relatedBlockerItems: RecordRelatedItem[] = dedupedBlockers.map(blocker => ({
    id: blocker.id,
    title: blocker.title,
    meta: `${blocker.targetDepartment} · 约定 ${formatShortDate(blocker.dueDate)}`,
    status: (
      <StatusPill
        tone={blocker.status === 'resolved' ? 'ok' : blocker.pastDue ? 'danger' : 'warn'}
      >
        {blocker.status === 'resolved' ? '已解决' : blocker.pastDue ? '已超期' : '处理中'}
      </StatusPill>
    ),
    onClick: () => {
      setActiveTab('blockers');
      setHighlightedBlockerId(blocker.id);
    },
  }));

  const rightRelatedNode = (
    <div className="sw-crm-stack" data-slot="deal-related-column">
      {/* 1. 签约客户与代采终端 */}
      <RecordRelatedGroup
        title="签约客户"
        count={relatedAccountItems.length}
        items={relatedAccountItems}
        emptyText="暂未绑定签约客户"
      />

      {/* 2. 关联联系人（单行防折行脱敏手机 + 逐次核权审计显隐/复制 + ··· 编辑/离职 + 原地新增） */}
      <section
        className="sw-rc-rel-group"
        data-slot="deal-related-contacts"
        aria-label="关联联系人"
      >
        <header className="sw-rc-rel-head">
          <div className="sw-rc-rel-title-wrap">
            <h4 className="sw-rc-rel-title">关联联系人</h4>
            <span className="sw-rc-rel-count">{dedupedContacts.length}</span>
          </div>
          {canWrite && (dedupedContacts.length > 0 || contactAddOpen) && (
            <button
              type="button"
              className="sw-rc-rel-head-action"
              aria-expanded={contactAddOpen}
              onClick={() => {
                setContactAddOpen(prev => !prev);
                setContactError(null);
              }}
            >
              <Plus size={12} aria-hidden="true" />
              <span>{contactAddOpen ? '收起' : '+ 添加联系人'}</span>
            </button>
          )}
        </header>

        {contactError && (
          <Alert variant="destructive" role="alert">
            {contactError}
          </Alert>
        )}
        {contactNotice && <Alert role="status">{contactNotice}</Alert>}

        {contactAddOpen && canWrite && (
          <form
            className="sw-crm-surface sw-crm-inline-create"
            data-slot="deal-contact-inline-form"
            onSubmit={handleAddAndLinkContact}
          >
            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor={`deal-contact-paste-${deal.id}`}>
                粘贴文本/名片预填
              </label>
              <div className="sw-crm-create-row2">
                <Textarea
                  id={`deal-contact-paste-${deal.id}`}
                  aria-label="粘贴名片文本"
                  rows={2}
                  placeholder="粘贴姓名、职位、手机、邮箱或微信"
                  value={pasteText}
                  disabled={contactBusy}
                  onChange={e => setPasteText(e.target.value)}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={contactBusy}
                  onClick={handleParseContactCard}
                >
                  解析
                </Button>
              </div>
            </div>
            <div className="sw-crm-stack">
              <Input
                ref={contactNameInputRef}
                aria-label="联系人姓名"
                placeholder="姓名 *"
                value={contactDraft.name}
                disabled={contactBusy}
                onChange={e => setContactDraft(prev => ({ ...prev, name: e.target.value }))}
              />
              <Input
                aria-label="联系人职位"
                placeholder="职位"
                value={contactDraft.title}
                disabled={contactBusy}
                onChange={e => setContactDraft(prev => ({ ...prev, title: e.target.value }))}
              />
              <Select
                label="决策角色"
                value={contactDraft.decisionRole}
                onValueChange={val =>
                  setContactDraft(prev => ({ ...prev, decisionRole: val as ContactDecision }))
                }
                options={DECISION_OPTIONS}
                disabled={contactBusy}
              />
              <Input
                aria-label="联系人手机"
                placeholder="手机号"
                value={contactDraft.phone}
                disabled={contactBusy}
                onChange={e => setContactDraft(prev => ({ ...prev, phone: e.target.value }))}
              />
              <Input
                aria-label="联系人邮箱"
                placeholder="邮箱"
                value={contactDraft.email}
                disabled={contactBusy}
                onChange={e => setContactDraft(prev => ({ ...prev, email: e.target.value }))}
              />
            </div>
            <div className="sw-crm-create-footer">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setContactAddOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" variant="outline" size="sm" disabled={contactBusy}>
                {contactBusy ? '保存中…' : '确认关联'}
              </Button>
            </div>
          </form>
        )}

        {dedupedContacts.length === 0 ? (
          canWrite ? (
            <button
              type="button"
              className="sw-rc-rel-empty-btn"
              onClick={() => {
                setContactAddOpen(true);
                setContactError(null);
              }}
            >
              <Plus size={13} aria-hidden="true" />
              <span>+ 添加联系人</span>
            </button>
          ) : (
            <p className="sw-rc-rel-empty-text">暂无关联联系人</p>
          )
        ) : (
          <div className="sw-crm-contact-list">
            {dedupedContacts.map(contact => {
              const revealed = getValidRevealed(contact);
              const isEditing = editingContactId === contact.id;
              const channels = [
                { label: '手机', value: revealed ? revealed.phone : contact.phoneMasked },
                { label: '微信', value: revealed ? revealed.imHandle : contact.imHandleMasked },
                { label: '邮箱', value: revealed ? revealed.email : contact.emailMasked },
              ].filter(ch => Boolean(ch.value));

              return (
                <div
                  key={contact.id}
                  className="sw-crm-contact-card"
                  data-departed={contact.isDeparted ? 'true' : 'false'}
                  data-contact-id={contact.id}
                >
                  <div className="sw-crm-contact-head">
                    <div className="sw-crm-inline-row">
                      <strong>{contact.name}</strong>
                      <StatusPill tone={contact.isDeparted ? 'quiet' : 'info'}>
                        {contact.isDeparted ? '已离职' : contact.decisionRole}
                      </StatusPill>
                    </div>
                    <div className="sw-crm-contact-actions">
                      {!effectiveReadOnly && channels.length > 0 && (
                        <>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={revealed ? '隐藏明文' : '查看明文'}
                            title={revealed ? '隐藏明文' : '查看明文（记入审计）'}
                            disabled={revealingId === contact.id}
                            onClick={() => {
                              if (revealed) {
                                setRevealedMap(prev => {
                                  const next = { ...prev };
                                  delete next[contact.id];
                                  return next;
                                });
                              } else {
                                void handleRevealContact(contact);
                              }
                            }}
                          >
                            {revealed ? (
                              <EyeOff size={14} aria-hidden />
                            ) : (
                              <Eye size={14} aria-hidden />
                            )}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label="复制"
                            title="复制联系方式（记入审计）"
                            disabled={copyingId === contact.id}
                            onClick={() => void handleCopyContact(contact)}
                          >
                            <Copy size={14} aria-hidden />
                          </Button>
                        </>
                      )}
                      {canWrite && (
                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger asChild data-slot="button">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`更多操作 ${contact.name}`}
                              disabled={contactActionBusyId === contact.id}
                            >
                              ···
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align="end"
                            aria-label={`联系人 ${contact.name} 更多操作`}
                          >
                            <DropdownMenuItem
                              onSelect={() =>
                                isEditing ? setEditingContactId(null) : startEditContact(contact)
                              }
                            >
                              {isEditing ? '取消编辑' : '编辑'}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant={contact.isDeparted ? 'default' : 'destructive'}
                              disabled={contactActionBusyId === contact.id}
                              onSelect={() => {
                                if (contact.isDeparted) {
                                  void handleToggleDeparted(contact);
                                } else {
                                  setPendingDepartContact(contact);
                                }
                              }}
                            >
                              {contact.isDeparted ? '恢复在职' : '标记离职'}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  </div>
                  {contact.title && <span className="sw-crm-cell-sub">{contact.title}</span>}
                  {channels.length > 0 && (
                    <dl className="sw-crm-contact-meta">
                      {channels.map(ch => (
                        <div key={ch.label}>
                          <dt>{ch.label}</dt>
                          <dd
                            className={
                              ch.label === '手机'
                                ? 'sw-crm-num sw-crm-nowrap sw-crm-contact-phone'
                                : 'sw-crm-num'
                            }
                          >
                            {ch.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {isEditing && canWrite && (
                    <div className="sw-crm-contact-edit" data-slot="deal-contact-edit-form">
                      <div className="sw-crm-stack">
                        <Input
                          aria-label="编辑联系人姓名"
                          value={editContactDraft.name}
                          onChange={e =>
                            setEditContactDraft(prev => ({ ...prev, name: e.target.value }))
                          }
                        />
                        <Input
                          aria-label="编辑联系人职位"
                          placeholder="职位"
                          value={editContactDraft.title}
                          onChange={e =>
                            setEditContactDraft(prev => ({ ...prev, title: e.target.value }))
                          }
                        />
                        <Select
                          label="编辑决策角色"
                          value={editContactDraft.decisionRole}
                          onValueChange={val =>
                            setEditContactDraft(prev => ({
                              ...prev,
                              decisionRole: val as ContactDecision,
                            }))
                          }
                          options={DECISION_OPTIONS}
                        />
                      </div>
                      <div className="sw-crm-create-footer">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setEditingContactId(null)}
                        >
                          取消
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={contactActionBusyId === contact.id}
                          onClick={() => void handleUpdateContact(contact)}
                        >
                          {contactActionBusyId === contact.id ? '保存中…' : '保存修改'}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. 跨部门卡点摘要（点击定位中栏卡点页签） */}
      <RecordRelatedGroup
        title="跨部门卡点"
        count={relatedBlockerItems.length}
        items={relatedBlockerItems}
        actionLabel={canBlocker && !closed ? '新建卡点' : undefined}
        onAction={
          canBlocker && !closed
            ? () => {
                setActiveTab('blockers');
                setBlockerFormOpen(true);
                setTimeout(() => blockerTitleInputRef.current?.focus(), 0);
              }
            : undefined
        }
        emptyActionLabel={canBlocker && !closed ? '+ 新建卡点' : undefined}
        onEmptyAction={
          canBlocker && !closed
            ? () => {
                setActiveTab('blockers');
                setBlockerFormOpen(true);
                setTimeout(() => blockerTitleInputRef.current?.focus(), 0);
              }
            : undefined
        }
        emptyText="暂无跨部门卡点"
      />
    </div>
  );

  return (
    <div
      className="sw-crm-full-detail-shell sw-crm-deal-cockpit"
      data-testid="deal-full-detail"
      data-slot="deal-full-detail-panel"
    >
      {bannerError && (
        <Alert variant="destructive" role="alert">
          {bannerError}
        </Alert>
      )}
      {bannerNotice && <Alert role="status">{bannerNotice}</Alert>}

      <RecordDetailLayout
        code={deal.dealCode}
        copyableCode
        title={deal.name}
        subtitle={
          <div className="sw-crm-deal-subtitle">
            <span>
              签约客户：
              {accountHref ? (
                <a
                  href={accountHref}
                  className="sw-crm-name-link sw-crm-parent-link"
                  onClick={event => navigateToAccount(event, accountHref)}
                >
                  {formatDealAccountLabel(deal)}
                </a>
              ) : (
                formatDealAccountLabel(deal)
              )}
            </span>
            {terminalAccount && (
              <span>
                代采终端：
                {terminalHref ? (
                  <a
                    href={terminalHref}
                    className="sw-crm-name-link sw-crm-parent-link"
                    onClick={event => navigateToAccount(event, terminalHref)}
                  >
                    {terminalAccount.name?.trim() || '代采终端'}
                  </a>
                ) : (
                  '受限终端客户'
                )}
              </span>
            )}
            <span>负责人：{formatDealOwnerLabel(deal)}</span>
          </div>
        }
        status={
          <div className="sw-crm-cockpit-badges">
            {!effectiveReadOnly && (
              <button
                type="button"
                className="sw-crm-star-btn"
                aria-label={deal.starred ? '取消个人标星' : '个人标星'}
                aria-pressed={Boolean(deal.starred)}
                disabled={starBusy}
                onClick={() => void handleToggleStar()}
              >
                <Star size={14} fill={deal.starred ? 'currentColor' : 'none'} aria-hidden />
              </button>
            )}
            {canMark ? (
              <Button
                type="button"
                size="sm"
                variant={deal.isKeyDeal ? 'secondary' : 'outline'}
                aria-pressed={deal.isKeyDeal}
                disabled={markBusy}
                onClick={() => void handleToggleKeyDeal()}
              >
                <Flag size={12} aria-hidden />
                <span>{deal.isKeyDeal ? '团队重点' : '标为重点'}</span>
              </Button>
            ) : deal.isKeyDeal ? (
              <StatusPill tone="warn">团队重点</StatusPill>
            ) : null}
            {canMark ? (
              <InlineStatusSelect<PriorityGrade>
                label="重点等级标注"
                value={(deal.priorityGrade ?? 'B') as PriorityGrade}
                options={PRIORITY_GRADE_OPTIONS}
                readOnly={markBusy}
                onValueChange={next => void handlePriorityGradeChange(next)}
              />
            ) : deal.priorityGrade ? (
              <Badge variant="secondary">{deal.priorityGrade} 级</Badge>
            ) : null}
          </div>
        }
        actions={
          !effectiveReadOnly ? (
            <div className="sw-crm-quick-actions-wrap">
              <RecordQuickActions items={quickActionItems} />
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="sw-rc-quick-btn"
                    data-slot="record-quick-action"
                    aria-label="更多"
                    title="更多操作"
                  >
                    <span className="sw-rc-quick-circle" aria-hidden="true">
                      <MoreHorizontal size={15} />
                    </span>
                    <span className="sw-rc-quick-label">更多</span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" aria-label="更多商机操作">
                  {canWrite && (
                    <DropdownMenuItem onSelect={startEditProperties}>
                      编辑核心属性
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => setActiveTab('items')}>
                    查看报价明细
                  </DropdownMenuItem>
                  {closed && canReopen && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => onRequestReopen(deal)}>
                        特批重启
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : undefined
        }
        miniMetrics={miniMetrics}
        onBack={onBack}
        backLabel="返回商机列表"
        properties={[
          {
            id: 'ai-score',
            title: 'AI 自动评分',
            content: (
              <div className="sw-crm-ai-factors-section" data-testid="deal-ai-factors">
                <WorkbenchHoverCard
                  trigger={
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
                  }
                >
                  <div className="sw-crm-stack">
                    <strong className="sw-crm-num">AI 评分依据：{deal.aiScore} 分（只读）</strong>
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
                  </div>
                </WorkbenchHoverCard>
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
            ),
          },
          {
            id: 'core-props',
            title: '核心属性',
            content: (
              <div className="sw-crm-stack" data-slot="deal-core-properties">
                {propError && (
                  <Alert variant="destructive" role="alert">
                    <div className="sw-crm-stack">
                      <span>{propError}</span>
                      {propConflict && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleRefreshAfterConflict()}
                        >
                          <RefreshCw size={12} aria-hidden />
                          <span>刷新最新数据</span>
                        </Button>
                      )}
                    </div>
                  </Alert>
                )}
                {editingProps && canWrite ? (
                  <form
                    className="sw-crm-stack"
                    data-slot="deal-props-edit-form"
                    onSubmit={handleSaveProperties}
                  >
                    <label className="sw-crm-field">
                      <span className="sw-crm-field-label">
                        预计结单日{closed ? '（已锁定）' : ''}
                      </span>
                      <Input
                        ref={expectedEndInputRef}
                        aria-label="编辑预计结单日"
                        type="date"
                        value={propDraft.expectedEndDate}
                        disabled={closed || propSaving}
                        onChange={e =>
                          setPropDraft(prev => ({ ...prev, expectedEndDate: e.target.value }))
                        }
                      />
                    </label>
                    <label className="sw-crm-field">
                      <span className="sw-crm-field-label">下一步</span>
                      <Input
                        aria-label="编辑下一步"
                        value={propDraft.nextAction}
                        placeholder="填写下一步推进动作"
                        disabled={propSaving}
                        onChange={e =>
                          setPropDraft(prev => ({ ...prev, nextAction: e.target.value }))
                        }
                      />
                    </label>
                    <label className="sw-crm-field">
                      <span className="sw-crm-field-label">下一步期限</span>
                      <Input
                        aria-label="编辑下一步期限"
                        type="date"
                        value={propDraft.nextActionDueAt}
                        disabled={propSaving}
                        onChange={e =>
                          setPropDraft(prev => ({ ...prev, nextActionDueAt: e.target.value }))
                        }
                      />
                    </label>
                    <div className="sw-crm-create-footer">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={propSaving}
                        onClick={() => {
                          setPropDraft(draftFromDeal(deal));
                          setEditingProps(false);
                          setPropError(null);
                          setPropConflict(false);
                        }}
                      >
                        取消
                      </Button>
                      <Button type="submit" variant="outline" size="sm" disabled={propSaving}>
                        {propSaving ? '保存中…' : '保存'}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <>
                    <RecordPropertyGroup items={corePropertyItems} />
                    {canWrite && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="sw-crm-inline-link-btn"
                        onClick={startEditProperties}
                      >
                        编辑属性
                      </Button>
                    )}
                  </>
                )}
              </div>
            ),
          },
        ]}
        lifecycleBar={
          <RecordDetailStepper
            aria-label="商机赢单阶段"
            steps={stepperSteps}
            currentStepId={deal.stage}
            readonly={effectiveReadOnly || !canStage || closed || stageBusy}
            onSelectStep={stepId => void handleStepperSelect(stepId)}
          />
        }
        focusBanner={focusBannerNode}
        composer={composerNode}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        rightTitle="关联记录"
        rightCollapsible
        rightCollapsed={rightCollapsed}
        onRightCollapsedChange={setRightCollapsed}
        alertCount={openBlockers.length}
        related={rightRelatedNode}
      />

      <ConfirmDangerDialog
        open={pendingDepartContact !== null}
        onOpenChange={next => {
          if (!next) setPendingDepartContact(null);
        }}
        title="确认标记联系人离职？"
        impactSummary={
          pendingDepartContact
            ? `将把联系人「${pendingDepartContact.name}」标记为已离职（置灰保留历史记录并记入审计日志），之后可随时恢复在职。`
            : ''
        }
        confirmLabel="确认标记离职"
        cancelLabel="取消"
        loading={Boolean(pendingDepartContact && contactActionBusyId === pendingDepartContact.id)}
        onConfirm={() => {
          const target = pendingDepartContact;
          if (!target) return;
          void handleToggleDeparted(target).finally(() => {
            setPendingDepartContact(null);
          });
        }}
      />
    </div>
  );
}
