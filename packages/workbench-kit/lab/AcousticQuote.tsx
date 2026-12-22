import * as React from 'react'
import { Activity, Box, Cpu, Layers } from '../src/shared-icons'
import { QuoteLineEditor, type QuoteLine } from '../src/quote-line-editor'
import { SampleHeader } from './Sample'
import { RelationGraph, type RelationGraphEdge, type RelationGraphNode } from '../src/relation-graph'

const lines: QuoteLine[] = [
  { id: 'host', name: '同步采集主机', specification: '16 通道 · 24 bit', quantity: 1, unitPrice: 18600 },
  { id: 'probe', name: '测量麦克风', specification: '半英寸 · 自由场', quantity: 8, unitPrice: 1250, discountRate: 10 },
  { id: 'calibrator', name: '声学校准器', specification: '94 dB · 1 kHz', quantity: 1, unitPrice: 2400 },
]

const nodes: RelationGraphNode[] = [
  { id: 'AC-16', group: '产品型号', title: '多通道声学测试系统', icon: <Box size={18} />, count: 2 },
  { id: 'AC-08', group: '产品型号', title: '便携声级分析仪', icon: <Box size={18} />, count: 1 },
  { id: 'MOD-16', group: '核心模组', title: '同步采集模组', icon: <Layers size={18} />, count: 2 },
  { id: 'MOD-05', group: '核心模组', title: '信号调理模组', icon: <Layers size={18} />, count: 1 },
  { id: 'CBB-12', group: '传感器 CBB', title: '电容式拾音单元', icon: <Activity size={18} />,
    status: { label: '已验证', tone: 'ok' } },
  { id: 'CBB-25', group: '传感器 CBB', title: '采样时钟芯片', icon: <Cpu size={18} />,
    status: { label: '待复测', tone: 'warn' } },
  { id: 'CBB-07', group: '传感器 CBB', title: '低噪声前置放大器', icon: <Activity size={18} />,
    status: { label: '已验证', tone: 'ok' } },
]

const edges: RelationGraphEdge[] = [
  { source: 'AC-16', target: 'MOD-16' }, { source: 'AC-16', target: 'MOD-05' },
  { source: 'AC-08', target: 'MOD-05' }, { source: 'MOD-16', target: 'CBB-12' },
  { source: 'MOD-16', target: 'CBB-25' }, { source: 'MOD-05', target: 'CBB-07' },
]

export function AcousticQuote() {
  const [snapshot, setSnapshot] = React.useState<QuoteLine[]>()
  return <>
    <SampleHeader title="报价与图谱" description="行内修改数量和折扣并实时合计，点选节点查看上下游关系。示例为虚构的声学测试方案。" />
    <div className="lab-stack">
      <QuoteLineEditor title="行内报价明细" initialLines={lines} taxRate={13}
        onSave={async next => setSnapshot(next)} />
      <span className="lab-note">{snapshot ? `本次保存了 ${snapshot.length} 项明细。` : '修改数量或折扣率可试算总价。'}示例仅保存在当前页面。</span>
    </div>
    <RelationGraph title="关系图谱" nodes={nodes} edges={edges} />
  </>
}
