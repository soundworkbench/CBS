import React from 'react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { HeatmapMatrix, type HeatmapCell } from '@soundworkbench/workbench-kit/records';
import { IPD_RISK_LEVELS, type IpdRiskRecord } from '../../shared/ipd-ops';

export const axisLabels = { high: '高', medium: '中', low: '低' };
export type RiskCell = { rowId: string; columnId: string } | 'unassessed' | null;

export function matchesCell(item: IpdRiskRecord, cell: RiskCell) {
  if (!cell) return true;
  if (cell === 'unassessed') return !item.probability || !item.impact;
  return item.probability === cell.rowId && item.impact === cell.columnId;
}

const columns = [...IPD_RISK_LEVELS].reverse().map(id => ({ id, label: `影响程度${axisLabels[id]}` }));

export function RiskMatrix({ items, selected, onChange }: {
  items: IpdRiskRecord[];
  selected: RiskCell;
  onChange: (cell: RiskCell) => void;
}) {
  const counts = new Map<string, number>();
  for (const risk of items) {
    const key = matchesCell(risk, 'unassessed') ? 'unassessed' : `${risk.probability}/${risk.impact}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const rows = IPD_RISK_LEVELS.map((id, row) => {
    const cells: Record<string, HeatmapCell> = {};
    columns.forEach((column, index) => {
      const level = ([0, 1, 2, 3, 4] as const)[2 - row + index];
      cells[column.id] = {
        value: counts.get(`${id}/${column.id}`) ?? 0, level,
        tone: level >= 3 ? 'danger' : level === 2 ? 'warning' : 'success',
      };
    });
    return { id, label: `发生概率${axisLabels[id]}`, cells };
  });
  return <HeatmapMatrix
    title="风险矩阵"
    description={<>
      <Button type="button" size="sm" variant="ghost" aria-pressed={selected === 'unassessed'}
        onClick={() => onChange(selected === 'unassessed' ? null : 'unassessed')}>
        <StatusPill tone="warn">未评估 {counts.get('unassessed') ?? 0}</StatusPill>
      </Button>
      {selected && <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>清除矩阵筛选</Button>}
    </>}
    columns={columns}
    rows={rows}
    selectedCell={selected && selected !== 'unassessed' ? selected : undefined}
    onCellClick={({ rowId, columnId }) => onChange(selected && selected !== 'unassessed' &&
      selected.rowId === rowId && selected.columnId === columnId ? null : { rowId, columnId })}
  />;
}
