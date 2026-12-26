import React, { useCallback, useMemo, useState } from 'react';
import {
  CollectionView, WorkbenchColumnToggle, WorkbenchFacetedFilter,
  type CollectionColumnOption, type CollectionFilterDef, type CollectionSortOption, type CollectionValue,
  type WorkbenchColumn, type WorkbenchColumnToggleProps,
} from '@soundworkbench/workbench-kit';

const EMPTY_FACET_VALUE = '__ledger_empty__';

function normalizeFacetValue(value: string | null | undefined) {
  return value ? value : EMPTY_FACET_VALUE;
}

function readColumnValue<Row>(column: WorkbenchColumn<Row>, row: Row): CollectionValue {
  const raw = column.accessor ? column.accessor(row) : (row as Record<string, unknown>)[column.key];
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') return raw;
  return raw == null ? null : String(raw);
}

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
  const lockAllColumns = columns.length <= 2;

  const collectionColumns = useMemo<CollectionColumnOption<Row>[]>(() =>
    columns.map((column, index) => ({
      key: column.key,
      label: column.header,
      align: column.align,
      primary: index === 0,
      locked: index === 0 || column.hideable === false || lockAllColumns,
      render: column.cell,
    })),
  [columns, lockAllColumns]);

  const sortOptions = useMemo<CollectionSortOption<Row>[]>(() =>
    columns
      .filter((column) => column.sortable !== false)
      .map((column) => ({
        key: column.key,
        label: column.header,
        getValue: (row) => readColumnValue(column, row),
      })),
  [columns]);

  const filters = useMemo<CollectionFilterDef<Row>[]>(() => {
    const seen = new Set<string>();
    const options: { value: string; label: string }[] = [];
    for (const row of rows) {
      const raw = facet.value(row) ?? '';
      const value = normalizeFacetValue(raw);
      if (seen.has(value)) continue;
      seen.add(value);
      options.push({ value, label: raw || '未填写' });
    }
    return [{
      key: 'facet',
      label: facet.label,
      pinned: true,
      options,
      getValue: (row) => normalizeFacetValue(facet.value(row)),
    }];
  }, [rows, facet]);

  const getSearchText = useCallback((row: Row) =>
    columns.map((column) => {
      const value = readColumnValue(column, row);
      return value == null ? '' : String(value);
    }).join(' '),
  [columns]);

  return <CollectionView<Row>
    label={label}
    items={rows}
    getItemId={rowKey}
    modes={['list']}
    defaultDisplayMode="list"
    searchable
    searchPlaceholder={'搜索' + label}
    getSearchText={getSearchText}
    filters={filters}
    sortOptions={sortOptions}
    columns={collectionColumns}
  />;
}
