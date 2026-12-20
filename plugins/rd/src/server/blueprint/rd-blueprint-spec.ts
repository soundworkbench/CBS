import type { BlueprintArchitectureSpec, BlueprintFeatureNode } from '@soundworkbench/workbench-kit/blueprint';
import type { RegisteredBlueprint } from '../../../../workbench-shell/src/shared/server-registry';

function feature(
  id: string, title: string, viewForm: string, tabs: string[],
  action: string, behavior: string, steps: string, redline: string, test: string,
): BlueprintFeatureNode {
  return {
    id, title, viewForm, tabs,
    children: [{
      id: id + '-check', title: action, viewForm, tabs: [...tabs], status: 'done',
      contract: {
        observableBehaviors: [behavior],
        userEntrypoints: [title],
        preconditionsAndSteps: [steps],
        knownPitfallsAndRedlines: [redline],
      },
      evidences: [{
        id: id + '-unit', kind: 'unit', title: action + '单测',
        summary: behavior, artifactRef: test,
      }],
    }],
  };
}

function domain(id: string, title: string, children: BlueprintFeatureNode[]): BlueprintFeatureNode {
  return { id, title, viewForm: '分组导航', tabs: [], children };
}

function architecture(): BlueprintArchitectureSpec {
  return {
    layers: [
      { id: 'shell', name: '共享外壳', responsibility: '根据当前身份组织入口', components: ['工作台切换', '侧栏', '个人菜单'] },
      { id: 'view', name: '业务视图', responsibility: '呈现当前项目和产品的状态', components: ['看板', '台账', '详情抽屉'] },
      { id: 'service', name: '领域服务', responsibility: '校验操作权限和状态转换', components: ['项目范围', '评审规则', '变更控制'] },
      { id: 'storage', name: '数据存储', responsibility: '保存业务记录与审计轨迹', components: ['宿主集合', '事务', '版本快照'] },
    ],
    stateMachines: [{
      id: 'change-review', objectName: '工程变更单', description: '从提交到评审决议',
      states: ['草稿', '评审中', '已驳回', '待推 SAP'],
      transitions: [
        { from: '草稿', to: '评审中', trigger: '提交', guard: '当前状态允许提交' },
        { from: '评审中', to: '已驳回', trigger: '驳回', guard: '具有评审权限' },
        { from: '评审中', to: '待推 SAP', trigger: '批准', guard: '审批人与发起人分离' },
      ],
      invariants: ['禁止跳过评审直接批准', '批准不代表上游已生效'],
    }],
    dataBoundaries: [
      { id: 'membership', objectName: '成员角色', singleSourceOfTruth: '宿主角色关系', readonlyConsumers: ['共享外壳', '访问控制'],
        contract: '按请求核对已授角色，目录异常时拒绝提权。' },
      { id: 'materials', objectName: '物料主数据', singleSourceOfTruth: '上游物料主档', readonlyConsumers: ['物料器件', '工程BOM'],
        contract: '通过物料编码关联同步副本，查询不得回写主档。' },
    ],
    permissionMatrix: {
      rows: [
        { role: '项目只读成员', objectName: '研发任务', read: '限可见项目', write: '禁止', approve: '禁止', export: '另行校验', personalApi: '限本人可读范围' },
        { role: '预研负责人', objectName: '预研文档', read: '需匹配负责人身份', write: '仅授权动作', approve: '无审批入口', export: '下载时复核身份', personalApi: '逐次核验负责人' },
        { role: '变更审批人', objectName: '工程变更单', read: '按业务授权', write: '限评审动作', approve: '禁止自批', export: '另行校验', personalApi: '不开放审批' },
      ],
      securityGuards: ['菜单可见性不能替代接口鉴权', '切换身份时丢弃旧请求结果', '公开规格仅引用合成用例'],
    },
    qualityBaselines: [
      { id: 'identity', dimension: '身份隔离', targetOrRule: '每次引导独立判定负责人', fallbackOrRollback: '身份不可核实时返回静态菜单' },
      { id: 'updates', dimension: '并发写入', targetOrRule: '更新前核对锁版本', fallbackOrRollback: '冲突时拒绝覆盖，刷新后重新核对' },
      { id: 'evidence', dimension: '验收证据', targetOrRule: '原子功能具备四段契约和可定位用例', fallbackOrRollback: '证据不全时撤销闭环标记' },
    ],
    adrs: [
      { id: 'navigation', topic: '预研入口', decision: '服务端按请求追加规划子项', rejectedAlternatives: '改写全局菜单或按管理员角色放行' },
      { id: 'blueprint', topic: '蓝图入口', decision: '共享外壳统一发现和展示蓝图', rejectedAlternatives: '在工作台设置中重复注册' },
    ],
    trimmed: ['不展示真实账号或业务样本', '不将单元测试当作上线验收'],
  };
}

export function buildRdBlueprintSpec(): RegisteredBlueprint {
  const nodes = [
    domain('biz', '经营增长', [
      feature('biz-overview', '经营总览', '指标看板', ['经营指标', '数据缺口'],
        '切换角色后隐藏财务指标', '工程角色看到研发交付指标，原财务数值消失。',
        '先以经营角色加载指标，再切换为工程角色并检查卡片。', '不可保留前一角色的金额。', 'client-product-cockpit.test.tsx'),
      feature('biz-products', '产品目录', '产品树与清单', ['产品树', '列表', '生命周期'],
        '确认候选产品转正依据', '转正时要求明确权威来源。',
        '打开候选产品，先留空来源尝试转正，再补齐依据。', '候选记录不得自动成为正式产品。', 'client-product-hub.test.tsx'),
      feature('biz-growth', '上市增长', '上市计划看板', ['上市计划'],
        '拦截未就绪的发布', '存在阻断项时计划不能进入正式发布状态。',
        '准备有阻断项的进行中计划，提交发布并复查状态。', '不得仅凭综合就绪分跳过阻断项。', 'server-gtm-launch.test.ts'),
    ]),
    domain('plan', '产品规划', [
      feature('insights', '机会洞察', '建议清单', ['行动建议', '创意需求'],
        '采纳建议生成需求', '连续点击采纳只发起一次转换。',
        '用可写成员打开待采纳建议，连续触发两次并核对请求数。', '只读角色不得提交采纳。', 'client-wave2b-ipd8.test.tsx'),
      feature('plan-portfolio', '投资组合', '组合矩阵', ['组合分析'],
        '限制组合财务查询', '未获财务授权的工程角色不发起财务查询。',
        '用工程角色进入组合矩阵，检查接口调用记录。', '不得先取数再隐藏金额。', 'client-product-hub.test.tsx'),
      feature('plan-roadmap', '产品路标', '版本时间线', ['版本', '依赖'],
        '追踪产品线版本', '路标列出产品线版本时间线与依赖区域。',
        '加载含版本的产品线，在时间线上核对版本及依赖。', '版本须归属正确的产品线。', 'client-product-hub.test.tsx'),
      feature('plan-business-case', '商业论证', '论证台账', ['论证清单'],
        '标识未接入数据', '缺失的经营数据标为未接入。',
        '用经营角色打开数据不全的论证，检查缺失字段。', '缺失值不能当成零。', 'client-product-hub.test.tsx'),
      feature('plan-pre-research', '技术预研', '专题与文档', ['专题', '文档'],
        '按负责人身份显示入口', '只有命中负责人身份时，规划组末尾才出现技术预研。',
        '分别以负责人和普通管理员加载菜单，再模拟目录查询失败。', '角色标签不能授予负责人身份。', 'server-wiring-v2272.test.ts'),
    ]),
    domain('dev', '研发项目', [
      feature('projects', '项目清单', '项目看板', ['清单', '看板'],
        '限定可见项目', '明确的成员清单替代旧快照中的成员关系。',
        '以旧成员查询项目，再以不含该成员的新名单复查。', '不得沿用已被替换的成员资格。', 'server-project-scope.test.ts'),
      feature('tasks', '研发任务', '任务树', ['任务清单'],
        '校验父任务范围', '保存时拒绝跨项目父子关系。',
        '在两个项目各建任务，将另一项目任务指定为父项并保存。', '更换所属项目也要复核父项。', 'server-ipd-ops.test.ts'),
      feature('risks', '项目风险', '风险台账', ['风险清单'],
        '查看风险缓解措施', '风险清单按级别和状态筛选并展示缓解措施。',
        '准备不同级别的风险，按级别和状态筛选并核对措施。', '同步只读字段不得被改写。', 'client-wave2b-ipd8.test.tsx'),
      feature('issues', '问题缺陷', '缺陷台账', ['问题清单'],
        '校验严重缺陷根因', '最高两档严重度的缺陷缺少根因时无法关闭。',
        '尝试关闭未填根因的严重缺陷，补齐根因后重试。', '失败不能推进状态。', 'server-ipd-ops.test.ts'),
      feature('tests', '测试验证', '执行与覆盖报表', ['测试计划', '用例库', '覆盖报告'],
        '统计验证通过率', '失败的执行记录计入通过率分母。',
        '在同一计划中准备成功与失败记录，检查汇总分母。', '不能把失败记录从统计中剔除。', 'client-test-mgmt.test.tsx'),
      feature('reviews', '阶段评审', '评审节点', ['评审结论'],
        '核验技术评审人', '非授权审批人不能推进技术评审。',
        '以未指派的管理员尝试审批，再以指定评审人核验。', '管理员不得绕过职责分离。', 'server-ipd-engine-tr-gate.test.ts'),
      feature('schedule', '人员排期', '负荷矩阵', ['人员负荷'],
        '识别超载单元格', '负荷超过百分之一百零五才计入超载。',
        '比较负荷为百分之一百零五和略高于阈值的排期。', '判断前不得先取整。', 'server-capacity-baseline.test.ts'),
      feature('timesheet', '研发工时', '周填报表', ['日常填报', '月度汇总'],
        '限制同日累计工时', '同一成员单日并发提交后总时长不超过二十四小时。',
        '对同一天并发提交两笔合计超限的工时并查询总数。', '不得分别通过校验后一起超限写入。', 'server-ipd-ops.test.ts'),
    ]),
    domain('eng', '工程数据', [
      feature('plm-parts', '物料器件', '筛选台账', ['物料清单'],
        '组合筛选物料', '多种物料类型与清洗状态同时生效，筛选后回到首页。',
        '翻到下一页，选择多个类型和清洗状态，核对查询条件。', '新增条件不得清掉已有类型。', 'client-plm-context.test.tsx'),
      feature('plm-bom', '工程BOM', '层级树', ['结构', '差异'],
        '切换物料清单', '加载另一清单时隐藏旧数据并停用操作。',
        '切换到另一清单并模拟加载失败，再原地重试。', '响应标识不匹配时不得启用操作。', 'client-plm-context.test.tsx'),
      feature('plm-cad', '受控图档', '文件台账', ['文件清单'],
        '筛除受限文件信息', '个人接口仅返回允许查看的文件摘要。',
        '准备普通与保密文件，通过个人接口列出文件并检查字段。', '不得暴露存储定位信息和下载地址。', 'server-mcp-coverage-guard.test.ts'),
      feature('plm-ecn', '工程变更', '变更单', ['变更评审'],
        '阻止变更自批', '变更发起人无法批准自己的变更单。',
        '以发起人身份对评审中的变更单执行批准。', '生产环境禁止以例外理由自批。', 'server-state-machines.test.ts'),
      feature('eng-prototypes', '样机试制', '批次趋势图', ['试制良率', '失效分析', '实验室验证'],
        '核算试制良率', '按批次计算首次通过率并拒绝通过数超过试制数。',
        '先录入有效数量，核对良率，再提交超量通过数。', '无效批次不得参与趋势统计。', 'server-doc-rma-pilot.test.ts'),
      feature('eng-certs', '合规认证', '认证台账', ['认证二供', '防爆禁替', '系统边界'],
        '预检认证导入', '预检有错误时阻止正式导入。',
        '上传含错误行的样例，修正后重新预检并提交。', '不得跳过预检直接写入。', 'client-wave2-ops.test.tsx'),
      feature('eng-reuse', '平台复用', '复用货架', ['平台货架', '复用评分', '技术成熟度'],
        '校验成熟度证据', '缺少证据时不能直接提升到高成熟度。',
        '选择低成熟度组件，留空证据并尝试升至最高级。', '目标成熟度不能代替实际证据。', 'server-cbb-trl-score.test.ts'),
    ]),
    domain('platform', '平台底座', [
      feature('access', '成员权限', '授权清单', ['成员权限'],
        '及时执行撤权', '新请求重新核对成员角色。',
        '用已授权成员请求数据，撤销角色后再次访问。', '禁止跨请求复用旧授权。', 'server-role-cache.test.ts'),
      feature('admin', '产品台配置', '配置表单', ['配置中心', '审计日志'],
        '恢复历史配置', '恢复操作创建带审计记录的新版本。',
        '修改一项配置并保存，再恢复修改前版本，检查版本和审计记录。', '禁止覆盖历史快照。', 'server-admin-config.test.ts'),
      feature('blueprint', '系统蓝图', '共享蓝图页', ['总览', '功能地图', '架构'],
        '迁移旧蓝图入口', '外壳内访问旧入口时替换为共享蓝图路由。',
        '在共享外壳打开旧书签，确认路由替换且无重复菜单。', '独立页面保留本地蓝图。', 'client-shell-ux.test.tsx'),
    ]),
  ];
  return {
    id: 'plm', title: '产品工作台系统蓝图', version: 'v6.0', updatedAt: '2026-12-21',
    subtitle: '验收证据指向仓库单元测试，现网验收另行记录。',
    domainNodes: nodes.map(({ id, title }) => ({ id, title })),
    domainRelations: [
      { from: 'biz', to: 'plan', label: '反馈机会' },
      { from: 'plan', to: 'dev', label: '明确需求' },
      { from: 'dev', to: 'eng', label: '交付设计' },
      { from: 'platform', to: 'dev', label: '限定访问范围' },
    ],
    nodes, architecture: architecture(),
  };
}
