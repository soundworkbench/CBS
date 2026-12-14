import { WorkbenchFacetedFilter } from '@soundworkbench/workbench-kit/patterns';
import { TabList } from '../ui/TabList';
import React from 'react';
import {
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_ISSUE_SOURCE_LABELS,
  IPD_ISSUE_SOURCE_TYPES,
  type IpdIssueListResponse,
  type IpdIssueSeverity,
  type IpdIssueSourceType,
} from '../../shared/ipd-ops/index';

export interface IssuesFilterBarProps {
  data: IpdIssueListResponse | null;
  sourceFilter: 'ALL' | IpdIssueSourceType;
  severityFilter: string[];
  onChangeSource: (src: 'ALL' | IpdIssueSourceType) => void;
  onChangeSeverity: (sev: string[]) => void;
}

export function IssuesFilterBar({
  data,
  sourceFilter,
  severityFilter,
  onChangeSource,
  onChangeSeverity,
}: IssuesFilterBarProps) {
  const countsBySource = data?.countsBySource ?? {
    hardware_dvt: 0,
    software_bug: 0,
    customer_complaint: 0,
    risk: 0,
  };

  return (
    <>
      <TabList aria-label="按问题来源筛选" data-variant="pill">
        {(['ALL', ...IPD_ISSUE_SOURCE_TYPES] as const).map((src) => {
          const active = sourceFilter === src;
          const label = src === 'ALL' ? '全部来源' : IPD_ISSUE_SOURCE_LABELS[src];
          const count = src === 'ALL' ? (data?.items.length ?? 0) : countsBySource[src];
          return (
            <button
              key={src}
              type="button"
              role="tab"
              aria-selected={active}
              data-source-tab={src}
              onClick={() => onChangeSource(src)}
            >
              <span>{label}</span>
              <span style={{ opacity: active ? 0.85 : 0.65, fontVariantNumeric: 'tabular-nums' }}>
                {count}
              </span>
            </button>
          );
        })}
      </TabList>
      <WorkbenchFacetedFilter title="严重等级" value={severityFilter} onChange={onChangeSeverity}
        options={IPD_ISSUE_SEVERITIES.map(value => ({
          value, label: IPD_ISSUE_SEVERITY_LABELS[value], count: data?.countsBySeverity[value] ?? 0,
        }))} />
    </>
  );
}
