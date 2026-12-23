import React, { useCallback, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  Button, CollectionView, StatusPill, WorkbenchPage, WorkbenchPageHeader, WorkbenchTabs,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import type { QmsAuditFinding, QmsAuditSummary } from '../../shared/compliance';
import { EMPTY_QMS_CAPABILITIES } from '../../shared/capabilities';
import { escalateFindingToCapa, listAuditFindings, listAudits } from '../api';
import { AuditDrawer, type AuditTarget } from './AuditDrawer';
import { AuditSelection, ReadOnlyPack } from './AuditSelection';
import { auditStatuses, auditTypes, findingStatuses, severities, standards } from './auditLabels';
import { numeric, pageSize, useComplianceQuery, useComplianceWrite } from './compliance';
import type { QmsPageProps } from './DashboardPage';

const tabs = [
  { key: 'plans', label: '审核计划' }, { key: 'findings', label: '不符合项' }, { key: 'pack', label: '迎审资料' },
] as const;

function Plans({ open, activeId, revision }: { open(id: number): void; activeId: string | null; revision: number }) {
  const [page, setPage] = useState(1);
  const list = useComplianceQuery(useCallback((signal: AbortSignal) =>
    listAudits({ page, pageSize }, signal), [page, revision]));
  const columns: CollectionColumnOption<QmsAuditSummary>[] = [
    {
      key: 'auditCode',
      label: '审核编号',
      primary: true,
      render: row => <span className="qms-code-mono">{row.auditCode}</span>,
    },
    { key: 'title', label: '项目名称', render: row => row.title },
    { key: 'auditType', label: '类型', render: row => auditTypes[row.auditType] },
    { key: 'standardSet', label: '标准体系', render: row => standards[row.standardSet] },
    {
      key: 'plannedDate',
      label: '计划日期',
      render: row => <span className={numeric}>{row.plannedDate.slice(0, 10)}</span>,
    },
    {
      key: 'closureRatePct',
      label: '整改闭环率',
      align: 'right',
      render: row => <span className={numeric}>{row.closureRatePct}%</span>,
    },
    {
      key: 'status',
      label: '状态',
      render: row => (
        <StatusPill tone={row.status === 'closed' ? 'ok' : row.status === 'findings_open' ? 'warn' : 'info'}>
          {auditStatuses[row.status]}
        </StatusPill>
      ),
    },
  ];
  return (
    <CollectionView<QmsAuditSummary>
      label="审核计划"
      items={list.data?.items ?? []}
      getItemId={row => String(row.id)}
      columns={columns}
      manual
      searchable={false}
      totalCount={list.data?.total ?? 0}
      pageSize={pageSize}
      offset={(page - 1) * pageSize}
      onPageChange={offset => setPage(Math.floor(offset / pageSize) + 1)}
      activeId={activeId}
      onActiveIdChange={id => {
        if (!id) return;
        const numericId = Number(id);
        if (Number.isFinite(numericId)) open(numericId);
      }}
      loading={list.loading}
      loadingMessage="正在加载审核计划…"
      error={list.error || undefined}
      onRetry={list.reload}
      emptyTitle="暂无审核计划"
    />
  );
}

function Findings({ edit }: { edit: boolean }) {
  const [page, setPage] = useState(1);
  const list = useComplianceQuery(useCallback((signal: AbortSignal) =>
    listAuditFindings({ page, pageSize }, signal), [page]));
  const { busy, error, save } = useComplianceWrite();
  const columns: CollectionColumnOption<QmsAuditFinding>[] = [
    {
      key: 'findingCode',
      label: '发现编号',
      render: row => <span className="qms-code-mono">{row.findingCode}</span>,
    },
    {
      key: 'auditCode',
      label: '审核编号 / 条款',
      render: row => <span className="qms-code-mono">{row.auditCode} / {row.clauseCode}</span>,
    },
    {
      key: 'severity',
      label: '发现等级',
      render: row => (
        <StatusPill tone={row.severity === 'major_nc' ? 'danger' : row.severity === 'minor_nc' ? 'warn' : 'info'}>
          {severities[row.severity]}
        </StatusPill>
      ),
    },
    {
      key: 'description',
      label: '问题描述',
      render: row => (
        <div className="qms-compliance-text">
          {row.description}
          {row.evidenceSummary && <div className="qms-muted-text">{row.evidenceSummary}</div>}
        </div>
      ),
    },
    { key: 'status', label: '状态', render: row => findingStatuses[row.status] },
    {
      key: 'linkedCapaCode',
      label: '关联 CAPA',
      render: row => row.linkedCapaCode
        ? <span className="qms-code-mono">{row.linkedCapaCode}</span>
        : edit && row.status === 'open' && !row.linkedCapaId
          ? <Button variant="outline" size="sm" disabled={busy} onClick={() => save(async () => {
            await escalateFindingToCapa({ findingId: row.id, rowVersion: row.rowVersion });
            list.reload();
          })}>转为 8D/CAPA</Button> : '—',
    },
  ];
  return <>
    {error && <div role="alert">{error}<Button variant="link" onClick={list.reload}>刷新列表</Button></div>}
    <CollectionView<QmsAuditFinding>
      label="不符合项"
      items={list.data?.items ?? []}
      getItemId={row => String(row.id)}
      columns={columns}
      manual
      searchable={false}
      totalCount={list.data?.total ?? 0}
      pageSize={pageSize}
      offset={(page - 1) * pageSize}
      onPageChange={offset => setPage(Math.floor(offset / pageSize) + 1)}
      loading={list.loading}
      loadingMessage="正在加载不符合项…"
      error={list.error || undefined}
      onRetry={list.reload}
      emptyTitle="暂无审核发现项"
    />
  </>;
}

export function AuditsPage({ capabilities = EMPTY_QMS_CAPABILITIES }: QmsPageProps) {
  const [tab, setTab] = useState<typeof tabs[number]['key']>('plans');
  const [target, setTarget] = useState<AuditTarget>();
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const edit = capabilities.canManageInspections;
  const headerAction = !edit || tab === 'pack'
    ? undefined
    : tab === 'plans'
      ? <Button size="sm" onClick={() => setTarget('create')}><Plus size={16} aria-hidden />新建审核计划</Button>
      : <Button size="sm" onClick={() => setTarget('finding')}><Plus size={16} aria-hidden />登记不符合项</Button>;
  return <WorkbenchPage as="main">
    <WorkbenchPageHeader title="内外审核" actions={headerAction} />
    <WorkbenchTabs<typeof tab> label="内外审核视图" items={tabs} value={tab}
      onChange={value => { setTab(value); setTarget(undefined); setNotice(''); }} />
    {notice && <div role="status">{notice}</div>}
    {tab === 'plans' && <Plans open={setTarget} activeId={typeof target === 'number' ? String(target) : null} revision={revision} />}
    {tab === 'findings' && <Findings key={revision} edit={edit} />}
    {tab === 'pack' && <AuditSelection pack>{plan => <ReadOnlyPack plan={plan} />}</AuditSelection>}
    {target !== undefined && <AuditDrawer target={target} edit={edit} close={() => setTarget(undefined)}
      done={message => {
        setTarget(undefined);
        setTab(target === 'finding' ? 'findings' : 'plans');
        setNotice(message);
        setRevision(v => v + 1);
      }} />}
  </WorkbenchPage>;
}
