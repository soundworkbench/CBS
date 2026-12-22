import * as React from 'react'
import { Foundation } from '../lab/Foundation'
import { AcousticReview } from '../lab/AcousticReview'
import { AcousticQuote } from '../lab/AcousticQuote'
import { Ledger } from '../lab/Ledger'
import { Pipeline } from '../lab/Pipeline'
import { Dashboard } from '../lab/Dashboard'
import { DataCard, PageTabs, WorkbenchPage, WorkbenchPageHeader, WorkbenchTabs } from './patterns'

const tabs = [
  { key: 'foundation', label: '基础组件' },
  { key: 'samples', label: '业务样板' },
  { key: 'guidelines', label: '交互规范' },
  { key: 'capabilities', label: '共享能力' },
] as const
const samples = [
  { key: 'ledger', label: '项目台账与卡片' },
  { key: 'pipeline', label: '商机看板与签核' },
  { key: 'dashboard', label: '驾驶舱与甘特图' },
] as const
const densities = [{ key: 'comfortable', label: '常规' }, { key: 'compact', label: '紧凑' }] as const

type Tab = typeof tabs[number]['key']
type Sample = typeof samples[number]['key']
type Density = typeof densities[number]['key']

const guidelines = [
  ['页面与主操作', '标题说明当前任务，右侧放最常用的操作。次要操作留在对应的记录或区域内。'],
  ['页签与视图', '用短名区分同级内容。列表和卡片共用一组筛选条件，切换后保留结果。'],
  ['搜索与筛选', '搜索框写明可查字段，筛选后更新命中数。提供一键重置，方便回到完整列表。'],
  ['列表与分页', '编号和名称方便定位记录，数值按列右对齐。筛选条件变化时回到第一页。'],
  ['批量操作', '选中记录后显示操作栏和数量。更换筛选条件时清空选择，避免误改隐藏记录。'],
  ['详情抽屉', '在原页查看详情，按当前结果顺序切换记录。关闭后将焦点还给触发控件。'],
  ['表单校验', '错误紧邻字段，写清修正方法。提交失败时保留输入，并将焦点移到首个错误。'],
  ['危险操作', '确认前列出影响对象和数量。按钮写明具体动作，取消后保留原数据。'],
  ['状态与恢复', '区分加载中、无数据、加载失败和无权限。加载失败可重试，缺少权限时说明访问条件。'],
  ['进度与签核', '用文字标明当前阶段和签核结果。驳回时展示原因，让经办人知道要改什么。'],
  ['图表与明细', '标明时间范围和单位，同一指标使用相同刻度。提供明细表，便于核对数值。甘特图中可沿依赖线查看前后任务，开启「关键路径」定位影响交付日期的环节。'],
  ['键盘与焦点', '用 Tab 依次到达操作控件，用方向键切换页签。保留可见焦点，支持 Esc 关闭浮层。'],
] as const

const capabilities = [
  {
    title: '统一外壳与域切换',
    description: '按成员权限展示可用工作台，切换业务域时沿用同一套导航和个人偏好。',
    entry: '工作台注册表与「切换工作台」菜单',
    scope: '新业务域、侧栏菜单和跨域导航',
  },
  {
    title: '统一个人 MCP 聚合网关',
    description: '按当前成员的授权汇总可用工具，支持查看调用记录和撤销个人接入。',
    entry: '设置中的「MCP 接入」',
    scope: '个人工具接入、跨工作台查询和调用审计',
  },
  {
    title: '四级系统蓝图与标杆实证',
    description: '逐级展开功能树，在末级功能对照验收条件、标杆资料和验证记录。',
    entry: '「系统蓝图」与 SystemBlueprintView',
    scope: '功能规划、差距分析和验收追踪',
  },
  {
    title: '统一消息与审批通知引擎',
    description: '汇总各工作台的待办数量，成员可按来源筛选并返回原单据处理。',
    entry: '工作台待办适配器与「待办收件箱」',
    scope: '审批提醒、签核任务和待处理事项',
  },
  {
    title: '统一受控附件存储',
    description: '附件跟随业务记录管理，上传和读取时按记录权限检查访问范围。',
    entry: '受控附件服务与 AttachmentList',
    scope: '表单附件、审批材料和交付文档',
  },
  {
    title: '统一问题反馈闭环',
    description: '成员提交问题后可按编号跟踪处理进度，受理人员集中更新处理结果。',
    entry: '「问题反馈」中的「提交反馈」与「我的反馈」',
    scope: '使用问题、缺陷报告和改进建议',
  },
  {
    title: '唯一工作台管理中心',
    description: '管理员集中维护成员权限、核对变更记录并受理各工作台的反馈。',
    entry: '设置中的「系统管理」',
    scope: '跨工作台成员管理、安全审计和反馈受理',
  },
] as const

function Guidelines() {
  return <>
    <section className="sw-showcase-limits">
      <h2>体验红线</h2>
      <p>每页最多 4 个顶级页签，每签最多 5 个汉字。颜色统一使用主题变量，禁止写入十六进制色值。兼容浅色、深色主题和减少动态效果设置。</p>
    </section>
    <div className="sw-showcase-grid">
      {guidelines.map(([title, description]) => <DataCard key={title}>
        <h3>{title}</h3>
        <p>{description}</p>
      </DataCard>)}
    </div>
  </>
}

function Capabilities() {
  return <div className="sw-showcase-grid sw-showcase-capabilities">
    {capabilities.map(({ title, description, entry, scope }) => <DataCard key={title}>
      <h2>{title}</h2>
      <p>{description}</p>
      <dl>
        <dt>复用入口</dt><dd>{entry}</dd>
        <dt>适用范围</dt><dd>{scope}</dd>
      </dl>
    </DataCard>)}
  </div>
}

export interface DesignShowcaseViewProps {
  locale?: string
  initialTab?: Tab
}

export function DesignShowcaseView({ locale = 'zh-CN', initialTab = 'foundation' }: DesignShowcaseViewProps) {
  const [tab, setTab] = React.useState<Tab>(initialTab)
  const [density, setDensity] = React.useState<Density>('comfortable')
  const [sample, setSample] = React.useState<Sample>('ledger')
  const [openInCards, setOpenInCards] = React.useState(false)

  function openCatalog() {
    setSample('ledger')
    setOpenInCards(true)
    setTab('samples')
  }

  return <WorkbenchPage className="sw-showcase" lang={locale} data-density={density}>
    <WorkbenchPageHeader title="设计组件" description="全司共用的 UI 规范与活组件库。可直接试用组件，或在业务样板中体验完整流程。"
      actions={<WorkbenchTabs<Density> label="密度" items={densities} value={density} onChange={setDensity} />} />
    <PageTabs<Tab> label="设计组件" items={tabs} value={tab} onChange={next => {
      setOpenInCards(false)
      setTab(next)
    }}>
      <div className="sw-showcase-content">
        {tab === 'foundation' && <>
          <Foundation onOpenCatalog={openCatalog} />
          <AcousticReview />
          <AcousticQuote />
        </>}
        {tab === 'samples' && <>
          <WorkbenchTabs<Sample> label="业务样板" items={samples} value={sample} onChange={next => {
            setOpenInCards(false)
            setSample(next)
          }} />
          {sample === 'ledger' && <Ledger initialView={openInCards ? 'grid' : 'list'} />}
          {sample === 'pipeline' && <Pipeline />}
          {sample === 'dashboard' && <Dashboard />}
        </>}
        {tab === 'guidelines' && <Guidelines />}
        {tab === 'capabilities' && <Capabilities />}
      </div>
    </PageTabs>
  </WorkbenchPage>
}

export default DesignShowcaseView
