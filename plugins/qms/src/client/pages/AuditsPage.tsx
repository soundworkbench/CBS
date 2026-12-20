import React, { useCallback, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  Button, StatusPill, WorkbenchDataTable, WorkbenchDataTableToolbar, WorkbenchPage, WorkbenchPageHeader,
  WorkbenchTabs, type WorkbenchColumn,
} from '@soundworkbench/workbench-kit';
import type { QmsAuditFinding, QmsAuditSummary } from '../../shared/compliance';
import { EMPTY_QMS_CAPABILITIES } from '../../shared/roles';
import { escalateFindingToCapa, listAuditFindings, listAudits } from '../api';
import { AuditDrawer, type AuditTarget } from './AuditDrawer';
import { AuditSelection, ReadOnlyPack } from './AuditSelection';
import { auditStatuses, auditTypes, findingStatuses, severities, standards } from './auditLabels';
import { detailColumn, numeric, openRow, pageSize, pagination, useComplianceQuery, useComplianceWrite } from './compliance';
import type { QmsPageProps } from './DashboardPage';

const tabs = [
  { key: 'plans', label: '审核计划' }, { key: 'findings', label: '不符合项' }, { key: 'pack', label: '迎审资料' },
] as const;

function Plans({ open, revision }: { open(id: number): void; revision: number }) {
  const [page, setPage] = useState(1);
  const list = useComplianceQuery(useCallback((signal: AbortSignal) =>
    listAudits({ page, pageSize }, signal), [page, revision]));
  const columns: WorkbenchColumn<QmsAuditSummary>[] = [
    { key: 'auditCode', header: <span className={numeric}>审核编号</span>, cell: row =>
      detailColumn(row.auditCode, row.auditCode, () => open(row.id)) },
    { key: 'title', header: '项目名称', cell: row => row.title },
    { key: 'auditType', header: '类型', cell: row => auditTypes[row.auditType] },
    { key: 'standardSet', header: '标准体系', cell: row => standards[row.standardSet] },
    { key: 'plannedDate', header: <span className={numeric}>计划日期</span>, cell: row =>
      <span className={numeric}>{row.plannedDate.slice(0, 10)}</span> },
    { key: 'closureRatePct', header: <span className={numeric}>整改闭环率</span>, cell: row =>
      <span className={numeric}>{row.closureRatePct}%</span> },
    { key: 'status', header: '状态', cell: row =>
      <StatusPill tone={row.status === 'closed' ? 'ok' : row.status === 'findings_open' ? 'warn' : 'info'}>
        {auditStatuses[row.status]}
      </StatusPill> },
  ];
  return <div className="qms-table-shell" onClick={openRow}>
    <WorkbenchDataTable label="审核计划" rows={list.data?.items ?? []} columns={columns} rowKey={row => row.id}
      loading={list.loading} error={list.error} onRetry={list.reload} empty="暂无审核计划"
      pagination={pagination(page, list.data?.total ?? 0, setPage)} />
  </div>;
}

function Findings({ edit, create }: { edit: boolean; create(): void }) {
  const [page, setPage] = useState(1);
  const list = useComplianceQuery(useCallback((signal: AbortSignal) =>
    listAuditFindings({ page, pageSize }, signal), [page]));
  const { busy, error, save } = useComplianceWrite();
  const columns: WorkbenchColumn<QmsAuditFinding>[] = [
    { key: 'findingCode', header: <span className={numeric}>发现编号</span>, cell: row =>
      <span className={numeric}>{row.findingCode}</span> },
    { key: 'auditCode', header: <span className={numeric}>审核编号 / 条款</span>, cell: row =>
      <span className={numeric}>{row.auditCode} / {row.clauseCode}</span> },
    { key: 'severity', header: '发现等级', cell: row =>
      <StatusPill tone={row.severity === 'major_nc' ? 'danger' : row.severity === 'minor_nc' ? 'warn' : 'info'}>
        {severities[row.severity]}
      </StatusPill> },
    { key: 'description', header: '问题描述', cell: row => <div className="qms-compliance-text">
      {row.description}{row.evidenceSummary && <div className="qms-muted-text">{row.evidenceSummary}</div>}
    </div> },
    { key: 'status', header: '状态', cell: row => findingStatuses[row.status] },
    { key: 'linkedCapaCode', header: '关联 CAPA', cell: row => row.linkedCapaCode
      ? <span className={numeric}>{row.linkedCapaCode}</span>
      : edit && row.status === 'open' && !row.linkedCapaId
        ? <Button variant="outline" size="sm" disabled={busy} onClick={() => save(async () => {
          await escalateFindingToCapa({ findingId: row.id, rowVersion: row.rowVersion });
          list.reload();
        })}>转为 8D/CAPA</Button> : '—' },
  ];
  return <>
    {error && <div role="alert">{error}<Button variant="link" onClick={list.reload}>刷新列表</Button></div>}
    <WorkbenchDataTable label="不符合项" rows={list.data?.items ?? []} columns={columns} rowKey={row => row.id}
      toolbar={edit && <WorkbenchDataTableToolbar actions={
        <Button variant="outline" size="sm" onClick={create}>登记不符合项</Button>} />}
      loading={list.loading} error={list.error} onRetry={list.reload} empty="暂无审核发现项"
      pagination={pagination(page, list.data?.total ?? 0, setPage)} />
  </>;
}

export function AuditsPage({ capabilities = EMPTY_QMS_CAPABILITIES }: QmsPageProps) {
  const [tab, setTab] = useState<typeof tabs[number]['key']>('plans');
  const [target, setTarget] = useState<AuditTarget>();
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const edit = capabilities.canManageInspections;
  return <WorkbenchPage as="main">
    <WorkbenchPageHeader title="内外审核" actions={edit && tab !== 'pack' &&
      <Button size="sm" onClick={() => setTarget('create')}><Plus size={16} aria-hidden />新建审核计划</Button>} />
    <WorkbenchTabs<typeof tab> label="内外审核视图" items={tabs} value={tab}
      onChange={value => { setTab(value); setTarget(undefined); setNotice(''); }} />
    {notice && <div role="status">{notice}</div>}
    {tab === 'plans' && <Plans open={setTarget} revision={revision} />}
    {tab === 'findings' && <Findings key={revision} edit={edit} create={() => setTarget('finding')} />}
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
