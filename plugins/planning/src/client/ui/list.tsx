import React, { useState } from 'react';
import { Select, WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit';
import type { CbbItem } from '../../shared/panels';
import { amount } from './grid';
import { DataTableToolbar } from './page';

const columns: WorkbenchColumn<CbbItem>[] = [
  { key: 'sap', header: 'SAP 料号', accessor: row => row.sap || row.id, cell: row => row.sap || '—' },
  { key: 'name', header: '部件', cell: row => row.name },
  { key: 'category', header: '类别', cell: row => row.category },
  { key: 'grade', header: '复用等级', cell: row => row.grade },
  { key: 'finished', header: '关联成品', cell: row => amount(row.finished) },
  { key: 'boms', header: '关联 BOM', cell: row => amount(row.boms) },
];
const facets = [['category', '类别'], ['grade', '复用等级']] as const;

// Shared search opens the shelf with an ID or a multi-term query in the URL.
export function CbbTable({ rows, initial, actions }: { rows: CbbItem[]; initial: string; actions: React.ReactNode }) {
  const [query, setQuery] = useState(initial);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const terms = query.toLocaleLowerCase().trim().split(/\s+/);
  const visible = rows.filter(row => {
    if (facets.some(([key]) => filters[key] && filters[key] !== row[key])) return false;
    const text = [row.id, row.name, row.sap, row.category, row.grade, row.finished, row.boms].join(' ').toLocaleLowerCase();
    return terms.every(term => text.includes(term));
  });
  return <WorkbenchDataTable label="核心 CBB" rows={visible} columns={columns}
    rowKey={row => row.id + ':' + row.name} empty="没有符合条件的记录。"
    toolbar={<DataTableToolbar label="筛选料号、CBB 编号或部件" value={query} onChange={setQuery}
      filters={facets.map(([key, label]) => {
        const values = [...new Set(rows.map(row => row[key]).filter(Boolean))];
        return <Select key={key} label={label} value={filters[key] ?? ''}
          onValueChange={value => setFilters({ ...filters, [key]: value })}
          options={[{ value: '', label: '全部' + label }, ...values.map(value => ({ value, label: value }))]} />;
      })}
      onReset={Object.values(filters).some(Boolean) ? () => setFilters({}) : undefined}
      summary={`匹配 ${visible.length} / ${rows.length} 条`}>{actions}</DataTableToolbar>} />;
}
