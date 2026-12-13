import * as React from 'react'
import type { AgGridReactProps } from 'ag-grid-react'
import { loadProvider } from './provider'

export const gridLocaleZhCN: Record<string, string> = {
  loadingOoo: '加载中…', noRowsToShow: '暂无数据', noMatchingRows: '没有匹配的记录', noMatches: '没有匹配项',
  filterOoo: '筛选…', searchOoo: '搜索…', selectAll: '全选', selectAllSearchResults: '全选搜索结果',
  blanks: '空白', blank: '为空', notBlank: '不为空', empty: '请选择',
  equals: '等于', notEqual: '不等于', contains: '包含', notContains: '不包含',
  startsWith: '开头是', endsWith: '结尾是', lessThan: '小于', greaterThan: '大于',
  lessThanOrEqual: '小于或等于', greaterThanOrEqual: '大于或等于', inRange: '介于',
  inRangeStart: '从', inRangeEnd: '到', andCondition: '且', orCondition: '或',
  applyFilter: '应用', resetFilter: '重置', clearFilter: '清除', cancelFilter: '取消',
  sortAscending: '升序', sortDescending: '降序', sortUnSort: '取消排序', columns: '列', filters: '筛选',
  pinColumn: '固定列', pinLeft: '固定在左侧', pinRight: '固定在右侧', noPin: '取消固定',
  autosizeThiscolumn: '自动调整此列', autosizeAllColumns: '自动调整所有列', resetColumns: '重置列',
  page: '页', pageSizeSelectorLabel: '每页行数', of: '共', to: '至', more: '更多',
  firstPage: '首页', lastPage: '末页', nextPage: '下一页', previousPage: '上一页',
  ariaPageSizeSelectorLabel: '每页行数', ariaRowSelect: '选择行', ariaRowDeselect: '取消选择行',
  ariaFilterColumn: '筛选列', ariaColumnSelectAll: '选择全部列', ariaSearch: '搜索',
}

export type WorkbenchDataGridProps<Row> = Omit<AgGridReactProps<Row>, 'theme' | 'modules'> & {
  label: string
  height?: React.CSSProperties['height']
}

const Grid = React.lazy(async () => {
  const [community, react] = await Promise.all([loadProvider('ag-grid-community'), loadProvider('ag-grid-react')])
  const { AgGridReact } = react
  const modules = [community.AllCommunityModule]
  const theme = community.themeQuartz.withParams({
    browserColorScheme: 'inherit',
    backgroundColor: 'var(--sw-surface)', foregroundColor: 'var(--sw-text)',
    accentColor: 'var(--sw-accent)', borderColor: 'var(--sw-border)',
    headerBackgroundColor: 'var(--sw-muted-surface, var(--sw-surface))',
    headerTextColor: 'var(--sw-muted-text)', rowHoverColor: 'var(--sw-hover)',
    selectedRowBackgroundColor: 'var(--sw-accent-soft, var(--sw-hover))',
  })
  return { default: function GridView({ localeText, ...props }: AgGridReactProps) {
    const locale = React.useMemo(() => localeText ? { ...gridLocaleZhCN, ...localeText } : gridLocaleZhCN, [localeText])
    return <AgGridReact {...props} modules={modules} theme={theme} localeText={locale} />
  } }
})

export function WorkbenchDataGrid<Row>({ label, height = 400, ...props }: WorkbenchDataGridProps<Row>) {
  return <div data-slot="data-grid" role="region" aria-label={label} style={{ height, minWidth: 0 }}>
    <React.Suspense fallback={<div role="status">正在加载表格…</div>}>
      <Grid {...props} />
    </React.Suspense>
  </div>
}
