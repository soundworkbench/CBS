import * as React from 'react'
import { SystemBlueprintView, type BlueprintWorkbenchSpec } from '../src/blueprint'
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

const blueprint: BlueprintWorkbenchSpec = {
  id: 'delivery', title: '系统蓝图', subtitle: '从订单排期到出厂验收',
  domainNodes: [{ id: 'order', title: '销售订单' }, { id: 'batch', title: '交付批次' }, { id: 'inspection', title: '出厂检验' }],
  domainRelations: [
    { from: 'order', to: 'batch', label: '拆分排期' },
    { from: 'batch', to: 'inspection', label: '提交送检' },
  ],
  nodes: [{
    id: 'supply', title: '交付管理', children: [{
      id: 'plan', title: '履约计划', children: [
        { id: 'schedule', title: '批次排期', children: [
          { id: 'split', title: '订单拆分', summary: '按到货日期分配交付批次。', viewForm: '台账', tabs: ['待排期', '已排期'], status: 'in_progress' },
          { id: 'load', title: '产能核算', summary: '对照各组剩余工时。', viewForm: '看板', status: 'planned' },
        ] },
        { id: 'quality', title: '质量验收', children: [
          { id: 'test', title: '出厂检验单', summary: '按仪器编号记录实测值。', viewForm: '表单', status: 'in_progress' },
          { id: 'cert', title: '合格证归档', summary: '等待检验模板定版。', viewForm: '清单', status: 'blocked' },
        ] },
      ],
    }],
  }],
  architecture: {
    layers: [
      { id: 'plan', name: '排期', responsibility: '分配批次和交期', components: ['订单台账', '产能日历'] },
      { id: 'accept', name: '验收', responsibility: '逐台核验并归档', components: ['检验单', '合格证'] },
    ],
  },
}

export function RelationSample() {
  const { scene } = useShowcase()
  const empty = scene === 'empty'
  return <>
    <SampleHeader title="关系与蓝图"
      description="点选拓扑节点查看上下游依赖，并在下方四级系统蓝图中展开功能树与架构分层。示例为虚构的声学测试与交付方案。" />
    <SceneState name="关系与蓝图">
      <RelationGraph title="产品与模组关系" nodes={empty ? [] : nodes} edges={empty ? [] : edges} />
      <SystemBlueprintView defaultTab="map"
        spec={empty ? { ...blueprint, nodes: [], domainNodes: [], domainRelations: [] } : blueprint} />
    </SceneState>
  </>
}
