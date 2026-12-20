import React, { useCallback, useState } from 'react';
import {
  Button, Input, Select, StatusPill, WorkbenchDataTable, WorkbenchDataTableToolbar,
  WorkbenchPage, WorkbenchPageHeader, WorkbenchPagination, WorkbenchTabs, type WorkbenchColumn,
} from '@soundworkbench/workbench-kit';
import { QMS_TRUST_LEVEL_LABELS } from '../../shared/inspection';
import { DEFAULT_QMS_ROLE_LABEL, EMPTY_QMS_CAPABILITIES } from '../../shared/roles';
import { QMS_SUPPLIER_GRADES, type QmsSupplierFreeze, type QmsSupplierScorecard } from '../../shared/supplierQuality';
import { computeSupplierScorecards, listSupplierFreezes } from '../api';
import type { QmsPageProps } from './DashboardPage';
import { SupplierQualityDrawer, type SupplierTarget } from './SupplierQualityDrawer';
import {
  gradeLabels, loadPeriod, loadSyncSummary, riskLabels, statusLabels, supplierError, syncLabels, useSupplierQuery,
} from './supplierQuality';

const tabs = [{ key: 'scores', label: '绩效评分' }, { key: 'freezes', label: '冻结审批' }] as const;
const pageSize = 20;
const numeric = 'qms-col-numeric qms-code-mono tabular-nums';

function metric(key: 'lotCount' | 'lotPassRatePct' | 'dppm' | 'scarOnTimeRatePct' | 'compositeScore',
  label: string, suffix = ''): WorkbenchColumn<QmsSupplierScorecard> {
  return {
    key, header: <span className={numeric}>{label}</span>,
    cell: row => {
      const value = row[key];
      const digits = key === 'lotCount' || key === 'dppm' ? 0 : 2;
      return <span className={numeric}>{value == null ? '—' : value.toFixed(digits) + suffix}</span>;
    },
  };
}

type Open = (target: SupplierTarget) => void;

function scoreColumns(open: Open): WorkbenchColumn<QmsSupplierScorecard>[] {
  return [
    { key: 'supplierName', header: '供应商名称 / 编码', cell: card => <>
      <Button variant="link" size="sm" data-supplier-detail="" onClick={() => open({ card })}>{card.supplierName}</Button>
      <div className="qms-muted-text">{card.supplierCode || '未关联编码'}</div>
    </> },
    metric('lotCount', '实测批次'), metric('lotPassRatePct', '批合格率', '%'), metric('dppm', 'DPPM'),
    metric('scarOnTimeRatePct', 'SCAR 及时率', '%'), metric('compositeScore', '综合分'),
    { key: 'grade', header: '绩效等级', cell: row =>
      <StatusPill tone={row.grade === 'D' ? 'danger' : row.grade === 'C' ? 'warn'
        : row.grade === 'insufficient_sample' ? 'neutral' : 'ok'}>{gradeLabels[row.grade]}</StatusPill> },
    { key: 'trustLevel', header: '可信度', cell: row =>
      <StatusPill tone={row.trustLevel === 'empirical_estimate' ? 'warn' : 'info'}>
        {QMS_TRUST_LEVEL_LABELS[row.trustLevel]}
      </StatusPill> },
  ];
}

function freezeColumns(open: Open): WorkbenchColumn<QmsSupplierFreeze>[] {
  return [
    { key: 'freezeCode', header: '申请单号', cell: freeze =>
      <Button variant="link" size="sm" data-supplier-detail="" onClick={() => open({ freeze })}>{freeze.freezeCode}</Button> },
    { key: 'supplierName', header: '供应商', cell: row => <>{row.supplierName}
      <div className="qms-muted-text">{row.supplierCode}</div></> },
    { key: 'targetRiskLevel', header: '目标风险等级', cell: row => riskLabels[row.targetRiskLevel] },
    { key: 'freezePreferred', header: '冻结优选', cell: row => row.freezePreferred ? '是' : '否' },
    { key: 'status', header: '审批状态', cell: row =>
      <StatusPill tone={row.status === 'pending' ? 'warn' : row.status === 'approved' ? 'ok' : 'neutral'}>
        {statusLabels[row.status]}
      </StatusPill> },
    { key: 'plmSyncStatus', header: 'PLM 同步状态', cell: row => syncLabels[row.plmSyncStatus] },
    { key: 'proofCode', header: '裁决凭证编号', cell: row => <span className="qms-code-mono">{row.proofCode || '—'}</span> },
  ];
}

function openRow(event: React.MouseEvent<HTMLDivElement>) {
  const target = event.target;
  if (!(target instanceof Element) || target.closest('button, a')) return;
  target.closest('tbody tr')?.querySelector<HTMLButtonElement>('button[data-supplier-detail]')?.click();
}

function pagination(offset: number, total: number, change: (offset: number) => void) {
  return <WorkbenchPagination label="供应绩效分页" previous="上一页" next="下一页"
    offset={offset} pageSize={pageSize} total={total} onChange={change}
    nextOffset={offset + pageSize < total ? offset + pageSize : null} />;
}

function Scores({ period, changePeriod, canWrite, open }: {
  period: string; changePeriod: (value: string) => void; canWrite: boolean; open: Open;
}) {
  const [keyword, setKeyword] = useState('');
  const [grade, setGrade] = useState<QmsSupplierScorecard['grade'] | ''>('');
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const valid = /^[1-9]\d{3}-(?:0[1-9]|1[0-2]|Q[1-4])$/.test(period);
  const periodKey = valid ? period : '';
  const scores = useSupplierQuery(useCallback((signal: AbortSignal) => loadPeriod(periodKey, signal), [periodKey]));
  const sync = useSupplierQuery(loadSyncSummary);
  const cards = valid ? scores.data : undefined;
  const query = keyword.trim().toLowerCase();
  const filtered = (cards ?? []).filter(row => (!grade || row.grade === grade)
    && [row.supplierName, row.supplierCode].some(text => text.toLowerCase().includes(query)));

  async function compute() {
    if (!canWrite || !valid || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await computeSupplierScorecards({ periodKey });
      setMessage(`${result.periodKey} 卷算完成，共 ${result.total} 家供应商`);
      setOffset(0);
      scores.reload();
    } catch (error) {
      setMessage(supplierError(error));
    } finally {
      setBusy(false);
    }
  }

  const toolbar = <WorkbenchDataTableToolbar
    search={{ 'aria-label': '搜索供应商', placeholder: '供应商名称或编码', value: keyword,
      onChange: e => { setKeyword(e.target.value); setOffset(0); } }}
    filters={<>
      <label className="qms-inline-row">统计周期
        <Input aria-label="统计周期" placeholder="年月或季度" value={period} disabled={busy} maxLength={7}
          aria-invalid={!valid} onChange={e => {
            changePeriod(e.target.value.toUpperCase()); setOffset(0); setMessage('');
          }} />
      </label>
      <Select<QmsSupplierScorecard['grade'] | ''> label="绩效等级筛选" value={grade}
        options={[{ value: '', label: '全部等级' }, ...QMS_SUPPLIER_GRADES.map(value => ({ value, label: gradeLabels[value] }))]}
        onValueChange={value => { setGrade(value); setOffset(0); }} />
    </>}
    actions={canWrite && <Button size="sm" disabled={!valid || busy} onClick={compute}>
      {busy ? '正在卷算…' : '执行周期卷算'}
    </Button>}
    summary={valid ? <span role="status">{message || '按月或季度统计来料检验与供应改善记录'}</span>
      : <span role="alert">请输入年月或季度，例如 2026-01 或 2026-Q1</span>} />;

  return <>
    <dl className="qms-supplier-stats" aria-label="供应绩效概览">
      <div><dt>已评估供应商数</dt><dd>{cards?.length ?? '—'}</dd></div>
      <div><dt>D 级预警数</dt><dd>{cards?.filter(card => card.grade === 'D').length ?? '—'}</dd></div>
      <div><dt>样本不足参考数</dt><dd>{cards?.filter(card => card.grade === 'insufficient_sample').length ?? '—'}</dd></div>
      <div><dt>PLM 风险同步状态（全部已批准）</dt><dd>{sync.error
        ? <Button variant="link" size="sm" onClick={sync.reload}>获取失败，重试</Button> : sync.data ?? '—'}</dd></div>
    </dl>
    <div className="qms-table-shell" onClick={openRow}>
      <WorkbenchDataTable label="绩效评分" rows={filtered.slice(offset, offset + pageSize)}
        columns={scoreColumns(open)} rowKey={row => row.id} toolbar={toolbar}
        loading={scores.loading} error={scores.error} onRetry={scores.reload}
        pagination={pagination(offset, filtered.length, setOffset)}
        empty={valid ? '暂无匹配的供应商评分' : '请选择有效的统计周期'} />
    </div>
  </>;
}

function Freezes({ open, revision }: { open: Open; revision: number }) {
  const [offset, setOffset] = useState(0);
  const list = useSupplierQuery(useCallback((signal: AbortSignal) =>
    listSupplierFreezes({ page: offset / pageSize + 1, pageSize }, signal), [offset, revision]));
  return <div className="qms-table-shell" onClick={openRow}>
    <WorkbenchDataTable label="冻结审批" rows={list.data?.items ?? []} rowKey={row => row.id}
      columns={freezeColumns(open)} pagination={pagination(offset, list.data?.total ?? 0, setOffset)}
      loading={list.loading} error={list.error} onRetry={list.reload} empty="暂无优选冻结或风险预警申请" />
  </div>;
}

export function SupplierQualityPage({ roleLabel = DEFAULT_QMS_ROLE_LABEL, capabilities = EMPTY_QMS_CAPABILITIES }: QmsPageProps) {
  const [tab, setTab] = useState<typeof tabs[number]['key']>('scores');
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [target, setTarget] = useState<SupplierTarget>();
  const [revision, setRevision] = useState(0);
  const [created, setCreated] = useState('');
  const canWrite = capabilities.canManageInspections;
  return <WorkbenchPage as="main">
    <WorkbenchPageHeader title="供应绩效" badge={<StatusPill tone="info">{roleLabel}</StatusPill>}
      actions={tab === 'freezes' && canWrite && <Button size="sm" onClick={() => setTarget({ create: true })}>
        发起优选冻结
      </Button>} />
    <WorkbenchTabs<typeof tabs[number]['key']> label="供应绩效视图" items={tabs} value={tab}
      onChange={value => { setTab(value); setTarget(undefined); setCreated(''); }} />
    {created && <div role="status">已提交申请 {created}</div>}
    {tab === 'scores'
      ? <Scores period={period} changePeriod={setPeriod} canWrite={canWrite} open={setTarget} />
      : <Freezes key={created} open={setTarget} revision={revision} />}
    {target && <SupplierQualityDrawer target={target} capabilities={capabilities}
      close={() => setTarget(undefined)}
      onCreated={item => { setTarget(undefined); setCreated(item.freezeCode); setTab('freezes'); }}
      onDecided={freeze => { setTarget({ freeze }); setRevision(n => n + 1); }} />}
  </WorkbenchPage>;
}
