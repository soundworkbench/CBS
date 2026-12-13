import { RdSelect } from '../ui/RdSelect';
import { TabList } from '../ui/TabList';
import React from 'react';
import { Search } from 'lucide-react';
import {
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_ISSUE_SOURCE_LABELS,
  IPD_ISSUE_SOURCE_TYPES,
  type IpdIssueListResponse,
  type IpdIssueSeverity,
  type IpdIssueSourceType,
} from '../../shared/ipd-ops/index';
import {
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  SECONDARY_BTN_STYLE,
} from './sharedStyles';

export interface IssuesFilterBarProps {
  data: IpdIssueListResponse | null;
  sourceFilter: 'ALL' | IpdIssueSourceType;
  severityFilter: 'ALL' | IpdIssueSeverity;
  query: string;
  onChangeSource: (src: 'ALL' | IpdIssueSourceType) => void;
  onChangeSeverity: (sev: 'ALL' | IpdIssueSeverity) => void;
  onChangeQuery: (q: string) => void;
}

export function IssuesFilterBar({
  data,
  sourceFilter,
  severityFilter,
  query,
  onChangeSource,
  onChangeSeverity,
  onChangeQuery,
}: IssuesFilterBarProps) {
  const countsBySource = data?.countsBySource ?? {
    hardware_dvt: 0,
    software_bug: 0,
    customer_complaint: 0,
    risk: 0,
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
      <TabList aria-label="按问题来源筛选" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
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
              style={{
                ...SECONDARY_BTN_STYLE,
                height: 32,
                padding: '0 11px',
                fontSize: 12.5,
                background: active ? IPD_OPS_TOKENS.brand : IPD_OPS_TOKENS.surface,
                color: active ? 'var(--cs-on-brand)' : IPD_OPS_TOKENS.textPrimary,
                border: active ? `1px solid ${IPD_OPS_TOKENS.brand}` : NEUTRAL_BORDER,
              }}
            >
              <span>{label}</span>
              <span style={{ opacity: active ? 0.85 : 0.65, fontVariantNumeric: 'tabular-nums' }}>
                {count}
              </span>
            </button>
          );
        })}
      </TabList>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', width: 240 }}>
          <Search
            size={14}
            style={{
              position: 'absolute',
              left: 10,
              top: '50%',
              transform: 'translateY(-50%)',
              color: IPD_OPS_TOKENS.textSecondary,
              pointerEvents: 'none',
            }}
          />
          <input
            type="search"
            aria-label="搜索研发问题"
            placeholder="搜索编号、标题、产品编码…"
            value={query}
            onChange={(e) => onChangeQuery(e.target.value)}
            style={{ ...INPUT_STYLE, width: '100%', paddingLeft: 30 }}
          />
        </div>

        <RdSelect
          aria-label="按严重等级筛选"
          value={severityFilter}
          onValueChange={(nextValue) => onChangeSeverity(nextValue as 'ALL' | IpdIssueSeverity)}
          style={INPUT_STYLE}
          options={[
            { value: 'ALL', label: '全部等级' },
            ...IPD_ISSUE_SEVERITIES.map((sev) => ({
              value: sev,
              label: `${IPD_ISSUE_SEVERITY_LABELS[sev]} (${data?.countsBySeverity[sev] ?? 0})`,
            })),
          ]}
        />
      </div>
    </div>
  );
}
