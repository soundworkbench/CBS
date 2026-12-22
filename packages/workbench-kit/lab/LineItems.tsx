import * as React from 'react'
import { DataCard } from '../src/patterns'
import { QuoteLineEditor, type QuoteLine } from '../src/quote-line-editor'
import { InlineEditableTable, type InlineEditableColumn, type InlineEditableRow } from '../src/records'
import { SampleHeader, SceneState, useSave, useShowcase } from './Sample'

const lines: QuoteLine[] = [
  { id: 'host', name: '同步采集主机', specification: '16 通道 · 24 bit', quantity: 1, unitPrice: 18600 },
  { id: 'probe', name: '测量麦克风', specification: '半英寸 · 自由场', quantity: 8, unitPrice: 1250, discountRate: 10 },
  { id: 'calibrator', name: '声学校准器', specification: '94 dB · 1 kHz', quantity: 1, unitPrice: 2400 },
]

const goalColumns: InlineEditableColumn[] = [
  { key: 'line', label: '产品线' },
  ...['7月', '8月', '9月'].map(label => ({
    key: label, label, inputType: 'number' as const, unit: '台', editable: true,
    validate: (value: string) => value && Number.isInteger(Number(value)) && Number(value) >= 0
      ? null : '请输入非负整数',
  })),
  { key: 'total', label: '季度合计', inputType: 'number', unit: '台' },
]

const goals = [['光学测量', 40], ['信号分析', 32], ['温度校准', 28], ['精密传感', 20]] as const

function MonthlyGoals() {
  const [rows, setRows] = React.useState<InlineEditableRow[]>(() => goals.map(([title, plan]) => ({
    id: title, values: { line: title, '7月': plan, '8月': plan + 2, '9月': plan + 4 },
  })))
  return <DataCard title="月度交付目标"
    actions={<span className="lab-note">点击月度目标编辑，Enter 保存，Esc 撤销</span>}>
    <InlineEditableTable aria-label="月度交付目标" columns={goalColumns}
      rows={rows.map(({ id, values }) => ({
        id, values: { ...values, total: Number(values['7月']) + Number(values['8月']) + Number(values['9月']) },
      }))}
      onCommitCell={(id, key, value) => setRows(rows => rows.map(row => row.id === id
        ? { ...row, values: { ...row.values, [key]: value } }
        : row))} />
  </DataCard>
}

export function LineItemsSample() {
  const { scene } = useShowcase()
  const save = useSave()
  const [snapshot, setSnapshot] = React.useState<QuoteLine[]>()
  return <>
    <SampleHeader title="明细录入"
      description="逐行录入数量、单价和折扣并实时合计，或在单元格内直接改数。示例为虚构的声学测试方案。" />
    <SceneState name="明细">
      <div className="lab-stack">
        <QuoteLineEditor title="报价明细" initialLines={scene === 'empty' ? [] : lines} taxRate={13}
          onSave={async next => { await save(); setSnapshot(next) }} />
        <span className="lab-note" role="status">{snapshot ? `本次保存了 ${snapshot.length} 项明细。` : '修改数量或折扣率可试算总价。'}示例仅保存在当前页面。</span>
      </div>
      {scene !== 'empty' && <MonthlyGoals />}
    </SceneState>
  </>
}
