import React from 'react';
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow, type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';

// The ledger needs row activation and the vault expands history into a full-width sibling row.
// Keep both on the host's TanStack model with server-owned filtering, ordering and pagination.
export function PlmServerTable<T>({ name, label, rows, rowKey, columns, loading, empty, onSelect, selected, detail }: {
  name: 'parts' | 'vault-files';
  label: string;
  rows: T[];
  rowKey(row: T): string;
  columns: WorkbenchColumn<T>[];
  loading: boolean;
  empty: string;
  onSelect?(row: T): void;
  selected?(row: T): boolean;
  detail?(row: T): React.ReactNode;
}) {
  const table = useReactTable({
    data: rows, getRowId: rowKey,
    columns: columns.map<ColumnDef<T>>(column => ({
      id: column.key, header: () => column.header, cell: ({ row }) => column.cell(row.original),
    })),
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true, manualSorting: true, manualFiltering: true,
  });
  return (
    <div className="cs-table-wrap sw-data-table">
      <Table className="cs-table" data-plm-table={name} aria-label={label} aria-busy={loading}>
        <TableHeader>
          {table.getHeaderGroups().map(group => <TableRow key={group.id}>
            {group.headers.map(header => <TableHead scope="col" key={header.id}>
              {flexRender(header.column.columnDef.header, header.getContext())}
            </TableHead>)}
          </TableRow>)}
        </TableHeader>
        <TableBody>
          {!rows.length && <TableRow>
            <TableCell colSpan={columns.length} className="plm-empty">{empty}</TableCell>
          </TableRow>}
          {table.getRowModel().rows.map(row => (
            <React.Fragment key={row.id}>
              <TableRow
                data-plm-part-row={name === 'parts' ? row.id : undefined}
                data-plm-vault-row={name === 'vault-files' ? row.id : undefined}
                data-selected={selected?.(row.original)}
                className={onSelect ? 'is-click' : undefined}
                onClick={onSelect && (() => onSelect(row.original))}
              >
                {row.getVisibleCells().map(cell => <TableCell key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>)}
              </TableRow>
              {detail?.(row.original)}
            </React.Fragment>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
