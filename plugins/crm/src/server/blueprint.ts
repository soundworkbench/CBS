import type {
  BlueprintBenchmarkEvidence, BlueprintFeatureNode, BlueprintWorkbenchSpec,
} from '@soundworkbench/workbench-kit/blueprint';
import { CRM_ROLES, isReadOnlyCrmRole, ROLE_LABELS, type CrmRole } from '../shared/roles';
import { domains } from './catalog';

const readScope: Record<CrmRole, string> = {
  crm_admin: '授权产品线', crm_mgmt: '授权产品线', crm_product_lead: '所管产品线',
  crm_dept_head: '归一部门', crm_team_lead: '部门内团队', crm_sales: '本人负责',
  crm_marketing: '所在区域', crm_ops_channel: '所在区域', crm_viewer: '本人只读',
  crm_global_viewer: '授权产品线只读',
};

type BenchmarkTitle = Pick<BlueprintBenchmarkEvidence, 'era' | 'product'>;
type DomainBenchmarks = {
  first: BenchmarkTitle;
  second: BenchmarkTitle;
  summaries: Record<string, [string, string]>;
};

const benchmarks: Record<string, DomainBenchmarks> = {
  'crm.leads': {
    first: { era: 'gen3', product: '新一代智能 CRM 线索工作区与自动路由' },
    second: { era: 'gen2', product: 'B2B 行业 CRM 多源查重与分配队列' },
    summaries: {
      'asr-extract': ['录音转写预填', '回听核对来源'],
      'callback-merge': ['同号回电并入原记录', '补空保留人工修改'],
      'multimodal-capture': ['图片文字提取', '核准后入池'],
      'registry-verify': ['主体资料补全', '排除占位名称'],
      'four-source-dedup': ['仅同手机号判重', '同公司只查原销售'],
      'explainable-score': ['拆解意向评分', '按优先级排队'],
      'proxy-owner-route': ['先查代采终端', '老客保留原销售'],
      'market-confirm': ['初审确认', '无效询盘归档'],
      'leader-reassign': ['组长改派', '同步承接人'],
      'dual-view-toggle': ['个人线索清单', '团队分配统计'],
      'analytics-drilldown': ['下钻超时线索', '对照领取时间'],
      'stage-board': ['按状态分列', '标记缺失计划'],
      'convert-to-deal': ['转建商机', '继承客户关联'],
      'empty-fallback': ['空池引导', '筛选无结果时提示复位'],
    },
  },
  'crm.accounts': {
    first: { era: 'gen3', product: '新一代关系型 CRM 客户全景舱与层级图谱' },
    second: { era: 'gen1', product: '企业级 CRM 集团多主体客户台账' },
    summaries: {
      'five-col-table': ['精简五列', '选配台账字段'],
      'smart-views': ['保存个人筛选', '按辖区分组'],
      'light-drawer': ['侧栏连阅', '定位主档'],
      'left-profile-rail': ['档案快捷联系', '核对客户归属'],
      'mid-timeline-summary': ['摘要回看', '查阅往来记录'],
      'right-related-rail': ['展开关联对象', '新建关联记录'],
      'three-tier-tree': ['穿透集团层级', '分法人挂账'],
      'entity-isolation-guard': ['同名主体核验', '独立实体分列'],
      'erp-readonly-ledger': ['关联历史订单', '只读核对出货'],
      'contact-inline-crud': ['就地维护联系人', '标记决策角色'],
      'decision-orgchart': ['展示汇报关系', '核对关联单位'],
      'collaborator-team': ['邀请协作', '限定团队范围'],
      'safe-merge': ['复核重复档案', '合并保留关联'],
      'append-only-audit': ['追溯归属变更', '留存修改历史'],
      'quick-create-dedup': ['创建时补全', '校验重复主体'],
      'export-guard': ['限制导出列', '记录导出范围'],
      'batch-owner-transfer': ['批选交接', '复核接收团队'],
    },
  },
  'crm.deals': {
    first: { era: 'gen2', product: '可视化销售管道 CRM 阶段推进与防停滞' },
    second: { era: 'gen3', product: '智能 CRM 加权商机预测与行内快改' },
    summaries: {
      'kanban-weighted': ['分列合计', '按概率加权'],
      'five-col-inline-table': ['管道切换清单', '行内改阶段'],
      'star-watchlist': ['筛选重点机会', '优先安排跟进'],
      'stage-stepper': ['展示阶段路径', '查看停留天数'],
      'product-lines': ['关联产品', '汇总预计金额'],
      'win-loss-closure': ['登记输赢', '回看成交依据'],
      'sample-demo-track': ['安排样机演示', '更新下次活动'],
      'blocker-create': ['标记推进障碍', '指定协作人'],
      'blocker-nudge': ['识别逾期', '合并催办提醒'],
      'comment-mention': ['记录讨论', '通知跟进人'],
      'forecast-drawer': ['漏斗转化分析', '按月预测'],
      'stagnation-health': ['识别停滞交易', '提示临期风险'],
    },
  },
  'crm.pool': {
    first: { era: 'gen2', product: 'B2B 行业 CRM 公海回收规则与成交老客保护' },
    second: { era: 'gen1', product: '企业级 CRM 区域与客户归属隔离' },
    summaries: {
      '730d-erp-lock': ['近730天成交免回收', '核对历史归属'],
      'overseas-isolation': ['排除海外成交', '隔离海外客户'],
      '7d-gentle-reminder': ['提前七天仅提醒', '保持到期前归属'],
      'zero-pii-browse': ['认领前隐藏联系方式', '按授权展示字段'],
      'atomic-claim-quota': ['原子校验配额', '限定认领人'],
      'voluntary-return': ['退回登记原因', '校验持仓下限'],
      'append-only-audit': ['追踪进出池记录', '核验经办人'],
      'admin-targeted-assign': ['筛选待激活客户', '按辖区指派'],
      'activation-insights': ['统计激活转化', '下钻责任团队'],
      'quota-rule-config': ['配置持仓与冷却', '限定规则范围'],
    },
  },
  'crm.quote-ar': {
    first: { era: 'gen1', product: '企业级 CRM 行项目配置报价与合同审批' },
    second: { era: 'gen2', product: 'B2B 行业 CRM 订单交付与应收逾期预警' },
    summaries: {
      'product-tree-pick': ['配置产品组合', '报价带入订单'],
      'floor-price-guard': ['核对折扣明细', '特价送审'],
      'channel-registration': ['绑定渠道主体', '核验报备保护期'],
      'contract-attachment': ['关联合同版本', '查阅签章附件'],
      'shipped-unclosed-check': ['核对订单状态', '提醒出货后关单'],
      'delivery-warranty-sync': ['追踪交付资产', '提示质保节点'],
      'ar-aging-isolation': ['区分应收账龄', '分列可催与陈年款'],
      'ar-collection-followup': ['核对应收明细', '登记承诺日期'],
      'ar-reconciliation-diff': ['比对合同金额', '提醒核销差异'],
      'performance-trend': ['汇总签约趋势', '下钻区域回款'],
    },
  },
  'crm.copilot-mcp': {
    first: { era: 'gen3', product: '全渠道销售 CRM 通话录音与时间轴留痕' },
    second: { era: 'gen3', product: '智能 CRM 会话助手确认入库与摘要卡片' },
    summaries: {
      'voice-triage': ['归集语音与截图', '识别跟进意图'],
      '48h-gentle-watchdog': ['识别未跟进线索', '仅私下提醒本人'],
      'precall-ammo-brief': ['回听上次通话', '提炼拜访要点'],
      'partner-skill-isolation': ['定位销售会话', '排除无关内容'],
      'partner-1s-confirm': ['预览跟进记录', '本人确认入库'],
      'partner-30min-undo': ['追溯原始动态', '限时撤回本人留痕'],
      'partner-hmac-bridge': ['核验记录来源', '校验操作者身份'],
      'oss-ssrf-transfer': ['关联跟进原件', '控制附件访问'],
      'mcp-registry-mount': ['汇集销售事件', '统一登记助手能力'],
      'mcp-readonly-tools': ['检索往来', '仅读脱敏摘要'],
      'mcp-write-tools': ['核对写入目标', '重复确认只记一次'],
      'mcp-audit-dashboard': ['追踪跟进结果', '汇总调用审计'],
    },
  },
  'crm.rbac-shell': {
    first: { era: 'gen1', product: '企业级 CRM 销售漏斗分析与多维权限审计' },
    second: { era: 'gen3', product: '新一代 CRM 灵活视图与受控只读接口治理' },
    summaries: {
      'feishu-fail-closed': ['核验销售身份', '无授权拒绝读取'],
      'org-normalizer': ['归并区域团队', '同组共享清单'],
      'product-line-lock': ['限定产品线', '分别核验访问范围'],
      'impersonate-preview': ['按角色核对可见客户', '只读预览'],
      'sidebar-compliance': ['销售导航分层', '按需展示页签'],
      'cmdk-global-search': ['跨对象检索', '隐藏受限信息'],
      'pending-inbox': ['汇总销售待办', '直达授权记录'],
      'dual-repo-hygiene': ['审查客户字段边界', '隔离私有配置'],
      'blueprint-pstack-v2': ['核验漏斗指标来源', '标记待复核口径'],
      'cutover-rollback': ['核对切换前后客户归属', '保留主档只读入口'],
    },
  },
};

const TODAY_FOCUS_PATHS = [
  'plugins/crm/src/client/modules/today-focus/TodayFocusPage.tsx',
  'plugins/crm/src/server/modules/today-focus/today-focus-service.ts',
  'plugins/crm/src/server/modules/today-focus/today-focus-actions.ts',
];

const MCP_NODE_OVERRIDES: Record<string, {
  coveredPaths: string[];
  mcpEntry?: string;
  observableBehaviors?: string[];
  preconditionsAndSteps: string[];
  knownPitfallsAndRedlines: string[];
}> = {
  'crm.rbac-shell.pending-inbox': {
    coveredPaths: [...TODAY_FOCUS_PATHS],
    mcpEntry: 'crm_sales_digest · 首页与外壳待办共享同一实时权限与去重计数口径',
    observableBehaviors: [
      '访问 /crm 今日聚焦首页，按实时 RBAC 与四维范围展示待联系线索、待推进商机、跨部门卡点与客户到期提醒四卡及优先行动清单，并支持授权管理者切换团队视角。',
    ],
    preconditionsAndSteps: [
      '以销售、管理者与 crm_global_viewer 分别打开 /crm，核对四卡与优先行动清单按实体去重、团队切换仅对授权管理者可见且全量只读默认看全量且不可切团队。',
      '构造匿名、伪造 scope=team、策略缺失与降权后重查，核对 401/403 拒访且不渲染为零待办，全响应零明文 PII。',
    ],
    knownPitfallsAndRedlines: [
      '严禁将接口失败或无权渲染为零待办，切换视角必须清空旧结果并丢弃迟到响应。',
      '团队视角严禁展示个人提醒明细，刷新与下钻不得写入业务数据或触发通知。',
    ],
  },
  'crm.leads.analytics-drilldown': {
    coveredPaths: [...TODAY_FOCUS_PATHS, 'plugins/crm/src/client/modules/today-focus/drilldown.ts'],
    observableBehaviors: [
      '在 /crm 转化与渠道区按所选时间窗（默认近 30 天）统计同一批非作废非删除线索，展示有效线索转商机漏斗与 crm/lead_channels 一二级渠道有效率，并支持携带视角与时间窗下钻。',
    ],
    preconditionsAndSteps: [
      '在时间窗内构造有效、已转商机、无效、作废与停用渠道线索，核对漏斗仅计有效线索、无效仅入渠道分母、停用渠道保留历史归属且零分母显示「—」。',
      '点击漏斗各层与来源渠道分子/分母下钻到 /crm/leads，核对计数与落地列表一致，返回恢复原视角与时间窗。',
    ],
    knownPitfallsAndRedlines: [
      '严禁用录入方式代替来源渠道，作废与软删除线索不得进入漏斗或渠道统计。',
      '已转商机下钻仅展示当前用户有权访问的关联商机，不得越权暴露跨产线或跨辖区记录。',
    ],
  },
  'crm.copilot-mcp.48h-gentle-watchdog': {
    coveredPaths: [...TODAY_FOCUS_PATHS, 'plugins/crm/src/server/lead-sla.ts'],
    observableBehaviors: [
      '首页待联系线索卡与优先行动清单复用 platform/work_calendar 的 workingHoursBetween，统一识别待首通或自分配起满 48 工作小时未跟进线索并按线索 ID 去重。',
    ],
    preconditionsAndSteps: [
      '跨周末与法定节假日构造 47/48 工作小时临界线索，核对待首通与满 48h 未跟进同时命中时仅计 1 次，无效/作废/已删除项被排除。',
      '核对刷新与下钻不触发任何通知，私聊提醒仍沿用 21:00-09:00 静默与 72h 去重。',
    ],
    knownPitfallsAndRedlines: [
      '工作小时判定必须按区域与平台工作日历计算，禁止使用自然小时或另起巡检写入。',
    ],
  },
  'crm.deals.stagnation-health': {
    coveredPaths: [...TODAY_FOCUS_PATHS, 'plugins/crm/src/server/deal-settings.ts'],
    observableBehaviors: [
      '首页待推进商机卡与清单复用 dealHealth（workingHoursBetween 与 addWorkingDays），识别在途停滞满 14 工作日或距预计结单 7 工作日内的商机并按商机去重。',
    ],
    preconditionsAndSteps: [
      '跨节假日构造停滞 13/14 工作日与距结单 7/8 工作日商机，核对双条件同时命中时仅计 1 次，且逾期项排在临期项之前。',
      '核对已结单（赢/输单）与跨域商机不会进入首页计数或清单。',
    ],
    knownPitfallsAndRedlines: [
      '严禁绕过 dealScope 聚合或将停滞与临期商机重复计数。',
    ],
  },
  'crm.pool.7d-gentle-reminder': {
    coveredPaths: [...TODAY_FOCUS_PATHS, 'plugins/crm/src/server/pool-monitor.ts'],
    observableBehaviors: [
      '首页客户到期提醒卡沿用 crm/pool_policy 展示已进入到期前 7 天温柔提醒窗口且仍受保护的国内活跃客户，点击直达客户列表且绝不自动强收。',
    ],
    preconditionsAndSteps: [
      '构造距保护期到期 6 天与 8 天的客户，核对仅 7 天窗口内客户进入提醒卡片与清单，且刷新后原归属与保护状态不变。',
      '核对海外成交与已退回公海客户不进入提醒计数。',
    ],
    knownPitfallsAndRedlines: [
      '首页仅作只读展示与提醒，严禁触发公海自动回收或更改客户归属。',
    ],
  },
  'crm.copilot-mcp.mcp-registry-mount': {
    coveredPaths: [
      'plugins/crm/src/server/mcp/register-crm-mcp.ts',
      'plugins/crm/src/server/mcp/mcp-policy.ts',
      'plugins/crm/src/server/workpartner-mcp.ts',
      'plugins/crm/src/server/index.ts',
    ],
    mcpEntry: 'register-crm-mcp.ts · 7+3 互斥登记（7 项只读工具 + resolve_context / prepare_followup_draft / commit_or_undo_followup）',
    preconditionsAndSteps: [
      '加载销售工作台插件，核对 serverMcpRegistry 仅登记 7 项只读工具与 3 项伙伴工具，且不包含旧名别名。',
      '卸载插件后核对全部登记项已清空，且读写链路保持互斥隔离。',
    ],
    knownPitfallsAndRedlines: [
      '严禁另起 /mcp 网关、自定义令牌表或重复注册旧工具名。',
      '授权发现必须按实时身份与策略过滤，停用或未授权角色不得可见或调用。',
    ],
  },
  'crm.copilot-mcp.mcp-readonly-tools': {
    coveredPaths: [
      'plugins/crm/src/server/mcp/readonly-tools.ts',
      'plugins/crm/src/server/mcp/mcp-policy.ts',
      'plugins/crm/src/server/mcp/register-crm-mcp.ts',
    ],
    mcpEntry: 'crm_search_leads / crm_search_accounts / crm_get_account_snapshot / crm_list_deals / crm_list_deal_blockers / crm_browse_public_pool / crm_sales_digest',
    preconditionsAndSteps: [
      '以不同区域、部门、团队与产线成员分别调用 7 项只读工具（含集团检索、360 快照、卡点与六步进度、国内公海与晨报计数），核对结果与分页游标限域一致。',
      '构造匿名、停用、跨域参数、越权 ID、明文联系方式反查及公海同步中断场景，核对 401/403/400/503 拒访与不可变审计留痕。',
    ],
    knownPitfallsAndRedlines: [
      'SQL 投影与 DTO 双层白名单脱敏（管理员同样脱敏），公海认领前剔除全部 PII 含尾号，禁止按明文手机号/邮箱反查且错误体不得回显原值。',
      '只读事务硬超时取消且不返部分结果，卡点查询仅核查不补建，晨报仅返去重计数不自动收回，审计失败必须拒绝放行。',
    ],
  },
};

function feature(domain: string, path: string, scene: string, key: string,
  title: string, behavior: string): BlueprintFeatureNode {
  const { first, second, summaries } = benchmarks[domain];
  const [firstSummary, secondSummary] = summaries[key];
  const page = path + ' · ' + scene;
  const tool = key.startsWith('mcp-');
  const drawer = title.includes('抽屉');
  const sync = key.includes('erp') || key.endsWith('sync');
  const nodeId = domain + '.' + key;
  const override = MCP_NODE_OVERRIDES[nodeId];
  const entryCoverage = {
    page,
    drawer: drawer ? title : '不适用',
    detail: scene + ' / ' + title,
    mcp: override?.mcpEntry ?? (tool ? '统一工具目录 · ' + title : '不适用'),
    sync: sync ? '上游只读同步' : '不适用',
  };
  return {
    id: nodeId, title, summary: behavior,
    status: 'planned', evidenceTier: 'L0',
    viewForm: tool ? '工具目录' : drawer ? '侧边抽屉' : scene,
    tabs: ['概览', '明细', '验证'],
    coveredPaths: override
      ? [...override.coveredPaths, 'plugins/crm/src/server/catalog.ts', 'plugins/crm/src/server/blueprint.ts']
      : ['plugins/crm/src/server/catalog.ts', 'plugins/crm/src/server/blueprint.ts'],
    entryCoverage,
    contract: {
      observableBehaviors: override?.observableBehaviors ?? [behavior],
      userEntrypoints: Object.values(entryCoverage).filter(entry => entry !== '不适用'),
      preconditionsAndSteps: override ? override.preconditionsAndSteps : [
        '准备两组归属不同的样例，以有权成员打开' + page + '，执行「' + title + '」并核对结果。',
        '切换到范围外成员，重复相同步骤并检查可见内容。',
      ],
      knownPitfallsAndRedlines: override ? override.knownPitfallsAndRedlines : [
        '「' + title + '」不得沿用上一成员的数据或权限。',
        sync ? '上游不可用时不得用空值覆盖已有记录。' : '授权失败时不得回显受限明细或改变业务状态。',
      ],
    },
    benchmarks: [
      { id: 'bm-1', ...first, summary: firstSummary },
      { id: 'bm-2', ...second, summary: secondSummary },
    ],
  };
}

const nodes: BlueprintFeatureNode[] = domains.map(([id, title, path, ...modules]) => ({
  id, title,
  children: modules.map(([moduleKey, moduleName, ...scenes]) => ({
    id: id + '.mod-' + moduleKey, title: moduleName,
    children: scenes.map(([sceneKey, sceneName, ...leaves]) => ({
      id: id + '.scene-' + sceneKey, title: sceneName,
      children: leaves.map(leaf => feature(id, path, sceneName, ...leaf)),
    })),
  })),
}));

export const CRM_BLUEPRINT_SPEC: BlueprintWorkbenchSpec = {
  id: 'crm', title: '销售工作台', gatePolicy: 'pstack-v2', nodes,
  domainNodes: nodes.map(({ id, title }) => ({ id, title })),
  domainRelations: [
    { from: 'crm.leads', to: 'crm.accounts', label: '建档' },
    { from: 'crm.accounts', to: 'crm.deals', label: '跟进' },
    { from: 'crm.deals', to: 'crm.quote-ar', label: '报价与回款' },
    { from: 'crm.pool', to: 'crm.accounts', label: '认领' },
  ],
  architecture: {
    layers: [
      { id: 'shell', name: '工作台', responsibility: '统一入口', components: ['导航', '搜索', '蓝图'] },
      { id: 'domain', name: '销售业务', responsibility: '管理销售过程', components: ['线索', '客户', '商机', '公海'] },
      { id: 'policy', name: '授权与规则', responsibility: '限制数据范围', components: ['组织归一', '产品线锁', '分派规则'] },
      { id: 'storage', name: '数据来源', responsibility: '维护数据归属', components: ['宿主身份', '本地策略', '只读台账'] },
    ],
    stateMachines: [{
      id: 'lead', objectName: '线索', states: ['待核验', '待分派', '跟进中', '已转化'],
      transitions: [
        { from: '待核验', to: '待分派', trigger: '确认主体', guard: '查重通过' },
        { from: '待分派', to: '跟进中', trigger: '确认负责人', guard: '成员在授权范围内' },
        { from: '跟进中', to: '已转化', trigger: '创建商机', guard: '版本一致且未转化' },
      ], invariants: ['同一线索只能转化一次', '转化后保留原始来源'],
    }],
    dataBoundaries: [
      { id: 'user', objectName: '用户与角色', singleSourceOfTruth: '宿主目录', readonlyConsumers: ['销售工作台'],
        contract: '实时读取成员与授权，身份不明时拒绝访问。' },
      { id: 'ledger', objectName: '交易台账', singleSourceOfTruth: '上游交易系统', readonlyConsumers: ['客户', '公海', '应收'],
        contract: '按主体隔离，只读同步，不向上游写回。' },
    ],
    permissionMatrix: {
      rows: CRM_ROLES.map(role => ({
        role: ROLE_LABELS[role], objectName: '销售记录', read: readScope[role],
        write: isReadOnlyCrmRole(role) ? '禁止' : '仅限已授权动作',
        approve: ['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead'].includes(role) ? '范围内且非本人' : '禁止',
        export: '默认禁止', personalApi: '仅查询自身角色',
      })),
      securityGuards: ['所有角色受产品线限制', '透视只读', '禁止自批', '禁止直接访问策略表'],
    },
    qualityBaselines: [
      { id: 'scope', dimension: '身份隔离', targetOrRule: '每次调用核验有效角色', fallbackOrRollback: '拒绝访问并清空结果' },
      { id: 'version', dimension: '并发一致性', targetOrRule: '更新校验版本并同事务留痕', fallbackOrRollback: '冲突回滚并重新加载' },
    ],
    adrs: [
      { id: 'identity', topic: '身份归属', decision: '复用宿主成员和角色，仅扩展业务范围', rejectedAlternatives: '独立账号和本地授权副本' },
      { id: 'navigation', topic: '蓝图入口', decision: '搜索和页头指向共享蓝图', rejectedAlternatives: '在销售侧栏增加第六项' },
    ],
  },
};
