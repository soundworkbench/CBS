import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  Button, CollectionView, EncryptedFallbackCard, StatusPill, VisualThumbnailGrid,
  WorkbenchEmpty, WorkbenchError, WorkbenchLoading, WorkbenchPage, WorkbenchPageHeader, WorkbenchTabs,
  type CollectionColumnOption, type CollectionDisplayMode, type CollectionFilterDef, type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { DEFAULT_QMS_ROLE_LABEL, EMPTY_QMS_CAPABILITIES } from '../../shared/capabilities';
import type { QmsRmaCase } from '../../shared/rma';
import { listRmaCases, syncPlmEscalatedIssues, type RmaListParams } from '../api';
import type { QmsPageProps } from './DashboardPage';
import { RmaDrawer } from './RmaDrawer';
import { visualAsset } from './RmaEvidence';
import { blameLabels, choices, errorMessage, severityLabels, statusLabels } from './rmaLabels';

const tabs = [{ key: 'ledger', label: '客诉台账' }, { key: 'board', label: '拆检看板' }] as const;
const lanes = [
  ['待分诊', ['open', 'triage']], ['拆检分析', ['teardown']],
  ['已转纠正', ['capa_linked']], ['待发报告', ['report_ready']],
] as const;
const pageSize = 20;
const numeric = 'qms-col-numeric tabular-nums';
type OpenCase = (row: QmsRmaCase) => void;
type LedgerMode = 'list' | 'cards';

const ledgerFilters: readonly CollectionFilterDef<QmsRmaCase>[] = [
  { key: 'severity', label: '严重级别', pinned: true, options: choices(severityLabels) },
  { key: 'blameCategory', label: '归责定性', pinned: true, options: choices(blameLabels) },
  { key: 'status', label: '状态', pinned: true, options: choices(statusLabels) },
];

function pickSingle<K extends string>(
  values: readonly string[] | undefined,
  allowed: Record<K, string>,
): K | undefined {
  if (!values?.length) return undefined;
  const latest = values[values.length - 1];
  return latest && Object.prototype.hasOwnProperty.call(allowed, latest) ? (latest as K) : undefined;
}

function useCases({ page, keyword, severity, blameCategory, status }: RmaListParams, revision: number) {
  const [rows, setRows] = useState<QmsRmaCase[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    listRmaCases({ page, pageSize, keyword, severity, blameCategory, status }, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setRows(data.items);
        setTotal(data.total);
      }).catch(err => {
        if (!controller.signal.aborted) setError(errorMessage(err));
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, keyword, severity, blameCategory, status, retry, revision]);
  return { rows, total, loading, error, reload: () => setRetry(value => value + 1) };
}

function Thumbnail({ row }: { row: QmsRmaCase }) {
  const asset = visualAsset(row.evidenceMediaJson[0]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [asset.thumbnailUrl]);
  return asset.thumbnailUrl && !failed
    ? <img className="qms-rma-thumb" alt={asset.title} src={asset.thumbnailUrl} onError={() => setFailed(true)} />
    : <EncryptedFallbackCard compact state={asset.isEncrypted ? 'encrypted' : 'unavailable'}
        title={asset.isEncrypted ? '已锁定' : '无预览'} />;
}

function ledgerColumns(open: OpenCase): CollectionColumnOption<QmsRmaCase>[] {
  return [
    {
      key: 'evidence',
      label: '证据',
      render: row => (
        <button type="button" className="qms-rma-preview" aria-label={'查看证据 ' + row.rmaCode}
          onClick={() => open(row)}>
          <Thumbnail row={row} />
        </button>
      ),
    },
    {
      key: 'rmaCode',
      label: '客诉编号',
      primary: true,
      render: row => <span className="qms-code-mono">{row.rmaCode}</span>,
    },
    { key: 'title', label: '客诉标题', render: row => row.title },
    {
      key: 'severity',
      label: '严重级别',
      render: row => (
        <StatusPill tone={row.severity === 'ex_safety' ? 'danger' : row.severity === 'batch_failure' ? 'warn' : 'neutral'}>
          {severityLabels[row.severity]}
        </StatusPill>
      ),
    },
    { key: 'serialNo', label: '序列号', render: row => <span className="qms-code-mono">{row.serialNo || '—'}</span> },
    { key: 'slaHours', label: 'SLA', align: 'right', render: row => <span className={numeric}>{row.slaHours}h</span> },
    { key: 'blameCategory', label: '归责定性', render: row => blameLabels[row.blameCategory] },
    {
      key: 'status',
      label: '状态',
      render: row => <StatusPill tone={row.status === 'closed' ? 'ok' : 'info'}>{statusLabels[row.status]}</StatusPill>,
    },
  ];
}

function Ledger({ open, revision, activeId, query, setQuery, mode, setMode }: {
  open: OpenCase;
  revision: number;
  activeId: string | null;
  query: RmaListParams;
  setQuery: React.Dispatch<React.SetStateAction<RmaListParams>>;
  mode: LedgerMode;
  setMode: (mode: LedgerMode) => void;
}) {
  const { rows, total, loading, error, reload } = useCases(query, revision);
  const page = query.page ?? 1;
  const filterValues: CollectionFilterValues = {
    ...(query.severity ? { severity: [query.severity] } : {}),
    ...(query.blameCategory ? { blameCategory: [query.blameCategory] } : {}),
    ...(query.status ? { status: [query.status] } : {}),
  };

  return <CollectionView<QmsRmaCase>
    label="客诉台账"
    items={rows}
    getItemId={row => String(row.id)}
    manual
    totalCount={total}
    pageSize={pageSize}
    offset={(page - 1) * pageSize}
    onPageChange={nextOffset => setQuery(prev => ({ ...prev, page: Math.floor(nextOffset / pageSize) + 1 }))}
    searchable
    searchPlaceholder="搜索编号、标题、料号或序列号"
    search={query.keyword ?? ''}
    onSearchChange={keyword => setQuery(prev => ({ ...prev, keyword: keyword || undefined, page: 1 }))}
    filters={ledgerFilters}
    filterValues={filterValues}
    onFilterValuesChange={next => setQuery(prev => ({
      ...prev,
      severity: pickSingle(next.severity, severityLabels),
      blameCategory: pickSingle(next.blameCategory, blameLabels),
      status: pickSingle(next.status, statusLabels),
      page: 1,
    }))}
    modes={['list', 'cards']}
    displayMode={mode}
    onDisplayModeChange={(nextMode: CollectionDisplayMode) => {
      if (nextMode === 'list' || nextMode === 'cards') setMode(nextMode);
    }}
    columns={ledgerColumns(open)}
    renderers={{
      cards: (items, ctx) => (
        <VisualThumbnailGrid
          aria-label="客诉证据网格"
          emptyState={<WorkbenchEmpty message="暂无匹配客诉" />}
          items={items.map(row => ({
            ...visualAsset(row.evidenceMediaJson[0]),
            id: String(row.id),
            title: row.title,
            subtitle: row.rmaCode,
            statusLabel: statusLabels[row.status],
            metaFields: [
              { label: '严重级别', value: severityLabels[row.severity] },
              { label: 'SLA', value: row.slaHours + 'h' },
              { label: '归责定性', value: blameLabels[row.blameCategory] },
            ],
          }))}
          onOpenPreview={asset => {
            const row = items.find(candidate => String(candidate.id) === asset.id);
            if (row) ctx.onOpen(row);
          }}
        />
      ),
    }}
    activeId={activeId}
    onActiveIdChange={id => {
      if (!id) return;
      const row = rows.find(candidate => String(candidate.id) === id);
      if (row) open(row);
    }}
    loading={loading}
    loadingMessage="正在加载客诉…"
    error={error || undefined}
    onRetry={reload}
    emptyTitle="暂无匹配客诉"
  />;
}

function BoardGroup({ query, open, revision }: { query: RmaListParams; open: OpenCase; revision: number }) {
  const [page, setPage] = useState(1);
  const { rows, total, loading, error, reload } = useCases({ ...query, page }, revision);
  if (loading) return <WorkbenchLoading message="正在加载…" />;
  if (error) return <WorkbenchError message={error} onRetry={reload} retryLabel="重新加载" />;
  return <>
    {rows.map(row => <button key={row.id} type="button" className="qms-rma-ticket" onClick={() => open(row)}>
      <span className="qms-code-mono">{row.rmaCode}</span>
      <strong>{row.title}</strong>
      <span className="qms-muted-text">{statusLabels[row.status]} · {severityLabels[row.severity]} · {row.slaHours}h</span>
    </button>)}
    {(page > 1 || total > pageSize) && <div className="qms-inline-row">
      <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</Button>
      <Button variant="outline" size="sm" disabled={page * pageSize >= total} onClick={() => setPage(page + 1)}>下一页</Button>
    </div>}
  </>;
}

function Board({ query, open, revision, clearStatus }: {
  query: RmaListParams; open: OpenCase; revision: number; clearStatus: () => void;
}) {
  const { keyword, severity, blameCategory, status } = query;
  const groups = lanes.map(([title, states]) => ({
    title, matches: states.filter(state => !status || state === status),
  }));
  // Remount the pagers on filter changes, keeping their pages across data refreshes.
  const filterKey = JSON.stringify([keyword, severity, blameCategory, status]);
  return <>
    {status && groups.every(group => !group.matches.length) && <div className="qms-inline-row" role="status">
      当前状态筛选为「{statusLabels[status]}」，不在拆检泳道内
      <Button variant="outline" size="sm" onClick={clearStatus}>清除状态筛选</Button>
    </div>}
    <div className="qms-rma-board" key={filterKey}>
      {groups.map(({ title, matches }) => <section className="qms-rma-lane" key={title}>
        <h2 className="qms-section-title">{title}</h2>
        {status && !matches.length && <span className="qms-muted-text">
          当前状态筛选为「{statusLabels[status]}」，本泳道无交集
        </span>}
        {matches.map(state => <BoardGroup key={state} query={{ keyword, severity, blameCategory, status: state }}
          open={open} revision={revision} />)}
      </section>)}
    </div>
  </>;
}

export function RmaPage({ roleLabel = DEFAULT_QMS_ROLE_LABEL, capabilities = EMPTY_QMS_CAPABILITIES }: QmsPageProps) {
  const [tab, setTab] = useState<typeof tabs[number]['key']>('ledger');
  const [mode, setMode] = useState<LedgerMode>('list');
  const [query, setQuery] = useState<RmaListParams>({ page: 1 });
  const [target, setTarget] = useState<QmsRmaCase | 'create'>();
  const [revision, setRevision] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState('');

  async function sync() {
    setSyncing(true);
    try {
      const result = await syncPlmEscalatedIssues();
      const count = result.createdCount ? '新增 CAPA ' + result.createdCount + ' 单' : '无新增 CAPA';
      setFeedback(result.deferred ? count + '，研发系统暂不可用，同步已延后' : count);
    } catch (err) {
      setFeedback(errorMessage(err));
    } finally {
      setSyncing(false);
    }
  }

  return <WorkbenchPage as="main">
    <WorkbenchPageHeader title="客诉客退" badge={<StatusPill tone="info">{roleLabel}</StatusPill>}
      actions={<>
        {capabilities.canManageCapa && <Button size="sm" variant="outline" disabled={syncing} onClick={sync}>同步研发升级</Button>}
        {capabilities.canManageInspections && <Button size="sm" onClick={() => setTarget('create')}>
          <Plus size={14} aria-hidden />登记客诉
        </Button>}
      </>} />
    {feedback && <div role="status">{feedback}</div>}
    <WorkbenchTabs<typeof tabs[number]['key']> label="客诉客退视图" items={tabs} value={tab} onChange={setTab} />
    {tab === 'ledger'
      ? <Ledger query={query} setQuery={setQuery} mode={mode} setMode={setMode}
          open={setTarget} revision={revision} activeId={target && target !== 'create' ? String(target.id) : null} />
      : <Board query={query} open={setTarget} revision={revision}
          clearStatus={() => setQuery(prev => ({ ...prev, status: undefined, page: 1 }))} />}
    {target && <RmaDrawer target={target} capabilities={capabilities} close={() => setTarget(undefined)}
      refresh={() => setRevision(value => value + 1)} />}
  </WorkbenchPage>;
}
