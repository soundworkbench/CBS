import * as React from 'react'
import { SampleHeader, useShowcase } from './Sample'
import { Button, CellCode, CellEmpty, CellText, StatusPill } from '../src/patterns'
import {
  CategoryTreeSidebar, matchesTerms, searchTerms, type CategoryTreeNode, type CategoryTreeShortcut,
} from '../src/shared-kit'
import { Boxes, Cpu, Layers, Settings, Star, Wrench } from '../src/shared-icons'
import {
  CollectionView, ParametricFilterBar, PropertyGrid, countActiveParametricFilters,
  type CollectionColumnOption, type CollectionFilterDef, type CollectionFilterValues,
  type CollectionSortOption, type ParametricFilterField, type ParametricFilterRangeValue,
  type ParametricFilterValues,
} from '../src/records'

interface UnitScale {
  value: string
  label: string
  /** Multiplier relative to the param's base unit. */
  factor: number
}

interface Param {
  label: string
  /** Numbers are narrowed down by a range, texts by picking chips or text match. */
  values: readonly (string | number)[]
  unit?: string
  unitScales?: readonly UnitScale[]
  inputKind?: 'chips' | 'text'
  placeholder?: string
}
interface Kind {
  id: string
  label: string
  badge?: string
  params: readonly Param[]
}

const threads = (...values: string[]): Param => ({ label: '螺纹', values })
const lengths = (...values: number[]): Param => ({ label: '长度', values, unit: 'mm' })
const bores = (...values: number[]): Param => ({ label: '内径', values, unit: 'mm' })
const metals: Param = { label: '材质', values: ['不锈钢', '镀锌碳钢'] }

const resistanceScales: readonly UnitScale[] = [
  { value: 'Ω', label: 'Ω', factor: 0.001 },
  { value: 'kΩ', label: 'kΩ', factor: 1 },
  { value: 'MΩ', label: 'MΩ', factor: 1000 },
]
const capacitanceScales: readonly UnitScale[] = [
  { value: 'nF', label: 'nF', factor: 1 },
  { value: 'μF', label: 'μF', factor: 1000 },
]

const catalog: { id: string; label: string; icon: React.ReactNode; groups: { id: string; label: string; kinds: Kind[] }[] }[] = [
  { id: 'electronic', label: '电子元件', icon: <Cpu />, groups: [
    { id: 'resistor', label: '电阻', kinds: [
      { id: 'chip-resistor', label: '贴片电阻', params: [
        { label: '阻值', values: [1, 4.7, 10, 100], unit: 'kΩ', unitScales: resistanceScales },
        { label: '封装', values: ['0402', '0603', '0805'] },
        { label: '精度', values: ['1%', '5%'] },
      ] },
      { id: 'power-resistor', label: '功率电阻', params: [
        { label: '阻值', values: [10, 47, 100], unit: 'Ω' },
        { label: '功率', values: [5, 10, 25], unit: 'W' },
      ] },
    ] },
    { id: 'capacitor', label: '电容', kinds: [
      { id: 'ceramic-capacitor', label: '陶瓷电容', params: [
        { label: '容量', values: [10, 100, 1000], unit: 'nF', unitScales: capacitanceScales },
        { label: '耐压', values: [16, 50], unit: 'V' },
        { label: '封装', values: ['0402', '0603'], inputKind: 'text', placeholder: '如 0402、0603' },
      ] },
      { id: 'film-capacitor', label: '薄膜电容', params: [
        { label: '容量', values: [47, 220], unit: 'nF', unitScales: capacitanceScales },
        { label: '耐压', values: [250, 630], unit: 'V' },
      ] },
    ] },
  ] },
  { id: 'fastener', label: '紧固件', icon: <Wrench />, groups: [
    { id: 'screw', label: '螺钉', kinds: [
      { id: 'socket-screw', label: '内六角螺钉', params: [threads('M3', 'M4', 'M5', 'M6'), lengths(8, 12, 20, 30)] },
      { id: 'pan-screw', label: '盘头螺钉', params: [threads('M2', 'M3', 'M4'), lengths(6, 10)] },
    ] },
    { id: 'nut', label: '螺母与垫圈', kinds: [
      { id: 'hex-nut', label: '六角螺母', params: [threads('M3', 'M4', 'M5', 'M6'), metals] },
      { id: 'flat-washer', label: '平垫圈', params: [bores(3.2, 4.3, 5.3, 6.4), metals] },
    ] },
  ] },
  { id: 'motion', label: '传动件', icon: <Settings />, groups: [
    { id: 'bearing', label: '轴承', kinds: [
      { id: 'ball-bearing', label: '深沟球轴承', params: [bores(6, 8, 10, 12), { label: '密封', values: ['防尘盖', '橡胶圈'] }] },
      { id: 'linear-bearing', label: '直线轴承', badge: '新', params: [bores(8, 12, 16)] },
    ] },
  ] },
]

const grades = { 优选: 'ok', 可用: 'quiet', 待整理: 'warn' } as const

interface Component {
  code: string
  name: string
  /** Model of the maker, unknown for some. A string, since some start with zeros. */
  model?: string
  spec: string
  /** Ids of its category and everything above. */
  path: readonly string[]
  pathLabel: string
  values: Record<string, string | number>
  brand: string
  grade: keyof typeof grades
  stock: number
}

/** One fictional component for every combination of the parameters. */
const components: Component[] = catalog.flatMap(root => root.groups.flatMap(group => group.kinds.flatMap(kind => {
  const variants = kind.params.reduce<Record<string, string | number>[]>((list, { label, values }) =>
    list.flatMap(entry => values.map(value => ({ ...entry, [label]: value }))), [{}])
  return variants.map(values => ({
    name: kind.label, values, path: [root.id, group.id, kind.id], pathLabel: [root.label, group.label, kind.label].join(' / '),
    spec: kind.params.map(({ label, unit = '' }) => values[label] + unit).join(' · '),
  }))
}))).map((entry, index) => ({
  ...entry, code: `P-${1001 + index}`, model: modelOf(index), stock: (index * 37) % 11 ? (index * 137) % 2400 : 0,
  brand: ['北辰电子', '衡岳精工', '青禾元件'][(index * 5) % 7 % 3]!,
  grade: (['可用', '优选', '可用', '优选', '待整理', '可用', '可用'] as const)[index % 7]!,
}))

/** Short models with leading zeros, some too long for their column, and some missing. */
function modelOf(index: number) {
  const serial = String(471 + index).padStart(6, '0')
  return [`QH${serial}-EXTENDED-TEMPERATURE-LOW-PROFILE-TAPE-REEL-R02`, `${serial}-R02`, undefined, `QH${serial}`][index % 4]
}

const kinds = catalog.flatMap(root => root.groups.flatMap(group => group.kinds))
const labels = new Map<string, string>([['all', '全部零件'], ['preferred', '优选'], ['unsorted', '待整理'],
  ...catalog.flatMap(root => [root, ...root.groups, ...kinds]).map(({ id, label }) => [id, label] as const)])

/** Everything in the sidebar a component counts towards. */
const categoriesOf = ({ grade, path }: Component) =>
  ['all', ...path, ...(grade === '优选' ? ['preferred'] : grade === '待整理' ? ['unsorted'] : [])]
const searchText = (item: Component) => [item.code, item.pathLabel, item.spec, item.brand].join(' ')

const filters: CollectionFilterDef<Component>[] = [
  { key: 'brand', label: '品牌' },
  { key: 'grade', label: '等级' },
  { key: 'stocked', label: '有库存', type: 'boolean', getValue: item => item.stock > 0 },
]
const sortOptions: CollectionSortOption<Component>[] = [{ key: 'code', label: '编号' }, { key: 'stock', label: '库存' }]
const columns: CollectionColumnOption<Component>[] = [
  { key: 'name', label: '名称', primary: true, minWidth: 132 },
  { key: 'code', label: '编号', width: 96, render: item => <CellCode>{item.code}</CellCode> },
  { key: 'model', label: '型号', minWidth: 160, render: item => item.model ? <CellCode>{item.model}</CellCode> : <CellEmpty /> },
  { key: 'spec', label: '规格', minWidth: 180, render: item => <CellText truncate>{item.spec}</CellText> },
  { key: 'brand', label: '品牌', width: 108 },
  { key: 'grade', label: '等级', width: 92, render: item => <StatusPill tone={grades[item.grade]}>{item.grade}</StatusPill> },
  { key: 'stock', label: '库存', align: 'right', width: 104, render: item => item.stock.toLocaleString('zh-CN') },
]

/** Search and filters decide the hits, whichever category is open. Its parameters mean nothing to the others. */
function matches(item: Component, terms: readonly string[], values: CollectionFilterValues) {
  return matchesTerms(searchText(item), terms)
    && filters.every(({ key, getValue }) => !values[key]?.length
      || values[key]!.includes(String(getValue ? getValue(item) : item[key as keyof Component])))
}

const isRange = ({ values }: Param) => typeof values[0] === 'number'
const MODEL_KEYWORD_KEY = '__model'

function buildParametricFields(kind: Kind): ParametricFilterField[] {
  const fields: ParametricFilterField[] = kind.params.map(param => {
    if (isRange(param)) {
      return {
        kind: 'range',
        key: param.label,
        label: param.label,
        unit: param.unit,
        defaultUnit: param.unit,
        unitOptions: param.unitScales?.map(({ value, label }) => ({ value, label })),
        min: 0,
      }
    }
    if (param.inputKind === 'text') {
      return {
        kind: 'text',
        key: param.label,
        label: param.label,
        placeholder: param.placeholder,
      }
    }
    return {
      kind: 'chips',
      key: param.label,
      label: param.label,
      options: param.values.map(String),
    }
  })
  fields.push({
    kind: 'text',
    key: MODEL_KEYWORD_KEY,
    label: '型号关键词',
    placeholder: '如 R02、QH0004',
  })
  return fields
}

function fits(item: Component, params: readonly Param[], chosen: ParametricFilterValues) {
  const modelQuery = typeof chosen[MODEL_KEYWORD_KEY] === 'string' ? chosen[MODEL_KEYWORD_KEY].trim().toLowerCase() : ''
  if (modelQuery && !(item.model ?? '').toLowerCase().includes(modelQuery)) return false

  return params.every(param => {
    const value = item.values[param.label]!
    const picked = chosen[param.label]
    if (!picked) return true
    if (isRange(param)) {
      const range = picked as ParametricFilterRangeValue
      const factor = param.unitScales?.find(scale => scale.value === range.unit)?.factor ?? 1
      const from = range.min ? Number(range.min) * factor : undefined
      const to = range.max ? Number(range.max) * factor : undefined
      return (from === undefined || Number.isNaN(from) || Number(value) >= from)
        && (to === undefined || Number.isNaN(to) || Number(value) <= to)
    }
    if (param.inputKind === 'text') {
      const text = typeof picked === 'string' ? picked.trim().toLowerCase() : ''
      return !text || String(value).toLowerCase().includes(text)
    }
    const list = Array.isArray(picked) ? picked : []
    return !list.length || list.includes(String(value))
  })
}

export function CatalogSample({ embedded = false }: { embedded?: boolean } = {}) {
  const { scene, retry, getParam, setParam } = useShowcase()
  const hasData = scene === 'normal' || scene === 'draft'
  const records = hasData ? components : []
  const [category, setCategory] = React.useState(() => {
    const id = getParam('category')
    return id && labels.has(id) ? id : 'all'
  })
  const [search, setSearch] = React.useState('')
  const [filterValues, setFilterValues] = React.useState<CollectionFilterValues>({})
  const [params, setParams] = React.useState<ParametricFilterValues>({})
  const [activeId, setActiveId] = React.useState(() => getParam('record'))
  const kind = kinds.find(entry => entry.id === category)
  const kindFields = React.useMemo(() => (kind ? buildParametricFields(kind) : []), [kind])

  const narrowed = kind ? countActiveParametricFilters(kindFields, params) > 0 : false

  const terms = searchTerms(search, 'allWords')
  const querying = terms.length > 0 || Object.values(filterValues).some(values => values.length)
  const totals = new Map<string, { count: number; hitCount: number }>()
  for (const item of records) {
    const hit = Number(matches(item, terms, filterValues))
    for (const id of categoriesOf(item)) {
      const { count, hitCount } = totals.get(id) ?? { count: 0, hitCount: 0 }
      totals.set(id, { count: count + 1, hitCount: hitCount + hit })
    }
  }
  // Nothing is known about the numbers yet, which is not the same as zero.
  const counts = (id: string) => scene === 'loading' || scene === 'error' ? {} : totals.get(id) ?? { count: 0, hitCount: 0 }
  const nodes: CategoryTreeNode[] = scene === 'loading' ? [] : catalog.map(({ id, label, icon, groups }) => ({
    id, label, icon, ...counts(id), children: groups.map(group => ({
      id: group.id, label: group.label, ...counts(group.id),
      children: group.kinds.map(entry => ({ id: entry.id, label: entry.label, badge: entry.badge, keywords: [entry.id], ...counts(entry.id) })),
    })),
  }))
  const shortcuts: CategoryTreeShortcut[] = [
    { id: 'all', label: '全部零件', icon: <Boxes />, ...counts('all') },
    { id: 'preferred', label: '优选', icon: <Star />, tone: 'ok', ...counts('preferred') },
    { id: 'unsorted', label: '待整理', icon: <Layers />, tone: 'warn', ...counts('unsorted') },
  ]

  function select(id: string | null) {
    const next = id ?? 'all'
    if (next !== category) setParams({})
    setCategory(next)
    setParam('category', next === 'all' ? null : next)
  }

  function clearAll() {
    setSearch('')
    setFilterValues({})
    setParams({})
    select('all')
  }

  function openRecord(id: string | null) {
    setActiveId(id)
    setParam('record', id)
  }

  return <>
    {!embedded && <SampleHeader title="目录集合"
      description="左侧分类目录与右侧数据共用一个版面。搜索时目录显示各分类的命中数，选中细类后通过 ParametricFilterBar 呈现该类专属的动态参数筛选（支持折叠/展开与实时过滤）。示例为虚构的零件。" />}
    <CollectionView<Component> className="lab-ledger" label="零件" getItemId={item => item.code}
      items={records.filter(item => categoriesOf(item).includes(category) && (!kind || fits(item, kind.params, params)))}
      loading={scene === 'loading'} loadingMessage="正在读取零件…"
      error={scene === 'error' && '零件读取失败，请重试。'} onRetry={retry}
      sidebar={<CategoryTreeSidebar title="分类目录" shortcuts={shortcuts} nodes={nodes} selectedId={category}
        onSelect={select} showHitCounts={querying} loading={scene === 'loading'}
        error={scene === 'error' && '计数读取失败'} />}
      sidebarActiveLabel={labels.get(category)} sidebarActive={category !== 'all'}
      contextKey={JSON.stringify([category, params])} onClearAllFilters={clearAll}
      contextBar={kind && hasData && (
        <ParametricFilterBar
          key={kind.id}
          title={`${kind.label}参数`}
          fields={kindFields}
          value={params}
          onChange={setParams}
          onReset={() => setParams({})}
          collapsible
          defaultExpanded
        />
      )}
      searchPlaceholder="搜索编号或规格，如 0402 10k" getSearchText={searchText} searchMode="allWords"
      search={search} onSearchChange={setSearch} filters={filters} filterValues={filterValues} onFilterValuesChange={setFilterValues}
      sortOptions={sortOptions} columns={columns} pageSize={12} activeId={activeId} onActiveIdChange={openRecord}
      {...(narrowed ? {
        emptyTitle: '没有匹配的记录', emptyDescription: '放宽参数范围，或换一个分类。',
        emptyAction: <Button variant="link" onClick={clearAll}>清除全部筛选</Button>,
      } : { emptyTitle: '暂无零件' })}
      getDetailProps={item => ({
        title: item.name, code: item.code, status: <StatusPill tone={grades[item.grade]}>{item.grade}</StatusPill>,
      })}
      renderDetail={item => <div className="lab-stack">
        <PropertyGrid title="基本信息" items={[
          { label: '编号', value: item.code, mono: true, copyText: item.code },
          { label: '型号', value: item.model, mono: true, copyText: item.model },
          { label: '分类', value: item.pathLabel },
          { label: '品牌', value: item.brand },
          { label: '库存', value: item.stock.toLocaleString('zh-CN'), tabular: true },
        ]} />
        <PropertyGrid title="参数" items={kinds.find(entry => entry.id === item.path[2])!.params
          .map(({ label, unit = '' }) => ({ label, value: item.values[label] + unit, tabular: true }))} />
      </div>} />
  </>
}
