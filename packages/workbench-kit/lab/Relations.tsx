import * as React from 'react'
import { RelationGraph, type RelationGraphEdge, type RelationGraphNode } from '../src/relation-graph'
import { Activity, Box, Cpu, Layers } from '../src/shared-icons'
import { SampleHeader, SceneState, useShowcase } from './Sample'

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

export function RelationSample() {
  const { scene } = useShowcase()
  const empty = scene === 'empty'
  return <>
    <SampleHeader title="关系图谱" description="点选节点查看上下游，再次点选或按 Esc 取消。示例为虚构的声学测试方案。" />
    <SceneState name="关联关系">
      <RelationGraph title="产品与模组关系" nodes={empty ? [] : nodes} edges={empty ? [] : edges} />
    </SceneState>
  </>
}
