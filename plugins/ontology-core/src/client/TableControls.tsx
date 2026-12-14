import React, { useState } from 'react';
import {
  StatusPill, WorkbenchColumnToggle, WorkbenchFacetedFilter,
  type WorkbenchColumn, type WorkbenchFacetedFilterProps,
} from '@soundworkbench/workbench-kit/patterns';
import type { ConflictState } from '../contracts';
import { formatTerm, ontologyWords, stateLabels } from './i18n';

// Each server facet accepts one value. Combine facets before server pagination.
export function Facet({ chinese, value, onChange, ...props }: Pick<WorkbenchFacetedFilterProps, 'title' | 'options' | 'disabled'> & {
  chinese: boolean; value: string; onChange(value: string): void;
}) {
  return <WorkbenchFacetedFilter {...props} value={value ? [value] : []} onChange={next => onChange(next.at(-1) ?? '')}
    searchPlaceholder={chinese ? '搜索…' : 'Search…'} emptyLabel={chinese ? '没有匹配项' : 'No matches'}
    clearLabel={chinese ? '清除筛选' : 'Clear filter'} />;
}

export function useVisibleColumns<Row>(chinese: boolean, columns: WorkbenchColumn<Row>[], disabled = false) {
  const [visibility, setVisibility] = useState<Record<string, boolean>>({});
  return {
    columns: columns.filter(column => column.hideable === false || visibility[column.key] !== false),
    toggle: <WorkbenchColumnToggle label={ontologyWords(chinese).columns} disabled={disabled}
      columns={columns.flatMap(({ key, header, hideable }) =>
        typeof header === 'string' ? [{ key, label: header, locked: hideable === false }] : [])}
      visibility={visibility} onChange={setVisibility} />,
  };
}

export function EntityStatus({ status, chinese }: { status: string; chinese: boolean }) {
  return <StatusPill tone={status === 'active' ? 'ok' : 'quiet'}>{formatTerm(status, chinese)}</StatusPill>;
}

export function ConflictStatus({ state, chinese }: { state: ConflictState; chinese: boolean }) {
  return <StatusPill tone={state === 'assigned' ? 'warn' : state === 'new' ? 'info' : 'quiet'}>
    {stateLabels(chinese)[state]}
  </StatusPill>;
}
