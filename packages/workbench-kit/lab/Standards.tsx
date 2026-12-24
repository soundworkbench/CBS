import * as React from 'react'
import { DataCard } from '../src/patterns'
import { ArrowRight, Check, Copy } from '../src/shared-icons'
import type { LinkOptions, PageKey } from './navigation'
import { PageLink, SampleHeader } from './Sample'

interface Example {
  page: PageKey
  link?: LinkOptions
  /** What to try there. */
  label: string
}

const techStack = [
  {
    layer: '通用控件与无障碍层',
    choice: 'Untitled UI React',
    detail: '底层采用 React Aria + Tailwind，内建键盘导航、焦点回还、弹窗/抽屉与表单无障碍语义，开箱即符合高对比度与减少动态效果要求。',
    license: 'MIT / Apache-2.0 · 零商业授权费',
  },
  {
    layer: '数据表与树表层',
    choice: 'AG Grid Community（MIT · v37）',
    detail: '免费社区版统一升级至 v37，配合约 100 行纯函数无竖线树表引擎（层级展开、汇总聚合与差异高亮），彻底摆脱商业企业版授权绑定。',
    license: 'MIT · 零商业授权费',
  },
  {
    layer: '按需懒加载专业视图',
    choice: '看板 / 甘特图 / 信息流按需加载',
    detail: '看板（Kanban）、甘特图与关键路径、媒体信息流和关系蓝图按业务模块动态拆分加载，不拖慢常规工作台首屏启动。',
    license: '100% 开源合规 · 公开仓零闭源依赖',
  },
] as const

const surfaceLayers = [
  {
    level: 'L0',
    name: '裸画布',
    token: '--sw-muted-surface',
    usage: '页面底色画布，承载内容呼吸感；不叠加外框、不加阴影。',
    previewStyle: {
      background: 'var(--sw-muted-surface)',
      border: '1px dashed var(--sw-border)',
      boxShadow: 'none',
    } as React.CSSProperties,
  },
  {
    level: 'L1',
    name: '极淡细线与柔底',
    token: '--sw-hairline / --sw-track',
    usage: '分区分隔、表头柔底与分段切换底座，仅用极淡细线表达层次。',
    previewStyle: {
      background: 'var(--sw-track, var(--sw-hover))',
      border: '1px solid var(--sw-hairline, var(--sw-border))',
      boxShadow: 'none',
    } as React.CSSProperties,
  },
  {
    level: 'L2',
    name: '轻边实体',
    token: '--sw-surface + --sw-border',
    usage: '主卡片、数据表容器、输入框与按钮等实体表面，1px 轻边、禁止投影。',
    previewStyle: {
      background: 'var(--sw-surface)',
      border: '1px solid var(--sw-border)',
      boxShadow: 'none',
    } as React.CSSProperties,
  },
  {
    level: 'L3',
    name: '悬浮层（唯一允许投影）',
    token: '--sw-raised + --sw-shadow-popover',
    usage: '仅限弹窗、抽屉、下拉菜单与气泡提示使用投影，其余层级一律无阴影。',
    previewStyle: {
      background: 'var(--sw-raised, var(--sw-surface))',
      border: '1px solid var(--sw-border)',
      boxShadow: 'var(--sw-shadow-popover)',
    } as React.CSSProperties,
  },
] as const

interface TokenEntry {
  token: string
  label: string
  spec: string
  kind: 'color' | 'type' | 'size' | 'motion'
  swatchStyle?: React.CSSProperties
  sampleText?: string
  sampleStyle?: React.CSSProperties
}

const tokenGroups: readonly { id: string; title: string; subtitle: string; items: readonly TokenEntry[] }[] = [
  {
    id: 'brand',
    title: '品牌色与语义表面',
    subtitle: '浅色深紫 #6A65F0、淡紫选中态、深色 #9D8EFF（6.9:1 对比度），随浅/深色主题实时联动。',
    items: [
      {
        token: '--sw-accent',
        label: '品牌主色',
        spec: '浅色深紫 #6A65F0 · 深色 #9D8EFF（6.9:1 对比度）',
        kind: 'color',
        swatchStyle: { background: 'var(--sw-accent)' },
      },
      {
        token: '--sw-accent-soft',
        label: '淡紫选中态',
        spec: '当前页签、选中行与柔和强调底色',
        kind: 'color',
        swatchStyle: { background: 'var(--sw-accent-soft)', border: '1px solid var(--sw-accent)' },
      },
      {
        token: '--sw-surface',
        label: '实体表面 L2',
        spec: '卡片、表格与输入框主背景',
        kind: 'color',
        swatchStyle: { background: 'var(--sw-surface)', border: '1px solid var(--sw-border)' },
      },
      {
        token: '--sw-muted-surface',
        label: '画布底色 L0',
        spec: '工作台页面底层裸画布',
        kind: 'color',
        swatchStyle: { background: 'var(--sw-muted-surface)', border: '1px solid var(--sw-border)' },
      },
    ],
  },
  {
    id: 'typography',
    title: '唯一高密度 4 档字号标尺',
    subtitle: '全系统严格收敛为 4 档字号，彻底消灭 11px 微字与私有字号。',
    items: [
      {
        token: '--sw-fs-meta',
        label: '辅助与元数据',
        spec: '12px / 16px（--sw-lh-meta）· 彻底消灭 11px',
        kind: 'type',
        sampleText: '12px 辅助说明',
        sampleStyle: { fontSize: 'var(--sw-fs-meta, 12px)', lineHeight: 'var(--sw-lh-meta, 16px)', color: 'var(--sw-muted-text)' },
      },
      {
        token: '--sw-fs-body',
        label: '高密度正文',
        spec: '13px / 18px（--sw-lh-body）· 表格与控件默认',
        kind: 'type',
        sampleText: '13px 高密度正文',
        sampleStyle: { fontSize: 'var(--sw-fs-body, 13px)', lineHeight: 'var(--sw-lh-body, 18px)' },
      },
      {
        token: '--sw-fs-section',
        label: '一级分区标题',
        spec: '14px / 20px（--sw-lh-section）· 卡片与区块标题',
        kind: 'type',
        sampleText: '14px 分区标题',
        sampleStyle: { fontSize: 'var(--sw-fs-section, 14px)', lineHeight: 'var(--sw-lh-section, 20px)', fontWeight: 600 },
      },
      {
        token: '--sw-fs-page',
        label: '页头主标题',
        spec: '18–20px（--sw-lh-page: 26px）· 页面任务主标题',
        kind: 'type',
        sampleText: '18px 页头主标题',
        sampleStyle: { fontSize: 'var(--sw-fs-page, 18px)', lineHeight: 'var(--sw-lh-page, 26px)', fontWeight: 600 },
      },
    ],
  },
  {
    id: 'density',
    title: '控件与行高密度',
    subtitle: '表格、菜单与交互控件采用统一节拍，保证高信息密度与清晰点击目标。',
    items: [
      {
        token: '--sw-row-height',
        label: '表格行高',
        spec: '36–38px（默认 36px，高密度清单不拥挤）',
        kind: 'size',
        sampleText: '36px',
      },
      {
        token: '--sw-tree-row-height',
        label: '菜单与树表行高',
        spec: '30px（侧栏与分类目录紧凑浏览）',
        kind: 'size',
        sampleText: '30px',
      },
      {
        token: '--sw-control-height',
        label: '标准控件高度',
        spec: '32px（按钮、输入框、下拉框齐平对齐）',
        kind: 'size',
        sampleText: '32px',
      },
    ],
  },
  {
    id: 'motion',
    title: '圆角与动效曲线',
    subtitle: '克制圆角与自然减速曲线，自动响应系统 prefers-reduced-motion 设置。',
    items: [
      {
        token: '--radius',
        label: '基础圆角',
        spec: '0.625rem（10px，派生 sm / md / lg）',
        kind: 'motion',
        sampleText: '10px',
      },
      {
        token: '--sw-dur-fast',
        label: '微交互时长',
        spec: '140ms（悬停、聚焦、页签切换）',
        kind: 'motion',
        sampleText: '140ms',
      },
      {
        token: '--sw-dur-base',
        label: '面板过渡时长',
        spec: '200ms（抽屉、弹窗与状态切换）',
        kind: 'motion',
        sampleText: '200ms',
      },
      {
        token: '--sw-ease-out',
        label: '标准缓动曲线',
        spec: 'cubic-bezier(0.22, 1, 0.36, 1)',
        kind: 'motion',
        sampleText: 'ease-out',
      },
    ],
  },
] as const

const uxPrinciples = [
  { id: '01', title: '复杂留给系统，简单留给用户', detail: '能自动推导、记住偏好或提供默认值的，不要求用户重复录入。' },
  { id: '02', title: '一屏聚焦一个主任务', detail: '页头只保留高频主操作，次要动作下沉到对应记录与行内操作。' },
  { id: '03', title: '去套框与四层表面克制', detail: '坚持 L0–L3 层级分工，仅悬浮层使用投影，禁止多重嵌套边框。' },
  { id: '04', title: '唯一高密度字号与节拍', detail: '严格遵循 4 档字号标尺与 36–38px/32px 控件密度，彻底消灭 11px 微字。' },
  { id: '05', title: '状态可预期且可恢复', detail: '清晰区分加载中、空态、报错重试与无权限，失败时保留用户输入。' },
  { id: '06', title: '保护未保存心血', detail: '关闭抽屉、切换条目或离开前，对未保存草稿给出明确拦截确认。' },
  { id: '07', title: '键盘与无障碍一等公民', detail: '支持 Tab、方向键、Esc 与可见焦点，深浅色主题与减少动态效果同等可用。' },
  { id: '08', title: '跨工作台与跨项目一致', detail: '同一套令牌、状态胶囊与交互语汇覆盖 CBS 工作台及公司独立 Web 应用。' },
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
  { id: 'lists', title: '列表、单元格与分页',
    description: '编码、名称、数量与空值统一用 13px 正文，编码保留前导零并用等宽数字。数值列头与正文均右对齐，实测为 0 照常显示 0。长型号单行省略悬停看全文，状态统一用 StatusPill（禁止私写 11px 胶囊）。筛选条件变化时回到第一页。',
    examples: [
      { page: 'collection', label: '分页列表' },
      { page: 'collection', link: { params: { view: 'catalog' } }, label: '长型号、零库存和空值' },
      { page: 'collection', link: { params: { view: 'tree' } }, label: '树表的数值与汇总' },
      { page: 'metrics', label: '数值对比' },
    ] },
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

const adoptionSteps = [
  {
    step: '01',
    title: '引入样式与单点令牌',
    detail: '在独立 Web 应用入口导入 @soundworkbench/workbench-kit/showcase.css（或按需导入 records.css / media.css / blueprint.css），并在根节点挂载 sw-workbench-root。',
  },
  {
    step: '02',
    title: '按需使用纯 React 组件',
    detail: '直接从 @soundworkbench/workbench-kit 或子入口（/patterns、/table、/grid、/charts、/records）导入组件，完全不依赖 NocoBase 宿主运行时。',
  },
  {
    step: '03',
    title: '启用深浅色与密度切换',
    detail: '在根节点切换 data-theme="light" | "dark"（或 .dark 类）与 data-density="comfortable" | "compact"，自动同步 L0–L3 表面、对比度与高密度标尺。',
  },
] as const

const adoptionSnippet = `import '@soundworkbench/workbench-kit/showcase.css'
import { WorkbenchPage, WorkbenchPageHeader, DataCard, StatusPill } from '@soundworkbench/workbench-kit/patterns'

export function StandaloneApp({ theme = 'light' }: { theme?: 'light' | 'dark' }) {
  return (
    <div className="sw-workbench-root" data-theme={theme} data-density="comfortable">
      <WorkbenchPage>
        <WorkbenchPageHeader
          title="独立业务工作台"
          description="非 NocoBase 宿主项目直接复用 CBS 设计令牌与纯 React 组件"
        />
        <DataCard>
          <StatusPill tone="success">已接入 CBS 设计系统</StatusPill>
        </DataCard>
      </WorkbenchPage>
    </div>
  )
}`

export function Standards() {
  const [copiedToken, setCopiedToken] = React.useState<string | null>(null)
  const copyTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current)
  }, [])

  function copyToken(token: string) {
    void navigator.clipboard?.writeText(token).catch(() => {})
    setCopiedToken(token)
    if (copyTimer.current) clearTimeout(copyTimer.current)
    copyTimer.current = setTimeout(() => setCopiedToken(null), 1800)
  }

  return <>
    <SampleHeader
      title="设计总览与规范"
      description="CBS 全司统一设计系统活手册：涵盖开源技术底座、四层表面去套框法则、单点设计令牌、8 条体验铁律、12 条通用交互规范、7 大共享能力与跨项目接入指南。"
    />

    <section className="lab-stack" id="standards-stack" aria-labelledby="standards-stack-heading">
      <div className="sw-showcase-heading">
        <div>
          <h2 id="standards-stack-heading">开源技术底座与选型</h2>
          <p>最新拍板的统一技术组合：零商业授权费、公开仓 100% 开源合规，兼顾无障碍体验与高密度数据交互。</p>
        </div>
      </div>
      <div className="sw-showcase-grid">
        {techStack.map(({ layer, choice, detail, license }) => <DataCard key={layer}>
          <div className="lab-ds-meta">{layer}</div>
          <h3>{choice}</h3>
          <p>{detail}</p>
          <div className="lab-ds-badge">{license}</div>
        </DataCard>)}
      </div>
    </section>

    <section className="lab-stack" id="standards-surfaces" aria-labelledby="standards-surfaces-heading">
      <div className="sw-showcase-heading">
        <div>
          <h2 id="standards-surfaces-heading">四层表面去套框法则（L0–L3）</h2>
          <p>用清晰的表面层级替代多重嵌套边框；页面级页签统一使用下划线，局部视图切换器采用分段控件分治。</p>
        </div>
      </div>
      <div className="sw-showcase-grid lab-ds-surfaces">
        {surfaceLayers.map(({ level, name, token, usage, previewStyle }) => <DataCard key={level}>
          <div className="lab-ds-surface-preview" style={previewStyle} aria-hidden>
            <span>{level}</span>
          </div>
          <h3>{level} · {name}</h3>
          <code className="lab-ds-code">{token}</code>
          <p>{usage}</p>
        </DataCard>)}
      </div>
      <div className="sw-showcase-limits">
        <h2>页签与切换器分治</h2>
        <p>页面级页签一律使用底部下划线标示当前项（不加外框或底色块）；同一画布内的列表 / 树表 / 看板等局部视图切换器使用分段控件，二者职责清晰分离、杜绝套框叠层。</p>
      </div>
    </section>

    <section className="lab-stack" id="standards-tokens" aria-labelledby="standards-tokens-heading">
      <div className="sw-showcase-heading">
        <div>
          <h2 id="standards-tokens-heading">单点设计令牌</h2>
          <p>点击任意令牌即可一键复制 CSS 变量名；所有色块、字号与表面均随当前浅色 / 深色主题实时联动预览。</p>
        </div>
        <span className="lab-note" role="status" aria-live="polite">
          {copiedToken ? `已复制 ${copiedToken}` : '点击令牌复制 CSS 变量名'}
        </span>
      </div>
      <div className="sw-showcase-grid lab-ds-token-groups">
        {tokenGroups.map(group => <DataCard key={group.id}>
          <h3>{group.title}</h3>
          <p>{group.subtitle}</p>
          <ul className="lab-ds-token-list" aria-label={group.title}>
            {group.items.map(item => {
              const copied = copiedToken === item.token
              return <li key={item.token} className="lab-ds-token-item">
                <div className="lab-ds-token-preview">
                  {item.kind === 'color' && <span className="lab-ds-swatch" style={item.swatchStyle} aria-hidden />}
                  {item.kind === 'type' && <span className="lab-ds-type-sample" style={item.sampleStyle}>{item.sampleText}</span>}
                  {(item.kind === 'size' || item.kind === 'motion') && <span className="lab-ds-chip">{item.sampleText}</span>}
                </div>
                <div className="lab-ds-token-info">
                  <strong>{item.label}</strong>
                  <span>{item.spec}</span>
                </div>
                <button
                  type="button"
                  className="lab-ds-copy-btn"
                  aria-label={`复制 ${item.token}`}
                  data-copied={copied || undefined}
                  onClick={() => copyToken(item.token)}
                >
                  <code>{item.token}</code>
                  {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                </button>
              </li>
            })}
          </ul>
        </DataCard>)}
      </div>
    </section>

    <section className="lab-stack" id="standards-principles" aria-labelledby="standards-principles-heading">
      <div className="sw-showcase-heading">
        <div>
          <h2 id="standards-principles-heading">8 条用户体验铁律</h2>
          <p>全司产品评审、方案设计与页面验收共同遵循的体验底线。</p>
        </div>
      </div>
      <ol className="sw-showcase-grid lab-ds-principles">
        {uxPrinciples.map(({ id, title, detail }) => <li key={id}>
          <DataCard>
            <div className="lab-ds-meta">铁律 {id}</div>
            <h3>{title}</h3>
            <p>{detail}</p>
          </DataCard>
        </li>)}
      </ol>
    </section>

    <section className="lab-stack" id="standards-guidelines" aria-labelledby="standards-guidelines-heading">
      <div className="sw-showcase-limits">
        <h2 id="standards-guidelines-heading">体验红线</h2>
        <p>每页最多 4 个顶级页签，每签最多 5 个汉字，更多入口改用左侧分组导航。颜色统一使用主题变量，禁止写入十六进制色值。兼容浅色、深色主题和减少动态效果设置。</p>
      </div>
      <div className="sw-showcase-heading">
        <div>
          <h2>12 条通用交互规范</h2>
          <p>每条规范均附可操作活示例，点击规则名称可获取该条目的直达锚点链接。</p>
        </div>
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
          <p>各工作台共用的 7 大平台底座能力，以及对应的复用入口与适用范围。</p>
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

    <section className="lab-stack" id="standards-adoption" aria-labelledby="standards-adoption-heading">
      <div className="sw-showcase-heading">
        <div>
          <h2 id="standards-adoption-heading">跨项目接入指南</h2>
          <p>面向非 CBS / 非 NocoBase 宿主项目（个人工作台、自研替代工具、独立前端站点），独立引入 @soundworkbench/workbench-kit 共享同一套设计语言。</p>
        </div>
      </div>
      <div className="sw-showcase-grid">
        {adoptionSteps.map(({ step, title, detail }) => <DataCard key={step}>
          <div className="lab-ds-meta">步骤 {step}</div>
          <h3>{title}</h3>
          <p>{detail}</p>
        </DataCard>)}
      </div>
      <DataCard>
        <div className="lab-ds-code-header">
          <strong>独立 React 项目最小接入示例</strong>
          <button
            type="button"
            className="lab-ds-copy-btn"
            aria-label="复制接入示例"
            data-copied={copiedToken === 'adoption-snippet' || undefined}
            onClick={() => {
              void navigator.clipboard?.writeText(adoptionSnippet).catch(() => {})
              setCopiedToken('adoption-snippet')
              if (copyTimer.current) clearTimeout(copyTimer.current)
              copyTimer.current = setTimeout(() => setCopiedToken(null), 1800)
            }}
          >
            <span>{copiedToken === 'adoption-snippet' ? '已复制' : '复制代码'}</span>
            {copiedToken === 'adoption-snippet' ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
          </button>
        </div>
        <pre className="lab-ds-pre"><code>{adoptionSnippet}</code></pre>
      </DataCard>
    </section>
  </>
}
