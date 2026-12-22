import * as React from 'react'
import { Check, Minus } from 'lucide-react'
import { Badge, Switch } from './controls'
import { EmptyState } from './feedback'
import { DataCard } from './layout'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table'

export interface ComparisonMatrixColumn {
  id: string
  label: string
  badge?: React.ReactNode
}

export type ComparisonMatrixValue = number | string | boolean | null

/** Compare the underlying value even when a cell uses a custom presentation. */
export type ComparisonMatrixCell = ComparisonMatrixValue | {
  value: ComparisonMatrixValue
  display: React.ReactNode
  align?: 'left' | 'center' | 'right'
}

export interface ComparisonMatrixRow {
  id: string
  label: string
  group?: string
  align?: 'left' | 'center' | 'right'
  cells: Readonly<Record<string, ComparisonMatrixCell>>
}

export interface ComparisonMatrixProps {
  title?: string
  columns: readonly ComparisonMatrixColumn[]
  rows: readonly ComparisonMatrixRow[]
  /** Compares every column with this one and marks just the cells that differ from it. */
  baselineId?: string
  onDifferencesOnlyChange?: (checked: boolean) => void
}

function readCell(row: ComparisonMatrixRow, id: string) {
  const cell = Object.hasOwn(row.cells, id) ? row.cells[id] : null
  if (cell != null && typeof cell === 'object') return cell
  return { value: cell ?? null, display: cell, align: row.align }
}

function displayCell(content: React.ReactNode) {
  if (content === true) return <Check size={17} role="img" aria-label="支持" />
  if (content === false) return <Minus size={15} role="img" aria-label="不支持" />
  return content ?? <span aria-label="暂无数据">—</span>
}

export function ComparisonMatrix({
  title = '参数对比', columns, rows, baselineId, onDifferencesOnlyChange,
}: ComparisonMatrixProps) {
  const [wantsDiff, setOnlyDiff] = React.useState(false)
  const hint = React.useId()
  // One column has nothing to differ from.
  const comparable = columns.length > 1
  const onlyDiff = wantsDiff && comparable
  const baseline = comparable ? columns.find(column => column.id === baselineId) : undefined
  const table = React.useRef<HTMLTableElement>(null)
  const groups: { id: string; name?: string; entries: React.ReactElement[] }[] = []
  let differences = 0
  for (const row of rows) {
    const cells = columns.map(({ id }) => ({ id, ...readCell(row, id) }))
    const reference = cells.find(cell => cell.id === baseline?.id) ?? cells[0]
    const different = cells.some(cell => cell.value !== reference?.value)
    if (different) differences++
    if (onlyDiff && !different) continue

    let group = groups.at(-1)
    if (!group || group.name !== row.group) {
      group = { id: row.id, name: row.group, entries: [] }
      groups.push(group)
    }
    group.entries.push(
      <TableRow key={row.id} data-different={different || undefined}>
        <TableHead scope="row">{row.label}</TableHead>
        {cells.map(cell => (
          <TableCell key={cell.id} align={cell.align ?? row.align}
            {...(baseline && cell.value !== reference?.value && {
              'data-different': true, 'aria-description': `与${baseline.label}不同`,
            })}>
            {displayCell(cell.display)}
          </TableCell>
        ))}
      </TableRow>,
    )
  }

  // Mixed columns keep the heading at the start. A shared alignment also applies to the heading.
  const headingAlign = (id: string) => {
    const [first, ...others] = new Set(rows.map(row => readCell(row, id).align ?? row.align))
    return others.length ? undefined : first
  }

  const showTable = columns.length > 0 && groups.length > 0
  React.useEffect(() => {
    const element = table.current
    const frame = element?.parentElement
    if (!element || !frame) return
    const updateEdges = () => {
      const offset = Math.abs(frame.scrollLeft)
      frame.toggleAttribute('data-before', offset > 1)
      frame.toggleAttribute('data-after', frame.scrollWidth - frame.clientWidth - offset > 1)
    }
    updateEdges()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateEdges)
    observer?.observe(frame)
    observer?.observe(element)
    frame.addEventListener('scroll', updateEdges)
    return () => {
      observer?.disconnect()
      frame.removeEventListener('scroll', updateEdges)
    }
  }, [showTable])

  return <DataCard className="sw-rc-compare" data-slot="comparison-matrix"
    title={<h2>{title}</h2>}
    actions={columns.length && rows.length ? <>
      <span id={hint} className="sw-rc-compare-count">{comparable
        ? `${rows.length} 项中有 ${differences} 项差异` : '再加入一个方案即可对比差异'}</span>
      <label><Switch checked={onlyDiff} disabled={!comparable} aria-describedby={hint} onCheckedChange={checked => {
        setOnlyDiff(checked)
        onDifferencesOnlyChange?.(checked)
      }} />仅看差异项</label>
    </> : null}>
    {!showTable ? <EmptyState title={columns.length && rows.length ? '各项参数均相同' : '暂无对比数据'} /> :
      <Table ref={table} aria-label={title} data-baseline={baseline ? true : undefined}
        style={{ minWidth: `calc(var(--sw-compare-axis) + ${columns.length * 9}rem)` }}>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">指标</TableHead>
            {columns.map(column => <TableHead scope="col" key={column.id} align={headingAlign(column.id)}>
              {column.badge || column === baseline
                ? <div className="sw-rc-compare-label">{column.label}{column.badge ?? <Badge variant="secondary">基准</Badge>}</div>
                : column.label}
            </TableHead>)}
          </TableRow>
        </TableHeader>
        {groups.map(({ id, name, entries }) => <TableBody key={id}>
          {name && <TableRow>
            <TableHead scope="rowgroup" colSpan={columns.length + 1}><span>{name}</span></TableHead>
          </TableRow>}
          {entries}
        </TableBody>)}
      </Table>}
  </DataCard>
}
