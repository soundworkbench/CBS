import React, { useMemo, useRef, useState } from 'react';
import { Button, WorkbenchDataGrid, WorkbenchDataTable, WorkbenchDataTableToolbar, WorkbenchPagination } from '@soundworkbench/workbench-kit';
import type { ColDef, RowDoubleClickedEvent, GridApi } from 'ag-grid-community';
import type { Table } from '../../shared/panels';
import { useColumns, useFacet } from './ledger';
import { PlanningStatus } from './status';
import { DataTableToolbar, type ToolbarProps } from './page';
import type { GridRow } from '../../shared/legacy/planning-cell-grid';

export const amount = (value: number | null | undefined) =>
  value == null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: 4 });

const pageSize = 25;

export function Grid<T extends object>({
  columns, rows, label, filter, total, onRow, rowId, height, search, actions, filters, onReset, showSearch = true,
}: {
  columns: ColDef<T>[]; rows: T[]; label: string; filter?: string; total?: (api: GridApi<T>) => T[];
  search?: Pick<ToolbarProps, 'label' | 'placeholder' | 'onChange'>; actions?: React.ReactNode;
  filters?: React.ReactNode; onReset?: () => void; showSearch?: boolean;
  onRow?: (event: RowDoubleClickedEvent<T>) => void; rowId: (row: T) => string; height?: number;
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(rows.length);
  const [offset, setOffset] = useState(0);
  const grid = useRef<GridApi<T>>();
  const sizedColumns = useMemo(() => columns.map(sizeHeading), [columns]);
  // Growth chapter grids follow the reconciliation search above them.
  const toolbar = showSearch && (filter === undefined || search !== undefined);
  const paged = toolbar && rows.length > pageSize;
  const compactToolbar = !toolbar && Boolean(filters || actions);
  const refresh = ({ api }: { api: GridApi<T> }) => { if (total) api.setGridOption('pinnedBottomRowData', total(api)); };
  return <div className="plan-grid" ref={setContainer}>
    {toolbar && <DataTableToolbar label={search?.label ?? '筛选' + label} value={filter ?? query}
      filters={filters} onReset={onReset} onChange={search?.onChange ?? setQuery} placeholder={search?.placeholder ?? '筛选表格内容'}
      summary={`匹配 ${count} / ${rows.length} 行`}
      pagination={paged && count > pageSize ? <WorkbenchPagination label={label + '分页'} previous="上一页" next="下一页"
        offset={offset} pageSize={pageSize} nextOffset={offset + pageSize < count ? offset + pageSize : null}
        onChange={next => grid.current?.paginationGoToPage(next / pageSize)} /> : undefined}>
      {actions}
    </DataTableToolbar>}
    {compactToolbar && <WorkbenchDataTableToolbar className="plan-table-toolbar" filters={filters}
      hasActiveFilters={Boolean(onReset)} onReset={onReset} actions={actions} />}
    {container && <WorkbenchDataGrid<T> label={label} height={height ?? 'auto'}
      domLayout={height === undefined ? 'autoHeight' : 'normal'}
      defaultColDef={{
        sortable: true, resizable: true, filter: 'agTextColumnFilter', flex: 1, minWidth: 112,
        cellClass: ({ value, colDef }) => typeof value === 'number' || colDef.filter === 'agNumberColumnFilter' ? 'plan-grid-number' : undefined,
      }}
      columnDefs={sizedColumns}
      rowData={rows}
      getRowId={({ data }) => rowId(data)}
      quickFilterText={filter ?? query}
      pagination={paged}
      paginationPageSize={pageSize}
      paginationPageSizeSelector={false}
      suppressPaginationPanel
      onModelUpdated={({ api }) => setCount(api.getDisplayedRowCount())}
      onPaginationChanged={({ api }) => { if (paged) setOffset(api.paginationGetCurrentPage() * pageSize); }}
      popupParent={container}
      suppressMovableColumns
      onGridReady={event => { grid.current = event.api; refresh(event); }}
      onFirstDataRendered={refresh}
      onFilterChanged={refresh}
      onRowDoubleClicked={onRow}
    />}
  </div>;
}

const shortHeading = /^(?:序号|编号|状态|责任人|责任方|负责人|年度|年份|类别|单位|情景|性质)$|(?:编号|编码|状态|率|占比|\bID)$/i;
const longHeading = /说明|描述|备注|内容|依据|来源|取值|适用|范围|指引|口径|目标|策略|措施|建议/;
const numericHeading = /^(?:20\d{2}(?:年|[（(].*)?|基准年|本年|增长|年度|年份|序号|同比|环比)$|万元|亿元|金额|合计|差额|缺口|占比|(?:率|数量|数值)$/;
const numericValue = /^[+−-]?(?:\d[\d,]*(?:\.\d+)?|\.\d+)\s*(?:%|％|万元|亿元|元|万|亿)?$/;
const empty = /^[\s—–-]*$/;

// Leave space for padding, sort order and (by default) the filter button.
export function sizeHeading<T>(column: ColDef<T>): ColDef<T> {
  const header = column.headerName ?? '';
  const filter = column.filter !== false;
  const compact = header.length <= 4 || (shortHeading.test(header) && header.length <= 8);
  const textWidth = Array.from(header).reduce((width, char) => width + (/^[ -~]$/.test(char) ? 8 : 16), 0);
  const minWidth = Math.max(column.minWidth ?? 0, filter ? 112 : 88,
    (compact ? textWidth : Math.min(textWidth, 112)) + (filter ? 80 : 56));
  return {
    ...column, minWidth, wrapHeaderText: !compact, autoHeaderHeight: true,
    ...(column.width != null && { width: Math.max(column.width, minWidth) }),
    ...(column.maxWidth != null && { maxWidth: Math.max(column.maxWidth, minWidth) }),
  };
}

export function isNumericColumn(table: Table, header: string, index: number) {
  const short = shortHeading.test(header);
  const long = longHeading.test(header);
  const values = table.rows.map(({ cells }) => cells[index] ?? '').filter((value) => !empty.test(value));
  return numericHeading.test(header) || (!short && !long && values.length > 0 && values.every((value) => numericValue.test(value.trim())));
}

function StaticChapter({ table, name, muteEmpty }: { table: Table; name: string; muteEmpty: boolean }) {
  return <div className="plan-static-chapter">
    <WorkbenchDataTable<GridRow> label={name} rows={table.rows} rowKey={row => row.key} pagination={null}
      columns={table.columns.map((header, index) => ({
        key: String(index), header, sortable: false,
        align: isNumericColumn(table, header, index) ? 'right' : undefined,
        cell: row => {
          const value = row.cells[index] ?? '';
          const blank = muteEmpty && empty.test(value);
          const difference = /差额|缺口/.test(header) && /[1-9]/.test(value);
          return <span data-total={row.total} data-pending={row.marks[index]?.pending}
            data-empty={blank} data-difference={difference} data-number={numericValue.test(value.trim())}>
            {blank ? '—' : value}
          </span>;
        },
      }))} />
  </div>;
}

export function ChapterGrid({ table, name, filter, actions, onEdit, onDetail, wrap = false, flow = table.rows.length <= 25, muteEmpty = false }: {
  table: Table; name: string; filter?: string; actions?: React.ReactNode; wrap?: boolean; flow?: boolean; muteEmpty?: boolean;
  onEdit?: (row: GridRow) => void; onDetail?: (row: GridRow) => void;
}) {
  const displayOnly = !onEdit && !onDetail && !actions && filter === undefined;
  if (displayOnly && table.rows.length > 0 && table.rows.length <= 10) {
    return <StaticChapter table={table} name={name} muteEmpty={muteEmpty} />;
  }
  return <InteractiveChapter {...{ table, name, filter, actions, onEdit, onDetail, wrap, flow, muteEmpty }} />;
}

function rowStatus(row: GridRow) {
  if (row.total) return '合计';
  if (row.calculated) return '计算行';
  if (row.marks.some(mark => mark?.pending)) return '待确认';
  if (row.locked.every(Boolean)) return '只读';
  return row.cells.some((value, index) => !row.locked[index] && !empty.test(value)) ? '已有数据' : '待填';
}

const statusHeader = /(?:状态|成熟度)$/;

export function ChapterLedger({ table, actions, ...props }: React.ComponentProps<typeof ChapterGrid>) {
  const statusIndex = table.columns.findIndex(header => statusHeader.test(header));
  const status = (row: GridRow) => statusIndex < 0 ? rowStatus(row) : row.cells[statusIndex]?.trim() ?? '';
  const { selected, clear, filter } = useFacet(table.rows, table.columns[statusIndex] ?? '行状态', status);
  const { toggle, visibility } = useColumns(table.columns.map((label, index) => ({
    key: String(index), label: label || '第 ' + (index + 1) + ' 列', locked: index === 0,
  })));
  const showSearchAndFacet = table.rows.length > 10 || props.filter !== undefined;
  const showColumnToggle = table.columns.length > 5;
  const rows = showSearchAndFacet && selected.length ? table.rows.filter(row => selected.includes(status(row))) : table.rows;
  return <InteractiveChapter flow={table.rows.length <= 25} {...props} table={{ ...table, rows }}
    showSearch={showSearchAndFacet}
    visibility={visibility}
    filters={showSearchAndFacet ? filter : undefined}
    onReset={showSearchAndFacet && selected.length ? clear : undefined}
    actions={showColumnToggle ? <>{toggle}{actions}</> : actions} />;
}

function InteractiveChapter({ table, name, filter, actions, onEdit, onDetail, wrap, flow, muteEmpty = false,
  visibility, filters, onReset, showSearch }: React.ComponentProps<typeof ChapterGrid> & {
    visibility?: Record<string, boolean>; filters?: React.ReactNode; onReset?: () => void; showSearch?: boolean;
  }) {
  const columns = useMemo<ColDef<GridRow>[]>(() => {
    const definitions = table.columns.map<ColDef<GridRow>>((header, index) => {
      const short = shortHeading.test(header);
      const long = longHeading.test(header);
      const numeric = isNumericColumn(table, header, index);
      return {
        colId: String(index), headerName: header, wrapText: wrap, autoHeight: wrap,
        hide: visibility?.[index] === false,
        cellRenderer: visibility && statusHeader.test(header)
          ? ({ data }: { data?: GridRow }) => <PlanningStatus value={data?.cells[index]} /> : undefined,
        ...(short ? { width: 112, flex: 0 }
          : { minWidth: long ? 136 : 112, flex: numeric ? 1 : long ? 2.35 : 1.3 }),
        type: numeric ? 'numericColumn' : undefined,
        cellClass: numeric ? 'plan-grid-number' : undefined,
        valueGetter: ({ data }) => data?.cells[index] ?? '',
        valueFormatter: muteEmpty ? ({ value }) => empty.test(String(value ?? '')) ? '—' : String(value) : undefined,
        tooltipValueGetter: wrap ? undefined : ({ data }) => data?.cells[index] ?? '',
        cellClassRules: {
          'plan-grid-empty': ({ value }) => muteEmpty && empty.test(String(value ?? '')),
          'plan-grid-pending': ({ data }) => Boolean(data?.marks[index]?.pending),
          'plan-grid-total': ({ data }) => Boolean(data?.total),
          'plan-grid-difference': ({ data, value }) => /差额|缺口/.test(header) && Boolean(data && /[1-9]/.test(String(value ?? ''))),
        },
      };
    });
    if (onDetail) definitions.push({
      colId: 'detail', headerName: '操作', pinned: 'right', width: 88, minWidth: 88, maxWidth: 88,
      sortable: false, filter: false, resizable: false, flex: 0,
      cellRenderer: ({ data }: { data?: GridRow }) => data && <Button size="sm" variant="link" type="button"
        onClick={() => onDetail(data)}>详情</Button>,
    });
    return definitions;
  }, [table.columns, table.rows, onDetail, wrap, muteEmpty, visibility]);
  return <Grid columns={columns} rows={table.rows} rowId={({ key }) => key} label={name} filter={filter} actions={actions} filters={filters} onReset={onReset}
    showSearch={showSearch}
    onRow={onEdit && (({ data }) => { if (data) onEdit(data); })}
    height={flow ? undefined : 510} />;
}
