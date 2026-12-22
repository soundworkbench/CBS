import * as React from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { Button, Input, Label, Switch } from './controls'
import { EmptyState } from './feedback'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table'
import { useDraftSubmission, type DraftSubmission } from './use-draft-submission'

export interface QuoteLine {
  id: string
  name: string
  specification?: string
  quantity: number
  /** Tax-exclusive price in yuan. */
  unitPrice: number
  /** Percentage deducted from the line, e.g. 10 deducts 10%. */
  discountRate?: number
}

export interface QuoteLineEditorProps {
  title?: string
  /** Initial draft. Use a different React key when opening another quote. */
  initialLines?: readonly QuoteLine[]
  /** Percentage applied once to the sum of rounded line amounts. */
  taxRate?: number
  defaultIncludeTax?: boolean
  readOnly?: boolean
  onSave?: (lines: QuoteLine[]) => DraftSubmission | boolean
}

const columns = [
  ['name', '品名'], ['specification', '规格'], ['quantity', '数量'],
  ['unitPrice', '未税单价'], ['discountRate', '折扣率 (%)'],
] as const
type Field = typeof columns[number][0]
type Draft = Record<Field | 'id', string>

function toDraft(line: QuoteLine): Draft {
  return {
    id: line.id, name: line.name, specification: line.specification ?? '',
    quantity: String(line.quantity), unitPrice: String(line.unitPrice), discountRate: String(line.discountRate ?? 0),
  }
}

// Work with decimal fractions to round half cents consistently (e.g. 3 × 0.05 less 10%).
function decimal(value: number) {
  const [mantissa, exponent = '0'] = String(value).split('e')
  const [whole, fraction = ''] = mantissa!.split('.')
  const places = fraction.length - Number(exponent)
  return {
    units: BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, -places)),
    scale: 10n ** BigInt(Math.max(0, places)),
  }
}

function round(numerator: bigint, denominator: bigint) {
  return (numerator + denominator / 2n) / denominator
}

function amount(cents: bigint) {
  return (cents / 100n).toLocaleString('zh-CN') + '.' + String(cents % 100n).padStart(2, '0')
}

function evaluate(draft: Draft) {
  const quantity = Number(draft.quantity)
  const price = Number(draft.unitPrice)
  const discount = Number(draft.discountRate)
  const errors: Partial<Record<Field, string>> = {}
  if (!draft.name.trim()) errors.name = '请输入品名'
  if (!Number.isFinite(quantity) || quantity <= 0) errors.quantity = '数量须大于 0'
  if (!draft.unitPrice || !Number.isFinite(price) || price < 0) errors.unitPrice = '单价须大于或等于 0'
  if (!draft.discountRate || !Number.isFinite(discount) || discount < 0 || discount > 100) {
    errors.discountRate = '折扣率须在 0 至 100 之间'
  }
  const line: QuoteLine = { ...draft, quantity, unitPrice: price, discountRate: discount }
  if (errors.quantity || errors.unitPrice || errors.discountRate) return { line, errors, cents: null }
  const q = decimal(quantity)
  const p = decimal(price)
  const d = decimal(discount)
  // Converting yuan to cents cancels the percentage divisor.
  const cents = round(q.units * p.units * (100n * d.scale - d.units), q.scale * p.scale * d.scale)
  return { line, errors, cents }
}

export function QuoteLineEditor({
  title = '报价明细', initialLines = [], taxRate = 0, defaultIncludeTax = true, readOnly, onSave,
}: QuoteLineEditorProps) {
  const id = React.useId()
  const sequence = React.useRef(0)
  const saveButton = React.useRef<HTMLButtonElement>(null)
  const submission = useDraftSubmission(saveButton)
  const [rows, setRows] = React.useState(() => initialLines.map(toDraft))
  const [removed, setRemoved] = React.useState<{ row: Draft; index: number }>()
  const [includeTax, setIncludeTax] = React.useState(defaultIncludeTax)
  const [saved, setSaved] = React.useState(false)
  const results = rows.map(evaluate)
  const validRate = Number.isFinite(taxRate) && taxRate >= 0
  const valid = validRate && results.every(result => !Object.keys(result.errors).length)
  const subtotal = results.reduce((sum, result) => sum + (result.cents ?? 0n), 0n)
  const rate = decimal(validRate ? taxRate : 0)
  const tax = round(subtotal * rate.units, 100n * rate.scale)
  const taxed = includeTax && taxRate > 0
  const display = (value: bigint) => results.some(result => result.cents === null) || !validRate ? '—' : amount(value)

  function update(next: Draft[]) {
    submission.reset()
    setSaved(false)
    setRows(next)
  }

  function add() {
    let key: string
    do { key = 'line-' + ++sequence.current } while (rows.some(row => row.id === key) || removed?.row.id === key)
    update([...rows, toDraft({ id: key, name: '', quantity: 1, unitPrice: 0 })])
  }

  function move(index: number, offset: number) {
    const next = [...rows]
    next.splice(index + offset, 0, ...next.splice(index, 1))
    update(next)
  }

  function save() {
    if (!onSave || !valid || submission.pending) return
    submission.submit(() => onSave(results.map(result => result.line)), () => {
      setSaved(true)
      setRemoved(undefined)
    })
  }

  return <section className="sw-rc-quote" data-slot="quote-line-editor" aria-label={title} aria-busy={submission.pending}>
    <header>
      <h3>{title}</h3>
      <span>{rows.length} 项 · 元</span>
      {validRate && taxRate > 0 && <Label>
        <Switch checked={includeTax} onCheckedChange={setIncludeTax} />含税总计
      </Label>}
    </header>
    {rows.length === 0 ? <EmptyState title="暂无报价明细" /> : <Table aria-label={title}>
      <TableHeader><TableRow>
        {columns.map(([key, label], i) => <TableHead key={key} scope="col" align={i < 2 ? 'left' : 'right'}>
          {label}
        </TableHead>)}
        <TableHead scope="col" align="right">未税小计</TableHead>
        {!readOnly && <TableHead scope="col" align="center">操作</TableHead>}
      </TableRow></TableHeader>
      <TableBody>{rows.map((row, index) => {
        const { errors, cents } = results[index]!
        const prefix = '第 ' + (index + 1) + ' 行'
        return <TableRow key={row.id}>
          {columns.map(([field, label], i) => {
            const numeric = i >= 2
            const error = errors[field]
            const errorId = id + '-' + index + '-' + field
            return <TableCell key={field} align={numeric ? 'right' : 'left'}>
              {readOnly ? row[field] || '—' : <Input name={field + '-' + index} autoComplete="off"
                type={numeric ? 'number' : 'text'} step={numeric ? 'any' : undefined}
                inputMode={numeric ? 'decimal' : undefined} aria-label={prefix + label}
                aria-invalid={!!error} aria-describedby={error ? errorId : undefined}
                readOnly={submission.pending} value={row[field]} onChange={event => {
                  const value = event.currentTarget.value
                  update(rows.map(item => item === row ? { ...item, [field]: value } : item))
                }} />}
              {error && <span id={errorId} role="alert">{error}</span>}
            </TableCell>
          })}
          <TableCell align="right">{cents === null ? '—' : amount(cents)}</TableCell>
          {!readOnly && <TableCell align="center"><div className="sw-rc-quote-actions">
            <Button variant="ghost" size="icon-sm" aria-label={'上移' + prefix}
              disabled={submission.pending || index === 0} onClick={() => move(index, -1)}><ArrowUp size={15} aria-hidden /></Button>
            <Button variant="ghost" size="icon-sm" aria-label={'下移' + prefix}
              disabled={submission.pending || index === rows.length - 1} onClick={() => move(index, 1)}><ArrowDown size={15} aria-hidden /></Button>
            <Button variant="ghost" size="icon-sm" aria-label={'删除' + prefix} disabled={submission.pending}
              onClick={() => {
                setRemoved({ row, index })
                update(rows.filter(item => item !== row))
              }}><Trash2 size={15} aria-hidden /></Button>
          </div></TableCell>}
        </TableRow>
      })}</TableBody>
    </Table>}
    <footer>
      {!readOnly && <div className="sw-rc-quote-actions">
        <Button variant="outline" size="sm" onClick={add} disabled={submission.pending}><Plus size={15} aria-hidden />新增明细</Button>
        {removed && <Button variant="ghost" size="sm" disabled={submission.pending} onClick={() => {
          const next = [...rows]
          next.splice(removed.index, 0, removed.row)
          update(next)
          setRemoved(undefined)
        }}>撤销删除</Button>}
      </div>}
      <dl aria-live="polite" aria-atomic="true">
        <div><dt>小计合计</dt><dd>{display(subtotal)}</dd></div>
        {taxRate > 0 && <div><dt>税额 ({taxRate}%)</dt><dd>{display(tax)}</dd></div>}
        <div><dt>{taxed ? '含税' : '未税'}总计</dt><dd>¥ {display(taxed ? subtotal + tax : subtotal)}</dd></div>
      </dl>
      {!readOnly && onSave && <Button size="sm" ref={saveButton} disabled={!valid || submission.pending} onClick={save}>
        {submission.pending ? '保存中…' : '保存报价'}
      </Button>}
    </footer>
    {!validRate && <div role="alert">请设置有效的非负税率</div>}
    {submission.failed && <div role="alert">保存失败，已保留全部明细，请重试</div>}
    {saved && <div role="status">报价已保存</div>}
  </section>
}
