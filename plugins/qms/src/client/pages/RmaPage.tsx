import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  Button, EncryptedFallbackCard, Select, StatusPill, ViewModeToggle, VisualThumbnailGrid,
  WorkbenchDataTable, WorkbenchDataTableToolbar, WorkbenchEmpty, WorkbenchError, WorkbenchLoading,
  WorkbenchPage, WorkbenchPageHeader, WorkbenchPagination, WorkbenchTabs,
  type ViewMode, type WorkbenchColumn,
} from '@soundworkbench/workbench-kit';
import { DEFAULT_QMS_ROLE_LABEL, EMPTY_QMS_CAPABILITIES } from '../../shared/roles';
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
const numeric = 'qms-code-mono qms-col-numeric tabular-nums';
type OpenCase = (row: QmsRmaCase) => void;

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
  const [failed, setFailed] = useState(false);
  const asset = visualAsset(row.evidenceMediaJson[0]);
  return asset.thumbnailUrl && !failed
    ? <img className="qms-rma-thumb" alt={asset.title} src={asset.thumbnailUrl} onError={() => setFailed(true)} />
    : <EncryptedFallbackCard compact state={asset.isEncrypted ? 'encrypted' : 'unavailable'}
        title={asset.isEncrypted ? '已锁定' : '无预览'} />;
}

function ledgerColumns(open: OpenCase): WorkbenchColumn<QmsRmaCase>[] {
  return [
    { key: 'evidence', header: '证据', cell: row =>
      <button type="button" className="qms-rma-preview" aria-label={'查看证据 ' + row.rmaCode}
        onClick={() => open(row)}><Thumbnail row={row} /></button> },
    { key: 'rmaCode', header: <span className={numeric}>客诉编号</span>, cell: row =>
      <span className={numeric}><Button className="qms-code-mono" variant="link" size="sm" onClick={() => open(row)}>{row.rmaCode}</Button></span> },
    { key: 'title', header: '客诉标题', cell: row => row.title },
    { key: 'severity', header: '严重级别', cell: row =>
      <StatusPill tone={row.severity === 'ex_safety' ? 'danger' : row.severity === 'batch_failure' ? 'warn' : 'neutral'}>
        {severityLabels[row.severity]}
      </StatusPill> },
    { key: 'serialNo', header: <span className={numeric}>序列号</span>, cell: row =>
      <span className={numeric}>{row.serialNo || '—'}</span> },
    { key: 'slaHours', header: <span className={numeric}>SLA</span>, cell: row =>
      <span className={numeric}>{row.slaHours}h</span> },
    { key: 'blameCategory', header: '归责定性', cell: row => blameLabels[row.blameCategory] },
    { key: 'status', header: '状态', cell: row =>
      <StatusPill tone={row.status === 'closed' ? 'ok' : 'info'}>{statusLabels[row.status]}</StatusPill> },
  ];
}

function Ledger({ open, revision }: { open: OpenCase; revision: number }) {
  const [mode, setMode] = useState<ViewMode>('list');
  const [query, setQuery] = useState<RmaListParams>({ page: 1 });
  const { rows, total, loading, error, reload } = useCases(query, revision);
  const page = query.page ?? 1;
  const filter = (patch: RmaListParams) => setQuery({ ...query, ...patch, page: 1 });
  const toolbar = <WorkbenchDataTableToolbar
    search={{ 'aria-label': '搜索客诉', placeholder: '搜索编号、标题、料号或序列号', maxLength: 100,
      value: query.keyword ?? '', onChange: e => filter({ keyword: e.target.value }) }}
    filters={<>
      <Select<QmsRmaCase['severity'] | ''> label="严重级别筛选" value={query.severity ?? ''}
        options={[{ label: '全部级别', value: '' }, ...choices(severityLabels)]}
        onValueChange={severity => filter({ severity })} />
      <Select<QmsRmaCase['blameCategory'] | ''> label="归责定性筛选" value={query.blameCategory ?? ''}
        options={[{ label: '全部归责', value: '' }, ...choices(blameLabels)]}
        onValueChange={blameCategory => filter({ blameCategory })} />
      <Select<QmsRmaCase['status'] | ''> label="状态筛选" value={query.status ?? ''}
        options={[{ label: '全部状态', value: '' }, ...choices(statusLabels)]}
        onValueChange={status => filter({ status })} />
    </>}
    hasActiveFilters={!!(query.keyword || query.status || query.blameCategory || query.severity)}
    onReset={() => setQuery({ page: 1 })} actions={<ViewModeToggle value={mode} onChange={setMode} />} />;
  const pagination = <WorkbenchPagination label="客诉分页" previous="上一页" next="下一页"
    offset={(page - 1) * pageSize} nextOffset={page * pageSize < total ? page * pageSize : null}
    pageSize={pageSize} total={total} totalPages={Math.max(1, Math.ceil(total / pageSize))}
    onChange={offset => setQuery({ ...query, page: offset / pageSize + 1 })} />;
  if (mode === 'list') return <WorkbenchDataTable label="客诉台账" rows={rows} columns={ledgerColumns(open)}
    rowKey={row => row.id} toolbar={toolbar} pagination={pagination} loading={loading} error={error}
    onRetry={reload} empty="暂无匹配客诉" />;

  return <>
    {toolbar}
    {loading ? <WorkbenchLoading message="正在加载客诉…" />
      : error ? <WorkbenchError message={error} onRetry={reload} retryLabel="重新加载" />
      : <VisualThumbnailGrid aria-label="客诉证据网格" emptyState={<WorkbenchEmpty message="暂无匹配客诉" />}
          items={rows.map(row => ({
            ...visualAsset(row.evidenceMediaJson[0]), id: String(row.id), title: row.title,
            subtitle: row.rmaCode, statusLabel: statusLabels[row.status],
            metaFields: [
              { label: '严重级别', value: severityLabels[row.severity] + ' · ' + row.slaHours + 'h' },
              { label: '归责定性', value: blameLabels[row.blameCategory] },
            ],
          }))}
          onOpenPreview={asset => {
            const row = rows.find(candidate => String(candidate.id) === asset.id);
            if (row) open(row);
          }} />}
    {pagination}
  </>;
}

function BoardGroup({ status, open, revision }: { status: QmsRmaCase['status']; open: OpenCase; revision: number }) {
  const [page, setPage] = useState(1);
  const { rows, total, loading, error, reload } = useCases({ status, page }, revision);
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

export function RmaPage({ roleLabel = DEFAULT_QMS_ROLE_LABEL, capabilities = EMPTY_QMS_CAPABILITIES }: QmsPageProps) {
  const [tab, setTab] = useState<typeof tabs[number]['key']>('ledger');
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
    {tab === 'ledger' ? <Ledger open={setTarget} revision={revision} />
      : <div className="qms-rma-board">{lanes.map(([title, states]) =>
          <section className="qms-section-box" key={title}>
            <h2 className="qms-section-title">{title}</h2>
            {states.map(status => <BoardGroup key={status} status={status} open={setTarget} revision={revision} />)}
          </section>)}</div>}
    {target && <RmaDrawer target={target} capabilities={capabilities} close={() => setTarget(undefined)}
      refresh={() => setRevision(value => value + 1)} />}
  </WorkbenchPage>;
}
