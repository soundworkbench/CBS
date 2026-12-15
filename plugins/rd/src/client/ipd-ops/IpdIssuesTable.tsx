import { Checkbox, WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit/patterns';
import React from 'react';
import {
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_ISSUE_SOURCE_LABELS,
  IPD_ISSUE_STATUS_LABELS,
  type IpdIssueRecord,
  type IpdIssueSeverity,
  type IpdIssueSourceType,
  type IpdIssueStatus,
} from '../../shared/ipd-ops/index';
import {
  SemanticPill,
  type SemanticTone,
} from './sharedStyles';

const SEVERITY_TONE: Record<IpdIssueSeverity, SemanticTone> = {
  S0: 'danger',
  S1: 'warning',
  S2: 'info',
  S3: 'neutral',
};

const ISSUE_STATUS_TONE: Record<IpdIssueStatus, SemanticTone> = {
  open: 'danger',
  triaged: 'warning',
  fixing: 'info',
  verifying: 'info',
  closed: 'success',
};

const ISSUE_3IN1_SOURCE_LABELS: Record<IpdIssueSourceType, string> = {
  ...IPD_ISSUE_SOURCE_LABELS,
  hardware_dvt: '研发问题',
};

export interface IpdIssuesTableProps {
  readOnly?: boolean;
  visible: (key: string) => boolean;
  loading: boolean;
  items: IpdIssueRecord[];
  selectedIds: Set<number>;
  onToggleSelect: (id: number, checked?: boolean) => void;
  onToggleSelectAll: () => void;
  onOpenDetail: (issue: IpdIssueRecord) => void;
}

export function IpdIssuesTable({
  visible,
  readOnly,
  loading,
  items,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onOpenDetail,
}: IpdIssuesTableProps) {
  const allSelected = items.length > 0 && items.every((it) => selectedIds.has(it.id));

  return (
    <div data-ipd-ops-table="issues" onClick={event => {
      const target = event.target as Element;
      if (target.closest('button, input, [role="checkbox"], td:first-child')) return;
      target.closest('tr')?.querySelector<HTMLButtonElement>('[data-issue-row]')?.click();
    }}>
      <WorkbenchDataTable<IpdIssueRecord>
        label="问题列表" rows={items} rowKey={issue => issue.id} pagination={null}
        loading={loading && !items.length} empty="当前筛选条件下暂无匹配问题记录"
        selected={issue => selectedIds.has(issue.id)}
        columns={([
          {
            key: 'select',
            header: <span onClick={e => e.stopPropagation()}><Checkbox aria-label="全选问题" checked={allSelected} onCheckedChange={onToggleSelectAll} /></span>,
            cell: issue => <span onClick={e => e.stopPropagation()}><Checkbox aria-label={`选择问题 ${issue.issueCode}`} data-issue-select={issue.id}
              checked={selectedIds.has(issue.id)} onCheckedChange={checked => onToggleSelect(issue.id, checked === true)} /></span>,
          },
          { key: 'title', header: '问题编号 / 标题', cell: issue => readOnly ? (
            <>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span>{issue.title}</span>
                {issue.sourceSystem === 'meegle' && <span className="rd-ro-badge">飞书只读</span>}
              </span>
              <small>{issue.issueCode}</small>
            </>
          ) : (
            <button type="button" className="rd-row-link" data-issue-row={issue.issueCode}
              onClick={() => onOpenDetail(issue)}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span>{issue.title}</span>
                {issue.sourceSystem === 'meegle' && <span className="rd-ro-badge">飞书只读</span>}
              </span>
              <small>{issue.issueCode}</small>
            </button>
          ) },
          { key: 'sourceType', header: '来源分类', cell: issue => ISSUE_3IN1_SOURCE_LABELS[issue.sourceType] },
          { key: 'severity', header: '严重等级', cell: issue =>
            <SemanticPill label={IPD_ISSUE_SEVERITY_LABELS[issue.severity]} tone={SEVERITY_TONE[issue.severity]} /> },
          { key: 'status', header: '状态', cell: issue =>
            <SemanticPill label={IPD_ISSUE_STATUS_LABELS[issue.status]} tone={ISSUE_STATUS_TONE[issue.status]} /> },
          { key: 'productCode', header: '产品 / 项目', cell: issue =>
            <>{issue.productCode || '—'}<small>{issue.projectId}</small></> },
          { key: 'ownerName', header: '责任角色', cell: issue => issue.ownerName || '—' },
          { key: 'linkedEcrNo', header: 'ECR 变更', cell: issue => issue.linkedEcrNo
            ? <SemanticPill label={issue.linkedEcrNo} tone="info" />
            : <span className="cs-muted">未转变更</span> },
        ] satisfies WorkbenchColumn<IpdIssueRecord>[]).filter(c => (!readOnly || c.key !== 'select') && visible(c.key))}
      />
    </div>
  );
}
