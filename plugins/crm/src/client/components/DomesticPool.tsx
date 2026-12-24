import React, { useCallback, useEffect, useState } from 'react';
import { FilterBar } from '@soundworkbench/workbench-kit';
import {
  Alert, Button, DetailDrawer, Select, StatusPill, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, WorkbenchEmpty,
} from '@soundworkbench/workbench-kit/patterns';
import { hasContactData, redactContactData } from '../../shared/lead-domain';
import { POOL_REASONS, RETURN_REASONS, type PoolEvent, type PoolReason } from '../../shared/pool-domain';
import {
  claimPoolAccount, CrmApiError, getPoolAccount, listPool, type PoolItem, type PoolMetadata, type PoolQuery,
} from '../api';
import { OWNERSHIP_LABELS } from '../account-helpers';
import { formatProductLineLabel, formatShortDate, resolveScopeLabel } from '../lead-helpers';
import { EVENT_LABELS, Metrics, PoolPager, poolError, usePoolRead } from '../pool-helpers';

interface PoolProps {
  meta: PoolMetadata;
  readOnly: boolean;
  changed(message: string): void;
}

const pageSize = 20;
const quickLabels = { all: '全部', dormant: '沉睡老客', recent: '新释放', mine: '我曾释放' };
type Quick = keyof typeof quickLabels;
const day = 86400000;

function cooldownDaysLeft(claimableAt: string | null | undefined): number | null {
  if (!claimableAt) return null;
  const remaining = Date.parse(claimableAt) - Date.now();
  return remaining > 0 ? Math.ceil(remaining / day) : null;
}

// The list has no actor identifier. Only a personal cooldown proves a return without comparing display names.
async function myReturns(rows: PoolItem[], signal: AbortSignal) {
  const mine = new Map<string, string>();
  const pending: PoolItem[] = [];
  for (const item of rows) {
    if (item.claimableAt) mine.set(item.accountId, item.claimableAt);
    else if (item.claimableAt === undefined && Object.hasOwn(RETURN_REASONS, item.reason)) pending.push(item);
  }
  for (let i = 0; i < pending.length && !signal.aborted; i += 3) {
    await Promise.all(pending.slice(i, i + 3).map(async ({ accountId }) => {
      const detail = await getPoolAccount(accountId, signal);
      if (detail.claimableAt) mine.set(accountId, detail.claimableAt);
    }));
  }
  return mine;
}

export function DomesticPool(props: PoolProps) {
  const { meta } = props;
  const [query, setQuery] = useState<PoolQuery>({ page: 1 });
  const [search, setSearch] = useState('');
  const [duration, setDuration] = useState('');
  const [quick, chooseQuick] = useState<Quick>('all');
  const [expanded, toggle] = useState(false);
  const [selected, select] = useState<string>();
  const [regions, setRegions] = useState<string[]>([]);
  const invalid = hasContactData(search);
  useEffect(() => {
    if (invalid || search.trim() === (query.keyword ?? '')) return;
    const timer = setTimeout(() => {
      select(undefined);
      setQuery(prev => ({ ...prev, keyword: search.trim(), page: 1 }));
    }, 250);
    return () => clearTimeout(timer);
  }, [search, query.keyword, invalid]);

  const { data, status } = usePoolRead(useCallback((signal: AbortSignal) => listPool({ ...query, pageSize }, signal), [query]));
  useEffect(() => {
    if (data) setRegions(prev => [...new Set([...prev, ...data.items.map(row => row.region).filter(Boolean)])]);
  }, [data]);
  const releases = usePoolRead(useCallback((signal: AbortSignal) => myReturns(data?.items ?? [], signal), [data]));
  const rows = (data?.items ?? []).filter(item => item.dormantDays >= Number(duration));
  const groups = {
    all: rows,
    dormant: rows.filter(row => row.lastDealMonth && row.dormantDays >= meta.dormantDays),
    recent: rows.filter(row => Date.parse(row.enteredAt) >= Date.now() - 7 * day),
    mine: rows.filter(row => releases.data?.has(row.accountId)),
  };
  const visible = groups[quick];
  const index = visible.findIndex(row => row.accountId === selected);
  const change = (next: PoolQuery) => setQuery({ ...query, page: 1, ...next });
  const conditions = [search, query.productLine, query.region, query.reason, duration, quick !== 'all'].filter(Boolean).length;

  return <>
    <FilterBar className="sw-crm-pool-bar" search={search} searchLabel="搜索公海客户" placeholder="搜索客户名称或编号"
      onSearchChange={value => setSearch(value.slice(0, 60))} activeCount={conditions}
      onReset={() => { setQuery({ page: 1 }); setSearch(''); setDuration(''); chooseQuick('all'); }}
      quickFilters={(Object.keys(quickLabels) as Quick[]).map(id => ({
        id, label: <span title={id === 'mine' ? '本人退回且仍在冷却期' : id === 'recent' ? '近 7 天入池' : undefined}>
          {quickLabels[id]}{id === 'mine' && !releases.data ? ' …' : ''}
        </span>,
        selected: id === quick, count: id === 'mine' && !releases.data ? undefined : groups[id].length,
        onClick: () => chooseQuick(id),
      }))}
      filters={<Button size="sm" variant="outline" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
        {expanded ? '筛选 ▴' : '筛选 ▾'}
      </Button>} />
    {expanded && <div className="sw-crm-create-more-grid">
      <Select label="产线" value={query.productLine ?? ''} onValueChange={productLine => change({ productLine })}
        options={[{ value: '', label: '全部产线' }, ...meta.productLines.map(value => ({ value, label: formatProductLineLabel(value) }))]} />
      <Select label="大区" value={query.region ?? ''} onValueChange={region => change({ region })}
        options={[{ value: '', label: '全部大区' }, ...regions.map(value => ({ value, label: resolveScopeLabel(value) }))]} />
      <Select label="沉睡时长" value={duration} onValueChange={setDuration}
        options={[{ value: '', label: '全部沉睡时长' }, ...[90, 180, 365, 730].map(n => ({ value: String(n), label: '至少 ' + n + ' 天' }))]} />
      <Select label="入池原因" value={query.reason ?? ''} onValueChange={value => change({ reason: value as PoolReason || undefined })}
        options={[{ value: '', label: '全部入池原因' }, ...Object.entries(POOL_REASONS).map(([value, label]) => ({ value, label }))]} />
    </div>}
    {invalid && <Alert role="alert">请用客户名称或编号搜索，不能搜索联系方式。</Alert>}
    {status}
    {quick === 'mine' && releases.status}
    {data && <>
      <Table className="sw-crm-pool-table sw-crm-main-table" aria-label="国内公海">
        <TableHeader><TableRow>
          {['客户', '产线 / 大区', '沉睡时长', '历史成交', '入池原因 / 日期'].map(label => <TableHead key={label}>{label}</TableHead>)}
          <TableHead className="sw-crm-pool-action-col">操作</TableHead>
        </TableRow></TableHeader>
        <TableBody>{visible.map(row => {
          const cooldownDays = cooldownDaysLeft(row.claimableAt ?? releases.data?.get(row.accountId));
          return <TableRow key={row.accountId} tabIndex={0}
            onClick={() => select(row.accountId)}
            onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(row.accountId); } }}>
            <TableCell>
              <div className="sw-crm-inline-row">
                <strong className="sw-crm-cell-primary">{row.name}</strong>
                <StatusPill tone="quiet">{row.grade} 级</StatusPill>
              </div>
            </TableCell>
            <TableCell>
              <div className="sw-crm-cell-stack">
                <span className="sw-crm-cell-primary">{formatProductLineLabel(row.productLine)}</span>
                <span className="sw-crm-cell-sub">{resolveScopeLabel(row.region)}</span>
              </div>
            </TableCell>
            <TableCell><span className="sw-crm-cell-primary">{row.dormantDays} 天</span></TableCell>
            <TableCell><span className="sw-crm-cell-primary">{row.dealBand}</span></TableCell>
            <TableCell>
              <div className="sw-crm-cell-stack">
                <span className="sw-crm-cell-primary">{row.reasonLabel}</span>
                <span className="sw-crm-cell-sub">{formatShortDate(row.enteredAt)}</span>
              </div>
            </TableCell>
            <TableCell className="sw-crm-pool-action-col">
              {cooldownDays !== null
                ? <Button size="sm" variant="outline" disabled className="sw-crm-pool-action-btn"
                  onClick={e => e.stopPropagation()}>冷却剩 {cooldownDays} 天</Button>
                : <Button size="sm" variant="outline" className="sw-crm-pool-action-btn"
                  onClick={e => { e.stopPropagation(); select(row.accountId); }}>认领跟进</Button>}
            </TableCell>
          </TableRow>;
        })}</TableBody>
      </Table>
      {!visible.length && !(quick === 'mine' && releases.status) && <WorkbenchEmpty message="本页暂无符合条件的客户" />}
      <div className="sw-crm-toolbar-row">
        <span className="sw-crm-cell-sub">共 {data.total} 家{data.total > data.pageSize && ' · 快筛与沉睡时长按本页统计'}
          {quick === 'mine' && ' · 仅显示本人退回且仍在冷却期的客户'}</span>
        <PoolPager {...data} change={page => change({ page })} />
      </div>
    </>}
    {index >= 0 && <Preview {...props} rows={visible} index={index} select={select} />}
  </>;
}

function Preview({ rows, index, select, meta, readOnly, changed }: PoolProps & {
  rows: PoolItem[]; index: number; select(id?: string): void;
}) {
  const id = rows[index].accountId;
  const { data, status } = usePoolRead(useCallback((signal: AbortSignal) => getPoolAccount(id, signal), [id]));
  const [busy, setBusy] = useState(false);
  const [failure, fail] = useState<{ id: string; message: string }>();
  const item = data?.item;
  const left = meta.policy.monthlyClaimLimit - meta.quota.claimedThisMonth;
  const disabled = readOnly || !meta.actions.includes('pool.claim') ? '当前账号不可认领'
    : data?.claimableAt ? formatShortDate(data.claimableAt) + ' 起可再次认领'
    : left <= 0 ? '本月认领额度已用完'
    : meta.quota.holding >= meta.policy.holdingLimit ? '持有客户数已达上限' : null;
  async function claim() {
    if (disabled || !item || busy || item.accountId !== id) return;
    setBusy(true);
    try {
      await claimPoolAccount({ accountId: id, version: item.version });
      changed('认领成功，已加入我的客户。');
    } catch (error) {
      if (error instanceof CrmApiError && error.status === 409) changed(error.message);
      else fail({ id, message: poolError(error) });
    } finally {
      setBusy(false);
    }
  }
  const facts = item ? [
    ['产线', item.productLine && formatProductLineLabel(item.productLine)], ['大区', resolveScopeLabel(item.region)],
    ['主体类型', OWNERSHIP_LABELS[item.ownershipType as keyof typeof OWNERSHIP_LABELS]], ['最近成交月', item.lastDealMonth],
    ['入池原因', item.reasonLabel], ['入池日期', item.enteredAt && formatShortDate(item.enteredAt)],
  ] : [];
  const prev = rows[index - 1], next = rows[index + 1];
  return <DetailDrawer open size="lg" busy={busy} recordKey={id} title={rows[index].name}
    code="认领前速览" onOpenChange={open => { if (!open) select(); }}
    onPrev={prev && (() => select(prev.accountId))} onNext={next && (() => select(next.accountId))}
    status={<span className="sw-crm-inline-row sw-crm-num">
      {index + 1} / {rows.length}
      <Button variant="ghost" size="sm" aria-label="上一家" disabled={!prev || busy} onClick={() => select(prev.accountId)}>↑</Button>
      <Button variant="ghost" size="sm" aria-label="下一家" disabled={!next || busy} onClick={() => select(next.accountId)}>↓</Button>
    </span>}
    footer={<div className="sw-crm-toolbar-row sw-crm-pool-footer">
      <span>{disabled ?? `认领后本月还可认领 ${Math.max(0, left - 1)} 家`}</span>
      <Button disabled={!!disabled || !item || busy} onClick={claim}>{busy ? '正在认领…' : '确认认领到我的客户'}</Button>
    </div>}>
    {status}
    {item && <div className="sw-crm-stack">
      <Metrics items={[['沉睡时长', item.dormantDays + ' 天'], ['历史成交', item.dealBand], ['关联联系人', item.contactCount + ' 位']]} />
      <h3 className="sw-crm-drawer-heading">客户画像</h3>
      <dl className="sw-crm-kv-grid">{facts.map(([key, value]) => value &&
        <div key={key} className="sw-crm-kv-item"><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
      <h3 className="sw-crm-drawer-heading">脱敏历史摘要</h3>
      {data.history.map((event, i) => <div className="sw-crm-inline-row" key={i}>
        <span className="sw-crm-cell-sub">{formatShortDate(event.at)}</span>
        {EVENT_LABELS[event.action as PoolEvent]} · {redactContactData(event.actorName || '系统')}
        {event.reasonLabel && ' · ' + event.reasonLabel}
      </div>)}
      {!data.history.length && <span className="sw-crm-cell-sub">暂无流转记录</span>}
      <div className="sw-crm-dropzone" style={{ border: '1px solid var(--border)' }}>联系方式认领后解锁</div>
      {failure?.id === id && <Alert variant="destructive" role="alert">{failure.message}</Alert>}
    </div>}
  </DetailDrawer>;
}
