import React, { useMemo, useState } from 'react';
import { AgGridReact } from 'ag-grid-react';
import {
  ClientSideRowModelModule, TextFilterModule, NumberFilterModule, QuickFilterModule, RowAutoHeightModule,
  RowApiModule, PinnedRowModule, ClientSideRowModelApiModule, CellStyleModule, TooltipModule, LocaleModule,
  type ColDef, type RowDoubleClickedEvent, type GridApi,
} from 'ag-grid-community';
import type { Table } from '../../shared/panels';
import type { GridRow } from '../../shared/legacy/planning-cell-grid';

const modules = [
  ClientSideRowModelModule, TextFilterModule, NumberFilterModule, QuickFilterModule, RowAutoHeightModule,
  RowApiModule, PinnedRowModule, ClientSideRowModelApiModule, CellStyleModule, TooltipModule, LocaleModule,
];

export const amount = (value: number | null | undefined) =>
  value == null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: 4 });

export function Grid<T extends object>({
  columns, rows, label, filter, total, onRow, rowId, height,
}: {
  columns: ColDef<T>[]; rows: T[]; label: string; filter?: string; total?: (api: GridApi<T>) => T[];
  onRow?: (event: RowDoubleClickedEvent<T>) => void; rowId: (row: T) => string; height?: number;
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const refresh = ({ api }: { api: GridApi<T> }) => { if (total) api.setGridOption('pinnedBottomRowData', total(api)); };
  return <div className="plan-grid" style={{ height }} role="region" aria-label={label} ref={setContainer}>
    {container && <AgGridReact<T>
      modules={modules}

      domLayout={height === undefined ? 'autoHeight' : 'normal'}
      defaultColDef={{
        sortable: true, resizable: true, filter: 'agTextColumnFilter', flex: 1, minWidth: 100,
        cellClass: ({ value, colDef }) => typeof value === 'number' || colDef.filter === 'agNumberColumnFilter' ? 'plan-grid-number' : undefined,
      }}
      columnDefs={columns}
      rowData={rows}
      getRowId={({ data }) => rowId(data)}
      quickFilterText={filter}
      popupParent={container}
      suppressMovableColumns
      localeText={{
        noRowsToShow: '暂无数据', noMatchingRows: '没有符合筛选条件的数据', filterOoo: '筛选…', contains: '包含', notContains: '不包含', equals: '等于',
        notEqual: '不等于', startsWith: '开头是', endsWith: '结尾是', blank: '空白', notBlank: '非空',
        selectAll: '全选', searchOoo: '搜索…', applyFilter: '应用', resetFilter: '重置',
        ariaLabelColumnFilter: '列筛选', ariaFilterValue: '筛选值', ariaColumnFiltered: '此列已筛选',
        ariaFilterColumn: '按 Ctrl+Enter 或 ⌘+Enter 打开列筛选',
      }}
      onGridReady={refresh}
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

export function ChapterGrid({ table, name, filter, onEdit, onDetail, wrap = false, flow = table.rows.length <= 25, muteEmpty = false }: {
  table: Table; name: string; filter?: string; wrap?: boolean; flow?: boolean; muteEmpty?: boolean;
  onEdit?: (row: GridRow) => void; onDetail?: (row: GridRow) => void;
}) {
  const columns = useMemo<ColDef<GridRow>[]>(() => {
    const definitions = table.columns.map<ColDef<GridRow>>((header, index) => {
      const short = shortHeading.test(header);
      const long = longHeading.test(header);
      const values = table.rows.map(({ cells }) => cells[index] ?? '').filter((value) => !empty.test(value));
      const numeric = numericHeading.test(header) || (!short && !long && values.length > 0 && values.every((value) => numericValue.test(value.trim())));
      return {
        colId: String(index), headerName: header, wrapText: wrap, autoHeight: wrap,
        wrapHeaderText: true, autoHeaderHeight: true,
        ...(short ? { width: header.length <= 2 ? 72 : 98, minWidth: 68, flex: 0 }
          : { minWidth: numeric ? 85 : long ? 136 : 100, flex: numeric ? 1 : long ? 2.35 : 1.3 }),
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
      colId: 'detail', headerName: '操作', pinned: 'right', width: 64, minWidth: 64, maxWidth: 64,
      sortable: false, filter: false, resizable: false, flex: 0,
      cellRenderer: ({ data }: { data?: GridRow }) => data && <button type="button" className="plan-grid-detail"
        onClick={() => onDetail(data)}>详情</button>,
    });
    return definitions;
  }, [table.columns, table.rows, onDetail, wrap, muteEmpty]);
  return <Grid columns={columns} rows={table.rows} rowId={({ key }) => key} label={name} filter={filter}
    onRow={onEdit && (({ data }) => { if (data) onEdit(data); })}
    height={flow ? undefined : 510} />;
}
