import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  CellCode,
  ConfirmDangerDialog,
  DetailDrawer,
  Input,
  Select,
  StatusPill,
  WorkbenchError,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import { COLLABORATION_LEVELS, type CollaborationLevel } from '../../shared/account-domain';
import {
  CrmApiError,
  fetchAccountDetail,
  fetchContacts,
  mergeAccounts,
  previewMergeAccounts,
  removeCollaborator,
  setCollaborator,
  type AccountDetailResponse,
  type AccountRecord,
  type ContactRecord,
  type MergePreviewResponse,
} from '../api';
import {
  ACCOUNT_GRADE_TONES,
  ACCOUNT_STATUS_LABELS,
  ACCOUNT_STATUS_TONES,
  buildAccountAiSummary,
  COLLABORATION_LABELS,
  formatAccountOwner,
  formatClosedDeals,
  formatCurrencyAmount,
  formatMemberName,
  formatOpenDeals,
  formatPoolProtection,
  hasOpenDeals,
  ISOLATION_LABELS,
  MERGE_BLOCKER_LABELS,
  OWNERSHIP_LABELS,
} from '../account-helpers';
import { formatProductLineLabel } from '../lead-helpers';
import { AccountContactsSection } from './AccountContactsSection';

import { loadPluginChunk } from '@soundworkbench/workbench-kit/chunk-loader';
import { deferPanel } from '../deferPanel';
import type { ReturnToPoolProps } from './ReturnToPoolDialog';

const DeferredReturnDialog = deferPanel<ReturnToPoolProps>(
  () => loadPluginChunk<typeof import('../DealsPage')>('deals').then(m => m.ReturnToPoolDialog),
  '正在加载退回规则…',
);

const COLLAB_OPTIONS = COLLABORATION_LEVELS.map(level => ({
  value: level,
  label: COLLABORATION_LABELS[level],
}));

export interface AccountDetailDrawerProps {
  open: boolean;
  accountId: string | null;
  summaryAccount: AccountRecord | null;
  allAccounts: readonly AccountRecord[];
  readOnly: boolean;
  canEdit: boolean;
  canApprove: boolean;
  position?: { current: number; total: number };
  onPrev?: () => void;
  onNext?: () => void;
  onOpenFullDetail(accountId: string): void;
  onClose(): void;
  onMutated(): void;
  onReturned?(): void;
}

export function AccountDetailDrawer({
  open,
  accountId,
  summaryAccount,
  allAccounts,
  readOnly,
  canEdit,
  canApprove,
  position,
  onPrev,
  onNext,
  onOpenFullDetail,
  onClose,
  onMutated,
  onReturned,
}: AccountDetailDrawerProps) {
  const [returnId, setReturnId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AccountDetailResponse | null>(null);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  // Collaborator management
  const [collabUserId, setCollabUserId] = useState('');
  const [collabLevel, setCollabLevel] = useState<CollaborationLevel>('collaborate');
  const [collabBusy, setCollabBusy] = useState(false);

  // Merge preview & confirmation
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergePreview, setMergePreview] = useState<MergePreviewResponse | null>(null);
  const [mergeConfirmOpen, setMergeConfirmOpen] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const seqRef = useRef(0);

  useEffect(() => {
    setReturnId(null);
    if (!open || !accountId) {
      setDetail(null);
      setContacts([]);
      setLoadError(null);
      setMergePreview(null);
      setMergeConfirmOpen(false);
      return;
    }

    setDetail(prev => prev?.account.id === accountId ? prev : null);
    setContacts([]);
    const seq = ++seqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    setActionError(null);
    setActionNotice(null);
    setMergePreview(null);
    setMergeTargetId('');

    Promise.all([
      fetchAccountDetail(accountId, controller.signal),
      fetchContacts(accountId, controller.signal),
    ])
      .then(([detailResp, contactsResp]) => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setDetail(detailResp);
        setContacts(contactsResp.items);
        setLoading(false);
      })
      .catch(err => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setLoadError(err instanceof CrmApiError ? err.message : '加载客户详情失败，请稍后重试');
        setLoading(false);
      });

    return () => controller.abort();
  }, [open, accountId, reloadTick]);

  const activeAccount = detail?.account.id === accountId ? detail.account : summaryAccount;
  const writeDisabled = readOnly || !canEdit;

  const mergeCandidates = allAccounts
    .filter(item => item.id !== activeAccount?.id && item.status !== 'merged')
    .map(item => ({ value: item.id, label: item.name }));

  async function handleAddCollaborator() {
    if (!activeAccount || writeDisabled || collabBusy) return;
    if (!collabUserId.trim()) {
      setActionError('请输入协作成员编号');
      return;
    }
    setCollabBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      await setCollaborator({
        accountId: activeAccount.id,
        userId: collabUserId.trim(),
        accessLevel: collabLevel,
      });
      setCollabUserId('');
      setActionNotice('已更新协作成员授权。');
      setReloadTick(n => n + 1);
      onMutated();
    } catch (err) {
      setActionError(err instanceof CrmApiError ? err.message : '添加协作成员失败');
    } finally {
      setCollabBusy(false);
    }
  }

  async function handleRemoveCollaborator(userId: string) {
    if (!activeAccount || writeDisabled || collabBusy) return;
    setCollabBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      await removeCollaborator({ accountId: activeAccount.id, userId });
      setActionNotice('已移除协作成员。');
      setReloadTick(n => n + 1);
      onMutated();
    } catch (err) {
      setActionError(err instanceof CrmApiError ? err.message : '移除协作成员失败');
    } finally {
      setCollabBusy(false);
    }
  }

  async function handlePreviewMerge() {
    if (!activeAccount || !canApprove || readOnly || mergeBusy) return;
    if (!mergeTargetId) {
      setActionError('请先选择目标合并客户');
      return;
    }
    setMergeBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const preview = await previewMergeAccounts({
        sourceId: activeAccount.id,
        targetId: mergeTargetId,
      });
      setMergePreview(preview);
    } catch (err) {
      setActionError(err instanceof CrmApiError ? err.message : '预览合并失败');
    } finally {
      setMergeBusy(false);
    }
  }

  async function handleConfirmMerge() {
    if (!mergePreview || !mergePreview.allowed || mergeBusy) return;
    setMergeBusy(true);
    setActionError(null);
    try {
      const res = await mergeAccounts({
        sourceId: mergePreview.source.id,
        targetId: mergePreview.target.id,
        sourceVersion: mergePreview.source.version,
        targetVersion: mergePreview.target.version,
      });
      setMergeConfirmOpen(false);
      setMergePreview(null);
      setActionNotice(
        `合并完成：已迁移 ${res.migrated.contacts} 位联系人与 ${res.migrated.leads} 条线索至「${res.account.name}」。`,
      );
      onMutated();
    } catch (err) {
      setActionError(err instanceof CrmApiError ? err.message : '执行合并失败，请刷新后重试');
    } finally {
      setMergeBusy(false);
    }
  }

  const receivable180d = activeAccount?.erpSummary.receivable180d;

  return (
    <>
      <DetailDrawer
        open={open && Boolean(accountId)}
        onOpenChange={next => {
          if (!next) onClose();
        }}
        title={activeAccount?.name ?? '客户详情'}
        code={activeAccount?.erpBpCode ? <CellCode>ERP {activeAccount.erpBpCode}</CellCode> : undefined}
        status={
          activeAccount ? (
            <StatusPill tone={ACCOUNT_GRADE_TONES[activeAccount.grade]}>
              {activeAccount.grade} 级 · {ACCOUNT_STATUS_LABELS[activeAccount.status]}
            </StatusPill>
          ) : undefined
        }
        recordKey={accountId ?? undefined}
        position={position}
        onPrev={onPrev}
        onNext={onNext}
        onOpenFullDetail={accountId ? () => onOpenFullDetail(accountId) : undefined}
        fullDetailLabel="完整详情"
        busy={collabBusy || mergeBusy}
        footer={!writeDisabled && activeAccount && activeAccount.id === accountId && activeAccount.status !== 'merged' && !loadError && (
          <Button variant="outline" disabled={loading} onClick={() => setReturnId(accountId)}>退回公海</Button>
        )}
        size="lg"
        className="sw-crm-lead-drawer"
      >
        {loading && !detail ? (
          <WorkbenchLoading message="正在加载客户详情…" />
        ) : loadError ? (
          <WorkbenchError
            message={loadError}
            retryLabel="重试"
            onRetry={() => setReloadTick(n => n + 1)}
          />
        ) : activeAccount ? (
          <div className="sw-crm-stack" data-slot="account-drawer-body">
            {actionError && <Alert variant="destructive" role="alert">{actionError}</Alert>}
            {actionNotice && <Alert role="status">{actionNotice}</Alert>}

            {/* Section 1: AI 10s Summary + 2x2 Key Ledger Metrics */}
            <section className="sw-crm-ai-card" data-slot="account-ai-summary" aria-label="AI 10 秒近况速览">
              <div className="sw-crm-drawer-heading">
                <span>AI 10 秒近况速览</span>
                <div className="sw-crm-inline-row">
                  <StatusPill tone={ACCOUNT_STATUS_TONES[activeAccount.status]}>
                    {activeAccount.isGroup ? '集团·不可签约' : ACCOUNT_STATUS_LABELS[activeAccount.status]}
                  </StatusPill>
                  {activeAccount.isolation && (
                    <StatusPill tone="warn">{ISOLATION_LABELS[activeAccount.isolation]}</StatusPill>
                  )}
                </div>
              </div>
              <p className="sw-crm-summary-text">{buildAccountAiSummary(activeAccount, contacts.length)}</p>
              <div className="sw-crm-cell-sub">
                {[
                  `负责人：${formatAccountOwner(activeAccount)}`,
                  activeAccount.legalEntityName !== activeAccount.name && `法人主体：${activeAccount.legalEntityName}`,
                  `产线：${formatProductLineLabel(activeAccount.productLine)}`,
                  OWNERSHIP_LABELS[activeAccount.ownershipType],
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </section>

            <section className="sw-crm-drawer-section" data-slot="account-metrics-2x2" aria-label="关键实账指标">
              <h4 className="sw-crm-drawer-heading">关键实账指标</h4>
              <div className="sw-crm-kpi-strip">
                <div className="sw-crm-metric-tile">
                  <span className="sw-crm-kpi-label">历史成交</span>
                  {activeAccount.erpSummary.historicalDealAmount > 0 ? (
                    <strong className="sw-crm-kpi-value">{formatClosedDeals(activeAccount)}</strong>
                  ) : (
                    <span className="sw-crm-cell-sub">{formatClosedDeals(activeAccount)}</span>
                  )}
                </div>
                <div className="sw-crm-metric-tile">
                  <span className="sw-crm-kpi-label">在途商机</span>
                  {hasOpenDeals(activeAccount) ? (
                    <strong className="sw-crm-metric-text sw-crm-num">{formatOpenDeals(activeAccount)}</strong>
                  ) : (
                    <span className="sw-crm-cell-sub">{formatOpenDeals(activeAccount)}</span>
                  )}
                </div>
                {receivable180d !== undefined && (
                  <div className="sw-crm-metric-tile">
                    <span className="sw-crm-kpi-label">近 180 天应收</span>
                    <strong className="sw-crm-kpi-value">{formatCurrencyAmount(receivable180d)}</strong>
                  </div>
                )}
                <div className="sw-crm-metric-tile">
                  <span className="sw-crm-kpi-label">公海保护标识</span>
                  <strong className="sw-crm-metric-text">{formatPoolProtection(activeAccount)}</strong>
                </div>
              </div>
            </section>

            {/* Section 2: Independent Associated Contacts */}
            <AccountContactsSection
              accountId={activeAccount.id}
              contacts={contacts}
              loading={loading}
              readOnly={readOnly}
              canEdit={canEdit}
              onChanged={() => {
                setReloadTick(n => n + 1);
                onMutated();
              }}
            />

            {/* Section 3: Quick Actions (Safe Merge + Collaborator Management) */}
            <section className="sw-crm-drawer-section" data-slot="account-quick-actions" aria-label="快捷操作">
              <h4 className="sw-crm-drawer-heading">协作成员管理</h4>
              <div className="sw-crm-collab-list">
                {detail?.collaborators.length ? (
                  detail.collaborators.map(item => (
                    <div key={item.userId} className="sw-crm-collab-row">
                      <span>
                        {formatMemberName(item.userName)} · {COLLABORATION_LABELS[item.accessLevel]}
                      </span>
                      {!writeDisabled && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={collabBusy}
                          onClick={() => void handleRemoveCollaborator(item.userId)}
                        >
                          移除
                        </Button>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="sw-crm-cell-sub">暂无协作成员</div>
                )}
              </div>

              {!writeDisabled && (
                <div className="sw-crm-action-row">
                  <div className="sw-crm-field">
                    <label className="sw-crm-field-label" htmlFor="account-collab-user">
                      成员编号
                    </label>
                    <Input
                      id="account-collab-user"
                      placeholder="输入成员 ID"
                      value={collabUserId}
                      onChange={e => setCollabUserId(e.target.value)}
                    />
                  </div>
                  <div className="sw-crm-field">
                    <span className="sw-crm-field-label">协作权限</span>
                    <Select
                      label="协作权限"
                      value={collabLevel}
                      onValueChange={val => setCollabLevel(val as CollaborationLevel)}
                      options={COLLAB_OPTIONS}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={collabBusy}
                    onClick={() => void handleAddCollaborator()}
                  >
                    添加协作
                  </Button>
                </div>
              )}

              {canApprove && !readOnly && (
                <div className="sw-crm-merge-box" data-slot="account-merge-section">
                  <h4 className="sw-crm-drawer-heading">同主体安全合并</h4>
                  <div className="sw-crm-action-row">
                    <div className="sw-crm-field sw-crm-field-grow">
                      <span className="sw-crm-field-label">合并至目标客户</span>
                      <Select
                        label="合并至目标客户"
                        value={mergeTargetId}
                        onValueChange={val => {
                          setMergeTargetId(val);
                          setMergePreview(null);
                        }}
                        options={[{ value: '', label: '选择目标客户' }, ...mergeCandidates]}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={mergeBusy || !mergeTargetId}
                      onClick={() => void handlePreviewMerge()}
                    >
                      {mergeBusy ? '校验中…' : '预览合并'}
                    </Button>
                  </div>

                  {mergePreview && (
                    <div className="sw-crm-surface sw-crm-stack" data-slot="account-merge-preview">
                      {mergePreview.allowed ? (
                        <>
                          <div className="sw-crm-cell-sub">
                            校验通过：将迁移 {mergePreview.migration.contacts} 位联系人、
                            {mergePreview.migration.collaborators} 位协作成员、
                            {mergePreview.migration.leads} 条线索至「{mergePreview.target.name}」，合并后累计成交{' '}
                            {formatCurrencyAmount(mergePreview.result.historicalDealAmount)}。
                          </div>
                          <div className="sw-crm-create-footer">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setMergeConfirmOpen(true)}
                            >
                              确认合并
                            </Button>
                          </div>
                        </>
                      ) : (
                        <Alert variant="destructive">
                          不满足安全合并条件：
                          {mergePreview.blockers
                            .map(code => MERGE_BLOCKER_LABELS[code] ?? code)
                            .join('；')}
                        </Alert>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        ) : null}
      </DetailDrawer>

      {open && returnId && returnId === accountId && activeAccount?.id === returnId && (
        <DeferredReturnDialog key={returnId} account={activeAccount} onClose={() => setReturnId(null)}
          onReturned={() => { setReturnId(null); onClose(); (onReturned ?? onMutated)(); }} />
      )}

      <ConfirmDangerDialog
        open={mergeConfirmOpen}
        onOpenChange={setMergeConfirmOpen}
        title="确认执行同主体安全合并？"
        impactSummary={
          mergePreview
            ? `源客户「${mergePreview.source.name}」将被归档为已合并，其 ${mergePreview.migration.contacts} 位联系人与 ${mergePreview.migration.leads} 条线索将迁入「${mergePreview.target.name}」，此操作不可撤销。`
            : '合并后源客户将归档为已合并，此操作不可撤销。'
        }
        confirmLabel="确认合并"
        cancelLabel="取消"
        loading={mergeBusy}
        onConfirm={() => void handleConfirmMerge()}
      />
    </>
  );
}
