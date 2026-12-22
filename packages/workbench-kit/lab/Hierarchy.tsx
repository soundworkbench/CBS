import * as React from 'react'
import { CircuitBoard, Factory, Folder, Gauge, Layers, Radio, Thermometer } from 'lucide-react'
import { StatusPill } from '../src/patterns'
import {
  CollectionView, PropertyGrid, type CollectionFilterDef, type HierarchyTreeColumn, type HierarchyTreeNode,
} from '../src/records'
import { SampleHeader, useShowcase } from './Sample'

const tones = { 量产: 'ok', 试产: 'info', 规划中: 'quiet', 验证中: 'warn' } as const
interface Part {
  id: string
  title: string
  /** Ancestor names, so a branch can be searched by name. */
  path: string
  children?: number
  stage: keyof typeof tones
  price?: number
  quantity?: number
  revision?: string
}
type Entry = HierarchyTreeNode<Part>

function group(id: string, title: string, kind: '产线' | '品类' | '系列', children: Entry[]): Entry {
  const Icon = { 产线: Factory, 品类: Folder, 系列: Layers }[kind]
  return { id, title, subtitle: kind, thumbnail: <Icon size={17} />,
    children: children.map(child => locate(child, title)),
    data: { id, title, path: '', children: children.length, stage: children.length ? '量产' : '规划中' } }
}

function locate(node: Entry, parent: string): Entry {
  return { ...node, data: { ...node.data, path: `${parent} ${node.data.path}` },
    children: node.children?.map(child => locate(child, parent)) }
}

function part(id: string, title: string, icon: React.ReactNode, data: Omit<Part, 'id' | 'title' | 'path'>,
  diffStatus?: Entry['diffStatus']): Entry {
  return { id, title, subtitle: id, thumbnail: icon, diffStatus, data: { id, title, path: '', ...data } }
}

const catalog = [
  group('L1', '过程测量仪器', '产线', [
    group('P', '压力检测', '品类', [
      group('DP', '微差压系列', '系列', [
        part('DP-10', '低压变送器', <Gauge size={19} />, { stage: '量产', price: 860, quantity: 4 }),
        part('DP-24', '隔离采集板', <CircuitBoard size={19} />,
          { stage: '量产', price: 215, quantity: 8, revision: '每批用量从 4 件调整为 8 件' }, 'changed'),
        part('DP-30', '无线传输模块', <Radio size={19} />,
          { stage: '验证中', price: 165, quantity: 4, revision: '增加无线采集通道，每批新增 4 件' }, 'added'),
      ]),
      group('HP', '高压隔膜系列', '系列', []),
    ]),
    group('T', '温度检测', '品类', [
      group('RT', '热电阻系列', '系列', [
        part('RT-40', '铂电阻探头', <Thermometer size={19} />, { stage: '量产', price: 120, quantity: 12 }),
        part('RT-42', '温度补偿板', <CircuitBoard size={19} />, { stage: '试产', price: 280, quantity: 3 }),
      ]),
    ]),
  ]),
]

const leaves = (nodes: readonly Entry[]): Part[] =>
  nodes.flatMap(node => node.children ? leaves(node.children) : [node.data])
const parts = leaves(catalog)

const amount = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format
const columns: HierarchyTreeColumn<Part>[] = [
  { key: 'stage', label: '生命周期', render: part => <StatusPill tone={tones[part.stage]}>{part.stage}</StatusPill> },
  { key: 'price', label: '单价（元）', value: part => part.price, format: amount },
  { key: 'quantity', label: '数量（件）', value: part => part.quantity, aggregate: 'sum' },
  { key: 'cost', label: '成本小计（元）', aggregate: 'sum', format: amount,
    value: part => part.price == null || part.quantity == null ? undefined : part.price * part.quantity },
]

const filters: CollectionFilterDef<Part>[] = [
  { key: 'stage', label: '生命周期', options: Object.keys(tones).map(value => ({ value, label: value })) },
  { key: 'revised', label: '版本变更', type: 'boolean', getValue: part => !!part.revision },
  { key: 'price', label: '单价', type: 'number', pinned: false },
  { key: 'quantity', label: '数量', type: 'number', pinned: false },
]

export function HierarchySample() {
  const { scene, retry } = useShowcase()
  const ready = scene === 'normal'
  return <>
    <SampleHeader title="层级树表"
      description="按层级收展并逐级汇总，搜索和筛选时保留上级路径。示例为虚构的多级物料，与上一版相比新增 1 项、变更 1 项。" />
    <CollectionView<Part> label="物料" items={ready ? parts : []} getItemId={part => part.id}
      searchPlaceholder="搜索编号、名称或上级…" getSearchText={part => [part.id, part.title, part.path].join(' ')}
      filters={filters} modes={['tree']}
      loading={scene === 'loading'} loadingMessage="正在读取物料…"
      error={scene === 'error' && '物料读取失败，请重试。'} onRetry={retry}
      sortOptions={[{ key: 'price', label: '单价' }, { key: 'quantity', label: '数量' }]}
      tree={{ nodes: ready ? catalog : [], columns, 'aria-label': '层级物料', firstColumnLabel: '层级与名称',
        showModeToggle: true, showEmptyFilter: true, showCounts: true }}
      getDetailProps={part => ({ title: part.title, code: part.id, description: part.revision })}
      renderDetail={part => <PropertyGrid items={[
        { label: '生命周期', value: part.stage },
        ...(part.children != null ? [{ label: '直接子项', value: part.children }] : [
          { label: '批次用量（件）', value: part.quantity },
          { label: '单价（元）', value: part.price != null && amount(part.price) },
        ]),
      ]} />} />
  </>
}
