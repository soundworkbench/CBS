import * as React from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { Button, Input, Label, Switch } from './controls'
import { EmptyState } from './feedback'
import { ConfirmDangerDialog } from './interaction-patterns'
import { CellEmpty, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table'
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
  /** Whether a quote can be saved without lines. By default only an existing quote can, after asking. */
  allowEmpty?: boolean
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

/** Reads a decimal as an exact fraction. Null for anything else, and for lengths no price or quantity needs. */
function decimal(text: string) {
  const [, whole = '', fraction = '', exponent = '0'] = /^\+?(\d*)\.?(\d*)(?:e([+-]?\d{1,2}))?$/i.exec(text.trim()) ?? []
  if (!(whole + fraction) || (whole + fraction).length > 40) return null
  const places = fraction.length - Number(exponent)
  return {
    units: BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, -places)),
    scale: 10n ** BigInt(Math.max(0, places)),
  }
}

/** Saved lines hold numbers. Reject digits that a number would round away. */
function exact(text: string) {
  const typed = decimal(text)
  const stored = decimal(String(Number(text)))
  return typed && stored && typed.units * stored.scale === stored.units * typed.scale ? typed : null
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
  const [q, p, d] = [draft.quantity, draft.unitPrice, draft.discountRate].map(exact)
  if (!q) errors.quantity ??= '数量位数过多，无法精确保存'
  if (!p) errors.unitPrice ??= '单价位数过多，无法精确保存'
  if (!d) errors.discountRate ??= '折扣率位数过多，无法精确保存'
  const line: QuoteLine = { ...draft, quantity, unitPrice: price, discountRate: discount }
  if (!q || !p || !d || errors.quantity || errors.unitPrice || errors.discountRate) return { line, errors, cents: null }
  // Converting yuan to cents cancels the percentage divisor.
  const cents = round(q.units * p.units * (100n * d.scale - d.units), q.scale * p.scale * d.scale)
  return { line, errors, cents }
}

const fieldKey = (row: Draft, field: Field) => row.id + ' ' + field

export function QuoteLineEditor({
  title = '报价明细', initialLines = [], taxRate = 0, defaultIncludeTax = true, readOnly, allowEmpty, onSave,
}: QuoteLineEditorProps) {
  const id = React.useId()
  const sequence = React.useRef(0)
  const saveButton = React.useRef<HTMLButtonElement>(null)
  const submission = useDraftSubmission(saveButton)
  const [rows, setRows] = React.useState(() => initialLines.map(toDraft))
  const [removed, setRemoved] = React.useState<{ row: Draft; index: number }>()
  const [includeTax, setIncludeTax] = React.useState(defaultIncludeTax)
  const [saved, setSaved] = React.useState(false)
  // Judge a field once it has been left, or on saving.
  const [touched, setTouched] = React.useState<ReadonlySet<string>>(new Set())
  const [savedCount, setSavedCount] = React.useState(initialLines.length)
  const [notice, setNotice] = React.useState('')
  const [confirmEmpty, setConfirmEmpty] = React.useState(false)
  const root = React.useRef<HTMLElement>(null)
  const addButton = React.useRef<HTMLButtonElement>(null)
  /** Moves the focus once the changed rows are on the page. */
  const focusNext = React.useRef<(() => HTMLElement | null | undefined) | null>(null)
  React.useEffect(() => {
    focusNext.current?.()?.focus()
    focusNext.current = null
  })
  const control = (selector: string) => root.current?.querySelector<HTMLElement>(selector)
  const results = rows.map(evaluate)
  const validRate = Number.isFinite(taxRate) && taxRate >= 0
  const valid = validRate && results.every(result => !Object.keys(result.errors).length)
  const uncounted = results.filter(result => result.cents === null).length
  const subtotal = results.reduce((sum, result) => sum + (result.cents ?? 0n), 0n)
  const rate = decimal(String(validRate ? taxRate : 0)) ?? { units: 0n, scale: 1n }
  const tax = round(subtotal * rate.units, 100n * rate.scale)
  const taxed = includeTax && taxRate > 0
  const display = (value: bigint) => (uncounted && uncounted === rows.length) || !validRate ? '—' : amount(value)

  function update(next: Draft[]) {
    submission.reset()
    setSaved(false)
    setNotice('')
    setRows(next)
  }

  function add() {
    let key: string
    do { key = 'line-' + ++sequence.current } while (rows.some(row => row.id === key) || removed?.row.id === key)
    update([...rows, toDraft({ id: key, name: '', quantity: 1, unitPrice: 0 })])
    focusNext.current = () => control(`[name="name-${rows.length}"]`)
  }

  function remove(row: Draft, index: number) {
    setRemoved({ row, index })
    update(rows.filter(item => item !== row))
    const neighbour = Math.min(index, rows.length - 2)
    focusNext.current = () => neighbour < 0 ? addButton.current : control(`[data-remove="${neighbour}"]`)
  }

  function move(index: number, offset: number) {
    const next = [...rows]
    next.splice(index + offset, 0, ...next.splice(index, 1))
    update(next)
  }

  function submit() {
    if (!onSave || submission.pending) return
    setNotice('')
    submission.submit(() => onSave(results.map(result => result.line)), () => {
      setSaved(true)
      setSavedCount(rows.length)
      setRemoved(undefined)
    })
  }

  function save() {
    if (submission.pending || !validRate) return
    if (!valid) {
      setTouched(new Set(rows.flatMap(row => columns.map(([field]) => fieldKey(row, field)))))
      const index = results.findIndex(result => Object.keys(result.errors).length)
      const field = columns.find(([key]) => results[index]?.errors[key])?.[0]
      focusNext.current = () => control(`[name="${field}-${index}"]`)
    } else if (rows.length || (allowEmpty && !savedCount)) submit()
    else if (allowEmpty !== false && savedCount) setConfirmEmpty(true)
    else {
      setSaved(false)
      setNotice('报价至少需要一行明细')
      addButton.current?.focus()
    }
  }

  return <section ref={root} className="sw-rc-quote" data-slot="quote-line-editor" aria-label={title} aria-busy={submission.pending}>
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
            const error = readOnly || touched.has(fieldKey(row, field)) ? errors[field] : undefined
            const errorId = id + '-' + index + '-' + field
            return <TableCell key={field} align={numeric ? 'right' : 'left'} title={readOnly && row[field] || undefined}>
              {readOnly ? row[field] || <CellEmpty /> : <Input name={field + '-' + index} autoComplete="off"
                type={numeric ? 'number' : 'text'} step={numeric ? 'any' : undefined}
                inputMode={numeric ? 'decimal' : undefined} aria-label={prefix + label}
                aria-invalid={!!error} aria-describedby={error ? errorId : undefined}
                readOnly={submission.pending} value={row[field]}
                onBlur={() => setTouched(previous => new Set(previous).add(fieldKey(row, field)))}
                onKeyDown={event => {
                  // Enter on a filled last line goes on to the next one.
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing || submission.pending) return
                  event.preventDefault()
                  if (index === rows.length - 1 && row.name.trim()) add()
                }}
                onChange={event => {
                  const value = event.currentTarget.value
                  update(rows.map(item => item === row ? { ...item, [field]: value } : item))
                }} />}
              {error && <span id={errorId} role="alert">{error}</span>}
            </TableCell>
          })}
          <TableCell align="right">{cents === null ? <CellEmpty /> : amount(cents)}</TableCell>
          {!readOnly && <TableCell align="center"><div className="sw-rc-quote-actions">
            <Button variant="ghost" size="icon-sm" aria-label={'上移' + prefix}
              disabled={submission.pending || index === 0} onClick={() => move(index, -1)}><ArrowUp size={15} aria-hidden /></Button>
            <Button variant="ghost" size="icon-sm" aria-label={'下移' + prefix}
              disabled={submission.pending || index === rows.length - 1} onClick={() => move(index, 1)}><ArrowDown size={15} aria-hidden /></Button>
            <Button variant="ghost" size="icon-sm" aria-label={'删除' + prefix} disabled={submission.pending}
              data-remove={index} onClick={() => remove(row, index)}><Trash2 size={15} aria-hidden /></Button>
          </div></TableCell>}
        </TableRow>
      })}</TableBody>
    </Table>}
    <footer>
      {!readOnly && <div className="sw-rc-quote-actions">
        <Button ref={addButton} variant="outline" size="sm" onClick={add} disabled={submission.pending}><Plus size={15} aria-hidden />新增明细</Button>
        {removed && <Button variant="ghost" size="sm" disabled={submission.pending} onClick={() => {
          const next = [...rows]
          next.splice(removed.index, 0, removed.row)
          update(next)
          setRemoved(undefined)
          focusNext.current = () => control(`[name="name-${removed.index}"]`)
        }}>撤销删除</Button>}
      </div>}
      {uncounted > 0 && <span className="sw-rc-quote-uncounted">{uncounted} 行数值有误，未计入合计</span>}
      <dl aria-live="polite" aria-atomic="true">
        <div><dt>小计合计</dt><dd>{display(subtotal)}</dd></div>
        {taxRate > 0 && <div><dt>税额 ({taxRate}%)</dt><dd>{display(tax)}</dd></div>}
        <div><dt>{taxed ? '含税' : '未税'}总计</dt><dd>¥ {display(taxed ? subtotal + tax : subtotal)}</dd></div>
      </dl>
      {!readOnly && onSave && <Button size="sm" ref={saveButton} disabled={submission.pending} onClick={save}>
        {submission.pending ? '保存中…' : '保存报价'}
      </Button>}
    </footer>
    {!validRate && <div role="alert">请设置有效的非负税率</div>}
    {notice && <div role="alert">{notice}</div>}
    {submission.failed && <div role="alert">保存失败，已保留全部明细，请重试</div>}
    {saved && <div role="status">报价已保存</div>}
    <ConfirmDangerDialog open={confirmEmpty} onOpenChange={setConfirmEmpty} title="保存为空报价？"
      impactSummary={`原有的 ${savedCount} 行明细将从报价中清除。`} confirmLabel="清空并保存" cancelLabel="继续编辑"
      onConfirm={() => { setConfirmEmpty(false); submit() }} />
  </section>
}
