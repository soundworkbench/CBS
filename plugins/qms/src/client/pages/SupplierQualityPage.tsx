import React, { useCallback, useState } from 'react';
import {
  Button, CollectionView, Input, StatusPill, WorkbenchPage, WorkbenchPageHeader, WorkbenchTabs,
  type CollectionColumnOption, type CollectionFilterDef, type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { QMS_TRUST_LEVEL_LABELS } from '../../shared/inspection';
import { DEFAULT_QMS_ROLE_LABEL, EMPTY_QMS_CAPABILITIES } from '../../shared/capabilities';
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

function metric(
  key: 'lotCount' | 'lotPassRatePct' | 'dppm' | 'scarOnTimeRatePct' | 'compositeScore',
  label: string,
  suffix = '',
): CollectionColumnOption<QmsSupplierScorecard> {
  return {
    key,
    label,
    align: 'right',
    render: row => {
      const value = row[key];
      const digits = key === 'lotCount' || key === 'dppm' ? 0 : 2;
      return <span className={numeric}>{value == null ? '—' : value.toFixed(digits) + suffix}</span>;
    },
  };
}

type Open = (target: SupplierTarget) => void;

const scoreFilters: readonly CollectionFilterDef<QmsSupplierScorecard>[] = [
  {
    key: 'grade',
    label: '绩效等级',
    pinned: true,
    options: QMS_SUPPLIER_GRADES.map(value => ({ value, label: gradeLabels[value] })),
  },
];

const scoreColumns: readonly CollectionColumnOption<QmsSupplierScorecard>[] = [
  {
    key: 'supplierName',
    label: '供应商名称',
    primary: true,
    render: card => card.supplierName,
  },
  {
    key: 'supplierCode',
    label: '供应商编码',
    render: card => <span className="qms-code-mono">{card.supplierCode || '未关联编码'}</span>,
  },
  metric('lotCount', '实测批次'),
  metric('lotPassRatePct', '批合格率', '%'),
  metric('dppm', 'DPPM'),
  metric('scarOnTimeRatePct', 'SCAR 及时率', '%'),
  metric('compositeScore', '综合分'),
  {
    key: 'grade',
    label: '绩效等级',
    render: row => (
      <StatusPill tone={row.grade === 'D' ? 'danger' : row.grade === 'C' ? 'warn'
        : row.grade === 'insufficient_sample' ? 'neutral' : 'ok'}>
        {gradeLabels[row.grade]}
      </StatusPill>
    ),
  },
  {
    key: 'trustLevel',
    label: '可信度',
    render: row => (
      <StatusPill tone={row.trustLevel === 'empirical_estimate' ? 'warn' : 'info'}>
        {QMS_TRUST_LEVEL_LABELS[row.trustLevel]}
      </StatusPill>
    ),
  },
];

const freezeColumns: readonly CollectionColumnOption<QmsSupplierFreeze>[] = [
  {
    key: 'freezeCode',
    label: '申请单号',
    primary: true,
    render: freeze => <span className="qms-code-mono">{freeze.freezeCode}</span>,
  },
  {
    key: 'supplierName',
    label: '供应商',
    render: row => (
      <>
        {row.supplierName}
        <div className="qms-muted-text">{row.supplierCode}</div>
      </>
    ),
  },
  { key: 'targetRiskLevel', label: '目标风险等级', render: row => riskLabels[row.targetRiskLevel] },
  { key: 'freezePreferred', label: '冻结优选', render: row => (row.freezePreferred ? '是' : '否') },
  {
    key: 'status',
    label: '审批状态',
    render: row => (
      <StatusPill tone={row.status === 'pending' ? 'warn' : row.status === 'approved' ? 'ok' : 'neutral'}>
        {statusLabels[row.status]}
      </StatusPill>
    ),
  },
  { key: 'plmSyncStatus', label: 'PLM 同步状态', render: row => syncLabels[row.plmSyncStatus] },
  { key: 'proofCode', label: '裁决凭证编号', render: row => <span className="qms-code-mono">{row.proofCode || '—'}</span> },
];

interface ScoresProps {
  period: string;
  changePeriod: (value: string) => void;
  keyword: string;
  onKeywordChange: (value: string) => void;
  filterValues: CollectionFilterValues;
  onFilterValuesChange: (values: CollectionFilterValues) => void;
  offset: number;
  onOffsetChange: (offset: number) => void;
  activeId: string | null;
  canWrite: boolean;
  open: Open;
}

function Scores({
  period, changePeriod, keyword, onKeywordChange, filterValues, onFilterValuesChange,
  offset, onOffsetChange, activeId, canWrite, open,
}: ScoresProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const valid = /^[1-9]\d{3}-(?:0[1-9]|1[0-2]|Q[1-4])$/.test(period);
  const periodKey = valid ? period : '';
  const scores = useSupplierQuery(useCallback((signal: AbortSignal) => loadPeriod(periodKey, signal), [periodKey]));
  const sync = useSupplierQuery(loadSyncSummary);
  const cards = valid ? scores.data : undefined;

  async function compute() {
    if (!canWrite || !valid || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await computeSupplierScorecards({ periodKey });
      setMessage(`${result.periodKey} 卷算完成，共 ${result.total} 家供应商`);
      onOffsetChange(0);
      scores.reload();
    } catch (error) {
      setMessage(supplierError(error));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <dl className="qms-supplier-stats" aria-label="供应绩效概览">
      <div><dt>已评估供应商数</dt><dd>{cards?.length ?? '—'}</dd></div>
      <div><dt>D 级预警数</dt><dd>{cards?.filter(card => card.grade === 'D').length ?? '—'}</dd></div>
      <div><dt>样本不足参考数</dt><dd>{cards?.filter(card => card.grade === 'insufficient_sample').length ?? '—'}</dd></div>
      <div><dt>PLM 风险同步状态（全部已批准）</dt><dd>{sync.error
        ? <Button variant="link" size="sm" onClick={sync.reload}>获取失败，重试</Button> : sync.data ?? '—'}</dd></div>
    </dl>
    <CollectionView<QmsSupplierScorecard>
      label="绩效评分"
      items={cards ?? []}
      getItemId={row => String(row.id)}
      pageSize={pageSize}
      offset={offset}
      onPageChange={onOffsetChange}
      contextKey={periodKey}
      searchable
      searchPlaceholder="供应商名称或编码"
      getSearchText={row => `${row.supplierName} ${row.supplierCode}`}
      search={keyword}
      onSearchChange={onKeywordChange}
      filters={scoreFilters}
      filterValues={filterValues}
      onFilterValuesChange={onFilterValuesChange}
      columns={scoreColumns}
      activeId={activeId}
      onActiveIdChange={id => {
        if (!id) return;
        const row = (cards ?? []).find(item => String(item.id) === id);
        if (row) open({ card: row });
      }}
      actions={
        <div className="qms-inline-row">
          <label className="qms-inline-row">统计周期
            <Input aria-label="统计周期" placeholder="年月或季度" value={period} disabled={busy} maxLength={7}
              aria-invalid={!valid} onChange={e => {
                changePeriod(e.target.value.toUpperCase()); setMessage('');
              }} />
          </label>
          {canWrite && <Button size="sm" disabled={!valid || busy} onClick={compute}>
            {busy ? '正在卷算…' : '执行周期卷算'}
          </Button>}
        </div>
      }
      contextBar={valid
        ? <span role="status" className="qms-muted-text">{message || '按月或季度统计来料检验与供应改善记录'}</span>
        : <span role="alert">请输入年月或季度，例如 2026-01 或 2026-Q1</span>}
      loading={valid && scores.loading}
      error={valid ? (scores.error || undefined) : undefined}
      onRetry={scores.reload}
      emptyTitle={valid ? '暂无匹配的供应商评分' : '请选择有效的统计周期'}
    />
  </>;
}

function Freezes({ open, revision, activeId }: { open: Open; revision: number; activeId: string | null }) {
  const [offset, setOffset] = useState(0);
  const list = useSupplierQuery(useCallback((signal: AbortSignal) =>
    listSupplierFreezes({ page: offset / pageSize + 1, pageSize }, signal), [offset, revision]));
  return (
    <CollectionView<QmsSupplierFreeze>
      label="冻结审批"
      items={list.data?.items ?? []}
      getItemId={row => String(row.id)}
      manual
      searchable={false}
      totalCount={list.data?.total ?? 0}
      pageSize={pageSize}
      offset={offset}
      onPageChange={setOffset}
      columns={freezeColumns}
      activeId={activeId}
      onActiveIdChange={id => {
        if (!id) return;
        const row = list.data?.items.find(item => String(item.id) === id);
        if (row) open({ freeze: row });
      }}
      loading={list.loading}
      error={list.error || undefined}
      onRetry={list.reload}
      emptyTitle="暂无优选冻结或风险预警申请"
    />
  );
}

export function SupplierQualityPage({ roleLabel = DEFAULT_QMS_ROLE_LABEL, capabilities = EMPTY_QMS_CAPABILITIES }: QmsPageProps) {
  const [tab, setTab] = useState<typeof tabs[number]['key']>('scores');
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [keyword, setKeyword] = useState('');
  const [scoreFilterValues, setScoreFilterValues] = useState<CollectionFilterValues>({});
  const [scoreOffset, setScoreOffset] = useState(0);
  const [target, setTarget] = useState<SupplierTarget>();
  const [revision, setRevision] = useState(0);
  const [created, setCreated] = useState('');
  const canWrite = capabilities.canManageInspections;
  const activeCardId = target && 'card' in target ? String(target.card.id) : null;
  const activeFreezeId = target && 'freeze' in target ? String(target.freeze.id) : null;

  return <WorkbenchPage as="main">
    <WorkbenchPageHeader title="供应绩效" badge={<StatusPill tone="info">{roleLabel}</StatusPill>}
      actions={tab === 'freezes' && canWrite && <Button size="sm" onClick={() => setTarget({ create: true })}>
        发起优选冻结
      </Button>} />
    <WorkbenchTabs<typeof tabs[number]['key']> label="供应绩效视图" items={tabs} value={tab}
      onChange={value => { setTab(value); setTarget(undefined); setCreated(''); }} />
    {created && <div role="status">已提交申请 {created}</div>}
    {tab === 'scores'
      ? <Scores
          period={period}
          changePeriod={value => { setPeriod(value); setScoreOffset(0); }}
          keyword={keyword}
          onKeywordChange={setKeyword}
          filterValues={scoreFilterValues}
          onFilterValuesChange={setScoreFilterValues}
          offset={scoreOffset}
          onOffsetChange={setScoreOffset}
          activeId={activeCardId}
          canWrite={canWrite}
          open={setTarget}
        />
      : <Freezes key={created} open={setTarget} revision={revision} activeId={activeFreezeId} />}
    {target && <SupplierQualityDrawer target={target} capabilities={capabilities}
      close={() => setTarget(undefined)}
      onCreated={item => { setTarget(undefined); setCreated(item.freezeCode); setTab('freezes'); }}
      onDecided={freeze => { setTarget({ freeze }); setRevision(n => n + 1); }} />}
  </WorkbenchPage>;
}
