import * as React from 'react'
import { ComparisonMatrix, type ComparisonMatrixRow } from '../src/comparison-matrix'
import { StatusPill } from '../src/patterns'
import { SampleHeader, SceneState, useShowcase } from './Sample'

const columns = [
  { id: 'a', label: 'A10', badge: <StatusPill>基准</StatusPill> },
  { id: 'b', label: 'A20', badge: <StatusPill tone="ok">推荐</StatusPill> },
  { id: 'c', label: 'A30' },
  { id: 'd', label: 'A40' },
]

const verified = { value: 'verified', display: <StatusPill tone="ok">已验证</StatusPill> }
const metrics: ComparisonMatrixRow[] = [
  { id: 'pattern', group: '拾音性能', label: '指向性',
    cells: { a: '心形', b: '心形', c: '超心形', d: '全向' } },
  { id: 'noise', group: '拾音性能', label: '底噪 (dBA)',
    cells: { a: 18, b: 12, c: 16, d: 15 } },
  { id: 'peak', group: '拾音性能', label: '最大声压级 (dB)',
    cells: { a: 120, b: 132, c: 128, d: 124 } },
  { id: 'rate', group: '数字接口', label: '采样率 (kHz)',
    cells: { a: 48, b: 48, c: 48, d: 48 } },
  { id: 'monitor', group: '数字接口', label: '实时监听',
    cells: { a: false, b: true, c: true, d: false } },
  { id: 'port', group: '数字接口', label: '连接方式',
    cells: { a: 'USB-C', b: 'USB-C', c: 'USB-C', d: 'USB-C' } },
  { id: 'check', group: '验证进度', label: '声学校准',
    cells: { a: verified, b: verified, c: verified,
      d: { value: 'pending', display: <StatusPill tone="warn">待复测</StatusPill> } } },
]

export function ComparisonSample() {
  const { scene } = useShowcase()
  return <>
    <SampleHeader title="对比矩阵" description="横向对照多个方案的参数，可只看差异项。示例为虚构的麦克风样机数据。" />
    <SceneState name="对比数据">
      <ComparisonMatrix title="方案参数对比" columns={columns} rows={scene === 'empty' ? [] : metrics} />
    </SceneState>
  </>
}
