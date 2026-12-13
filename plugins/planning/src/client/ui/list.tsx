import React, { useState } from 'react';
import { Select, WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit';
import { DataTableToolbar } from './page';

type ListColumn<Row> = WorkbenchColumn<Row> & { filterable?: boolean };

export function PlanningList<Row extends object>({ label, rows, rowKey, columns, initial = '', searchLabel = '搜索' + label,
  numeric, actions }: {
  label: string; rows: Row[]; rowKey(row: Row): string; columns: ListColumn<Row>[];
  initial?: string; searchLabel?: string; numeric?: boolean; actions?: React.ReactNode;
}) {
  const [query, setQuery] = useState(initial);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const terms = query.toLocaleLowerCase().trim().split(/\s+/);
  const field = (column: ListColumn<Row>, row: Row) =>
    String((column.accessor ? column.accessor(row) : row[column.key as keyof Row]) ?? '');
  const facets = columns.filter(column => column.filterable);
  const visible = rows.filter(row => {
    if (facets.some(column => filters[column.key] && filters[column.key] !== field(column, row))) return false;
    const text = columns.map(column => field(column, row)).join(' ').toLocaleLowerCase();
    return terms.every(term => text.includes(term));
  });
  return <div className={numeric ? 'plan-numeric-table' : undefined}>
    <WorkbenchDataTable<Row> label={label} rows={visible} rowKey={rowKey} columns={columns} empty="没有符合条件的记录。"
      toolbar={<DataTableToolbar label={searchLabel} value={query} onChange={setQuery}
        filters={facets.map(column => {
          const values = [...new Set(rows.map(row => field(column, row)).filter(Boolean))];
          const title = String(column.header);
          return <Select key={column.key} label={title} value={filters[column.key] ?? ''}
            onValueChange={value => setFilters({ ...filters, [column.key]: value })}
            options={[{ value: '', label: '全部' + title }, ...values.map(value => ({ value, label: value }))]} />;
        })}
        onReset={Object.values(filters).some(Boolean) ? () => setFilters({}) : undefined}
        summary={`匹配 ${visible.length} / ${rows.length} 条`}>{actions}</DataTableToolbar>} />
  </div>;
}
