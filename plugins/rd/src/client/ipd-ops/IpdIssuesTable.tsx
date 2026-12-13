import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { ScrollableTable } from '../ui/WorkbenchDensity';
import React from 'react';
import {
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_ISSUE_SOURCE_LABELS,
  IPD_ISSUE_STATUS_LABELS,
  type IpdIssueRecord,
  type IpdIssueSeverity,
  type IpdIssueStatus,
} from '../../shared/ipd-ops/index';
import {
  CARD_STYLE,
  IPD_OPS_TOKENS,
  SemanticPill,
  TD_STYLE,
  TH_STYLE,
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

export interface IpdIssuesTableProps {
  loading: boolean;
  items: IpdIssueRecord[];
  selectedIds: Set<number>;
  onToggleSelect: (id: number) => void;
  onToggleSelectAll: () => void;
  onOpenDetail: (issue: IpdIssueRecord) => void;
}

export function IpdIssuesTable({
  loading,
  items,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onOpenDetail,
}: IpdIssuesTableProps) {
  const allSelected = items.length > 0 && items.every((it) => selectedIds.has(it.id));

  return (
    <ScrollableTable label="研发问题表" style={{ ...CARD_STYLE }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }} data-ipd-ops-table="issues">
        <thead>
          <tr>
            <th style={{ ...TH_STYLE, width: 34, textAlign: 'center' }}>
              <Checkbox
                aria-label="全选研发问题"
                checked={allSelected}
                onCheckedChange={onToggleSelectAll}
              />
            </th>
            <th style={TH_STYLE}>问题编号 / 标题</th>
            <th style={TH_STYLE}>来源分类</th>
            <th style={TH_STYLE}>严重等级</th>
            <th style={TH_STYLE}>状态</th>
            <th style={TH_STYLE}>产品 / 项目</th>
            <th style={TH_STYLE}>责任角色</th>
            <th style={TH_STYLE}>ECR 变更</th>
          </tr>
        </thead>
        <tbody>
          {loading && items.length === 0 ? (
            <tr>
              <td colSpan={8} style={{ ...TD_STYLE, textAlign: 'center', color: IPD_OPS_TOKENS.textSecondary }}>
                正在加载研发问题列表…
              </td>
            </tr>
          ) : items.length === 0 ? (
            <tr>
              <td colSpan={8} style={{ ...TD_STYLE, textAlign: 'center', color: IPD_OPS_TOKENS.textSecondary }}>
                当前筛选条件下暂无匹配问题记录
              </td>
            </tr>
          ) : (
            items.map((issue) => (
              <tr
                key={issue.id}
                data-issue-row={issue.issueCode}
                onClick={() => onOpenDetail(issue)}
                style={{ cursor: 'pointer' }}
              >
                <td
                  style={{ ...TD_STYLE, textAlign: 'center' }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <Checkbox
                    aria-label={`选择问题 ${issue.issueCode}`}
                    data-issue-select={issue.id}
                    checked={selectedIds.has(issue.id)}
                    onCheckedChange={() => onToggleSelect(issue.id)}
                  />
                </td>
                <td style={TD_STYLE}>
                  <div style={{ fontWeight: 500 }}>{issue.title}</div>
                  <div style={{ fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary, fontVariantNumeric: 'tabular-nums' }}>
                    {issue.issueCode}
                  </div>
                </td>
                <td style={TD_STYLE}>
                  <span style={{ fontSize: 12.5 }}>{IPD_ISSUE_SOURCE_LABELS[issue.sourceType]}</span>
                </td>
                <td style={TD_STYLE}>
                  <SemanticPill
                    label={IPD_ISSUE_SEVERITY_LABELS[issue.severity]}
                    tone={SEVERITY_TONE[issue.severity]}
                  />
                </td>
                <td style={TD_STYLE}>
                  <SemanticPill
                    label={IPD_ISSUE_STATUS_LABELS[issue.status]}
                    tone={ISSUE_STATUS_TONE[issue.status]}
                  />
                </td>
                <td style={TD_STYLE}>
                  <div style={{ fontSize: 12.5, fontVariantNumeric: 'tabular-nums' }}>
                    {issue.productCode || '—'}
                  </div>
                  <div style={{ fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary }}>
                    {issue.projectId}
                  </div>
                </td>
                <td style={TD_STYLE}>{issue.ownerName || '—'}</td>
                <td style={TD_STYLE}>
                  {issue.linkedEcrNo ? (
                    <SemanticPill label={issue.linkedEcrNo} tone="info" />
                  ) : (
                    <span style={{ color: IPD_OPS_TOKENS.textSecondary, fontSize: 12 }}>未转变更</span>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </ScrollableTable>
  );
}
