import React, { useCallback, useState } from 'react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@soundworkbench/workbench-kit';
import { Alert, Button, StatusPill, Textarea, WorkbenchEmpty } from '@soundworkbench/workbench-kit/patterns';
import { POOL_LOCK_DAYS } from '../../shared/account-domain';
import { hasContactData } from '../../shared/lead-domain';
import { accountDetailPath, addTimelineNote, fetchAccountList, makeEventKey, poolReminders } from '../api';
import { formatShortDate } from '../lead-helpers';
import { PoolPager, poolError, usePoolRead } from '../pool-helpers';

type Customer = { accountId: string; name: string };

function FollowUp({ customer, close, saved }: { customer: Customer; close(): void; saved(): void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [eventKey, setKey] = useState(() => makeEventKey('pool-note'));
  async function submit() {
    if (busy || !note.trim() || hasContactData(note)) return;
    setBusy(true);
    try {
      await addTimelineNote({ accountId: customer.accountId, eventKey, note: note.trim() });
      saved();
    } catch (err) {
      setBusy(false);
      setError(poolError(err));
    }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent showCloseButton={!busy}>
      <DialogHeader><DialogTitle>记一条跟进 · {customer.name}</DialogTitle></DialogHeader>
      <Textarea aria-label="跟进内容" placeholder="本次沟通与下一步" maxLength={2000} disabled={busy} value={note}
        onChange={e => { if (error) setKey(makeEventKey('pool-note')); setError(''); setNote(e.target.value); }} />
      {hasContactData(note) && <Alert role="alert">跟进内容不能包含联系方式。</Alert>}
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={close}>取消</Button>
        <Button disabled={busy || !note.trim() || hasContactData(note)} onClick={submit}>保存跟进</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function PoolProtection({ readOnly, onOpenAccount }: { readOnly: boolean; onOpenAccount?(path: string): void }) {
  const [page, setPage] = useState(1);
  const [customer, edit] = useState<Customer>();
  const [notice, notify] = useState('');
  const reminders = usePoolRead(poolReminders);
  const locked = usePoolRead(useCallback((signal: AbortSignal) =>
    fetchAccountList({ view: 'personal', segment: 'protected', page, pageSize: 20 }, signal), [page]));

  function actions(target: Customer) {
    const path = accountDetailPath(target.accountId);
    return <div className="sw-crm-inline-row">
      <Button size="sm" variant="outline" onClick={() => onOpenAccount ? onOpenAccount(path) : window.location.assign(path)}>
        查看客户全景 →
      </Button>
      {!readOnly && <Button size="sm" variant="outline" onClick={() => edit(target)}>记一条跟进</Button>}
    </div>;
  }
  return <section className="sw-crm-stack" aria-label="保护与温柔提醒">
    {notice && <Alert role="status">{notice}</Alert>}
    {reminders.status}
    {reminders.data?.items.map(row => <div key={row.accountId} className="sw-crm-toolbar-row sw-crm-surface">
      <div className="sw-crm-inline-row">
        <strong>{row.name}</strong>
        <StatusPill tone="warn">距温柔提醒剩 {row.workdaysLeft} 天</StatusPill>
        <span className="sw-crm-cell-sub">到期 {formatShortDate(row.dueAt)}</span>
      </div>
      {actions(row)}
    </div>)}
    {locked.status}
    {locked.data?.items.map(({ id, name, erpSummary: { lastDealAt } }) => lastDealAt &&
      <div key={id} className="sw-crm-toolbar-row sw-crm-surface">
        <div className="sw-crm-inline-row">
          <strong>{name}</strong>
          <StatusPill tone="info">{POOL_LOCK_DAYS} 天成交硬锁保护</StatusPill>
          <span className="sw-crm-cell-sub">最近成交 {formatShortDate(lastDealAt)} · 保护截止 {
            formatShortDate(new Date(Date.parse(lastDealAt) + POOL_LOCK_DAYS * 86400000).toISOString())
          }</span>
        </div>
        {actions({ accountId: id, name })}
      </div>)}
    {locked.data && <PoolPager {...locked.data} change={setPage} />}
    {locked.data?.total === 0 && reminders.data?.items.length === 0 && <WorkbenchEmpty message="暂无成交保护或临期提醒" />}
    <div className="sw-crm-cell-sub">夜间静默，21:00 后的提醒顺延至次日 09:05。到期不会自动退回公海。</div>
    {customer && <FollowUp customer={customer} close={() => edit(undefined)} saved={() => {
      edit(undefined);
      notify('已记录跟进，提醒周期已更新。');
      reminders.reload();
      locked.reload();
    }} />}
  </section>;
}
