import * as React from 'react'
import { SystemBlueprintView, type BlueprintWorkbenchSpec } from '../src/blueprint'
import { SceneBar, SceneState, useShowcase } from './Sample'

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

export function BlueprintSample() {
  const { scene } = useShowcase()
  // The view brings its own heading.
  return <>
    <SceneBar />
    <SceneState name="蓝图">
      <SystemBlueprintView defaultTab="map"
        spec={scene === 'empty' ? { ...blueprint, nodes: [], domainNodes: [], domainRelations: [] } : blueprint} />
    </SceneState>
  </>
}
