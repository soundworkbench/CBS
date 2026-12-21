import * as React from 'react'
import { Input } from './controls'
import { EmptyState } from './feedback'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table'

export interface InlineEditableColumn {
  key: string
  label: string
  align?: 'left' | 'right' | 'center'
  editable?: boolean
  inputType?: 'text' | 'number'
  unit?: string
  validate?: (value: string) => string | null
}

export interface InlineEditableRow {
  id: string
  values: Record<string, string | number>
}

export interface InlineEditableTableProps {
  columns: readonly InlineEditableColumn[]
  rows: readonly InlineEditableRow[]
  /** Update rows with the committed value. Number inputs commit finite numbers. */
  onCommitCell?: (rowId: string, colKey: string, nextValue: string | number) => void
  readOnly?: boolean
  'aria-label'?: string
}

function alignment(column: InlineEditableColumn) {
  return column.inputType === 'number' ? 'right' : column.align ?? 'left'
}

function EditableCell({ rowId, column, value, onCommit }: {
  rowId: string
  column: InlineEditableColumn
  value: string
  onCommit: NonNullable<InlineEditableTableProps['onCommitCell']>
}) {
  const [draft, setDraft] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [change, setChange] = React.useState<{ original: string; submitted: string }>()
  const returnFocus = React.useRef(false)
  const errorId = React.useId()
  const numeric = column.inputType === 'number'
  const label = [rowId, column.label, column.unit].filter(Boolean).join(' ')
  const modified = change && change.submitted === value && change.original !== value

  function close(restoreFocus: boolean) {
    returnFocus.current = restoreFocus
    setDraft(null)
    setError(null)
  }

  function handleKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') return close(true)

    const raw = event.currentTarget.value
    const next = numeric ? Number(raw) : raw
    const message = column.validate?.(raw) ||
      (numeric && (!raw.trim() || !Number.isFinite(next)) ? '请输入有效数字' : null)
    if (message) {
      setError(message)
      return
    }
    if (String(next) !== value) {
      setChange({ original: modified ? change.original : value, submitted: String(next) })
      onCommit(rowId, column.key, next)
    }
    close(true)
  }

  return (
    <TableCell align={alignment(column)} data-editable data-modified={modified || undefined}>
      {draft === null ? (
        <button type="button" aria-label={`${label}，${value || '空'}${modified ? '，已修改' : ''}`}
          ref={button => {
            if (button && returnFocus.current) {
              returnFocus.current = false
              button.focus()
            }
          }}
          onClick={() => setDraft(value)}>
          {value || '—'}
        </button>
      ) : (
        <>
          <Input autoFocus name={column.key} autoComplete="off" aria-label={label}
            type={column.inputType ?? 'text'} inputMode={numeric ? 'decimal' : undefined}
            step={numeric ? 'any' : undefined} value={draft} aria-invalid={!!error}
            aria-describedby={error ? errorId : undefined}
            onFocus={event => event.currentTarget.select()}
            onChange={event => { setDraft(event.currentTarget.value); setError(null) }}
            onKeyDown={handleKey} onBlur={() => close(false)} />
          {error && <span id={errorId} role="alert" aria-live="polite">{error}</span>}
        </>
      )}
    </TableCell>
  )
}

export function InlineEditableTable({
  columns, rows, onCommitCell, readOnly, 'aria-label': label = '行内可编辑表格',
}: InlineEditableTableProps) {
  if (!columns.length || !rows.length) return <EmptyState title="暂无表格数据" />
  return (
    <Table className="sw-rc-editable" data-slot="inline-editable-table" aria-label={label}
      style={{ minWidth: `${columns.length * 8}rem` }}>
      <TableHeader>
        <TableRow>
          {columns.map(column => (
            <TableHead key={column.key} scope="col" align={alignment(column)}>
              {column.label}{column.unit && <span>（{column.unit}）</span>}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(row => (
          <TableRow key={row.id}>
            {columns.map(column => {
              const value = Object.hasOwn(row.values, column.key) ? String(row.values[column.key]) : ''
              return column.editable && !readOnly && onCommitCell
                ? <EditableCell key={column.key} rowId={row.id} column={column} value={value} onCommit={onCommitCell} />
                : <TableCell key={column.key} align={alignment(column)}>{value || '—'}</TableCell>
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
