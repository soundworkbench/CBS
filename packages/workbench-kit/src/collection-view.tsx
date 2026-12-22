import * as React from 'react'
import {
  ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, ChevronDown, LayoutGrid, List, ListTree, Plus, Search,
  SquareKanban, X, type LucideIcon,
} from 'lucide-react'
import { WorkbenchPagination } from './content'
import { Button, Checkbox, Input } from './controls'
import { HierarchyTreeTable, type HierarchyTreeNode, type HierarchyTreeTableProps } from './hierarchy-tree-table'
import { Popover, PopoverContent, PopoverTrigger } from './interaction'
import { BulkActionBar } from './record-controls'
import {
  RecordCard, RecordCollectionView, StageKanbanBoard,
  type RecordCardProps, type RecordCollectionViewProps, type StageKanbanBoardProps,
} from './records'
import { SavedViewsBar, type SavedView } from './saved-views-bar'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table'
import { FacetOptions, WorkbenchColumnToggle, type WorkbenchFacetedFilterProps } from './table-controls'
import { Command, CommandItem, CommandList } from './ui/command'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { cn } from './utils'

/* -------------------------------------------------------------------------- */
/*  Declarations                                                              */
/* -------------------------------------------------------------------------- */

export type CollectionDisplayMode = 'list' | 'cards' | 'tree' | 'board'
export type CollectionValue = string | number | boolean | null | undefined
export type CollectionFilterOption = WorkbenchFacetedFilterProps['options'][number]
/** Selected option values by filter key. Ranges hold `[from, to]`, with an empty string for an open end. */
export type CollectionFilterValues = Readonly<Record<string, readonly string[]>>

export interface CollectionFilterDef<T = any> {
  key: string
  label: string
  /** Defaults to a multi-select. */
  type?: 'select' | 'boolean' | 'number' | 'date'
  /** Derived from the records when omitted. */
  options?: readonly CollectionFilterOption[]
  /** Keep the filter on the toolbar. The first three are pinned by default, the rest sit under “筛选”. */
  pinned?: boolean
  searchable?: boolean
  /** Reads `item[key]` when omitted. Dates must be ISO strings. */
  getValue?(item: T): CollectionValue | readonly CollectionValue[]
  /** Replaces the comparison, e.g. for a status computed from several fields. */
  matches?(item: T, selected: readonly string[]): boolean
}

export interface CollectionSort {
  key: string
  direction: 'asc' | 'desc'
}

export interface CollectionSortOption<T = any> {
  key: string
  label: string
  getValue?(item: T): CollectionValue
  /** Ascending comparison. Overrides `getValue`. */
  compare?(a: T, b: T): number
}

export interface CollectionColumnOption<T = any> {
  key: string
  label: string
  align?: 'left' | 'center' | 'right'
  /** Reads `item[key]` when omitted. */
  render?(item: T): React.ReactNode
  /** Opens the record and cannot be hidden. Defaults to the first column. */
  primary?: boolean
  locked?: boolean
  defaultHidden?: boolean
}

/** A serializable snapshot, safe to persist or put in a link. */
export interface CollectionViewState {
  search?: string
  filters?: CollectionFilterValues
  sort?: CollectionSort | null
  columns?: readonly string[]
  mode?: CollectionDisplayMode
  /** The preset whose `matches` limits the records. */
  scope?: string
}

export interface CollectionViewPreset<T = any> {
  id: string
  label: string
  /** Needed in manual mode only. */
  count?: number
  /** Limits the records without showing up as a filter condition. */
  matches?(item: T): boolean
  /** Query and layout applied when the view is selected. */
  state?: Omit<CollectionViewState, 'scope'>
}

export type CollectionSavedView = SavedView<CollectionViewState>

export interface CollectionRenderContext<T> {
  columns: readonly CollectionColumnOption<T>[]
  activeId: string | null
  onOpen(item: T): void
  selectedIds: readonly string[]
  onSelectedIdsChange(ids: readonly string[]): void
}

export interface CollectionViewProps<T> extends Pick<RecordCollectionViewProps<T>,
  'renderDetail' | 'getDetailProps' | 'loading' | 'loadingMessage' | 'error' | 'onRetry'
  | 'emptyTitle' | 'emptyDescription' | 'emptyAction'> {
  /** Names the search field and the data region. */
  label: string
  items: readonly T[]
  getItemId(item: T): string
  /** Leave searching, filtering, sorting and counting to the server. */
  manual?: boolean
  /** Total matching records in manual mode. */
  totalCount?: number

  /** Two or three frequent scenarios. Omit to drop the views bar. */
  views?: readonly CollectionViewPreset<T>[]
  defaultViewId?: string
  onViewChange?(view: CollectionSavedView): void
  savedViews?: readonly CollectionSavedView[]
  onSavedViewsChange?(views: CollectionSavedView[]): void

  searchable?: boolean
  searchPlaceholder?: string
  /** Text to match. Defaults to all text and number fields. */
  getSearchText?(item: T): string
  search?: string
  defaultSearch?: string
  onSearchChange?(search: string): void

  filters?: readonly CollectionFilterDef<T>[]
  filterValues?: CollectionFilterValues
  defaultFilterValues?: CollectionFilterValues
  onFilterValuesChange?(values: CollectionFilterValues): void

  sortOptions?: readonly CollectionSortOption<T>[]
  sort?: CollectionSort | null
  defaultSort?: CollectionSort | null
  onSortChange?(sort: CollectionSort | null): void

  columns?: readonly CollectionColumnOption<T>[]
  visibleColumns?: readonly string[]
  defaultVisibleColumns?: readonly string[]
  onVisibleColumnsChange?(keys: readonly string[]): void

  /** The switcher appears once there are two or more. */
  modes?: readonly [CollectionDisplayMode, ...CollectionDisplayMode[]]
  displayMode?: CollectionDisplayMode
  defaultDisplayMode?: CollectionDisplayMode
  onDisplayModeChange?(mode: CollectionDisplayMode): void

  /** Card content for the cards and board modes. Derived from the columns when omitted. */
  getCardProps?(item: T): Omit<RecordCardProps, 'selected' | 'onClick'>
  /** Give each node the id `getItemId` returns for its data. Unmatched branches are pruned. */
  tree?: Omit<HierarchyTreeTableProps<T>, 'selectedId' | 'onSelect'>
  board?: Omit<StageKanbanBoardProps<T>, 'items' | 'getItemId' | 'getCardProps' | 'selectedId' | 'onSelectItem'>
  /** Replaces the built-in presentation of a mode. */
  renderers?: Partial<Record<CollectionDisplayMode,
    (items: readonly T[], context: CollectionRenderContext<T>) => React.ReactNode>>
  /** Pages the list and cards on the client. */
  pageSize?: number
  /** Placed under the records, e.g. for server pagination. */
  footer?: React.ReactNode

  /** Turns on row selection and supplies the buttons in the floating bar. */
  bulkActions?(items: T[], clear: () => void): React.ReactNode
  selectedIds?: readonly string[]
  onSelectedIdsChange?(ids: readonly string[]): void
  /** The record open in the drawer. */
  activeId?: string | null
  defaultActiveId?: string | null
  onActiveIdChange?(id: string | null): void

  /** Extra buttons at the end of the toolbar. */
  actions?: React.ReactNode
  density?: 'comfortable' | 'compact'
  className?: string
}

/* -------------------------------------------------------------------------- */
/*  Query                                                                     */
/* -------------------------------------------------------------------------- */

const isRange = (def: CollectionFilterDef) => def.type === 'number' || def.type === 'date'

function valuesOf<T>(source: Pick<CollectionFilterDef<T>, 'key' | 'getValue'>, item: T) {
  const raw = source.getValue ? source.getValue(item) : (item as Record<string, CollectionValue>)[source.key]
  return ([] as CollectionValue[]).concat(raw as CollectionValue | CollectionValue[])
    .filter((value): value is string | number | boolean => value != null && value !== '')
}

function accepts<T>(def: CollectionFilterDef<T>, item: T, selected: readonly string[] = []) {
  if (!selected.length) return true
  if (def.matches) return def.matches(item, selected)
  const values = valuesOf(def, item)
  if (!isRange(def)) return values.some(value => selected.includes(String(value)))
  const [from, to] = selected
  // Compare whole days, so that the end date includes its last hour.
  const read = (value: unknown) => def.type === 'number' ? Number(value) : String(value).slice(0, 10)
  return values.some(value => (!from || read(value) >= read(from)) && (!to || read(value) <= read(to)))
}

function compareItems<T>(option: CollectionSortOption<T>, direction: CollectionSort['direction']) {
  const sign = direction === 'asc' ? 1 : -1
  return (a: T, b: T) => {
    if (option.compare) return sign * option.compare(a, b)
    const [left] = valuesOf(option, a)
    const [right] = valuesOf(option, b)
    // Blank values stay last in both directions.
    if (left == null || right == null) return Number(left == null) - Number(right == null)
    return sign * (typeof left === 'number' && typeof right === 'number' ? left - right
      : String(left).localeCompare(String(right), 'zh-CN', { numeric: true }))
  }
}

function defaultSearchText(item: unknown) {
  return Object.values(item as object).filter(value => typeof value === 'string' || typeof value === 'number').join(' ')
}

function optionsOf<T>(def: CollectionFilterDef<T>, items: readonly T[]): readonly CollectionFilterOption[] {
  if (def.options) return def.options
  if (def.type === 'boolean') return [{ value: 'true', label: '是' }, { value: 'false', label: '否' }]
  return [...new Set(items.flatMap(item => valuesOf(def, item).map(String)))].map(value => ({ value, label: value }))
}

function describe(def: CollectionFilterDef, value: readonly string[], options: readonly CollectionFilterOption[]) {
  if (isRange(def)) {
    const [from, to] = value
    return from && to ? `${from} 至 ${to}` : from ? `${from} 起` : `至 ${to}`
  }
  if (value.length > 2) return `${value.length} 项`
  return value.map(key => options.find(option => option.value === key)?.label ?? key).join('、')
}

function pruneTree<T>(nodes: readonly HierarchyTreeNode<T>[], rank: Map<string, number>, keepEmpty: boolean, sorted: boolean) {
  const result: HierarchyTreeNode<T>[] = []
  for (const node of nodes) {
    const children = node.children && pruneTree(node.children, rank, keepEmpty, sorted)
    if (rank.has(node.id) || children?.length || (keepEmpty && node.children?.length === 0)) {
      result.push(children ? { ...node, children } : node)
    }
  }
  if (sorted) result.sort((a, b) => (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1))
  return result
}

function flatten<T>(nodes: readonly HierarchyTreeNode<T>[]): T[] {
  return nodes.flatMap(node => [node.data, ...flatten(node.children ?? [])])
}

function useControlled<V>(value: V | undefined, initial: V, onChange?: (value: V) => void) {
  const [local, setLocal] = React.useState<V>(initial)
  const current = value === undefined ? local : value
  return [current, (next: V) => {
    if (Object.is(next, current)) return
    setLocal(next)
    onChange?.(next)
  }] as const
}

/* -------------------------------------------------------------------------- */
/*  Toolbar                                                                   */
/* -------------------------------------------------------------------------- */

interface FilterControl {
  def: CollectionFilterDef
  value: readonly string[]
  options: readonly CollectionFilterOption[]
  /** Counting runs only while the options are open. */
  countOptions(): readonly CollectionFilterOption[]
  onChange(value: readonly string[]): void
}

function RangeFields({ def, value, onChange }: FilterControl) {
  const [from = '', to = ''] = value
  const type = def.type === 'date' ? 'date' : 'number'
  const invalid = !!from && !!to && (type === 'date' ? from > to : Number(from) > Number(to))
  const labels = type === 'date' ? ['开始日期', '结束日期'] : ['最小值', '最大值']
  return <div className="sw-cv-range">
    {[from, to].map((bound, index) => <label key={index}>{labels[index]}
      <Input type={type} name={`${def.key}-${index ? 'to' : 'from'}`} autoComplete="off" value={bound} aria-invalid={invalid}
        onChange={event => {
          const next = index ? [from, event.target.value] : [event.target.value, to]
          onChange(next.some(Boolean) ? next : [])
        }} />
    </label>)}
    {invalid && <span role="alert">{labels[0]}不能大于{labels[1]}</span>}
  </div>
}

function FilterEditor(control: FilterControl) {
  const { def, value, onChange } = control
  if (isRange(def)) return <RangeFields {...control} />
  return <FacetOptions title={def.label} options={control.countOptions()} value={value} onChange={onChange}
    searchable={def.searchable} searchPlaceholder={`搜索${def.label}…`} />
}

function PinnedFilter(control: FilterControl) {
  const { def, value, options } = control
  const active = value.length > 0
  return <Popover>
    <PopoverTrigger asChild>
      <Button size="sm" variant="outline" className="sw-facet-trigger" data-active={active}
        title={active ? describe(def, value, options) : undefined}>
        {def.label}{active && ` · ${isRange(def) ? 1 : value.length}`}
        <ChevronDown size={14} className="sw-facet-chevron" aria-hidden />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" aria-label={def.label} className="sw-combobox sw-facet-menu">
      <FilterEditor {...control} />
    </PopoverContent>
  </Popover>
}

const MoreFilters = React.forwardRef<HTMLButtonElement, { controls: readonly FilterControl[] }>(({ controls }, ref) => {
  const [open, setOpen] = React.useState(false)
  const [key, setKey] = React.useState<string>()
  const content = React.useRef<HTMLDivElement>(null)
  const control = controls.find(({ def }) => def.key === key)

  // Each step replaces the focused element.
  React.useEffect(() => {
    if (open) content.current?.querySelector<HTMLElement>('input, [cmdk-root]')?.focus()
  }, [open, key])

  return <Popover open={open} onOpenChange={next => { setKey(undefined); setOpen(next) }}>
    <PopoverTrigger asChild>
      <Button ref={ref} size="sm" variant="ghost" className="sw-cv-more" aria-label="添加筛选">
        <Plus size={15} aria-hidden />筛选
      </Button>
    </PopoverTrigger>
    <PopoverContent ref={content} align="start" aria-label={control ? control.def.label : '添加筛选'}
      className="sw-combobox sw-facet-menu">
      {control ? <>
        <button type="button" className="sw-cv-back" aria-label="返回筛选字段" onClick={() => setKey(undefined)}>
          <ArrowLeft size={14} aria-hidden />{control.def.label}
        </button>
        <FilterEditor {...control} />
      </> : <Command label="筛选字段" loop tabIndex={0}>
        <CommandList label="筛选字段">
          {controls.map(({ def, value }) => <CommandItem key={def.key} value={':' + def.key} onSelect={() => setKey(def.key)}>
            {def.label}{value.length > 0 && <span className="sw-facet-count">已启用</span>}
          </CommandItem>)}
        </CommandList>
      </Command>}
    </PopoverContent>
  </Popover>
})
MoreFilters.displayName = 'MoreFilters'

function FilterPill({ control, open, onOpenChange, onRemove }: {
  control: FilterControl
  open: boolean
  onOpenChange(open: boolean): void
  onRemove(): void
}) {
  const { def, value, options } = control
  return <span className="sw-cv-pill" data-slot="collection-filter-pill">
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button type="button">{def.label}{value.length > 0 && <>：<strong>{describe(def, value, options)}</strong></>}</button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={def.label} className="sw-combobox sw-facet-menu">
        <FilterEditor {...control} />
      </PopoverContent>
    </Popover>
    <button type="button" aria-label={`移除${def.label}`} onClick={onRemove}><X size={13} aria-hidden /></button>
  </span>
}

function SortMenu({ options, sort, onChange }: {
  options: readonly CollectionSortOption[]
  sort: CollectionSort | null
  onChange(sort: CollectionSort | null): void
}) {
  const current = options.find(option => option.key === sort?.key)
  const Icon = !current ? ArrowUpDown : sort?.direction === 'desc' ? ArrowDown : ArrowUp
  // Stay open so the field and the direction can be chosen in one go.
  const keepOpen = (event: Event) => event.preventDefault()
  return <DropdownMenu>
    {/* Keep the button slot, which carries the shared control styles. */}
    <DropdownMenuTrigger asChild data-slot="button">
      <Button size="sm" variant="outline"><Icon size={15} aria-hidden />排序{current && ` · ${current.label}`}</Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" aria-label="排序" className="sw-column-menu sw-cv-sort">
      <DropdownMenuRadioGroup aria-label="排序字段" value={current?.key ?? ''}
        onValueChange={key => onChange(key ? { key, direction: sort?.direction ?? 'asc' } : null)}>
        <DropdownMenuRadioItem value="" onSelect={keepOpen}>默认顺序</DropdownMenuRadioItem>
        {options.map(({ key, label }) =>
          <DropdownMenuRadioItem key={key} value={key} onSelect={keepOpen}>{label}</DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuRadioGroup aria-label="排序方向" value={current ? sort?.direction : ''}
        onValueChange={direction => current && onChange({ key: current.key, direction: direction as CollectionSort['direction'] })}>
        <DropdownMenuRadioItem value="asc" disabled={!current} onSelect={keepOpen}>升序</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="desc" disabled={!current} onSelect={keepOpen}>降序</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
}

const modeOptions: Record<CollectionDisplayMode, { label: string; icon: LucideIcon }> = {
  list: { label: '列表视图', icon: List },
  cards: { label: '卡片视图', icon: LayoutGrid },
  tree: { label: '树表视图', icon: ListTree },
  board: { label: '看板视图', icon: SquareKanban },
}

function ModeSwitch({ modes, value, onChange }: {
  modes: readonly CollectionDisplayMode[]
  value: CollectionDisplayMode
  onChange(mode: CollectionDisplayMode): void
}) {
  function navigate(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = modes.length - 1
    const next = { ArrowRight: index === last ? 0 : index + 1, ArrowDown: index === last ? 0 : index + 1,
      ArrowLeft: index ? index - 1 : last, ArrowUp: index ? index - 1 : last, Home: 0, End: last }[event.key]
    if (next == null) return
    event.preventDefault()
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
    onChange(modes[next]!)
  }
  return <div role="radiogroup" aria-label="视图切换" className="sw-view-mode-toggle">
    {modes.map((mode, index) => {
      const { label, icon: Icon } = modeOptions[mode]
      const active = mode === value
      return <button key={mode} type="button" role="radio" aria-checked={active} aria-label={label} title={label}
        tabIndex={active ? 0 : -1} data-active={active || undefined} className="sw-view-mode-btn"
        onClick={() => onChange(mode)} onKeyDown={event => navigate(event, index)}>
        <Icon size={15} aria-hidden />
      </button>
    })}
  </div>
}

/* -------------------------------------------------------------------------- */
/*  Built-in list                                                             */
/* -------------------------------------------------------------------------- */

const interactive = 'button, a, input, select, textarea, label, [role="button"], [role^="menu"], [contenteditable]'

function cell<T>(column: CollectionColumnOption<T>, item: T): React.ReactNode {
  return column.render ? column.render(item) : valuesOf({ key: column.key }, item).join('、') || '—'
}

function CollectionTable<T>({ label, items, getItemId, primaryKey, sort, selectable, canOpen, context }: {
  label: string
  items: readonly T[]
  getItemId(item: T): string
  primaryKey?: string
  sort: CollectionSort | null
  selectable: boolean
  canOpen: boolean
  context: CollectionRenderContext<T>
}) {
  const { columns, activeId, onOpen, selectedIds, onSelectedIdsChange } = context
  const ids = items.map(getItemId)
  const checked = ids.filter(id => selectedIds.includes(id))
  return <Table aria-label={label} className="sw-cv-table">
    <TableHeader><TableRow>
      {selectable && <TableHead scope="col" className="sw-cv-check">
        <Checkbox aria-label="全选本页" checked={checked.length === ids.length || (checked.length ? 'indeterminate' : false)}
          onCheckedChange={all => onSelectedIdsChange(all === true
            ? [...new Set([...selectedIds, ...ids])] : selectedIds.filter(id => !ids.includes(id)))} />
      </TableHead>}
      {columns.map(column => <TableHead key={column.key} scope="col" align={column.align}
        aria-sort={sort?.key !== column.key ? undefined : sort.direction === 'asc' ? 'ascending' : 'descending'}>
        {column.label}
      </TableHead>)}
    </TableRow></TableHeader>
    <TableBody>
      {items.map((item, index) => {
        const id = ids[index]!
        const selected = selectedIds.includes(id)
        const [name = id] = primaryKey ? valuesOf({ key: primaryKey }, item) : []
        return <TableRow key={id} data-selected={selected || activeId === id} onClick={canOpen ? event => {
          if (event.defaultPrevented || (event.target as Element).closest(interactive)) return
          onOpen(item)
        } : undefined}>
          {selectable && <TableCell className="sw-cv-check">
            <Checkbox aria-label={`选择${name}`} checked={selected} onCheckedChange={next =>
              onSelectedIdsChange(next === true ? [...selectedIds, id] : selectedIds.filter(entry => entry !== id))} />
          </TableCell>}
          {columns.map(column => <TableCell key={column.key} align={column.align}>
            {canOpen && column.key === primaryKey
              ? <button type="button" className="sw-cv-open" aria-haspopup="dialog" onClick={() => onOpen(item)}>
                {cell(column, item)}
              </button>
              : cell(column, item)}
          </TableCell>)}
        </TableRow>
      })}
    </TableBody>
  </Table>
}

/* -------------------------------------------------------------------------- */
/*  CollectionView                                                            */
/* -------------------------------------------------------------------------- */

/** A complete collection page: views, query toolbar, records, bulk actions and a detail drawer. */
export function CollectionView<T>(props: CollectionViewProps<T>) {
  const {
    label, items, getItemId, manual = false, totalCount, views = [], searchable = true,
    searchPlaceholder = '搜索…', getSearchText = defaultSearchText, filters: defs = [], sortOptions = [],
    columns, modes = ['list'], tree, board, renderers, pageSize, footer, bulkActions, actions, density, className,
    renderDetail, getDetailProps, onActiveIdChange, loading, loadingMessage, error, onRetry,
    emptyTitle = '没有匹配的记录', emptyDescription, emptyAction,
  } = props

  const columnOptions: readonly CollectionColumnOption<T>[] = columns ?? tree?.columns ?? []
  const primaryKey = columns && (columns.find(column => column.primary) ?? columns[0])?.key
  const defaults = {
    sort: props.defaultSort ?? null,
    columns: props.defaultVisibleColumns ?? columnOptions.filter(column => !column.defaultHidden).map(column => column.key),
    mode: props.defaultDisplayMode ?? modes[0],
  }

  const presets = views.map(({ id, label, count, state }): CollectionSavedView =>
    ({ id, label, count, value: { ...state, scope: id } }))
  const [savedViews, setSavedViews] = useControlled<readonly CollectionSavedView[]>(props.savedViews, [],
    next => props.onSavedViewsChange?.([...next]))
  const [viewId, setViewId] = React.useState(props.defaultViewId ?? views[0]?.id)
  const view = [...presets, ...savedViews].find(entry => entry.id === viewId) ?? presets[0]
  const scope = view?.value.scope

  const [search, setSearch] = useControlled(props.search, props.defaultSearch ?? view?.value.search ?? '', props.onSearchChange)
  const [filterValues, setFilterValues] = useControlled<CollectionFilterValues>(props.filterValues,
    props.defaultFilterValues ?? view?.value.filters ?? {}, props.onFilterValuesChange)
  const [sort, setSort] = useControlled<CollectionSort | null>(props.sort,
    props.defaultSort ?? view?.value.sort ?? null, props.onSortChange)
  const [visibleKeys, setVisibleKeys] = useControlled<readonly string[]>(props.visibleColumns,
    props.defaultVisibleColumns ?? view?.value.columns ?? defaults.columns, props.onVisibleColumnsChange)
  const [requestedMode, setMode] = useControlled<CollectionDisplayMode>(props.displayMode,
    props.defaultDisplayMode ?? view?.value.mode ?? defaults.mode, props.onDisplayModeChange)
  const [selection, setSelection] = useControlled<readonly string[]>(props.selectedIds, [], props.onSelectedIdsChange)
  const [activeId, setActiveId] = useControlled<string | null>(props.activeId, props.defaultActiveId ?? null, onActiveIdChange)
  const [offset, setOffset] = React.useState(0)
  const [editing, setEditing] = React.useState<string>()
  const searchInput = React.useRef<HTMLInputElement>(null)
  const moreFilters = React.useRef<HTMLButtonElement>(null)

  const mode = modes.includes(requestedMode) ? requestedMode : modes[0]

  /* Query ------------------------------------------------------------------ */

  function passes(item: T, state: CollectionViewState, except?: string) {
    const query = state.search?.trim().toLowerCase()
    return (views.find(preset => preset.id === state.scope)?.matches?.(item) ?? true)
      && (!query || getSearchText(item).toLowerCase().includes(query))
      && defs.every(def => def.key === except || accepts(def, item, state.filters?.[def.key]))
  }

  const query: CollectionViewState = { search, filters: filterValues, scope }
  const sorting = sortOptions.find(option => option.key === sort?.key)
  let matched = items
  if (!manual) {
    matched = items.filter(item => passes(item, query))
    if (sort && sorting) matched = [...matched].sort(compareItems(sorting, sort.direction))
  }

  /** A changed query returns to the first page and drops the selection, so no hidden record is edited. */
  function restart() {
    setOffset(0)
    if (selection.length) setSelection([])
  }
  function changeSearch(next: string) { setSearch(next); restart() }
  function changeFilter(key: string, value: readonly string[]) {
    const { [key]: _, ...next } = filterValues
    setFilterValues(value.length ? { ...next, [key]: value } : next)
    restart()
  }
  function reset() {
    setSearch('')
    setFilterValues({})
    restart()
    searchInput.current?.focus()
  }

  function selectView(next: CollectionSavedView) {
    const { value } = next
    // Layout set by a view ends with it. Layout chosen by hand carries over.
    function layout<K extends 'sort' | 'columns' | 'mode'>(key: K, current: CollectionViewState[K]) {
      return value[key] !== undefined ? value[key]! : view?.value[key] !== undefined ? defaults[key] : current!
    }
    setViewId(next.id)
    setSearch(value.search ?? '')
    setFilterValues(value.filters ?? {})
    setSort(layout('sort', sort) as CollectionSort | null)
    setVisibleKeys(layout('columns', visibleKeys) as readonly string[])
    setMode(layout('mode', mode) as CollectionDisplayMode)
    restart()
    props.onViewChange?.(next)
  }

  const controls = defs.map((def, index) => {
    const options = optionsOf(def, items)
    return {
      pinned: def.pinned ?? index < 3,
      def, options, value: filterValues[def.key] ?? [],
      countOptions() {
        if (manual) return options
        const candidates = items.filter(item => passes(item, query, def.key))
        return options.map(option => ({
          ...option, count: candidates.filter(item => accepts(def, item, [option.value])).length,
        }))
      },
      onChange: (value: readonly string[]) => changeFilter(def.key, value),
    }
  })
  const more = controls.filter(control => !control.pinned)
  // Clearing the last option keeps the pill until its editor closes.
  const pills = more.filter(({ def, value }) => value.length || def.key === editing)
  const conditions = Number(!!search.trim()) + controls.filter(control => control.value.length).length

  /* Presentation ----------------------------------------------------------- */

  const locked = (column: CollectionColumnOption<T>) => !!column.locked || column.key === primaryKey
  const visible = columnOptions.filter(column => locked(column) || visibleKeys.includes(column.key))
  const hidden = new Set(columnOptions.filter(column => !visible.includes(column)).map(column => column.key))
  const toVisibility = (keys: readonly string[]) =>
    Object.fromEntries(columnOptions.map(({ key }) => [key, keys.includes(key)]))

  const constrained = conditions > 0 || !!views.find(preset => preset.id === scope)?.matches
  const nodes = mode !== 'tree' || !tree ? [] : manual ? tree.nodes : pruneTree(tree.nodes,
    new Map(matched.map((item, index) => [getItemId(item), index])), !constrained, !!sorting)
  // The drawer steps through records in the order they appear.
  const ordered = mode === 'tree' && tree ? flatten(nodes)
    : mode === 'board' && board ? board.columns.flatMap(column => matched.filter(item => board.getColumnId(item) === column.id))
      : matched

  const paged = !!pageSize && (mode === 'list' || mode === 'cards') && ordered.length > pageSize
  const start = paged ? Math.min(offset, Math.floor((ordered.length - 1) / pageSize) * pageSize) : 0
  const page = paged ? ordered.slice(start, start + pageSize) : ordered

  function open(id: string | null) {
    setActiveId(id)
    if (paged && id !== null) {
      setOffset(Math.floor(ordered.findIndex(item => getItemId(item) === id) / pageSize) * pageSize)
    }
  }

  // An edited record can leave the results while it is still selected.
  const selected = matched.filter(item => selection.includes(getItemId(item)))
  const selectedIds = selected.map(getItemId)
  const clearSelection = () => setSelection([])
  const canOpen = !!(renderDetail || getDetailProps || onActiveIdChange)
  const drawerOpen = !!(renderDetail || getDetailProps) && ordered.some(item => getItemId(item) === activeId)
  const context: CollectionRenderContext<T> = {
    columns: visible, activeId, onOpen: item => open(getItemId(item)), selectedIds, onSelectedIdsChange: setSelection,
  }

  const cardProps = props.getCardProps ?? ((item: T) => {
    const primary = columnOptions.find(column => column.key === primaryKey)
    return {
      title: primary ? cell(primary, item) : getItemId(item),
      fields: visible.filter(column => column !== primary).map(column => ({ label: column.label, value: cell(column, item) })),
    }
  })

  function renderBody() {
    const custom = renderers?.[mode]
    if (custom) return custom(page, context)
    if (mode === 'tree' && tree) {
      return <HierarchyTreeTable aria-label={label} density={density} {...tree} nodes={nodes}
        columns={tree.columns.filter(column => !hidden.has(column.key))}
        selectedId={canOpen ? activeId : undefined} onSelect={node => context.onOpen(node.data)} />
    }
    if (mode === 'board' && board) {
      return <StageKanbanBoard aria-label={label} {...board} items={matched} getItemId={getItemId} getCardProps={cardProps}
        selectedId={activeId} onSelectItem={canOpen ? context.onOpen : undefined} />
    }
    if (mode === 'cards') {
      return <div className="sw-rc-grid">
        {page.map(item => {
          const id = getItemId(item)
          return <RecordCard key={id} {...cardProps(item)} selected={activeId === id}
            onClick={canOpen ? () => open(id) : undefined} />
        })}
      </div>
    }
    return <CollectionTable label={label} items={page} getItemId={getItemId} primaryKey={primaryKey} sort={sort}
      selectable={!!bulkActions} canOpen={canOpen} context={context} />
  }

  const total = manual ? totalCount ?? items.length : items.length
  const firstPreset = presets[0]
  return <div className={cn('sw-cv', className)} data-slot="collection-view" data-mode={mode} data-density={density}>
    {firstPreset && <SavedViewsBar<CollectionViewState> label={`${label}视图`} saveLabel="保存视图" density={density}
      presets={[firstPreset, ...presets.slice(1)]} activeId={view?.id} onChange={selectView}
      currentValue={{ ...query, sort, columns: visibleKeys, mode }}
      getCount={manual ? undefined : value => items.filter(item => passes(item, value)).length}
      customViews={savedViews} onCustomViewsChange={setSavedViews} />}

    <div className="sw-cv-toolbar" role="search" aria-label={`查询${label}`}>
      <div className="sw-cv-query">
        {searchable && <div className="sw-rc-search">
          <Search size={16} aria-hidden />
          <Input ref={searchInput} type="search" name="search" aria-label={`搜索${label}`} placeholder={searchPlaceholder}
            autoComplete="off" spellCheck={false} value={search} onChange={event => changeSearch(event.target.value)} />
          {search && <button type="button" className="sw-cv-clear" aria-label="清空搜索" onClick={() => {
            changeSearch('')
            searchInput.current?.focus()
          }}><X size={14} aria-hidden /></button>}
        </div>}
        {controls.filter(control => control.pinned).map(control => <PinnedFilter key={control.def.key} {...control} />)}
        {more.length > 0 && <MoreFilters ref={moreFilters} controls={more} />}
        {conditions > 0 && <Button size="sm" variant="ghost" onClick={reset}>重置</Button>}
      </div>
      <div className="sw-cv-controls">
        <span className="sw-cv-count" role="status">
          {manual || matched.length === total ? `${total} 项` : `${matched.length} / ${total} 项`}
        </span>
        {sortOptions.length > 0 && <SortMenu options={sortOptions} sort={sort} onChange={next => { setSort(next); setOffset(0) }} />}
        {(mode === 'list' || mode === 'tree') && columnOptions.length > 1 && <WorkbenchColumnToggle label="列显隐"
          columns={columnOptions.map(column => ({ key: column.key, label: column.label, locked: locked(column) }))}
          visibility={toVisibility(visibleKeys)}
          onChange={next => setVisibleKeys(columnOptions.filter(({ key }) => next[key]).map(({ key }) => key))}
          presets={[{ id: 'default', label: '恢复默认', visibility: toVisibility(defaults.columns) }]} />}
        {modes.length > 1 && <ModeSwitch modes={modes} value={mode} onChange={next => { setMode(next); restart() }} />}
        {actions}
      </div>
      {pills.length > 0 && <div className="sw-cv-pills" role="group" aria-label="已启用的筛选条件">
        {pills.map(control => <FilterPill key={control.def.key} control={control}
          open={editing === control.def.key} onOpenChange={next => setEditing(next ? control.def.key : undefined)}
          onRemove={() => {
          setEditing(undefined)
          changeFilter(control.def.key, [])
          moreFilters.current?.focus()
        }} />)}
      </div>}
    </div>

    <RecordCollectionView<T> showViewToggle={false} items={ordered} getItemId={getItemId}
      loading={loading} loadingMessage={loadingMessage} error={error} onRetry={onRetry}
      viewMode={mode === 'cards' || mode === 'board' ? 'grid' : 'list'} renderList={renderBody} renderGrid={renderBody}
      getCardProps={cardProps} selectedId={activeId} onSelectedIdChange={open}
      renderDetail={renderDetail} getDetailProps={getDetailProps}
      emptyTitle={emptyTitle} emptyDescription={emptyDescription}
      emptyAction={emptyAction ?? (conditions > 0 && <Button variant="link" onClick={reset}>清除筛选</Button>)} />
    {paged && <WorkbenchPagination label={`${label}分页`} previous="上一页" next="下一页" offset={start}
      nextOffset={start + pageSize < ordered.length ? start + pageSize : null} total={ordered.length} pageSize={pageSize}
      onChange={setOffset} />}
    {footer}
    {bulkActions && <BulkActionBar selectedCount={selected.length} onClear={clearSelection} drawerOpen={drawerOpen}>
      {bulkActions(selected, clearSelection)}
    </BulkActionBar>}
  </div>
}
