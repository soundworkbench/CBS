import React, { useState } from 'react';
import {
  CollectionView,
  type CollectionColumnOption, type CollectionFilterDef, type CollectionSortOption,
} from '@soundworkbench/workbench-kit';
import type { CbbItem } from '../../shared/panels';
import { amount } from './grid';

const columns: CollectionColumnOption<CbbItem>[] = [
  { key: 'sap', label: 'SAP 料号', locked: true, render: row => row.sap || '—' },
  { key: 'name', label: '部件', primary: true, locked: true, render: row => row.name },
  { key: 'category', label: '类别', render: row => row.category || '—' },
  { key: 'grade', label: '复用等级', render: row => row.grade || '—' },
  { key: 'finished', label: '关联成品', align: 'right', render: row => amount(row.finished) },
  { key: 'boms', label: '关联 BOM', align: 'right', render: row => amount(row.boms) },
];

const filters: CollectionFilterDef<CbbItem>[] = [
  { key: 'category', label: '类别', pinned: true, getValue: row => row.category },
  { key: 'grade', label: '复用等级', pinned: true, getValue: row => row.grade },
];

const sortOptions: CollectionSortOption<CbbItem>[] = [
  { key: 'sap', label: 'SAP 料号', getValue: row => row.sap || row.id },
  { key: 'name', label: '部件', getValue: row => row.name },
  { key: 'category', label: '类别', getValue: row => row.category },
  { key: 'grade', label: '复用等级', getValue: row => row.grade },
  { key: 'finished', label: '关联成品', getValue: row => row.finished },
  { key: 'boms', label: '关联 BOM', getValue: row => row.boms },
];

// Shared search opens the shelf with an ID or a multi-term query in the URL.
export function CbbTable({ rows, initial, actions }: { rows: CbbItem[]; initial: string; actions: React.ReactNode }) {
  const [search, setSearch] = useState(initial);
  const trimmed = search.trim().toLocaleLowerCase();
  const terms = trimmed ? trimmed.split(/\s+/) : [];

  return <CollectionView<CbbItem>
    label="核心 CBB"
    items={rows}
    getItemId={row => row.id + ':' + row.name}
    searchable
    searchPlaceholder="筛选料号、CBB 编号或部件"
    defaultSearch={initial}
    search={search}
    onSearchChange={setSearch}
    getSearchText={row => {
      const text = [row.id, row.name, row.sap, row.category, row.grade, row.finished, row.boms]
        .filter(value => value != null && value !== '')
        .join(' ')
        .toLocaleLowerCase();
      return terms.length > 1 && terms.every(term => text.includes(term))
        ? `${text} ${trimmed}`
        : text;
    }}
    filters={filters}
    sortOptions={sortOptions}
    columns={columns}
    modes={['list']}
    defaultDisplayMode="list"
    pageSize={10}
    actions={actions}
    emptyTitle="没有符合条件的记录。"
  />;
}
