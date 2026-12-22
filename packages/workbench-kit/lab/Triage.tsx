import * as React from 'react'
import { SplitTriageInbox, type SplitTriageItem } from '../src/split-triage-inbox'
import { Button, StatusPill } from '../src/patterns'
import { SampleHeader, SceneState, useShowcase } from './Sample'

interface Review extends SplitTriageItem {
  kind: '异常' | '冲突'
  finding: string
  next: string
}

const reviews: Review[] = [
  { id: 'QA-041', title: 'A40 底噪超限', kind: '异常', summary: '消声室复测 · 10:42', unread: true, priority: 'high',
    finding: '三次测得的底噪分别为 17、18 和 17 dBA，均高于样机目标值 15 dBA。',
    next: '断开监听设备后重新采样。若底噪仍高于目标值，转交硬件组排查供电干扰。' },
  { id: 'QA-040', title: 'A30 指向性标注冲突', kind: '冲突', summary: '规格核对 · 10:16', unread: true,
    finding: '规格表标为超心形，包装样稿仍标为心形。最新极坐标测试图与规格表一致。',
    next: '将包装样稿退回编辑，附上最新测试图。' },
  { id: 'QA-039', title: 'A20 监听延迟波动', kind: '异常', summary: '固件验证 · 09:50', priority: 'normal',
    finding: '切换输入源后，监听延迟从 4 ms 升至 11 ms。重连设备后恢复。',
    next: '用同一音频片段复测两版固件，记录首次切换时的延迟。' },
  { id: 'QA-038', title: 'A10 采样率记录冲突', kind: '冲突', summary: '归档核对 · 09:20', priority: 'low',
    finding: '旧版报告写入 44.1 kHz，原始录音和修订报告均为 48 kHz。',
    next: '核对录音文件头，通过后归档修订报告。' },
]

export function TriageSample() {
  const { scene } = useShowcase()
  const [results, setResults] = React.useState<Record<string, string>>({})
  return <>
    <SampleHeader title="分栏分诊" description="左侧选条目，右侧看详情并处理，按 J / K 切换上下条。示例为虚构的麦克风样机数据。" />
    <SceneState name="收件">
      <SplitTriageInbox title="待处理事项" items={scene === 'empty' ? [] : reviews}
        filters={['异常', '冲突'].map(kind => ({ id: kind, label: kind, matches: (item: Review) => item.kind === kind }))}
        renderActions={item => <>
          {['退回', '转交', '通过'].map(action => <Button key={action} size="sm"
            variant={action === '通过' ? 'default' : 'ghost'}
            onClick={() => setResults(previous => ({ ...previous, [item.id]: action }))}>
            {action}
          </Button>)}
        </>}
        renderDetail={item => <div className="lab-review">
          <div className="lab-row lab-note"><span translate="no">{item.id}</span>
            <StatusPill tone={item.kind === '异常' ? 'warn' : 'info'}>{item.kind}</StatusPill>
            {item.summary}
          </div>
          <p>{item.finding}</p>
          <strong>处理建议</strong>
          <p>{item.next}</p>
          <div role="status">{results[item.id]
            ? `模拟操作完成，${item.id} 已${results[item.id]}。`
            : '示例数据，操作仅在当前页面生效。'}</div>
        </div>} />
    </SceneState>
  </>
}
