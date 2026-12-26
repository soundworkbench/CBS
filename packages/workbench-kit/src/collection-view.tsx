import * as React from 'react'
import {
  IconArrowDown, IconArrowLeft, IconArrowUp, IconChevronDown, IconChevronUp, IconDownload, IconFilter,
  IconLock, IconPanelLeft, IconPin, IconPinOff, IconPlus, IconSearch, IconSlidersHorizontal, IconX,
} from './collection-icons'
import { CollectionFilterRail } from './collection-filter-rail'
import { defaultSidebarWidth, setInert, SidebarHead, SidebarSlot } from './category-tree-sidebar'
import { WorkbenchPagination } from './content'
import { Button, Checkbox, Input } from './controls'
import type { GanttTimelineProps } from './gantt-timeline'
import { HierarchyTreeTable, type HierarchyTreeNode, type HierarchyTreeTableProps } from './hierarchy-tree-table'
import { Popover, PopoverContent, PopoverTrigger } from './interaction'
import { BulkActionBar } from './record-controls'
import {
  RecordCard, RecordCollectionView, StageKanbanBoard, hasCollectionError,
  type RecordCardProps, type RecordCollectionViewProps, type StageKanbanBoardProps,
} from './collection-primitives'
import { SavedViewsBar, type SavedView } from './saved-views-bar'
import { matchesTerms, searchTerms, type SearchMode } from './search-terms'
import { ariaSort, CellEmpty, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableSortButton } from './table'
import { FacetOptions, type WorkbenchFacetedFilterProps } from './table-controls'
import { Command, CommandItem, CommandList } from './ui/command'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { Sheet, SheetContent, SheetTitle } from './ui/sheet'
import { useControlled } from './use-controlled'
import { cn } from './utils'

/* -------------------------------------------------------------------------- */
/*  Declarations                                                              */
/* -------------------------------------------------------------------------- */

export type CollectionDisplayMode = 'list' | 'cards' | 'tree' | 'board' | 'gantt'
export type CollectionGanttProps = Omit<GanttTimelineProps, 'selectedId' | 'onSelect'>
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

export type CollectionColumnFilterType = 'text' | 'number' | 'date'
export type CollectionColumnEditorType = 'text' | 'number' | 'select'

export interface CollectionCellValueChangeEvent<T = any> {
  item: T
  id: string
  columnKey: string
  oldValue: unknown
  newValue: unknown
}

export interface CollectionSummaryRowConfig {
  label?: string
  values?: Readonly<Record<string, React.ReactNode | number | null | undefined>>
}

export interface CollectionExportConfig {
  fileName?: string
  label?: string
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
  /** The sort option its header applies. Defaults to the option with the same key. */
  sortKey?: string
  /** Fixed column width in pixels (AG Grid engine). Omits flex sizing when set. */
  width?: number
  /** Minimum column width in pixels (AG Grid engine). */
  minWidth?: number
  /** Maximum column width in pixels (AG Grid engine). */
  maxWidth?: number
  /** Pins the column to the left or right edge (AG Grid engine). */
  pinned?: 'left' | 'right'
  /** Enables AG Grid native column filter (`true` defaults to `'text'`). */
  filter?: boolean | CollectionColumnFilterType
  /** Extracts raw filter/export/summary value when `item[key]` needs normalization. */
  filterValueGetter?(item: T): string | number | Date | null | undefined
  /** Enables AG Grid double-click inline editing. */
  editable?: boolean | ((item: T) => boolean)
  /** AG Grid native cell editor type when `editable` is enabled. Defaults to `'text'`. */
  editor?: CollectionColumnEditorType
  /** Dropdown options when `editor` is `'select'`. */
  editorOptions?: readonly string[]
  /** Live pinned bottom summary aggregation for this column (AG Grid engine). */
  summary?: 'sum' | 'avg' | 'count' | ((items: readonly T[]) => React.ReactNode | number | null | undefined)
  /** Formats numeric summary output for this column. */
  summaryFormat?(value: number): React.ReactNode
}

/** A serializable snapshot, safe to persist or put in a link. */
export interface CollectionViewState {
  search?: string
  filters?: CollectionFilterValues
  sort?: CollectionSort | null
  columns?: readonly string[]
  columnOrder?: readonly string[]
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
  /**
   * Leave searching, filtering, sorting, counting and paging to the server. `items` is then the
   * current page as it stands. Selection covers that page and is cleared with it.
   */
  manual?: boolean
  /** Total matching records in manual mode. */
  totalCount?: number

  /** Two or three frequent scenarios. Omit to drop the views bar. */
  views?: readonly CollectionViewPreset<T>[]
  defaultViewId?: string
  onViewChange?(view: CollectionSavedView): void
  /** Without `onSavedViewsChange` these are read-only. Omit both to keep views for this session. */
  savedViews?: readonly CollectionSavedView[]
  onSavedViewsChange?(views: CollectionSavedView[]): void

  searchable?: boolean
  searchPlaceholder?: string
  /** Text to match. Defaults to all text and number fields. */
  getSearchText?(item: T): string
  /** Matches the text as typed by default, or every word of it in any order. Manual mode leaves this to the server. */
  searchMode?: SearchMode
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
  /** Controlled column display order (list/tree). */
  columnOrder?: readonly string[]
  /** Initial uncontrolled column display order. */
  defaultColumnOrder?: readonly string[]
  onColumnOrderChange?(keys: readonly string[]): void

  /** Enables the 320px right-docked non-modal advanced filter rail. */
  filterRail?: boolean
  /** Controlled open state of the right-docked filter rail. */
  filterRailOpen?: boolean
  /** Initial uncontrolled open state of the right-docked filter rail. */
  defaultFilterRailOpen?: boolean
  onFilterRailOpenChange?(open: boolean): void
  filterRailTitle?: React.ReactNode

  /** Explicit modes that enable multi-select & BulkActionBar (e.g. ['list', 'board', 'cards']). Cards remain opt-in. */
  selectableModes?: readonly CollectionDisplayMode[]
  /** Explicitly opt into multi-select checkboxes and BulkActionBar in cards mode (default: false). */
  cardSelectable?: boolean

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
  /** Give each item the id `getItemId` returns for its record. Unmatched items are filtered out. */
  gantt?: CollectionGanttProps
  /** Replaces the built-in presentation of a mode. */
  renderers?: Partial<Record<CollectionDisplayMode,
    (items: readonly T[], context: CollectionRenderContext<T>) => React.ReactNode>>
  /** Pages the list and cards. In manual mode, also supply `onPageChange`. */
  pageSize?: number
  /** Position of the first record on the page. A changed query asks for 0 in the same event. */
  offset?: number
  /**
   * Names conditions kept by the host, such as the category and its parameters. A change clears the
   * selection and leads back to the first page. A host that controls `offset` resets it along with them.
   */
  contextKey?: string | number
  /** Clears the conditions of the host together with the search and the filters. */
  onClearAllFilters?(): void
  onPageChange?(offset: number): void
  /** Placed under the records. */
  footer?: React.ReactNode

  /** Turns on row selection and supplies the buttons in the floating bar. */
  bulkActions?(items: T[], clear: () => void): React.ReactNode
  selectedIds?: readonly string[]
  onSelectedIdsChange?(ids: readonly string[]): void
  /** The record open in the drawer. */
  activeId?: string | null
  defaultActiveId?: string | null
  onActiveIdChange?(id: string | null): void

  /**
   * Categories beside the records, usually a `CategoryTreeSidebar`. Both share one frame. Where there
   * is no room for two columns, the toolbar opens the sidebar in a drawer, which closes on a choice.
   */
  sidebar?: React.ReactNode
  /** Offers buttons to fold the sidebar away and to bring it back. On by default. */
  sidebarCollapsible?: boolean
  /** Applies to the column only, so a narrow screen leaves this preference alone. */
  sidebarCollapsed?: boolean
  onSidebarCollapsedChange?(collapsed: boolean): void
  /** Defaults to the `title` of the sidebar element. */
  sidebarTitle?: string
  /** The category in effect, named in the toolbar while the sidebar is out of sight. */
  sidebarActiveLabel?: string
  /** Tints that name. Set to false for the entry that stands for all records. */
  sidebarActive?: boolean
  /** Conditions that only make sense in the current context, placed above the records. Takes no space when empty. */
  contextBar?: React.ReactNode

  /** Extra buttons at the end of the toolbar. */
  actions?: React.ReactNode
  density?: 'comfortable' | 'compact'
  /** Keeps the header of the list and tree in view while the records scroll in their own frame. */
  stickyHeader?: boolean
  /** Table rendering engine for list and tree modes. Defaults to `'grid'` in browsers and `'native'` in JSDOM. */
  tableEngine?: 'native' | 'grid'
  /** Explicit height for the AG Grid engine. Omit to auto-size to content. */
  gridHeight?: React.CSSProperties['height']
  /** Fires when a user finishes resizing a column in AG Grid list mode. */
  onColumnResized?: (columnKey: string, width: number) => void
  /** Shows the native AG Grid floating filter row (controlled). */
  floatingFilter?: boolean
  /** Initial state of the native AG Grid floating filter row. */
  defaultFloatingFilter?: boolean
  /** Fires when the user toggles the floating filter row. */
  onFloatingFilterChange?: (enabled: boolean) => void
  /** Enables native AG Grid CSV export button in the grid toolbar. */
  exportable?: boolean | CollectionExportConfig
  /** Fires when a user commits an inline cell edit in AG Grid list mode. */
  onCellValueChanged?: (event: CollectionCellValueChangeEvent<T>) => void
  /** Enables a live pinned bottom summary row in AG Grid list mode. */
  summaryRow?: boolean | CollectionSummaryRowConfig
  className?: string
}

/**
 * Resolves the table rendering engine for CollectionView.
 * Explicit `tableEngine` always wins; when omitted, real browsers and Playwright E2E
 * default to `'grid'` (free AG Grid Community v37), while headless JSDOM unit tests
 * default to `'native'` to stay compatible with existing plugin test suites.
 */
export function resolveTableEngine(
  tableEngine?: 'native' | 'grid',
  userAgent?: string,
): 'native' | 'grid' {
  if (tableEngine === 'native' || tableEngine === 'grid') return tableEngine
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  return /jsdom/i.test(ua) ? 'native' : 'grid'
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

function isReversed(def: CollectionFilterDef, [from = '', to = '']: readonly string[]) {
  return !!from && !!to && (def.type === 'date' ? from > to : Number(from) > Number(to))
}

function describe(def: CollectionFilterDef, value: readonly string[], options: readonly CollectionFilterOption[]) {
  if (isRange(def)) {
    const [from, to] = value
    const text = from && to ? `${from} 至 ${to}` : from ? `${from} 起` : `至 ${to}`
    return { short: text, full: text }
  }
  const labels = value.map(key => options.find(option => option.value === key)?.label ?? key)
  return { short: labels[0] + (labels.length > 1 ? ` +${labels.length - 1}` : ''), full: labels.join('、') }
}

/** Equal for filters with the same effect, whatever the order they were chosen in. */
function filterKey(defs: readonly CollectionFilterDef[], values: CollectionFilterValues) {
  return JSON.stringify(Object.keys(values).sort().filter(key => values[key]!.length).map(key => {
    const def = defs.find(entry => entry.key === key)
    return [key, def && isRange(def) ? values[key] : [...values[key]!].sort()]
  }))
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
  const id = React.useId()
  const applied = JSON.stringify(value)
  // A reversed or half-typed range stays here. Only complete ranges reach the query.
  const [draft, setDraft] = React.useState({ applied, bounds: value })
  const bounds = draft.applied === applied ? draft.bounds : value
  const [from = '', to = ''] = bounds
  const type = def.type === 'date' ? 'date' : 'number'
  const invalid = isReversed(def, bounds)
  const labels = type === 'date' ? ['开始日期', '结束日期'] : ['最小值', '最大值']

  function change(index: number, input: HTMLInputElement) {
    const next = index ? [from, input.value] : [input.value, to]
    if (input.validity.badInput || isReversed(def, next)) return setDraft({ applied, bounds: next })
    const range = next.some(Boolean) ? next : []
    setDraft({ applied: JSON.stringify(range), bounds: next })
    onChange(range)
  }

  return <>
    <div className="sw-cv-range">
      {[from, to].map((bound, index) => <label key={index}>{labels[index]}
        <Input type={type} step={type === 'number' ? 'any' : undefined} name={`${def.key}-${index ? 'to' : 'from'}`}
          autoComplete="off" value={bound} aria-invalid={invalid} aria-describedby={invalid ? id : undefined}
          onChange={event => change(index, event.currentTarget)} />
      </label>)}
      {invalid && <span id={id} role="alert">{labels[0]}不能大于{labels[1]}</span>}
    </div>
    {value.length > 0 && <div className="sw-facet-clear">
      <Button size="sm" variant="ghost" onClick={() => { setDraft({ applied: '[]', bounds: [] }); onChange([]) }}>清空范围</Button>
    </div>}
  </>
}

function FilterEditor(control: FilterControl) {
  const { def, value, onChange } = control
  if (isRange(def)) return <RangeFields {...control} />
  return <FacetOptions title={def.label} options={control.countOptions()} value={value} onChange={onChange}
    searchable={def.searchable} searchPlaceholder={`搜索${def.label}…`} />
}

function PinnedFilter({ overflow, ...control }: FilterControl & { overflow: boolean }) {
  const { def, value, options } = control
  const active = value.length > 0
  const text = active ? describe(def, value, options) : undefined
  return <Popover>
    <PopoverTrigger asChild>
      <Button size="sm" variant="outline" className="sw-facet-trigger" data-active={active}
        data-filter={def.key} data-overflow={overflow || undefined} title={text && `${def.label}：${text.full}`}>
        <span>{def.label}{text && <>：<strong>{text.short}</strong></>}</span>
        <IconChevronDown size={14} className="sw-facet-chevron" aria-hidden />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" aria-label={def.label} className="sw-combobox sw-facet-menu">
      <FilterEditor {...control} />
    </PopoverContent>
  </Popover>
}

/** Picks a field first, then edits its condition in place. */
const FilterMenu = React.forwardRef<HTMLButtonElement, React.PropsWithChildren<{
  label: string
  controls: readonly FilterControl[]
}>>(({ label, controls, children }, ref) => {
  const [open, setOpen] = React.useState(false)
  const [key, setKey] = React.useState<string>()
  const content = React.useRef<HTMLDivElement>(null)
  const control = controls.find(({ def }) => def.key === key)

  // Each step replaces the focused element.
  React.useEffect(() => {
    if (open) content.current?.querySelector<HTMLElement>('input, [role="listbox"][tabindex="0"], [cmdk-root]')?.focus()
  }, [open, key])

  return <Popover open={open} onOpenChange={next => { setKey(undefined); setOpen(next) }}>
    <PopoverTrigger asChild>
      <Button ref={ref} size="sm" variant="ghost" className="sw-cv-more" aria-label={label}>{children}</Button>
    </PopoverTrigger>
    <PopoverContent ref={content} align="start" aria-label={control ? control.def.label : label}
      className="sw-combobox sw-facet-menu">
      {control ? <>
        <button type="button" className="sw-cv-back" aria-label="返回筛选字段" onClick={() => setKey(undefined)}>
          <IconArrowLeft size={14} aria-hidden />{control.def.label}
        </button>
        <FilterEditor {...control} />
      </> : <Command label="筛选字段" loop tabIndex={0}>
        <CommandList label="筛选字段">
          {controls.map(({ def, value, options }) => <CommandItem key={def.key} value={':' + def.key} onSelect={() => setKey(def.key)}>
            {def.label}{value.length > 0 && <span className="sw-facet-count">{describe(def, value, options).short}</span>}
          </CommandItem>)}
        </CommandList>
      </Command>}
    </PopoverContent>
  </Popover>
})
FilterMenu.displayName = 'FilterMenu'

function FilterPill({ control, open, overflow, onOpenChange, onRemove }: {
  control: FilterControl
  open: boolean
  /** Hidden, but still measured. */
  overflow: boolean
  onOpenChange(open: boolean): void
  onRemove(): void
}) {
  const { def, value, options } = control
  const text = value.length ? describe(def, value, options) : undefined
  return <span className="sw-cv-pill" data-slot="collection-filter-pill" data-filter={def.key} data-active="true" data-overflow={overflow || undefined}>
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button type="button" title={text && `${def.label}：${text.full}`}>{def.label}{text && <>：<strong>{text.short}</strong></>}</button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={def.label} className="sw-combobox sw-facet-menu">
        <FilterEditor {...control} />
      </PopoverContent>
    </Popover>
    <button type="button" aria-label={`移除${def.label}`} onClick={onRemove}><IconX size={13} aria-hidden /></button>
  </span>
}

const overflowButton = 48
const floating = '[data-radix-popper-content-wrapper], [data-overflow-menu]'
/** Width of a row of elements, except for those the predicate leaves out. */
function rowWidth(row: Element, counts: (child: HTMLElement) => boolean = () => true) {
  const gap = parseFloat(getComputedStyle(row).columnGap) || 0
  return (Array.from(row.children) as HTMLElement[]).filter(child => !child.matches(floating) && counts(child))
    // The search field gives way down to its minimum width.
    .reduce((sum, child) => sum + (parseFloat(getComputedStyle(child).minWidth) || child.offsetWidth) + gap, 0)
}

/** Keeps the filters on one line and names the ones without room. Hosts too narrow for that wrap instead. */
function useSingleLine(toolbar: React.RefObject<HTMLDivElement | null>) {
  const [line, setLine] = React.useState({ narrow: false, hidden: '[]' })
  const measure = React.useCallback(() => {
    const [query, controls] = Array.from(toolbar.current?.children ?? [])
    const width = toolbar.current?.clientWidth
    if (!width || !query || !controls) return
    const filters = Array.from(query.querySelectorAll<HTMLElement>('[data-filter]'), element => ({
      key: element.dataset.filter!, width: element.offsetWidth + 8,
      // Conditions in effect stay longest, and an open editor keeps its anchor.
      rank: element.getAttribute('aria-expanded') === 'true' ? 0 : element.dataset.active === 'true' ? 1 : 2,
    })).sort((a, b) => a.rank - b.rank)
    let room = width - rowWidth(controls) - rowWidth(query, child => !child.matches('[data-filter], .sw-cv-pills')) - 8
    let hidden: string[] = []
    if (filters.reduce((sum, filter) => sum + filter.width, 0) > room) {
      room -= overflowButton
      const first = filters.findIndex(filter => (room -= filter.width) < 0)
      hidden = filters.slice(first < 0 ? filters.length : first).map(filter => filter.key)
    }
    const narrow = width < 640 || hidden.length > 0 && hidden.length === filters.length
    const next = { narrow, hidden: JSON.stringify(narrow ? [] : hidden) }
    setLine(previous => previous.narrow === next.narrow && previous.hidden === next.hidden ? previous : next)
  }, [toolbar])
  React.useLayoutEffect(measure)
  React.useEffect(() => {
    if (!toolbar.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(toolbar.current)
    return () => observer.disconnect()
  }, [toolbar, measure])
  return line
}

const narrowViewport = 960
/** Below this width a sidebar leaves too little room for the records, whatever the viewport. */
const narrowHost = 720

function useNarrow(root: React.RefObject<HTMLElement | null>, enabled: boolean) {
  const [narrow, setNarrow] = React.useState(false)
  React.useLayoutEffect(() => {
    if (!enabled) return
    const measure = () => {
      const width = root.current?.clientWidth
      setNarrow(window.innerWidth <= narrowViewport || (!!width && width < narrowHost))
    }
    measure()
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    if (root.current) observer?.observe(root.current)
    return () => {
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [root, enabled])
  return enabled && narrow
}

/** Sorting and columns in one place. Headers in the list offer the same sorting. */
function DisplayMenu({ sortOptions, sort, showSort, onSortChange, columns, defaultColumns, onColumnsChange, onColumnMove, onResetOrder, hasOrderChanges, onPinToggle, onResetPins, hasPinChanges, floatingFilter, onFloatingFilterChange }: {
  sortOptions: readonly CollectionSortOption[]
  sort: CollectionSort | null
  /** Name the sorting on the button when no header shows it. */
  showSort: boolean
  onSortChange(sort: CollectionSort | null): void
  columns: readonly { key: string; label: string; locked: boolean; visible: boolean; pinned?: 'left' | 'right' }[]
  defaultColumns: readonly string[]
  onColumnsChange(keys: readonly string[]): void
  onColumnMove?(key: string, delta: -1 | 1): void
  onResetOrder?(): void
  hasOrderChanges?: boolean
  onPinToggle?(key: string): void
  onResetPins?(): void
  hasPinChanges?: boolean
  floatingFilter?: boolean
  onFloatingFilterChange?(enabled: boolean): void
}) {
  const current = sortOptions.find(option => option.key === sort?.key)
  const Direction = sort?.direction === 'desc' ? IconArrowDown : IconArrowUp
  // Stay open so that several settings can be changed in one go.
  const keepOpen = (event: Event) => event.preventDefault()
  const shown = columns.filter(column => column.visible).map(column => column.key)
  const isDefault = columns.every(({ key, locked, visible }) => locked || visible === defaultColumns.includes(key))
    && !hasPinChanges
    && !hasOrderChanges
  return <DropdownMenu>
    {/* Keep the button slot, which carries the shared control styles. */}
    <DropdownMenuTrigger asChild data-slot="button">
      <Button size="sm" variant="outline"><IconSlidersHorizontal size={15} aria-hidden />显示
        {showSort && current && <> · {current.label}<Direction size={13} role="img"
          aria-label={sort?.direction === 'desc' ? '降序' : '升序'} /></>}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" aria-label="显示" className="sw-column-menu sw-cv-sort">
      {sortOptions.length > 0 && <>
        <DropdownMenuLabel>排序</DropdownMenuLabel>
        <DropdownMenuRadioGroup aria-label="排序字段" value={current?.key ?? ''}
          onValueChange={key => onSortChange(key ? { key, direction: sort?.direction ?? 'asc' } : null)}>
          <DropdownMenuRadioItem value="" onSelect={keepOpen}>默认顺序</DropdownMenuRadioItem>
          {sortOptions.map(({ key, label }) =>
            <DropdownMenuRadioItem key={key} value={key} onSelect={keepOpen}>{label}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup aria-label="排序方向" value={current ? sort?.direction : ''}
          onValueChange={direction => current && onSortChange({ key: current.key, direction: direction as CollectionSort['direction'] })}>
          <DropdownMenuRadioItem value="asc" disabled={!current} onSelect={keepOpen}>升序</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="desc" disabled={!current} onSelect={keepOpen}>降序</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </>}
      {columns.length > 0 && <>
        {sortOptions.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuLabel>显示列</DropdownMenuLabel>
        {columns.map(({ key, label, locked, visible, pinned }, index) => (
          <div key={key} className="sw-cv-col-row" data-slot="collection-column-row" data-column-key={key}>
            <DropdownMenuCheckboxItem
              className="sw-cv-col-check"
              checked={visible}
              disabled={locked}
              onSelect={keepOpen}
              onCheckedChange={checked => onColumnsChange(checked ? [...shown, key] : shown.filter(entry => entry !== key))}
            >
              <span className="sw-menu-label">{label}</span>
              {locked && <IconLock size={13} aria-hidden />}
            </DropdownMenuCheckboxItem>
            {(onColumnMove || (onPinToggle && visible)) && (
              <div className="sw-cv-col-actions" data-slot="collection-column-actions">
                {onColumnMove && !locked && (
                  <>
                    <button
                      type="button"
                      className="sw-cv-reorder-btn"
                      data-slot="collection-column-move-up"
                      aria-label={`上移${label}`}
                      title="上移"
                      disabled={index === 0 || columns[index - 1]?.locked}
                      onPointerDown={event => { event.preventDefault(); event.stopPropagation() }}
                      onClick={event => { event.preventDefault(); event.stopPropagation(); onColumnMove(key, -1) }}
                    >
                      <IconChevronUp size={12} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="sw-cv-reorder-btn"
                      data-slot="collection-column-move-down"
                      aria-label={`下移${label}`}
                      title="下移"
                      disabled={index === columns.length - 1}
                      onPointerDown={event => { event.preventDefault(); event.stopPropagation() }}
                      onClick={event => { event.preventDefault(); event.stopPropagation(); onColumnMove(key, 1) }}
                    >
                      <IconChevronDown size={12} aria-hidden />
                    </button>
                  </>
                )}
                {onPinToggle && visible && (
                  <button
                    type="button"
                    className="sw-cv-pin-btn"
                    aria-label={pinned ? `取消冻结${label}` : `冻结${label}到左侧`}
                    title={pinned ? '取消冻结' : '冻结到左侧'}
                    data-pinned={pinned || undefined}
                    onPointerDown={event => { event.preventDefault(); event.stopPropagation() }}
                    onClick={event => { event.preventDefault(); event.stopPropagation(); onPinToggle(key) }}
                  >
                    {pinned ? <IconPinOff size={12} aria-hidden /> : <IconPin size={12} aria-hidden />}
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
        {!isDefault && <DropdownMenuItem onSelect={() => { onColumnsChange(defaultColumns); onResetOrder?.(); onResetPins?.() }}>恢复默认列</DropdownMenuItem>}
      </>}
      {onFloatingFilterChange && <>
        {(sortOptions.length > 0 || columns.length > 0) && <DropdownMenuSeparator />}
        <DropdownMenuCheckboxItem
          checked={Boolean(floatingFilter)}
          data-slot="grid-floating-filter-toggle"
          onSelect={keepOpen}
          onCheckedChange={checked => onFloatingFilterChange(checked === true)}
        >
          <span className="sw-menu-label">显示列筛选行</span>
        </DropdownMenuCheckboxItem>
      </>}
    </DropdownMenuContent>
  </DropdownMenu>
}

const modeOptions: Record<CollectionDisplayMode, { label: string; text: string }> = {
  list: { label: '列表视图', text: '列表' },
  cards: { label: '卡片视图', text: '卡片' },
  tree: { label: '树表视图', text: '树表' },
  board: { label: '看板视图', text: '看板' },
  gantt: { label: '甘特图视图', text: '甘特图' },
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
      const { label, text } = modeOptions[mode]
      const active = mode === value
      return <button key={mode} type="button" role="radio" aria-checked={active} aria-label={label} title={label}
        tabIndex={active ? 0 : -1} data-active={active || undefined} className="sw-view-mode-btn"
        onClick={() => onChange(mode)} onKeyDown={event => navigate(event, index)}>
        {text}
      </button>
    })}
  </div>
}

/* -------------------------------------------------------------------------- */
/*  Built-in list                                                             */
/* -------------------------------------------------------------------------- */

const interactive = 'button, a, input, select, textarea, label, [role="button"], [role^="menu"], [contenteditable]'

function cell<T>(column: CollectionColumnOption<T>, item: T): React.ReactNode {
  return column.render ? column.render(item) : valuesOf({ key: column.key }, item).join('、') || <CellEmpty />
}

function CollectionTable<T>({ label, items, getItemId, primaryKey, sort, sortKeys, onSortChange, selectable, canOpen, page,
  stickyHeader, context }: {
  label: string
  items: readonly T[]
  getItemId(item: T): string
  primaryKey?: string
  sort: CollectionSort | null
  sortKeys: readonly string[]
  onSortChange(sort: CollectionSort | null): void
  selectable: boolean
  canOpen: boolean
  /** Changing it scrolls back to the first row. */
  page: number
  stickyHeader?: boolean
  context: CollectionRenderContext<T>
}) {
  const { columns, activeId, onOpen, selectedIds, onSelectedIdsChange } = context
  const ids = items.map(getItemId)
  const checked = ids.filter(id => selectedIds.includes(id))
  const table = React.useRef<HTMLTableElement>(null)
  React.useEffect(() => { table.current?.parentElement?.scrollTo?.({ top: 0 }) }, [page])
  return <Table ref={table} aria-label={label} className="sw-cv-table" stickyHeader={stickyHeader}>
    <TableHeader><TableRow>
      {selectable && <TableHead scope="col" className="sw-cv-check">
        <Checkbox aria-label="全选本页" checked={checked.length === ids.length || (checked.length ? 'indeterminate' : false)}
          onCheckedChange={all => onSelectedIdsChange(all === true
            ? [...new Set([...selectedIds, ...ids])] : selectedIds.filter(id => !ids.includes(id)))} />
      </TableHead>}
      {columns.map(column => {
        const key = column.sortKey ?? column.key
        const direction = sort?.key === key ? sort.direction : undefined
        return <TableHead key={column.key} scope="col" align={column.align} aria-sort={ariaSort(direction)}>
          {sortKeys.includes(key)
            ? <TableSortButton direction={direction} onSort={next => onSortChange(next && { key, direction: next })}>
              {column.label}
            </TableSortButton>
            : column.label}
        </TableHead>
      })}
    </TableRow></TableHeader>
    <TableBody>
      {items.map((item, index) => {
        const id = ids[index]!
        const selected = selectedIds.includes(id)
        const [name = id] = primaryKey ? valuesOf({ key: primaryKey }, item) : []
        return <TableRow key={id} data-selected={selected || activeId === id} onClick={canOpen ? event => {
          if (event.defaultPrevented || (event.target as Element).closest(interactive)) return
          // Rows cannot hold the focus. Leave it on the button, where closing the drawer returns.
          event.currentTarget.querySelector<HTMLElement>('.sw-cv-open')?.focus({ preventScroll: true })
          onOpen(item)
        } : undefined}>
          {selectable && <TableCell className="sw-cv-check">
            <Checkbox aria-label={`选择${name}`} checked={selected} onCheckedChange={next =>
              onSelectedIdsChange(next === true ? [...selectedIds, id] : selectedIds.filter(entry => entry !== id))} />
          </TableCell>}
          {columns.map(column => <TableCell key={column.key} align={column.align}>
            {canOpen && column.key === primaryKey
              ? <button type="button" className="sw-cv-open" data-record-id={id} aria-haspopup="dialog" onClick={() => onOpen(item)}>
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

const LazyGanttTimeline = React.lazy(() =>
  import('./gantt-timeline').then(mod => ({ default: mod.GanttTimeline })),
)

const LazyCollectionGridList = React.lazy(() =>
  import('./collection-grid-adapter').then(mod => ({ default: mod.CollectionGridList })),
) as <T>(props: import('./collection-grid-adapter').CollectionGridListProps<T>) => React.ReactElement | null

const LazyCollectionGridTree = React.lazy(() =>
  import('./collection-grid-adapter').then(mod => ({ default: mod.CollectionGridTree })),
) as <T>(props: import('./collection-grid-adapter').CollectionGridTreeProps<T>) => React.ReactElement | null

/** A complete collection page: views, query toolbar, records, bulk actions and a detail drawer. */
export function CollectionView<T>(props: CollectionViewProps<T>) {
  const {
    label, items, getItemId, manual = false, totalCount, views = [], searchable = true,
    searchPlaceholder = '搜索…', getSearchText, filters: defs = [], sortOptions = [],
    columns, modes = ['list'], tree, board, gantt, renderers, pageSize, footer, bulkActions, actions, density, className,
    renderDetail, getDetailProps, onActiveIdChange, loading, loadingMessage, error, onRetry, stickyHeader,
    tableEngine, gridHeight, onColumnResized,
    floatingFilter: propFloatingFilter, defaultFloatingFilter = false, onFloatingFilterChange,
    exportable, onCellValueChanged, summaryRow,
    emptyTitle, emptyDescription, emptyAction, sidebar, sidebarCollapsible = true, sidebarActiveLabel,
    sidebarActive = !!sidebarActiveLabel, contextBar, contextKey, onClearAllFilters, searchMode,
    filterRail, filterRailOpen, defaultFilterRailOpen = false, onFilterRailOpenChange, filterRailTitle,
    selectableModes, cardSelectable = false,
  } = props
  const resolvedTableEngine = resolveTableEngine(tableEngine)
  const searchTextOf = getSearchText ?? defaultSearchText
  const failed = hasCollectionError(error)
  const [floatingFilter, setFloatingFilter] = useControlled(propFloatingFilter, defaultFloatingFilter, onFloatingFilterChange)
  const filterRailEnabled = Boolean(filterRail || filterRailOpen !== undefined || defaultFilterRailOpen)
  const [railOpen, setRailOpen] = useControlled(filterRailOpen, defaultFilterRailOpen, onFilterRailOpenChange)
  const [pinnedOverrides, setPinnedOverrides] = React.useState<Readonly<Record<string, 'left' | 'right' | null>>>({})
  const hasPinChanges = Object.keys(pinnedOverrides).length > 0
  const toggleColumnPin = (key: string) => {
    const col = columnOptions.find(entry => entry.key === key)
    const current = key in pinnedOverrides ? pinnedOverrides[key] : (col?.pinned ?? null)
    const next = current ? null : 'left'
    setPinnedOverrides(prev => {
      if (next === (col?.pinned ?? null)) {
        const { [key]: _, ...rest } = prev
        return rest
      }
      return { ...prev, [key]: next }
    })
  }

  const columnOptions: readonly CollectionColumnOption<T>[] = columns ?? tree?.columns ?? []
  const primaryKey = columns && (columns.find(column => column.primary) ?? columns[0])?.key
  const defaultColumnOrder = columnOptions.map(column => column.key)
  const defaults = {
    sort: props.defaultSort ?? null,
    columns: props.defaultVisibleColumns ?? columnOptions.filter(column => !column.defaultHidden).map(column => column.key),
    mode: props.defaultDisplayMode ?? modes[0],
  }

  // Saved views need a way back to all records.
  const presetViews = views.length || !props.savedViews?.length ? views : [{ id: 'all', label: '全部' }]
  const presets = presetViews.map(({ id, label, count, state }): CollectionSavedView =>
    ({ id, label, count, value: { ...state, scope: id } }))
  const [savedViews, setSavedViews] = useControlled<readonly CollectionSavedView[]>(props.savedViews, [],
    next => props.onSavedViewsChange?.([...next]))
  const [viewId, setViewId] = React.useState(props.defaultViewId ?? presets[0]?.id)
  const view = [...presets, ...savedViews].find(entry => entry.id === viewId) ?? presets[0]
  const scope = view?.value.scope

  const [search, setSearch] = useControlled(props.search, props.defaultSearch ?? view?.value.search ?? '', props.onSearchChange)
  const [filterValues, setFilterValues] = useControlled<CollectionFilterValues>(props.filterValues,
    props.defaultFilterValues ?? view?.value.filters ?? {}, props.onFilterValuesChange)
  const [sort, setSort] = useControlled<CollectionSort | null>(props.sort,
    props.defaultSort ?? view?.value.sort ?? null, props.onSortChange)
  const [visibleKeys, setVisibleKeys] = useControlled<readonly string[]>(props.visibleColumns,
    props.defaultVisibleColumns ?? view?.value.columns ?? defaults.columns, props.onVisibleColumnsChange)
  const [columnOrder, setColumnOrder] = useControlled<readonly string[]>(props.columnOrder,
    props.defaultColumnOrder ?? view?.value.columnOrder ?? defaultColumnOrder, props.onColumnOrderChange)
  const [requestedMode, setMode] = useControlled<CollectionDisplayMode>(props.displayMode,
    props.defaultDisplayMode ?? view?.value.mode ?? defaults.mode, props.onDisplayModeChange)
  const [selection, setSelection] = useControlled<readonly string[]>(props.selectedIds, [], props.onSelectedIdsChange)
  const [activeId, setActiveId] = useControlled<string | null>(props.activeId, props.defaultActiveId ?? null, onActiveIdChange)
  const [offset, setOffset] = useControlled(props.offset, 0, props.onPageChange)
  const [editing, setEditing] = React.useState<string>()
  const [treeOrder, setTreeOrder] = React.useState<readonly string[]>()
  // The order in force when a view without its own sorting was opened.
  const [carriedSort, setCarriedSort] = React.useState(sort)
  const toolbar = React.useRef<HTMLDivElement>(null)
  const searchInput = React.useRef<HTMLInputElement>(null)
  const moreFilters = React.useRef<HTMLButtonElement>(null)
  const gridExportRef = React.useRef<(() => void) | null>(null)

  /* Sidebar ---------------------------------------------------------------- */

  const hasSidebar = !!sidebar
  const { title: ownTitle, width: ownWidth } = React.isValidElement<{ title?: unknown; width?: unknown }>(sidebar)
    ? sidebar.props : {} as { title?: unknown; width?: unknown }
  const sidebarTitle = props.sidebarTitle ?? (typeof ownTitle === 'string' ? ownTitle : '分类目录')
  const sidebarWidth = typeof ownWidth === 'number' ? ownWidth : defaultSidebarWidth
  const [collapsed, setCollapsed] = useControlled(props.sidebarCollapsed, false, props.onSidebarCollapsedChange)
  const [sheetOpen, setSheetOpen] = React.useState(false)
  const root = React.useRef<HTMLDivElement>(null)
  const narrow = useNarrow(root, hasSidebar)
  const sidebarColumn = React.useRef<HTMLDivElement>(null)
  const sidebarEntry = React.useRef<HTMLButtonElement>(null)
  const sidebarAction = React.useRef<HTMLButtonElement>(null)
  const expandedBranches = React.useRef<ReadonlySet<string>>()
  const slot = React.useMemo(() => ({ expanded: expandedBranches, onChoose: () => setSheetOpen(false) }), [])
  // A sidebar of another kind cannot report a choice, but its label changes with it.
  React.useEffect(() => setSheetOpen(false), [narrow, sidebarActiveLabel])

  /** What stands in for a part of the sidebar that went away, whichever of them is there. */
  const sidebarStop = () => sidebarEntry.current ?? sidebarAction.current
    ?? root.current?.querySelector<HTMLElement>('.sw-cv-sidebar:not([aria-hidden]) [role="treeitem"][tabindex="0"]') ?? searchInput.current
  const handover = React.useRef(false)
  // Read before the commit, which may remove the element in focus.
  const heldFocus = [sidebarEntry, sidebarColumn].some(({ current }) => current?.contains(document.activeElement))
  React.useLayoutEffect(() => {
    const land = () => sidebarStop()?.focus({ preventScroll: true })
    setInert(sidebarColumn.current, collapsed, land)
    if ((heldFocus || handover.current) && !sidebarEntry.current?.contains(document.activeElement)) land()
    handover.current = false
  }, [collapsed, narrow, hasSidebar])
  function fold(next: boolean) {
    handover.current = true
    setCollapsed(next)
  }

  const mode = modes.includes(requestedMode) ? requestedMode : modes[0]
  const [externalTreeControls, setExternalTreeControls] = React.useState({ presets: false, quickFilters: false })
  React.useLayoutEffect(() => {
    if (mode !== 'tree' || !tree) return
    const el = root.current
    const parent = el?.parentElement
    if (!el || !parent) return
    const hasExternal = (selector: string) =>
      Array.from(parent.querySelectorAll(selector)).some(node => !el.contains(node))
    const presets = hasExternal('[data-slot="tree-column-presets"], [data-slot="tree-column-preset"]')
    const quickFilters = hasExternal('[data-slot="tree-quick-filters"], [data-slot="tree-quick-filter"]')
    setExternalTreeControls(prev =>
      prev.presets === presets && prev.quickFilters === quickFilters ? prev : { presets, quickFilters },
    )
  }, [mode, tree?.columnPresets?.length, tree?.quickFilters?.length])

  /* Query ------------------------------------------------------------------ */

  function passes(item: T, state: CollectionViewState, except?: string) {
    const terms = searchTerms(state.search, searchMode)
    return (views.find(preset => preset.id === state.scope)?.matches?.(item) ?? true)
      && (!terms.length || matchesTerms(searchTextOf(item), terms))
      && defs.every(def => def.key === except || accepts(def, item, state.filters?.[def.key]))
  }

  const query: CollectionViewState = { search, filters: filterValues, scope }
  const sorting = sortOptions.find(option => option.key === sort?.key)
  let matched = items
  if (!manual) {
    matched = items.filter(item => passes(item, query))
    if (sort && sorting) matched = [...matched].sort(compareItems(sorting, sort.direction))
  }

  function changeSearch(next: string) { setSearch(next); setOffset(0) }
  function changeFilters(next: CollectionFilterValues) { setFilterValues(next); setOffset(0) }
  function changeSort(next: CollectionSort | null) { setSort(next); setOffset(0) }
  function changeFilter(key: string, value: readonly string[]) {
    const { [key]: _, ...next } = filterValues
    changeFilters(value.length ? { ...next, [key]: value } : next)
  }

  /* Views ------------------------------------------------------------------ */

  const baseline = {
    search: view?.value.search ?? '',
    filters: view?.value.filters ?? {},
    sort: view?.value.sort !== undefined ? view.value.sort : carriedSort,
  }
  const queryChanged = search.trim() !== baseline.search.trim()
    || filterKey(defs, filterValues) !== filterKey(defs, baseline.filters)
  const viewColumns = view?.value.columns
  const viewChanged = queryChanged || sort?.key !== baseline.sort?.key || sort?.direction !== baseline.sort?.direction
    // Columns and display mode count once a view sets them. Otherwise they are a personal preference.
    || (!!viewColumns && columnOptions.some(({ key }) => viewColumns.includes(key) !== visibleKeys.includes(key)))
    || (!!view?.value.mode && view.value.mode !== mode)

  function applyQuery(next: { search: string; filters: CollectionFilterValues }) {
    changeSearch(next.search)
    changeFilters(next.filters)
    // The button that was pressed disappears.
    const target = searchInput.current ?? toolbar.current?.querySelector<HTMLElement>('button:not(.sw-cv-entry)')
    target?.focus()
  }
  const resetQuery = () => applyQuery(baseline)
  function clearQuery() {
    applyQuery({ search: '', filters: {} })
    onClearAllFilters?.()
  }
  // Conditions in the context bar stay unless the host clears them too.
  const clearLabel = contextBar && !onClearAllFilters ? '清除搜索与通用筛选' : '清除全部筛选'

  function discardViewChanges() {
    changeSearch(baseline.search)
    changeFilters(baseline.filters)
    changeSort(baseline.sort)
    if (viewColumns) setVisibleKeys(viewColumns)
    if (view?.value.mode) setMode(view.value.mode)
  }

  function selectView(next: CollectionSavedView) {
    const { value } = next
    // Layout set by a view ends with it. Layout chosen by hand carries over.
    function layout<K extends 'sort' | 'columns' | 'mode'>(key: K, current: CollectionViewState[K]) {
      return value[key] !== undefined ? value[key]! : view?.value[key] !== undefined ? defaults[key] : current!
    }
    const nextSort = layout('sort', sort) as CollectionSort | null
    setViewId(next.id)
    changeSearch(value.search ?? '')
    changeFilters(value.filters ?? {})
    changeSort(nextSort)
    setCarriedSort(nextSort)
    setVisibleKeys(layout('columns', visibleKeys) as readonly string[])
    setMode(layout('mode', mode) as CollectionDisplayMode)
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
  const line = useSingleLine(toolbar)
  const hiddenKeys: string[] = JSON.parse(line.hidden)
  const isOverflow = ({ def }: FilterControl) => hiddenKeys.includes(def.key) && def.key !== editing
  const pinned = controls.filter(control => control.pinned)
  const overflow = [...pinned, ...pills].filter(isOverflow)

  /* Presentation ----------------------------------------------------------- */

  const locked = (column: CollectionColumnOption<T>) => !!column.locked || column.key === primaryKey
  const orderedColumnOptions = React.useMemo(() => {
    if (!columnOrder.length) return columnOptions
    const byKey = new Map(columnOptions.map(column => [column.key, column]))
    const orderedList: CollectionColumnOption<T>[] = []
    const seen = new Set<string>()
    for (const key of columnOrder) {
      const col = byKey.get(key)
      if (col && !seen.has(key)) {
        orderedList.push(col)
        seen.add(key)
      }
    }
    for (const col of columnOptions) {
      if (!seen.has(col.key)) orderedList.push(col)
    }
    return orderedList
  }, [columnOptions, columnOrder])
  const hasOrderChanges = orderedColumnOptions.some((column, index) => column.key !== defaultColumnOrder[index])
  const moveColumn = (key: string, delta: -1 | 1) => {
    const keys = orderedColumnOptions.map(column => column.key)
    const index = keys.indexOf(key)
    const targetIndex = index + delta
    if (index < 0 || targetIndex < 0 || targetIndex >= keys.length) return
    if (locked(orderedColumnOptions[index]!) || locked(orderedColumnOptions[targetIndex]!)) return
    const next = [...keys]
    const [moved] = next.splice(index, 1)
    next.splice(targetIndex, 0, moved!)
    setColumnOrder(next)
  }
  const visible = orderedColumnOptions
    .filter(column => locked(column) || visibleKeys.includes(column.key))
    .map(column => (column.key in pinnedOverrides
      ? { ...column, pinned: pinnedOverrides[column.key] ?? undefined }
      : column))
  const hidden = new Set(orderedColumnOptions.filter(column => !locked(column) && !visibleKeys.includes(column.key)).map(column => column.key))

  const constrained = conditions > 0 || !!views.find(preset => preset.id === scope)?.matches
  const nodes = mode !== 'tree' || !tree ? [] : manual ? tree.nodes : pruneTree(tree.nodes,
    new Map(matched.map((item, index) => [getItemId(item), index])), !constrained, !!sorting)
  const ganttRank = mode === 'gantt' && gantt && !manual
    ? new Map(matched.map((item, index) => [getItemId(item), index]))
    : undefined
  const ganttItems = !gantt || mode !== 'gantt' ? []
    : !ganttRank ? gantt.items
      : (() => {
        const filtered = gantt.items.filter(item => ganttRank.has(item.id))
        return sorting ? [...filtered].sort((a, b) => ganttRank.get(a.id)! - ganttRank.get(b.id)!) : filtered
      })()
  const ganttDependencies = gantt?.dependencies && ganttRank && constrained
    ? gantt.dependencies.filter(dep => ganttRank.has(dep.fromId) && ganttRank.has(dep.toId))
    : gantt?.dependencies
  // The drawer steps through records in the order they appear. Folded rows of the tree are not on display.
  const ordered = mode === 'tree' && tree ? flatten(nodes)
    : mode === 'board' && board ? board.columns.flatMap(column => matched.filter(item => board.getColumnId(item) === column.id))
      : matched

  const usesTreeTable = mode === 'tree' && !!tree && !renderers?.tree
  const byId = usesTreeTable && treeOrder ? new Map(ordered.map(item => [getItemId(item), item])) : undefined
  const steps = byId ? treeOrder!.flatMap(id => byId.has(id) ? [byId.get(id)!] : []) : ordered

  const serverPaged = manual && !!pageSize && (props.offset !== undefined || !!props.onPageChange)
  const paged = !manual && !!pageSize && (mode === 'list' || mode === 'cards') && ordered.length > pageSize
  const start = serverPaged ? offset : paged ? Math.min(offset, Math.floor((ordered.length - 1) / pageSize) * pageSize) : 0
  const page = paged ? ordered.slice(start, start + pageSize) : ordered

  // Hidden records must not be edited, whichever side the query was changed from.
  const queryKey = JSON.stringify([contextKey, scope, search.trim(), filterKey(defs, filterValues)])
  const listKey = queryKey + JSON.stringify(sort)
  const selectionKey = manual ? listKey + ':' + start : queryKey
  const previous = React.useRef({ listKey, selectionKey })
  React.useLayoutEffect(() => {
    const last = previous.current
    previous.current = { listKey, selectionKey }
    if (last.selectionKey !== selectionKey && selection.length) setSelection([])
    if (last.listKey !== listKey && props.offset === undefined) setOffset(0)
  }, [listKey, selectionKey])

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
  // Records on display may be outdated until the request succeeds.
  const blocked = failed ? '加载失败，暂不能批量操作' : loading ? '正在更新，暂不能批量操作' : undefined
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

  const cardsSelectable = Boolean(bulkActions && (cardSelectable || selectableModes?.includes('cards')))
  const boardSelectable = Boolean(bulkActions && (board?.selectable || selectableModes?.includes('board')))

  function renderBody() {
    const custom = renderers?.[mode]
    if (custom) return custom(page, context)
    if (mode === 'tree' && tree) {
      const treeColsByKey = new Map(tree.columns.map(column => [column.key, column]))
      const seenTreeKeys = new Set<string>()
      const orderedTreeColumns: typeof tree.columns[number][] = []
      for (const column of orderedColumnOptions) {
        const treeCol = treeColsByKey.get(column.key)
        if (treeCol && !seenTreeKeys.has(treeCol.key)) {
          orderedTreeColumns.push(treeCol)
          seenTreeKeys.add(treeCol.key)
        }
      }
      for (const treeCol of tree.columns) {
        if (!seenTreeKeys.has(treeCol.key)) orderedTreeColumns.push(treeCol)
      }
      const visibleTreeColumns = orderedTreeColumns.filter(column => !hidden.has(column.key))
      if (resolvedTableEngine === 'grid') {
        return <React.Suspense fallback={
          <div className="sw-rc-state sw-rc-state-loading sw-loading" data-slot="collection-grid-loading" role="status" aria-busy="true">
            <span>正在加载表格…</span>
          </div>
        }>
          <LazyCollectionGridTree
            label={label}
            tree={tree}
            nodes={nodes}
            columns={visibleTreeColumns}
            activeId={canOpen ? activeId : null}
            canOpen={canOpen}
            onSelect={node => context.onOpen(node.data)}
            revealIds={constrained ? matched.map(getItemId) : tree.revealIds}
            onVisibleIdsChange={ids => { setTreeOrder(ids); tree.onVisibleIdsChange?.(ids) }}
            density={density}
            height={gridHeight}
            selectable={!!bulkActions}
            selectedIds={context.selectedIds}
            onSelectedIdsChange={context.onSelectedIdsChange}
            quickFilterText={manual || getSearchText ? undefined : search}
            floatingFilter={floatingFilter}
            onFloatingFilterChange={setFloatingFilter}
            exportable={exportable}
            exportRef={gridExportRef}
            hideColumnPresets={externalTreeControls.presets}
            hideQuickFilters={externalTreeControls.quickFilters}
          />
        </React.Suspense>
      }
      return <HierarchyTreeTable aria-label={label} density={density} {...tree}
        columnPresets={externalTreeControls.presets ? undefined : tree.columnPresets}
        quickFilters={externalTreeControls.quickFilters ? undefined : tree.quickFilters}
        nodes={nodes}
        columns={visibleTreeColumns} stickyHeader={stickyHeader ?? tree.stickyHeader}
        revealIds={constrained ? matched.map(getItemId) : tree.revealIds}
        onVisibleIdsChange={ids => { setTreeOrder(ids); tree.onVisibleIdsChange?.(ids) }}
        selectedId={canOpen ? activeId : undefined} onSelect={node => context.onOpen(node.data)} />
    }
    if (mode === 'board' && board) {
      return <StageKanbanBoard aria-label={label} {...board} items={matched} getItemId={getItemId} getCardProps={cardProps}
        selectedId={activeId} onSelectItem={canOpen ? context.onOpen : undefined}
        selectable={boardSelectable || board.selectable}
        selectedIds={boardSelectable ? context.selectedIds : board.selectedIds}
        onSelectedIdsChange={boardSelectable ? context.onSelectedIdsChange : board.onSelectedIdsChange} />
    }
    if (mode === 'gantt' && gantt) {
      return <React.Suspense fallback={
        <div className="sw-rc-state sw-rc-state-loading sw-loading" data-slot="collection-gantt-loading" role="status" aria-busy="true">
          <span>正在加载甘特图…</span>
        </div>
      }>
        <LazyGanttTimeline
          {...gantt}
          items={ganttItems}
          dependencies={ganttDependencies}
          selectedItemId={canOpen ? activeId : gantt.selectedItemId}
          onSelectItem={canOpen || gantt.onSelectItem ? item => {
            if (canOpen) open(item.id)
            gantt.onSelectItem?.(item)
          } : undefined}
        />
      </React.Suspense>
    }
    if (mode === 'cards') {
      return <div className="sw-rc-grid">
        {page.map(item => {
          const id = getItemId(item)
          if (!cardsSelectable) {
            return <RecordCard key={id} {...cardProps(item)} selected={activeId === id}
              onClick={canOpen ? () => open(id) : undefined} />
          }
          const checked = context.selectedIds.includes(id)
          const propsForCard = cardProps(item)
          const cardLabel = typeof propsForCard.title === 'string' ? propsForCard.title : id
          return <div key={id} className="sw-cv-card-selectable" data-slot="collection-card-selectable">
            <span className="sw-cv-card-check" onClick={event => event.stopPropagation()}>
              <Checkbox
                aria-label={`选择${cardLabel}`}
                checked={checked}
                onCheckedChange={next => context.onSelectedIdsChange(
                  next === true
                    ? (context.selectedIds.includes(id) ? context.selectedIds : [...context.selectedIds, id])
                    : context.selectedIds.filter(entry => entry !== id),
                )}
              />
            </span>
            <RecordCard {...propsForCard} selected={activeId === id || checked}
              onClick={canOpen ? () => open(id) : undefined} />
          </div>
        })}
      </div>
    }
    if (resolvedTableEngine === 'grid') {
      return <React.Suspense fallback={
        <div className="sw-rc-state sw-rc-state-loading sw-loading" data-slot="collection-grid-loading" role="status" aria-busy="true">
          <span>正在加载表格…</span>
        </div>
      }>
        <LazyCollectionGridList
          label={label}
          items={page}
          getItemId={getItemId}
          columns={context.columns}
          primaryKey={primaryKey}
          sort={sort}
          sortKeys={sortOptions.map(option => option.key)}
          onSortChange={changeSort}
          selectable={!!bulkActions}
          canOpen={canOpen}
          activeId={context.activeId}
          onOpen={context.onOpen}
          selectedIds={context.selectedIds}
          onSelectedIdsChange={context.onSelectedIdsChange}
          density={density}
          height={gridHeight}
          onColumnResized={onColumnResized}
          floatingFilter={floatingFilter}
          onFloatingFilterChange={setFloatingFilter}
          exportable={exportable}
          exportRef={gridExportRef}
          onCellValueChanged={onCellValueChanged}
          summaryRow={summaryRow}
          quickFilterText={manual || getSearchText ? undefined : search}
        />
      </React.Suspense>
    }
    return <CollectionTable label={label} items={page} getItemId={getItemId} primaryKey={primaryKey} sort={sort}
      sortKeys={sortOptions.map(option => option.key)} onSortChange={changeSort} page={start} stickyHeader={stickyHeader}
      selectable={!!bulkActions} canOpen={canOpen} context={context} />
  }

  const total = manual ? totalCount ?? items.length : items.length
  const firstPreset = presets[0]
  const hasViewsBar = !!firstPreset
  const isFiltered = conditions > 0 || (!manual && matched.length < total)
  const hideCount = failed || (loading && !items.length)
    || (hasViewsBar && !queryChanged && conditions === 0 && (manual || matched.length === total))
  const countText = hideCount ? '' : isFiltered
    ? (manual ? `筛选出 ${total} 条` : `筛选出 ${matched.length} / ${total} 条`)
    : `共 ${total} 条`
  const menuColumns = (mode === 'list' || mode === 'tree') && orderedColumnOptions.length > 1 ? orderedColumnOptions : []
  const isGridListMode = resolvedTableEngine === 'grid' && mode === 'list' && !renderers?.list
  const isGridTreeMode = resolvedTableEngine === 'grid' && mode === 'tree' && !!tree && !renderers?.tree
  const hasFilterableGridColumns = (isGridListMode && columnOptions.some(column => Boolean(column.filter)))
    || isGridTreeMode
  const canExportGrid = (isGridListMode || isGridTreeMode) && Boolean(exportable)
  const exportLabel = typeof exportable === 'object' && exportable?.label ? exportable.label : '导出'
  const sortedInHeader = mode === 'list' && !renderers?.list && visible.some(column => (column.sortKey ?? column.key) === sort?.key)
  const sidebarContent = <SidebarSlot.Provider value={slot}>{sidebar}</SidebarSlot.Provider>
  const activeFilterCount = controls.filter(control => control.value.length > 0).length
  const main = <div className="sw-cv-main">
    {firstPreset && <SavedViewsBar<CollectionViewState> label={`${label}视图`} saveLabel="保存视图" density={density}
      presets={[firstPreset, ...presets.slice(1)]} activeId={view?.id} onChange={selectView}
      currentValue={{ ...query, sort, columns: visibleKeys, ...(hasOrderChanges ? { columnOrder } : {}), mode }} modified={viewChanged} onDiscard={discardViewChanges}
      getCount={manual ? undefined : value => items.filter(item => passes(item, value)).length}
      readOnly={!!props.savedViews && !props.onSavedViewsChange}
      customViews={savedViews} onCustomViewsChange={setSavedViews} />}

    <div ref={toolbar} className="sw-cv-toolbar" role="search" aria-label={`查询${label}`} data-narrow={line.narrow || undefined}>
      <div className="sw-cv-query">
        {hasSidebar && (narrow || (collapsed && sidebarCollapsible)) && <Button ref={sidebarEntry} size="sm" variant="outline"
          className="sw-cv-entry" data-active={sidebarActive} title={`展开${sidebarTitle}`} aria-haspopup={narrow ? 'dialog' : undefined}
          aria-expanded={narrow && sheetOpen} onClick={() => narrow ? setSheetOpen(true) : fold(false)}>
          <IconPanelLeft size={15} aria-hidden />
          <span>{sidebarTitle}{sidebarActiveLabel && <> · <strong>{sidebarActiveLabel}</strong></>}</span>
        </Button>}
        {searchable && <div className="sw-rc-search">
          <IconSearch size={16} aria-hidden />
          <Input ref={searchInput} type="search" name="search" aria-label={`搜索${label}`} placeholder={searchPlaceholder}
            autoComplete="off" spellCheck={false} value={search} onChange={event => changeSearch(event.target.value)} />
          {search && <button type="button" className="sw-cv-clear" aria-label="清空搜索" onClick={() => {
            changeSearch('')
            searchInput.current?.focus()
          }}><IconX size={14} aria-hidden /></button>}
        </div>}
        {pinned.map(control => <PinnedFilter key={control.def.key} {...control} overflow={isOverflow(control)} />)}
        {more.length > 0 && <FilterMenu ref={moreFilters} label="添加筛选" controls={more}>
          <IconPlus size={15} aria-hidden />筛选
        </FilterMenu>}
        {filterRailEnabled && defs.length > 0 && <Button
          size="sm"
          variant="outline"
          className="sw-cv-rail-trigger"
          data-slot="collection-filter-rail-trigger"
          data-active={railOpen || activeFilterCount > 0 ? 'true' : undefined}
          aria-expanded={railOpen}
          onClick={() => setRailOpen(!railOpen)}
        >
          <IconFilter size={14} aria-hidden />
          <span>全部筛选</span>
          {activeFilterCount > 0 && <span className="sw-cv-rail-trigger-badge">{activeFilterCount}</span>}
        </Button>}
        {/* After the button, so that it stays put under an open menu. */}
        {pills.length > 0 && <div className="sw-cv-pills" role="group" aria-label="已启用的筛选条件">
          {pills.map(control => <FilterPill key={control.def.key} control={control} overflow={isOverflow(control)}
            open={editing === control.def.key} onOpenChange={next => setEditing(next ? control.def.key : undefined)}
            onRemove={() => {
              setEditing(undefined)
              changeFilter(control.def.key, [])
              moreFilters.current?.focus()
            }} />)}
        </div>}
        {overflow.length > 0 && <span data-overflow-menu="">
          <FilterMenu label={`另外 ${overflow.length} 个筛选条件`} controls={overflow}>+{overflow.length}</FilterMenu>
        </span>}
        {queryChanged && <Button size="sm" variant="ghost" onClick={resetQuery}>重置</Button>}
        {/* A view can bring its own conditions, which resetting restores. */}
        {conditions > 0 && (!!baseline.search || filterKey(defs, baseline.filters) !== '[]')
          && <Button size="sm" variant="ghost" onClick={clearQuery}>{clearLabel}</Button>}
      </div>
      <div className="sw-cv-controls">
        {countText && <span className="sw-cv-count" role="status">{countText}</span>}
        {(sortOptions.length > 0 || menuColumns.length > 0 || hasFilterableGridColumns) && <DisplayMenu sortOptions={sortOptions} sort={sort}
          showSort={!sortedInHeader} onSortChange={changeSort} defaultColumns={defaults.columns}
          columns={menuColumns.map(column => ({
            key: column.key,
            label: column.label,
            locked: locked(column),
            visible: locked(column) || visibleKeys.includes(column.key),
            pinned: column.key in pinnedOverrides ? (pinnedOverrides[column.key] ?? undefined) : column.pinned,
          }))}
          onColumnsChange={keys => setVisibleKeys(orderedColumnOptions.filter(({ key }) => keys.includes(key)).map(({ key }) => key))}
          onColumnMove={moveColumn}
          onResetOrder={() => setColumnOrder(defaultColumnOrder)}
          hasOrderChanges={hasOrderChanges}
          onPinToggle={isGridListMode ? toggleColumnPin : undefined}
          onResetPins={isGridListMode ? () => setPinnedOverrides({}) : undefined}
          hasPinChanges={isGridListMode ? hasPinChanges : false}
          floatingFilter={hasFilterableGridColumns ? floatingFilter : undefined}
          onFloatingFilterChange={hasFilterableGridColumns ? setFloatingFilter : undefined} />}
        {canExportGrid && <Button
          size="sm"
          variant="outline"
          data-slot="grid-export-csv"
          title={selectedIds.length > 0 ? `导出已选 ${selectedIds.length} 条记录 CSV` : '导出当前视图 CSV'}
          onClick={() => gridExportRef.current?.()}
        >
          <IconDownload size={14} aria-hidden />
          {exportLabel}
        </Button>}
        {modes.length > 1 && <ModeSwitch modes={modes} value={mode} onChange={setMode} />}
        {actions}
      </div>
    </div>

    {contextBar && <div className="sw-cv-context" data-slot="collection-context">{contextBar}</div>}

    <RecordCollectionView<T> showViewToggle={false} items={ordered} detailItems={steps} getItemId={getItemId}
      loading={loading} loadingMessage={loadingMessage} error={error} onRetry={onRetry}
      viewMode={mode === 'cards' || mode === 'board' ? 'grid' : 'list'} renderList={renderBody} renderGrid={renderBody}
      getCardProps={cardProps} selectedId={activeId} onSelectedIdChange={open}
      renderDetail={renderDetail} getDetailProps={getDetailProps}
      {...(conditions > 0 ? {
        emptyTitle: '没有匹配的记录', emptyAction: <Button variant="link" onClick={clearQuery}>{clearLabel}</Button>,
      } : { emptyTitle, emptyDescription, emptyAction })} />
    {(paged || serverPaged) && !failed && <WorkbenchPagination label={`${label}分页`} previous="上一页" next="下一页"
      offset={start} pageSize={pageSize!} total={paged ? ordered.length : totalCount} alwaysShow={start > 0} onChange={setOffset}
      nextOffset={(paged || totalCount !== undefined ? start + pageSize! < (paged ? ordered.length : totalCount!) : items.length >= pageSize!)
        ? start + pageSize! : null} />}
    {footer}
    {bulkActions && (mode === 'list' || (mode === 'tree' && resolvedTableEngine === 'grid') || (mode === 'cards' && cardsSelectable) || (mode === 'board' && boardSelectable) || renderers?.[mode]) && <BulkActionBar selectedCount={selected.length}
      onClear={clearSelection} drawerOpen={drawerOpen} blockedReason={blocked}>
      {!blocked && bulkActions(selected, clearSelection)}
    </BulkActionBar>}
  </div>

  return <div ref={root} className={cn('sw-cv', className)} data-slot="collection-view" data-mode={mode} data-density={density}
    data-sidebar={hasSidebar ? narrow ? 'drawer' : collapsed ? 'collapsed' : 'open' : undefined}
    data-filter-rail={filterRailEnabled && railOpen ? 'open' : undefined}
    style={hasSidebar ? { '--sw-ct-width': `${sidebarWidth}px` } as React.CSSProperties : undefined}>
    {hasSidebar && !narrow && <div ref={sidebarColumn} className="sw-cv-sidebar" aria-hidden={collapsed || undefined}>
      <div className="sw-cv-sidebar-frame">
        <SidebarHead ref={sidebarAction} title={sidebarTitle} expanded
          action={sidebarCollapsible ? `收起${sidebarTitle}` : undefined} onAction={() => fold(true)} />
        {sidebarContent}
      </div>
    </div>}
    {main}
    {filterRailEnabled && defs.length > 0 && <CollectionFilterRail
      open={railOpen}
      onOpenChange={setRailOpen}
      title={filterRailTitle}
      controls={controls}
      onReset={clearQuery}
    />}
    {hasSidebar && narrow && <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
      <SheetContent side="left" className="sw-cv-sheet" showCloseButton={false} aria-describedby={undefined}
        returnFocus={sidebarStop} onEscapeKeyDown={event => {
          // The first press empties the search or ends an input method, the next one closes the drawer.
          const field = event.target as HTMLInputElement
          if (event.isComposing || (field.value && field.closest('.sw-ct-search'))) event.preventDefault()
        }}
        onOpenAutoFocus={event => {
          // Not the search field, which would bring up the keyboard of a touch screen.
          const row = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')
          if (!row) return
          event.preventDefault()
          row.focus()
        }}>
        <SidebarHead title={<SheetTitle>{sidebarTitle}</SheetTitle>} action={`关闭${sidebarTitle}`}
          icon={<IconX size={16} aria-hidden />} onAction={() => setSheetOpen(false)} />
        {sidebarContent}
      </SheetContent>
    </Sheet>}
  </div>
}
