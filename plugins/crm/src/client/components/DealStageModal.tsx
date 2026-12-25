import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  Checkbox,
  ConfirmDangerDialog,
  Input,
  Select,
  Textarea,
} from '@soundworkbench/workbench-kit/patterns';
import { OPEN_STAGES, type DealSettings, type DealStage } from '../../shared/deal-domain';
import {
  advanceDeal,
  createDeal,
  CrmApiError,
  fetchAccountList,
  reopenDeal,
  type AccountRecord,
  type DealMetadata,
  type DealRecord,
} from '../api';
import { DEAL_STAGE_LABELS } from '../deal-helpers';
import { formatProductLineLabel } from '../lead-helpers';

export interface DealCloseModalProps {
  open: boolean;
  deal: DealRecord | null;
  targetStage: 'won' | 'lost' | null;
  settings: DealSettings;
  onClose(): void;
  onSuccess(updated: DealRecord): void;
  onVersionConflict?(message: string): void;
}

export function DealCloseModal({
  open,
  deal,
  targetStage,
  settings,
  onClose,
  onSuccess,
  onVersionConflict,
}: DealCloseModalProps) {
  const [reason, setReason] = useState('');
  const [reviewSummary, setReviewSummary] = useState('');
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [contractAmount, setContractAmount] = useState('');
  const [orderNo, setOrderNo] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !deal || !targetStage) return;
    const reasons = targetStage === 'won' ? settings.winReasons : settings.lossReasons;
    setReason(reasons[0] ?? '');
    setReviewSummary(deal.reviewSummary ?? '');
    setReviewConfirmed(false);
    setContractAmount(deal.amount > 0 ? String(deal.amount) : '');
    setOrderNo(deal.orderNo ?? '');
    setConfirmOpen(false);
    setError(null);
    setBusy(false);
  }, [open, deal, targetStage, settings]);

  if (!deal || !targetStage) return null;

  const isWon = targetStage === 'won';
  const reasonOptions = (isWon ? settings.winReasons : settings.lossReasons).map(item => ({
    value: item,
    label: item,
  }));

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!deal || !targetStage) return;
    if (!reason) {
      setError(isWon ? '请选择赢单原因' : '请选择输单原因');
      return;
    }
    if (!reviewSummary.trim() || !reviewConfirmed) {
      setError('请填写复盘总结并勾选确认复盘');
      return;
    }
    if (isWon && (!contractAmount.trim() || !orderNo.trim())) {
      setError('赢单结单必须填写签约金额与订单号');
      return;
    }
    setError(null);
    setConfirmOpen(true);
  }

  async function executeClose() {
    if (!deal || !targetStage) return;
    setBusy(true);
    setError(null);
    try {
      const res = await advanceDeal({
        dealId: deal.id,
        version: deal.version,
        toStage: targetStage,
        reason,
        reviewSummary: reviewSummary.trim(),
        reviewConfirmed: true,
        ...(isWon ? { contractAmount: contractAmount.trim(), orderNo: orderNo.trim() } : {}),
      });
      setConfirmOpen(false);
      onSuccess(res.deal);
      onClose();
    } catch (err) {
      setConfirmOpen(false);
      if (err instanceof CrmApiError && err.status === 409 && err.code === 'VERSION_CONFLICT') {
        onVersionConflict?.(err.message);
        onClose();
        return;
      }
      setError(err instanceof Error ? err.message : '结单提交失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
        <DialogContent aria-label={isWon ? '赢单结单确认' : '输单结单确认'}>
          <DialogHeader>
            <DialogTitle>{isWon ? '赢单结单确认' : '输单结单确认'}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="sw-crm-stack">
            <p className="sw-crm-summary-text">
              商机：{deal.name}（结单后将锁定阶段与金额，如需调整须走特批重启）
            </p>
            {error && <Alert variant="destructive">{error}</Alert>}
            <label className="sw-crm-field">
              <span className="sw-crm-field-label">{isWon ? '赢单原因 *' : '输单原因 *'}</span>
              <Select
                label={isWon ? '赢单原因' : '输单原因'}
                value={reason}
                onValueChange={setReason}
                options={reasonOptions}
                disabled={busy}
              />
            </label>
            {isWon && (
              <div className="sw-crm-deal-two-col">
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">签约金额（元）*</span>
                  <Input
                    aria-label="签约金额"
                    type="number"
                    min={0}
                    step="0.01"
                    value={contractAmount}
                    onChange={e => setContractAmount(e.target.value)}
                    disabled={busy}
                  />
                </label>
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">合同 / 订单号 *</span>
                  <Input
                    aria-label="订单号"
                    value={orderNo}
                    onChange={e => setOrderNo(e.target.value)}
                    placeholder="如 SO-2026-001"
                    disabled={busy}
                  />
                </label>
              </div>
            )}
            <label className="sw-crm-field">
              <span className="sw-crm-field-label">结单复盘总结 *</span>
              <Textarea
                aria-label="结单复盘总结"
                rows={3}
                value={reviewSummary}
                onChange={e => setReviewSummary(e.target.value)}
                placeholder="请记录关键胜负原因、价格与技术决策要点"
                disabled={busy}
              />
            </label>
            <label className="sw-crm-checkbox-inline">
              <Checkbox
                checked={reviewConfirmed}
                onCheckedChange={checked => setReviewConfirmed(checked === true)}
                disabled={busy}
              />
              <span>已确认复盘信息真实完整</span>
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                取消
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? '提交中…' : isWon ? '确认赢单' : '确认输单'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDangerDialog
        open={confirmOpen}
        onOpenChange={next => {
          if (!next && !busy) setConfirmOpen(false);
        }}
        title={isWon ? '确认赢单并锁定商机？' : '确认输单并锁定商机？'}
        impactSummary={`提交后商机「${deal.name}」将锁定阶段与金额（原因：${reason}），后续如需修改必须通过特批重启并留存审计。`}
        confirmLabel={isWon ? '确认锁定赢单' : '确认锁定输单'}
        cancelLabel="返回修改"
        loading={busy}
        onConfirm={() => void executeClose()}
      />
    </>
  );
}

export interface DealReopenModalProps {
  open: boolean;
  deal: DealRecord | null;
  onClose(): void;
  onSuccess(updated: DealRecord): void;
}

export function DealReopenModal({ open, deal, onClose, onSuccess }: DealReopenModalProps) {
  const [toStage, setToStage] = useState<DealStage>('negotiation');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !deal) return;
    setToStage('negotiation');
    setReason('');
    setError(null);
    setBusy(false);
  }, [open, deal]);

  if (!deal) return null;

  const stageOptions = OPEN_STAGES.map(stage => ({
    value: stage,
    label: DEAL_STAGE_LABELS[stage],
  }));

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!deal) return;
    if (!reason.trim()) {
      setError('请填写特批重启原因');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await reopenDeal({
        dealId: deal.id,
        version: deal.version,
        toStage,
        reason: reason.trim(),
      });
      onSuccess(res.deal);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '特批重启失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent aria-label="特批重启商机">
        <DialogHeader>
          <DialogTitle>特批重启商机</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="sw-crm-stack">
          <p className="sw-crm-summary-text">
            商机：{deal.name}（原结单记录将完整保留在审计日志中）
          </p>
          {error && <Alert variant="destructive">{error}</Alert>}
          <label className="sw-crm-field">
            <span className="sw-crm-field-label">重启至阶段 *</span>
            <Select
              label="重启至阶段"
              value={toStage}
              onValueChange={val => setToStage(val as DealStage)}
              options={stageOptions}
              disabled={busy}
            />
          </label>
          <label className="sw-crm-field">
            <span className="sw-crm-field-label">特批重启原因 *</span>
            <Textarea
              aria-label="特批重启原因"
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="请说明特批重启依据与客户最新变化"
              disabled={busy}
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? '提交中…' : '确认特批重启'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface DealCreateModalProps {
  open: boolean;
  metadata: DealMetadata;
  onClose(): void;
  onCreated(deal: DealRecord): void;
}

export function DealCreateModal({ open, metadata, onClose, onCreated }: DealCreateModalProps) {
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [accountId, setAccountId] = useState('');
  const [name, setName] = useState('');
  const [productLine, setProductLine] = useState(metadata.productLines[0] ?? '');
  const [amount, setAmount] = useState('');
  const [expectedEndDate, setExpectedEndDate] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [nextActionDueAt, setNextActionDueAt] = useState('');
  const [requirementSummary, setRequirementSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setProductLine(metadata.productLines[0] ?? '');
    setAmount('');
    setExpectedEndDate('');
    setNextAction('');
    setNextActionDueAt('');
    setRequirementSummary('');
    setError(null);
    setBusy(false);

    const controller = new AbortController();
    fetchAccountList({ view: 'personal', status: 'active', pageSize: 50 }, controller.signal)
      .then(res => {
        if (controller.signal.aborted) return;
        const signable = res.items.filter(a => a.signable !== false);
        setAccounts(signable);
        setAccountId(prev => prev || signable[0]?.id || '');
      })
      .catch(() => {
        // Account list fallback: allow manual ID entry if list is unavailable
      });
    return () => controller.abort();
  }, [open, metadata.productLines]);

  const accountOptions = accounts.map(acc => ({
    value: acc.id,
    label: `${acc.name}（${acc.accountCode}）`,
  }));

  const lineOptions = metadata.productLines.map(code => ({
    value: code,
    label: formatProductLineLabel(code),
  }));

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!accountId.trim()) {
      setError('请选择或填写签约客户');
      return;
    }
    if (!name.trim()) {
      setError('请填写商机名称');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const eventKey = `deal-create-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await createDeal({
        eventKey,
        accountId: accountId.trim(),
        name: name.trim(),
        productLine: productLine || undefined,
        amount: amount.trim() ? amount.trim() : undefined,
        expectedEndDate: expectedEndDate ? new Date(expectedEndDate).toISOString() : undefined,
        nextAction: nextAction.trim() || undefined,
        nextActionDueAt: nextActionDueAt ? new Date(nextActionDueAt).toISOString() : undefined,
        requirementSummary: requirementSummary.trim() || undefined,
      });
      onCreated(res.deal);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '新建商机失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent aria-label="新建商机">
        <DialogHeader>
          <DialogTitle>新建商机</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="sw-crm-stack">
          {error && <Alert variant="destructive">{error}</Alert>}
          <label className="sw-crm-field">
            <span className="sw-crm-field-label">归属客户 *</span>
            {accountOptions.length > 0 ? (
              <Select
                label="归属客户"
                value={accountId}
                onValueChange={setAccountId}
                options={accountOptions}
                disabled={busy}
              />
            ) : (
              <Input
                aria-label="归属客户编号"
                value={accountId}
                onChange={e => setAccountId(e.target.value)}
                placeholder="请输入签约客户编号"
                disabled={busy}
              />
            )}
          </label>
          <label className="sw-crm-field">
            <span className="sw-crm-field-label">商机名称 *</span>
            <Input
              aria-label="商机名称"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="如：华科声学二期检测线扩容项目"
              disabled={busy}
            />
          </label>
          <div className="sw-crm-deal-two-col">
            <label className="sw-crm-field">
              <span className="sw-crm-field-label">产品线</span>
              <Select
                label="产品线"
                value={productLine}
                onValueChange={setProductLine}
                options={lineOptions}
                disabled={busy}
              />
            </label>
            <label className="sw-crm-field">
              <span className="sw-crm-field-label">预估金额（元）</span>
              <Input
                aria-label="预估金额"
                type="number"
                min={0}
                step="0.01"
                value={amount}
                onChange={e => setAmount(e.target.value)}
                placeholder="0"
                disabled={busy}
              />
            </label>
          </div>
          <div className="sw-crm-deal-two-col">
            <label className="sw-crm-field">
              <span className="sw-crm-field-label">预计结单日期</span>
              <Input
                aria-label="预计结单日期"
                type="date"
                value={expectedEndDate}
                onChange={e => setExpectedEndDate(e.target.value)}
                disabled={busy}
              />
            </label>
            <label className="sw-crm-field">
              <span className="sw-crm-field-label">下一步到期日</span>
              <Input
                aria-label="下一步到期日"
                type="date"
                value={nextActionDueAt}
                onChange={e => setNextActionDueAt(e.target.value)}
                disabled={busy}
              />
            </label>
          </div>
          <label className="sw-crm-field">
            <span className="sw-crm-field-label">下一步行动</span>
            <Input
              aria-label="下一步行动"
              value={nextAction}
              onChange={e => setNextAction(e.target.value)}
              placeholder="如：安排技术交流并确认方案边界"
              disabled={busy}
            />
          </label>
          <label className="sw-crm-field">
            <span className="sw-crm-field-label">需求摘要</span>
            <Textarea
              aria-label="需求摘要"
              rows={2}
              value={requirementSummary}
              onChange={e => setRequirementSummary(e.target.value)}
              placeholder="简述应用场景与关键指标"
              disabled={busy}
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? '创建中…' : '确认创建'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
