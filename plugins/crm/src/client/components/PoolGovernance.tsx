import React, { useCallback, useState } from 'react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@soundworkbench/workbench-kit';
import { Alert, Button, Select, WorkbenchEmpty } from '@soundworkbench/workbench-kit/patterns';
import { AdminPlatformConfigTab } from '../../../../workbench-shell/src/client/AdminPlatformConfigTab';
import { redactContactData } from '../../shared/lead-domain';
import { POOL_EVENTS, POOL_REASONS, type PoolEvent, type PoolReason } from '../../shared/pool-domain';
import {
  assignPoolAccount, CrmApiError, getPoolPolicy, listPool, listPoolEvents, poolAssignees,
  type CrmAccess, type PoolItem, type PoolMetadata,
} from '../api';
import { formatDateTime, formatProductLineLabel } from '../lead-helpers';
import { EVENT_LABELS, PoolPager, poolError, usePoolRead } from '../pool-helpers';

type Changed = (message: string) => void;

function Assign({ item, close, changed }: { item: PoolItem; close(): void; changed: Changed }) {
  const [ownerId, choose] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { data, status } = usePoolRead(useCallback((signal: AbortSignal) => poolAssignees(item.accountId, signal), [item.accountId]));
  const eligible = data?.items.some(row => row.id === ownerId && row.available && !row.claimableAt);
  async function assign() {
    if (!eligible || busy) return;
    setBusy(true);
    try {
      const { ownerName, notified } = await assignPoolAccount({ accountId: item.accountId, version: item.version, ownerId });
      changed('已指派给' + redactContactData(ownerName) + (notified ? '。' : '，通知发送失败，请另行告知。'));
    } catch (err) {
      if (err instanceof CrmApiError && err.status === 409) changed(err.message);
      else setError(poolError(err));
      setBusy(false);
    }
  }
  return <Dialog open onOpenChange={open => { if (!busy && !open) close(); }}>
    <DialogContent showCloseButton={!busy}>
      <DialogHeader><DialogTitle>定向指派 · {item.maskedName}</DialogTitle></DialogHeader>
      {status}
      {data && <Select label="接收成员" disabled={busy} value={ownerId} onValueChange={choose}
        options={[{ value: '', label: data.items.length ? '请选择接收成员' : '暂无可指派成员' }, ...data.items.map(row => ({
          value: row.id, disabled: !row.available || !!row.claimableAt,
          label: `${redactContactData(row.name)} · 持有 ${row.holding}/${row.holdingLimit} · 本月 ${row.claimedThisMonth}/${row.monthlyClaimLimit}` +
            (row.claimableAt ? ' · 冷却中' : row.available ? '' : ' · 已达上限'),
        }))]} />}
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      <DialogFooter>
        <Button variant="outline" onClick={close} disabled={busy}>取消</Button>
        <Button onClick={assign} disabled={!eligible || busy}>确认指派</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function HighValue({ changed }: { changed: Changed }) {
  const [page, setPage] = useState(1);
  const [item, select] = useState<PoolItem>();
  const { data, status } = usePoolRead(useCallback((signal: AbortSignal) => listPool({ grade: 'A', page, pageSize: 5 }, signal), [page]));
  return <section className="sw-crm-surface sw-crm-stack">
    <h3 className="sw-crm-drawer-heading">高价值老客定向指派</h3>
    {status}
    {data?.items.map(row => <div key={row.accountId} className="sw-crm-toolbar-row">
      <span>{row.maskedName} · {formatProductLineLabel(row.productLine)} · {row.dealBand} · 沉睡 {row.dormantDays} 天</span>
      <Button size="sm" variant="outline" onClick={() => select(row)}>定向指派</Button>
    </div>)}
    {data?.total === 0 && <WorkbenchEmpty message="暂无待指派的 A 级老客" />}
    {data && <PoolPager {...data} change={setPage} />}
    {item && <Assign item={item} close={() => select(undefined)} changed={changed} />}
  </section>;
}

function Audit() {
  const [action, setAction] = useState<PoolEvent>();
  const [page, setPage] = useState(1);
  const { data, status } = usePoolRead(useCallback((signal: AbortSignal) =>
    listPoolEvents({ action, page, pageSize: 20 }, signal), [action, page]));
  return <section className="sw-crm-surface sw-crm-stack">
    <div className="sw-crm-toolbar-row">
      <h3 className="sw-crm-drawer-heading">不可篡改审计流</h3>
      <Select label="审计动作" value={action ?? ''} onValueChange={value => { setAction(value as PoolEvent || undefined); setPage(1); }}
        options={[{ value: '', label: '全部动作' }, ...POOL_EVENTS.map(value => ({ value, label: EVENT_LABELS[value] }))]} />
    </div>
    {status}
    {data?.items.map(event => {
      const reason = event.detail?.reason;
      const label = typeof reason === 'string' && Object.hasOwn(POOL_REASONS, reason) ? POOL_REASONS[reason as PoolReason] : '';
      return <div key={event.id} className="sw-crm-inline-row">
        <span className="sw-crm-cell-sub sw-crm-num">{formatDateTime(event.at)}</span>
        <strong>{redactContactData(event.actorName || '系统')}</strong>
        {EVENT_LABELS[event.action as PoolEvent]} · {event.maskedName}
        {event.memberName && event.memberName !== event.actorName && ' → ' + redactContactData(event.memberName)}
        {label && ' · ' + label}
      </div>;
    })}
    {data && <PoolPager {...data} change={setPage} />}
    {data?.items.length === 0 && <WorkbenchEmpty message="暂无匹配的审计记录" />}
  </section>;
}

export function PoolGovernance({ meta, access, readOnly, changed }: {
  meta: PoolMetadata; access: CrmAccess; readOnly: boolean; changed: Changed;
}) {
  const [config, setConfig] = useState(false);
  const { data, status } = usePoolRead(getPoolPolicy);
  const policy = data?.value;
  return <div className="sw-crm-stack">
    <section className="sw-crm-surface sw-crm-stack">
      <div className="sw-crm-toolbar-row">
        <h3 className="sw-crm-drawer-heading">公海治理规则</h3>
        <Button variant="outline" size="sm" disabled={readOnly} onClick={() => setConfig(true)}>前往平台配置中心 →</Button>
      </div>
      {status}
      {policy && <div className="sw-crm-num">
        持有上限 {policy.holdingLimit} 家 · 每月认领 {policy.monthlyClaimLimit} 家 · 退回冷却 {policy.cooldownDays} 天 · 提前 {policy.reminderDays} 天提醒
      </div>}
      <span className="sw-crm-cell-sub">730 天成交硬锁保护 · 海外隔离 · 认领前脱敏</span>
      {meta.entry.paused && <Alert role="status">成交数据同步异常，已暂停进入公海。</Alert>}
    </section>
    {config && <Dialog open onOpenChange={open => { if (!open) { setConfig(false); changed(''); } }}>
      <DialogContent className="sw-admin-dialog sw-crm-pool-config">
        <DialogHeader><DialogTitle>平台配置中心</DialogTitle></DialogHeader>
        <AdminPlatformConfigTab chinese roles={access.roles} readOnly={readOnly || !data?.editable} />
      </DialogContent>
    </Dialog>}
    {!readOnly && meta.actions.includes('pool.assign') && <HighValue changed={changed} />}
    {meta.actions.includes('pool.audit_read') && <Audit />}
  </div>;
}
