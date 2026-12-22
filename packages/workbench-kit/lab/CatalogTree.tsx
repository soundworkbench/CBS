import * as React from 'react'
import { ArrowLeft, CircuitBoard, Factory, Folder, Gauge, Layers, Radio, Thermometer } from 'lucide-react'
import { Button, DetailDrawer, StatusPill } from '../src/patterns'
import { HierarchyTreeTable, PropertyGrid, type HierarchyTreeColumn, type HierarchyTreeNode } from '../src/records'
import { SampleHeader } from './Sample'

const tones = { 量产: 'ok', 试产: 'info', 规划中: 'quiet', 验证中: 'warn' } as const
interface Part {
  stage: keyof typeof tones
  price?: number
  quantity?: number
  revision?: string
}
type Entry = HierarchyTreeNode<Part>

function group(id: string, title: string, kind: '产线' | '品类' | '系列', children: Entry[]): Entry {
  const Icon = { 产线: Factory, 品类: Folder, 系列: Layers }[kind]
  return { id, title, subtitle: kind, thumbnail: <Icon size={17} />, children,
    data: { stage: children.length ? '量产' : '规划中' } }
}

const catalog = [
  group('L1', '过程测量仪器', '产线', [
    group('P', '压力检测', '品类', [
      group('DP', '微差压系列', '系列', [
        { id: 'DP-10', title: '低压变送器', subtitle: 'DP-10', thumbnail: <Gauge size={19} />,
          data: { stage: '量产', price: 860, quantity: 4 } },
        { id: 'DP-24', title: '隔离采集板', subtitle: 'DP-24', thumbnail: <CircuitBoard size={19} />,
          diffStatus: 'changed', data: { stage: '量产', price: 215, quantity: 8, revision: '每批用量从 4 件调整为 8 件' } },
        { id: 'DP-30', title: '无线传输模块', subtitle: 'DP-30', thumbnail: <Radio size={19} />,
          diffStatus: 'added', data: { stage: '验证中', price: 165, quantity: 4, revision: '增加无线采集通道，每批新增 4 件' } },
      ]),
      group('HP', '高压隔膜系列', '系列', []),
    ]),
    group('T', '温度检测', '品类', [
      group('RT', '热电阻系列', '系列', [
        { id: 'RT-40', title: '铂电阻探头', subtitle: 'RT-40', thumbnail: <Thermometer size={19} />,
          data: { stage: '量产', price: 120, quantity: 12 } },
        { id: 'RT-42', title: '温度补偿板', subtitle: 'RT-42', thumbnail: <CircuitBoard size={19} />,
          data: { stage: '试产', price: 280, quantity: 3 } },
      ]),
    ]),
  ]),
] satisfies Entry[]

const amount = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format
const columns: HierarchyTreeColumn<Part>[] = [
  { key: 'stage', label: '生命周期', render: part => <StatusPill tone={tones[part.stage]}>{part.stage}</StatusPill> },
  { key: 'price', label: '单价（元）', value: part => part.price, format: amount },
  { key: 'quantity', label: '数量（件）', value: part => part.quantity, aggregate: 'sum' },
  { key: 'cost', label: '成本小计（元）', aggregate: 'sum', format: amount,
    value: part => part.price == null || part.quantity == null ? undefined : part.price * part.quantity },
]

export function CatalogTree({ onBack }: { onBack: () => void }) {
  const [detail, setDetail] = React.useState<Entry | null>(null)
  return <>
    <SampleHeader title="产品目录与 BOM 结构"
      description="对比 B 版与 A 版，新增 1 项，变更 1 项。选择行查看明细。"
      actions={<Button variant="outline" onClick={onBack}><ArrowLeft size={15} aria-hidden />返回项目台账</Button>} />
    <HierarchyTreeTable<Part> nodes={catalog} columns={columns} aria-label="产品目录与 BOM 结构"
      firstColumnLabel="产品与组件" showModeToggle showEmptyFilter showCounts onSelect={setDetail} />
    {detail && <DetailDrawer open title={detail.title} code={detail.id}
      description={detail.data.revision} onOpenChange={open => { if (!open) setDetail(null) }}>
      <PropertyGrid items={[
        { label: '生命周期', value: detail.data.stage },
        ...(detail.children ? [{ label: '直接子项', value: detail.children.length }] : [
          { label: '批次用量（件）', value: detail.data.quantity },
          { label: '单价（元）', value: detail.data.price != null && amount(detail.data.price) },
        ]),
      ]} />
    </DetailDrawer>}
  </>
}
