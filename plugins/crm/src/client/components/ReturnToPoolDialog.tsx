import React, { useRef, useState } from 'react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@soundworkbench/workbench-kit';
import { Alert, Button, ConfirmDangerDialog, Select } from '@soundworkbench/workbench-kit/patterns';
import { POOL_LOCK_DAYS } from '../../shared/account-domain';
import { RETURN_REASONS, type ReturnReason } from '../../shared/pool-domain';
import { isPreviewSession, poolMetadata, returnToPool, type AccountRecord } from '../api';
import { formatShortDate } from '../lead-helpers';
import { poolError, usePoolRead } from '../pool-helpers';

export interface ReturnToPoolProps {
  account: AccountRecord;
  onClose(): void;
  onReturned(): void;
}

export function returnBlocker({ erpSummary: ledger, openDeals }: AccountRecord) {
  if (ledger.hasOverseasDeal || ledger.poolLocks.includes('OVERSEAS_DEAL')) return '有海外成交，与国内公海隔离，不能退回。';
  if (ledger.poolLocks.includes('RECENT_DEAL')) {
    const until = ledger.lastDealAt && new Date(Date.parse(ledger.lastDealAt) + POOL_LOCK_DAYS * 86400000);
    return `受 ${POOL_LOCK_DAYS} 天成交硬锁保护${until ? '，保护截止 ' + formatShortDate(until.toISOString()) : ''}，不能退回。`;
  }
  if (ledger.activeDealCount > 0 || openDeals?.count) return '仍有在途商机，请先登记输赢或转交商机。';
  return null;
}

export function ReturnToPoolDialog({ account, onReturned, onClose }: ReturnToPoolProps) {
  const { data, status } = usePoolRead(poolMetadata);
  const [reason, choose] = useState<ReturnReason | ''>('');
  const [confirming, setConfirming] = useState(false);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const blocked = returnBlocker(account) || (data && (!data.actions.includes('pool.return') || isPreviewSession())
    ? '当前账号无权退回公海。' : data?.entry.paused ? '成交数据同步异常，已暂停进入公海。' : null);
  async function submit() {
    if (!data || blocked || !reason || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      await returnToPool({ accountId: account.id, version: account.version, reason });
      onReturned();
    } catch (err) {
      submitting.current = false;
      setError(poolError(err));
      setConfirming(false);
      setBusy(false);
    }
  }
  return <>
    <Dialog open={!confirming} onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>退回公海 · {account.name}</DialogTitle></DialogHeader>
        {status}
        {blocked ? <Alert role="alert">{blocked}</Alert> : data && <>
          <Select label="退回原因" value={reason} onValueChange={v => choose(v as ReturnReason)}
            options={[{ value: '', label: '请选择退回原因（必选）' }, ...data.returnReasons.map(({ key, label }) => ({ value: key, label }))]} />
          <span className="sw-crm-cell-sub">仅负责人可退回。730 天成交保护、海外隔离或在途商机会阻止退回。</span>
        </>}
        {error && <Alert variant="destructive" role="alert">{error}</Alert>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>取消</Button>
          <Button disabled={!reason || !!blocked || !data || busy} onClick={() => setConfirming(true)}>下一步</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmDangerDialog open={confirming} onOpenChange={next => { if (!submitting.current) setConfirming(next); }}
      title="确认退回公海？" confirmLabel="确认退回" cancelLabel="取消" loading={busy}
      impactSummary={`将「${account.name}」退回公海（${reason && RETURN_REASONS[reason]}）。你将失去该客户的负责人权限，${data?.policy.cooldownDays} 天内不能重新认领。`}
      onConfirm={submit} />
  </>;
}
