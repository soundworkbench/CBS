import * as React from 'react'
import { Lock, Pencil, Plus, Star } from 'lucide-react'
import { Button, Input } from './controls'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from './interaction'

export interface SavedView<T> {
  id: string
  label: string
  value: T
  count?: number
  locked?: boolean
  isDefault?: boolean
}

export interface SavedViewsBarProps<T> {
  presets: readonly [SavedView<T>, ...SavedView<T>[]]
  /** Immutable filter snapshot. Display mode stays with the caller. */
  currentValue: T
  activeId?: string
  onChange(view: SavedView<T>): void
  getCount?(value: T): number
  actions?: React.ReactNode
  density?: 'comfortable' | 'compact'
  label?: string
  saveLabel?: string
  /** Control the user's own views to persist them. Omit to keep them for this session only. */
  customViews?: readonly SavedView<T>[]
  onCustomViewsChange?(views: SavedView<T>[]): void
  /** Whether `currentValue` has moved away from the active view. Marks it and offers what to do next. */
  modified?: boolean
  onDiscard?(): void
  /** Views can be opened, but not saved, changed or removed. */
  readOnly?: boolean
}

function ViewEditor({ view, saveLabel, taken, onSave, onDelete }: {
  view?: { label: string }
  saveLabel?: string
  taken(name: string): boolean
  onSave(name: string): void
  onDelete?(): void
}) {
  const [open, setOpen] = React.useState(false)
  const [name, setName] = React.useState('')
  const [confirm, setConfirm] = React.useState(false)
  const input = React.useRef<HTMLInputElement>(null)
  const title = view ? '管理视图' : saveLabel
  const duplicate = taken(name.trim())

  return <Popover open={open} onOpenChange={next => {
    setName(view?.label ?? '')
    setConfirm(false)
    setOpen(next)
  }}>
    <PopoverTrigger asChild>
      {view ? <Button size="icon-sm" variant="ghost" aria-label={title + ' ' + view.label}>
        <Pencil size={14} aria-hidden />
      </Button> : <Button size="sm" variant="ghost"><Plus size={15} aria-hidden />{title}</Button>}
    </PopoverTrigger>
    <PopoverContent align="end" aria-label={title} className="sw-rc-view-editor"
      onOpenAutoFocus={event => { event.preventDefault(); input.current?.focus(); input.current?.select() }}>
      {confirm ? <>
        <strong>删除视图“{view?.label}”？</strong>
        <div>
          <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>取消</Button>
          <Button size="sm" variant="destructive" onClick={onDelete}>确认删除</Button>
        </div>
      </> : <form onSubmit={event => {
        event.preventDefault()
        if (!name.trim() || duplicate) return
        onSave(name.trim())
        setOpen(false)
      }}>
        <label>视图名称
          <Input ref={input} name="viewName" autoComplete="off" placeholder="如本月待签…"
            maxLength={40} value={name} onChange={event => setName(event.target.value)} aria-invalid={duplicate} />
        </label>
        {duplicate && <span role="alert">名称已使用，请换一个名称</span>}
        <div>
          {view && <Button size="sm" variant="ghost" className="sw-rc-remove-view"
            onClick={() => setConfirm(true)}>删除视图</Button>}
          <PopoverClose asChild><Button size="sm" variant="ghost">取消</Button></PopoverClose>
          <Button type="submit" size="sm" disabled={!name.trim() || duplicate}>{view ? '重命名' : '保存'}</Button>
        </div>
      </form>}
    </PopoverContent>
  </Popover>
}

export function SavedViewsBar<T>({
  presets, currentValue, activeId, onChange, getCount, actions, density, label = '保存的视图',
  saveLabel = '保存当前视图', customViews, onCustomViewsChange, modified = false, onDiscard, readOnly = false,
}: SavedViewsBarProps<T>) {
  const [localViews, setLocalViews] = React.useState<readonly SavedView<T>[]>([])
  const custom = customViews ?? localViews
  const [localId, setLocalId] = React.useState<string>()
  const prefix = React.useId()
  const serial = React.useRef(0)
  const strip = React.useRef<HTMLDivElement>(null)
  const views = [...presets, ...custom]
  const fallback = presets.find(view => view.isDefault) ?? presets[0]
  const active = views.find(view => view.id === (activeId ?? localId)) ?? fallback
  const editable = !readOnly && !active.locked && custom.includes(active) ? active : undefined

  React.useEffect(() => {
    const container = strip.current
    const activeEl = container?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!container || !activeEl) return
    const cRect = container.getBoundingClientRect()
    const eRect = activeEl.getBoundingClientRect()
    if (cRect.width <= 0) return
    if (eRect.left < cRect.left) {
      container.scrollLeft = Math.max(0, container.scrollLeft + (eRect.left - cRect.left))
    } else if (eRect.right > cRect.right) {
      const delta = eRect.width > cRect.width ? eRect.left - cRect.left : eRect.right - cRect.right
      container.scrollLeft = Math.max(0, container.scrollLeft + delta)
    }
  }, [active.id])

  function setCustom(next: SavedView<T>[]) {
    if (!customViews) setLocalViews(next)
    onCustomViewsChange?.(next)
  }

  function nextId() {
    let id: string
    // Persisted views can carry ids from an earlier session.
    do id = prefix + '-' + ++serial.current
    while (views.some(view => view.id === id))
    return id
  }

  function select(view: SavedView<T>) {
    setLocalId(view.id)
    onChange(view)
  }

  function navigate(event: React.KeyboardEvent, index: number) {
    const last = views.length - 1
    const next = { ArrowLeft: index ? index - 1 : last, ArrowRight: index === last ? 0 : index + 1,
      Home: 0, End: last }[event.key]
    if (next == null) return
    event.preventDefault()
    strip.current?.querySelectorAll('button')[next]?.focus()
    select(views[next]!)
  }

  return <div className="sw-rc-views" data-slot="saved-views-bar" data-density={density}>
    <div className="sw-rc-view-strip" role="group" aria-label={label} ref={strip}>
      {views.map((view, index) => {
        const count = getCount?.(view.value) ?? view.count
        return <button key={view.id} type="button" aria-pressed={active === view}
          tabIndex={active === view ? 0 : -1} onKeyDown={event => navigate(event, index)}
          onClick={() => select(view)}>
          {view.isDefault && <Star size={13} role="img" aria-label="默认" />}
          {view.locked && <Lock size={13} role="img" aria-label="锁定" />}
          <span title={view.label}>{view.label}</span>
          {modified && active === view && <span className="sw-rc-view-modified" role="img" aria-label="已修改" title="已修改" />}
          {count != null && <span className="sw-rc-view-count">{count}</span>}
        </button>
      })}
    </div>
    <div className="sw-rc-view-tools">
      {modified && onDiscard && <Button size="sm" variant="ghost" onClick={() => {
        onDiscard()
        strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
      }}>放弃更改</Button>}
      {modified && editable && <Button size="sm" variant="ghost" onClick={() => {
        setCustom(custom.map(view => view === editable ? { ...view, value: currentValue } : view))
        strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
      }}>更新视图</Button>}
      {editable && <ViewEditor key={editable.id} view={editable}
        taken={name => views.some(view => view !== editable && view.label === name)}
        onSave={name => setCustom(custom.map(view => view === editable ? { ...view, label: name } : view))}
        onDelete={() => {
          setCustom(custom.filter(view => view !== editable))
          select(fallback)
          strip.current?.querySelectorAll('button')[views.indexOf(fallback)]?.focus()
        }} />}
      {!readOnly && <ViewEditor saveLabel={modified ? '另存' : saveLabel} taken={name => views.some(view => view.label === name)} onSave={name => {
        const view = { id: nextId(), label: name, value: currentValue }
        setCustom([...custom, view])
        select(view)
      }} />}
    </div>
    {actions && <div className="sw-rc-view-actions">{actions}</div>}
  </div>
}
