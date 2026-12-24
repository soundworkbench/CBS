import React, { useEffect, useRef, useState } from 'react';
import { TimelineList } from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  CellCode,
  ConfirmDangerDialog,
  DetailDrawer,
  Input,
  Select,
  StatusPill,
  Textarea,
  WorkbenchError,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import { maskEmail, maskHandle } from '../../shared/account-domain';
import { FINISHED_STATUSES, maskPhone, type LeadStatus } from '../../shared/lead-domain';
import {
  accountDetailPath,
  advanceLeadStage,
  convertLeadToDeal,
  CrmApiError,
  fetchLeadAssignees,
  fetchLeadDetail,
  leaderReassignLead,
  makeEventKey,
  marketConfirmLead,
  registryVerifyLead,
  revealContact,
  scoreLeadAction,
  softDeleteLead,
  updateLead,
  type LeadAssignee,
  type LeadContactPatch,
  type LeadEventRecord,
  type LeadMetadata,
  type LeadRecord,
} from '../api';
import {
  canAdvanceLead,
  canEditLead,
  channelOptions,
  canLeaderReassign,
  canMarketConfirm,
  dispositionsFor,
  formatDateTime,
  formatOwnerLabel,
  formatProductLineLabel,
  formatShortDate,
  formatTwoLevelChannel,
  GRADE_TONES,
  inferEntryMethodLabel,
  leadAttachments,
  mapLeadEventsToTimeline,
  REGISTRY_LABELS,
  STAGE_LABELS,
  STAGE_TONES,
} from '../lead-helpers';
import { LeadDispositionDialog, LeadDispositionMenu, type LeadDispositionKind } from './LeadDisposition';

const REASSIGNABLE: readonly LeadStatus[] = ['pending_dispatch', 'assigned', 'following', 'qualified', 'nurturing'];
const CONVERTIBLE: readonly LeadStatus[] = ['following', 'qualified'];

type AssignPurpose = 'owner' | 'leader';
type ContactForm = Record<'contactName' | 'contactTitle' | 'phone' | 'wechat' | 'email', string>;

const CONTACT_FIELDS: { key: keyof ContactForm; label: string }[] = [
  { key: 'contactName', label: '姓名' },
  { key: 'contactTitle', label: '职位' },
  { key: 'phone', label: '手机' },
  { key: 'wechat', label: '微信' },
  { key: 'email', label: '邮箱' },
];

// Only what the member really typed is sent. Stored contact details stay masked and are never prefilled.
function contactChanges(form: ContactForm, lead: LeadRecord): LeadContactPatch {
  const patch: LeadContactPatch = {};
  const name = form.contactName.trim();
  const title = form.contactTitle.trim();
  if (name && name !== (lead.contactName ?? '')) patch.contactName = name;
  if (title !== (lead.contactTitle ?? '')) patch.contactTitle = title || null;
  for (const key of ['phone', 'wechat', 'email'] as const) {
    if (form[key].trim()) patch[key] = form[key].trim();
  }
  return patch;
}

export interface LeadDetailDrawerProps {
  open: boolean;
  leadId: string | null;
  summaryLead: LeadRecord | null;
  metadata: LeadMetadata;
  readOnly: boolean;
  position?: { current: number; total: number };
  onPrev?: () => void;
  onNext?: () => void;
  onClose(): void;
  onMutated(updated: LeadRecord): void;
  onDeleted(lead: LeadRecord): void;
  onOpenAccount?(path: string): void;
}

export function LeadDetailDrawer({
  open,
  leadId,
  summaryLead,
  metadata,
  readOnly,
  position,
  onPrev,
  onNext,
  onClose,
  onMutated,
  onDeleted,
  onOpenAccount,
}: LeadDetailDrawerProps) {
  const [detail, setDetail] = useState<LeadRecord | null>(null);
  const [events, setEvents] = useState<LeadEventRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Contact reveal & copy state
  const [revealed, setRevealed] = useState<{
    phone: string | null;
    email: string | null;
    imHandle: string | null;
  } | null>(null);
  const [revealBusy, setRevealBusy] = useState(false);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);

  // Action draft fields (track dirty state)
  const [firstCallNote, setFirstCallNote] = useState('');
  const [newSource, setNewSource] = useState('');
  const [sourceEditing, setSourceEditing] = useState(false);
  const [confirmSource, setConfirmSource] = useState('');
  const [confirmLeaderId, setConfirmLeaderId] = useState('');
  const [reassignOpen, setReassignOpen] = useState(false);
  const [reassignOwnerId, setReassignOwnerId] = useState('');
  const [reassignReason, setReassignReason] = useState('');
  const [disposition, setDisposition] = useState<LeadDispositionKind | null>(null);
  const [contactForm, setContactForm] = useState<ContactForm | null>(null);

  // Folded areas and the name menus, which load only once they are opened
  const [scoreOpen, setScoreOpen] = useState(false);
  const [metaOpen, setMetaOpen] = useState(false);
  const [leaderOpen, setLeaderOpen] = useState(false);
  const [leaderMissing, setLeaderMissing] = useState(false);
  const [assignees, setAssignees] = useState<Partial<Record<AssignPurpose, LeadAssignee[]>>>({});
  const [assigneeErrors, setAssigneeErrors] = useState<Partial<Record<AssignPurpose, string>>>({});

  // Action feedback & double-click guard
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  const confirmKeyRef = useRef<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Race-condition protection for detail fetch and contact reveal
  const seqRef = useRef(0);
  const revealSeqRef = useRef(0);
  const activeLeadIdRef = useRef<string | null>(open ? leadId : null);
  activeLeadIdRef.current = open ? leadId : null;
  const abortRef = useRef<AbortController | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  // Dirty-form ConfirmDangerDialog state
  const [pendingLeave, setPendingLeave] = useState<{ kind: 'close' | 'switch' | 'account'; run: () => void } | null>(null);

  const isDirty = Boolean(
    firstCallNote.trim() ||
    newSource || confirmSource.trim() ||
    confirmLeaderId.trim() ||
    reassignOwnerId.trim() ||
    reassignReason.trim() ||
    (contactForm && detail && Object.keys(contactChanges(contactForm, detail)).length > 0),
  );

  function resetDrafts() {
    revealSeqRef.current += 1;
    setFirstCallNote('');
    setNewSource('');
    setSourceEditing(false);
    setConfirmSource('');
    setConfirmLeaderId('');
    setReassignOpen(false);
    setReassignOwnerId('');
    setReassignReason('');
    setDisposition(null);
    setContactForm(null);
    setScoreOpen(false);
    setMetaOpen(false);
    setLeaderOpen(false);
    setLeaderMissing(false);
    setAssignees({});
    setAssigneeErrors({});
    setRevealed(null);
    setRevealBusy(false);
    setCopyNotice(null);
    setActionError(null);
    setActionNotice(null);
    confirmKeyRef.current = null;
  }

  useEffect(() => {
    abortRef.current?.abort();
    // Immediately clear previous row detail & timeline cache before fetching the next row.
    setDetail(null);
    setEvents([]);
    setLoadError(null);
    resetDrafts();

    if (!open || !leadId) {
      setLoading(false);
      return;
    }

    const seq = ++seqRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);

    fetchLeadDetail(leadId, controller.signal)
      .then(result => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setDetail(result.lead);
        setEvents(result.events);
        setLoading(false);
      })
      .catch(error => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setLoadError(error instanceof CrmApiError ? error.message : '加载线索详情失败');
        setLoading(false);
      });

    return () => {
      revealSeqRef.current += 1;
      controller.abort();
    };
  }, [open, leadId, reloadTick]);

  const activeLead = detail ?? summaryLead;
  const writeDisabled = readOnly || metadata.productLines.length === 0;
  const roles = metadata.roles;

  function loadAssignees(purpose: AssignPurpose) {
    const targetLeadId = activeLeadIdRef.current;
    if (!targetLeadId) return;
    setAssigneeErrors(prev => ({ ...prev, [purpose]: undefined }));
    fetchLeadAssignees(targetLeadId, purpose)
      .then(items => {
        if (activeLeadIdRef.current === targetLeadId) setAssignees(prev => ({ ...prev, [purpose]: items }));
      })
      .catch(error => {
        if (activeLeadIdRef.current !== targetLeadId) return;
        setAssigneeErrors(prev => ({
          ...prev, [purpose]: error instanceof CrmApiError ? error.message : '成员名单加载失败，请重新打开后重试',
        }));
      });
  }

  function toggleReassign() {
    if (!reassignOpen) loadAssignees('owner');
    setReassignOpen(!reassignOpen);
  }

  function toggleLeaderPicker() {
    if (!leaderOpen) loadAssignees('leader');
    else setConfirmLeaderId('');
    setLeaderMissing(false);
    setLeaderOpen(!leaderOpen);
  }

  function handleOpenAccount(event: React.MouseEvent, path: string) {
    // A new tab or window is left to the browser.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    requestLeave('account', () => {
      if (onOpenAccount) onOpenAccount(path);
      else window.location.assign(path);
    });
  }

  function requestLeave(kind: 'close' | 'switch' | 'account', run: () => void) {
    if (busyRef.current) return;
    if (!isDirty) {
      run();
      return;
    }
    setPendingLeave({ kind, run });
  }

  function handleConfirmLeave() {
    const next = pendingLeave;
    setPendingLeave(null);
    resetDrafts();
    next?.run();
  }

  async function runAction(
    name: string,
    executor: () => Promise<{ lead: LeadRecord; notice: string }>,
  ) {
    if (busyRef.current || writeDisabled || !activeLead) return;
    busyRef.current = name;
    setBusyAction(name);
    setActionError(null);
    setActionNotice(null);
    try {
      const { lead, notice } = await executor();
      // Write answers carry no customer match. The last one stays until the refresh below.
      setDetail(prev => ({ ...lead, matchedAccount: lead.matchedAccount ?? prev?.matchedAccount }));
      setActionNotice(notice);
      onMutated(lead);
      // Refresh timeline after mutation
      const seq = ++seqRef.current;
      const controller = new AbortController();
      abortRef.current?.abort();
      abortRef.current = controller;
      fetchLeadDetail(lead.id, controller.signal)
        .then(fresh => {
          if (seq !== seqRef.current || controller.signal.aborted) return;
          setDetail(fresh.lead);
          setEvents(fresh.events);
        })
        .catch(() => {
          // Keep mutated lead visible even if background timeline refresh fails.
        });
    } catch (error) {
      if (error instanceof CrmApiError && error.code === 'LEADER_NOT_FOUND') {
        // Not a failure to alarm about: the member picks a name right where the answer is needed.
        setLeaderMissing(true);
        setLeaderOpen(true);
        loadAssignees('leader');
        return;
      }
      setActionError(error instanceof CrmApiError ? error.message : '操作执行失败，请稍后重试');
    } finally {
      busyRef.current = null;
      setBusyAction(null);
    }
  }

  async function handleRevealContact() {
    if (!detail || detail.id !== leadId || revealBusy) return;
    if (revealed) {
      revealSeqRef.current += 1;
      setRevealed(null);
      return;
    }
    const targetLeadId = detail.id;
    const revealSeq = ++revealSeqRef.current;
    const detailSeq = seqRef.current;
    setRevealBusy(true);
    setActionError(null);
    try {
      if (detail.contactId) {
        const res = await revealContact(detail.contactId);
        if (revealSeq !== revealSeqRef.current || activeLeadIdRef.current !== targetLeadId) return;
        setRevealed({ phone: res.phone, email: res.email, imHandle: res.imHandle });
      } else {
        const fresh = await fetchLeadDetail(detail.id);
        if (revealSeq !== revealSeqRef.current || activeLeadIdRef.current !== targetLeadId) return;
        if (detailSeq === seqRef.current) {
          setDetail(fresh.lead);
        }
        setRevealed({
          phone: fresh.lead.phone,
          email: fresh.lead.email ?? null,
          imHandle: fresh.lead.wechat ?? null,
        });
      }
    } catch (error) {
      if (revealSeq !== revealSeqRef.current || activeLeadIdRef.current !== targetLeadId) return;
      setActionError(error instanceof CrmApiError ? error.message : '查看明文失败，请确认权限后重试');
    } finally {
      if (revealSeq === revealSeqRef.current && activeLeadIdRef.current === targetLeadId) {
        setRevealBusy(false);
      }
    }
  }

  async function handleCopyContact() {
    if (!detail) return;
    const summary = contactRows.map(row => row.value).join(' · ');
    try {
      await navigator.clipboard?.writeText(summary);
      setCopyNotice('已复制联系人信息');
    } catch {
      setCopyNotice('已准备联系人信息');
    }
  }

  function handleSaveContact() {
    if (!detail || !contactForm) return;
    const patch = contactChanges(contactForm, detail);
    if (!Object.keys(patch).length) {
      setContactForm(null);
      return;
    }
    void runAction('saveContact', async () => {
      const result = await updateLead({
        leadId: detail.id, eventKey: makeEventKey('contact'), version: detail.version, ...patch,
      });
      setContactForm(null);
      setRevealed(null);
      return { lead: result.lead, notice: '联系方式已保存。' };
    });
  }

  function handleSaveFirstCallNote() {
    if (!activeLead) return;
    if (!firstCallNote.trim()) {
      setActionError('请先填写首通纪要内容');
      return;
    }
    const mergedSummary = activeLead.requirementSummary
      ? `${activeLead.requirementSummary}\n首通纪要：${firstCallNote.trim()}`
      : `首通纪要：${firstCallNote.trim()}`;
    void runAction('saveFirstCall', async () => {
      const result = await updateLead({
        leadId: activeLead.id,
        eventKey: makeEventKey('note'),
        version: activeLead.version,
        requirementSummary: mergedSummary,
      });
      setFirstCallNote('');
      return { lead: result.lead, notice: '首通纪要已保存。' };
    });
  }

  function handleMarkFirstCallDone() {
    if (!activeLead) return;
    void runAction('markFirstCall', async () => {
      const result = await advanceLeadStage({
        leadId: activeLead.id,
        eventKey: makeEventKey('firstcall'),
        version: activeLead.version,
        toStatus: 'following',
      });
      return { lead: result.lead, notice: resuming ? '已恢复跟进。' : '已标记完成首通，线索进入跟进中。' };
    });
  }

  function handleSaveSource() {
    if (!activeLead || !newSource) return;
    void runAction('saveSource', async () => {
      const result = await updateLead({
        leadId: activeLead.id, eventKey: makeEventKey('channel'), version: activeLead.version, source: newSource,
      });
      setNewSource('');
      setSourceEditing(false);
      return { lead: result.lead, notice: '获知渠道已保存。' };
    });
  }

  function handleCancelSourceEdit() {
    setNewSource('');
    setSourceEditing(false);
  }

  function handleMarketConfirm() {
    if (!activeLead) return;
    if (!confirmKeyRef.current) {
      confirmKeyRef.current = makeEventKey('mconfirm');
    }
    const eventKey = confirmKeyRef.current;
    void runAction('marketConfirm', async () => {
      const result = await marketConfirmLead({
        leadId: activeLead.id,
        eventKey,
        version: activeLead.version,
        ...(confirmLeaderId.trim() ? { leaderId: confirmLeaderId.trim() } : {}),
        ...(confirmSource.trim() ? { source: confirmSource.trim() } : {}),
      });
      setConfirmSource('');
      setConfirmLeaderId('');
      setLeaderOpen(false);
      setLeaderMissing(false);
      confirmKeyRef.current = null;
      return { lead: result.lead, notice: '市场初审已确认，线索进入待分派阶段。' };
    });
  }

  function handleLeaderReassign() {
    if (!activeLead) return;
    if (!reassignOwnerId.trim() || !reassignReason.trim()) {
      setActionError('请选择新负责人并填写改派原因');
      return;
    }
    const chosen = assignees.owner?.find(member => member.id === reassignOwnerId)?.name;
    void runAction('leaderReassign', async () => {
      const result = await leaderReassignLead({
        leadId: activeLead.id,
        eventKey: makeEventKey('reassign'),
        version: activeLead.version,
        ownerId: reassignOwnerId.trim(),
        reason: reassignReason.trim(),
      });
      setReassignOwnerId('');
      setReassignReason('');
      setReassignOpen(false);
      return { lead: result.lead, notice: `已改派至${result.lead.ownerName?.trim() || chosen || '新负责人'}。` };
    });
  }

  function handleRegistryVerify() {
    if (!activeLead) return;
    void runAction('registryVerify', async () => {
      const result = await registryVerifyLead({
        leadId: activeLead.id,
        eventKey: makeEventKey('reg'),
      });
      if (result.skipped) {
        return { lead: result.lead, notice: '主体名称为待确认占位符，已跳过工商核验。' };
      }
      const label = REGISTRY_LABELS[result.lead.registryStatus]?.label ?? result.lead.registryStatus;
      return { lead: result.lead, notice: `主体核验完成：${label}。` };
    });
  }

  function handleRescore() {
    if (!activeLead) return;
    void runAction('scoreLead', async () => {
      const result = await scoreLeadAction({
        leadId: activeLead.id,
        eventKey: makeEventKey('score'),
      });
      return {
        lead: result.lead,
        notice: `已刷新评分：${result.lead.score} 分（${result.lead.grade} 级）。`,
      };
    });
  }

  function handleConvertToDeal() {
    if (!activeLead) return;
    void runAction('convertToDeal', async () => {
      const result = await convertLeadToDeal({
        leadId: activeLead.id,
        eventKey: makeEventKey('convert'),
        version: activeLead.version,
      });
      return { lead: result.lead, notice: `已转化为商机 ${result.dealId ?? ''}。` };
    });
  }

  async function handleDelete(lead: LeadRecord) {
    if (busyRef.current || writeDisabled) return;
    busyRef.current = 'softDelete';
    setBusyAction('softDelete');
    setActionError(null);
    setActionNotice(null);
    try {
      await softDeleteLead({ leadId: lead.id, eventKey: makeEventKey('delete'), version: lead.version });
      onDeleted(lead);
    } catch (error) {
      setActionError(error instanceof CrmApiError ? error.message : '删除失败，请稍后重试');
    } finally {
      busyRef.current = null;
      setBusyAction(null);
    }
  }

  function handleDisposition(kind: LeadDispositionKind, reason?: string) {
    if (!activeLead) return;
    if (kind === 'delete') {
      void handleDelete(activeLead);
      return;
    }
    void runAction(kind, async () => {
      const result = await advanceLeadStage({
        leadId: activeLead.id,
        eventKey: makeEventKey(kind),
        version: activeLead.version,
        toStatus: kind,
        ...(reason ? { reason } : {}),
      });
      return { lead: result.lead, notice: `线索状态已更新为「${STAGE_LABELS[kind]}」。` };
    });
  }

  const dispositions = activeLead ? dispositionsFor(roles, [activeLead], metadata.transitions) : [];
  const exitReason = detail?.voidReason || detail?.invalidReason;
  const resuming = activeLead?.status === 'nurturing';
  const showMarketConfirm = Boolean(
    activeLead && activeLead.status === 'pending_triage' && canMarketConfirm(roles),
  );
  const showLeaderReassign = Boolean(
    activeLead && REASSIGNABLE.includes(activeLead.status) && canLeaderReassign(roles),
  );
  const canVerify = Boolean(activeLead && canEditLead(roles));
  const canMarkFirstCall = Boolean(
    activeLead &&
    !writeDisabled &&
    canAdvanceLead(roles, activeLead.status) &&
    (metadata.transitions[activeLead.status]?.includes('following') ?? false),
  );
  const canConvertStatus = Boolean(activeLead && CONVERTIBLE.includes(activeLead.status));
  const dealReady = metadata.capabilities.convertToDeal;
  const timelineItems = mapLeadEventsToTimeline(events);

  const contactValues: Record<keyof ContactForm, string | null | undefined> = {
    contactName: detail?.contactName,
    contactTitle: detail?.contactTitle,
    phone: revealed?.phone ?? maskPhone(detail?.phone ?? null),
    wechat: revealed?.imHandle ?? maskHandle(detail?.wechat ?? null),
    email: revealed?.email ?? maskEmail(detail?.email ?? null),
  };
  // An empty field takes no room. The whole set can be filled in from one light action.
  const contactRows = CONTACT_FIELDS.flatMap(({ key, label }) => {
    const value = contactValues[key]?.trim();
    return value ? [{ key, label, value }] : [];
  });
  const canSupplementContact = Boolean(
    detail && !writeDisabled && canEditLead(roles) && !FINISHED_STATUSES.includes(detail.status),
  );
  const canEditSource = Boolean(
    detail &&
    !writeDisabled &&
    canEditLead(roles) &&
    !FINISHED_STATUSES.includes(detail.status) &&
    !(detail.proxyPurchase && detail.designatedBrand),
  );
  const attachments = detail ? leadAttachments(detail, events) : { voice: false, image: false };
  const matched = detail?.matchedAccount;

  function assigneeOptions(purpose: AssignPurpose, blank: string) {
    const items = assignees[purpose];
    const hint = items ? (items.length ? blank : '暂无可选成员') : assigneeErrors[purpose] ? '名单加载失败' : '正在加载成员…';
    return [{ value: '', label: hint }, ...(items ?? []).map(member => ({ value: member.id, label: member.name }))];
  }

  return (
    <>
      <DetailDrawer
        open={open && Boolean(leadId)}
        onOpenChange={next => {
          if (!next) requestLeave('close', onClose);
        }}
        title={activeLead?.company ?? '线索详情'}
        code={activeLead ? <CellCode>{activeLead.leadCode}</CellCode> : undefined}
        status={
          activeLead ? (
            <StatusPill tone={STAGE_TONES[activeLead.status]}>
              {STAGE_LABELS[activeLead.status]}
            </StatusPill>
          ) : undefined
        }
        recordKey={leadId ?? undefined}
        position={position}
        onPrev={onPrev ? () => requestLeave('switch', onPrev) : undefined}
        onNext={onNext ? () => requestLeave('switch', onNext) : undefined}
        busy={Boolean(busyAction)}
        size="lg"
        className="sw-crm-lead-drawer"
        footer={
          detail ? (
            <div className="sw-crm-drawer-footer" data-slot="lead-drawer-footer">
              <div className="sw-crm-drawer-footer-group">
                {showLeaderReassign && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={writeDisabled || Boolean(busyAction)}
                    onClick={toggleReassign}
                  >
                    改派
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canMarkFirstCall || Boolean(busyAction)}
                  onClick={handleMarkFirstCallDone}
                >
                  {busyAction === 'markFirstCall' ? '处理中…' : resuming ? '恢复跟进' : '标记已首通'}
                </Button>
                <LeadDispositionMenu
                  label="更多操作"
                  trigger="···"
                  kinds={dispositions}
                  disabled={writeDisabled || Boolean(busyAction)}
                  onSelect={setDisposition}
                />
              </div>
              <Button
                size="sm"
                variant="default"
                disabled={writeDisabled || !dealReady || !canConvertStatus || Boolean(busyAction)}
                onClick={handleConvertToDeal}
              >
                {busyAction === 'convertToDeal' ? '转化中…' : '一键转商机'}
              </Button>
            </div>
          ) : undefined
        }
      >
        {loading && <WorkbenchLoading message="正在加载线索详情与时间轴…" />}
        {!loading && loadError && (
          <WorkbenchError
            message={loadError}
            retryLabel="重新加载"
            onRetry={() => setReloadTick(n => n + 1)}
          />
        )}

        {!loading && !loadError && detail && (
          <div data-slot="lead-detail-content">
            {actionError && (
              <div className="sw-crm-drawer-section">
                <Alert variant="destructive" role="alert">
                  {actionError}
                </Alert>
              </div>
            )}

            {actionNotice && (
              <div className="sw-crm-drawer-section">
                <Alert role="status">{actionNotice}</Alert>
              </div>
            )}

            {/* Block 1: 头部身份 */}
            <section className="sw-crm-drawer-card" aria-label="头部身份" data-slot="drawer-block-identity">
              <div className="sw-crm-drawer-heading">
                <span className="sw-crm-inline-row">
                  <span>{detail.company}</span>
                  {matched ? (
                    <a
                      className="sw-crm-name-link"
                      data-slot="matched-account"
                      href={accountDetailPath(matched.id)}
                      title={[matched.name, matched.groupRootName && `所属集团：${matched.groupRootName}`,
                        matched.accountTier && `${matched.accountTier} 级客户`].filter(Boolean).join(' · ')}
                      onClick={event => handleOpenAccount(event, accountDetailPath(matched.id))}
                    >
                      老客 · 查看公司全景 →
                    </a>
                  ) : matched === null && !detail.accountId ? (
                    <StatusPill tone="neutral">新客</StatusPill>
                  ) : null}
                  <button
                    type="button"
                    className="sw-crm-score-toggle"
                    aria-expanded={scoreOpen}
                    title={scoreOpen ? '收起评分明细' : '展开评分明细'}
                    onClick={() => setScoreOpen(prev => !prev)}
                  >
                    <StatusPill tone={GRADE_TONES[detail.grade]}>
                      {`${detail.grade} 级 · ${detail.score} 分`}
                    </StatusPill>
                  </button>
                </span>
                <div className="sw-crm-inline-row">
                  {canVerify && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={writeDisabled || Boolean(busyAction)}
                      onClick={handleRegistryVerify}
                    >
                      {busyAction === 'registryVerify' ? '核验中…' : '主体核验'}
                    </Button>
                  )}
                  {canVerify && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={writeDisabled || Boolean(busyAction)}
                      onClick={handleRescore}
                    >
                      {busyAction === 'scoreLead' ? '计算中…' : '重新评分'}
                    </Button>
                  )}
                </div>
              </div>

              {scoreOpen && (
                <div className="sw-crm-score-factors" data-slot="score-factors">
                  <ul className="sw-crm-factor-list" aria-label="评分明细">
                    {detail.factors.map(factor => (
                      <li key={factor.key} className="sw-crm-factor-item">
                        <span>
                          <strong>{factor.label}</strong>：{factor.reason}
                        </span>
                        <span className="sw-crm-num">
                          {factor.points} / {factor.weight}
                        </span>
                      </li>
                    ))}
                    {detail.factors.length === 0 && <li className="sw-crm-cell-sub">暂无评分明细</li>}
                  </ul>
                </div>
              )}

              <dl className="sw-crm-kv-grid">
                <div className="sw-crm-kv-item">
                  <dt>获知渠道</dt>
                  <dd className="sw-crm-inline-row">
                    <span>{formatTwoLevelChannel(detail.source, detail.channelCategory, metadata.leadChannels)}</span>
                    {canEditSource && !sourceEditing && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="sw-crm-inline-link-btn"
                        disabled={Boolean(busyAction)}
                        onClick={() => {
                          setNewSource('');
                          setSourceEditing(true);
                        }}
                      >
                        修改渠道
                      </Button>
                    )}
                  </dd>
                  {canEditSource && sourceEditing && (
                    <dd className="sw-crm-inline-row" data-slot="lead-source-editor">
                      <Select
                        label="修改获知渠道"
                        value={newSource}
                        options={[{ value: '', label: '保留原渠道' }, ...channelOptions(metadata.leadChannels)]}
                        disabled={Boolean(busyAction)}
                        onValueChange={setNewSource}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!newSource || Boolean(busyAction)}
                        onClick={handleSaveSource}
                      >
                        {busyAction === 'saveSource' ? '保存中…' : '保存渠道'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={Boolean(busyAction)}
                        onClick={handleCancelSourceEdit}
                      >
                        取消
                      </Button>
                    </dd>
                  )}
                </div>
                <div className="sw-crm-kv-item">
                  <dt>所属产线</dt>
                  <dd>{formatProductLineLabel(detail.productLine)}</dd>
                </div>
                <div className="sw-crm-kv-item">
                  <dt>负责人</dt>
                  <dd data-slot="lead-owner">{formatOwnerLabel(detail)}</dd>
                </div>
                <div className="sw-crm-kv-item">
                  <dt>建议跟进日</dt>
                  <dd className="sw-crm-num">
                    {detail.nextFollowAt ? formatShortDate(detail.nextFollowAt) : '未安排跟进'}
                  </dd>
                </div>
                <div className="sw-crm-kv-item">
                  <dt>主体核验</dt>
                  <dd>
                    <StatusPill tone={REGISTRY_LABELS[detail.registryStatus]?.tone ?? 'neutral'}>
                      {REGISTRY_LABELS[detail.registryStatus]?.label ?? detail.registryStatus}
                    </StatusPill>
                  </dd>
                </div>
                {exitReason && (
                  <div className="sw-crm-kv-item">
                    <dt>{detail.voidReason ? '作废原因' : '无效原因'}</dt>
                    <dd>{exitReason}</dd>
                  </div>
                )}
              </dl>

              {!dealReady && (
                <p className="sw-crm-cell-sub" data-slot="convert-not-ready-hint">
                  下游商机模块尚未就绪，暂不可执行一键转商机。
                </p>
              )}
            </section>

            {/* Block 2: 独立「联系人信息」卡 */}
            <section className="sw-crm-drawer-card" aria-label="联系人信息" data-slot="drawer-block-contact">
              <div className="sw-crm-drawer-heading">
                <span>联系人信息</span>
                <div className="sw-crm-inline-row">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={revealBusy || (readOnly && Boolean(detail.contactId))}
                    onClick={() => void handleRevealContact()}
                  >
                    {revealBusy ? '读取中…' : revealed ? '隐藏明文' : '查看明文'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={contactRows.length === 0}
                    onClick={() => void handleCopyContact()}
                  >
                    一键复制
                  </Button>
                </div>
              </div>
              {copyNotice && (
                <span className="sw-crm-cell-sub" role="status">{copyNotice}</span>
              )}
              {contactRows.length > 0 && (
                <dl className="sw-crm-kv-grid">
                  {contactRows.map(({ key, label, value }) => (
                    <div key={key} className="sw-crm-kv-item">
                      <dt>{label}</dt>
                      <dd className={key === 'phone' ? 'sw-crm-num' : undefined} data-slot={`contact-${key}`}>{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {canSupplementContact && !contactForm && (
                <div>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={Boolean(busyAction)}
                    onClick={() => setContactForm({
                      contactName: detail.contactName ?? '', contactTitle: detail.contactTitle ?? '', phone: '', wechat: '', email: '',
                    })}
                  >
                    + 补充联系方式
                  </Button>
                </div>
              )}
              {canSupplementContact && contactForm && (
                <div className="sw-crm-action-row" role="group" aria-label="补充联系方式">
                  {CONTACT_FIELDS.filter(({ key }) => key !== 'phone' || !detail.phone).map(({ key, label }) => (
                    <label key={key} className="sw-crm-field">
                      <span className="sw-crm-field-label">{label}</span>
                      <Input
                        aria-label={`补充${label}`}
                        placeholder={(key === 'wechat' || key === 'email') && contactValues[key]
                          ? `已有 ${contactValues[key]}，留空不变` : '选填'}
                        value={contactForm[key]}
                        disabled={Boolean(busyAction)}
                        onChange={e => {
                          const { value } = e.target;
                          setContactForm(prev => prev && { ...prev, [key]: value });
                        }}
                      />
                    </label>
                  ))}
                  <Button size="sm" variant="outline" disabled={Boolean(busyAction)} onClick={handleSaveContact}>
                    {busyAction === 'saveContact' ? '保存中…' : '保存联系方式'}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={Boolean(busyAction)} onClick={() => setContactForm(null)}>
                    取消
                  </Button>
                </div>
              )}
            </section>

            {/* Block 3: 独立「客户原始需求」卡 + 轻柔重点「AI 推荐方案与首通建议」卡 */}
            <section className="sw-crm-drawer-card" aria-label="客户原始需求" data-slot="drawer-block-requirement">
              <div className="sw-crm-drawer-heading">
                <h3 className="sw-crm-drawer-heading">客户原始需求</h3>
                {(attachments.voice || attachments.image) && (
                  <span className="sw-crm-inline-row" data-slot="lead-attachments">
                    {attachments.voice && <StatusPill tone="neutral">语音附件</StatusPill>}
                    {attachments.image && <StatusPill tone="neutral">图片附件</StatusPill>}
                  </span>
                )}
              </div>
              <p className="sw-crm-cell-sub">
                {detail.requirementSummary || '暂未录入详细需求描述，可在下方补充首通纪要。'}
              </p>
              {detail.audioUrl ? (
                <audio
                  controls
                  src={detail.audioUrl}
                  aria-label="原始通话录音试听"
                  className="sw-crm-audio-player"
                />
              ) : attachments.voice ? (
                <div className="sw-crm-dedup-hint" role="status">
                  已关联语音转写记录（音频文件由服务端归档保存）。
                </div>
              ) : null}
            </section>

            <section className="sw-crm-ai-card" aria-label="AI 推荐方案与首通建议" data-slot="drawer-block-ai-advice">
              <h3 className="sw-crm-drawer-heading">AI 推荐方案与首通建议</h3>
              <dl className="sw-crm-kv-grid">
                <div className="sw-crm-kv-item">
                  <dt>推荐产品方案</dt>
                  <dd>{detail.recommendedSolution || '标准产品方案，待首通确认具体参数后细化'}</dd>
                </div>
                <div className="sw-crm-kv-item">
                  <dt>首通建议</dt>
                  <dd>{detail.firstCallAdvice || '建议首通确认应用场景、数量预算与预期交付周期'}</dd>
                </div>
              </dl>
            </section>

            {/* Block 4: 「记录首通纪要」 + 协作流转 */}
            <section className="sw-crm-drawer-card" aria-label="记录首通纪要" data-slot="drawer-block-first-call">
              <div className="sw-crm-drawer-heading">
                <span>记录首通纪要</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={writeDisabled || Boolean(busyAction) || !firstCallNote.trim()}
                  onClick={handleSaveFirstCallNote}
                >
                  {busyAction === 'saveFirstCall' ? '保存中…' : '保存纪要'}
                </Button>
              </div>
              <Textarea
                aria-label="首通纪要内容"
                rows={3}
                placeholder="记录首次沟通结论、采购预算、关键决策人与下一步约定…"
                value={firstCallNote}
                disabled={writeDisabled || Boolean(busyAction)}
                onChange={e => setFirstCallNote(e.target.value)}
              />
            </section>

            {showMarketConfirm && (
              <section className="sw-crm-drawer-card" aria-label="市场初审">
                <h3 className="sw-crm-drawer-heading">市场初审确认</h3>
                <div className="sw-crm-action-row">
                  <label className="sw-crm-field">
                    <span className="sw-crm-field-label">确认来源（可选）</span>
                    <Select
                      label="初审确认来源"
                      options={[{ value: '', label: '沿用原来源' }, ...channelOptions(metadata.leadChannels)]}
                      value={confirmSource}
                      disabled={writeDisabled || Boolean(busyAction)}
                      onValueChange={setConfirmSource}
                    />
                  </label>
                  {leaderOpen && (
                    <label className="sw-crm-field">
                      <span className="sw-crm-field-label">团队负责人</span>
                      <Select
                        label="选择团队负责人"
                        options={assigneeOptions('leader', '按默认规则')}
                        value={confirmLeaderId}
                        disabled={writeDisabled || Boolean(busyAction)}
                        onValueChange={setConfirmLeaderId}
                      />
                    </label>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-expanded={leaderOpen}
                    disabled={writeDisabled || Boolean(busyAction)}
                    onClick={toggleLeaderPicker}
                  >
                    {leaderOpen ? '改用默认负责人' : '指定负责人'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={writeDisabled || Boolean(busyAction)}
                    onClick={handleMarketConfirm}
                  >
                    {busyAction === 'marketConfirm' ? '提交中…' : '初审确认'}
                  </Button>
                </div>
                {(leaderMissing || (leaderOpen && assigneeErrors.leader)) && (
                  <p className="sw-crm-cell-sub" role="status">
                    {assigneeErrors.leader ?? '暂无自动匹配的团队负责人，请选择后再确认。'}
                  </p>
                )}
              </section>
            )}

            {showLeaderReassign && reassignOpen && (
              <section className="sw-crm-drawer-card" aria-label="组长改派">
                <h3 className="sw-crm-drawer-heading">组长改派</h3>
                <div className="sw-crm-action-row">
                  <label className="sw-crm-field">
                    <span className="sw-crm-field-label">新负责人</span>
                    <Select
                      label="选择新负责人"
                      options={assigneeOptions('owner', '请选择')}
                      value={reassignOwnerId}
                      disabled={writeDisabled || Boolean(busyAction)}
                      onValueChange={setReassignOwnerId}
                    />
                  </label>
                  <label className="sw-crm-field">
                    <span className="sw-crm-field-label">改派原因</span>
                    <Input
                      aria-label="改派原因"
                      placeholder="说明改派依据"
                      value={reassignReason}
                      disabled={writeDisabled || Boolean(busyAction)}
                      onChange={e => setReassignReason(e.target.value)}
                    />
                  </label>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={writeDisabled || Boolean(busyAction)}
                    onClick={handleLeaderReassign}
                  >
                    {busyAction === 'leaderReassign' ? '改派中…' : '确认改派'}
                  </Button>
                </div>
                {assigneeErrors.owner && <p className="sw-crm-cell-sub" role="status">{assigneeErrors.owner}</p>}
              </section>
            )}

            <section className="sw-crm-drawer-section" aria-label="活动时间轴">
              <h3 className="sw-crm-drawer-heading">跟进与流转时间轴</h3>
              {timelineItems.length > 0 ? (
                <TimelineList items={timelineItems} label="线索时间轴" />
              ) : (
                <p className="sw-crm-cell-sub">暂无时间轴记录</p>
              )}
            </section>

            <section className="sw-crm-drawer-section" aria-label="录入信息">
              <Button size="sm" variant="ghost" aria-expanded={metaOpen} onClick={() => setMetaOpen(prev => !prev)}>
                {metaOpen ? '收起录入信息' : '展开录入信息'}
              </Button>
              {metaOpen && (
                <dl className="sw-crm-kv-grid" data-slot="lead-meta">
                  <div className="sw-crm-kv-item">
                    <dt>录入方式</dt>
                    <dd>{inferEntryMethodLabel(detail, events)}</dd>
                  </div>
                  <div className="sw-crm-kv-item">
                    <dt>录入时间</dt>
                    <dd className="sw-crm-num">{formatDateTime(detail.createdAt)}</dd>
                  </div>
                </dl>
              )}
            </section>
          </div>
        )}
      </DetailDrawer>

      <LeadDispositionDialog
        kind={disposition}
        count={1}
        subject={activeLead ? `${activeLead.leadCode} ${activeLead.company}` : undefined}
        onCancel={() => setDisposition(null)}
        onConfirm={handleDisposition}
      />

      <ConfirmDangerDialog
        open={pendingLeave !== null}
        onOpenChange={next => {
          if (!next) setPendingLeave(null);
        }}
        title="放弃未保存的更改？"
        description={
          pendingLeave?.kind === 'switch'
            ? '当前线索抽屉中有未保存的首通纪要或草稿，切换到其他线索将丢失这些内容。'
            : pendingLeave?.kind === 'account'
              ? '当前线索抽屉中有未保存的首通纪要或草稿，打开公司全景将丢失这些内容。'
              : '当前线索抽屉中有未保存的首通纪要或草稿，关闭抽屉将丢失这些内容。'
        }
        impactSummary="未提交的首通纪要、初审或改派草稿将被清空，无法恢复。"
        confirmLabel={pendingLeave?.kind === 'switch' ? '放弃并切换' : pendingLeave?.kind === 'account' ? '放弃并打开' : '放弃并关闭'}
        cancelLabel="继续编辑"
        onConfirm={handleConfirmLeave}
      />
    </>
  );
}
