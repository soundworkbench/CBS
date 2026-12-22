import * as React from 'react'
import { Check, ChevronDown, Lock, SlidersHorizontal, type LucideIcon } from 'lucide-react'
import { Button, Input } from './controls'
import { Popover, PopoverContent, PopoverTrigger } from './interaction'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { cn } from './utils'

function useMenuState(disabled?: boolean) {
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])
  return { open: open && !disabled, onOpenChange: setOpen }
}

export interface WorkbenchFacetedFilterProps {
  title: string
  options: ReadonlyArray<{ value: string; label: string; count?: number; icon?: LucideIcon | React.ReactElement }>
  value: readonly string[]
  onChange: (next: string[]) => void
  searchable?: boolean
  searchPlaceholder?: string
  emptyLabel?: string
  clearLabel?: string
  disabled?: boolean
  className?: string
}

/**
 * Option list shared by every facet popover. `aria-checked` reports the choice, while the
 * highlight only follows `aria-activedescendant`, so that moving it never sounds like choosing.
 */
export function FacetOptions({
  title, options, value, onChange, searchable = options.length > 6,
  searchPlaceholder = '搜索…', emptyLabel = '没有匹配项', clearLabel = '清空已选',
}: Omit<WorkbenchFacetedFilterProps, 'disabled' | 'className'>) {
  const id = React.useId()
  const list = React.useRef<HTMLDivElement>(null)
  const [query, setQuery] = React.useState('')
  const [active, setActive] = React.useState<string>()
  const term = query.trim().toLowerCase()
  const shown = term ? options.filter(option => option.label.toLowerCase().includes(term)) : options
  const index = Math.max(0, shown.findIndex(option => option.value === active))
  const current = shown[index]

  function toggle(key: string) {
    setActive(key)
    onChange(value.includes(key) ? value.filter(item => item !== key) : [...value, key])
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey || !current) return
    const last = shown.length - 1
    // Home, End and Space keep their meaning inside the search field.
    const target = { ArrowDown: index === last ? 0 : index + 1, ArrowUp: index ? index - 1 : last,
      ...(!searchable && { Home: 0, End: last }) }[event.key]
    if (target != null) {
      setActive(shown[target]!.value)
      list.current?.children[target]?.scrollIntoView?.({ block: 'nearest' })
    } else if (event.key === 'Enter' || (event.key === ' ' && !searchable)) toggle(current.value)
    else return
    event.preventDefault()
  }

  const focusTarget = {
    onKeyDown, 'aria-controls': id, 'aria-activedescendant': current && `${id}-${options.indexOf(current)}`,
  }
  return <>
    {searchable && <Input {...focusTarget} type="text" role="combobox" aria-expanded aria-autocomplete="list" autoComplete="off"
      spellCheck={false} placeholder={searchPlaceholder} aria-label={searchPlaceholder} value={query}
      onChange={event => { setQuery(event.target.value); setActive(undefined) }} />}
    <div ref={list} id={id} role="listbox" aria-multiselectable aria-label={title} className="sw-facet-options"
      {...(!searchable && { ...focusTarget, 'aria-controls': undefined, tabIndex: 0 })}>
      {shown.map(option => {
        const { value: key, label, count, icon: Icon } = option
        const checked = value.includes(key)
        return <div key={key} id={`${id}-${options.indexOf(option)}`} role="option" aria-checked={checked}
          data-active={option === current || undefined} className="sw-facet-option"
          onPointerMove={() => { if (active !== key) setActive(key) }} onClick={() => toggle(key)}>
          <span className="sw-facet-check" aria-hidden>{checked && <Check size={13} />}</span>
          {Icon && ('props' in Icon ? Icon : <Icon size={15} aria-hidden />)}
          {label}
          {count != null && <span className="sw-facet-count">{count}</span>}
        </div>
      })}
    </div>
    {!shown.length && <div className="sw-facet-empty" role="status">{emptyLabel}</div>}
    {value.length > 0 && <div className="sw-facet-clear">
      <Button size="sm" variant="ghost" onClick={() => onChange([])}>{clearLabel}</Button>
    </div>}
  </>
}

export function WorkbenchFacetedFilter({ disabled, className, ...facet }: WorkbenchFacetedFilterProps) {
  const { title, options, value } = facet
  const menu = useMenuState(disabled)
  const selectedItems = [...new Set(value)]
  const labelFor = (key: string) => options.find(item => item.value === key)?.label ?? key
  return <Popover {...menu}>
    <PopoverTrigger asChild>
      <Button size="sm" variant="outline" disabled={disabled} data-active={selectedItems.length > 0}
        className={cn('sw-facet-trigger', className)}>
        {title}
        {selectedItems.length > 0 && <>
          <span className="sw-facet-sep" aria-hidden />
          {selectedItems.length > 2
            ? <span className="sw-facet-pill">{`已选 ${selectedItems.length} 项`}</span>
            : selectedItems.map(key => <span key={key} className="sw-facet-pill">{labelFor(key)}</span>)}
        </>}
        <ChevronDown size={14} className="sw-facet-chevron" aria-hidden />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" aria-label={title} className="sw-combobox sw-facet-menu">
      <FacetOptions {...facet} />
    </PopoverContent>
  </Popover>
}

export interface WorkbenchColumnToggleProps {
  label?: string
  columns: ReadonlyArray<{ key: string; label: string; locked?: boolean }>
  visibility: Record<string, boolean>
  onChange: (next: Record<string, boolean>) => void
  presets?: ReadonlyArray<{ id: string; label: string; visibility: Record<string, boolean> }>
  align?: 'start' | 'center' | 'end'
  disabled?: boolean
  className?: string
}

export function WorkbenchColumnToggle({
  label = '显示列', columns, visibility, onChange, presets = [], align = 'end', disabled, className,
}: WorkbenchColumnToggleProps) {
  const menu = useMenuState(disabled)
  function apply(next: Record<string, boolean>) {
    const result = { ...next }
    for (const column of columns) {
      if (column.locked) result[column.key] = true
    }
    onChange(result)
  }
  return <DropdownMenu {...menu}>
    {/* Keep the button slot, which carries the shared control styles. */}
    <DropdownMenuTrigger asChild data-slot="button">
      <Button variant="outline" size="sm" disabled={disabled} className={className}>
        <SlidersHorizontal size={15} aria-hidden />{label}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent aria-label={label} align={align} className="sw-column-menu">
      {presets.map(preset => <DropdownMenuItem key={preset.id} onSelect={() => apply(preset.visibility)}>
        {preset.label}
      </DropdownMenuItem>)}
      {presets.length > 0 && columns.length > 0 && <DropdownMenuSeparator />}
      {columns.map(({ key, label, locked }) => <DropdownMenuCheckboxItem key={key}
        checked={locked || visibility[key] !== false} disabled={locked}
        onSelect={event => event.preventDefault()}
        onCheckedChange={checked => apply({ ...visibility, [key]: checked })}>
        <span className="sw-menu-label">{label}</span>
        {locked && <Lock size={13} aria-hidden />}
      </DropdownMenuCheckboxItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
}
