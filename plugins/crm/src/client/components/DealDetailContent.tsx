import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  CommentThread,
  MentionComposer,
  TimelineList,
  type CommentItem,
  type MentionCandidate,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  Checkbox,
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
} from '@soundworkbench/workbench-kit/patterns';
import { CONTACT_DECISIONS, type ContactDecision } from '../../shared/account-domain';
import { BLOCKER_PRIORITIES, isClosed, type BlockerPriority } from '../../shared/deal-domain';
import {
  addTimelineNote,
  createBlocker,
  createContact,
  CrmApiError,
  fetchContacts,
  nudgeBlocker,
  revealContact,
  setDealContacts,
  setDealItems,
  undoPartnerFollowup,
  updateDeal,
  type ContactRecord,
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
  dedupeById,
  findUndoableFollowupId,
  formatDealAccountLabel,
  formatDealMoney,
  formatDealOwnerLabel,
  formatExpectedMonth,
  hasDealAction,
  toDealComments,
  toDealTimelineItems,
} from '../deal-helpers';
import { formatDateTime, formatProductLineLabel, formatShortDate } from '../lead-helpers';
import { DealSamplesSection } from '../modules/deal-samples-forecast/DealSamplesSection';

const DECISION_OPTIONS = CONTACT_DECISIONS.map(role => ({ value: role, label: role }));
const BLOCKER_PRIORITY_OPTIONS = BLOCKER_PRIORITIES.map(p => ({
  value: p,
  label: BLOCKER_PRIORITY_LABELS[p],
}));

interface EditableLineItem {
  localId: string;
  productLine: string;
  product: string;
  spec: string;
  isNonstandard: boolean;
  quantity: string;
  unitPrice: string;
}

interface ContactDraft {
  name: string;
  title: string;
  decisionRole: ContactDecision;
  phone: string;
  imHandle: string;
  email: string;
}

const EMPTY_CONTACT_DRAFT: ContactDraft = {
  name: '',
  title: '',
  decisionRole: '日常对接',
  phone: '',
  imHandle: '',
  email: '',
};

export interface DealDetailContentProps {
  detail: DealDetailResponse;
  timeline: readonly DealTimelineEntry[];
  metadata: DealMetadata;
  readOnly: boolean;
  onDirtyChange?(dirty: boolean): void;
  onReload(): void;
  onDealPatched?(deal: DealRecord): void;
  sections?: 'all' | 'overview' | 'items-blockers' | 'items' | 'blockers' | 'contacts' | 'timeline' | 'comments';
  openBlockerTrigger?: number;
  openContactTrigger?: number;
}

export function DealDetailContent({
  detail,
  timeline,
  metadata,
  readOnly,
  onDirtyChange,
  onReload,
  onDealPatched,
  sections = 'all',
  openBlockerTrigger = 0,
  openContactTrigger = 0,
}: DealDetailContentProps) {
  const { deal } = detail;
  const closed = isClosed(deal.stage);
  const canWrite = !readOnly && hasDealAction(metadata, 'deal.write');
  const canBlocker = !readOnly && hasDealAction(metadata, 'deal.blocker');
  const canNudge = !readOnly && hasDealAction(metadata, 'deal.nudge');

  // Basic editable fields (tracks dirty state for drawer guard)
  const [amountInput, setAmountInput] = useState(String(deal.amount ?? 0));
  const [expectedEndInput, setExpectedEndInput] = useState(
    deal.expectedEndDate ? deal.expectedEndDate.slice(0, 10) : '',
  );
  const [nextActionInput, setNextActionInput] = useState(deal.nextAction ?? '');
  const [nextDueInput, setNextDueInput] = useState(
    deal.nextActionDueAt ? deal.nextActionDueAt.slice(0, 10) : '',
  );
  const [savingFields, setSavingFields] = useState(false);

  // Line items editor
  const [itemRows, setItemRows] = useState<EditableLineItem[]>([]);
  const [savingItems, setSavingItems] = useState(false);

  // Blocker creation & nudge
  const [blockerOpen, setBlockerOpen] = useState(false);
  const [blockerTitle, setBlockerTitle] = useState('');
  const [blockerDept, setBlockerDept] = useState('技术支持部');
  const [blockerAssignee, setBlockerAssignee] = useState('');
  const [blockerDue, setBlockerDue] = useState('');
  const [blockerPriority, setBlockerPriority] = useState<BlockerPriority>('medium');
  const [blockerDesc, setBlockerDesc] = useState('');
  const [blockerBusy, setBlockerBusy] = useState(false);
  const [nudgingId, setNudgingId] = useState<string | null>(null);

  // Contacts inline add / paste / link / reveal
  const [accountContacts, setAccountContacts] = useState<ContactRecord[]>([]);
  const [contactAddOpen, setContactAddOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [contactDraft, setContactDraft] = useState<ContactDraft>(EMPTY_CONTACT_DRAFT);
  const [contactBusy, setContactBusy] = useState(false);
  const [revealedMap, setRevealedMap] = useState<Record<string, RevealContactResponse>>({});
  const [revealingId, setRevealingId] = useState<string | null>(null);

  // Internal comments / timeline note
  const [commentValue, setCommentValue] = useState('');
  const [commentMentions, setCommentMentions] = useState<string[]>([]);
  const [commentBusy, setCommentBusy] = useState(false);
  const [aiFactorsOpen, setAiFactorsOpen] = useState(false);
  const [samplesDirty, setSamplesDirty] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const blockerTitleInputRef = useRef<HTMLInputElement>(null);
  const contactNameInputRef = useRef<HTMLInputElement>(null);
  const lastBlockerTriggerRef = useRef(0);
  const lastContactTriggerRef = useRef(0);

  useEffect(() => {
    if (openBlockerTrigger > 0 && openBlockerTrigger !== lastBlockerTriggerRef.current && canBlocker && !closed) {
      lastBlockerTriggerRef.current = openBlockerTrigger;
      setBlockerOpen(true);
    }
  }, [openBlockerTrigger, canBlocker, closed]);

  useEffect(() => {
    if (blockerOpen && openBlockerTrigger > 0 && blockerTitleInputRef.current) {
      blockerTitleInputRef.current.focus();
      blockerTitleInputRef.current.scrollIntoView?.({ block: 'nearest' });
    }
  }, [blockerOpen, openBlockerTrigger]);

  useEffect(() => {
    if (openContactTrigger > 0 && openContactTrigger !== lastContactTriggerRef.current && canWrite) {
      lastContactTriggerRef.current = openContactTrigger;
      setContactAddOpen(true);
    }
  }, [openContactTrigger, canWrite]);

  useEffect(() => {
    if (contactAddOpen && openContactTrigger > 0 && contactNameInputRef.current) {
      contactNameInputRef.current.focus();
      contactNameInputRef.current.scrollIntoView?.({ block: 'nearest' });
    }
  }, [contactAddOpen, openContactTrigger]);

  useEffect(() => {
    setAmountInput(String(deal.amount ?? 0));
    setExpectedEndInput(deal.expectedEndDate ? deal.expectedEndDate.slice(0, 10) : '');
    setNextActionInput(deal.nextAction ?? '');
    setNextDueInput(deal.nextActionDueAt ? deal.nextActionDueAt.slice(0, 10) : '');
    setItemRows(
      detail.items.map(item => ({
        localId: item.id,
        productLine: item.productLine,
        product: item.product,
        spec: item.spec ?? '',
        isNonstandard: item.isNonstandard,
        quantity: String(item.quantity),
        unitPrice: String(item.unitPrice),
      })),
    );
    setRevealedMap({});
    setAiFactorsOpen(false);
    setError(null);
    setNotice(null);
  }, [deal.id, deal.version, detail.items]);

  useEffect(() => {
    if (sections !== 'all' && sections !== 'contacts') return;
    if (!deal.accountId || deal.account?.masked) return;
    const controller = new AbortController();
    fetchContacts(deal.accountId, controller.signal)
      .then(res => {
        if (!controller.signal.aborted) setAccountContacts(res.items);
      })
      .catch(() => {
        // Ignore if user has no account contacts read access
      });
    return () => controller.abort();
  }, [deal.accountId, deal.account?.masked, sections]);

  const fieldsDirty =
    amountInput !== String(deal.amount ?? 0) ||
    expectedEndInput !== (deal.expectedEndDate ? deal.expectedEndDate.slice(0, 10) : '') ||
    nextActionInput !== (deal.nextAction ?? '') ||
    nextDueInput !== (deal.nextActionDueAt ? deal.nextActionDueAt.slice(0, 10) : '') ||
    commentValue.trim().length > 0 ||
    blockerOpen ||
    contactAddOpen ||
    samplesDirty;

  useEffect(() => {
    onDirtyChange?.(fieldsDirty);
  }, [fieldsDirty, onDirtyChange]);

  const lineOptions = useMemo(
    () =>
      metadata.productLines.map(code => ({
        value: code,
        label: formatProductLineLabel(code),
      })),
    [metadata.productLines],
  );

  const computedItemsTotal = useMemo(() => {
    return itemRows.reduce((sum, row) => {
      const q = Number(row.quantity) || 0;
      const p = Number(row.unitPrice) || 0;
      return sum + q * p;
    }, 0);
  }, [itemRows]);

  const timelineItems = useMemo(() => toDealTimelineItems(timeline), [timeline]);
  const comments = useMemo(() => toDealComments(timeline), [timeline]);
  const uniqueContacts = useMemo(() => dedupeById(detail.contacts), [detail.contacts]);
  const uniqueBlockers = useMemo(() => dedupeById(detail.blockers), [detail.blockers]);
  const mentionCandidates: MentionCandidate[] = useMemo(
    () => [
      { id: deal.ownerId, name: formatDealOwnerLabel(deal), role: '商机负责人' },
      ...uniqueBlockers.map(b => ({
        id: b.assigneeId,
        name: b.assigneeName?.trim() || '待指定',
        department: b.targetDepartment,
      })),
    ],
    [deal, uniqueBlockers],
  );

  async function handleSaveFields(event: React.FormEvent) {
    event.preventDefault();
    const baseAmount = String(deal.amount ?? 0);
    const baseExpectedEnd = deal.expectedEndDate ? deal.expectedEndDate.slice(0, 10) : '';
    const baseNextAction = deal.nextAction ?? '';
    const baseNextDue = deal.nextActionDueAt ? deal.nextActionDueAt.slice(0, 10) : '';

    const payload: Parameters<typeof updateDeal>[0] = {
      dealId: deal.id,
      version: deal.version,
    };
    let changed = false;
    if (nextActionInput !== baseNextAction) {
      payload.nextAction = nextActionInput.trim() || null;
      changed = true;
    }
    if (nextDueInput !== baseNextDue) {
      payload.nextActionDueAt = nextDueInput ? new Date(nextDueInput).toISOString() : null;
      changed = true;
    }
    if (!closed) {
      if (amountInput !== baseAmount) {
        payload.amount = amountInput.trim() || '0';
        changed = true;
      }
      if (expectedEndInput !== baseExpectedEnd) {
        payload.expectedEndDate = expectedEndInput ? new Date(expectedEndInput).toISOString() : null;
        changed = true;
      }
    }
    if (!changed) {
      setNotice('未检测到修改，无需保存');
      return;
    }

    setSavingFields(true);
    setError(null);
    setNotice(null);
    try {
      const res = await updateDeal(payload);
      onDealPatched?.(res.deal);
      setNotice('商机信息已保存');
      onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存商机失败');
    } finally {
      setSavingFields(false);
    }
  }

  async function handleSaveItems() {
    setSavingItems(true);
    setError(null);
    setNotice(null);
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
      onDealPatched?.(res.deal);
      setNotice('意向产品明细已保存');
      onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存产品明细失败');
    } finally {
      setSavingItems(false);
    }
  }

  async function handleCreateBlocker(event: React.FormEvent) {
    event.preventDefault();
    if (!blockerTitle.trim() || !blockerDept.trim() || !blockerAssignee.trim() || !blockerDue) {
      setError('请填写卡点标题、目标部门、处理人编号与约定解决日期');
      return;
    }
    setBlockerBusy(true);
    setError(null);
    setNotice(null);
    try {
      await createBlocker({
        dealId: deal.id,
        title: blockerTitle.trim(),
        description: blockerDesc.trim() || null,
        targetDepartment: blockerDept.trim(),
        assigneeId: blockerAssignee.trim(),
        dueDate: new Date(blockerDue).toISOString(),
        priority: blockerPriority,
      });
      setBlockerOpen(false);
      setBlockerTitle('');
      setBlockerDesc('');
      setNotice('跨部门卡点已创建并通知处理人');
      onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建卡点失败');
    } finally {
      setBlockerBusy(false);
    }
  }

  async function handleNudge(blocker: DealBlocker) {
    setNudgingId(blocker.id);
    setError(null);
    setNotice(null);
    try {
      const res = await nudgeBlocker({ blockerId: blocker.id });
      const targetName = blocker.assigneeName?.trim() || '处理人';
      if (res.notice?.status === 'deferred' && res.notice.deliverAt) {
        setNotice(
          `已登记超期催办，当前处于 21:00–09:00 静默时段，将于 ${formatDateTime(res.notice.deliverAt)} 自动送达${targetName}`,
        );
      } else {
        setNotice(`已向${targetName}发送超期催办提醒`);
      }
      onReload();
    } catch (err) {
      if (err instanceof CrmApiError && (err.status === 429 || err.code === 'NUDGE_LIMIT')) {
        setError('24 小时内已催办过该卡点，请稍后再试');
      } else {
        setError(err instanceof Error ? err.message : '催办失败，请稍后重试');
      }
    } finally {
      setNudgingId(null);
    }
  }

  function handleParsePasteCard() {
    if (!pasteText.trim()) {
      setError('请先粘贴名片或联系人文本');
      return;
    }
    const parsed = parseContactCardText(pasteText);
    setContactDraft(prev => ({
      ...prev,
      name: parsed.name || prev.name,
      title: parsed.title || prev.title,
      phone: parsed.phone || prev.phone,
      email: parsed.email || prev.email,
      imHandle: parsed.imHandle || prev.imHandle,
    }));
    setError(null);
    setNotice('已从名片文本预填联系人信息，请核对后保存');
  }

  async function handleAddAndLinkContact(event: React.FormEvent) {
    event.preventDefault();
    if (!contactDraft.name.trim()) {
      setError('请填写联系人姓名');
      return;
    }
    setContactBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createContact({
        accountId: deal.accountId,
        name: contactDraft.name.trim(),
        title: contactDraft.title.trim() || null,
        decisionRole: contactDraft.decisionRole,
        phone: contactDraft.phone.trim() || null,
        imHandle: contactDraft.imHandle.trim() || null,
        email: contactDraft.email.trim() || null,
      });
      const nextIds = [...new Set([...uniqueContacts.map(c => c.id), created.contact.id])];
      const res = await setDealContacts({
        dealId: deal.id,
        version: deal.version,
        contactIds: nextIds,
      });
      onDealPatched?.(res.deal);
      setContactAddOpen(false);
      setPasteText('');
      setContactDraft(EMPTY_CONTACT_DRAFT);
      setNotice(`已新增并关联联系人「${created.contact.name}」`);
      onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '新增并关联联系人失败');
    } finally {
      setContactBusy(false);
    }
  }

  async function handleToggleLinkContact(contactId: string, linked: boolean) {
    setContactBusy(true);
    setError(null);
    try {
      const currentIds = uniqueContacts.map(c => c.id);
      const nextIds = linked
        ? [...new Set([...currentIds, contactId])]
        : currentIds.filter(id => id !== contactId);
      const res = await setDealContacts({
        dealId: deal.id,
        version: deal.version,
        contactIds: nextIds,
      });
      onDealPatched?.(res.deal);
      setNotice(linked ? '已关联联系人' : '已取消关联联系人');
      onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新关联联系人失败');
    } finally {
      setContactBusy(false);
    }
  }

  async function handleRevealContact(contact: ContactRecord, copyField?: 'phone' | 'email') {
    setRevealingId(contact.id);
    setError(null);
    try {
      const revealed = await revealContact(contact.id);
      setRevealedMap(prev => ({ ...prev, [contact.id]: revealed }));
      if (copyField && typeof navigator !== 'undefined' && navigator.clipboard) {
        const val = copyField === 'phone' ? revealed.phone : revealed.email;
        if (val) await navigator.clipboard.writeText(val).catch(() => {});
        setNotice('已核权记入审计并复制联系方式');
      } else {
        setNotice('已核权记入审计并显示明文联系方式');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '核权查看明文失败');
    } finally {
      setRevealingId(null);
    }
  }

  async function handleSubmitComment(payload: { content: string; mentions: string[] }) {
    if (!payload.content.trim()) return;
    setCommentBusy(true);
    setError(null);
    try {
      const eventKey = `deal-note-${deal.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      await addTimelineNote({
        dealId: deal.id,
        eventKey,
        note: payload.content.trim(),
      });
      setCommentValue('');
      setCommentMentions([]);
      setNotice('内部评论已发布并同步至时间轴');
      onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '发布评论失败');
    } finally {
      setCommentBusy(false);
    }
  }

  async function handleDeleteComment(comment: CommentItem) {
    if (!canWrite) return;
    const followupId = findUndoableFollowupId(timeline, comment.id);
    if (!followupId) return;
    setError(null);
    setNotice(null);
    try {
      await undoPartnerFollowup({ followupId });
      setNotice('已撤回该条记录并同步刷新');
      onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '撤回记录失败，请稍后重试');
    }
  }

  const showOverview = sections === 'all' || sections === 'overview';
  const showItems = sections === 'all' || sections === 'items-blockers' || sections === 'items';
  const showBlockers = sections === 'all' || sections === 'items-blockers' || sections === 'blockers';
  const showContacts = sections === 'all' || sections === 'contacts';
  const showTimeline = sections === 'all' || sections === 'timeline';
  const showComments = sections === 'all' || sections === 'comments';

  const unlinkedAccountContacts = accountContacts.filter(
    c => !uniqueContacts.some(linked => linked.id === c.id),
  );

  return (
    <div className="sw-crm-stack">
      {error && <Alert variant="destructive">{error}</Alert>}
      {notice && <Alert>{notice}</Alert>}

      {showOverview && (
        <section className="sw-crm-drawer-section" aria-label="商机元信息概览">
          <h4 className="sw-crm-drawer-heading">元信息概览</h4>
          <dl className="sw-crm-kv-grid">
            <div className="sw-crm-kv-item">
              <dt>归属客户</dt>
              <dd>{formatDealAccountLabel(deal)}</dd>
            </div>
            <div className="sw-crm-kv-item">
              <dt>关联联系人</dt>
              <dd>
                {uniqueContacts.length > 0
                  ? uniqueContacts.map(c => c.name).join('、')
                  : '暂未关联'}
              </dd>
            </div>
            <div className="sw-crm-kv-item">
              <dt>预计签约</dt>
              <dd className="sw-crm-num">{formatExpectedMonth(deal.expectedEndDate)}</dd>
            </div>
            <div className="sw-crm-kv-item">
              <dt>本阶段停留</dt>
              <dd className="sw-crm-num">{deal.health?.stageWorkdays ?? 0} 天</dd>
            </div>
            <div className="sw-crm-kv-item">
              <dt>负责人 · 管控级别</dt>
              <dd>
                {formatDealOwnerLabel(deal)} · {CONTROL_LEVEL_LABELS[deal.controlLevel]}
              </dd>
            </div>
            <div className="sw-crm-kv-item">
              <dt>产品线 · AI 评分</dt>
              <dd className="sw-crm-num">
                {formatProductLineLabel(deal.productLine)} · {deal.aiScore} 分
              </dd>
            </div>
          </dl>

          {deal.aiScoreFactors.length > 0 && (
            <div className="sw-crm-ai-factors-section" data-testid="deal-drawer-ai-factors">
              <button
                type="button"
                className="sw-crm-ai-factors-trigger"
                aria-expanded={aiFactorsOpen}
                onClick={() => setAiFactorsOpen(prev => !prev)}
              >
                <span className="sw-crm-ai-factors-title">
                  {aiFactorsOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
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
          )}

          {closed && (
            <div className="sw-crm-readonly-banner">
              已结单锁定（原因：{deal.winLossReason || '无'}
              {deal.contractAmount != null ? ` · 签约额 ${formatDealMoney(deal.contractAmount)}` : ''}
              {deal.orderNo ? ` · 订单号 ${deal.orderNo}` : ''}）
            </div>
          )}

          <form onSubmit={handleSaveFields} className="sw-crm-stack">
            <div className="sw-crm-deal-two-col">
              <label className="sw-crm-field">
                <span className="sw-crm-field-label">预估金额（元）{closed ? '（已锁定）' : ''}</span>
                <Input
                  aria-label="编辑预估金额"
                  type="number"
                  min={0}
                  step="0.01"
                  value={amountInput}
                  onChange={e => setAmountInput(e.target.value)}
                  disabled={!canWrite || closed || savingFields}
                />
              </label>
              <label className="sw-crm-field">
                <span className="sw-crm-field-label">预计结单日期{closed ? '（已锁定）' : ''}</span>
                <Input
                  aria-label="编辑预计结单日期"
                  type="date"
                  value={expectedEndInput}
                  onChange={e => setExpectedEndInput(e.target.value)}
                  disabled={!canWrite || closed || savingFields}
                />
              </label>
            </div>
            <div className="sw-crm-deal-two-col">
              <label className="sw-crm-field">
                <span className="sw-crm-field-label">下一步行动</span>
                <Input
                  aria-label="编辑下一步行动"
                  value={nextActionInput}
                  onChange={e => setNextActionInput(e.target.value)}
                  placeholder="填写下一步推进动作"
                  disabled={!canWrite || savingFields}
                />
              </label>
              <label className="sw-crm-field">
                <span className="sw-crm-field-label">下一步到期日</span>
                <Input
                  aria-label="编辑下一步到期日"
                  type="date"
                  value={nextDueInput}
                  onChange={e => setNextDueInput(e.target.value)}
                  disabled={!canWrite || savingFields}
                />
              </label>
            </div>
            {canWrite && (
              <div className="sw-crm-create-footer">
                <Button type="submit" size="sm" variant="outline" disabled={savingFields}>
                  {savingFields ? '保存中…' : '保存基本信息'}
                </Button>
              </div>
            )}
          </form>
        </section>
      )}

      {showOverview && (
        <DealSamplesSection
          dealId={deal.id}
          defaultAssigneeId={deal.ownerId}
          readOnly={readOnly}
          canWrite={canWrite}
          onDirtyChange={setSamplesDirty}
          onSampleMutated={onReload}
        />
      )}

      {showItems && (
          <section className="sw-crm-drawer-section" aria-label="意向产品明细">
            <div className="sw-crm-drawer-heading">
              <span>
                意向产品明细（汇总 <span className="sw-crm-num">{formatDealMoney(computedItemsTotal)}</span>）
              </span>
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
                    + 添加产品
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
              <span className="sw-crm-cell-sub">暂无意向产品明细（进入报价阶段前须至少补充 1 项）</span>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>产品与规格</TableHead>
                    <TableHead>数量 × 单价</TableHead>
                    <TableHead>小计</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {itemRows.map((row, idx) => {
                    const sub = (Number(row.quantity) || 0) * (Number(row.unitPrice) || 0);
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
                                    prev.map(r => (r.localId === row.localId ? { ...r, productLine: val } : r)),
                                  )
                                }
                                options={lineOptions}
                                disabled={!canWrite || closed}
                              />
                              <Input
                                aria-label={`第${idx + 1}行产品名称`}
                                value={row.product}
                                placeholder="产品名称"
                                disabled={!canWrite || closed}
                                onChange={e =>
                                  setItemRows(prev =>
                                    prev.map(r =>
                                      r.localId === row.localId ? { ...r, product: e.target.value } : r,
                                    ),
                                  )
                                }
                              />
                            </div>
                            <div className="sw-crm-inline-row">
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
                                <span>非标</span>
                              </label>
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
      )}

      {showBlockers && (
          <section className="sw-crm-drawer-section" aria-label="跨部门卡点">
            <div className="sw-crm-drawer-heading">
              <span>跨部门卡点（{uniqueBlockers.length}）</span>
              {canBlocker && !closed && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setBlockerOpen(prev => !prev)}
                >
                  {blockerOpen ? '收起表单' : '+ 发起卡点'}
                </Button>
              )}
            </div>

            {blockerOpen && (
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
                    <span className="sw-crm-field-label">处理人编号 *</span>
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
                  <Button type="submit" size="sm" variant="outline" disabled={blockerBusy}>
                    {blockerBusy ? '提交中…' : '提交卡点'}
                  </Button>
                </div>
              </form>
            )}

            {uniqueBlockers.length === 0 ? (
              <span className="sw-crm-cell-sub">当前无跨部门卡点</span>
            ) : (
              <div className="sw-crm-contact-list">
                {uniqueBlockers.map(blocker => (
                  <div key={blocker.id} className="sw-crm-contact-card">
                    <div className="sw-crm-contact-head">
                      <div className="sw-crm-inline-row">
                        <strong>{blocker.title}</strong>
                        <StatusPill tone={blocker.status === 'resolved' ? 'ok' : blocker.pastDue ? 'danger' : 'warn'}>
                          {blocker.status === 'resolved' ? '已解决' : blocker.pastDue ? '已超期' : '处理中'}
                        </StatusPill>
                        <StatusPill tone={BLOCKER_PRIORITY_TONES[blocker.priority]}>
                          {BLOCKER_PRIORITY_LABELS[blocker.priority]}
                        </StatusPill>
                      </div>
                      {blocker.status === 'open' && canNudge && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={nudgingId === blocker.id}
                          onClick={() => void handleNudge(blocker)}
                        >
                          {nudgingId === blocker.id ? '催办中…' : '催办'}
                        </Button>
                      )}
                    </div>
                    <span className="sw-crm-cell-sub">
                      {blocker.targetDepartment} · {blocker.assigneeName?.trim() || '待指定'} · 约定{' '}
                      {formatShortDate(blocker.dueDate)}
                      {blocker.resolution ? ` · 结论：${blocker.resolution}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
      )}

      {showContacts && (
        <section className="sw-crm-drawer-section" aria-label="关联联系人">
          <div className="sw-crm-drawer-heading">
            <span>关联联系人（{uniqueContacts.length}）</span>
            {canWrite && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setContactAddOpen(prev => !prev)}
              >
                {contactAddOpen ? '收起新增' : '+ 新增/粘贴联系人'}
              </Button>
            )}
          </div>

          {contactAddOpen && (
            <form onSubmit={handleAddAndLinkContact} className="sw-crm-surface sw-crm-stack">
              <label className="sw-crm-field">
                <span className="sw-crm-field-label">粘贴名片 / 联系人文本一键预填</span>
                <div className="sw-crm-create-row2">
                  <Textarea
                    aria-label="粘贴名片文本"
                    rows={2}
                    value={pasteText}
                    onChange={e => setPasteText(e.target.value)}
                    placeholder="粘贴姓名、职位、手机号、微信号或邮箱，点击右侧解析预填"
                    disabled={contactBusy}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={contactBusy}
                    onClick={handleParsePasteCard}
                  >
                    解析预填
                  </Button>
                </div>
              </label>
              <div className="sw-crm-create-grid">
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">姓名 *</span>
                  <Input
                    ref={contactNameInputRef}
                    aria-label="联系人姓名"
                    value={contactDraft.name}
                    onChange={e => setContactDraft(prev => ({ ...prev, name: e.target.value }))}
                    disabled={contactBusy}
                  />
                </label>
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">职位</span>
                  <Input
                    aria-label="联系人职位"
                    value={contactDraft.title}
                    onChange={e => setContactDraft(prev => ({ ...prev, title: e.target.value }))}
                    disabled={contactBusy}
                  />
                </label>
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">决策角色</span>
                  <Select
                    label="决策角色"
                    value={contactDraft.decisionRole}
                    onValueChange={val =>
                      setContactDraft(prev => ({ ...prev, decisionRole: val as ContactDecision }))
                    }
                    options={DECISION_OPTIONS}
                    disabled={contactBusy}
                  />
                </label>
              </div>
              <div className="sw-crm-create-grid">
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">手机</span>
                  <Input
                    aria-label="联系人手机"
                    value={contactDraft.phone}
                    onChange={e => setContactDraft(prev => ({ ...prev, phone: e.target.value }))}
                    disabled={contactBusy}
                  />
                </label>
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">IM / 微信</span>
                  <Input
                    aria-label="联系人IM"
                    value={contactDraft.imHandle}
                    onChange={e => setContactDraft(prev => ({ ...prev, imHandle: e.target.value }))}
                    disabled={contactBusy}
                  />
                </label>
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">邮箱</span>
                  <Input
                    aria-label="联系人邮箱"
                    value={contactDraft.email}
                    onChange={e => setContactDraft(prev => ({ ...prev, email: e.target.value }))}
                    disabled={contactBusy}
                  />
                </label>
              </div>
              <div className="sw-crm-create-footer">
                <Button type="submit" size="sm" variant="outline" disabled={contactBusy}>
                  {contactBusy ? '保存中…' : '保存并关联'}
                </Button>
              </div>
            </form>
          )}

          {canWrite && unlinkedAccountContacts.length > 0 && (
            <div className="sw-crm-inline-row">
              <span className="sw-crm-cell-sub">从客户已有联系人快速关联：</span>
              {unlinkedAccountContacts.slice(0, 5).map(c => (
                <Button
                  key={c.id}
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={contactBusy}
                  onClick={() => void handleToggleLinkContact(c.id, true)}
                >
                  + {c.name}
                </Button>
              ))}
            </div>
          )}

          {uniqueContacts.length === 0 ? (
            <span className="sw-crm-cell-sub">暂未关联联系人</span>
          ) : (
            <div className="sw-crm-contact-list">
              {uniqueContacts.map(contact => {
                const revealed = revealedMap[contact.id];
                const phoneVal = revealed?.phone ?? contact.phoneMasked;
                const imVal = revealed?.imHandle ?? contact.imHandleMasked;
                const emailVal = revealed?.email ?? contact.emailMasked;
                const hasContactChannel = Boolean(phoneVal || imVal || emailVal);
                return (
                  <div key={contact.id} className="sw-crm-contact-card">
                    <div className="sw-crm-contact-head">
                      <div className="sw-crm-inline-row">
                        <strong>{contact.name}</strong>
                        {contact.title && <span className="sw-crm-cell-sub">{contact.title}</span>}
                        <StatusPill tone="neutral">{contact.decisionRole}</StatusPill>
                      </div>
                      <div className="sw-crm-inline-row">
                        {!readOnly && hasContactChannel && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={revealingId === contact.id}
                            onClick={() => void handleRevealContact(contact)}
                          >
                            {revealed ? '已显明文' : '核权显隐'}
                          </Button>
                        )}
                        {!readOnly && revealed?.phone && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => void handleRevealContact(contact, 'phone')}
                          >
                            复制手机
                          </Button>
                        )}
                        {canWrite && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={contactBusy}
                            onClick={() => void handleToggleLinkContact(contact.id, false)}
                          >
                            取消关联
                          </Button>
                        )}
                      </div>
                    </div>
                    {hasContactChannel && (
                      <dl className="sw-crm-contact-meta">
                        {phoneVal && (
                          <div>
                            <dt>手机</dt>
                            <dd className="sw-crm-num">{phoneVal}</dd>
                          </div>
                        )}
                        {imVal && (
                          <div>
                            <dt>IM</dt>
                            <dd>{imVal}</dd>
                          </div>
                        )}
                        {emailVal && (
                          <div>
                            <dt>邮箱</dt>
                            <dd>{emailVal}</dd>
                          </div>
                        )}
                      </dl>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {showComments && (
        <section className="sw-crm-drawer-section" aria-label="内部评论">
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
        </section>
      )}

      {showTimeline && (
        <section className="sw-crm-drawer-section" aria-label="共享时间轴">
          <h4 className="sw-crm-drawer-heading">共享时间轴（{timelineItems.length}）</h4>
          {timelineItems.length === 0 ? (
            <span className="sw-crm-cell-sub">暂无时间轴动态</span>
          ) : (
            <TimelineList label="商机共享时间轴" items={timelineItems} />
          )}
        </section>
      )}
    </div>
  );
}
