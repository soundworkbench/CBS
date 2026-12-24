import * as React from 'react'
import { DataCard } from '../src/patterns'
import { ArrowRight } from '../src/shared-icons'
import type { LinkOptions, PageKey } from './navigation'
import { PageLink, SampleHeader } from './Sample'

interface Example {
  page: PageKey
  link?: LinkOptions
  /** What to try there. */
  label: string
}

const guidelines: { id: string; title: string; description: string; examples: Example[] }[] = [
  { id: 'actions', title: '页面与主操作',
    description: '标题说明当前任务，右侧放最常用的操作。次要操作留在对应的记录或区域内。',
    examples: [{ page: 'collection', link: { params: { view: 'board' } }, label: '数据视图看板态的「推进状态」' }] },
  { id: 'views', title: '场景视图',
    description: '只放 2 到 3 个高频场景，各种状态交给多选筛选。列表、卡片、树表、看板与甘特图共用一组条件，切换后保留结果。',
    examples: [{ page: 'collection', label: '切换多模态数据视图' }] },
  { id: 'filters', title: '搜索与筛选',
    description: '默认露出 2 到 3 个常用筛选，其余收进「筛选」菜单。筛选后更新命中数，有条件生效时才显示重置。',
    examples: [{ page: 'collection', label: '多选筛选' }, { page: 'collection', link: { params: { view: 'tree' } }, label: '树表搜索并保留上级' }] },
  { id: 'lists', title: '列表与分页',
    description: '编号和名称方便定位记录，数值按列右对齐。筛选条件变化时回到第一页。',
    examples: [{ page: 'collection', label: '分页列表' }, { page: 'metrics', label: '数值对比' }] },
  { id: 'cells', title: '表格单元格',
    description: '同一行的编码、名称、数量和空值统一用 14px 正文。编码保留前导零，使用等宽数字，不缩小也不变暗。数值的列头和正文都靠右，实测为 0 时照常显示 0。长型号单行省略，悬停可看全文。状态只用共享的 StatusPill，不在单元格里另写 11px 胶囊，也不改它的内边距。',
    examples: [{ page: 'collection', link: { params: { view: 'catalog' } }, label: '长型号、零库存和空值' }, { page: 'collection', link: { params: { view: 'tree' } }, label: '树表的数值与汇总' }] },
  { id: 'bulk', title: '批量操作',
    description: '选中记录后显示操作栏和数量。更换筛选条件时清空选择，避免误改隐藏记录。加载或出错时停用批量操作。',
    examples: [{ page: 'collection', label: '勾选项目' }] },
  { id: 'drawer', title: '详情抽屉',
    description: '在原页查看详情，按当前结果顺序切换记录。有未保存的修改时，关闭和切换前先询问。关闭后将焦点还给触发控件。',
    examples: [{ page: 'collection', link: { scene: 'draft' }, label: '带草稿切换项目' }, { page: 'collection', link: { params: { view: 'gantt' } }, label: '甘特任务详情' }] },
  { id: 'forms', title: '表单校验',
    description: '错误紧邻字段，写清修正方法。提交失败时保留输入，并将焦点移到首个错误。',
    examples: [
      { page: 'foundation', link: { target: 'lab-fields' }, label: '字段提示' },
      { page: 'lines', link: { scene: 'draft' }, label: '保存失败后重试' },
    ] },
  { id: 'danger', title: '危险操作',
    description: '确认前列出影响对象和数量。按钮写明具体动作，取消后保留原数据。',
    examples: [{ page: 'foundation', link: { target: 'lab-pending' }, label: '清除提醒' }] },
  { id: 'states', title: '状态与恢复',
    description: '区分加载中、无数据、加载失败和无权限。加载失败可重试，缺少权限时说明访问条件。',
    examples: [
      { page: 'collection', link: { scene: 'error' }, label: '报错重试' },
      { page: 'collection', link: { scene: 'empty' }, label: '空态' },
      { page: 'foundation', link: { target: 'lab-states' }, label: '四种状态对照' },
    ] },
  { id: 'signoff', title: '进度与签核',
    description: '用文字标明当前阶段和签核结果。驳回时展示原因，让经办人知道要改什么。',
    examples: [{ page: 'foundation', link: { target: 'lab-progress' }, label: '阶段步骤与时间线' }, { page: 'record', label: '活动记录' }] },
  { id: 'charts', title: '图表与明细',
    description: '标明时间范围和单位，同一指标使用相同刻度。提供明细表，便于核对数值。甘特图中可沿依赖线查看前后任务，开启「关键路径」定位影响交付日期的环节。',
    examples: [{ page: 'metrics', label: '趋势图与明细表' }, { page: 'collection', link: { params: { view: 'gantt' } }, label: '关键路径' }] },
  { id: 'keyboard', title: '键盘与焦点',
    description: '用 Tab 依次到达操作控件，用方向键切换页签。保留可见焦点，支持 Esc 关闭浮层。',
    examples: [{ page: 'triage', label: '用 J / K 换条目' }, { page: 'collection', link: { params: { view: 'tree' } }, label: '用方向键展开层级' }] },
]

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

export function Standards() {
  return <>
    <SampleHeader title="规范与能力" description="交互规范与平台共享能力参考。每条规则均附可操作示例，点规则名称可取得该条的直达链接。" />
    <section className="lab-stack" id="standards-guidelines" aria-labelledby="standards-guidelines-heading">
      <div className="sw-showcase-limits">
        <h2 id="standards-guidelines-heading">体验红线</h2>
        <p>每页最多 4 个顶级页签，每签最多 5 个汉字，更多入口改用左侧分组导航。颜色统一使用主题变量，禁止写入十六进制色值。兼容浅色、深色主题和减少动态效果设置。</p>
      </div>
      <ol className="lab-rules">
        {guidelines.map(({ id, title, description, examples }) => <li key={id} id={'rule-' + id} tabIndex={-1}>
          <h3><PageLink page="standards" link={{ target: 'rule-' + id }}>{title}</PageLink></h3>
          <p>{description}</p>
          <ul aria-label={title + '示例'}>
            {examples.map(({ page, link, label }) => <li key={label}>
              <PageLink page={page} link={link}>{label}<ArrowRight size={14} aria-hidden /></PageLink>
            </li>)}
          </ul>
        </li>)}
      </ol>
    </section>
    <section className="lab-stack" id="standards-capabilities" aria-labelledby="standards-capabilities-heading">
      <div className="sw-showcase-heading">
        <div>
          <h2 id="standards-capabilities-heading">共享能力</h2>
          <p>各工作台共用的平台能力，以及从哪里接入。</p>
        </div>
      </div>
      <div className="sw-showcase-grid sw-showcase-capabilities">
        {capabilities.map(({ title, description, entry, scope }) => <DataCard key={title}>
          <h3>{title}</h3>
          <p>{description}</p>
          <dl>
            <dt>复用入口</dt><dd>{entry}</dd>
            <dt>适用范围</dt><dd>{scope}</dd>
          </dl>
        </DataCard>)}
      </div>
    </section>
  </>
}
