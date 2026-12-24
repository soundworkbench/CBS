import * as React from 'react'
import { pageHref } from './navigation'
import { isPlainClick, SampleHeader, useShowcase } from './Sample'
import { WorkbenchPendingCard } from '../src/cards'
import { StageStepper, TimelineList, type AttachmentItem, type TimelineItem } from '../src/records'
import { AttachmentEditor } from './AttachmentEditor'
import {
  Button, ConfirmDangerDialog, DataCard, DetailDrawer, Input, Label, Select, StatusPill, WorkbenchPagination,
  Tabs, TabsContent, TabsList, TabsTrigger, Textarea, WorkbenchEmpty, WorkbenchError,
  WorkbenchForbidden, WorkbenchLoading,
} from '../src/patterns'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from '../src/ui/dialog'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '../src/ui/alert-dialog'

const buttons = [
  ['default', '主要'], ['secondary', '次要'], ['outline', '描边'],
  ['ghost', '幽灵'], ['destructive', '危险'], ['link', '链接'],
] as const

const tones = [
  ['ok', '已通过'], ['warn', '待复核'], ['danger', '已驳回'],
  ['info', '进行中'], ['neutral', '未开始'], ['quiet', '已归档'],
] as const

const projectStages = [
  { id: 'design', label: '方案设计', description: '需求与规格' },
  { id: 'prototype', label: '样机研制', description: '装调与测试' },
  { id: 'delivery', label: '试产交付', description: '首批 12 台' },
  { id: 'rollout', label: '批量验收', description: '量产与归档' },
] as const

const milestoneTimeline: TimelineItem[] = [
  {
    id: 'tl-3', actor: '制造组', role: '试产放行', status: 'pending', time: '06-18 10:00', dateTime: '2026-06-18',
    detail: '待核对首批良率、装配工时和校准记录，确认放行条件。',
  },
  {
    id: 'tl-2', actor: '质量组', role: '样机验证', status: 'approved', time: '04-24 16:30', dateTime: '2026-04-24',
    detail: '样机达到精度要求，批准转入小批试产。',
  },
  {
    id: 'tl-1', actor: '评审组', role: '方案冻结', status: 'info', time: '02-27 14:00', dateTime: '2026-02-27',
    detail: '锁定光路、机壳与接口规格，启动首台样机装调。',
  },
]

function Fields() {
  const [kind, setKind] = React.useState('optics')
  const [code, setCode] = React.useState('RD-1')
  const invalid = !/^RD-\d{3}$/.test(code)
  return <div className="lab-pad lab-stack">
    <div className="lab-pair">
      <label className="lab-field"><span>项目名称</span>
        <Input name="project" autoComplete="off" defaultValue="激光测距模块" />
      </label>
      <div className="lab-field">
        <Label htmlFor="kind">仪器类别</Label>
        <Select id="kind" name="kind" label="仪器类别" value={kind} onValueChange={setKind} options={[
          { value: 'optics', label: '光学测量' }, { value: 'signal', label: '信号分析' },
          { value: 'thermal', label: '温度校准' },
        ]} />
      </div>
      <div className="lab-field">
        <Label htmlFor="code">项目编号</Label>
        <Input id="code" name="code" autoComplete="off" spellCheck={false} value={code}
          onChange={event => setCode(event.target.value)} aria-invalid={invalid} aria-describedby="code-help" />
        <span id="code-help" className={invalid ? 'lab-error' : 'lab-note'} aria-live="polite">
          {invalid ? '请输入 RD- 和三位数字，如 RD-101' : '编号格式正确'}
        </span>
      </div>
      <label className="lab-field"><span>版本</span>
        <Input disabled value="V1.2" name="revision" />
      </label>
    </div>
    <label className="lab-field"><span>验证说明</span>
      <Textarea name="notes" rows={3} placeholder="记录量程、精度和环境温度…" />
    </label>
  </div>
}

function Overlays({ reset }: { reset(): void }) {
  const [drawer, setDrawer] = React.useState(false)
  return <div className="lab-row lab-pad">
    <Dialog>
      <DialogTrigger asChild><Button>打开弹窗</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>验证要求</DialogTitle>
          <DialogDescription>在三个距离点各取五次读数，记录最大偏差。</DialogDescription>
        </DialogHeader>
        <DialogFooter><DialogClose asChild><Button>知道了</Button></DialogClose></DialogFooter>
      </DialogContent>
    </Dialog>
    <AlertDialog>
      <AlertDialogTrigger asChild><Button variant="outline">重置表单</Button></AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>恢复初始值？</AlertDialogTitle>
          <AlertDialogDescription>本次编辑的字段将被清除。</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction onClick={reset}>确认重置</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <Button variant="secondary" onClick={() => setDrawer(true)}>打开右侧抽屉</Button>
    <DetailDrawer open={drawer} onOpenChange={setDrawer} title="激光测距模块" code="RD-101"
      description="光学测量 · 样机验证" status={<StatusPill tone="info">进行中</StatusPill>}>
      <WorkbenchEmpty message="尚未上传验证报告" />
    </DetailDrawer>
  </div>
}

const pending = [
  { label: '待复核的测距报告', count: 3, time: '10:35' },
  { label: '待确认的样机参数', count: 2, time: '09:20' },
  { label: '待补充的试产记录', count: 4, time: '08:50' },
]

const catalog = { params: { view: 'card' } }

function PendingExample() {
  const { open } = useShowcase()
  const [items, setItems] = React.useState(pending)
  const [offset, setOffset] = React.useState(0)
  const [confirm, setConfirm] = React.useState(false)
  const item = items[offset]
  return <DataCard id="lab-pending" tabIndex={-1} title="待办提醒" pagination={items.length > 1 ? <WorkbenchPagination label="待办分页" previous="上一页" next="下一页"
    offset={offset} pageSize={1} total={items.length} nextOffset={offset + 1 < items.length ? offset + 1 : null}
    onChange={setOffset} /> : null}>
    <div className="lab-pad lab-row lab-pending" onClick={event => {
      if (isPlainClick(event) && (event.target as Element).closest('a.sw-pending-card')) {
        event.preventDefault()
        open('collection', catalog)
      }
    }}>
      {item ? <>
        <WorkbenchPendingCard {...item} path={pageHref('collection', catalog)} />
        <Button size="sm" variant="outline" onClick={() => setConfirm(true)}>清除提醒</Button>
        <ConfirmDangerDialog open={confirm} onOpenChange={setConfirm} title="清除这组提醒？"
          description="仅清除本次演示中的提醒，项目记录会保留。"
          impactSummary={`将清除「${item.label}」中的 ${item.count} 项提醒。`}
          confirmLabel="清除" impactCount={item.count}
          onConfirm={() => {
            setItems(items.filter(entry => entry !== item))
            setOffset(Math.max(0, offset - 1))
            setConfirm(false)
          }} />
      </> : <Button variant="link" onClick={() => setItems(pending)}>恢复示例提醒</Button>}
    </div>
  </DataCard>
}

export function Foundation() {
  const [attachments, setAttachments] = React.useState<AttachmentItem[]>([
    { id: 'report', name: '精度验证报告.pdf', size: 286720 },
  ])
  const [revision, setRevision] = React.useState(0)
  const [pressed, setPressed] = React.useState('')
  const [retried, setRetried] = React.useState(false)
  const [stage, setStage] = React.useState<string>('delivery')
  return <>
    <SampleHeader title="基础控件" description="对照同一组控件在不同主题、密度和交互状态下的表现。" />
    <div className="lab-pair">
      <div className="lab-stack lab-samples">
        <DataCard title="按钮" actions={<span className="lab-note" role="status">{pressed}</span>}>
          <div className="lab-pad lab-stack">
            {[false, true].map(disabled => <div className="lab-row" key={String(disabled)}>
              {buttons.map(([variant, label]) =>
                <Button key={variant} variant={variant} disabled={disabled}
                  onClick={() => setPressed(`已点击「${label}」`)}>{label}</Button>)}
            </div>)}
          </div>
        </DataCard>
        <DataCard title="状态徽标">
          <div className="lab-row lab-pad">
            {tones.map(([tone, label]) => <StatusPill key={tone} tone={tone}>{label}</StatusPill>)}
          </div>
        </DataCard>
      </div>
      <DataCard id="lab-fields" tabIndex={-1} title="表单字段"><Fields key={revision} /></DataCard>
      <div className="lab-stack">
        <DataCard title="页签">
          <Tabs className="lab-pad lab-stack" defaultValue="spec">
            <TabsList aria-label="技术资料">
              <TabsTrigger value="spec">规格</TabsTrigger>
              <TabsTrigger value="history">修订记录</TabsTrigger>
              <TabsTrigger value="archive" disabled>归档</TabsTrigger>
            </TabsList>
            <TabsContent value="spec">量程 0.2–50 m · 重复精度 ±1 mm</TabsContent>
            <TabsContent value="history">V1.2 · 补充低温环境下的测距要求</TabsContent>
          </Tabs>
        </DataCard>
        <DataCard title="弹窗与抽屉"><Overlays reset={() => setRevision(value => value + 1)} /></DataCard>
      </div>
      <DataCard title="附件">
        <div className="lab-pad"><AttachmentEditor items={attachments} onChange={setAttachments} /></div>
      </DataCard>
    </div>
    <div className="lab-pair" id="lab-progress" tabIndex={-1}>
      <DataCard title="阶段步骤条">
        <div className="lab-pad">
          <StageStepper
            aria-label="项目阶段"
            steps={projectStages.map(({ id, label, description }) => ({ id, label, description }))}
            currentStepId={stage}
            onSelectStep={setStage}
          />
        </div>
      </DataCard>
      <DataCard title="纵向时间线">
        <div className="lab-pad">
          <TimelineList label="里程碑记录" items={milestoneTimeline} />
        </div>
      </DataCard>
    </div>
    <PendingExample />
    <div className="lab-states" id="lab-states" tabIndex={-1}>
      <DataCard title="加载中"><WorkbenchLoading message="正在读取报告…" /></DataCard>
      <DataCard title="空数据"><WorkbenchEmpty message="暂无验证报告" /></DataCard>
      <DataCard title="加载失败">
        {retried
          ? <div className="sw-state" role="status">已恢复<Button variant="link" onClick={() => setRetried(false)}>再次模拟</Button></div>
          : <WorkbenchError message="报告读取失败" retryLabel="重试" onRetry={() => setRetried(true)} />}
      </DataCard>
      <DataCard title="无权限"><WorkbenchForbidden message="仅评审组可查看" /></DataCard>
    </div>
  </>
}
