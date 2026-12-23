import * as React from 'react'
import {
  flexRender, getCoreRowModel, getFacetedRowModel, getFacetedUniqueValues,
  getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type FilterFn, type Table as TableModel,
} from '@tanstack/react-table'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, Columns3 } from 'lucide-react'
import { Button, Checkbox, Label } from './controls'
import { Popover, PopoverContent, PopoverTrigger } from './interaction'
import { Alert, EmptyState, Skeleton } from './feedback'
import { WorkbenchDataTableToolbar, WorkbenchPagination } from './content'
import { cn } from './utils'

export { WorkbenchColumnToggle, type WorkbenchColumnToggleProps } from './table-controls'

export interface TableProps extends React.ComponentPropsWithoutRef<'table'> {
  /** Scrolls long tables in their own frame, both ways, with the header in view. `--sw-table-max-height` sets the limit. */
  stickyHeader?: boolean
  /** Keeps the first column pinned on the inline-start edge during horizontal scrolling. */
  stickyFirstColumn?: boolean
}
export const Table = React.forwardRef<HTMLTableElement, TableProps>(
  ({ stickyHeader, stickyFirstColumn, ...props }, ref) => <div className="sw-table-frame" data-slot="table-container"
    data-sticky-header={stickyHeader || undefined}
    data-sticky-first-column={stickyFirstColumn || undefined}>
    <table ref={ref} data-slot="table" {...props} />
  </div>
)
export function TableHeader(props: React.ComponentPropsWithoutRef<'thead'>) {
  return <thead data-slot="table-header" {...props} />
}
export function TableBody(props: React.ComponentPropsWithoutRef<'tbody'>) {
  return <tbody data-slot="table-body" {...props} />
}
export function TableFooter(props: React.ComponentPropsWithoutRef<'tfoot'>) {
  return <tfoot data-slot="table-footer" {...props} />
}
export function TableRow(props: React.ComponentPropsWithoutRef<'tr'>) {
  return <tr data-slot="table-row" data-interactive={props.onClick ? true : undefined} {...props} />
}
/** Last visible character of a label, skipping decorative icons. Block content is left alone. */
function trailingCharacter(content: React.ReactNode): string {
  for (const child of React.Children.toArray(content).reverse()) {
    if (typeof child === 'string' || typeof child === 'number') {
      const text = String(child).trimEnd()
      if (text) return text.slice(-1)
    } else if (React.isValidElement<React.HTMLAttributes<HTMLElement>>(child) && !child.props['aria-hidden']) {
      return typeof child.type === 'string' && child.type !== 'span' ? '' : trailingCharacter(child.props.children)
    }
  }
  return ''
}

export function TableHead(props: React.ComponentPropsWithoutRef<'th'>) {
  // Most of a full-width closing bracket is blank on the right. Hang it past the
  // edge, so that "单价（元）" ends exactly where the numbers below it end.
  const hangs = props.align === 'right' && /[）］｝】〕〉》」』]/.test(trailingCharacter(props.children))
  return <th data-slot="table-head" data-hang-end={hangs || undefined} {...props} />
}
export type SortDirection = 'asc' | 'desc'
const nextSort = { none: '点击升序排列', asc: '点击降序排列', desc: '点击取消排序' }

/** Column label that cycles through ascending, descending and the default order. Place it directly in a TableHead. */
export function TableSortButton({ direction, onSort, children }: React.PropsWithChildren<{
  direction?: SortDirection | false | null
  onSort(next: SortDirection | null, event: React.MouseEvent): void
}>) {
  const Icon = direction === 'asc' ? ArrowUp : direction === 'desc' ? ArrowDown : ArrowUpDown
  return <Button variant="ghost" title={nextSort[direction || 'none']}
    onClick={event => onSort(!direction ? 'asc' : direction === 'asc' ? 'desc' : null, event)}>
    {children}<Icon size={14} aria-hidden />
  </Button>
}
export const ariaSort = (direction?: SortDirection | false | null) =>
  direction ? direction === 'asc' ? 'ascending' as const : 'descending' as const : undefined

export function TableCell(props: React.ComponentPropsWithoutRef<'td'>) {
  return <td data-slot="table-cell" {...props} />
}

/** The text of a cell, unless it holds elements. Shown in full behind an ellipsis. */
function plainText(content: React.ReactNode) {
  const parts = React.Children.toArray(content)
  return parts.some(part => typeof part === 'object') ? undefined : parts.join('') || undefined
}

type CellProps = React.ComponentPropsWithoutRef<'span'>

/**
 * Codes, part numbers, models and revisions, passed as strings to keep their leading zeros. Body type with
 * tabular figures on one line. `--sw-cell-max-width` sets where it gets cut, `title` replaces the full text.
 */
export function CellCode({ className, ...props }: CellProps) {
  return <span data-slot="cell-code" translate="no" title={plainText(props.children)} {...props} className={cn('sw-cell-code', className)} />
}
/** Text at body size. Wraps between words, or stays on one line with `truncate`. */
export function CellText({ truncate, className, ...props }: CellProps & { truncate?: boolean }) {
  return <span data-slot="cell-text" title={truncate ? plainText(props.children) : undefined} {...props}
    className={cn('sw-cell-text', className)} data-truncate={truncate || undefined} />
}
/** Stands for a missing value. Zero is a value and gets shown as such. */
export function CellEmpty({ className, ...props }: Omit<CellProps, 'children'>) {
  return <span data-slot="cell-empty" {...props} className={cn('sw-cell-empty', className)}>—</span>
}
export function TableCaption(props: React.ComponentPropsWithoutRef<'caption'>) {
  return <caption data-slot="table-caption" {...props} />
}

export interface WorkbenchTreeCellProps {
  /** Zero-based nesting depth, in units of --sw-tree-indent. */
  depth: number
  /** Whether this node has children and renders the 20x20 toggle button. */
  hasChildren?: boolean
  expanded?: boolean
  onToggle?: () => void
  toggleLabel?: string
  /** Use -1 when the containing row provides keyboard disclosure. */
  toggleTabIndex?: number
  /** Opt in to vertical lines alongside the depth-based indentation. */
  showGuides?: boolean
  /** Optional per-ancestor-level visibility flags for continuous 1px vertical guide lines. */
  ancestorGuides?: readonly boolean[]
  /** When true, stops the immediate parent guide line at mid-row. */
  isLast?: boolean
  /** Marks a sibling-level attached sub-row with a horizontal dashed connector from its parent trunk. */
  attached?: boolean
  className?: string
  children: React.ReactNode
}

export function WorkbenchTreeCell({
  depth,
  hasChildren = false,
  expanded = false,
  onToggle,
  toggleLabel,
  toggleTabIndex,
  showGuides = false,
  ancestorGuides,
  isLast = false,
  attached = false,
  className,
  children,
}: WorkbenchTreeCellProps) {
  const safeDepth = Math.max(0, Math.floor(depth))
  const levels = showGuides && safeDepth > 0
    ? ancestorGuides?.slice(0, safeDepth) ?? Array<boolean>(safeDepth).fill(true)
    : null
  const showStem = showGuides && !attached && hasChildren && expanded
  const showAttachedConnector = showGuides && attached && safeDepth > 0
  const renderGuides = Boolean(levels || showStem || showAttachedConnector)
  const resolvedLabel = toggleLabel ?? (expanded ? '收起子节点' : '展开子节点')

  return (
    <div
      data-slot="tree-cell"
      data-depth={safeDepth}
      data-attached={attached ? 'true' : undefined}
      className={cn('sw-tree-cell', className)}
      style={{ '--sw-tree-depth': safeDepth } as React.CSSProperties}
    >
      {renderGuides && (
        <span className="sw-tree-guides" data-slot="tree-guides" aria-hidden="true">
          {levels?.map((visible, level) =>
            visible ? (
              <span
                key={level}
                className="sw-tree-guide-line"
                data-slot="tree-guide-line"
                data-level={level}
                data-last={isLast && level === safeDepth - 1 ? 'true' : undefined}
                style={{ '--sw-tree-guide-level': level } as React.CSSProperties}
              />
            ) : null,
          )}
          {showStem && (
            <span
              className="sw-tree-guide-stem"
              data-slot="tree-guide-stem"
              data-level={safeDepth}
              style={{ '--sw-tree-guide-level': safeDepth } as React.CSSProperties}
            />
          )}
          {showAttachedConnector && (
            <span
              className="sw-tree-attached-connector"
              data-slot="tree-attached-connector"
              data-level={safeDepth - 1}
            />
          )}
        </span>
      )}
      {hasChildren && !attached ? (
        <button
          type="button"
          className="sw-tree-toggle"
          data-slot="tree-toggle"
          tabIndex={toggleTabIndex}
          aria-expanded={expanded}
          aria-label={resolvedLabel}
          onClick={event => {
            event.stopPropagation()
            onToggle?.()
          }}
        >
          {expanded ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        </button>
      ) : (
        <span className="sw-tree-leaf-spacer" data-slot="tree-leaf-spacer" aria-hidden="true" />
      )}
      <span className="sw-tree-label" data-slot="tree-label">
        {children}
      </span>
    </div>
  )
}

export interface WorkbenchColumn<Row> {
  key: string
  header: React.ReactNode
  cell(row: Row): React.ReactNode
  accessor?(row: Row): string | number | boolean | null | undefined
  sortable?: boolean
  hideable?: boolean
  /** Applies to the header and the cells alike. Use `right` for numbers. */
  align?: 'left' | 'center' | 'right'
}
type WorkbenchRows<Row> = {
  rows: readonly Row[]
  columns: readonly WorkbenchColumn<Row>[]
  rowKey(row: Row): React.Key
}
type TanStackRows<Row> = {
  data: readonly Row[]
  columns: readonly ColumnDef<Row, any>[]
  rowKey?(row: Row): React.Key
}

type TableOptions<Row> = {
  label: string
  selected?(row: Row): boolean
  toolbar?: React.ReactNode
  empty?: React.ReactNode
  /** External pagination leaves paging, ordering and filtering to the server. */
  pagination?: React.ReactNode
  pageSize?: number
  searchPlaceholder?: string
  facets?: readonly { key: string; label: string }[]
  loading?: boolean
  error?: React.ReactNode
  onRetry?(): void
  stickyHeader?: boolean
}

export type WorkbenchDataTableProps<Row> = TableOptions<Row> & (WorkbenchRows<Row> | TanStackRows<Row>)

const matchesFacet: FilterFn<unknown> = (row, key, values: unknown[]) =>
  !values.length || values.includes(row.getValue(key))
matchesFacet.autoRemove = values => !values?.length

function TableFilters<Row>({ table, facets, placeholder }: {
  table: TableModel<Row>; facets: WorkbenchDataTableProps<Row>['facets']; placeholder: string
}) {
  const columns = table.getAllLeafColumns()
  return <WorkbenchDataTableToolbar search={{
    'aria-label': placeholder, placeholder, value: table.getState().globalFilter ?? '',
    onChange: event => table.setGlobalFilter(event.target.value),
  }} filters={facets?.map(({ key, label }) => {
    const column = columns.find(item => item.id === key)
    if (!column) return null
    const values = column.getFacetedUniqueValues()
    const active = (column.getFilterValue() ?? []) as unknown[]
    return <Popover key={key}>
      <PopoverTrigger asChild><Button variant="outline">{label}{active.length ? ' (' + active.length + ')' : ''}</Button></PopoverTrigger>
      <PopoverContent aria-label={label} className="sw-filter-list">
        {Array.from(new Set([...values.keys(), ...active]), value => <Label key={typeof value + ':' + value}>
          <Checkbox checked={active.includes(value)} onCheckedChange={checked =>
            column.setFilterValue(checked ? [...active, value] : active.filter(item => item !== value))} />
          {String(value ?? '未填写')} ({values.get(value) ?? 0})
        </Label>)}
        <Button variant="ghost" onClick={() => column.setFilterValue(undefined)}>清除筛选</Button>
      </PopoverContent>
    </Popover>
  })} actions={<Popover>
    <PopoverTrigger asChild><Button variant="outline"><Columns3 size={16} aria-hidden />显示列</Button></PopoverTrigger>
    <PopoverContent align="end" aria-label="显示列" className="sw-filter-list">
      {columns.map(column => <Label key={column.id}>
        <Checkbox checked={column.getIsVisible()} disabled={!column.getCanHide() ||
          (column.getIsVisible() && table.getVisibleLeafColumns().length === 1)}
          onCheckedChange={checked => column.toggleVisibility(checked === true)} />
        {typeof column.columnDef.header === 'string' ? column.columnDef.header : column.id}
      </Label>)}
    </PopoverContent>
  </Popover>} />
}

export function WorkbenchDataTable<Row>(props: TableOptions<Row> & WorkbenchRows<Row>): React.ReactElement
export function WorkbenchDataTable<Row>(props: TableOptions<Row> & TanStackRows<Row>): React.ReactElement
export function WorkbenchDataTable<Row>(props: WorkbenchDataTableProps<Row>) {
  const { label, rowKey, selected, toolbar, pagination, empty, pageSize = 10,
    searchPlaceholder = '搜索…', facets, loading, error, onRetry, stickyHeader } = props
  const external = 'pagination' in props
  const rows: readonly Row[] = 'rows' in props ? props.rows : props.data
  const data = React.useMemo<Row[]>(() => Array.from(rows), [rows])
  const columns = React.useMemo<ColumnDef<Row, any>[]>(() => {
    const definitions: ColumnDef<Row, any>[] = 'rows' in props ? props.columns.map<ColumnDef<Row, any>>(column => ({
      id: column.key,
      accessorFn: column.accessor ?? ((row: Row) => (row as Record<string, unknown>)[column.key]),
      header: typeof column.header === 'string' ? column.header : () => column.header,
      cell: ({ row }) => column.cell(row.original),
      enableSorting: column.sortable, enableHiding: column.hideable,
    })) : Array.from(props.columns)
    return definitions.map(column => {
      const id = column.id ?? ('accessorKey' in column ? column.accessorKey : undefined)
      if (!facets?.some(facet => facet.key === id)) return column
      return { ...column, filterFn: matchesFacet as FilterFn<Row> }
    })
  }, [props.columns, facets])
  const align = (id: string) => 'rows' in props ? props.columns.find(column => column.key === id)?.align : undefined
  const table = useReactTable<Row>({
    columns, data, getRowId: rowKey && (row => String(rowKey(row))),
    initialState: { pagination: { pageIndex: 0, pageSize: Math.max(1, pageSize) } },
    manualPagination: external, manualFiltering: external, manualSorting: external,
    enableSorting: !external, globalFilterFn: 'includesString',
    getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(),
    getFacetedRowModel: getFacetedRowModel(), getFacetedUniqueValues: getFacetedUniqueValues(),
    getSortedRowModel: getSortedRowModel(), getPaginationRowModel: getPaginationRowModel(),
  })
  const { pageIndex, pageSize: size } = table.getState().pagination
  const visible = table.getRowModel().rows
  const span = Math.max(1, table.getVisibleLeafColumns().length)
  return <div className="sw-data-table">
    {toolbar ?? (!external && <TableFilters table={table} facets={facets} placeholder={searchPlaceholder} />)}
    <Table aria-label={label} aria-busy={loading} stickyHeader={stickyHeader}>
      <TableHeader>{table.getHeaderGroups().map(group => <TableRow key={group.id}>
        {group.headers.map(header => {
          const column = header.column
          const order = column.getIsSorted()
          const title = flexRender(column.columnDef.header, header.getContext())
          return <TableHead key={header.id} colSpan={header.colSpan} scope={header.colSpan > 1 ? 'colgroup' : 'col'}
            align={align(column.id)}
            aria-sort={ariaSort(order)}>
            {!header.isPlaceholder && (column.getCanSort()
              ? <TableSortButton direction={order}
                onSort={(next, { shiftKey }) => { if (next) column.toggleSorting(next === 'desc', shiftKey); else column.clearSorting() }}>{title}</TableSortButton>
              : title)}
          </TableHead>
        })}
      </TableRow>)}</TableHeader>
      <TableBody>
        {loading ? <TableRow><TableCell colSpan={span}>
          <div role="status" aria-label="正在加载"><Skeleton /><Skeleton /><Skeleton /></div>
        </TableCell></TableRow> : error ? <TableRow><TableCell colSpan={span}>
          <Alert variant="destructive" onRetry={onRetry}>{error}</Alert>
        </TableCell></TableRow> : visible.length ? visible.map(row =>
          <TableRow key={row.id} data-selected={selected?.(row.original)}>
            {row.getVisibleCells().map(cell =>
              <TableCell key={cell.id} align={align(cell.column.id)}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>)}
          </TableRow>) : <TableRow><TableCell colSpan={span} className="sw-table-empty">
          <EmptyState title={empty} />
        </TableCell></TableRow>}
      </TableBody>
    </Table>
    {external ? pagination : !loading && !error && <WorkbenchPagination label="分页" previous="上一页" next="下一页"
      offset={pageIndex * size} nextOffset={table.getCanNextPage() ? (pageIndex + 1) * size : null}
      pageSize={size} totalPages={table.getPageCount()} onChange={offset => table.setPageIndex(offset / size)} />}
  </div>
}
