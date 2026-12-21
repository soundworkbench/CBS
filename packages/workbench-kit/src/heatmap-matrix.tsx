import * as React from 'react'
import { EmptyState } from './feedback'
import { DataCard } from './layout'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table'

export interface HeatmapCell {
  value: number | string
  display?: string
  level: 0 | 1 | 2 | 3 | 4
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger'
  note?: string
}

export interface HeatmapColumn {
  id: string
  label: string
  subtitle?: string
}

export interface HeatmapRow extends HeatmapColumn {
  group?: string
  cells: Record<string, HeatmapCell>
}

export interface HeatmapCellContext {
  rowId: string
  columnId: string
  cell: HeatmapCell
}

export interface HeatmapMatrixProps {
  title?: string
  description?: React.ReactNode
  columns: readonly HeatmapColumn[]
  rows: readonly HeatmapRow[]
  legend?: readonly (Pick<HeatmapCell, 'level' | 'tone'> & { label: string })[]
  selectedCell?: { rowId: string; columnId: string }
  onCellClick?: (ctx: HeatmapCellContext) => void
}

export function HeatmapMatrix({
  title, description, columns, rows, legend, selectedCell, onCellClick,
}: HeatmapMatrixProps) {
  const empty = !columns.length || !rows.length
  return (
    <DataCard
      className="sw-rc-heatmap"
      data-slot="heatmap-matrix"
      title={title || description ? <>
        {title && <h2>{title}</h2>}
        {description && <div className="sw-rc-heatmap-description">{description}</div>}
      </> : undefined}
      actions={!empty && legend?.length ? (
        <ul className="sw-rc-heatmap-legend" aria-label="图例">
          {legend.map(({ level, tone, label }) => (
            <li key={label}>
              <span aria-hidden="true" className="sw-rc-heatmap-color" data-level={level} data-tone={tone} />
              {label}
            </li>
          ))}
        </ul>
      ) : undefined}
    >
      {empty ? <EmptyState title="暂无矩阵数据" /> : (
        <Table
          aria-label={title || '热力矩阵'}
          style={{ minWidth: `calc(var(--sw-heatmap-axis) + ${columns.length * 7.5}rem)` }}
        >
          <TableHeader>
            <TableRow>
              <TableHead aria-hidden="true" />
              {columns.map(column => (
                <TableHead key={column.id} scope="col">
                  {column.label}
                  {column.subtitle && <small>{column.subtitle}</small>}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(row => (
              <TableRow key={row.id}>
                <TableHead scope="row">
                  {row.group && <small>{row.group}</small>}
                  {row.label}
                  {row.subtitle && <small>{row.subtitle}</small>}
                </TableHead>
                {columns.map(column => {
                  const cell = Object.prototype.hasOwnProperty.call(row.cells, column.id) ? row.cells[column.id] : undefined
                  if (!cell) return <TableCell key={column.id} aria-label="暂无数据">—</TableCell>

                  const selected = selectedCell?.rowId === row.id && selectedCell.columnId === column.id
                  const value = cell.display ?? cell.value
                  const attributes = {
                    className: 'sw-rc-heatmap-color sw-rc-heatmap-value',
                    'data-level': cell.level,
                    'data-tone': cell.tone,
                    'data-selected': selected || undefined,
                    title: cell.note,
                  }
                  return (
                    <TableCell key={column.id}>
                      {onCellClick ? (
                        <button
                          {...attributes}
                          type="button"
                          aria-label={`${row.label}，${column.label}，${value}`}
                          aria-pressed={selectedCell ? selected : undefined}
                          onClick={() => onCellClick({ rowId: row.id, columnId: column.id, cell })}
                        >{value}</button>
                      ) : <span {...attributes}>{value}</span>}
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </DataCard>
  )
}
