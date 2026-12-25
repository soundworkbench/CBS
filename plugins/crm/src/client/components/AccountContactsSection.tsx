import React, { useEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  ConfirmDangerDialog,
  Input,
  Select,
  StatusPill,
  Textarea,
} from '@soundworkbench/workbench-kit/patterns';
import { Copy, Eye, EyeOff } from 'lucide-react';
import { CONTACT_DECISIONS, type ContactDecision } from '../../shared/account-domain';
import {
  createContact,
  CrmApiError,
  revealContact,
  updateContact,
  type ContactRecord,
  type RevealContactResponse,
} from '../api';
import { parseContactCardText } from '../account-helpers';

const DECISION_OPTIONS = CONTACT_DECISIONS.map(role => ({ value: role, label: role }));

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

const EMPTY_DRAFT: ContactDraft = {
  name: '',
  title: '',
  department: '',
  decisionRole: '日常对接',
  phone: '',
  imHandle: '',
  email: '',
};

export interface AccountContactsSectionProps {
  accountId: string;
  contacts: readonly ContactRecord[];
  loading?: boolean;
  readOnly: boolean;
  canEdit: boolean;
  onChanged(): void;
}

export function AccountContactsSection({
  accountId,
  contacts,
  loading = false,
  readOnly,
  canEdit,
  onChanged,
}: AccountContactsSectionProps) {
  const [addOpen, setAddOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [draft, setDraft] = useState<ContactDraft>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<ContactDraft>(EMPTY_DRAFT);

  const [revealedMap, setRevealedMap] = useState<Record<string, RevealedContactEntry>>({});
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDepartContact, setPendingDepartContact] = useState<ContactRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeAccountRef = useRef(accountId);
  activeAccountRef.current = accountId;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  // Clear revealed secrets & drafts whenever switching account
  useEffect(() => {
    setRevealedMap({});
    setAddOpen(false);
    setEditingId(null);
    setPendingDepartContact(null);
    setPasteText('');
    setDraft(EMPTY_DRAFT);
    setError(null);
    setNotice(null);
  }, [accountId]);

  // Immediately clear revealed plaintext and close write forms when permissions are revoked
  useEffect(() => {
    if (readOnly) {
      setRevealedMap({});
      setAddOpen(false);
      setEditingId(null);
      setPendingDepartContact(null);
    }
  }, [readOnly]);

  // Invalidate cached plaintext whenever a contact is removed or its version changes
  useEffect(() => {
    setRevealedMap(prev => {
      const entries = Object.entries(prev);
      if (entries.length === 0) return prev;
      const versionById = new Map(contacts.map(c => [c.id, c.version]));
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
  }, [contacts]);

  function getValidRevealed(contact: ContactRecord): RevealContactResponse | undefined {
    const entry = revealedMap[contact.id];
    if (!entry || entry.version !== contact.version) return undefined;
    return entry;
  }

  const writeDisabled = readOnly || !canEdit;

  function handleParseCard() {
    if (!pasteText.trim()) {
      setError('请先粘贴名片或联系人文本');
      return;
    }
    const parsed = parseContactCardText(pasteText);
    setDraft(prev => ({
      ...prev,
      name: parsed.name || prev.name,
      title: parsed.title || prev.title,
      decisionRole: parsed.decisionRole || prev.decisionRole,
      phone: parsed.phone || prev.phone,
      email: parsed.email || prev.email,
      imHandle: parsed.imHandle || prev.imHandle,
    }));
    setError(null);
    setNotice('已根据名片文本预填联系人字段，请核对后保存。');
  }

  async function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (writeDisabled || saving) return;
    if (!draft.name.trim()) {
      setError('请填写联系人姓名');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await createContact({
        accountId,
        name: draft.name.trim(),
        title: draft.title.trim() || null,
        department: draft.department.trim() || null,
        decisionRole: draft.decisionRole,
        phone: draft.phone.trim() || null,
        imHandle: draft.imHandle.trim() || null,
        email: draft.email.trim() || null,
      });
      setDraft(EMPTY_DRAFT);
      setPasteText('');
      setAddOpen(false);
      setNotice('联系人已添加。');
      onChanged();
    } catch (err) {
      setError(err instanceof CrmApiError ? err.message : '添加联系人失败，请稍后重试');
    } finally {
      setSaving(false);
    }
  }

  function startEdit(contact: ContactRecord) {
    setEditingId(contact.id);
    setEditDraft({
      name: contact.name,
      title: contact.title ?? '',
      department: contact.department ?? '',
      decisionRole: contact.decisionRole,
      phone: '',
      imHandle: '',
      email: '',
    });
    setError(null);
    setNotice(null);
  }

  async function handleUpdateSubmit(contact: ContactRecord) {
    if (writeDisabled || busyId) return;
    if (!editDraft.name.trim()) {
      setError('联系人姓名不能为空');
      return;
    }
    setBusyId(contact.id);
    setError(null);
    setNotice(null);
    try {
      await updateContact({
        contactId: contact.id,
        version: contact.version,
        name: editDraft.name.trim(),
        title: editDraft.title.trim() || null,
        department: editDraft.department.trim() || null,
        decisionRole: editDraft.decisionRole,
        ...(editDraft.phone.trim() ? { phone: editDraft.phone.trim() } : {}),
        ...(editDraft.imHandle.trim() ? { imHandle: editDraft.imHandle.trim() } : {}),
        ...(editDraft.email.trim() ? { email: editDraft.email.trim() } : {}),
      });
      setRevealedMap(prev => {
        if (!(contact.id in prev)) return prev;
        const next = { ...prev };
        delete next[contact.id];
        return next;
      });
      setEditingId(null);
      setNotice(`已更新联系人「${editDraft.name.trim()}」。`);
      onChanged();
    } catch (err) {
      setError(err instanceof CrmApiError ? err.message : '更新联系人失败，请稍后重试');
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleDeparted(contact: ContactRecord) {
    if (writeDisabled || busyId) return;
    setBusyId(contact.id);
    setError(null);
    setNotice(null);
    try {
      await updateContact({
        contactId: contact.id,
        version: contact.version,
        isDeparted: !contact.isDeparted,
      });
      setNotice(
        contact.isDeparted
          ? `已恢复联系人「${contact.name}」为在职状态。`
          : `已将联系人「${contact.name}」标记为离职（保留历史记录不删除）。`,
      );
      onChanged();
    } catch (err) {
      setError(err instanceof CrmApiError ? err.message : '更新在职状态失败，请稍后重试');
    } finally {
      setBusyId(null);
    }
  }

  async function handleReveal(contact: ContactRecord) {
    if (readOnly || revealingId) return;
    const requestedAccountId = accountId;
    setRevealingId(contact.id);
    setError(null);
    setNotice(null);
    try {
      const result = await revealContact(contact.id);
      if (activeAccountRef.current !== requestedAccountId || readOnlyRef.current) return;
      setRevealedMap(prev => ({ ...prev, [contact.id]: { ...result, version: contact.version } }));
      setNotice(`已记录审计日志并展示「${contact.name}」明文联系方式。`);
    } catch (err) {
      if (activeAccountRef.current !== requestedAccountId || readOnlyRef.current) return;
      setError(err instanceof CrmApiError ? err.message : '查看明文联系方式失败');
    } finally {
      setRevealingId(null);
    }
  }

  async function handleCopy(contact: ContactRecord) {
    if (readOnly || copyingId) return;
    const requestedAccountId = accountId;
    setCopyingId(contact.id);
    setError(null);
    setNotice(null);
    try {
      // Every copy goes through server-side permission & audit verification.
      const audited = await revealContact(contact.id);
      if (activeAccountRef.current !== requestedAccountId || readOnlyRef.current) return;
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
      setNotice(`已记录审计日志并复制「${contact.name}」联系方式。`);
    } catch (err) {
      if (activeAccountRef.current !== requestedAccountId || readOnlyRef.current) return;
      setError(err instanceof CrmApiError ? err.message : '复制联系方式失败，请确认查看权限');
    } finally {
      setCopyingId(null);
    }
  }

  return (
    <section className="sw-crm-drawer-section" data-slot="account-contacts-section" aria-label="关联联系人">
      <div className="sw-crm-drawer-heading">
        <span>关联联系人（{contacts.length}）</span>
        {!writeDisabled && (contacts.length > 0 || addOpen) && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={addOpen}
            onClick={() => {
              setAddOpen(prev => !prev);
              setError(null);
            }}
          >
            {addOpen ? '收起表单' : '+ 添加联系人'}
          </Button>
        )}
      </div>

      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      {notice && <Alert role="status">{notice}</Alert>}

      {addOpen && !writeDisabled && (
        <form
          className="sw-crm-surface sw-crm-inline-create"
          data-slot="contact-inline-form"
          onSubmit={handleCreateSubmit}
        >
          <div className="sw-crm-field">
            <label className="sw-crm-field-label" htmlFor={`contact-paste-${accountId}`}>
              粘贴文本/名片预填
            </label>
            <div className="sw-crm-create-row2">
              <Textarea
                id={`contact-paste-${accountId}`}
                rows={2}
                placeholder="粘贴微信名片或文本，如：姓名 职位 手机 邮箱 微信"
                value={pasteText}
                onChange={e => setPasteText(e.target.value)}
              />
              <Button type="button" variant="outline" size="sm" onClick={handleParseCard}>
                一键解析
              </Button>
            </div>
          </div>

          <div className="sw-crm-create-grid" data-slot="contact-form-3col">
            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor={`contact-name-${accountId}`}>
                姓名 *
              </label>
              <Input
                id={`contact-name-${accountId}`}
                placeholder="联系人姓名"
                value={draft.name}
                onChange={e => setDraft(prev => ({ ...prev, name: e.target.value }))}
              />
            </div>

            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor={`contact-title-${accountId}`}>
                职位
              </label>
              <Input
                id={`contact-title-${accountId}`}
                placeholder="如：采购经理"
                value={draft.title}
                onChange={e => setDraft(prev => ({ ...prev, title: e.target.value }))}
              />
            </div>

            <div className="sw-crm-field">
              <span className="sw-crm-field-label">决策角色</span>
              <Select
                label="决策角色"
                value={draft.decisionRole}
                onValueChange={val => setDraft(prev => ({ ...prev, decisionRole: val as ContactDecision }))}
                options={DECISION_OPTIONS}
              />
            </div>

            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor={`contact-phone-${accountId}`}>
                手机号
              </label>
              <Input
                id={`contact-phone-${accountId}`}
                placeholder="输入手机号"
                value={draft.phone}
                onChange={e => setDraft(prev => ({ ...prev, phone: e.target.value }))}
              />
            </div>

            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor={`contact-im-${accountId}`}>
                微信号
              </label>
              <Input
                id={`contact-im-${accountId}`}
                placeholder="输入微信号"
                value={draft.imHandle}
                onChange={e => setDraft(prev => ({ ...prev, imHandle: e.target.value }))}
              />
            </div>

            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor={`contact-email-${accountId}`}>
                邮箱
              </label>
              <Input
                id={`contact-email-${accountId}`}
                type="email"
                placeholder="输入邮箱"
                value={draft.email}
                onChange={e => setDraft(prev => ({ ...prev, email: e.target.value }))}
              />
            </div>
          </div>

          <div className="sw-crm-create-footer">
            <Button type="button" variant="ghost" size="sm" onClick={() => setAddOpen(false)}>
              取消
            </Button>
            <Button type="submit" variant="outline" size="sm" disabled={saving}>
              {saving ? '保存中…' : '保存联系人'}
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="sw-rc-rel-empty-text">正在加载关联联系人…</p>
      ) : contacts.length === 0 ? (
        !writeDisabled ? (
          <button
            type="button"
            className="sw-rc-rel-empty-btn"
            data-slot="contacts-empty-action"
            onClick={() => {
              setAddOpen(true);
              setError(null);
            }}
          >
            + 添加联系人
          </button>
        ) : (
          <p className="sw-rc-rel-empty-text">暂无关联联系人</p>
        )
      ) : (
        <div className="sw-crm-contact-list">
          {contacts.map(contact => {
            const revealed = getValidRevealed(contact);
            const isEditing = editingId === contact.id;
            const channels = [
              { label: '手机', value: revealed ? revealed.phone : contact.phoneMasked },
              { label: '微信', value: revealed ? revealed.imHandle : contact.imHandleMasked },
              { label: '邮箱', value: revealed ? revealed.email : contact.emailMasked },
            ];
            const known = channels.filter(channel => channel.value);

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
                    {contact.title && <span className="sw-crm-cell-sub">{contact.title}</span>}
                    <StatusPill tone={contact.isDeparted ? 'quiet' : 'info'}>
                      {contact.isDeparted ? '已离职' : contact.decisionRole}
                    </StatusPill>
                  </div>
                  <div className="sw-crm-contact-actions">
                    {!readOnly && known.length > 0 && (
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
                              void handleReveal(contact);
                            }
                          }}
                        >
                          {revealed ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label="复制"
                          title="复制联系方式（记入审计）"
                          disabled={copyingId === contact.id}
                          onClick={() => void handleCopy(contact)}
                        >
                          <Copy size={14} aria-hidden />
                        </Button>
                      </>
                    )}
                    {!writeDisabled && (
                      <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild data-slot="button">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`更多操作 ${contact.name}`}
                            disabled={busyId === contact.id}
                          >
                            ···
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" aria-label={`联系人 ${contact.name} 更多操作`}>
                          <DropdownMenuItem
                            onSelect={() => (isEditing ? setEditingId(null) : startEdit(contact))}
                          >
                            {isEditing ? '取消编辑' : '编辑'}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant={contact.isDeparted ? 'default' : 'destructive'}
                            disabled={busyId === contact.id}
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

                {known.length > 0 && (
                  <dl className="sw-crm-contact-meta">
                    {known.map(channel => (
                      <div key={channel.label}>
                        <dt>{channel.label}</dt>
                        <dd
                          className={
                            channel.label === '手机'
                              ? 'sw-crm-num sw-crm-nowrap sw-crm-contact-phone'
                              : 'sw-crm-num'
                          }
                          style={
                            channel.label === '手机'
                              ? { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }
                              : undefined
                          }
                        >
                          {channel.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
                {known.length < channels.length && !isEditing && !writeDisabled && !contact.isDeparted && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="sw-crm-contact-supplement"
                    onClick={() => startEdit(contact)}
                  >
                    + 补充联系方式
                  </Button>
                )}

                {isEditing && !writeDisabled && (
                  <div className="sw-crm-contact-edit" data-slot="contact-edit-form">
                    <div className="sw-crm-create-grid">
                      <div className="sw-crm-field">
                        <label className="sw-crm-field-label" htmlFor={`edit-name-${contact.id}`}>
                          姓名
                        </label>
                        <Input
                          id={`edit-name-${contact.id}`}
                          value={editDraft.name}
                          onChange={e => setEditDraft(prev => ({ ...prev, name: e.target.value }))}
                        />
                      </div>
                      <div className="sw-crm-field">
                        <label className="sw-crm-field-label" htmlFor={`edit-title-${contact.id}`}>
                          职位
                        </label>
                        <Input
                          id={`edit-title-${contact.id}`}
                          value={editDraft.title}
                          onChange={e => setEditDraft(prev => ({ ...prev, title: e.target.value }))}
                        />
                      </div>
                      <div className="sw-crm-field">
                        <span className="sw-crm-field-label">决策角色</span>
                        <Select
                          label="编辑决策角色"
                          value={editDraft.decisionRole}
                          onValueChange={val =>
                            setEditDraft(prev => ({ ...prev, decisionRole: val as ContactDecision }))
                          }
                          options={DECISION_OPTIONS}
                        />
                      </div>
                      <div className="sw-crm-field">
                        <label className="sw-crm-field-label" htmlFor={`edit-phone-${contact.id}`}>
                          新手机号（留空不改）
                        </label>
                        <Input
                          id={`edit-phone-${contact.id}`}
                          placeholder="留空保持原号"
                          value={editDraft.phone}
                          onChange={e => setEditDraft(prev => ({ ...prev, phone: e.target.value }))}
                        />
                      </div>
                      <div className="sw-crm-field">
                        <label className="sw-crm-field-label" htmlFor={`edit-im-${contact.id}`}>
                          新微信号（留空不改）
                        </label>
                        <Input
                          id={`edit-im-${contact.id}`}
                          placeholder="留空保持原号"
                          value={editDraft.imHandle}
                          onChange={e => setEditDraft(prev => ({ ...prev, imHandle: e.target.value }))}
                        />
                      </div>
                      <div className="sw-crm-field">
                        <label className="sw-crm-field-label" htmlFor={`edit-email-${contact.id}`}>
                          新邮箱（留空不改）
                        </label>
                        <Input
                          id={`edit-email-${contact.id}`}
                          type="email"
                          placeholder="留空保持原邮箱"
                          value={editDraft.email}
                          onChange={e => setEditDraft(prev => ({ ...prev, email: e.target.value }))}
                        />
                      </div>
                    </div>
                    <div className="sw-crm-create-footer">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditingId(null)}>
                        取消
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busyId === contact.id}
                        onClick={() => void handleUpdateSubmit(contact)}
                      >
                        {busyId === contact.id ? '保存中…' : '保存修改'}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDangerDialog
        open={pendingDepartContact !== null}
        onOpenChange={next => {
          if (!next) setPendingDepartContact(null);
        }}
        title="确认标记联系人离职？"
        impactSummary={
          pendingDepartContact
            ? `将把联系人「${pendingDepartContact.name}」标记为已离职（保留历史记录不删除，并记入审计日志），之后可随时恢复在职。`
            : ''
        }
        confirmLabel="确认标记离职"
        cancelLabel="取消"
        loading={Boolean(pendingDepartContact && busyId === pendingDepartContact.id)}
        onConfirm={() => {
          const target = pendingDepartContact;
          if (!target) return;
          void handleToggleDeparted(target).finally(() => {
            setPendingDepartContact(null);
          });
        }}
      />
    </section>
  );
}
