import * as React from 'react'
import { Check } from 'lucide-react'
import { Input } from './controls'
import { EmptyState } from './feedback'
import { CellEmpty, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table'
import { useDraftSubmission, type DraftSubmission } from './use-draft-submission'

export interface InlineEditableColumn {
  key: string
  label: string
  align?: 'left' | 'right' | 'center'
  editable?: boolean
  inputType?: 'text' | 'number' | 'select'
  options?: readonly { value: string; label?: string }[]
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
  /** Number inputs commit finite numbers. Reject or resolve false to retain the draft. */
  onCommitCell?: (rowId: string, colKey: string, nextValue: string | number) => DraftSubmission
  isCellEditable?: (row: InlineEditableRow, column: InlineEditableColumn) => boolean
  renderRowActions?: (row: InlineEditableRow) => React.ReactNode
  rowActionsLabel?: string
  readOnly?: boolean
  'aria-label'?: string
}

function alignment(column: InlineEditableColumn) {
  return column.inputType === 'number' ? 'right' : column.align ?? 'left'
}

function displayValue(column: InlineEditableColumn, value: string) {
  if (column.inputType === 'select' && column.options) {
    const matched = column.options.find(option => option.value === value)
    if (matched) return matched.label ?? matched.value
  }
  return value
}

function EditableCell({ rowId, column, value, onCommit }: {
  rowId: string
  column: InlineEditableColumn
  value: string
  onCommit: NonNullable<InlineEditableTableProps['onCommitCell']>
}) {
  const [draft, setDraft] = React.useState<string | null>(null)
  const [validation, setValidation] = React.useState<string | null>(null)
  const editor = React.useRef<HTMLElement | null>(null)
  const submission = useDraftSubmission(editor)
  const error = validation || (submission.failed ? '保存失败，请重试' : null)
  const [change, setChange] = React.useState<{ original: string; submitted: string }>()
  const returnFocus = React.useRef(false)
  const errorId = React.useId()
  const numeric = column.inputType === 'number'
  const select = column.inputType === 'select'
  const options = column.options ?? []
  const display = displayValue(column, value)
  const label = [rowId, column.label, column.unit].filter(Boolean).join(' ')
  const modified = change && change.submitted === value && change.original !== value

  function close(restoreFocus: boolean) {
    submission.reset()
    returnFocus.current = restoreFocus
    setDraft(null)
    setValidation(null)
  }

  function handleKey(event: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>) {
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') return close(true)
    save()
  }

  function save(override?: string) {
    if (submission.pending) return
    const raw = override ?? draft
    if (raw === null) return
    const next = numeric ? Number(raw) : raw
    const message = column.validate?.(raw) ||
      (numeric && (!raw.trim() || !Number.isFinite(next)) ? '请输入有效数字' : null)
    if (message) {
      setValidation(message)
      return
    }
    if (String(next) === value) return close(true)
    submission.submit(() => onCommit(rowId, column.key, next), () => {
      setChange({ original: modified ? change.original : value, submitted: String(next) })
      close(true)
    })
  }

  const hasDraftOption = draft === null || options.some(option => option.value === draft)

  return (
    <TableCell align={alignment(column)} data-editable data-modified={modified || undefined}>
      {draft === null ? (
        <button type="button" aria-label={`${label}，${display || '空'}${modified ? '，已修改' : ''}`}
          ref={button => {
            if (button && returnFocus.current) {
              returnFocus.current = false
              button.focus()
            }
          }}
          onClick={() => setDraft(value)}>
          {display || '—'}
        </button>
      ) : (
        <>
          <div className="sw-rc-cell-editor" aria-busy={submission.pending}>
            {select ? (
              <select autoFocus ref={node => { editor.current = node }} data-slot="select"
                name={column.key} aria-label={label} value={draft} aria-invalid={!!error}
                aria-describedby={error ? errorId : undefined} disabled={submission.pending}
                onChange={event => {
                  const nextValue = event.currentTarget.value
                  setDraft(nextValue)
                  setValidation(null)
                  save(nextValue)
                }}
                onKeyDown={handleKey}
                onBlur={() => { if (!submission.pending && !error) close(false) }}>
                {!hasDraftOption && <option value={draft}>{draft || '—'}</option>}
                {options.map(option => (
                  <option key={option.value} value={option.value}>{option.label ?? option.value}</option>
                ))}
              </select>
            ) : (
              <Input autoFocus ref={node => { editor.current = node }} name={column.key} autoComplete="off" aria-label={label}
                type={column.inputType ?? 'text'} inputMode={numeric ? 'decimal' : undefined}
                step={numeric ? 'any' : undefined} value={draft} aria-invalid={!!error}
                aria-describedby={error ? errorId : undefined} readOnly={submission.pending}
                onFocus={event => { if (!submission.failed && !submission.pending) event.currentTarget.select() }}
                onChange={event => { setDraft(event.currentTarget.value); setValidation(null) }}
                onKeyDown={handleKey} onBlur={() => { if (!submission.pending && !error) close(false) }} />
            )}
            <button type="button" tabIndex={-1} aria-label={`保存${label}`} disabled={submission.pending}
              onMouseDown={event => event.preventDefault()} onClick={() => save()}>
              <Check size={16} aria-hidden />
            </button>
          </div>
          {submission.pending && <span role="status">保存中…</span>}
          {error && <span id={errorId} role="alert" aria-live="polite">{error}</span>}
        </>
      )}
    </TableCell>
  )
}

export function InlineEditableTable({
  columns, rows, onCommitCell, isCellEditable, renderRowActions, rowActionsLabel = '操作',
  readOnly, 'aria-label': label = '行内可编辑表格',
}: InlineEditableTableProps) {
  if (!columns.length || !rows.length) return <EmptyState title="暂无表格数据" />
  const columnCount = columns.length + (renderRowActions ? 1 : 0)
  return (
    <Table className="sw-rc-editable" data-slot="inline-editable-table" aria-label={label}
      style={{ minWidth: `${columnCount * 8}rem` }}>
      <TableHeader>
        <TableRow>
          {columns.map(column => (
            <TableHead key={column.key} scope="col" align={alignment(column)}>
              {column.label}{column.unit && <span>（{column.unit}）</span>}
            </TableHead>
          ))}
          {renderRowActions && (
            <TableHead scope="col" align="right" data-row-actions>
              {rowActionsLabel}
            </TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(row => (
          <TableRow key={row.id}>
            {columns.map(column => {
              const value = Object.hasOwn(row.values, column.key) ? String(row.values[column.key]) : ''
              const display = displayValue(column, value)
              const editable = Boolean(
                column.editable && !readOnly && onCommitCell && (isCellEditable ? isCellEditable(row, column) : true),
              )
              return editable && onCommitCell
                ? <EditableCell key={column.key} rowId={row.id} column={column} value={value} onCommit={onCommitCell} />
                : <TableCell key={column.key} align={alignment(column)} title={display || undefined}>{display || <CellEmpty />}</TableCell>
            })}
            {renderRowActions && (
              <TableCell align="right" data-row-actions>
                {renderRowActions(row)}
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
