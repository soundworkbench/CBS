import React, { useState } from 'react';
import { Card } from '../ui/cards';
import type { ColDef, GridApi } from 'ag-grid-community';
import type { Reconciliation, Unit } from '../../shared/panels';
import { DataState, useData } from '../api';
import { Grid, ChapterGrid, amount } from '../ui/grid';
import { planningPath } from '../../shared/workbench';

const numberFormat = ({ value }: { value?: number | null }) => amount(value);
const columns: ColDef<Reconciliation>[] = [
  { field: 'name', headerName: '产品线', pinned: 'left', minWidth: 190 },
  { field: 'year', headerName: '年度', type: 'numericColumn', filter: 'agNumberColumnFilter' },
  { field: 'forecast', headerName: '客户加权预测（万元）', type: 'numericColumn', filter: 'agNumberColumnFilter', valueFormatter: numberFormat },
  { field: 'target', headerName: '产品线达标目标（万元）', type: 'numericColumn', filter: 'agNumberColumnFilter', valueFormatter: numberFormat },
  {
    field: 'difference', headerName: '预测 − 目标（万元）', type: 'numericColumn', filter: 'agNumberColumnFilter', valueFormatter: numberFormat,
    cellClassRules: { 'plan-grid-difference': ({ value }) => Number(value) < 0, 'plan-grid-positive': ({ value }) => Number(value) > 0 },
  },
];
export function reconciliationTotals(rows: Reconciliation[]) {
  const totals = new Map<number, Reconciliation>();
  for (const row of rows) {
    const total = totals.get(row.year) ?? { line: 'total:' + row.year, name: '筛选合计', year: row.year, forecast: 0, target: 0, difference: 0 };
    for (const key of ['forecast', 'target', 'difference'] as const) {
      const value = row[key];
      total[key] = total[key] === null || value === null ? null : Math.round((total[key] + value) * 1e6) / 1e6;
    }
    totals.set(row.year, total);
  }
  return [...totals.values()];
}
function summarize(api: GridApi<Reconciliation>) {
  const rows: Reconciliation[] = [];
  api.forEachNodeAfterFilter(({ data }) => { if (data) rows.push(data); });
  return reconciliationTotals(rows);
}

export function GrowthPanel({ unit }: { unit: Unit }) {
  const load = useData('growth', { line: unit.id });
  const [filter, setFilter] = useState('');
  return <DataState load={load}>{(data) => <>
    <Card title="客户预测 × 产品线对账">
      <Grid columns={columns} rows={data.reconciliation} rowId={({ line, year }) => line + ':' + year} label="客户预测与产品线对账"
        search={{ label: '筛选对账', onChange: setFilter, placeholder: '筛选产品线或年度' }}
        filter={filter} total={summarize} height={Math.min(390, Math.max(190, data.reconciliation.length * 36 + 90))} />
      <p className="plan-muted">按节点加权预测与首年达标目标比较。缺少金额的切片显示为「—」。</p>
    </Card>
    {data.sections.map((chapter) => <Card title={chapter.number + ' ' + chapter.title} key={chapter.number} actions={
      <a href={planningPath + '/budget?' + new URLSearchParams({ line: unit.id, section: chapter.number })}>打开填报</a>
    }>
      {chapter.tables.map((table) => <ChapterGrid key={table.index} table={table} name={table.name} filter={filter} />)}
    </Card>)}
  </>}</DataState>;
}
