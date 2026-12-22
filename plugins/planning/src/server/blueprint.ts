import type { BlueprintWorkbenchSpec } from '@soundworkbench/workbench-kit/blueprint';
import * as features from './blueprint-leaves';

export const planningBlueprintSpec: BlueprintWorkbenchSpec = {
  id: 'planning',
  title: '规划工作台',
  subtitle: '年度计划、三年规划、细腰架构、产品与技术树、市场总览、预算编制及统一接入治理',
  gatePolicy: 'pstack-v2',
  updatedAt: '2026-12-22',
  domainNodes: [
    { id: 'annual', title: '年度计划', subtitle: '章节编制、草稿评审与协同确认', category: 'core' },
    { id: 'targets', title: '三年规划', subtitle: '三年滚动目标与增量路径对账', category: 'core' },
    { id: 'architecture', title: '细腰架构', subtitle: '行业应用、产品平台与技术映射', category: 'core' },
    { id: 'catalog', title: '产品树', subtitle: '产品目录只读视图与 CBB 货架', category: 'reference' },
    { id: 'tech', title: '技术树', subtitle: '技术领域、核心技术与共享平台', category: 'reference' },
    { id: 'markets', title: '市场总览', subtitle: '应用乘行业规模、营收与覆盖缺口', category: 'analysis' },
    { id: 'budget', title: '预算编制', subtitle: '分单元科目填报、对账与阶段快照', category: 'core' },
    { id: 'governance', title: '治理与统一接入', subtitle: '角色隔离、共享注册与工具权限', category: 'governance' },
  ],
  domainRelations: [
    { from: 'markets', to: 'targets', label: '提供市场规模与覆盖缺口输入' },
    { from: 'targets', to: 'annual', label: '下达达标目标与增量路径约束' },
    { from: 'catalog', to: 'architecture', label: '同步产品目录正本与关联数' },
    { from: 'tech', to: 'architecture', label: '映射核心技术与共享组件底座' },
    { from: 'annual', to: 'budget', label: '承接年度经营计划与科目预算' },
    { from: 'governance', to: 'annual', label: '校验单元权限、草稿规则与受控写入' },
    { from: 'governance', to: 'budget', label: '限定填报范围与资料包访问' },
    { from: 'governance', to: 'catalog', label: '限制产品正本为只读引用' },
    { from: 'governance', to: 'tech', label: '统一技术维护入口' },
  ],
  nodes: [
    {
      id: 'annual',
      title: '年度计划',
      summary: '覆盖公司级与各规划单元的年度经营计划总览、分章节编制、协作确认及评审闭环。',
      children: [
        {
          id: 'annual-views',
          title: '计划总览与视图切换',
          children: [
            {
              id: 'annual-views-overview',
              title: '公司与单元进度总览',
              children: [
                features.leaf(
                  'annual-overview-matrix',
                  '年度单元进度总览',
                  '聚合展示公司与各产品线、销售、公研及职能单元的年度编制进度、达标/挑战目标及评审状态。',
                  '多页签总览台 + 数据表',
                  ['总览', '我的', '目标对照', '支撑资料'],
                  {
                    proof: 'stage', entries: { page: '/planning', detail: '/planning/overview' },
                    sources: ['client/panels/Overview.tsx', 'server/workbench/overview.ts'],
                  },
                  [
                    {
                      id: 'bm-annual-overview-gen1', era: 'gen1', product: 'Planisware Enterprise',
                      summary: '企业级战略组合概览仪表盘，集中展示预算利用率、目标达成率与跨单元健康度清单。',
                    },
                    {
                      id: 'bm-annual-overview-gen2', era: 'gen2', product: 'Aha! Roadmaps',
                      summary: '年度战略目标分解与价值矩阵视图，直观对齐组织目标、里程碑进度与责任单元。',
                    },
                    {
                      id: 'bm-annual-overview-gen3', era: 'gen3', product: 'Linear',
                      summary: '高密度战略倡议与跨团队项目健康度列表，快速定位延期与待确认项。',
                    },
                    {
                      id: 'bm-annual-overview-gen3b', era: 'gen3', product: 'Notion',
                      summary: '按责任单元分组汇总章节进度，标出尚未下达的目标。',
                    },
                  ],
                  {
                    observableBehaviors: [
                      '正常态展示各规划单元进度、目标分层与快捷进入链接；支持在总览、我的、目标对照与支撑资料页签间无闪烁切换。',
                      '权限拦截：无规划角色的成员访问 /planning 返回明确的中文越权提示，不发起受限数据请求。',
                      '空态与报错恢复：当尚无规划单元数据时展示标准空态；网络异常或后端 5xx 时展示中文错误提示与重试按钮，点击重试可恢复加载。',
                    ],
                    userEntrypoints: [
                      '左侧规划导航「年度计划」（/planning）',
                      '旧链接兼容入口（/planning/overview、/planning/annual/my、/planning/annual/target-comparison、/planning/annual/materials）',
                    ],
                    preconditionsAndSteps: [
                      features.DESKTOP_PERSONA_CHECK,
                      '依次点击总览、我的、目标对照与支撑资料页签，核对数据完整渲染且无横向滚动溢出。',
                      '切换不同账号后核验上一账号的预取缓存与视图投影已即时清空，无串号现象。',
                    ],
                    knownPitfallsAndRedlines: [
                      '严禁在总览表将未填报的空目标自动补零；空目标必须保持待下达语义。',
                      '严禁把旧 MCP 凭证管理入口重新挂载回规划工作台侧边栏或总览页。',
                    ],
                  },
                ),
                features.myTasks,
                features.materials,
              ],
            },
          ],
        },
        {
          id: 'annual-workspace',
          title: '分章节编制与草稿评审',
          children: [
            {
              id: 'annual-workspace-editing',
              title: '章节内容填报与评审流转',
              children: [
                features.workspace,
                features.annualDanger,
                features.leaf(
                  'annual-chapter-review',
                  '章节协同确认与审批',
                  '协作者提供章节内容，负责人确认并提交草稿，审批人审核通过或退回。',
                  '分章节工作台 + 侧边目录',
                  ['章节目录', '草稿评审'],
                  {
                    proof: 'stage', entries: { page: '/planning/annual/:line', detail: '/planning/budget?status=review' },
                    sources: ['client/panels/AnnualReview.tsx', 'server/workbench/review.ts'],
                  },
                  [
                    {
                      id: 'bm-annual-review-gen1', era: 'gen1', product: 'Sopheon Accolade',
                      summary: '门控阶段交付件三栏协同控制台，支撑按章节提交、核验清单与评审状态流转。',
                    },
                    {
                      id: 'bm-annual-review-gen2', era: 'gen2', product: 'Jira Product Discovery',
                      summary: '可视化审批流泳道与右侧节点详情抽屉，清晰呈现多角色协同确认与驳回路径。',
                    },
                    {
                      id: 'bm-annual-review-gen3', era: 'gen3', product: 'Linear',
                      summary: '极简工作区文档与进展通报面板，融合结构化章节编辑与版本变更记录。',
                    },
                    {
                      id: 'bm-annual-review-gen3b', era: 'gen3', product: 'Notion',
                      summary: '将评审意见与对应发布版本关联，保留决策依据。',
                    },
                  ],
                  {
                    observableBehaviors: [
                      '支持按章节锚点定位、编辑受权表格单元格并在保存时校验修订号；只读角色仅可查阅完整长文与字段，隐藏写操作控件。',
                      '权限拦截：非责任人或无编辑/审批角色尝试提交确认或审批时被后端 Fail-Closed 拒绝并返回中文原因。',
                      '空态与报错恢复：章节暂无行数据时显示空态引导；发生修订冲突（409）或网络失败时保留未丢失上下文并给出明确恢复提示。',
                    ],
                    userEntrypoints: [
                      '年度总览单元列表点击进入（/planning/annual/:line）',
                      '全局搜索命中章节直达（/planning/annual/:line#section）',
                    ],
                    preconditionsAndSteps: [
                      features.DESKTOP_PERSONA_CHECK,
                      '以负责人身份确认已填报的章节并提交评审，刷新页面核对状态与审计记录。',
                      '以只读成员与审批角色分别打开同一单元，验证只读拦截与审批队列流转。',
                    ],
                    knownPitfallsAndRedlines: [
                      '必须遵守职责分离与乐观锁校验，禁止跳过修订号直接覆盖并发修改。',
                      '长文本字段必须完整展示，禁止截断丢失关键内容。',
                    ],
                  },
                ),
                features.transfer,
                features.history,
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'targets',
      title: '三年规划',
      summary: '管理三年滚动财务与经营目标分层（达标/挑战）及增量路径对账视图。',
      children: [
        {
          id: 'targets-three-year',
          title: '三年目标台账与情景对比',
          children: [
            {
              id: 'targets-tier-editing',
              title: '目标分层填报与确认',
              children: [
                features.leaf(
                  'targets-tier-board',
                  '三年目标情景表与趋势图',
                  '按规划单元查看三年滚动目标，区分用于对账预算的达标目标与用于激励的挑战目标，并联动趋势图。',
                  '双页签视图 + 网格图表',
                  ['三年目标', '增量路径'],
                  {
                    proof: 'stage', entries: { page: '/planning/targets' },
                    sources: ['client/panels/Targets.tsx', 'server/workbench/strategy.ts'],
                  },
                  [
                    {
                      id: 'bm-targets-tier-gen1', era: 'gen1', product: 'Sopheon Accolade',
                      summary: '多方案投资组合情景对比与资源需求看板，支持达标与挑战多档目标并列推演。',
                    },
                    {
                      id: 'bm-targets-tier-gen2', era: 'gen2', product: 'Aha! Roadmaps',
                      summary: '战略愿景与多年度核心指标体系画布，直观串联中长期目标与各业务线拆分。',
                    },
                    {
                      id: 'bm-targets-tier-gen3', era: 'gen3', product: 'Linear',
                      summary: '周期目标容量与燃起走势图，以等宽数字与清晰折线呈现滚动达成节奏。',
                    },
                    {
                      id: 'bm-targets-tier-gen3b', era: 'gen3', product: 'Notion',
                      summary: '按年度排列达标和挑战两列，单独标示预填状态。',
                    },
                  ],
                  {
                    observableBehaviors: [
                      '切换规划单元时同步刷新目标网格与趋势图，达标目标与挑战目标口径分离展示。',
                      '权限拦截：无编辑权限用户仅可只读查看目标与图表，提交写入被后端拦截。',
                      '空态与报错恢复：单元缺少目标数据时显示空态；加载失败展示中文告警并支持一键重试。',
                    ],
                    userEntrypoints: [
                      '左侧规划导航「三年规划」（/planning/targets）',
                      '规划单元下拉选择器切换（/planning/targets?line=:line）',
                    ],
                    preconditionsAndSteps: [
                      features.DESKTOP_PERSONA_CHECK,
                      '选择规划单元核对三年目标网格与折线/柱状图渲染正常，确认 AG Grid 与 AG Charts 仅使用社区开源能力。',
                      '验证达标目标与挑战目标修改后不会混淆进预算对账口径。',
                    ],
                    knownPitfallsAndRedlines: [
                      '挑战目标仅用于激励，严禁计入预算包与财务对账基数。',
                      '缺失金额必须展示为空或占位符，禁止当作 0 参与汇总差异计算。',
                    ],
                  },
                ),
                features.comparison,
                features.confirmation,
              ],
            },
          ],
        },
        {
          id: 'targets-growth-path',
          title: '增量路径与预测对账',
          children: [
            {
              id: 'targets-growth-reconciliation',
              title: '客户预测与产品线对账',
              children: [
                features.leaf(
                  'targets-growth-board',
                  '增量路径筛选与差异对账',
                  '对比客户预测与各产品线三年目标差异，支持按关键字即时筛选并展示增量路径章节说明。',
                  '页签视图 + 对账表格',
                  ['三年目标', '增量路径'],
                  {
                    proof: 'stage', entries: { page: '/planning/targets?tab=growth', detail: '/planning/growth' },
                    sources: ['client/panels/Growth.tsx', 'server/workbench/strategy.ts'],
                  },
                  [
                    {
                      id: 'bm-targets-growth-gen1', era: 'gen1', product: 'Planisware Enterprise',
                      summary: '多代际战略路标与能力里程碑依赖视图，将增量举措与产品线目标紧密挂钩。',
                    },
                    {
                      id: 'bm-targets-growth-gen2', era: 'gen2', product: 'Aha! Roadmaps',
                      summary: '跨产品组合战略举措时间轴与层级依赖链，直观追踪新增业务贡献与缺口。',
                    },
                    {
                      id: 'bm-targets-growth-gen3', era: 'gen3', product: 'Linear',
                      summary: '跨季度路线图时间轴视图，轻量展示各增量项目落地窗口与责任状态。',
                    },
                    {
                      id: 'bm-targets-growth-gen3b', era: 'gen3', product: 'Notion',
                      summary: '按产线汇总客户预测，使用计算列显示与目标的差额。',
                    },
                  ],
                  {
                    observableBehaviors: [
                      '支持按产品线或关键词筛选对账表，同年度某列存在缺失值时该列合计保持为空。',
                      '权限拦截：非规划角色无法读取增量路径接口与页面内容。',
                      '空态与报错恢复：无匹配对账项时展示明确空态；请求失败时可点击重试恢复。',
                    ],
                    userEntrypoints: [
                      '三年规划页签切换「增量路径」（/planning/targets?tab=growth）',
                      '历史兼容路径（/planning/growth）',
                    ],
                    preconditionsAndSteps: [
                      features.DESKTOP_PERSONA_CHECK,
                      '进入增量路径页签，输入筛选词验证表格即时过滤，清空筛选词确认完整恢复。',
                      '检查缺失预测值行差异显示占位而非负全额目标。',
                    ],
                    knownPitfallsAndRedlines: [
                      '严禁将 null 预测值强制转换为 0 导致虚假巨额负差异。',
                    ],
                  },
                ),
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'architecture',
      title: '细腰架构',
      summary: '展示从行业应用到产品族、产品平台、共享组件及核心技术的端到端细腰拓扑映射与版本对照。',
      children: [
        {
          id: 'architecture-topology',
          title: '公司与产品线细腰视图',
          children: [
            {
              id: 'architecture-graph-view',
              title: '多层架构图谱与节点详情',
              children: [
                features.leaf(
                  'architecture-waist-view',
                  '公司细腰拓扑浏览',
                  '展示公司级架构中的行业、应用、产品平台及技术依赖关系。',
                  '拓扑图 + 版本切换栏',
                  ['公司架构', '产品线'],
                  {
                    proof: 'waist', entries: { page: '/planning/products/architecture' },
                    sources: ['client/panels/Architecture.tsx', 'server/workbench/products.ts'],
                  },
                  [
                    {
                      id: 'bm-arch-waist-gen1', era: 'gen1', product: 'Planisware Enterprise',
                      summary: '跨层发布看板与显式依赖连线视图，支持复杂上下游映射关系联动高亮。',
                    },
                    {
                      id: 'bm-arch-waist-gen2', era: 'gen2', product: 'Aha! Roadmaps',
                      summary: '自定义多维架构路标与依赖冲突标记，支持公司总览与单产线视图切换对照。',
                    },
                    {
                      id: 'bm-arch-waist-gen3', era: 'gen3', product: 'Linear',
                      summary: '多条件分面过滤与轻量聚焦视图，快速按状态、产品线与层级收敛拓扑节点。',
                    },
                    {
                      id: 'bm-arch-waist-gen3b', era: 'gen3', product: 'Notion',
                      summary: '用关联记录串起平台和产品族，并可从概览进入单条产线。',
                    },
                  ],
                  {
                    observableBehaviors: [
                      '正确渲染行业、应用、产品族、产品平台、共享组件与技术层节点及连线，点击节点可查看关联产品数与估算信息。',
                      '权限拦截：未授权角色访问细腰架构被拒绝；产品与技术名称只读同步自产品工作台。',
                      '空态与报错恢复：当产品工作台上游数据暂不可用时自动降级展示规划基线存档并标注来源，不白屏崩溃。',
                    ],
                    userEntrypoints: [
                      '左侧规划导航「细腰架构」（/planning/products/architecture）',
                      '产品线架构深链（/planning/products/architecture/:view）',
                    ],
                    preconditionsAndSteps: [
                      features.DESKTOP_PERSONA_CHECK,
                      '查看公司级细腰架构，按层核对节点数量、连接关系和产品平台归属。',
                      '在 1440x900 视口检查图谱与侧栏无裁切重叠。',
                    ],
                    knownPitfallsAndRedlines: [
                      '细腰架构中的产品与技术节点名称必须以产品工作台单源正本为准，禁止在规划工作台分叉维护第二套产品主数据。',
                    ],
                  },
                ),
                features.highlight,
                features.architectureDetail,
                features.lineView,
                features.baseline,
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'catalog',
      title: '产品树',
      summary: '提供与产品工作台对齐的只读产品目录树、型号详情抽屉与公共构建模块（CBB）货架查询。',
      children: [
        {
          id: 'catalog-products',
          title: '只读产品目录与型号详情',
          children: [
            {
              id: 'catalog-tree-drawer',
              title: '产品类系列树与跨台直链',
              children: [
                features.leaf(
                  'catalog-product-tree',
                  '产品树展开与检索',
                  '按产品线展开产品类、系列和型号，点击型号弹出抽屉展示规格、本体关联与竞品对标，并直链 /plm 编辑入口。',
                  '树形台账 + 抽屉详情',
                  ['产品目录', 'CBB 货架'],
                  {
                    proof: 'tree', entries: { page: '/planning/products/catalog', drawer: '型号名称' },
                    sources: ['client/panels/Products.tsx', 'server/workbench/products.ts'],
                  },
                  [
                    {
                      id: 'bm-catalog-tree-gen1', era: 'gen1', product: 'Teamcenter',
                      summary: '多级产品结构树浏览器与右侧配置详情抽屉，确保上下游只读引用同一产品正本。',
                    },
                    {
                      id: 'bm-catalog-tree-gen2', era: 'gen2', product: 'Jira Product Discovery',
                      summary: '多层级树形拆解视图与顶部筛选分组栏，清晰表达产品线、产品族与型号层级。',
                    },
                    {
                      id: 'bm-catalog-tree-gen3', era: 'gen3', product: 'Linear',
                      summary: '键盘优先全局快查与跨区瞬时跳转面板，支持从只读目录一键直达编辑正本。',
                    },
                    {
                      id: 'bm-catalog-tree-gen3b', era: 'gen3', product: 'Notion',
                      summary: '按产品系列组织父子条目，保留搜索命中的型号及其上级。',
                    },
                  ],
                  {
                    observableBehaviors: [
                      '支持按产品线切换与关键字过滤产品树，点击型号展开抽屉并异步加载本体与研发关联数据。',
                      '跨台直链：型号详情中的「查看产品详情」与顶部归口提示直链 /plm/biz/products/...，消除冗余重定向。',
                      '权限拦截、空态与报错恢复：无权限用户拦截访问；无匹配型号展示空态；关联数据拉取失败时抽屉内提示重试且不破坏主列表。',
                    ],
                    userEntrypoints: [
                      '左侧规划导航「产品树」（/planning/products/catalog）',
                      '旧路径兼容入口（/planning/products/tree）',
                    ],
                    preconditionsAndSteps: [
                      features.DESKTOP_PERSONA_CHECK,
                      '切换产品线并展开树节点，点击具体型号核对抽屉布局与 /plm 跨台链接目标。',
                      '关闭抽屉后确认焦点与列表滚动位置保持稳定。',
                    ],
                    knownPitfallsAndRedlines: [
                      '规划工作台严禁提供产品目录本地编辑写回能力；所有编辑必须引导至产品工作台（/plm）。',
                      '严禁残留旧 /rd/... 直链导致二次前端跳转。',
                    ],
                  },
                ),
                features.modelDrawer,
                features.catalogSource,
              ],
            },
          ],
        },
        {
          id: 'catalog-cbb',
          title: 'CBB 共享货架检索',
          children: [
            {
              id: 'catalog-cbb-shelf',
              title: '公共构建模块查询',
              children: [
                features.leaf(
                  'catalog-cbb-list',
                  'CBB 货架列表与参数筛选',
                  '只读展示产品工作台同步的公共构建模块清单，支持按编码、名称与关联料号快速检索。',
                  '筛选工具栏 + 数据表',
                  ['产品目录', 'CBB 货架'],
                  {
                    proof: 'tree', entries: { page: '/planning/products/catalog/cbb', detail: '型号抽屉与技术树的货架链接' },
                    sources: ['client/panels/Products.tsx', 'server/workbench/cbb.ts'],
                  },
                  [
                    {
                      id: 'bm-catalog-cbb-gen1', era: 'gen1', product: 'Windchill',
                      summary: '标准件与公共积木分类选型浏览器，支持按规格属性与复用范围快速检索货架资产。',
                    },
                    {
                      id: 'bm-catalog-cbb-gen2', era: 'gen2', product: 'Aha! Roadmaps',
                      summary: '多维透视清单报表视图，集中展示模块复用次数、支撑产品族与状态标签。',
                    },
                    {
                      id: 'bm-catalog-cbb-gen3', era: 'gen3', product: 'Linear',
                      summary: '高密度分组清单与快速条件过滤，兼顾清晰状态分层与零噪音空态恢复。',
                    },
                    {
                      id: 'bm-catalog-cbb-gen3b', era: 'gen3', product: 'Notion',
                      summary: '以料号关联复用模块和成品，按关键词定位货架条目。',
                    },
                  ],
                  {
                    observableBehaviors: [
                      '支持通过 URL 查询参数 ?q=... 预填检索条件并高亮匹配项。',
                      '权限拦截：无规划访问权限时拦截页面与接口。',
                      '空态与报错恢复：检索无结果展示空态；接口错误提供中文告警与重试按钮。',
                    ],
                    userEntrypoints: [
                      '产品树页签切换「CBB 货架」（/planning/products/catalog/cbb）',
                      '型号详情抽屉点击关联 CBB 跳转（/planning/products/catalog/cbb?q=...）',
                    ],
                    preconditionsAndSteps: [
                      features.DESKTOP_PERSONA_CHECK,
                      '从型号抽屉点击关联 CBB 链接，确认自动带入查询参数并过滤出对应记录。',
                    ],
                    knownPitfallsAndRedlines: [
                      '不得在前端静态打包超大目录 JSON 文件，必须按需请求后端接口。',
                    ],
                  },
                ),
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'tech',
      title: '技术树',
      summary: '只读呈现技术领域、核心技术与共享平台谱系，并引导编辑操作归口至产品工作台。',
      children: [
        {
          id: 'tech-tree-catalog',
          title: '技术谱系与平台映射',
          children: [
            {
              id: 'tech-tree-overview',
              title: '技术领域层级浏览',
              children: [
                features.leaf(
                  'tech-tree-explorer',
                  '技术领域树与成熟度筛选',
                  '按技术领域与平台层级展示成熟度状态标签与关联 CBB，顶部提供直达 /plm/eng/reuse 的维护入口。',
                  '层级列表 + 状态标签',
                  ['技术树'],
                  {
                    proof: 'tree', entries: { page: '/planning/tech-tree' },
                    sources: ['client/panels/TechTree.tsx', 'server/workbench/landscape.ts'],
                  },
                  [
                    {
                      id: 'bm-tech-tree-gen1', era: 'gen1', product: 'Teamcenter',
                      summary: '技术分类导航树与内嵌过滤详情面板，系统化呈现技术域、核心技术与共享平台。',
                    },
                    {
                      id: 'bm-tech-tree-gen2', era: 'gen2', product: 'Aha! Roadmaps',
                      summary: '战略能力与技术平台多维画布，串联底层核心技术栈与上层产品规划路线。',
                    },
                    {
                      id: 'bm-tech-tree-gen3', era: 'gen3', product: 'Linear',
                      summary: '模块化工作区导航与跨系统归口直达，清晰区分规划只读消费与产品主数据维护。',
                    },
                    {
                      id: 'bm-tech-tree-gen3b', era: 'gen3', product: 'Notion',
                      summary: '通过层级条目展示技术分类，使用状态字段筛选成熟度。',
                    },
                  ],
                  {
                    observableBehaviors: [
                      '完整展示技术领域、技术平台与核心技术节点及对应状态胶囊，支持展开收起。',
                      '顶部归口提示直链 /plm/eng/reuse，无旧 /rd 跳转。',
                      '权限拦截、空态与报错恢复：无权限时阻断；无技术领域数据时显示空态；加载失败支持重试。',
                    ],
                    userEntrypoints: [
                      '左侧规划导航「技术树」（/planning/tech-tree）',
                      '旧路径兼容入口（/legacy-11）',
                    ],
                    preconditionsAndSteps: [
                      features.DESKTOP_PERSONA_CHECK,
                      '打开技术树页面核对状态标签排版不换行挤压，检查归口链接指向 /plm/eng/reuse。',
                    ],
                    knownPitfallsAndRedlines: [
                      '技术树在规划工作台为只读消费视图，严禁在规划工作台写入或覆盖产品工作台技术正本。',
                    ],
                  },
                ),
                features.platforms,
                features.techSource,
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'markets',
      title: '市场总览',
      summary: '按应用与行业二维矩阵呈现全球规模、可服务规模、营收、竞品格局及覆盖缺口。',
      children: [
        {
          id: 'markets-matrix',
          title: '应用乘行业市场矩阵',
          children: [
            {
              id: 'markets-cells-analysis',
              title: '一级与二级细分格分析',
              children: [
                features.leaf(
                  'markets-landscape-matrix',
                  '市场规模矩阵与缺口排行',
                  '按应用或行业搜索市场格，查看各项金额合计与覆盖缺口排行。',
                  '二维矩阵表 + 详情抽屉',
                  ['全球规模', '服务规模', '我方营收', '竞品营收'],
                  {
                    proof: 'stage', entries: { page: '/planning/markets', drawer: '市场格明细' },
                    sources: ['client/panels/Markets.tsx', 'server/workbench/landscape.ts'],
                  },
                  [
                    {
                      id: 'bm-markets-matrix-gen1', era: 'gen1', product: 'Sopheon Accolade',
                      summary: '新产品商业概况与市场竞品单页工作台，综合呈现目标细分市场规模、竞品与营收预测。',
                    },
                    {
                      id: 'bm-markets-matrix-gen2', era: 'gen2', product: 'Aha! Roadmaps',
                      summary: '战略竞品档案与细分市场画像分析面板，支持单格竞品在位家数与覆盖缺口识别。',
                    },
                    {
                      id: 'bm-markets-matrix-gen3', era: 'gen3', product: 'Linear',
                      summary: '客户细分市场与合同营收追踪看板，快速过滤高价值空白缺口格并导出分析。',
                    },
                    {
                      id: 'bm-markets-matrix-gen3b', era: 'gen3', product: 'Notion',
                      summary: '以应用和行业分组展示市场格，关联方案与竞争者。',
                    },
                  ],
                  {
                    observableBehaviors: [
                      '准确展示全球规模、可服务规模、我方营收及覆盖缺口标记，与 MCP 只读工具口径完全一致。',
                      '权限拦截：未授权角色无法访问市场总览页面及接口。',
                      '空态与报错恢复：无符合筛选条件的市场格时展示空态；数据未初始化或网络异常时提示中文错误并允许重试。',
                    ],
                    userEntrypoints: [
                      '左侧规划导航「市场总览」（/planning/markets）',
                    ],
                    preconditionsAndSteps: [
                      features.DESKTOP_PERSONA_CHECK,
                      '输入应用或行业名称，核对筛选合计和缺口排行，再从排行定位交叉格。',
                    ],
                    knownPitfallsAndRedlines: [
                      '二级交叉格暂无规模数据时必须返回 null 并显示占位符，严禁伪造拆分金额。',
                      '矩阵容器需保持受控溢出与首末列对齐，防止大屏或缩放时表头错位。',
                    ],
                  },
                ),
                features.marketDetail,
                features.marketLevels,
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'budget',
      title: '预算编制',
      summary: '按规划单元分科目编制年度预算、核对费用包与目标一致性，并保存阶段评审快照。',
      children: [
        {
          id: 'budget-compilation',
          title: '分单元预算填报与版本管理',
          children: [
            {
              id: 'budget-chapter-editor',
              title: '科目填报与阶段快照保存',
              children: [
                features.leaf(
                  'budget-sheet-workspace',
                  '预算科目填报与对账',
                  '按规划单元加载预算章节与科目明细，核对费用包与达标目标，并查看年度评审队列。',
                  '分章节表格 + 评审队列',
                  ['预算填报', '评审队列'],
                  {
                    proof: 'stage', entries: { page: '/planning/budget', detail: '/planning/budget?status=review' },
                    sources: ['client/panels/Budget.tsx', 'server/workbench/annual.ts'],
                  },
                  [
                    {
                      id: 'bm-budget-sheet-gen1', era: 'gen1', product: 'Sopheon Accolade',
                      summary: '战略组合财务全景与分单元预算/投入产出明细表，支撑多科目汇总与版本对比。',
                    },
                    {
                      id: 'bm-budget-sheet-gen2', era: 'gen2', product: 'Aha! Roadmaps',
                      summary: '投入产出价值评分卡与预算资源分配视图，辅助评审阶段量化资源倾斜依据。',
                    },
                    {
                      id: 'bm-budget-sheet-gen3', era: 'gen3', product: 'Linear',
                      summary: '集中式待审队列处理收件箱，清晰呈现待确认预算提交、驳回理由与审批闭环。',
                    },
                    {
                      id: 'bm-budget-sheet-gen3b', era: 'gen3', product: 'Notion',
                      summary: '按预算科目组织填报记录，在同一视图核对责任单元与评审状态。',
                    },
                  ],
                  {
                    observableBehaviors: [
                      '按单元加载预算科目并支持授权编辑与保存；保存写入后自动失效相关读缓存确保总览同步。',
                      '权限拦截：只读成员不可保存或修改预算版本；未授权角色访问预算接口返回 403。',
                      '空态与报错恢复：暂无待评审队列或无预算章节时展示清晰空态；并发冲突或网络异常时保留提示并可重试。',
                    ],
                    userEntrypoints: [
                      '左侧规划导航「预算编制」（/planning/budget）',
                      '评审队列直达（/planning/budget?status=review）',
                    ],
                    preconditionsAndSteps: [
                      features.DESKTOP_PERSONA_CHECK,
                      '选择规划单元打开预算编制页，修改授权科目并保存，返回总览确认数据刷新。',
                      '打开 ?status=review 核对年度评审队列展示与跳转。',
                    ],
                    knownPitfallsAndRedlines: [
                      '预算对账基数仅引用达标目标，严禁混入挑战目标。',
                      '任何预算写入必须同时落审计记录且受乐观锁保护。',
                    ],
                  },
                ),
                features.budgetDanger,
                features.snapshots,
                features.aiExport,
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'governance',
      title: '治理与统一接入',
      summary: '按宿主角色隔离数据，通过共享外壳注册工作台与 MCP 工具。',
      children: [
        {
          id: 'governance-shell',
          title: '共享外壳',
          children: [{
            id: 'governance-access',
            title: '身份与注册生命周期',
            children: [features.isolation, features.registration],
          }],
        },
        {
          id: 'governance-gateway',
          title: '统一 MCP 接入',
          children: [
            {
              id: 'governance-tools',
              title: '工具可见性与操作范围',
              children: [features.mcpRead, features.mcpWrite],
            },
            {
              id: 'governance-controls',
              title: '接入迁移与规则护栏',
              children: [features.sunset, features.policy],
            },
          ],
        },
      ],
    },
  ],
  architecture: {
    layers: [
      {
        id: 'layer-shell',
        name: '共享外壳与统一网关层',
        responsibility: '负责全局身份认证、左侧导航、统一 MCP 接入与凭证托管、系统蓝图聚合及跨台搜索待办框架。',
        components: ['workbench-shell', 'serverWorkbenchRegistry', 'serverMcpRegistry', 'serverBlueprintRegistry'],
        boundaryNote: '业务插件不再自建左侧菜单外壳或独立 MCP 凭证管理页面。',
      },
      {
        id: 'layer-server',
        name: '规划业务服务端与 MCP 工具层',
        responsibility: '提供规划工作台命名动作、角色校验、乐观锁写事务、读缓存及向共享外壳注册的 14 个只读工具和 2 个受控写工具。',
        components: ['PluginPlanningWorkbenchServer', 'createWorkbenchActions', 'createPlanningMcpProvider', 'planningBlueprintSpec'],
        boundaryNote: '业务集合禁止裸 REST 直接读写，所有写入须经命名动作并在单事务内落审计。',
      },
      {
        id: 'layer-storage',
        name: '数据存储与跨台只读投影层',
        responsibility: '在 PostgreSQL planning schema 维护规划正本与审计日志，以只读投影方式消费产品工作台与本体参考数据。',
        components: ['planning schema', 'plan_line_owner_audit', 'directPlanningReferences'],
        boundaryNote: '对上游产品与本体库坚持默认只读，无数据或上游未安装时优雅降级。',
      },
      {
        id: 'layer-client',
        name: 'React 18 独立微前端工作台层',
        responsibility: '基于 @soundworkbench/workbench-kit、MIT AG Grid/Charts 与作用域 CSS（.wb-plan-root）渲染 7 大规划视图并按需拆包加载。',
        components: ['PlanningWorkbenchView', 'clientChunks', 'viewerV1 cache isolation'],
        boundaryNote: '严禁泄漏全局 CSS 或引用 Ant Design 5 商业扩展组件。',
      },
    ],
    stateMachines: [
      {
        id: 'sm-annual-draft',
        objectName: '年度规划工作版本',
        description: '规划单元年度计划从草稿编制到审批发布的流转状态机。',
        states: ['draft', 'submitted', 'approved', 'returned'],
        transitions: [
          { from: 'draft', to: 'submitted', trigger: '负责人提交评审', guard: '具备规划编辑权限且关键章节校验通过' },
          { from: 'submitted', to: 'approved', trigger: '审批人批准通过', guard: '具备审批角色且与提交人满足职责分离' },
          { from: 'submitted', to: 'returned', trigger: '审批人退回修改', guard: '具备审批角色且填写退回意见' },
          { from: 'returned', to: 'submitted', trigger: '负责人修订重提', guard: '修订号匹配且通过完整性校验' },
        ],
        invariants: [
          '每次状态跃迁必须与业务变更在同一数据库事务内写入审计日志。',
          '草稿提交人与最终批准人须遵守职责分离约束。',
        ],
      },
      {
        id: 'sm-section-confirmation',
        objectName: '章节协同确认',
        description: '跨部门协作章节的待填报、已提供与锁定确认状态机。',
        states: ['pending', 'provided', 'confirmed'],
        transitions: [
          { from: 'pending', to: 'provided', trigger: '协作者填报完成', guard: '具备对应编辑权限且行数据通过 schema 校验' },
          { from: 'provided', to: 'confirmed', trigger: '单元负责人确认锁定', guard: '具备单元确认权限且无未解冲突' },
        ],
        invariants: [
          '乐观锁修订号不匹配时必须拒绝写入并返回 409 冲突错误。',
        ],
      },
    ],
    dataBoundaries: [
      {
        id: 'db-planning-core',
        objectName: '年度规划正本、三年目标与预算版本',
        singleSourceOfTruth: '规划工作台（PostgreSQL planning schema）',
        readonlyConsumers: ['共享外壳统一搜索与待办聚合', '共享外壳统一 MCP 网关（plan_* 只读工具）'],
        contract: '页面命名动作与 MCP 受控写工具复用单元权限和业务校验。查询工具只读。',
      },
      {
        id: 'db-plm-catalog',
        objectName: '产品目录、型号规格与技术树',
        singleSourceOfTruth: '产品工作台（/plm）',
        readonlyConsumers: ['规划工作台产品树', '规划工作台技术树', '规划工作台细腰架构'],
        contract: '规划工作台仅只读消费并展示关联统计，编辑操作统一跳转至 /plm/biz/products 与 /plm/eng/reuse。',
      },
      {
        id: 'db-shell-mcp',
        objectName: '统一 MCP 密钥与接入入口',
        singleSourceOfTruth: '共享外壳（workbench-shell）',
        readonlyConsumers: ['各业务工作台 MCP ToolProvider'],
        contract: '规划工作台通过 serverMcpRegistry(app) 声明式注册 plan_* 工具与 planning_* 历史别名，不再维护前端独立凭证管理页。',
      },
    ],
    permissionMatrix: {
      rows: [
        {
          role: 'root / planning_admin',
          objectName: '全规划单元与系统视图',
          read: '允许',
          write: '允许（带审计与乐观锁）',
          approve: '允许（遵守职责分离）',
          export: '允许',
          personalApi: '共享网关提供只读查询及受控表格写入和草稿提交',
        },
        {
          role: 'planning_approver',
          objectName: '年度评审队列与规划单元',
          read: '允许',
          write: '仅评审意见与状态裁决',
          approve: '允许',
          export: '允许',
          personalApi: '可见受控工具，执行仍须具备单元编辑权限',
        },
        {
          role: 'planning_editor',
          objectName: '受权规划单元章节与预算',
          read: '允许',
          write: '允许（限受权单元）',
          approve: '拒绝',
          export: '允许',
          personalApi: '仅在有编辑权限的单元写表格或提交草稿',
        },
        {
          role: 'planning_reader',
          objectName: '规划总览、架构、市场与目录',
          read: '允许',
          write: '拒绝',
          approve: '拒绝',
          export: '拒绝',
          personalApi: '仅可使用 14 个只读工具',
        },
        {
          role: '无规划角色常规成员',
          objectName: '全部规划页面、动作与 MCP 工具',
          read: '拒绝（Fail-Closed）',
          write: '拒绝',
          approve: '拒绝',
          export: '拒绝',
          personalApi: '拒绝（serverMcpRegistry canAccess 返回 false）',
        },
      ],
      securityGuards: [
        '所有规划 REST 集合默认由 ACL 拦截（403/404），仅开放经鉴权的命名工作台动作。',
        'serverMcpRegistry 工具集按 planningRoles 实时 Fail-Closed 校验 actor.roles，无角色或非规划角色一律拒绝。',
        '客户端按 viewerKey + AbortSignal 隔离缓存，账号切换或角色变更同步清空内存投影防止串号。',
        '所有规划写操作启用输入 schema 严格校验、职责分离检查与单事务审计落库。',
        'plan_write_cells 校验预期修订号，plan_submit_draft 核对当前正本和自查结果。别名与正式工具共享授权。',
        '通过共享注册表统一接入，遗留凭证停发，旧签发动作返回 410。',
        '删除行或放弃未保存修改切换行须明确确认。弹窗关闭后仅向仍可用的触发控件恢复焦点。',
      ],
    },
    qualityBaselines: [
      {
        id: 'qb-bundle-css',
        dimension: '构建体积与样式隔离',
        targetOrRule: '主包与按需 chunk 均符合 workbench-kit 体积预算；100% 样式限定在 .wb-plan-root 作用域内，零遗留自定义样式变量。',
        fallbackOrRollback: '构建校验与 check:guard 阻断超预算或越界样式合入。',
      },
      {
        id: 'qb-upstream-degrade',
        dimension: '跨台依赖降级',
        targetOrRule: '产品工作台或本体参考表暂不可用时，产品树、技术树与细腰架构自动降级读取规划存档并提示来源。',
        fallbackOrRollback: '不阻断规划核心主流程，前端提供中文告警与重试。',
      },
      {
        id: 'qb-lifecycle',
        dimension: '插件生命周期闭环',
        targetOrRule: 'load() 注册导航、MCP 工具与系统蓝图；afterDisable() 显式注销全部注册句柄，防止热卸载残留。',
        fallbackOrRollback: '单测覆盖重复 load 与 afterDisable 幂等注销。',
      },
    ],
    adrs: [
      {
        id: 'adr-dialog-focus',
        topic: '弹窗焦点恢复',
        decision: '通过 useDialogReturnFocus 记录触发控件，关闭时检查控件仍挂载且可用，卸载补偿仅在焦点丢失时执行。',
        rejectedAlternatives: '无条件抢回焦点，干扰用户已经选中的其他控件。',
      },
      {
        id: 'adr-danger-confirmation',
        topic: '危险操作确认',
        decision: '共享 ConfirmDangerDialog 分别说明删除行和放弃未保存修改切换行的后果。取消保留原编辑内容，删除仍须服务端鉴权与修订校验。',
        rejectedAlternatives: '单击即删除或切换行时静默丢弃修改。',
      },
      {
        id: 'adr-shell-registration',
        topic: '共享注册收口',
        decision: '通过共享注册表接入导航、搜索、待办、系统蓝图与工具。重复加载先注销旧句柄，停用后清理所有注册。',
        rejectedAlternatives: '在业务插件复制注册表，产生重复入口和失效引用。',
      },
      {
        id: 'adr-shell-mcp-unification',
        topic: '退场独立 MCP 凭证页并接入共享外壳统一网关',
        decision: '遗留凭证停发，旧签发动作返回 410 并指向个人设置的 MCP 接入。serverMcpRegistry 统一注册查询、受控写工具及 planning_* 别名。',
        rejectedAlternatives: '在每个业务工作台各自维护独立凭证管理页（导致入口重复、权限口径分裂）。',
      },
      {
        id: 'adr-plm-ssot',
        topic: '产品目录与技术树单源归口至产品工作台',
        decision: '规划工作台仅保留只读投影视图，所有跨台编辑直链指向 /plm/biz/products 与 /plm/eng/reuse。',
        rejectedAlternatives: '在规划工作台继续维护独立目录版本（造成主数据双写漂移与对账成本）。',
      },
      {
        id: 'adr-oss-ui',
        topic: '前端组件与图表选型',
        decision: '统一使用 React 18、@soundworkbench/workbench-kit 及 MIT 开源 AG Grid / AG Charts Community。',
        rejectedAlternatives: '引入商业版表格/图表或在业务插件内直接依赖宿主 Ant Design 5 内部 API。',
      },
    ],
    trimmed: [
      '规划工作台独立前端「MCP 凭证管理」页面与左侧设置入口（统一收口至共享外壳「MCP 接入」）。',
      '规划工作台独立产品目录版本编辑功能（统一归口至产品工作台 /plm）。',
      '旧版 /rd/... 跨台重定向直链（统一收口为 /plm/...）。',
    ],
  },
};
