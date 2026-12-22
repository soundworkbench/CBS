import * as React from 'react'
import { Check, ChevronDown, Lock, SlidersHorizontal, type LucideIcon } from 'lucide-react'
import { Button } from './controls'
import { Popover, PopoverContent, PopoverTrigger } from './interaction'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from './ui/command'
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

/** Option list shared by every facet popover. */
export function FacetOptions({
  title, options, value, onChange, searchable = options.length > 6,
  searchPlaceholder = '搜索…', emptyLabel = '没有匹配项', clearLabel = '清空已选',
}: Omit<WorkbenchFacetedFilterProps, 'disabled' | 'className'>) {
  return <>
    <Command label={title} loop tabIndex={searchable ? -1 : 0}>
      {searchable && <CommandInput data-slot="input" placeholder={searchPlaceholder} aria-label={searchPlaceholder} />}
      <CommandList label={title}>
        <CommandEmpty>{emptyLabel}</CommandEmpty>
        {options.map(({ value: key, label, count, icon: Icon }) => {
          const checked = value.includes(key)
          return <CommandItem key={key} value={':' + key} keywords={[label]} aria-checked={checked}
            onSelect={() => onChange(checked ? value.filter(item => item !== key) : [...value, key])}>
            <span className="sw-facet-check" aria-hidden>{checked && <Check size={13} />}</span>
            {Icon && ('props' in Icon ? Icon : <Icon size={15} aria-hidden />)}
            {label}
            {count != null && <span className="sw-facet-count">{count}</span>}
          </CommandItem>
        })}
      </CommandList>
    </Command>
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
