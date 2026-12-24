import * as React from 'react'
import { DataCard } from '../src/patterns'
import { ArrowRight, Check, Copy, AlertCircle } from '../src/shared-icons'
import type { LinkOptions, PageKey } from './navigation'
import { PageLink, SampleHeader } from './Sample'

interface Example {
  page: PageKey
  link?: LinkOptions
  /** What to try there. */
  label: string
}

interface CopyFeedback {
  key: string
  status: 'copied' | 'failed'
}

const techStack = [
  {
    name: 'Untitled UI React',
    badge: 'React Aria + Tailwind',
    license: 'MIT / 开源免费',
    summary: '以 React Aria 为无障碍与交互行为底座，结合 Tailwind 语义令牌构建表单、弹窗、抽屉与焦点闭环。',
  },
  {
    name: 'AG Grid Community v37',
    badge: '免费社区版',
    license: 'MIT',
    summary: '大规模台账、列宽拖拽、列固定、排序与虚拟滚动统一使用社区版，零商业授权费。',
  },
  {
    name: '无竖线树表引擎',
    badge: '~100 行纯函数',
    license: 'Apache-2.0',
    summary: '自研轻量层级展开、搜索保留祖先路径与多列数值汇总引擎，低噪无竖线，易测试易维护。',
  },
  {
    name: '按需懒加载重视图',
    badge: '看板 / 甘特 / 信息流',
    license: '100% 开源合规',
    summary: '阶段看板、关键路径甘特图与媒体信息流按路由/视图动态分包加载，公开仓零闭源商业依赖。',
  },
] as const

const surfaceLayers = [
  {
    level: 'L0',
    key: 'l0',
    name: '裸画布',
    rule: '无边框 · 无阴影',
    usage: '工作台页面底色、页头标题、筛选条与直接铺陈的内容区，减少无意义外框。',
    tokens: '--sw-muted-surface',
  },
  {
    level: 'L1',
    key: 'l1',
    name: '极淡细线与柔底',
    rule: '1px 极淡分隔 · 轻柔底色',
    usage: '左侧导航栏、表头背景、次级分区与分组分隔线，用于建立低噪阅读节奏。',
    tokens: '--sw-hairline / --sw-accent-soft',
  },
  {
    level: 'L2',
    key: 'l2',
    name: '轻边实体',
    rule: '1px 轻边 · 禁止冗余投影',
    usage: '数据卡片、表格容器、输入框与按钮等可交互实体，依靠清晰边框而非阴影区分。',
    tokens: '--sw-surface + --sw-border',
  },
  {
    level: 'L3',
    key: 'l3',
    name: '悬浮层',
    rule: '唯一允许投影层级',
    usage: '弹窗、侧边抽屉、下拉菜单、Popover 与 Tooltip，脱离文档流时使用分层阴影。',
    tokens: '--sw-raised + --sw-shadow-popover',
  },
] as const

const colorTokens = [
  { cssVar: '--sw-accent', label: '品牌主色', usage: '主按钮、激活态、焦点环与链接' },
  { cssVar: '--sw-accent-soft', label: '品牌柔底', usage: '选中项底色、提示横幅与当前页签' },
  { cssVar: '--sw-surface', label: '实体表面 (L2)', usage: '卡片、表格、表单控件默认底色' },
  { cssVar: '--sw-muted-surface', label: '裸画布底色 (L0)', usage: '页面底层画布与侧栏底色' },
  { cssVar: '--sw-text', label: '主文字', usage: '标题、正文与表格主数据' },
  { cssVar: '--sw-muted-text', label: '次级文字', usage: '说明文案、表头、时间戳与辅助标签' },
  { cssVar: '--sw-border', label: '实体轻边框', usage: '卡片、表格、输入框 1px 边框' },
  { cssVar: '--sw-success', label: '成功语义色', usage: '已通过、已完成与正向指标' },
  { cssVar: '--sw-warning', label: '警示语义色', usage: '待确认、临期与中风险提醒' },
  { cssVar: '--sw-danger', label: '危险语义色', usage: '校验错误、逾期与破坏性操作' },
  { cssVar: '--sw-info', label: '信息语义色', usage: '进行中、状态说明与图表主序列' },
] as const

const typographyTokens = [
  {
    key: 'page',
    label: '页面主标题',
    sizeVar: '--sw-fs-page',
    lineVar: '--sw-lh-page',
    spec: '18–20px / 26px',
    note: '页面顶层标题与抽屉主标题',
    sample: '研发项目总览',
  },
  {
    key: 'section',
    label: '一级分区标题',
    sizeVar: '--sw-fs-section',
    lineVar: '--sw-lh-section',
    spec: '14px / 20px',
    note: '卡片标题、区块标题与表单分组',
    sample: '关键里程碑与交付清单',
  },
  {
    key: 'body',
    label: '正文（默认基准）',
    sizeVar: '--sw-fs-body',
    lineVar: '--sw-lh-body',
    spec: '13px / 18px',
    note: '高密度工作台正文、表格单元格与控件文案',
    sample: 'RD-101 激光测距模块 · 良率 99.2%',
  },
  {
    key: 'meta',
    label: '辅助信息（字号下限，零 11px）',
    sizeVar: '--sw-fs-meta',
    lineVar: '--sw-lh-meta',
    spec: '12px / 16px',
    note: '时间戳、字段提示与状态徽标，全站禁用 11px',
    sample: '最近更新 2026-12-24 · 仅允许 12px 及以上',
  },
] as const

const layoutTokens = [
  { cssVar: '--sw-control-height', label: '标准控件高度', fallback: '32px', usage: '按钮、输入框、选择器统一高度' },
  { cssVar: '--sw-row-height', label: '标准表格行高', fallback: '36px', usage: '数据台账与列表默认行高' },
  { cssVar: '--sw-tree-row-height', label: '树表行高', fallback: '30px', usage: '层级树表与分类目录紧凑行高' },
  { cssVar: '--sw-nav-row-height', label: '侧栏导航项高', fallback: '28px', usage: '左侧分组导航菜单单行高度' },
  { cssVar: '--sw-section-gap', label: '区块间距', fallback: '14px', usage: '页面主区块之间的垂直节奏' },
  { cssVar: '--sw-page-pad-x', label: '页面水平内边距', fallback: '20px', usage: '工作台主内容区左右安全边距' },
] as const

const motionTokens: readonly {
  cssVar: string
  label: string
  fallback: string
  summary?: string
  usage: string
}[] = [
  { cssVar: '--radius', label: '基础圆角', fallback: '0.625rem', usage: '卡片、容器与派生 sm/md/lg 圆角基准' },
  { cssVar: '--sw-dur-fast', label: '微交互时长', fallback: '140ms', usage: '悬停、页签切换与胶囊高亮过渡' },
  { cssVar: '--sw-dur-base', label: '面板过渡时长', fallback: '200ms', usage: '抽屉、浮层与展开收起动效' },
  { cssVar: '--sw-ease-out', label: '缓出曲线', fallback: 'cubic-bezier(0.22, 1, 0.36, 1)', usage: '自然减速停止，响应减少动态效果设置' },
  { cssVar: '--sw-shadow-popover', label: 'L3 悬浮投影', fallback: '分层柔和投影', summary: '分层柔和投影', usage: '仅用于弹窗、抽屉与下拉菜单悬浮层' },
]

const ironRules = [
  {
    code: '铁律 01',
    title: '复杂留给系统，简单留给用户',
    detail: '默认推断高频视图、筛选与上下文，不把底层表结构、技术术语或多余配置暴露给业务成员。',
  },
  {
    code: '铁律 02',
    title: '四层表面去套框，信息直达首屏',
    detail: '严格遵守 L0–L3 分层法则，杜绝卡片套卡片、双层边框与非悬浮投影，让业务数据占据视觉主体。',
  },
  {
    code: '铁律 03',
    title: '唯一高密度 4 档字号，严禁 11px',
    detail: '全站统一 13px/18px 正文、12px/16px 辅助、14px/20px 分区与 18–20px 主标题，零 11px 蚂蚁字。',
  },
  {
    code: '铁律 04',
    title: '顶层入口克制，单屏不超载',
    detail: '每页最多 4 个顶级页签、每签最多 5 个汉字；高频筛选默认外露 2–3 项，其余收进二级筛选菜单。',
  },
  {
    code: '铁律 05',
    title: '反馈即时且诚实，绝不误报成功',
    detail: '清晰区分加载中、空态、报错可重试与无权限；剪贴板、保存或提交失败时必须如实提示，禁止假成功。',
  },
  {
    code: '铁律 06',
    title: '破坏性动作可预期，草稿可挽回',
    detail: '删除、清空等危险操作先量化影响对象与数量；表单或抽屉存在未保存修改时，关闭和切换前必须确认。',
  },
  {
    code: '铁律 07',
    title: '语义令牌驱动，原生适配深浅色',
    detail: '全部颜色、间距与阴影走 CSS 语义变量，严禁在业务组件中写死十六进制色值，天然兼容浅色、深色与减弱动效。',
  },
  {
    code: '铁律 08',
    title: '键盘全链路可达，焦点形成闭环',
    detail: 'Tab、方向键、Enter 与 Esc 完整支持；打开弹窗/抽屉时锁定焦点，关闭后焦点准确归还给触发控件。',
  },
] as const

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
    description: '同一行的编码、名称、数量和空值统一使用正文基准字号。编码保留前导零，使用等宽数字，不缩小也不变暗。数值的列头和正文都靠右，实测为 0 时照常显示 0。长型号单行省略，悬停可看全文。状态只用共享的 StatusPill，不在单元格里另写 11px 胶囊，也不改它的内边距。',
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

const integrationSteps = [
  {
    key: 'install',
    step: '01',
    title: '引入仓内私有共享包',
    description: '当前包为仓内私有共享包（未发布至公开 npm），适用于非 CBS、非 NocoBase 的独立 React 18/19 Web 应用；同仓支持 Monorepo workspace 直接引用，跨仓项目请通过 git 依赖或私有制品库引入。',
    code: `// 1) Monorepo 同仓直接通过 workspace 引用（package.json）
"@soundworkbench/workbench-kit": "workspace:*"

// 2) 跨仓项目通过 git 依赖或私有制品库引入
// npm install --registry=<私有制品库地址> @soundworkbench/workbench-kit react react-dom`,
  },
  {
    key: 'styles',
    step: '02',
    title: '挂载根容器类与语义令牌',
    description: '在应用根节点添加 .sw-workbench-root（暗色模式加 data-theme="dark"），按需引入样式并覆写品牌变量。',
    code: `import '@soundworkbench/workbench-kit/aria.css'
import '@soundworkbench/workbench-kit/records.css'

/* 在独立应用的全局样式中按需覆写品牌色令牌 */
.sw-workbench-root {
  --sw-accent: hsl(234 52% 24%);
  --sw-accent-soft: color-mix(in srgb, var(--sw-accent) 9%, var(--sw-surface));
}`,
  },
  {
    key: 'components',
    step: '03',
    title: '直接按需使用纯 React 组件',
    description: '无需 NocoBase 宿主或额外 Provider，即可直接组合页面框架、状态胶囊、卡片与业务复合组件。',
    code: `import {
  Button,
  StatusPill,
  WorkbenchPage,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns'

export function StandaloneApp() {
  return (
    <div className="sw-workbench-root">
      <WorkbenchPage>
        <WorkbenchPageHeader
          title="独立应用"
          description="复用 CBS 统一令牌与活组件"
          actions={<Button>新建记录</Button>}
        />
        <StatusPill tone="ok">已就绪</StatusPill>
      </WorkbenchPage>
    </div>
  )
}`,
  },
] as const

const allLiveVars = [
  ...colorTokens.map(t => t.cssVar),
  ...typographyTokens.flatMap(t => [t.sizeVar, t.lineVar]),
  ...layoutTokens.map(t => t.cssVar),
  ...motionTokens.map(t => t.cssVar),
]

function readComputedVars(node: HTMLElement | null): Record<string, string> {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return {}
  const target = node ?? document.documentElement
  const targetStyle = window.getComputedStyle(target)
  const rootStyle = window.getComputedStyle(document.documentElement)
  const values: Record<string, string> = {}
  for (const cssVar of allLiveVars) {
    const resolved = targetStyle.getPropertyValue(cssVar).trim() || rootStyle.getPropertyValue(cssVar).trim()
    if (resolved) values[cssVar] = resolved
  }
  return values
}

export function Standards() {
  const tokenSectionRef = React.useRef<HTMLElement>(null)
  const [liveVars, setLiveVars] = React.useState<Record<string, string>>({})
  const [copyFeedback, setCopyFeedback] = React.useState<CopyFeedback | null>(null)
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => {
    const sync = () => setLiveVars(readComputedVars(tokenSectionRef.current))
    sync()
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style', 'data-density'],
    })
    return () => observer.disconnect()
  }, [])

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const copyToken = React.useCallback(async (key: string, text: string) => {
    if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current)
    let ok = false
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text)
        ok = true
      }
    } catch {
      ok = false
    }
    setCopyFeedback({ key, status: ok ? 'copied' : 'failed' })
    copyTimerRef.current = setTimeout(() => {
      setCopyFeedback(current => (current?.key === key ? null : current))
    }, 2000)
  }, [])

  const renderCopyButton = (key: string, text: string, ariaLabel: string) => {
    const state = copyFeedback?.key === key ? copyFeedback.status : null
    return (
      <button
        type="button"
        className="lab-ds-copy-btn"
        data-copy-state={state ?? undefined}
        aria-label={ariaLabel}
        onClick={() => void copyToken(key, text)}
      >
        {state === 'copied'
          ? <><Check size={13} aria-hidden /><span>已复制</span></>
          : state === 'failed'
            ? <><AlertCircle size={13} aria-hidden /><span>复制失败</span></>
            : <><Copy size={13} aria-hidden /><span>复制</span></>}
      </button>
    )
  }

  return <>
    <SampleHeader
      title="规范与能力"
      description="CBS 全司设计系统活手册：开源技术底座、四层去套框表面法则、实时单点设计令牌、8 条用户体验铁律、通用交互规范、7 大共享能力与跨项目接入指南。"
    />

    <section className="lab-stack" id="standards-stack" aria-labelledby="standards-stack-heading">
      <div className="sw-showcase-heading">
        <div>
          <h2 id="standards-stack-heading">开源技术底座与选型</h2>
          <p>零商业授权费、公开仓 100% 开源合规，兼顾无障碍交互、高密度大数据性能与轻量按需加载。</p>
        </div>
      </div>
      <div className="lab-ds-stack-grid">
        {techStack.map(item => (
          <article key={item.name} className="lab-ds-card">
            <div className="lab-ds-card-head">
              <h3>{item.name}</h3>
              <span className="lab-ds-badge">{item.license}</span>
            </div>
            <p className="lab-ds-card-sub">{item.badge}</p>
            <p className="lab-ds-card-desc">{item.summary}</p>
          </article>
        ))}
      </div>
    </section>

    <section className="lab-stack" id="standards-layers" aria-labelledby="standards-layers-heading">
      <div className="sw-showcase-heading">
        <div>
          <h2 id="standards-layers-heading">四层表面去套框法则（L0–L3）</h2>
          <p>用表面明度与 1px 极淡细线建立清晰层级，杜绝卡片套卡片；仅 L3 悬浮层允许投影。</p>
        </div>
      </div>
      <div className="lab-ds-layers-grid">
        {surfaceLayers.map(layer => (
          <article key={layer.level} className="lab-ds-layer-card">
            <div className="lab-ds-layer-preview" data-layer={layer.key} aria-hidden="true">
              <div className="lab-ds-layer-surface">
                <span className="lab-ds-layer-tag">{layer.level}</span>
                <span className="lab-ds-layer-sample-bar" />
              </div>
            </div>
            <div className="lab-ds-layer-meta">
              <div className="lab-ds-card-head">
                <h3>{layer.level} · {layer.name}</h3>
                <span className="lab-ds-badge">{layer.rule}</span>
              </div>
              <p className="lab-ds-card-desc">{layer.usage}</p>
              <code className="lab-ds-code-inline">{layer.tokens}</code>
            </div>
          </article>
        ))}
      </div>
    </section>

    <section
      ref={tokenSectionRef}
      className="lab-stack"
      id="standards-tokens"
      aria-labelledby="standards-tokens-heading"
    >
      <div className="sw-showcase-heading">
        <div>
          <h2 id="standards-tokens-heading">单点设计令牌（实时生效 · 一键复制）</h2>
          <p>颜色令牌通过 getComputedStyle 实时读取当前主题生效值；字号锁定高密度 4 档（零 11px），点击任意令牌即可复制 CSS 变量。</p>
        </div>
      </div>

      <div className="lab-ds-token-group">
        <h3 className="lab-ds-group-title">品牌与语义色</h3>
        <div className="lab-ds-color-grid">
          {colorTokens.map(token => {
            const computed = liveVars[token.cssVar]
            return (
              <div key={token.cssVar} className="lab-ds-color-card">
                <span
                  className="lab-ds-swatch"
                  style={{ background: `var(${token.cssVar})` }}
                  aria-hidden="true"
                />
                <div className="lab-ds-token-info">
                  <div className="lab-ds-token-row">
                    <strong>{token.label}</strong>
                    {renderCopyButton(`color:${token.cssVar}`, `var(${token.cssVar})`, `复制 ${token.cssVar}`)}
                  </div>
                  <code className="lab-ds-code-inline">{token.cssVar}</code>
                  <span className="lab-ds-live-val" data-token-var={token.cssVar}>
                    {computed || '宿主主题变量'}
                  </span>
                  <span className="lab-ds-token-usage">{token.usage}</span>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className="lab-ds-token-group">
        <h3 className="lab-ds-group-title">唯一高密度 4 档字号（零 11px）</h3>
        <div className="lab-ds-type-list">
          {typographyTokens.map(item => {
            const size = liveVars[item.sizeVar]
            const line = liveVars[item.lineVar]
            const liveSpec = size && line ? `${size} / ${line}` : item.spec
            const copyValue = `font-size: var(${item.sizeVar}); line-height: var(${item.lineVar});`
            return (
              <div key={item.key} className="lab-ds-type-row">
                <div className="lab-ds-type-meta">
                  <strong>{item.label}</strong>
                  <span className="lab-ds-live-val">{liveSpec}</span>
                  <span className="lab-ds-token-usage">{item.note}</span>
                </div>
                <div
                  className="lab-ds-type-sample"
                  style={{ fontSize: `var(${item.sizeVar})`, lineHeight: `var(${item.lineVar})` }}
                >
                  {item.sample}
                </div>
                <div className="lab-ds-type-actions">
                  <code className="lab-ds-code-inline">{item.sizeVar}</code>
                  {renderCopyButton(`type:${item.key}`, copyValue, `复制 ${item.label} 字号令牌`)}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className="lab-ds-token-pair">
        <div className="lab-ds-token-group">
          <h3 className="lab-ds-group-title">控件高度与布局间距</h3>
          <div className="lab-ds-kv-list">
            {layoutTokens.map(token => {
              const liveValue = liveVars[token.cssVar] || token.fallback
              return (
                <div key={token.cssVar} className="lab-ds-kv-row">
                  <div className="lab-ds-kv-main">
                    <strong>{token.label}</strong>
                    <code className="lab-ds-code-inline">{token.cssVar}</code>
                    <span className="lab-ds-token-usage">{token.usage}</span>
                  </div>
                  <div className="lab-ds-kv-end">
                    <span className="lab-ds-live-val lab-ds-kv-value" title={liveValue}>{liveValue}</span>
                    {renderCopyButton(`layout:${token.cssVar}`, `var(${token.cssVar})`, `复制 ${token.cssVar}`)}
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        <div className="lab-ds-token-group">
          <h3 className="lab-ds-group-title">圆角、动效与悬浮阴影</h3>
          <div className="lab-ds-kv-list">
            {motionTokens.map(token => {
              const liveValue = liveVars[token.cssVar] || token.fallback
              const displayValue = token.summary ?? liveValue
              return (
                <div key={token.cssVar} className="lab-ds-kv-row">
                  <div className="lab-ds-kv-main">
                    <strong>{token.label}</strong>
                    <code className="lab-ds-code-inline">{token.cssVar}</code>
                    <span className="lab-ds-token-usage">{token.usage}</span>
                  </div>
                  <div className="lab-ds-kv-end">
                    <span className="lab-ds-live-val lab-ds-kv-value" title={liveValue}>{displayValue}</span>
                    {renderCopyButton(`motion:${token.cssVar}`, `var(${token.cssVar})`, `复制 ${token.cssVar}`)}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      <div className="lab-ds-sr-status" role="status" aria-live="polite">
        {copyFeedback
          ? (copyFeedback.status === 'copied' ? '令牌或代码已复制到剪贴板' : '剪贴板不可用，复制失败')
          : ''}
      </div>
    </section>

    <section className="lab-stack" id="standards-iron-rules" aria-labelledby="standards-iron-rules-heading">
      <div className="sw-showcase-heading">
        <div>
          <h2 id="standards-iron-rules-heading">8 条用户体验铁律</h2>
          <p>所有业务工作台与独立 Web 应用共同遵守的设计底线，评审与验收逐项对照。</p>
        </div>
      </div>
      <ol className="lab-ds-iron-rules">
        {ironRules.map(rule => (
          <li key={rule.code} className="lab-ds-iron-item">
            <span className="lab-ds-iron-code">{rule.code}</span>
            <div className="lab-ds-iron-body">
              <strong>{rule.title}</strong>
              <p>{rule.detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>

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
          <p>各工作台共用的 7 大平台能力，以及从哪里接入。</p>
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

    <section className="lab-stack" id="standards-integration" aria-labelledby="standards-integration-heading">
      <div className="sw-showcase-heading">
        <div>
          <h2 id="standards-integration-heading">跨项目接入指南</h2>
          <p>非 CBS、非 NocoBase 的公司其他独立前端项目，可直接引入 @soundworkbench/workbench-kit 样式令牌与纯 React 组件。</p>
        </div>
      </div>
      <div className="lab-ds-integration-list">
        {integrationSteps.map(item => (
          <article key={item.key} className="lab-ds-code-card">
            <div className="lab-ds-code-header">
              <div className="lab-ds-code-title">
                <span className="lab-ds-step-num">{item.step}</span>
                <div>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                </div>
              </div>
              {renderCopyButton(`code:${item.key}`, item.code, `复制 ${item.title} 代码`)}
            </div>
            <pre className="lab-ds-pre"><code>{item.code}</code></pre>
          </article>
        ))}
      </div>
    </section>
  </>
}
