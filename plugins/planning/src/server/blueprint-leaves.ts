import type {
  BlueprintAcceptanceContract,
  BlueprintBenchmarkEvidence,
  BlueprintEntryCoverage,
  BlueprintFeatureNode,
} from '@soundworkbench/workbench-kit/blueprint';

export const DESKTOP_PERSONA_CHECK =
  '上线前在隔离环境使用 1440×900、2× 桌面浏览器，以三类存量脱敏画像（无基础角色管理员、带旧本地角色成员、常规成员），从根入口登录并切入规划工作台，核验访问、核心读写和身份隔离。';

const artifacts = {
  tree: 'planning-tree-dialog-verify-20261222',
  danger: 'planning-danger-guard-verify-20261222',
  waist: 'planning-waist-live-20261219',
  stage: 'planning-blueprint-stage-20261220',
  gateway: 'planning-mcp-gateway-20261221',
  policy: 'planning-policy-check-20261219',
  unit: 'planning-unit-vitest-20261222',
};

interface Coverage {
  proof: keyof typeof artifacts;
  entries: BlueprintEntryCoverage;
  sources: string[];
}

export function leaf(
  id: string,
  title: string,
  summary: string,
  viewForm: string,
  tabs: string[],
  { proof, entries, sources }: Coverage,
  benchmarks: BlueprintBenchmarkEvidence[],
  contract: BlueprintAcceptanceContract,
): BlueprintFeatureNode {
  const artifactRef = artifacts[proof];
  const unit = proof === 'unit';
  return {
    id, title, summary, viewForm, tabs, benchmarks, contract,
    entryCoverage: entries,
    coveredPaths: sources.map(source => 'plugins/planning/src/' + source),
    status: unit ? 'in_progress' : 'done',
    evidenceTier: unit ? 'L1' : 'L2',
    evidences: [{
      id: 'ev-' + id,
      title: title + (unit ? ' · 单元测试' : ' · 端到端验收'),
      kind: unit ? 'unit' : 'e2e',
      verifiedAt: artifactRef.slice(-8).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'),
      artifactRef,
    }],
  };
}

interface Feature extends Coverage {
  id: string;
  title: string;
  summary: string;
  viewForm: string;
  tabs: string[];
  behavior: string;
  steps: string;
  redline: string;
  examples: [roadmaps: string, linear: string, notion: string];
}

function feature(input: Feature) {
  const { id, title, summary, viewForm, tabs, examples, behavior, steps, redline, entries } = input;
  return leaf(id, title, summary, viewForm, tabs, input, [
    { id: 'bm-' + id + '-gen2', era: 'gen2', product: 'Aha! Roadmaps', summary: examples[0] },
    { id: 'bm-' + id + '-gen3a', era: 'gen3', product: 'Linear', summary: examples[1] },
    { id: 'bm-' + id + '-gen3b', era: 'gen3', product: 'Notion', summary: examples[2] },
  ], {
    observableBehaviors: [behavior],
    userEntrypoints: Object.values(entries),
    preconditionsAndSteps: [DESKTOP_PERSONA_CHECK, steps],
    knownPitfallsAndRedlines: [redline],
  });
}

const annual = '/planning/annual/:line';
const architecture = '/planning/products/architecture';
const catalog = '/planning/products/catalog';
const budget = '/planning/budget';

export const myTasks = feature({
  id: 'annual-my-tasks', title: '我的负责单元与待协同章节', proof: 'stage',
  summary: '按当前成员区分本人负责的规划单元和需要协同的章节。',
  viewForm: '责任清单与协同表', tabs: ['我的'],
  entries: { page: '/planning?tab=my', detail: '/planning/annual/my' },
  sources: ['client/panels/AnnualViews.tsx', 'server/workbench/annual-views.ts'],
  behavior: '清单展示章节状态和责任角色，无任务时分别显示两组空态。',
  steps: '从待协同列表打开章节，核对单元和锚点，再换成员检查清单。',
  redline: '切换身份后不得保留上一成员的任务或链接。',
  examples: ['按负责人归集战略任务', '从个人任务跳到所属项目', '按协作人筛选关联记录'],
});

export const materials = feature({
  id: 'annual-reference-materials', title: '支撑资料查阅', proof: 'tree',
  summary: '按类型查找家底和支撑文档，在抽屉中阅读原文。',
  viewForm: '资料列表与阅读抽屉', tabs: ['支撑资料'],
  entries: { page: '/planning?tab=materials', drawer: '资料名称', detail: '/planning/annual/materials' },
  sources: ['client/panels/AnnualViews.tsx', 'client/ui/material-markdown.tsx'],
  behavior: '家底展示分层明细和竞品，文档按原有段落展示。',
  steps: '依次打开家底和文档，核对标题与正文，关闭后回到资料列表。',
  redline: '不得将上次打开的资料内容显示在新标题下。',
  examples: ['按类别组织战略材料', '在项目内关联参考文档', '侧边预览文档并保留列表位置'],
});

export const workspace = feature({
  id: 'annual-chapter-workspace', title: '章节定位与填报', proof: 'tree',
  summary: '从章节目录直达填报位置，查看填写指引并保存可编辑字段。',
  viewForm: '章节目录与行详情', tabs: ['章节目录'],
  entries: { page: annual, drawer: '章节表格行', detail: annual + '#section' },
  sources: ['client/panels/AnnualWorkspace.tsx', 'client/ui/editable-table.tsx'],
  behavior: '锚点对应当前章节，模板和计算字段保持锁定，保存后显示最新内容。',
  steps: '通过章节链接进入，修改一处可编辑字段，保存并重新打开核对。',
  redline: '禁止跨章节保存或覆盖更新的修订。',
  examples: ['按层级展开计划条目', '从链接定位并编辑单条任务', '目录锚点与内嵌数据表联动'],
});

export const annualDanger = feature({
  id: 'annual-table-danger-guard', title: '年度表格删行确认', proof: 'danger',
  summary: '删除前展示表名、行摘要、修订号与不可撤销的影响。',
  viewForm: '行编辑抽屉与确认弹窗', tabs: ['章节填报'],
  entries: { page: annual, drawer: '可删除行的「删除该行」' },
  sources: ['client/ui/editable-table.tsx', 'client/panels/AnnualWorkspace.tsx'],
  behavior: '取消后仍可编辑原行，明确确认后才提交删除并更新修订号。',
  steps: '选中可删除的测试行，先取消并核对行数，再确认删除并刷新核对修订。',
  redline: '关闭确认框不能等同于确认删除，也不能误关底层编辑器。',
  examples: ['删除前列出受影响的条目', '用明确的动作名称确认删除', '保留取消操作后的编辑上下文'],
});

export const transfer = feature({
  id: 'annual-excel-transfer', title: 'Excel 模板下载与回填', proof: 'unit',
  summary: '按表下载模板，上传时校验所属单元、章节、修订和变更范围。',
  viewForm: '模板下载与上传弹窗', tabs: ['表格填报'],
  entries: { page: annual, detail: '章节表格的下载及上传操作' },
  sources: ['client/ui/annual-transfer.tsx', 'server/workbench/annual-export.ts'],
  behavior: '仅接受匹配当前表的单工作表文件，拒绝公式、锁定格改动和过期模板。',
  steps: '下载模板修改一个可写格，回填后再用旧修订上传并检查拒绝提示。',
  redline: '校验失败不得部分写入，单次最多变更 50 格。',
  examples: ['按模板核对导入列', '在导入前标记不兼容数据', '按字段类型映射表格内容'],
});

export const history = feature({
  id: 'annual-history-revisions', title: '发布历史与修订追溯', proof: 'unit',
  summary: '按版本查阅年度计划发布时的内容与发布信息。',
  viewForm: '历史版本选择弹窗', tabs: ['发布历史'],
  entries: { page: annual, detail: '评审区的发布历史' },
  sources: ['client/panels/AnnualReview.tsx', 'server/workbench/review.ts'],
  behavior: '切换发布版本同步更新发布人、时间和快照，暂无版本时显示空态。',
  steps: '在有两次发布的单元切换版本，核对同一字段的历史值并关闭弹窗。',
  redline: '查阅历史不得改写当前工作版本。',
  examples: ['按版本追溯规划变化', '按时间排列变更记录', '预览历史页面并保留当前草稿'],
});

export const comparison = feature({
  id: 'targets-comparison-view', title: '公司与产线收入目标对照', proof: 'stage',
  summary: '从年度计划查看各年度两档收入目标与公司目标的差额。',
  viewForm: '分情景对照表', tabs: ['目标对照'],
  entries: { page: '/planning?tab=comparison', detail: '/planning/annual/target-comparison' },
  sources: ['client/panels/AnnualViews.tsx', 'server/workbench/annual-views.ts'],
  behavior: '按年度和情景展示产线合计减公司目标的结果，并标明预填值。',
  steps: '筛选达标和挑战两档，各抽取一年按万元复算差额并检查正负号。',
  redline: '不得跨情景合计或颠倒差额方向。',
  examples: ['并列展示组织与团队目标', '按周期筛选指标', '用关联汇总列计算目标差额'],
});

export const confirmation = feature({
  id: 'targets-confirmation-flow', title: '目标待确认与待批准状态', proof: 'unit',
  summary: '分辨负责人待确认的预填目标和公司正本待批准的拟议目标。',
  viewForm: '情景图例与状态提示', tabs: ['两档对比', '达标', '挑战', '情景调速'],
  entries: { page: '/planning/targets', detail: '收入目标趋势的情景选择' },
  sources: ['client/panels/Targets.tsx', 'shared/legacy/target-tiers.ts'],
  behavior: '切换情景时，图例和提示只反映当前展示档位的确认状态。',
  steps: '准备两档状态不同的目标，逐档切换并检查预填与拟议标志。',
  redline: '情景测算不得使待确认值变成已批准目标。',
  examples: ['区分提案与批准的目标', '按状态标注项目进度', '通过筛选视图区分草案与定稿'],
});

export const highlight = feature({
  id: 'architecture-node-highlight', title: '节点筛选与链路高亮', proof: 'waist',
  summary: '按名称、编号和节点类型查找节点，聚焦关联产线。',
  viewForm: '拓扑筛选栏与高亮链路', tabs: ['公司架构'],
  entries: { page: architecture, detail: '图谱节点与清除高亮操作' },
  sources: ['client/panels/Architecture.tsx'],
  behavior: '选中节点后突出关联链路，改变筛选条件时清除旧高亮。',
  steps: '选中跨层节点，核对关联产线，清除高亮后按编号重新筛选。',
  redline: '空结果不得继续显示已被过滤的选中节点。',
  examples: ['凸显跨层依赖关系', '用筛选器聚焦相关项目', '按关联字段限定图谱范围'],
});

export const architectureDetail = feature({
  id: 'architecture-detail-drawer', title: '架构节点详情抽屉', proof: 'waist',
  summary: '从图谱查看选中节点或产线的属性与关联信息。',
  viewForm: '拓扑详情抽屉', tabs: ['节点详情'],
  entries: { page: architecture, drawer: '节点或产线的详情' },
  sources: ['client/panels/Architecture.tsx'],
  behavior: '抽屉标题和属性随选择变化，关闭后保留图谱上下文。',
  steps: '分别打开节点与产线，核对名称、关联数及视图入口，关闭详情。',
  redline: '不得将另一节点的关联数或变更信息带入当前详情。',
  examples: ['从路线图打开依赖明细', '在侧栏查看关联任务', '侧边预览所选记录的属性'],
});

export const lineView = feature({
  id: 'architecture-line-view', title: '产品线架构切换', proof: 'waist',
  summary: '从公司架构切入单条产品线，按视图标识定位拓扑。',
  viewForm: '视图导航与分线拓扑', tabs: ['公司架构', '产品线'],
  entries: { page: architecture + '/:view', drawer: '产线详情中的视图链接' },
  sources: ['client/panels/Architecture.tsx', 'server/workbench/products.ts'],
  behavior: '所选视图、路径和产品线节点一致，缺少基线时显示空态。',
  steps: '从公司图进入产线，刷新深链核对视图，再返回公司图。',
  redline: '不得将公司全量节点当作缺失产线的基线。',
  examples: ['从公司路标下钻至产品线', '按团队切换项目视图', '独立链接保存分组视图'],
});

export const baseline = feature({
  id: 'architecture-baseline-diff', title: '基线与负责人版本差异', proof: 'unit',
  summary: '比较基线和负责人版本，区分新增、修改、移除与失效项。',
  viewForm: '版本对照与差异摘要', tabs: ['基线', '负责人版', '差异对照'],
  entries: { page: architecture, detail: '版本栏与节点变更明细' },
  sources: ['client/panels/Architecture.tsx', 'shared/legacy/architecture-version.ts'],
  behavior: '版本摘要与变更节点对应，失效项单列。',
  steps: '加载含增删和失效引用的版本，切换对照并按类别核对计数。',
  redline: '对照叠加不得修改基线或将失效引用计为新增。',
  examples: ['按基线对比路线图变更', '分组查看项目更新', '按时间比较同一文档的版本'],
});

export const modelDrawer = feature({
  id: 'catalog-model-drawer', title: '型号规格与关联明细', proof: 'tree',
  summary: '从产品树查看型号规格、本体参考、研发关联和竞品。',
  viewForm: '型号详情抽屉', tabs: ['型号详情'],
  entries: { page: catalog, drawer: '产品树的型号名称', detail: catalog + '/cbb?q=:sap' },
  sources: ['client/panels/Products.tsx', 'server/workbench/products.ts'],
  behavior: '型号与编码对应，关联 CBB 可按料号跳转，缺失字段显示占位。',
  steps: '依次打开两个型号，核对规格和料号，关闭抽屉后检查焦点位置。',
  redline: '不得复用上一型号的异步响应或拼接空编码链接。',
  examples: ['从产品层级打开规格卡片', '在详情面板查看关联项', '通过关联字段跳转到模块记录'],
});

export const catalogSource = feature({
  id: 'catalog-plm-ssot-guard', title: '产品目录正本归口', proof: 'tree',
  summary: '规划工作台只读引用产品目录，维护入口指向产品工作台。',
  viewForm: '只读目录与跨台链接', tabs: ['产品目录'],
  entries: { page: catalog, detail: '/plm/biz/products', sync: '产品目录只读投影' },
  sources: ['client/panels/ProductVersions.tsx', 'server/workbench/rd-catalog.ts', 'server/mcp/provider.ts'],
  behavior: '目录顶部提供维护链接，具备编码的型号可直达产品详情。',
  steps: '核对维护入口和型号链接，检查规划工具列表没有目录写操作。',
  redline: '不得注册目录写工具或保存另一套产品正本。',
  examples: ['路标引用统一产品层级', '跨项目引用同一条目', '用关联视图复用主目录'],
});

export const platforms = feature({
  id: 'tech-platform-mapping', title: '技术平台与专业技术映射', proof: 'tree',
  summary: '展开技术平台查看适用范围和专业技术，按料号查阅共享模块。',
  viewForm: '平台折叠列表与模块链接', tabs: ['技术平台'],
  entries: { page: '/planning/tech-tree', detail: catalog + '/cbb?q=:sap' },
  sources: ['client/panels/TechTree.tsx', 'server/workbench/rd-tech.ts'],
  behavior: '平台标题显示技术数，展开后显示对应技术清单，模块区标注数据来源。',
  steps: '展开两个平台并核对技术数量，从模块链接进入货架检查查询条件。',
  redline: '不得把规划基线的模块统计标为实时上游数据。',
  examples: ['把技术能力映射到平台', '按项目列出支撑任务', '由关联清单汇总技术数量'],
});

export const techSource = feature({
  id: 'tech-plm-ssot-guard', title: '技术正本归口', proof: 'tree',
  summary: '在规划工作台查阅技术谱系，从产品工作台维护复用数据。',
  viewForm: '只读技术树与维护链接', tabs: ['技术树'],
  entries: { page: '/planning/tech-tree', detail: '/plm/eng/reuse', sync: '技术领域与平台只读投影' },
  sources: ['client/panels/ProductVersions.tsx', 'server/workbench/rd-tech.ts'],
  behavior: '技术树顶部维护入口指向复用页面，树内仅支持浏览和筛选。',
  steps: '按掌握状态过滤技术，核对维护链接目标和只读字段。',
  redline: '不得在规划工作台直接改写技术成熟度与平台归属。',
  examples: ['由规划条目关联技术来源', '通过引用返回维护团队', '只读视图保留原始记录入口'],
});

export const marketDetail = feature({
  id: 'markets-cell-detail-drawer', title: '市场交叉格明细', proof: 'tree',
  summary: '查看应用与行业交叉格的金额口径、我方方案和竞品分摊。',
  viewForm: '矩阵详情抽屉', tabs: ['市场明细'],
  entries: { page: '/planning/markets', drawer: '应用与行业交叉格或缺口排行' },
  sources: ['client/panels/Markets.tsx', 'server/workbench/landscape.ts'],
  behavior: '抽屉按层级和格标识读取详情，父格竞品分开列示。',
  steps: '打开相邻两格，核对标题、金额单位和方案数，关闭返回矩阵。',
  redline: '不得重复累计父格竞品营收或误用相邻格明细。',
  examples: ['查看细分市场的竞争格局', '从统计视图定位明细', '侧边展开关联方案列表'],
});

export const marketLevels = feature({
  id: 'markets-level-switch', title: '一级市场与二级细分展开', proof: 'unit',
  summary: '分别展开应用和行业维度，核对父格与细分格的指标。',
  viewForm: '可展开的行列矩阵', tabs: ['一级矩阵', '二级细分'],
  entries: { page: '/planning/markets', detail: '应用行与行业列的展开操作' },
  sources: ['client/panels/Markets.tsx', 'server/workbench/landscape.ts'],
  behavior: '二级维度按父级分组，未提供的规模显示占位。',
  steps: '展开应用行和行业列，切换指标后收起并核对父级合计。',
  redline: '禁止把父格金额均摊给二级格或重复求和。',
  examples: ['按层级下钻市场分组', '展开分组查看子项', '用父子关系保留同名细分项'],
});

export const budgetDanger = feature({
  id: 'budget-delete-and-switch-guard', title: '预算删行与放弃修改确认', proof: 'danger',
  summary: '删除预算行或带未保存修改切换行时，分别说明操作影响。',
  viewForm: '行编辑弹窗与危险操作确认', tabs: ['预算填报'],
  entries: { page: budget, detail: '填报表的行选择器与删除按钮' },
  sources: ['client/ui/editable-table.tsx', 'client/ui/use-dialog-return-focus.ts'],
  behavior: '取消切换保留当前输入，确认放弃仅切换行，确认删除才提交。',
  steps: '修改一格后尝试换行，先取消再放弃，随后取消删行并关闭弹窗检查焦点。',
  redline: '不得静默丢弃输入、将换行当作保存或重复提交删除。',
  examples: ['变更前提示影响范围', '将危险操作与普通保存分开', '退出编辑前核对未保存内容'],
});

export const snapshots = feature({
  id: 'budget-phase-snapshots', title: '四算费用包阶段快照', proof: 'unit',
  summary: '按阶段保存和查阅当前单元的费用包历史版本。',
  viewForm: '阶段页签与版本选择器', tabs: ['概算', '预算', '核算', '决算'],
  entries: { page: budget, detail: '四算费用包的历史版本选择器' },
  sources: ['client/panels/Budget.tsx', 'server/workbench/annual.ts'],
  behavior: '切换阶段重置所选历史版本，无快照时显示该阶段空态。',
  steps: '以有权限的成员保存快照，切换阶段后返回并核对版本明细。',
  redline: '不得跨阶段复用版本选择或覆盖历史快照。',
  examples: ['按阶段冻结资源计划', '按周期查看历史进度', '按阶段筛选快照记录'],
});

export const aiExport = feature({
  id: 'budget-ai-package-export', title: 'AI 编制资料包下载', proof: 'tree',
  summary: '按规划单元下载包含填报指引、表格和自查项的 JSON 资料包。',
  viewForm: '资料包下载弹窗', tabs: ['预算填报'],
  entries: { page: budget, detail: 'AI 编制资料包弹窗' },
  sources: ['client/panels/Budget.tsx', 'client/ui/use-dialog-return-focus.ts', 'server/workbench/annual.ts'],
  behavior: '弹窗标明当前单元，生成期间禁用重复下载，失败时显示原因。',
  steps: '核对下载文件所属单元和自查项，关闭弹窗检查焦点回到触发按钮。',
  redline: '不得混入其他单元内容、自动外发资料或直接写回草案。',
  examples: ['按范围导出规划资料', '为导出任务展示执行状态', '按当前页面范围导出结构化内容'],
});

export const isolation = feature({
  id: 'governance-rbac-isolation', title: '角色授权与身份隔离', proof: 'stage',
  summary: '以宿主当前成员和有效角色限定工作台入口、数据与操作。',
  viewForm: '根入口与角色受限视图', tabs: ['访问权限'],
  entries: { page: '/planning', detail: '根入口登录及工作台切换' },
  sources: ['client/viewer.ts', 'client/api.tsx', 'server/workbench/roles.ts'],
  behavior: '管理员可按授权进入，旧本地角色不能扩大权限，无规划角色时拒绝访问。',
  steps: '按三类画像依次切台，核对菜单、核心读写结果与前一身份的缓存清理。',
  redline: '禁止跨身份复用数据或信任已失效的本地角色。',
  examples: ['按工作区限制访问', '按团队过滤可见项目', '区分查看与编辑权限'],
});

export const registration = feature({
  id: 'governance-shell-registration', title: '共享外壳统一注册与卸载', proof: 'stage',
  summary: '共享注册表管理导航、搜索、待办、系统蓝图和 MCP 工具。',
  viewForm: '工作台导航与系统蓝图', tabs: ['功能地图', '系统架构'],
  entries: { page: '/planning', sync: '插件加载与停用', detail: '共享搜索与待办' },
  sources: ['server/index.ts', 'shared/workbench.ts', 'server/workbench/adapters.ts'],
  behavior: '重复加载只保留当前注册，停用时撤销各服务的注册句柄。',
  steps: '在测试实例加载两次，核对单一入口与摘要，停用后检查注册表。',
  redline: '不得复制外壳注册表或留下停用插件的工具和搜索结果。',
  examples: ['集中管理工作区导航', '统一检索跨项目条目', '由工作区索引关联页面'],
});

export const mcpRead = feature({
  id: 'governance-unified-mcp-read', title: '统一 MCP 只读查询', proof: 'gateway',
  summary: '通过共享网关提供 14 个只读工具，兼容历史工具名称。',
  viewForm: '工具目录与查询结果', tabs: ['只读查询'],
  entries: { mcp: 'plan_list_lines 与 planning_list_lines 等只读工具及别名' },
  sources: ['server/mcp/provider.ts', 'server/mcp/tools.ts'],
  behavior: '规划读者可见只读集合，新旧名称解析到同一工具，无权限成员不可调用。',
  steps: '以读者比较两个名称返回的单元列表，再用无规划角色成员核对拒绝结果。',
  redline: '历史别名必须遵守同一角色和数据范围限制。',
  examples: ['按权限开放规划查询', '按团队限定检索结果', '按共享范围读取数据库记录'],
});

export const mcpWrite = feature({
  id: 'governance-unified-mcp-write', title: '统一 MCP 受控写入', proof: 'gateway',
  summary: '仅开放年度表格写入与草稿提交，复用单元编辑权限和审计事务。',
  viewForm: '受控工具与修订回执', tabs: ['表格写入', '草稿提交'],
  entries: { mcp: 'plan_write_cells、plan_submit_draft 及对应 planning_* 别名' },
  sources: ['server/mcp/provider.ts', 'server/mcp/tools.ts', 'server/workbench/annual.ts'],
  behavior: '表格写入核对预期修订号，草稿校验当前正本，读者无写权限。',
  steps: '在授权单元更新测试格并用旧修订重放，核对冲突，再提交当前草稿并查审计。',
  redline: '不得绕过单元授权或开放产品目录与架构写入工具。',
  examples: ['限定可变更的规划对象', '按操作记录变更历史', '按对象权限限制内容更新'],
});

export const sunset = feature({
  id: 'governance-legacy-credential-sunset', title: '遗留凭证停发与入口迁移', proof: 'unit',
  summary: '旧签发动作返回 410，引导成员从个人设置进入统一 MCP 接入。',
  viewForm: '旧入口重定向与停发提示', tabs: ['统一接入'],
  entries: { page: '/planning/settings/mcp-credentials', mcp: '旧版签发动作', detail: '个人设置 → MCP 接入' },
  sources: ['shared/workbench.ts', 'server/workbench/credentials.ts'],
  behavior: '旧设置路径回到规划工作台首页，旧签发请求得到明确停用提示。',
  steps: '用测试桩访问旧路由并调用旧签发动作，核对重定向、410 和零新增记录。',
  redline: '不得恢复独立凭证页或在旧接口签发新凭证。',
  examples: ['集中管理集成入口', '从个人设置管理应用连接', '由统一设置页维护连接授权'],
});

export const policy = feature({
  id: 'governance-policy-gate-hook', title: '策略校验与规则协同', proof: 'policy',
  summary: '策略校验与规则协同',
  viewForm: '规划自查与草稿校验结果', tabs: ['规划自查', '草稿校验'],
  entries: { page: budget, detail: '年度评审自查', mcp: 'plan_check 与 plan_submit_draft' },
  sources: ['server/workbench/review-validation.ts', 'server/mcp/tools.ts'],
  behavior: '区分未通过项与提示项，草稿提交前核对当前正本和校验结果。',
  steps: '对比通过、仅提示和未通过的样例，检查问题明细和提交结果。',
  redline: '不得把提示当作阻断项，也不得将未通过的草稿写入待处理队列。',
  examples: ['按阶段检查交付条件', '单列阻塞项及其依赖', '按检查结果分组展示待办'],
});
