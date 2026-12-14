import React, { useMemo, useState } from 'react';
import {
  WorkbenchColumnToggle, WorkbenchDataTable, WorkbenchFacetedFilter, type WorkbenchColumn,
  type WorkbenchColumnToggleProps,
} from '@soundworkbench/workbench-kit';
import { DataTableToolbar } from './page';

export function useColumns(columns: WorkbenchColumnToggleProps['columns']) {
  const [visibility, setVisibility] = useState<Record<string, boolean>>({});
  return {
    visibility,
    visible: (key: string) => visibility[key] !== false,
    toggle: <WorkbenchColumnToggle columns={columns} visibility={visibility} onChange={setVisibility} />,
  };
}

export function useFacet<Row>(rows: readonly Row[], title: string, valueOf: (row: Row) => string) {
  const [selected, select] = useState<string[]>([]);
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = valueOf(row);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  for (const value of selected) if (!counts.has(value)) counts.set(value, 0);
  const options = Array.from(counts, ([value, count]) => ({ value, label: value || '未填写', count }));
  return {
    selected, clear: () => select([]),
    filter: <WorkbenchFacetedFilter title={title} options={options} value={selected} onChange={select} />,
  };
}

export function Ledger<Row>({ label, rows, rowKey, columns, facet }: {
  label: string; rows: readonly Row[]; rowKey(row: Row): string;
  columns: (WorkbenchColumn<Row> & { header: string })[];
  facet: { label: string; value(row: Row): string };
}) {
  const [query, setQuery] = useState('');
  const { selected, clear, filter } = useFacet(rows, facet.label, facet.value);
  const { visible, toggle } = useColumns(columns.map(({ key, header, hideable }, index) =>
    ({ key, label: header, locked: index === 0 || hideable === false })));
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return rows.filter(row => (!selected.length || selected.includes(facet.value(row))) &&
      (!needle || columns.some(({ accessor, key }) => {
        const value = accessor ? accessor(row) : row[key as keyof Row];
        return String(value ?? '').toLocaleLowerCase().includes(needle);
      })));
  }, [rows, columns, facet, selected, query]);
  return <WorkbenchDataTable label={label} rows={filtered} rowKey={rowKey} columns={columns.filter(col => visible(col.key))}
    toolbar={<DataTableToolbar label={'搜索' + label} value={query} onChange={setQuery}
      filters={filter} onReset={selected.length ? clear : undefined}>{toggle}</DataTableToolbar>} />;
}
