import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  RecordDetailLayout,
  type RecordDetailTab,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  Input,
  Select,
  StatusPill,
  Textarea,
  WorkbenchError,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import {
  Briefcase,
  ChevronDown,
  Flag,
  MoreHorizontal,
  PenLine,
  Sparkles,
  Star,
} from 'lucide-react';
import { OWNERSHIP_TYPES, STALE_DAYS, type OwnershipType } from '../../shared/account-domain';
import { isClosed, type BlockerPriority, type DealStage } from '../../shared/deal-domain';
import {
  accountDetailPath,
  addTimelineNote,
  askAccountAi,
  batchTransferAccounts,
  createBlocker,
  createDeal,
  CrmApiError,
  fetchAccountDetail,
  fetchAccountTree,
  fetchContacts,
  fetchDealList,
  fetchDealTimeline,
  makeEventKey,
  mergeAccounts,
  previewMergeAccounts,
  undoPartnerFollowup,
  updateAccount,
  type AccountAiAskResponse,
  type AccountDetailResponse,
  type AccountRecord,
  type AccountTreeRoot,
  type ContactRecord,
  type DealRecord,
  type DealTimelineEntry,
  type MergePreviewResponse,
} from '../api';
import {
  accountHealth,
  ACCOUNT_STATUS_LABELS,
  ACCOUNT_STATUS_TONES,
  buildAccountEntityTree,
  buildAccountTimeline,
  formatAccountOwner,
  formatCurrencyAmount,
  formatPoolProtection,
  hasOpenDeals,
  ISOLATION_LABELS,
  MERGE_BLOCKER_LABELS,
  OWNERSHIP_LABELS,
  type AccountTimelineEntry,
} from '../account-helpers';
import { useAccountStars } from '../account-stars';
import { DEAL_STAGE_LABELS, formatDealMoney } from '../deal-helpers';
import { formatDateTime, formatProductLineLabel, formatShortDate, type PillTone } from '../lead-helpers';
import { ReturnToPoolDialog } from './ReturnToPoolDialog';
import { AccountContactsSection } from './AccountContactsSection';

const DAY_MS = 86_400_000;
const ACCOUNT_DETAIL_PATH_RE = /(\/crm\/accounts)\/([1-9]\d{0,18})\/?$/;

const MINI_STAGE_STEPS = ['初步', '需求', '方案', '样机', '商务'] as const;

function dealMiniStageIndex(stage: DealStage): number {
  switch (stage) {
    case 'discovery':
      return 1;
    case 'solution':
      return 2;
    case 'quote':
      return 3;
    case 'negotiation':
    case 'won':
      return 4;
    default:
      return 0;
  }
}

/** Returns a single concise risk/anomaly hint only when a real business risk exists; otherwise null. */
export function buildAccountRiskInsight(
  account: AccountRecord,
  contacts?: readonly ContactRecord[],
  now: Date = new Date(),
): string | null {
  if (account.status === 'merged') return null;
  if (account.status === 'inactive') {
    return hasOpenDeals(account) ? '客户已停用，但仍有在途商机待核实处理。' : null;
  }
  const days = Math.floor((now.getTime() - Date.parse(account.lastFollowAt ?? account.createdAt)) / DAY_MS);
  if (days >= STALE_DAYS) {
    return account.erpSummary.poolLocks.length
      ? `已 ${days} 天未跟进，建议尽快恢复关键人拜访。`
      : `已 ${days} 天未跟进且无成交保护，存在回流公海风险。`;
  }
  if (contacts && contacts.length > 0 && contacts.every(c => c.isDeparted)) {
    return '已登记联系人均已离职，建议尽快补充新对接人。';
  }
  if (account.isolation) {
    return `当前主体已启用${ISOLATION_LABELS[account.isolation]}，商机与协作需单独管控。`;
  }
  return null;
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

function AccountTimelineList({
  entries,
  label,
  writeDisabled,
  undoingId,
  onUndo,
}: {
  entries: readonly AccountTimelineEntry[];
  label: string;
  writeDisabled: boolean;
  undoingId: string | null;
  onUndo(followupId: string): void;
}) {
  if (entries.length === 0) {
    return <span className="sw-crm-cell-sub">暂无动态记录</span>;
  }
  return (
    <ol aria-label={label} data-slot="timeline-list" className="sw-rc-timeline">
      {entries.map(entry => (
        <li key={entry.id} data-status={entry.status}>
          <div className="sw-rc-event">
            {entry.role != null && <span className="sw-rc-tag">{entry.role}</span>}
            <strong>{entry.actor}</strong>
            <time dateTime={entry.dateTime} className="sw-crm-num">{entry.time}</time>
          </div>
          <div className="sw-rc-event-detail">
            <CollapsibleTimelineText text={entry.fullText} />
            {entry.canUndo && entry.followupId && !writeDisabled && (
              <div className="sw-crm-timeline-actions">
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="sw-crm-inline-link-btn"
                  disabled={undoingId === entry.followupId}
                  onClick={() => onUndo(entry.followupId!)}
                >
                  {undoingId === entry.followupId ? '撤回中…' : '30 分钟内撤回'}
                </Button>
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

const OWNERSHIP_OPTIONS = OWNERSHIP_TYPES.map(type => ({
  value: type,
  label: OWNERSHIP_LABELS[type],
}));

const STATUS_OPTIONS = [
  { value: 'active', label: '合作中' },
  { value: 'inactive', label: '已停用' },
];

const BLOCKER_PRIORITY_OPTIONS: Array<{ value: BlockerPriority; label: string }> = [
  { value: 'high', label: '高优' },
  { value: 'medium', label: '中优' },
  { value: 'low', label: '低优' },
];

type InlineFieldKey = 'status' | 'org' | 'ownershipType' | 'legalEntityName' | 'all';

interface EditDraft {
  name: string;
  legalEntityName: string;
  bgName: string;
  buName: string;
  ownershipType: OwnershipType;
  status: 'active' | 'inactive';
}

function draftFromAccount(account: AccountRecord): EditDraft {
  return {
    name: account.name,
    legalEntityName: account.legalEntityName,
    bgName: account.bgName ?? '',
    buName: account.buName ?? '',
    ownershipType: account.ownershipType,
    status: account.status === 'inactive' ? 'inactive' : 'active',
  };
}

export interface AccountFullDetailPanelProps {
  accountId: string;
  initialAccount: AccountRecord | null;
  readOnly: boolean;
  canEdit: boolean;
  canApprove?: boolean;
  onBack(): void;
  onOpenAccount?(accountId: string): void;
  onMutated(updated?: AccountRecord): void;
  onReturned?(): void;
}

export function AccountFullDetailPanel({
  accountId,
  initialAccount,
  readOnly,
  canEdit,
  canApprove = false,
  onBack,
  onOpenAccount,
  onMutated,
  onReturned,
}: AccountFullDetailPanelProps) {
  const [detail, setDetail] = useState<AccountDetailResponse | null>(null);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [deals, setDeals] = useState<DealRecord[]>([]);
  const [treeRoots, setTreeRoots] = useState<AccountTreeRoot[]>([]);
  const [serverTimeline, setServerTimeline] = useState<DealTimelineEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [activeEditField, setActiveEditField] = useState<InlineFieldKey | null>(null);
  const [draft, setDraft] = useState<EditDraft | null>(
    initialAccount ? draftFromAccount(initialAccount) : null,
  );
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);

  // Middle column state: AI summary + ask + quick follow-up + timeline tabs
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiReply, setAiReply] = useState<AccountAiAskResponse | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const [followText, setFollowText] = useState('');
  const [followBusy, setFollowBusy] = useState(false);
  const [followError, setFollowError] = useState<string | null>(null);
  const [followNotice, setFollowNotice] = useState<string | null>(null);
  const [optimisticNotes, setOptimisticNotes] = useState<DealTimelineEntry[]>([]);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('all');

  // Quick action dialogs
  const [returnId, setReturnId] = useState<string | null>(null);
  const [dealModalOpen, setDealModalOpen] = useState(false);
  const [dealName, setDealName] = useState('');
  const [dealAmount, setDealAmount] = useState('');
  const [dealNextAction, setDealNextAction] = useState('');
  const [dealBusy, setDealBusy] = useState(false);
  const [dealError, setDealError] = useState<string | null>(null);

  const [blockerModalOpen, setBlockerModalOpen] = useState(false);
  const [blockerDealId, setBlockerDealId] = useState('');
  const [blockerTitle, setBlockerTitle] = useState('');
  const [blockerDept, setBlockerDept] = useState('技术支持部');
  const [blockerAssignee, setBlockerAssignee] = useState('');
  const [blockerDue, setBlockerDue] = useState('');
  const [blockerPriority, setBlockerPriority] = useState<BlockerPriority>('medium');
  const [blockerBusy, setBlockerBusy] = useState(false);
  const [blockerError, setBlockerError] = useState<string | null>(null);

  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferOwnerId, setTransferOwnerId] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergePreview, setMergePreview] = useState<MergePreviewResponse | null>(null);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);

  const stars = useAccountStars();
  const seqRef = useRef(0);
  const followInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setDetail(null);
    setContacts([]);
    setDeals([]);
    setTreeRoots([]);
    setServerTimeline([]);
    setOptimisticNotes([]);
    setDraft(initialAccount?.id === accountId ? draftFromAccount(initialAccount) : null);
    setActiveEditField(null);
    setEditError(null);
    setEditNotice(null);
    setEvidenceOpen(false);
    setAiQuestion('');
    setAiReply(null);
    setAiError(null);
    setFollowText('');
    setFollowError(null);
    setFollowNotice(null);
    setReturnId(null);
    setDealModalOpen(false);
    setBlockerModalOpen(false);
    setTransferModalOpen(false);
    setMergeModalOpen(false);
    setMergePreview(null);
    setActiveTab('all');
  }, [accountId]);

  useEffect(() => {
    const seq = ++seqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    Promise.all([
      fetchAccountDetail(accountId, controller.signal),
      fetchContacts(accountId, controller.signal),
      fetchDealList({ accountId, pageSize: 20 }, controller.signal).catch(() => null),
      fetchAccountTree(accountId, controller.signal).catch(() => null),
      fetchDealTimeline({ accountId }, controller.signal).catch(() => null),
    ])
      .then(([detailResp, contactsResp, dealsResp, treeResp, timelineResp]) => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setDetail(detailResp);
        setContacts(contactsResp.items);
        setDeals(Array.isArray(dealsResp?.items) ? dealsResp.items : []);
        setTreeRoots(Array.isArray(treeResp?.roots) ? treeResp.roots : []);
        setServerTimeline(Array.isArray(timelineResp?.items) ? timelineResp.items : []);
        setDraft(draftFromAccount(detailResp.account));
        setLoading(false);
      })
      .catch(err => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setLoadError(err instanceof CrmApiError ? err.message : '加载客户全景档案失败');
        setLoading(false);
      });

    return () => controller.abort();
  }, [accountId, reloadTick]);

  const account = detail?.account ?? (initialAccount?.id === accountId ? initialAccount : null);
  const writeDisabled = readOnly || !canEdit || account?.status === 'merged';
  const openDeals = useMemo(() => deals.filter(d => !isClosed(d.stage)), [deals]);

  const combinedServerTimeline = useMemo(() => {
    if (!optimisticNotes.length) return serverTimeline;
    const keys = new Set(serverTimeline.map(item => item.eventKey));
    const pending = optimisticNotes.filter(item => !keys.has(item.eventKey));
    return [...pending, ...serverTimeline];
  }, [optimisticNotes, serverTimeline]);

  const timelineEntries = useMemo(
    () => (account ? buildAccountTimeline(account, detail, contacts, combinedServerTimeline) : []),
    [account, detail, contacts, combinedServerTimeline],
  );

  const entityTreeItems = useMemo(
    () => (account ? buildAccountEntityTree(account, detail, treeRoots) : []),
    [account, detail, treeRoots],
  );

  function navigateToAccount(event: React.MouseEvent, targetId: string, path: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (targetId === accountId) return;
    if (onOpenAccount) {
      onOpenAccount(targetId);
      return;
    }
    if (typeof window !== 'undefined' && window.history?.pushState) {
      const { pathname, search, hash } = window.location;
      const nextUrl = ACCOUNT_DETAIL_PATH_RE.test(pathname)
        ? pathname.replace(ACCOUNT_DETAIL_PATH_RE, `$1/${targetId}`) + search + hash
        : path;
      window.history.pushState(window.history.state, '', nextUrl);
      window.dispatchEvent(new PopStateEvent('popstate'));
    } else {
      window.location.assign(path);
    }
  }

  function startInlineEdit(field: InlineFieldKey) {
    if (!account || writeDisabled) return;
    setDraft(draftFromAccount(account));
    setActiveEditField(field);
    setEditError(null);
    setEditNotice(null);
  }

  async function handleSaveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (!account || !draft || writeDisabled || saving) return;
    if (!draft.name.trim() || !draft.legalEntityName.trim()) {
      setEditError('客户名称与签约法人主体不能为空');
      return;
    }
    setSaving(true);
    setEditError(null);
    setEditNotice(null);
    try {
      const result = await updateAccount({
        accountId: account.id,
        version: account.version,
        name: draft.name.trim(),
        legalEntityName: draft.legalEntityName.trim(),
        bgName: draft.bgName.trim() || null,
        buName: draft.buName.trim() || null,
        ownershipType: draft.ownershipType,
        status: draft.status,
      });
      setDetail(prev => (prev ? { ...prev, account: result.account } : prev));
      setDraft(draftFromAccount(result.account));
      setActiveEditField(null);
      setEditNotice('客户核心属性已保存。');
      onMutated(result.account);
    } catch (err) {
      if (err instanceof CrmApiError && err.code === 'VERSION_CONFLICT') {
        try {
          const latest = await fetchAccountDetail(account.id);
          setDetail(latest);
          setDraft(draftFromAccount(latest.account));
        } catch {
          setDraft(draftFromAccount(account));
        }
        setActiveEditField(null);
        setEditError('该客户档案已被他人更新，已自动回滚为最新数据，请确认后重新编辑。');
      } else {
        setEditError(err instanceof CrmApiError ? err.message : '保存客户主档失败，请稍后重试');
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleAskAi(event: React.FormEvent) {
    event.preventDefault();
    if (!account || aiBusy) return;
    const question = aiQuestion.trim();
    if (!question) {
      setAiError('请输入想了解的问题，如账期、未决卡点或历史成交。');
      return;
    }
    setAiBusy(true);
    setAiError(null);
    try {
      const reply = await askAccountAi({ accountId: account.id, question });
      setAiReply(reply);
    } catch (err) {
      setAiError(err instanceof CrmApiError ? err.message : 'AI 追问暂未返回，请稍后重试。');
    } finally {
      setAiBusy(false);
    }
  }

  async function handleAddFollowup(event: React.FormEvent) {
    event.preventDefault();
    if (!account || writeDisabled || followBusy) return;
    const note = followText.trim();
    if (!note) {
      setFollowError('请先输入跟进结论后再记入时间轴。');
      return;
    }
    setFollowBusy(true);
    setFollowError(null);
    setFollowNotice(null);
    const eventKey = makeEventKey('acct_note');
    const nowIso = new Date().toISOString();
    const optimistic: DealTimelineEntry = {
      eventKey,
      source: 'note',
      kind: 'note',
      dealId: null,
      actorId: account.ownerId,
      actorName: formatAccountOwner(account),
      at: nowIso,
      note,
    };
    setOptimisticNotes(prev => [optimistic, ...prev]);
    try {
      await addTimelineNote({ accountId: account.id, eventKey, note });
      setFollowText('');
      setFollowNotice('已记入统一时间轴并刷新末次跟进时间。');
      setReloadTick(n => n + 1);
      onMutated();
    } catch (err) {
      setOptimisticNotes(prev => prev.filter(item => item.eventKey !== eventKey));
      setFollowError(err instanceof CrmApiError ? err.message : '记入时间轴失败，请稍后重试');
    } finally {
      setFollowBusy(false);
    }
  }

  async function handleUndoFollowup(followupId: string) {
    if (writeDisabled || undoingId) return;
    setUndoingId(followupId);
    setFollowError(null);
    setFollowNotice(null);
    try {
      await undoPartnerFollowup({ followupId });
      setFollowNotice('已撤回该条工作伙伴留痕并同步刷新时间轴。');
      setReloadTick(n => n + 1);
      onMutated();
    } catch (err) {
      setFollowError(err instanceof CrmApiError ? err.message : '撤回留痕失败，请确认仍在 30 分钟撤回窗口内。');
    } finally {
      setUndoingId(null);
    }
  }

  function handleFocusFollowup() {
    followInputRef.current?.focus();
    followInputRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }

  async function handleCreateDealSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!account || writeDisabled || dealBusy) return;
    if (!dealName.trim()) {
      setDealError('请填写商机名称');
      return;
    }
    setDealBusy(true);
    setDealError(null);
    try {
      await createDeal({
        eventKey: makeEventKey('acct_deal'),
        accountId: account.id,
        name: dealName.trim(),
        productLine: account.productLine,
        amount: dealAmount.trim() || undefined,
        nextAction: dealNextAction.trim() || undefined,
      });
      setDealModalOpen(false);
      setDealName('');
      setDealAmount('');
      setDealNextAction('');
      setEditNotice('已为当前客户新建在途商机。');
      setReloadTick(n => n + 1);
      onMutated();
    } catch (err) {
      setDealError(err instanceof CrmApiError ? err.message : '新建商机失败，请稍后重试');
    } finally {
      setDealBusy(false);
    }
  }

  async function handleCreateBlockerSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!account || writeDisabled || blockerBusy) return;
    const targetDealId = blockerDealId || openDeals[0]?.id || '';
    if (!targetDealId) {
      setBlockerError('当前客户暂无在途商机，请先新建商机后再挂起跨部门卡点。');
      return;
    }
    if (!blockerTitle.trim() || !blockerAssignee.trim() || !blockerDue) {
      setBlockerError('请完整填写卡点标题、处理人编号与约定解决日期');
      return;
    }
    setBlockerBusy(true);
    setBlockerError(null);
    try {
      await createBlocker({
        dealId: targetDealId,
        title: blockerTitle.trim(),
        targetDepartment: blockerDept.trim() || '技术支持部',
        assigneeId: blockerAssignee.trim(),
        dueDate: new Date(blockerDue).toISOString(),
        priority: blockerPriority,
      });
      setBlockerModalOpen(false);
      setBlockerTitle('');
      setBlockerAssignee('');
      setBlockerDue('');
      setEditNotice('已挂起跨部门卡点并通知对应处理人。');
      setReloadTick(n => n + 1);
      onMutated();
    } catch (err) {
      setBlockerError(err instanceof CrmApiError ? err.message : '挂起卡点失败，请稍后重试');
    } finally {
      setBlockerBusy(false);
    }
  }

  async function handleTransferSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!account || writeDisabled || transferBusy) return;
    if (!transferOwnerId.trim() || !transferReason.trim()) {
      setTransferError('请填写目标负责人编号与交接原因');
      return;
    }
    setTransferBusy(true);
    setTransferError(null);
    try {
      await batchTransferAccounts({
        items: [{ accountId: account.id, version: account.version }],
        ownerId: transferOwnerId.trim(),
        reason: transferReason.trim(),
      });
      setTransferModalOpen(false);
      setTransferOwnerId('');
      setTransferReason('');
      setEditNotice('已完成客户负责人交接。');
      setReloadTick(n => n + 1);
      onMutated();
    } catch (err) {
      setTransferError(err instanceof CrmApiError ? err.message : '交接失败，请稍后重试');
    } finally {
      setTransferBusy(false);
    }
  }

  async function handlePreviewMerge() {
    if (!account || !mergeTargetId.trim() || mergeBusy) return;
    setMergeBusy(true);
    setMergeError(null);
    try {
      const preview = await previewMergeAccounts({
        sourceId: account.id,
        targetId: mergeTargetId.trim(),
      });
      setMergePreview(preview);
    } catch (err) {
      setMergeError(err instanceof CrmApiError ? err.message : '预检合并条件失败');
    } finally {
      setMergeBusy(false);
    }
  }

  async function handleConfirmMerge() {
    if (!account || !mergePreview || !mergePreview.allowed || mergeBusy) return;
    setMergeBusy(true);
    setMergeError(null);
    try {
      await mergeAccounts({
        sourceId: account.id,
        targetId: mergePreview.target.id,
        sourceVersion: account.version,
        targetVersion: mergePreview.target.version,
      });
      setMergeModalOpen(false);
      setMergePreview(null);
      onBack();
      onMutated();
    } catch (err) {
      setMergeError(err instanceof CrmApiError ? err.message : '合并客户失败');
    } finally {
      setMergeBusy(false);
    }
  }

  if (loading && !account) {
    return <WorkbenchLoading message="正在加载客户三栏全景舱…" />;
  }

  if (loadError && !account) {
    return (
      <WorkbenchError
        message={loadError}
        retryLabel="重试"
        onRetry={() => setReloadTick(n => n + 1)}
      />
    );
  }

  if (!account) return null;

  // Semantic tags (at most 2) for top-left overview
  const health = accountHealth(account);
  const primaryBadge: { label: string; tone: PillTone } = account.isGroup
    ? { label: '集团母档', tone: 'info' }
    : account.isolation
      ? { label: ISOLATION_LABELS[account.isolation], tone: 'warn' }
      : { label: `${account.grade} 级客户`, tone: account.grade === 'A' ? 'danger' : 'info' };
  const healthBadge: { label: string; tone: PillTone } = {
    label: health.label === '正常跟进' ? '健康跟进' : health.label,
    tone: health.tone,
  };

  // Middle column AI 10-second summary metrics (strictly real data)
  const now = new Date();
  const since14dMs = now.getTime() - STALE_DAYS * DAY_MS;
  const recent14dNotes = timelineEntries.filter(
    e => (e.category === 'follow' || e.category === 'partner') && Date.parse(e.dateTime ?? '') >= since14dMs,
  );
  const totalOpenBlockers = openDeals.reduce((sum, d) => sum + Number(d.openBlockerCount ?? 0), 0);
  const openDealsAmount = openDeals.reduce((sum, d) => sum + Number(d.amount ?? 0), 0);
  const { historicalDealAmount, receivable180d, lastDealAt, poolLocks } = account.erpSummary;

  const rhythmLine = recent14dNotes.length > 0
    ? `近 14 天沟通节奏活跃（留痕 ${recent14dNotes.length} 条），最近动态：${recent14dNotes[0].fullText.slice(0, 48)}${recent14dNotes[0].fullText.length > 48 ? '…' : ''}`
    : account.lastFollowAt
      ? `最近跟进停留在 ${formatShortDate(account.lastFollowAt)}，近 14 天暂无新留痕，建议尽快回访关键人。`
      : '建档后尚未记录跟进，建议在下方直接记入首次触达结论。';

  const dealBlockerLine = openDeals.length > 0
    ? `在途商机 ${openDeals.length} 笔（合计 ${formatDealMoney(openDealsAmount)}），当前未决卡点 ${totalOpenBlockers} 项。`
    : '当前在您权限范围内暂无在途商机，可按需从左侧「建商机」发起立项。';

  const erpLine = historicalDealAmount > 0
    ? `近 730 天外部 ERP 累计成交 ${formatCurrencyAmount(historicalDealAmount)}${lastDealAt ? `（最近成交 ${formatShortDate(lastDealAt)}）` : ''}，${poolLocks.length ? `处于${formatPoolProtection(account)}态` : '保护期已满'}。`
    : `暂无外部 ERP 历史实账成交，当前公海状态：${formatPoolProtection(account)}。`;

  const evidenceItems: string[] = [
    `客户主档（${account.grade} 级 · ${ACCOUNT_STATUS_LABELS[account.status]}）`,
    ...(recent14dNotes.length > 0 ? [`近 14 天跟进与工作伙伴留痕（${recent14dNotes.length} 条）`] : []),
    ...(openDeals.length > 0 ? [`权限内在途商机（${openDeals.length} 笔，未决卡点 ${totalOpenBlockers} 项）`] : []),
    ...(historicalDealAmount > 0 || lastDealAt ? [`外部 ERP 实账汇总（${formatCurrencyAmount(historicalDealAmount)}）`] : []),
    ...(contacts.length > 0 ? [`关联联系人档案（${contacts.length} 位）`] : []),
  ];

  // 5 timeline filter tabs
  const followEntries = timelineEntries.filter(e => e.category === 'follow');
  const partnerEntries = timelineEntries.filter(e => e.category === 'partner');
  const dealEntries = timelineEntries.filter(e => e.category === 'deal');
  const erpEntries = timelineEntries.filter(e => e.category === 'erp');

  const tabs: RecordDetailTab[] = [
    {
      id: 'all',
      label: '全部动态',
      count: timelineEntries.length,
      content: (
        <AccountTimelineList
          entries={timelineEntries}
          label="客户全部动态时间轴"
          writeDisabled={writeDisabled}
          undoingId={undoingId}
          onUndo={id => void handleUndoFollowup(id)}
        />
      ),
    },
    {
      id: 'follow',
      label: '客户跟进',
      count: followEntries.length,
      content: (
        <AccountTimelineList
          entries={followEntries}
          label="客户跟进时间轴"
          writeDisabled={writeDisabled}
          undoingId={undoingId}
          onUndo={id => void handleUndoFollowup(id)}
        />
      ),
    },
    {
      id: 'partner',
      label: '工作伙伴留痕',
      count: partnerEntries.length,
      content: (
        <AccountTimelineList
          entries={partnerEntries}
          label="工作伙伴留痕时间轴"
          writeDisabled={writeDisabled}
          undoingId={undoingId}
          onUndo={id => void handleUndoFollowup(id)}
        />
      ),
    },
    {
      id: 'deal',
      label: '商机推进',
      count: dealEntries.length,
      content: (
        <AccountTimelineList
          entries={dealEntries}
          label="商机推进时间轴"
          writeDisabled={writeDisabled}
          undoingId={undoingId}
          onUndo={id => void handleUndoFollowup(id)}
        />
      ),
    },
    {
      id: 'erp',
      label: '外部订单',
      count: erpEntries.length,
      content: (
        <AccountTimelineList
          entries={erpEntries}
          label="外部订单时间轴"
          writeDisabled={writeDisabled}
          undoingId={undoingId}
          onUndo={id => void handleUndoFollowup(id)}
        />
      ),
    },
  ];

  // Left column core properties (single-column, inline per-row edit, hide empty / duplicate legalEntityName)
  const parentRef = detail?.parent ?? null;
  const parentName = parentRef && !parentRef.masked ? parentRef.name?.trim() ?? '' : '';
  const parentHref = parentRef && parentName ? accountDetailPath(parentRef.id) : null;
  const orgLabel = [account.bgName, account.buName].filter(Boolean).join(' / ');
  const productLineLabel = formatProductLineLabel(account.productLine);
  const equityAndLine = [OWNERSHIP_LABELS[account.ownershipType], productLineLabel].filter(Boolean).join(' · ');
  const legalEntityName = account.legalEntityName?.trim() ?? '';
  const showLegalEntity = Boolean(legalEntityName && legalEntityName !== account.name.trim());

  type CoreRow = {
    key: string;
    label: string;
    value: React.ReactNode;
    numeric?: boolean;
    editField?: InlineFieldKey;
  };

  const rawCoreRows: CoreRow[] = [
    {
      key: 'grade',
      label: '客户分级',
      value: `${account.grade} 级 · ${ACCOUNT_STATUS_LABELS[account.status]}`,
      editField: 'status',
    },
    ...(parentRef
      ? [
          {
            key: 'parent',
            label: '上级集团',
            value: parentRef.masked ? (
              '跨区集团（已脱敏）'
            ) : parentHref ? (
              <a
                href={parentHref}
                className="sw-crm-name-link sw-crm-parent-link"
                onClick={event => navigateToAccount(event, parentRef.id, parentHref)}
              >
                {parentName} →
              </a>
            ) : null,
          },
        ]
      : []),
    ...(orgLabel
      ? [
          {
            key: 'org',
            label: '所属组织',
            value: orgLabel,
            editField: 'org' as InlineFieldKey,
          },
        ]
      : []),
    {
      key: 'equity',
      label: '股权与产线',
      value: equityAndLine,
      editField: 'ownershipType',
    },
    {
      key: 'owner',
      label: '负责人',
      value: formatAccountOwner(account),
    },
    ...(receivable180d !== undefined && receivable180d > 0
      ? [
          {
            key: 'payment',
            label: '付款账期',
            value: `近 180 天应收 ${formatCurrencyAmount(receivable180d)}`,
            numeric: true,
          },
        ]
      : []),
    {
      key: 'productLine',
      label: '核心适配产线',
      value: productLineLabel,
    },
    ...(account.lastFollowAt
      ? [
          {
            key: 'lastFollow',
            label: '末次跟进',
            value: formatShortDate(account.lastFollowAt),
            numeric: true,
          },
        ]
      : []),
    ...(showLegalEntity
      ? [
          {
            key: 'legalEntity',
            label: '签约法人',
            value: legalEntityName,
            editField: 'legalEntityName' as InlineFieldKey,
          },
        ]
      : []),
  ];
  const coreRows = rawCoreRows.filter(row => row.value !== null && row.value !== '');

  const riskInsight = buildAccountRiskInsight(account, loading ? undefined : contacts);
  const starred = stars.isStarred(account.id);

  const leftProperties = [
    ...(riskInsight
      ? [
          {
            id: 'risk-insight',
            title: '风险提示',
            content: (
              <p className="sw-crm-summary-text" data-slot="full-detail-risk-insight">
                {riskInsight}
              </p>
            ),
          },
        ]
      : []),
    {
      id: 'core-properties',
      title: '核心属性',
      content: (
        <div className="sw-crm-stack" data-slot="full-detail-master-profile">
          {editError && <Alert variant="destructive" role="alert">{editError}</Alert>}
          {editNotice && <Alert role="status">{editNotice}</Alert>}

          {activeEditField === 'all' && draft ? (
            <form className="sw-crm-stack" onSubmit={handleSaveProfile} data-slot="account-inline-edit-form">
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-name">客户名称</label>
                <Input
                  id="full-edit-name"
                  value={draft.name}
                  onChange={e => setDraft(prev => (prev ? { ...prev, name: e.target.value } : prev))}
                />
              </div>
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-legal">签约法人主体</label>
                <Input
                  id="full-edit-legal"
                  value={draft.legalEntityName}
                  onChange={e =>
                    setDraft(prev => (prev ? { ...prev, legalEntityName: e.target.value } : prev))
                  }
                />
              </div>
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-bg">BG 事业群</label>
                <Input
                  id="full-edit-bg"
                  value={draft.bgName}
                  onChange={e => setDraft(prev => (prev ? { ...prev, bgName: e.target.value } : prev))}
                />
              </div>
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-bu">BU 业务单元</label>
                <Input
                  id="full-edit-bu"
                  value={draft.buName}
                  onChange={e => setDraft(prev => (prev ? { ...prev, buName: e.target.value } : prev))}
                />
              </div>
              <div className="sw-crm-field">
                <span className="sw-crm-field-label">股权类型</span>
                <Select
                  label="编辑股权类型"
                  value={draft.ownershipType}
                  onValueChange={val =>
                    setDraft(prev => (prev ? { ...prev, ownershipType: val as OwnershipType } : prev))
                  }
                  options={OWNERSHIP_OPTIONS}
                />
              </div>
              <div className="sw-crm-field">
                <span className="sw-crm-field-label">客户状态</span>
                <Select
                  label="编辑客户状态"
                  value={draft.status}
                  onValueChange={val =>
                    setDraft(prev => (prev ? { ...prev, status: val as 'active' | 'inactive' } : prev))
                  }
                  options={STATUS_OPTIONS}
                />
              </div>
              <div className="sw-crm-create-footer">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDraft(draftFromAccount(account));
                    setActiveEditField(null);
                    setEditError(null);
                  }}
                >
                  取消
                </Button>
                <Button type="submit" variant="outline" size="sm" disabled={saving}>
                  {saving ? '保存中…' : '保存主档'}
                </Button>
              </div>
            </form>
          ) : (
            <dl className="sw-crm-core-props" data-slot="account-basic-info">
              {coreRows.map(row => {
                const isRowEditing = Boolean(row.editField && activeEditField === row.editField && draft);
                return (
                  <div key={row.key} className="sw-crm-prop-row">
                    <div className="sw-crm-prop-main">
                      <dt>{row.label}</dt>
                      {!isRowEditing ? (
                        <dd className={row.numeric ? 'sw-crm-num' : undefined}>{row.value}</dd>
                      ) : (
                        <dd>
                          <form className="sw-crm-inline-field-form" onSubmit={handleSaveProfile}>
                            {row.editField === 'status' && draft && (
                              <Select
                                label="编辑客户状态"
                                value={draft.status}
                                onValueChange={val =>
                                  setDraft(prev => (prev ? { ...prev, status: val as 'active' | 'inactive' } : prev))
                                }
                                options={STATUS_OPTIONS}
                              />
                            )}
                            {row.editField === 'org' && draft && (
                              <div className="sw-crm-stack">
                                <Input
                                  aria-label="BG 事业群"
                                  placeholder="BG 事业群"
                                  value={draft.bgName}
                                  onChange={e => setDraft(prev => (prev ? { ...prev, bgName: e.target.value } : prev))}
                                />
                                <Input
                                  aria-label="BU 业务单元"
                                  placeholder="BU 业务单元"
                                  value={draft.buName}
                                  onChange={e => setDraft(prev => (prev ? { ...prev, buName: e.target.value } : prev))}
                                />
                              </div>
                            )}
                            {row.editField === 'ownershipType' && draft && (
                              <Select
                                label="编辑股权类型"
                                value={draft.ownershipType}
                                onValueChange={val =>
                                  setDraft(prev => (prev ? { ...prev, ownershipType: val as OwnershipType } : prev))
                                }
                                options={OWNERSHIP_OPTIONS}
                              />
                            )}
                            {row.editField === 'legalEntityName' && draft && (
                              <Input
                                aria-label="签约法人主体"
                                value={draft.legalEntityName}
                                onChange={e =>
                                  setDraft(prev => (prev ? { ...prev, legalEntityName: e.target.value } : prev))
                                }
                              />
                            )}
                            <div className="sw-crm-create-footer">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setDraft(draftFromAccount(account));
                                  setActiveEditField(null);
                                  setEditError(null);
                                }}
                              >
                                取消
                              </Button>
                              <Button type="submit" variant="outline" size="sm" disabled={saving}>
                                {saving ? '保存中…' : '保存'}
                              </Button>
                            </div>
                          </form>
                        </dd>
                      )}
                    </div>
                    {row.editField && !writeDisabled && !isRowEditing && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="sw-crm-prop-edit-btn"
                        aria-label={`编辑${row.label}`}
                        onClick={() => startInlineEdit(row.editField!)}
                      >
                        编辑
                      </Button>
                    )}
                  </div>
                );
              })}
            </dl>
          )}
        </div>
      ),
    },
  ];

  // Middle column top area: Wide AI 10-second summary + ask bar, then Quick Follow-up composer
  const middleTopComposer = (
    <div className="sw-crm-mid-top" data-slot="account-mid-top">
      <section className="sw-crm-ai-panel" data-slot="account-ai-summary" aria-label="AI 10 秒近况速览">
        <div className="sw-crm-ai-panel-head">
          <div className="sw-crm-inline-row">
            <Sparkles size={14} aria-hidden />
            <strong>AI 10 秒近况速览</strong>
            <span className="sw-crm-cell-sub sw-crm-num">
              更新于 {formatDateTime(account.updatedAt)}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={evidenceOpen}
            onClick={() => setEvidenceOpen(prev => !prev)}
          >
            依据来源 ({evidenceItems.length})
            <ChevronDown size={13} aria-hidden />
          </Button>
        </div>

        <div className="sw-crm-ai-panel-body">
          <p className="sw-crm-summary-text">{rhythmLine}</p>
          <p className="sw-crm-summary-text sw-crm-num">{dealBlockerLine} {erpLine}</p>
        </div>

        {evidenceOpen && (
          <ul className="sw-crm-ai-evidence" data-slot="account-ai-evidence">
            {evidenceItems.map(item => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        )}

        <form className="sw-crm-ai-ask-row" onSubmit={handleAskAi} data-slot="account-ai-ask-form">
          <Input
            aria-label="向 AI 追问该客户"
            placeholder="向 AI 追问该客户（如：账期、未决卡点、历史成交）..."
            value={aiQuestion}
            disabled={aiBusy || readOnly}
            onChange={e => setAiQuestion(e.target.value)}
          />
          <Button type="submit" variant="outline" size="sm" disabled={aiBusy || readOnly}>
            {aiBusy ? '分析中…' : '提问'}
          </Button>
        </form>

        {aiError && <Alert variant="destructive" role="alert">{aiError}</Alert>}
        {aiReply && (
          <div className="sw-crm-ai-answer" data-slot="account-ai-answer" role="status">
            <p className="sw-crm-summary-text">{aiReply.answer}</p>
            <div className="sw-crm-ai-answer-meta">
              <span className="sw-crm-cell-sub">
                {aiReply.source === 'ai' ? 'AI 实时分析' : '结构化实时聚合'} · 依据 {aiReply.sourcesCount} 项权限内数据
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="sw-crm-inline-link-btn"
                onClick={() => setAiReply(null)}
              >
                收起
              </Button>
            </div>
          </div>
        )}
      </section>

      <form
        className="sw-crm-followup-box"
        data-slot="account-quick-followup"
        onSubmit={handleAddFollowup}
      >
        <Textarea
          ref={followInputRef}
          rows={2}
          aria-label="快捷记跟进"
          placeholder="随手记一句跟进结论，直接写入统一时间轴..."
          value={followText}
          disabled={writeDisabled || followBusy}
          onChange={e => setFollowText(e.target.value)}
        />
        {followError && <Alert variant="destructive" role="alert">{followError}</Alert>}
        {followNotice && <Alert role="status">{followNotice}</Alert>}
        <div className="sw-crm-followup-footer">
          <span className="sw-crm-cell-sub">
            {writeDisabled ? '当前为只读模式，无法新增跟进' : '提交后自动刷新末次跟进时间并写入审计日志'}
          </span>
          <Button type="submit" variant="default" size="sm" disabled={writeDisabled || followBusy}>
            {followBusy ? '写入中…' : '记入时间轴'}
          </Button>
        </div>
      </form>
    </div>
  );

  return (
    <div className="sw-crm-full-detail-shell sw-crm-account-cockpit" data-slot="account-full-detail-panel">
      {returnId === accountId && account.id === accountId && !writeDisabled && (
        <ReturnToPoolDialog
          key={returnId}
          account={account}
          onClose={() => setReturnId(null)}
          onReturned={() => {
            setReturnId(null);
            onBack();
            (onReturned ?? onMutated)();
          }}
        />
      )}

      {/* Create Deal Modal */}
      <Dialog open={dealModalOpen} onOpenChange={next => { if (!next && !dealBusy) setDealModalOpen(false); }}>
        <DialogContent aria-label="为当前客户新建商机">
          <DialogHeader>
            <DialogTitle>新建商机 · {account.name}</DialogTitle>
          </DialogHeader>
          <form className="sw-crm-stack" onSubmit={handleCreateDealSubmit}>
            {dealError && <Alert variant="destructive">{dealError}</Alert>}
            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor="acct-deal-name">商机名称 *</label>
              <Input
                id="acct-deal-name"
                placeholder="如：产线升级检测项目"
                value={dealName}
                onChange={e => setDealName(e.target.value)}
                disabled={dealBusy}
              />
            </div>
            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor="acct-deal-amount">预估金额（元）</label>
              <Input
                id="acct-deal-amount"
                type="number"
                min={0}
                step="0.01"
                placeholder="0"
                value={dealAmount}
                onChange={e => setDealAmount(e.target.value)}
                disabled={dealBusy}
              />
            </div>
            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor="acct-deal-next">下一步行动</label>
              <Input
                id="acct-deal-next"
                placeholder="如：安排技术交流并确认方案边界"
                value={dealNextAction}
                onChange={e => setDealNextAction(e.target.value)}
                disabled={dealBusy}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDealModalOpen(false)} disabled={dealBusy}>
                取消
              </Button>
              <Button type="submit" variant="outline" disabled={dealBusy}>
                {dealBusy ? '创建中…' : '确认创建'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create Blocker Modal */}
      <Dialog open={blockerModalOpen} onOpenChange={next => { if (!next && !blockerBusy) setBlockerModalOpen(false); }}>
        <DialogContent aria-label="挂起跨部门卡点">
          <DialogHeader>
            <DialogTitle>挂起跨部门卡点</DialogTitle>
          </DialogHeader>
          <form className="sw-crm-stack" onSubmit={handleCreateBlockerSubmit}>
            {blockerError && <Alert variant="destructive">{blockerError}</Alert>}
            {openDeals.length === 0 ? (
              <p className="sw-crm-summary-text">
                当前客户暂无在途商机，跨部门卡点需关联到具体在途商机。请先点击「建商机」立项。
              </p>
            ) : (
              <>
                <div className="sw-crm-field">
                  <span className="sw-crm-field-label">关联在途商机 *</span>
                  <Select
                    label="关联在途商机"
                    value={blockerDealId || openDeals[0].id}
                    onValueChange={setBlockerDealId}
                    options={openDeals.map(d => ({ value: d.id, label: d.name }))}
                    disabled={blockerBusy}
                  />
                </div>
                <div className="sw-crm-field">
                  <label className="sw-crm-field-label" htmlFor="acct-blocker-title">卡点事项 *</label>
                  <Input
                    id="acct-blocker-title"
                    placeholder="如：定制治具交期需制造部确认"
                    value={blockerTitle}
                    onChange={e => setBlockerTitle(e.target.value)}
                    disabled={blockerBusy}
                  />
                </div>
                <div className="sw-crm-deal-two-col">
                  <div className="sw-crm-field">
                    <label className="sw-crm-field-label" htmlFor="acct-blocker-dept">协作部门</label>
                    <Input
                      id="acct-blocker-dept"
                      value={blockerDept}
                      onChange={e => setBlockerDept(e.target.value)}
                      disabled={blockerBusy}
                    />
                  </div>
                  <div className="sw-crm-field">
                    <label className="sw-crm-field-label" htmlFor="acct-blocker-assignee">处理人编号 *</label>
                    <Input
                      id="acct-blocker-assignee"
                      placeholder="目标同事编号"
                      value={blockerAssignee}
                      onChange={e => setBlockerAssignee(e.target.value)}
                      disabled={blockerBusy}
                    />
                  </div>
                </div>
                <div className="sw-crm-deal-two-col">
                  <div className="sw-crm-field">
                    <label className="sw-crm-field-label" htmlFor="acct-blocker-due">约定解决日期 *</label>
                    <Input
                      id="acct-blocker-due"
                      type="date"
                      value={blockerDue}
                      onChange={e => setBlockerDue(e.target.value)}
                      disabled={blockerBusy}
                    />
                  </div>
                  <div className="sw-crm-field">
                    <span className="sw-crm-field-label">优先级</span>
                    <Select
                      label="卡点优先级"
                      value={blockerPriority}
                      onValueChange={v => setBlockerPriority(v as BlockerPriority)}
                      options={BLOCKER_PRIORITY_OPTIONS}
                      disabled={blockerBusy}
                    />
                  </div>
                </div>
              </>
            )}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setBlockerModalOpen(false)} disabled={blockerBusy}>
                取消
              </Button>
              {openDeals.length > 0 && (
                <Button type="submit" variant="outline" disabled={blockerBusy}>
                  {blockerBusy ? '提交中…' : '确认挂起'}
                </Button>
              )}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Transfer Owner Modal */}
      <Dialog open={transferModalOpen} onOpenChange={next => { if (!next && !transferBusy) setTransferModalOpen(false); }}>
        <DialogContent aria-label="交接客户负责人">
          <DialogHeader>
            <DialogTitle>交接负责人 · {account.name}</DialogTitle>
          </DialogHeader>
          <form className="sw-crm-stack" onSubmit={handleTransferSubmit}>
            {transferError && <Alert variant="destructive">{transferError}</Alert>}
            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor="acct-transfer-owner">目标负责人编号 *</label>
              <Input
                id="acct-transfer-owner"
                value={transferOwnerId}
                onChange={e => setTransferOwnerId(e.target.value)}
                disabled={transferBusy}
              />
            </div>
            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor="acct-transfer-reason">交接原因 *</label>
              <Input
                id="acct-transfer-reason"
                value={transferReason}
                onChange={e => setTransferReason(e.target.value)}
                disabled={transferBusy}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setTransferModalOpen(false)} disabled={transferBusy}>
                取消
              </Button>
              <Button type="submit" variant="outline" disabled={transferBusy}>
                {transferBusy ? '交接中…' : '确认交接'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Merge Account Modal */}
      <Dialog open={mergeModalOpen} onOpenChange={next => { if (!next && !mergeBusy) setMergeModalOpen(false); }}>
        <DialogContent aria-label="合并客户档案">
          <DialogHeader>
            <DialogTitle>合并客户 · {account.name}</DialogTitle>
          </DialogHeader>
          <div className="sw-crm-stack">
            {mergeError && <Alert variant="destructive">{mergeError}</Alert>}
            <div className="sw-crm-create-row2">
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="acct-merge-target">目标保留客户编号 *</label>
                <Input
                  id="acct-merge-target"
                  value={mergeTargetId}
                  onChange={e => {
                    setMergeTargetId(e.target.value);
                    setMergePreview(null);
                  }}
                  disabled={mergeBusy}
                />
              </div>
              <Button type="button" variant="outline" size="sm" disabled={mergeBusy || !mergeTargetId.trim()} onClick={() => void handlePreviewMerge()}>
                预检
              </Button>
            </div>
            {mergePreview && (
              <div className="sw-crm-surface sw-crm-stack">
                <p className="sw-crm-summary-text">
                  {mergePreview.allowed
                    ? `预检通过：将迁移 ${mergePreview.migration.contacts} 位联系人、${mergePreview.migration.leads} 条线索至「${mergePreview.target.name}」。`
                    : `当前不可合并：${mergePreview.blockers.map(code => MERGE_BLOCKER_LABELS[code] ?? code).join('；')}`}
                </p>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setMergeModalOpen(false)} disabled={mergeBusy}>
                取消
              </Button>
              {mergePreview?.allowed && (
                <Button type="button" variant="outline" disabled={mergeBusy} onClick={() => void handleConfirmMerge()}>
                  {mergeBusy ? '合并中…' : '确认合并'}
                </Button>
              )}
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      <RecordDetailLayout
        code={account.erpBpCode ? `ERP ${account.erpBpCode}` : ''}
        title={account.name}
        status={
          <div className="sw-crm-cockpit-badges">
            <button
              type="button"
              className="sw-crm-star-btn"
              aria-label={starred ? `取消收藏 ${account.name}` : `收藏 ${account.name}`}
              aria-pressed={starred}
              disabled={readOnly}
              onClick={() => stars.toggle(account.id)}
            >
              <Star size={15} fill={starred ? 'currentColor' : 'none'} aria-hidden />
            </button>
            <StatusPill tone={primaryBadge.tone}>{primaryBadge.label}</StatusPill>
            <StatusPill tone={healthBadge.tone}>{healthBadge.label}</StatusPill>
          </div>
        }
        onBack={onBack}
        backLabel="返回客户"
        actions={
          !writeDisabled ? (
            <div className="sw-crm-quick-actions-grid" data-slot="account-quick-actions">
              <button
                type="button"
                className="sw-crm-quick-action-tile"
                onClick={handleFocusFollowup}
              >
                <span className="sw-crm-quick-action-circle"><PenLine size={15} aria-hidden /></span>
                <span>记跟进</span>
              </button>
              <button
                type="button"
                className="sw-crm-quick-action-tile"
                disabled={!account.signable}
                title={account.signable ? '为当前客户新建商机' : '集团母档或已停用客户不可直接签约建商机'}
                onClick={() => {
                  setDealError(null);
                  setDealModalOpen(true);
                }}
              >
                <span className="sw-crm-quick-action-circle"><Briefcase size={15} aria-hidden /></span>
                <span>建商机</span>
              </button>
              <button
                type="button"
                className="sw-crm-quick-action-tile"
                onClick={() => {
                  setBlockerError(null);
                  setBlockerDealId(openDeals[0]?.id ?? '');
                  setBlockerModalOpen(true);
                }}
              >
                <span className="sw-crm-quick-action-circle"><Flag size={15} aria-hidden /></span>
                <span>挂卡点</span>
              </button>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="sw-crm-quick-action-tile"
                    aria-label="更多操作"
                  >
                    <span className="sw-crm-quick-action-circle"><MoreHorizontal size={15} aria-hidden /></span>
                    <span>更多</span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" aria-label="客户更多操作">
                  <DropdownMenuItem onSelect={() => startInlineEdit('all')}>
                    编辑主档
                  </DropdownMenuItem>
                  {canApprove && (
                    <>
                      <DropdownMenuItem onSelect={() => { setTransferError(null); setTransferModalOpen(true); }}>
                        交接负责人
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => { setMergeError(null); setMergePreview(null); setMergeModalOpen(true); }}>
                        合并客户
                      </DropdownMenuItem>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={loading || account.id !== accountId}
                    onSelect={() => setReturnId(account.id)}
                  >
                    退回公海
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : (
            <StatusPill tone={ACCOUNT_STATUS_TONES[account.status]}>只读模式</StatusPill>
          )
        }
        properties={leftProperties}
        composer={middleTopComposer}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        related={
          <div className="sw-crm-stack">
            {/* Section 1: Open Deals (Top, expanded by default) */}
            <section className="sw-crm-drawer-section" data-slot="account-open-deals-section" aria-label="在跟商机">
              <div className="sw-crm-drawer-heading">
                <span className="sw-crm-inline-row">
                  <span>在跟商机</span>
                  <span className="sw-crm-count-badge sw-crm-num">{openDeals.length}</span>
                </span>
                {!writeDisabled && account.signable && openDeals.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setDealError(null);
                      setDealModalOpen(true);
                    }}
                  >
                    + 新建商机
                  </Button>
                )}
              </div>

              {openDeals.length === 0 ? (
                <div className="sw-crm-empty-inline">
                  <span className="sw-crm-cell-sub">暂无在途商机</span>
                  {!writeDisabled && account.signable && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setDealError(null);
                        setDealModalOpen(true);
                      }}
                    >
                      + 新建商机
                    </Button>
                  )}
                </div>
              ) : (
                <div className="sw-crm-deal-card-list">
                  {openDeals.map(deal => {
                    const stepIndex = dealMiniStageIndex(deal.stage);
                    const stayDays = deal.health?.stageWorkdays ?? Math.max(
                      0,
                      Math.floor((Date.now() - Date.parse(deal.stageEnteredAt)) / DAY_MS),
                    );
                    return (
                      <div key={deal.id} className="sw-crm-deal-mini-card" data-deal-id={deal.id}>
                        <div className="sw-crm-deal-mini-head">
                          <a href={`/crm/deals/${deal.id}`} className="sw-crm-name-link sw-crm-deal-mini-title">
                            {deal.name}
                          </a>
                          <strong className="sw-crm-num sw-crm-deal-mini-amount">
                            {formatDealMoney(deal.amount)}
                          </strong>
                        </div>
                        <div className="sw-crm-cell-sub sw-crm-num">
                          {DEAL_STAGE_LABELS[deal.stage]} · 停留 {stayDays} 天
                        </div>
                        <div className="sw-crm-stage-mini" aria-label={`商机阶段进度：${DEAL_STAGE_LABELS[deal.stage]}`}>
                          {MINI_STAGE_STEPS.map((label, idx) => (
                            <span
                              key={label}
                              className="sw-crm-stage-mini-step"
                              data-state={idx < stepIndex ? 'done' : idx === stepIndex ? 'current' : 'todo'}
                            >
                              {label}
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Section 2: 3-tier Entity & Proxy-Purchase Tree (Middle, expanded by default) */}
            <section className="sw-crm-drawer-section" data-slot="account-entity-tree-section" aria-label="三层签约主体与代采路径">
              <div className="sw-crm-drawer-heading">
                <span className="sw-crm-inline-row">
                  <span>三层签约主体与代采路径</span>
                  <span className="sw-crm-count-badge sw-crm-num">{entityTreeItems.length}</span>
                </span>
              </div>

              <ul className="sw-crm-entity-tree">
                {entityTreeItems.map(node => {
                  const href = node.accountId ? accountDetailPath(node.accountId) : null;
                  return (
                    <li
                      key={node.id}
                      className="sw-crm-entity-tree-row"
                      data-depth={node.depth}
                      data-current={node.isCurrent ? 'true' : 'false'}
                    >
                      {href && !node.masked ? (
                        <a
                          href={href}
                          className="sw-crm-name-link sw-crm-entity-tree-name"
                          onClick={event => navigateToAccount(event, node.accountId!, href)}
                        >
                          {node.name}
                        </a>
                      ) : (
                        <span className="sw-crm-entity-tree-name">{node.name}</span>
                      )}
                      <StatusPill tone={node.tone}>{node.tag}</StatusPill>
                    </li>
                  );
                })}
              </ul>
            </section>

            {/* Section 3: Contacts (Bottom, expanded by default) */}
            <AccountContactsSection
              accountId={account.id}
              contacts={contacts}
              loading={loading}
              readOnly={readOnly}
              canEdit={canEdit}
              onChanged={() => {
                setReloadTick(n => n + 1);
                onMutated();
              }}
            />
          </div>
        }
      />
    </div>
  );
}
