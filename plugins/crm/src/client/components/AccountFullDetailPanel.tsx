import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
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
  Flag,
  MessageSquarePlus,
  MoreHorizontal,
  Sparkles,
  Star,
} from 'lucide-react';
import { OWNERSHIP_TYPES, STALE_DAYS, type OwnershipType } from '../../shared/account-domain';
import { isClosed } from '../../shared/deal-domain';
import {
  accountDetailPath,
  addTimelineNote,
  askAccountAi,
  CrmApiError,
  fetchAccountDetail,
  fetchAccountTree,
  fetchContacts,
  fetchDealList,
  fetchDealTimeline,
  makeEventKey,
  retractTimelineNote,
  updateAccount,
  type AccountAiAnswerResponse,
  type AccountDetailResponse,
  type AccountRecord,
  type AccountTreeRoot,
  type ContactRecord,
  type DealRecord,
  type DealTimelineEntry,
} from '../api';
import {
  ACCOUNT_STATUS_LABELS,
  ACCOUNT_STATUS_TONES,
  accountHealth,
  buildAccountTimeline,
  formatAccountOwner,
  formatClosedDeals,
  formatCurrencyAmount,
  formatOpenDeals,
  formatPoolProtection,
  formatRelativeTime,
  hasOpenDeals,
  ISOLATION_LABELS,
  OWNERSHIP_LABELS,
  type AccountTimelineEntry,
} from '../account-helpers';
import { useAccountStars } from '../account-stars';
import { formatDateTime, formatProductLineLabel, formatShortDate } from '../lead-helpers';
import { ReturnToPoolDialog } from './ReturnToPoolDialog';
import { AccountContactsSection } from './AccountContactsSection';
import {
  AccountCreateBlockerDialog,
  AccountCreateDealDialog,
  AccountHierarchyPathSection,
  AccountMergeDialog,
  AccountOpenDealsSection,
  AccountTransferDialog,
} from './AccountCockpitExtras';

const DAY_MS = 86_400_000;
const ACCOUNT_DETAIL_PATH_RE = /(\/crm\/accounts)\/([1-9]\d{0,18})\/?$/;

type CockpitTimelineCategory = 'follow' | 'partner' | 'deal' | 'erp';

interface CockpitTimelineItem {
  id: string;
  eventKey?: string;
  category: CockpitTimelineCategory;
  status: AccountTimelineEntry['status'];
  actor: string;
  role: string;
  time: string;
  dateTime: string;
  fullText: string;
  retractable?: boolean;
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

const DEAL_KIND_LABELS: Record<string, string> = {
  create: '新建商机',
  update: '更新商机',
  advance: '推进商机阶段',
  reopen: '特批重启商机',
  blocker_create: '挂起跨部门卡点',
  blocker_resolve: '办结跨部门卡点',
  milestone: '更新推进里程碑',
};

const LEAD_KIND_LABELS: Record<string, string> = {
  intake: '线索录入建档',
  confirm: '线索确认流转',
  assign: '线索指派交接',
  convert: '线索转化建档',
};

function mapServerTimelineEntry(entry: DealTimelineEntry): CockpitTimelineItem {
  const actor = entry.actorName?.trim() || (entry.actorId === '0' ? '系统' : '团队成员');
  if (entry.source === 'note') {
    return {
      id: `note-${entry.eventKey}`,
      eventKey: entry.eventKey,
      category: 'follow',
      status: 'comment',
      actor,
      role: '客户跟进',
      time: formatDateTime(entry.at),
      dateTime: entry.at,
      fullText: entry.note?.trim() || '登记了一次客户跟进。',
      retractable: Boolean(entry.retractable),
    };
  }
  if (entry.source === 'deal') {
    return {
      id: `deal-evt-${entry.eventKey}`,
      eventKey: entry.eventKey,
      category: 'deal',
      status: 'info',
      actor,
      role: '商机推进',
      time: formatDateTime(entry.at),
      dateTime: entry.at,
      fullText: entry.note?.trim() || DEAL_KIND_LABELS[entry.kind] || `商机动态（${entry.kind}）`,
    };
  }
  return {
    id: `lead-evt-${entry.eventKey}`,
    eventKey: entry.eventKey,
    category: 'partner',
    status: 'info',
    actor,
    role: '工作伙伴留痕',
    time: formatDateTime(entry.at),
    dateTime: entry.at,
    fullText: entry.note?.trim() || LEAD_KIND_LABELS[entry.kind] || `线索协同留痕（${entry.kind}）`,
  };
}

function mergeCockpitTimeline(
  account: AccountRecord,
  detail: AccountDetailResponse | null,
  contacts: readonly ContactRecord[],
  serverEntries: readonly DealTimelineEntry[],
  optimisticNotes: readonly CockpitTimelineItem[],
): CockpitTimelineItem[] {
  const mappedServer = serverEntries.map(mapServerTimelineEntry);
  const hasServerFollow = mappedServer.some(item => item.category === 'follow');

  const fallback = buildAccountTimeline(account, detail, contacts)
    .filter(entry => !(hasServerFollow && entry.category === 'follow'))
    .map((entry): CockpitTimelineItem => ({
      id: entry.id,
      category:
        entry.category === 'deal'
          ? 'erp'
          : entry.category === 'relation'
            ? 'partner'
            : 'follow',
      status: entry.status,
      actor: typeof entry.actor === 'string' ? entry.actor : '团队成员',
      role: typeof entry.role === 'string' ? entry.role : '动态',
      time: entry.time,
      dateTime: entry.dateTime ?? account.updatedAt,
      fullText: entry.fullText,
    }));

  const seen = new Set<string>();
  const combined: CockpitTimelineItem[] = [];
  for (const item of [...optimisticNotes, ...mappedServer, ...fallback]) {
    const key = item.eventKey ? `ek:${item.eventKey}` : `id:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(item);
  }
  return combined.sort((a, b) => Date.parse(b.dateTime) - Date.parse(a.dateTime));
}

function CollapsibleTimelineText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > 54;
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
          onClick={() => setExpanded(prev => !prev)}
        >
          {expanded ? '收起' : '展开全文'}
        </Button>
      )}
    </div>
  );
}

function CockpitTimelineList({
  entries,
  label,
  canRetract,
  retractingKey,
  onRetract,
}: {
  entries: readonly CockpitTimelineItem[];
  label: string;
  canRetract: boolean;
  retractingKey: string | null;
  onRetract(eventKey: string): void;
}) {
  if (entries.length === 0) {
    return <span className="sw-crm-cell-sub">暂无动态记录</span>;
  }
  return (
    <ol aria-label={label} data-slot="timeline-list" className="sw-rc-timeline">
      {entries.map(entry => (
        <li key={entry.id} data-status={entry.status}>
          <div className="sw-rc-event">
            <strong>{entry.actor}</strong>
            <span className="sw-rc-tag">{entry.role}</span>
            <time dateTime={entry.dateTime}>{entry.time}</time>
            {canRetract && entry.retractable && entry.eventKey && (
              <Button
                type="button"
                variant="link"
                size="sm"
                className="sw-crm-inline-link-btn"
                disabled={retractingKey === entry.eventKey}
                onClick={() => onRetract(entry.eventKey!)}
              >
                {retractingKey === entry.eventKey ? '撤回中…' : '30 分钟内撤回'}
              </Button>
            )}
          </div>
          <div className="sw-rc-event-detail">
            <CollapsibleTimelineText text={entry.fullText} />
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
  const [optimisticNotes, setOptimisticNotes] = useState<CockpitTimelineItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  // Left-column inline edit & dialogs
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<EditDraft | null>(
    initialAccount ? draftFromAccount(initialAccount) : null,
  );
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const [returnId, setReturnId] = useState<string | null>(null);
  const [createDealOpen, setCreateDealOpen] = useState(false);
  const [createBlockerOpen, setCreateBlockerOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);

  // Center-column AI Q&A & Quick Follow-up & Timeline
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiAsking, setAiAsking] = useState(false);
  const [aiAnswer, setAiAnswer] = useState<AccountAiAnswerResponse | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const [followNote, setFollowNote] = useState('');
  const [submittingNote, setSubmittingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [retractingKey, setRetractingKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('all');

  const stars = useAccountStars();
  const followupInputRef = useRef<HTMLTextAreaElement | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    setDetail(null);
    setContacts([]);
    setDeals([]);
    setTreeRoots([]);
    setServerTimeline([]);
    setOptimisticNotes([]);
    setDraft(initialAccount?.id === accountId ? draftFromAccount(initialAccount) : null);
    setEditing(false);
    setEditError(null);
    setEditNotice(null);
    setReturnId(null);
    setCreateDealOpen(false);
    setCreateBlockerOpen(false);
    setTransferOpen(false);
    setMergeOpen(false);
    setEvidenceOpen(false);
    setAiQuestion('');
    setAiAnswer(null);
    setAiError(null);
    setFollowNote('');
    setNoteError(null);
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
      fetchDealTimeline({ accountId }, controller.signal).catch(() => null),
      fetchAccountTree(accountId, controller.signal).catch(() => null),
    ])
      .then(([detailResp, contactsResp, dealsResp, timelineResp, treeResp]) => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setDetail(detailResp);
        setContacts(Array.isArray(contactsResp?.items) ? contactsResp.items : []);
        setDeals(Array.isArray(dealsResp?.items) ? dealsResp.items : []);
        setServerTimeline(Array.isArray(timelineResp?.items) ? timelineResp.items : []);
        setTreeRoots(Array.isArray(treeResp?.roots) ? treeResp.roots : []);
        setOptimisticNotes([]);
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
  const openBlockerTotal = useMemo(
    () => openDeals.reduce((sum, d) => sum + (d.openBlockerCount ?? 0), 0),
    [openDeals],
  );

  function handleNavigateAccount(event: React.MouseEvent, targetId: string, path: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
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

  function focusFollowupInput() {
    const el = followupInputRef.current;
    if (!el) return;
    el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    el.focus();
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
      setEditing(false);
      setEditNotice('核心属性已保存。');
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
        setEditing(false);
        setEditError('该客户档案已被他人更新，已自动回滚为最新数据，请确认后重新编辑。');
      } else {
        setEditError(err instanceof CrmApiError ? err.message : '保存核心属性失败，请稍后重试');
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleAskAi(event: React.FormEvent) {
    event.preventDefault();
    if (!account || aiAsking) return;
    const q = aiQuestion.trim();
    if (!q) {
      setAiError('请先输入想了解的客户问题');
      return;
    }
    setAiAsking(true);
    setAiError(null);
    try {
      const res = await askAccountAi({ accountId: account.id, question: q });
      setAiAnswer(res);
    } catch (err) {
      setAiError(err instanceof CrmApiError ? err.message : 'AI 追问暂不可用，请稍后重试');
    } finally {
      setAiAsking(false);
    }
  }

  async function handleAddFollowNote(event: React.FormEvent) {
    event.preventDefault();
    if (!account || writeDisabled || submittingNote) return;
    const text = followNote.trim();
    if (!text) return;

    const eventKey = makeEventKey('acct_note');
    const nowIso = new Date().toISOString();
    const optimisticItem: CockpitTimelineItem = {
      id: `opt-${eventKey}`,
      eventKey,
      category: 'follow',
      status: 'comment',
      actor: formatAccountOwner(account),
      role: '客户跟进',
      time: formatDateTime(nowIso),
      dateTime: nowIso,
      fullText: text,
      retractable: true,
    };

    setOptimisticNotes(prev => [optimisticItem, ...prev]);
    setFollowNote('');
    setNoteError(null);
    setSubmittingNote(true);
    try {
      await addTimelineNote({ accountId: account.id, eventKey, note: text });
      setDetail(prev =>
        prev
          ? {
              ...prev,
              account: { ...prev.account, lastFollowAt: nowIso, lastNote: text },
            }
          : prev,
      );
      onMutated();
      fetchDealTimeline({ accountId: account.id })
        .then(res => {
          if (Array.isArray(res?.items)) {
            setServerTimeline(res.items);
            setOptimisticNotes(prev => prev.filter(item => item.eventKey !== eventKey));
          }
        })
        .catch(() => {
          // Keep optimistic entry visible if background refresh fails
        });
    } catch (err) {
      setOptimisticNotes(prev => prev.filter(item => item.eventKey !== eventKey));
      setFollowNote(text);
      setNoteError(err instanceof CrmApiError ? err.message : '记录跟进失败，请稍后重试');
    } finally {
      setSubmittingNote(false);
    }
  }

  async function handleRetractNote(eventKey: string) {
    if (!account || writeDisabled || retractingKey) return;
    setRetractingKey(eventKey);
    setNoteError(null);
    try {
      await retractTimelineNote({ accountId: account.id, eventKey });
      setOptimisticNotes(prev => prev.filter(item => item.eventKey !== eventKey));
      setServerTimeline(prev => prev.filter(item => item.eventKey !== eventKey));
    } catch (err) {
      setNoteError(err instanceof CrmApiError ? err.message : '撤回跟进失败');
    } finally {
      setRetractingKey(null);
    }
  }

  const timelineEntries = useMemo(
    () =>
      account
        ? mergeCockpitTimeline(account, detail, contacts, serverTimeline, optimisticNotes)
        : [],
    [account, detail, contacts, serverTimeline, optimisticNotes],
  );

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
        <CockpitTimelineList
          entries={timelineEntries}
          label="客户全部动态时间轴"
          canRetract={!writeDisabled}
          retractingKey={retractingKey}
          onRetract={key => void handleRetractNote(key)}
        />
      ),
    },
    {
      id: 'follow',
      label: '客户跟进',
      count: followEntries.length,
      content: (
        <CockpitTimelineList
          entries={followEntries}
          label="客户跟进记录"
          canRetract={!writeDisabled}
          retractingKey={retractingKey}
          onRetract={key => void handleRetractNote(key)}
        />
      ),
    },
    {
      id: 'partner',
      label: '工作伙伴留痕',
      count: partnerEntries.length,
      content: (
        <CockpitTimelineList
          entries={partnerEntries}
          label="工作伙伴留痕"
          canRetract={false}
          retractingKey={null}
          onRetract={() => {}}
        />
      ),
    },
    {
      id: 'deal',
      label: '商机推进',
      count: dealEntries.length,
      content: (
        <CockpitTimelineList
          entries={dealEntries}
          label="商机推进动态"
          canRetract={false}
          retractingKey={null}
          onRetract={() => {}}
        />
      ),
    },
    {
      id: 'erp',
      label: '外部订单',
      count: erpEntries.length,
      content: (
        <CockpitTimelineList
          entries={erpEntries}
          label="外部订单同步记录"
          canRetract={false}
          retractingKey={null}
          onRetract={() => {}}
        />
      ),
    },
  ];

  // Aggregated real data for center AI 10-second summary card
  const health = accountHealth(account);
  const staleDays = Math.max(
    0,
    Math.floor((Date.now() - Date.parse(account.lastFollowAt ?? account.createdAt)) / DAY_MS),
  );
  const rhythmLine = account.lastFollowAt
    ? `近 14 天沟通节奏：末次跟进 ${formatRelativeTime(account.lastFollowAt)}${account.lastNote ? ` · ${account.lastNote}` : ''}${staleDays >= STALE_DAYS ? `（已 ${staleDays} 天未跟进）` : '（节奏正常）'}`
    : `近 14 天沟通节奏：尚未登记跟进（建档 ${staleDays} 天），建议尽快安排首次拜访。`;
  const dealLine =
    openDeals.length > 0
      ? `在途商机与卡点：在途 ${openDeals.length} 笔（合计 ${formatCurrencyAmount(openDeals.reduce((s, d) => s + d.amount, 0))}）${openBlockerTotal > 0 ? `，含 ${openBlockerTotal} 项未决跨部门卡点` : '，当前无未决卡点'}。`
      : `在途商机与卡点：${formatOpenDeals(account)}，当前无未决卡点。`;
  const erpLine =
    account.erpSummary.historicalDealAmount > 0
      ? `近 730 天 ERP 成交与保护：累计成交 ${formatClosedDeals(account)}${account.erpSummary.lastDealAt ? `（最近 ${formatShortDate(account.erpSummary.lastDealAt)}）` : ''} · ${formatPoolProtection(account)}。`
      : `近 730 天 ERP 成交与保护：暂无历史实账成交 · ${formatPoolProtection(account)}。`;

  const evidenceItems = [
    `客户主档更新于 ${formatShortDate(account.updatedAt)}`,
    `时间轴动态 ${timelineEntries.length} 条（跟进 ${followEntries.length} 条）`,
    `在途商机 ${openDeals.length} 笔${openBlockerTotal > 0 ? ` / 未决卡点 ${openBlockerTotal} 项` : ''}`,
    `ERP 实账${account.erpSummary.bpCode ? `（${account.erpSummary.bpCode}）` : ''} · ${formatPoolProtection(account)}`,
  ];

  const parentRef = detail?.parent ?? null;
  const parentName = parentRef && !parentRef.masked ? parentRef.name?.trim() ?? '' : '';
  const parentHref = parentRef && parentName ? accountDetailPath(parentRef.id) : null;
  const orgLabel = [account.bgName, account.buName].filter(Boolean).join(' / ');
  const equityAndLine = [OWNERSHIP_LABELS[account.ownershipType], formatProductLineLabel(account.productLine)]
    .filter(Boolean)
    .join(' · ');
  const legalEntityName = account.legalEntityName?.trim() ?? '';
  const showLegalEntity = Boolean(legalEntityName && legalEntityName !== account.name.trim());
  const receivable180d = account.erpSummary.receivable180d;

  const facts: Array<{ label: string; value: React.ReactNode; numeric?: boolean; editable?: boolean }> = [
    {
      label: '客户分级',
      value: `${account.grade} 级${account.status !== 'active' ? ` · ${ACCOUNT_STATUS_LABELS[account.status]}` : ''}`,
    },
  ];
  if (parentRef) {
    if (parentRef.masked) {
      facts.push({ label: '上级集团', value: '跨区集团（已脱敏）' });
    } else if (parentHref) {
      facts.push({
        label: '上级集团',
        value: (
          <a
            href={parentHref}
            className="sw-crm-name-link"
            style={{ textDecoration: 'none', color: 'var(--sw-accent, var(--primary))' }}
            onClick={event => handleNavigateAccount(event, parentRef.id, parentHref)}
          >
            {parentName} →
          </a>
        ),
      });
    }
  }
  if (orgLabel) {
    facts.push({ label: '所属组织（BG / BU）', value: orgLabel, editable: true });
  }
  if (equityAndLine) {
    facts.push({ label: '股权与产线', value: equityAndLine, editable: true });
  }
  facts.push({ label: '负责人', value: formatAccountOwner(account) });
  if (receivable180d !== undefined && receivable180d > 0) {
    facts.push({ label: '近 180 天应收', value: formatCurrencyAmount(receivable180d), numeric: true });
  }
  facts.push({ label: '核心适配产线', value: formatProductLineLabel(account.productLine) });
  if (account.lastFollowAt) {
    facts.push({ label: '末次跟进', value: formatShortDate(account.lastFollowAt), numeric: true });
  }
  if (showLegalEntity) {
    facts.push({ label: '签约法人', value: legalEntityName, editable: true });
  }

  const riskInsight = buildAccountRiskInsight(account, loading ? undefined : contacts);
  const starred = stars.isStarred(account.id);

  function openInlineEdit() {
    if (!account) return;
    setDraft(draftFromAccount(account));
    setEditing(true);
    setEditError(null);
  }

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
      id: 'core-attributes',
      title: '核心属性',
      content: (
        <div className="sw-crm-stack" data-slot="full-detail-master-profile">
          {editError && <Alert variant="destructive" role="alert">{editError}</Alert>}
          {editNotice && <Alert role="status">{editNotice}</Alert>}

          {editing && draft ? (
            <form className="sw-crm-stack" onSubmit={handleSaveProfile} data-slot="account-inline-edit-form">
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-name">
                  客户名称
                </label>
                <Input
                  id="full-edit-name"
                  value={draft.name}
                  onChange={e => setDraft(prev => (prev ? { ...prev, name: e.target.value } : prev))}
                />
              </div>
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-legal">
                  签约法人主体
                </label>
                <Input
                  id="full-edit-legal"
                  value={draft.legalEntityName}
                  onChange={e =>
                    setDraft(prev => (prev ? { ...prev, legalEntityName: e.target.value } : prev))
                  }
                />
              </div>
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-bg">
                  BG 事业群
                </label>
                <Input
                  id="full-edit-bg"
                  value={draft.bgName}
                  onChange={e => setDraft(prev => (prev ? { ...prev, bgName: e.target.value } : prev))}
                />
              </div>
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-bu">
                  BU 业务单元
                </label>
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
                    setEditing(false);
                    setEditError(null);
                  }}
                >
                  取消
                </Button>
                <Button type="submit" variant="outline" size="sm" disabled={saving}>
                  {saving ? '保存中…' : '保存属性'}
                </Button>
              </div>
            </form>
          ) : (
            <dl className="sw-crm-core-attrs" data-slot="account-basic-info">
              {facts.map(fact => (
                <div key={fact.label} className="sw-crm-core-attr-row">
                  <div className="sw-crm-core-attr-main">
                    <dt>{fact.label}</dt>
                    <dd className={fact.numeric ? 'sw-crm-num' : undefined}>{fact.value}</dd>
                  </div>
                  {fact.editable && !writeDisabled && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="sw-crm-attr-edit-btn"
                      aria-label={`编辑${fact.label}`}
                      onClick={openInlineEdit}
                    >
                      编辑
                    </Button>
                  )}
                </div>
              ))}
            </dl>
          )}
        </div>
      ),
    },
  ];

  const centerTopSlot = (
    <div className="sw-crm-center-top" data-slot="account-center-top">
      {/* 1. Wide AI 10-second summary + Ask AI card */}
      <section className="sw-crm-ai-cockpit-card" data-slot="account-ai-cockpit-card" aria-label="AI 10 秒近况速览">
        <div className="sw-crm-ai-cockpit-head">
          <div className="sw-crm-inline-row">
            <Sparkles size={15} className="sw-crm-ai-icon" aria-hidden />
            <strong>AI 10 秒近况速览</strong>
            <span className="sw-crm-cell-sub sw-crm-num">
              更新于 {formatRelativeTime(account.updatedAt) || formatShortDate(account.updatedAt)}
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
          </Button>
        </div>

        <div className="sw-crm-ai-cockpit-lines">
          <p>{rhythmLine}</p>
          <p>{dealLine}</p>
          <p>{erpLine}</p>
        </div>

        {evidenceOpen && (
          <ul className="sw-crm-ai-evidence-list" data-slot="account-ai-evidence">
            {evidenceItems.map(item => (
              <li key={item} className="sw-crm-cell-sub">{item}</li>
            ))}
          </ul>
        )}

        <form className="sw-crm-ai-ask-row" onSubmit={handleAskAi} data-slot="account-ai-ask-form">
          <Input
            aria-label="向 AI 追问该客户"
            placeholder="向 AI 追问该客户（如：账期、未决卡点、历史成交）..."
            value={aiQuestion}
            onChange={e => setAiQuestion(e.target.value)}
            disabled={aiAsking || readOnly}
          />
          <Button type="submit" variant="outline" size="sm" disabled={aiAsking || readOnly}>
            {aiAsking ? '思考中…' : '提问'}
          </Button>
        </form>

        {aiError && <Alert variant="destructive" role="alert">{aiError}</Alert>}
        {aiAnswer && (
          <div className="sw-crm-ai-answer" data-slot="account-ai-answer" role="status">
            <p className="sw-crm-ai-answer-text">{aiAnswer.answer}</p>
            <div className="sw-crm-ai-answer-meta sw-crm-cell-sub">
              <span>依据：{aiAnswer.sources.join(' / ')}</span>
              {aiAnswer.mode === 'local' && <span>本地聚合速答</span>}
            </div>
          </div>
        )}
      </section>

      {/* 2. Quick follow-up composer with the SOLE primary button on screen */}
      <form
        className="sw-crm-quick-followup"
        data-slot="account-quick-followup"
        onSubmit={handleAddFollowNote}
      >
        <Textarea
          ref={followupInputRef}
          rows={2}
          aria-label="快捷记跟进"
          placeholder="随手记一句跟进结论，直接写入统一时间轴..."
          value={followNote}
          onChange={e => setFollowNote(e.target.value)}
          disabled={writeDisabled || submittingNote}
        />
        {noteError && <Alert variant="destructive" role="alert">{noteError}</Alert>}
        <div className="sw-crm-quick-followup-footer">
          <span className="sw-crm-cell-sub">
            {writeDisabled ? '当前为只读模式，不可写入跟进' : '提交后自动刷新末次跟进时间并记入审计'}
          </span>
          <Button
            type="submit"
            variant="default"
            size="sm"
            disabled={writeDisabled || !followNote.trim() || submittingNote}
          >
            {submittingNote ? '写入中…' : '记入时间轴'}
          </Button>
        </div>
      </form>
    </div>
  );

  return (
    <div className="sw-crm-full-detail-shell" data-slot="account-full-detail-panel">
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

      {!writeDisabled && (
        <>
          <AccountCreateDealDialog
            open={createDealOpen}
            account={account}
            onClose={() => setCreateDealOpen(false)}
            onCreated={created => {
              setDeals(prev => [created, ...prev]);
              setEditNotice(`已新建商机「${created.name}」。`);
              onMutated();
            }}
          />
          <AccountCreateBlockerDialog
            open={createBlockerOpen}
            openDeals={openDeals}
            onClose={() => setCreateBlockerOpen(false)}
            onCreated={() => {
              setEditNotice('已挂起跨部门卡点。');
              setReloadTick(n => n + 1);
            }}
          />
          <AccountTransferDialog
            open={transferOpen}
            account={account}
            onClose={() => setTransferOpen(false)}
            onTransferred={() => {
              setEditNotice('已完成负责人交接。');
              setReloadTick(n => n + 1);
              onMutated();
            }}
          />
          <AccountMergeDialog
            open={mergeOpen}
            account={account}
            onClose={() => setMergeOpen(false)}
            onMerged={target => {
              setEditNotice(`已合并至「${target.name}」。`);
              onMutated(target);
              if (onOpenAccount) onOpenAccount(target.id);
              else onBack();
            }}
          />
        </>
      )}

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
            <StatusPill tone={account.isGroup ? 'info' : ACCOUNT_STATUS_TONES[account.status]}>
              {account.isGroup ? '集团母档' : `${account.grade} 级客户`}
            </StatusPill>
            <StatusPill tone={health.tone}>{health.label}</StatusPill>
          </div>
        }
        onBack={onBack}
        backLabel="返回客户列表"
        actions={
          !writeDisabled ? (
            <div className="sw-crm-quick-circles" data-slot="account-quick-circles">
              <button
                type="button"
                className="sw-crm-quick-circle-btn"
                onClick={focusFollowupInput}
              >
                <span className="sw-crm-quick-circle-icon" aria-hidden>
                  <MessageSquarePlus size={16} />
                </span>
                <span>记跟进</span>
              </button>
              <button
                type="button"
                className="sw-crm-quick-circle-btn"
                disabled={!account.signable}
                title={account.signable ? '新建商机' : '集团母档或非合作中客户不可直接建商机'}
                onClick={() => setCreateDealOpen(true)}
              >
                <span className="sw-crm-quick-circle-icon" aria-hidden>
                  <Briefcase size={16} />
                </span>
                <span>建商机</span>
              </button>
              <button
                type="button"
                className="sw-crm-quick-circle-btn"
                onClick={() => setCreateBlockerOpen(true)}
              >
                <span className="sw-crm-quick-circle-icon" aria-hidden>
                  <Flag size={16} />
                </span>
                <span>挂卡点</span>
              </button>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="sw-crm-quick-circle-btn"
                    aria-label="更多操作"
                  >
                    <span className="sw-crm-quick-circle-icon" aria-hidden>
                      <MoreHorizontal size={16} />
                    </span>
                    <span>更多</span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" aria-label="客户更多操作">
                  <DropdownMenuItem onSelect={openInlineEdit}>
                    编辑核心属性
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setTransferOpen(true)}>
                    交接负责人
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setMergeOpen(true)}>
                    合并客户
                  </DropdownMenuItem>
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
        composer={centerTopSlot}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        related={
          <div className="sw-crm-stack">
            <AccountOpenDealsSection
              deals={deals}
              loading={loading}
              canCreate={!writeDisabled && account.signable}
              onCreateClick={() => setCreateDealOpen(true)}
            />

            <AccountHierarchyPathSection
              account={account}
              detail={detail}
              roots={treeRoots}
              onNavigateAccount={handleNavigateAccount}
            />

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
