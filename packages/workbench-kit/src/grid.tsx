import * as React from 'react'
import type { AgGridReactProps } from 'ag-grid-react'
import type { FlatGridTreeRow } from './grid-tree'
import { loadProvider } from './provider'

export * from './grid-tree'

export const GRID_TREE_INDENT_PX = 20
export const GRID_TREE_TOGGLE_PX = 18
export const GRID_TREE_TOGGLE_GAP_PX = 6

export const gridLocaleZhCN: Record<string, string> = {
  loadingOoo: '加载中…', noRowsToShow: '暂无数据', noMatchingRows: '没有匹配的记录', noMatches: '没有匹配项',
  filterOoo: '筛选…', searchOoo: '搜索…', selectAll: '全选', selectAllSearchResults: '全选搜索结果',
  blanks: '空白', blank: '为空', notBlank: '不为空', empty: '请选择',
  equals: '等于', notEqual: '不等于', contains: '包含', notContains: '不包含',
  startsWith: '开头是', endsWith: '结尾是', lessThan: '小于', greaterThan: '大于',
  lessThanOrEqual: '小于或等于', greaterThanOrEqual: '大于或等于', inRange: '介于',
  inRangeStart: '从', inRangeEnd: '到', andCondition: '且', orCondition: '或',
  before: '早于', after: '晚于', dateFormatOoo: 'yyyy-mm-dd',
  applyFilter: '应用', resetFilter: '重置', clearFilter: '清除', cancelFilter: '取消',
  sortAscending: '升序', sortDescending: '降序', sortUnSort: '取消排序', columns: '列', filters: '筛选',
  pinColumn: '固定列', pinLeft: '固定在左侧', pinRight: '固定在右侧', noPin: '取消固定',
  autosizeThiscolumn: '自动调整此列', autosizeAllColumns: '自动调整所有列', resetColumns: '重置列',
  page: '页', pageSizeSelectorLabel: '每页行数', of: '共', to: '至', more: '更多',
  firstPage: '首页', lastPage: '末页', nextPage: '下一页', previousPage: '上一页',
  ariaPageSizeSelectorLabel: '每页行数', ariaRowSelect: '选择行', ariaRowDeselect: '取消选择行',
  ariaFilterColumn: '筛选列', ariaColumnSelectAll: '选择全部列', ariaSearch: '搜索',
}

export const workbenchGridThemeParams = {
  browserColorScheme: 'inherit',
  backgroundColor: 'var(--sw-surface)',
  foregroundColor: 'var(--sw-text)',
  accentColor: 'var(--sw-accent)',
  borderColor: 'var(--sw-hairline, var(--sw-border))',
  wrapperBorder: false,
  wrapperBorderRadius: 0,
  columnBorder: false,
  headerColumnBorder: false,
  rowBorder: { style: 'solid', width: 1, color: 'var(--sw-hairline, var(--sw-border))' },
  rowHeight: 38,
  headerHeight: 36,
  fontSize: 13,
  headerFontSize: 12,
  headerFontWeight: 500,
  headerBackgroundColor: 'var(--sw-muted-surface, var(--sw-surface))',
  headerTextColor: 'var(--sw-muted-text)',
  rowHoverColor: 'var(--sw-hover)',
  selectedRowBackgroundColor: 'var(--sw-accent-soft, color-mix(in srgb, var(--sw-accent) 10%, transparent))',
} as const

export type WorkbenchDataGridProps<Row> = Omit<AgGridReactProps<Row>, 'theme' | 'modules'> & {
  label: string
  height?: React.CSSProperties['height']
}

export interface WorkbenchGridTreeCellProps<T = unknown> {
  row: FlatGridTreeRow<T>
  onToggle?: (id: string, row: FlatGridTreeRow<T>) => void
  children?: React.ReactNode
  indentPx?: number
  reserveToggleSlot?: boolean
  className?: string
}

export interface CreateGridTreeCellRendererOptions<T> {
  onToggle?: (id: string, row: FlatGridTreeRow<T>) => void
  renderLabel?: (row: FlatGridTreeRow<T>) => React.ReactNode
  indentPx?: number
  reserveToggleSlot?: boolean
}

export function getFlatGridTreeRowId<T>(params: { data: FlatGridTreeRow<T> }): string {
  return params.data.id
}

export function WorkbenchGridTreeCell<T>({
  row,
  onToggle,
  children,
  indentPx = GRID_TREE_INDENT_PX,
  reserveToggleSlot = true,
  className,
}: WorkbenchGridTreeCellProps<T>) {
  const showToggleSlot = row.hasChildren || reserveToggleSlot
  return (
    <div
      data-slot="grid-tree-cell"
      data-depth={row.depth}
      data-expanded={row.hasChildren ? String(row.isExpanded) : undefined}
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: showToggleSlot ? GRID_TREE_TOGGLE_GAP_PX : 0,
        minWidth: 0,
        width: '100%',
        paddingInlineStart: row.depth * indentPx,
      }}
    >
      {row.hasChildren ? (
        <button
          type="button"
          data-slot="grid-tree-toggle"
          aria-expanded={row.isExpanded}
          aria-label={row.isExpanded ? '收起子节点' : '展开子节点'}
          onClick={event => {
            event.stopPropagation()
            onToggle?.(row.id, row)
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: GRID_TREE_TOGGLE_PX,
            height: GRID_TREE_TOGGLE_PX,
            flexShrink: 0,
            border: 'none',
            background: 'transparent',
            padding: 0,
            cursor: 'pointer',
            color: 'var(--sw-muted-text)',
          }}
        >
          <svg
            aria-hidden="true"
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            style={{
              transform: row.isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
              transition: 'transform 120ms ease',
            }}
          >
            <path
              d="M4.25 2.5L7.75 6L4.25 9.5"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      ) : reserveToggleSlot ? (
        <span
          aria-hidden="true"
          data-slot="grid-tree-spacer"
          style={{ display: 'inline-block', width: GRID_TREE_TOGGLE_PX, height: GRID_TREE_TOGGLE_PX, flexShrink: 0 }}
        />
      ) : null}
      <span
        data-slot="grid-tree-label"
        style={{
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {children}
      </span>
    </div>
  )
}

export function createGridTreeCellRenderer<T>(options: CreateGridTreeCellRendererOptions<T> = {}) {
  const { onToggle, renderLabel, indentPx = GRID_TREE_INDENT_PX, reserveToggleSlot = true } = options
  return function GridTreeCellRenderer(params: { data?: FlatGridTreeRow<T>; value?: unknown }) {
    const row = params.data
    if (!row) return null
    const content = renderLabel
      ? renderLabel(row)
      : params.value != null
        ? String(params.value)
        : row.id
    return (
      <WorkbenchGridTreeCell
        row={row}
        onToggle={onToggle}
        indentPx={indentPx}
        reserveToggleSlot={reserveToggleSlot}
      >
        {content}
      </WorkbenchGridTreeCell>
    )
  }
}

type LazyGridComponent = React.LazyExoticComponent<React.ComponentType<AgGridReactProps>>

let cachedLazyGrid: LazyGridComponent | null = null

function getLazyGrid(): LazyGridComponent {
  if (!cachedLazyGrid) {
    cachedLazyGrid = React.lazy(async () => {
      try {
        const [community, react] = await Promise.all([
          loadProvider('ag-grid-community'),
          loadProvider('ag-grid-react'),
        ])
        const { AgGridReact } = react
        const modules = [community.AllCommunityModule]
        const theme = community.themeQuartz.withParams(workbenchGridThemeParams)
        return {
          default: function GridView({ localeText, ...props }: AgGridReactProps) {
            const locale = React.useMemo(
              () => (localeText ? { ...gridLocaleZhCN, ...localeText } : gridLocaleZhCN),
              [localeText],
            )
            return <AgGridReact {...props} modules={modules} theme={theme} localeText={locale} />
          },
        }
      } catch (err) {
        cachedLazyGrid = null
        throw err
      }
    })
  }
  return cachedLazyGrid
}

interface GridErrorBoundaryProps {
  onRetry: () => void
  children: React.ReactNode
}

interface GridErrorBoundaryState {
  error: Error | null
}

class GridErrorBoundary extends React.Component<GridErrorBoundaryProps, GridErrorBoundaryState> {
  state: GridErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): GridErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error ?? '未知错误')) }
  }

  handleRetry = () => {
    this.setState({ error: null })
    this.props.onRetry()
  }

  render() {
    if (this.state.error) {
      const detail = this.state.error.message?.trim()
      return (
        <div
          data-slot="data-grid-error"
          role="alert"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            padding: 24,
            color: 'var(--sw-muted-text)',
            fontSize: 13,
          }}
        >
          <span>{detail ? `表格加载失败：${detail}` : '表格加载失败'}</span>
          <button
            type="button"
            data-slot="button"
            data-variant="outline"
            data-size="sm"
            onClick={this.handleRetry}
          >
            重试
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

export function WorkbenchDataGrid<Row>({ label, height = 400, ...props }: WorkbenchDataGridProps<Row>) {
  const [attempt, setAttempt] = React.useState(0)
  const LazyGrid = React.useMemo(() => getLazyGrid(), [attempt])
  const handleRetry = React.useCallback(() => {
    cachedLazyGrid = null
    setAttempt(count => count + 1)
  }, [])
  return (
    <div data-slot="data-grid" role="region" aria-label={label} style={{ height, minWidth: 0 }}>
      <GridErrorBoundary key={attempt} onRetry={handleRetry}>
        <React.Suspense fallback={<div role="status">正在加载表格…</div>}>
          <LazyGrid {...props} />
        </React.Suspense>
      </GridErrorBoundary>
    </div>
  )
}
