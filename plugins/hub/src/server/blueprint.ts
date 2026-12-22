import type {
  BlueprintEntryCoverage, BlueprintFeatureNode, BlueprintVerificationEvidence, BlueprintWorkbenchSpec,
} from '@soundworkbench/workbench-kit/blueprint';

function invariant(title: string, summary: string): BlueprintVerificationEvidence {
  return { id: 'invariant', kind: 'invariant', title, summary, artifactRef: 'plugins/hub/tests/invariants.test.ts#' + title };
}

function unit(file: string, title: string, summary: string): BlueprintVerificationEvidence {
  return { id: 'unit', kind: 'unit', title, summary, artifactRef: 'plugins/hub/tests/' + file + '#' + title };
}

const access = invariant('读取范围不随未选角色扩大', '枚举当前角色、成员归属、固定角色和匿名状态，核对五项读取的结果和拒绝时的空响应。');
const projection = invariant('检索与目录投影一致', '枚举样例目录的全部子集和查询条件，逐项核对结果字段、顺序、检索上限与明细定位。');
const membership = invariant('层内结果等于目录与菜单的交集', '逐层枚举目录与子链接组合，核对无链接时的分组回退及空交集。');
const stages = invariant('阶段键必须属于目录', '交叉枚举目录和阶段集合，只有阶段键为目录子集时才允许读取。');
const privacy = invariant('受限字段不能进入目录或阶段', '在目录和阶段的各标签位置替换敏感样例，核对整批拒绝。');
const scope = unit('viewer.test.tsx', 'keeps one header and a scoped, filterable table across layer and module links',
  '已覆盖层内零匹配及明细定位，组合筛选与返回列表仍待联验。');
const draft = unit('viewer.test.tsx', 'keeps edits across views and clears the first render on %s change',
  '已覆盖切换视图、角色、账号和退出后的清理，仍待核验完整会话。');

type Feature = [
  key: string, title: string, behavior: string, steps: string, redline: string,
  evidence?: BlueprintVerificationEvidence, unitTest?: BlueprintVerificationEvidence,
];

function group(key: string, title: string, ...children: BlueprintFeatureNode[]): BlueprintFeatureNode {
  return { id: 'hub.' + key, title, children };
}

function scene(key: string, title: string, page: string, viewForm: string, source: string,
  comparison: string, features: Feature[], entries: BlueprintEntryCoverage = {}): BlueprintFeatureNode {
  const entryCoverage = { page, drawer: '不适用', detail: '不适用', mcp: '不适用', sync: '不适用', ...entries };
  return group(key, title, ...features.map(([id, name, behavior, steps, redline, evidence, unitTest]): BlueprintFeatureNode => {
    // Only a bounded invariant closes a feature here. UI checks alone leave acceptance open.
    const proven = evidence?.kind === 'invariant';
    return {
      id: 'hub.' + id, title: name, summary: behavior, viewForm, tabs: ['经营总览', '建设总览'],
      status: proven ? 'done' : evidence ? 'in_progress' : 'planned',
      evidenceTier: proven ? 'L3' : evidence ? 'L1' : 'L0',
      evidences: evidence ? (unitTest ? [evidence, unitTest] : [evidence]) : [],
      coveredPaths: ['plugins/hub/src/' + (evidence ? source : 'server/blueprint.ts')],
      entryCoverage,
      contract: {
        observableBehaviors: [behavior],
        userEntrypoints: Object.values(entryCoverage).filter(value => value !== '不适用'),
        preconditionsAndSteps: [steps],
        knownPitfallsAndRedlines: [redline],
      },
      benchmarks: [
        { id: 'bm-1', era: 'gen3', product: '业务任务视图', summary: name + '应满足「' + comparison + '」。' },
        { id: 'bm-2', era: 'gen3', product: '范围核对视图', summary: name + '的核对标准为「' + redline + '」' },
      ],
    };
  }));
}

const overview = group('overview', '经营总览',
  group('dashboard', '经营看板',
    scene('indicators', '浏览经营指标', '经营总览 · 指标区', '总览卡片', 'client/App.tsx',
      '汇总值可追溯到同一口径的明细', [
        ['cards', '查看总览卡片', '卡片列出当前范围的指标值、单位和统计周期。',
          '准备两个周期的指标，打开总览并对照当期样例。', '缺少数据时不得显示为零。'],
        ['exceptions', '定位异常指标', '异常卡片标出偏离方向，并可查看对应模块。',
          '准备正常和超出阈值的指标，从异常卡片进入明细。', '明细不得混入正常模块。'],
      ], { detail: '异常指标明细' }),
    scene('slice', '调整分析范围', '经营总览 · 筛选区', '筛选栏', 'client/components/Catalog.tsx',
      '范围变更后标题、计数和明细同步', [
        ['line', '切换产线', '仅列出可见产线，切换后重新计算总览。',
          '准备两条可见产线和一条受限产线，依次选择可见项。', '不可沿用上一产线的数值。'],
        ['dimension', '切换统计维度', '按分组或模块重新汇总当前范围。',
          '准备同组的两个模块，在分组与模块维度之间切换。', '维度切换不得重复累计同一模块。'],
        ['status', '按经营状态筛选', '按正常或异常缩小结果，清除后恢复原范围。',
          '在同一产线准备两种状态，选择异常后清除。', '清除状态条件应保留产线选择。'],
      ])),
  group('directory', '经营目录',
    scene('lookup', '查找业务模块', '经营总览 · 经营模块', '目录表格', 'shared/directory.ts',
      '同一关键词在列表与全局搜索中采用一致口径', [
        ['labels', '读取模块目录', '按目录顺序返回模块标识、名称和分组。',
          '以获准角色分别读取空目录和多分组目录，逐项核对字段。', '目录响应不得携带成员资料。', projection],
        ['query', '匹配模块或分组', '按标识、名称或分组匹配，忽略首尾空格、大小写和全半角差异。',
          '准备跨组模块，使用全角字母、分组名称及不存在的词查询。', '无匹配的搜索不得返回全部目录。', projection,
          unit('catalog.test.ts', 'normalizes catalog search and rejects duplicate ids', '验证分组归一化与标识唯一性。')],
        ['filters', '组合筛选与清除', '关键词、分组和草稿条件取交集，清除后还原列表。',
          '在两个分组分别添加草稿，组合三个条件后清除筛选。', '切到明细时旧条件不得遮挡目标。', scope],
      ]),
    scene('recovery', '处理读取异常', '经营总览 · 加载提示', '状态提示', 'client/lib/read-recovery.ts',
      '按错误原因给出可执行的恢复操作', [
        ['retry', '恢复失败的读取', '请求取消后可重新加载，连接失败给出重试入口。',
          '以获准身份依次模拟取消、断连和恢复，核对提示与最终目录。', '取消请求不得显示原始错误。',
          unit('viewer.test.tsx', 'keeps cancellation quiet, localizes a network failure and allows recovery',
            '已验证取消、失败及重试，后台恢复与手动刷新交错仍待核验。')],
        ['mask', '阻止敏感响应缓存', '发现个人字段时拒收该批数据，避免缓存和展示。',
          '为目录与进度分别注入受限字段，检查缓存和可见行。', '不得先展示后清除受限信息。',
          unit('viewer.test.tsx', 'rejects personal fields before caching or rendering the response',
            '已验证目录预取拒收，阶段响应仍待联验。')],
      ])));

const build = group('build', '建设总览',
  group('progress', '建设阶段',
    scene('tracking', '核对建设进度', '建设总览 · 建设进度', '进度表格', 'server/actions.ts',
      '每个阶段都有唯一的模块归属', [
        ['stage', '按模块读取阶段', '按模块标识返回阶段，允许部分模块尚未设置。',
          '为部分目录项配置阶段，核对建设读取结果中的标识与阶段。', '不得将缺失阶段推断为已完成。', stages],
        ['unknown', '拦截孤立阶段', '阶段指向目录外模块时拒绝加载整份配置。',
          '在有效配置中加入未知标识，重新加载并检查结果。', '不得丢弃异常键后继续提供部分结果。', stages],
        ['rollup', '汇总四层架构进度', '按核心护城河、主流程、能力中台和底座分别统计阶段分布。',
          '为四层准备已设和未设阶段的模块，逐层比对汇总和明细。', '未设置阶段的模块必须单独计数。'],
      ]),
    scene('inspection', '追踪建设事项', '建设总览 · 模块行', '详情抽屉', 'client/components/Catalog.tsx',
      '查看详情后可回到原筛选位置', [
        ['drawer', '展开建设详情抽屉', '展示选中模块的所属层、当前阶段与阶段说明。',
          '连续打开两个不同阶段的模块，再关闭抽屉。', '切换时不得显示前一模块的说明。'],
        ['history', '追溯阶段变更', '按发生时间展示阶段变更和依据。',
          '选择有两次变更记录的模块，对照时间及最新阶段。', '无记录时不得生成虚构的历史阶段。'],
      ], { drawer: '建设详情', detail: '阶段记录' })),
  group('layers', '分层建设追踪',
    ...['核心护城河', '主流程', '能力中台', '底座'].map((layer, index) => {
      const key = ['core', 'process', 'platform', 'foundation'][index];
      return scene('layer-' + key, layer, layer + ' · 分层目录', '分层表格', 'client/presentation.ts',
        '菜单指定的模块优先于同名分组', [
          [key + '-scope', '定位' + layer + '模块', '列出' + layer + '子链接对应的模块，未指定模块时按同名分组取数。',
            '配置' + layer + '菜单，分别使用跨组子链接、空链接和无匹配链接打开目录。', '空交集不得退回全量目录。', membership],
          [key + '-stage', '追踪' + layer + '建设阶段', '在' + layer + '目录内对照各模块的阶段和待建设项。',
            '为' + layer + '和其他层各设置两个不同阶段，切换层并核对可见行。', '阶段统计不得跨层混算。'],
        ]);
    })));

const governance = group('governance', '治理台账',
  group('ledgers', '归口管理',
    scene('rules', '核对制度与流程', '治理台账 · 制度流程台账', '制度流程台账', 'client/components/Catalog.tsx',
      '制度和执行流程可相互追溯', [
        ['policy', '查看有效制度', '列出制度名称、适用范围和生效版本。',
          '准备同一制度的新旧版本，检索当前有效项。', '已失效版本不得标为现行。'],
        ['flow', '查找配套流程', '从制度条目定位关联流程及其适用环节。',
          '准备有关联和无关联的制度，分别展开流程明细。', '无关联时不得跳到其他制度的流程。'],
      ], { detail: '配套流程明细' }),
    scene('systems', '核对系统职责', '治理台账 · 系统归口清单', '归口清单', 'client/components/Catalog.tsx',
      '系统、归口部门和业务范围可交叉核对', [
        ['ownership', '查询系统归口', '按系统列示归口部门及职责范围。',
          '准备同名但标识不同的系统，按部门筛选并查看归属。', '禁止用个人联系方式代替部门。'],
        ['unassigned', '识别待归口系统', '对缺少归属的系统单列待确认状态。',
          '准备有归属和无归属的条目，筛选待确认系统。', '不得根据相似名称自动指定归口。'],
      ])),
  group('ledger-tools', '台账查阅',
    scene('locate', '检索与跳转', '治理台账 · 模块列表', '模块明细', 'client/presentation.ts',
      '从检索结果直接定位同一标识的条目', [
        ['ledger-scope', '限定治理模块', '优先按治理菜单关联标识取数，无模块链接时仅显示治理分组。',
          '为治理菜单配置跨分组链接，移除链接后再次核对列表。', '无关分组不得扩大结果范围。', membership],
        ['ledger-find', '检索台账并返回列表', '从层内检索进入模块明细，可通过查看全部回到所属列表。',
          '在台账中搜索无匹配词，再从子菜单进入目标，选择查看全部。', '上一轮筛选不得导致明细空白。', scope],
      ], { detail: '治理台账 · 模块明细' }),
    scene('notes', '记录核对意见', '治理台账 · 模块备注', '备注抽屉', 'client/components/Catalog.tsx',
      '草稿仅在同一登录期间共享', [
        ['notes-edit', '续写备注草稿', '同一成员切换视图后可以继续编辑原模块备注。',
          '记录一条样例意见，切换视图后重新打开该模块，再刷新页面。', '草稿不得持久化到本地存储。', draft],
        ['notes-discard', '确认丢弃草稿', '取消保留原文，确认后各视图同步移除该条备注。',
          '为两个模块添加备注，对其中一条先取消再确认丢弃。', '其他模块的草稿不得被删除。',
          unit('viewer.test.tsx', 'shares individual note edits and never restores deleted text from another block',
            '已验证跨视图删除同步，确认与取消分支仍待核验。')],
      ], { drawer: '备注草稿', detail: '嵌入视图 · 备注对话框' })));

const security = group('security', '权限与安全',
  group('authorization', '访问控制',
    scene('roles', '核对读取资格', '经营工作台 · 全部读取入口', '会话校验', 'server/actions.ts',
      '入口可见性和服务端读取范围保持一致', [
        ['management', '校验管理层角色', '已识别的管理员与获准业务角色可读取目录、阶段和外壳摘要。',
          '分别以管理角色和只读角色请求五项读取，核对返回范围。', '读取资格不附带修改权限。', access,
          unit('catalog.test.ts', 'restricts host ACL access to the same five reads and active roles', '宿主校验与读取动作使用相同条件。')],
        ['anonymous', '拦截匿名读取', '身份缺失或标识无效时要求登录，清空响应。',
          '在没有有效成员标识时使用管理角色发起读取。', '仅有角色名不能替代成员身份。', access],
        ['denied', '拦截无权成员', '当前角色未获准或不属于已知成员角色时拒绝读取。',
          '以当前普通角色读取，再选择未获分配的管理角色重试。', '其他已分配角色不可为当前选择补权。', access],
        ['pinned', '限制固定角色范围', '固定角色优先于页面选择，缺失必要授权时拒绝读取。',
          '固定普通角色并切换到管理视图，核对五项读取结果。', '不得借助合并角色扩大固定范围。', access],
      ]),
    scene('isolation', '切换身份', '外壳 · 退出与切换角色', '会话状态', 'client/lib/viewer.ts',
      '身份变更后旧请求与旧草稿立即失效', [
        ['retire', '隔离前一会话内容', '切换账号或角色后清除原有目录、进度、筛选和备注。',
          '录入草稿后切换身份，检查首屏，再让旧请求返回。', '旧请求不得恢复任何旧内容。', draft],
      ])),
  group('output', '数据与外壳集成',
    scene('minimize', '敏感字段脱敏', '经营工作台 · 目录与阶段读取', '只读数据校验', 'server/actions.ts',
      '从输入到输出只保留必要业务信息', [
        ['reject', '拒收敏感标签', '目录或阶段出现受限字段或联系方式时终止装载。',
          '在合法样例的名称、分组和阶段中分别加入受限内容并装载。', '不得截断后继续发布不安全的标签。', privacy],
        ['alias', '隐藏会话个人信息', '获准读取的成员统一显示为通用称谓。',
          '以不同身份和角色读取会话，比较返回字段。', '响应不得包含成员真实名称和标识。', access],
      ]),
    scene('search', '外壳检索集成', '外壳 · 全局搜索', '检索结果列表', 'server/actions.ts',
      '命中条目可按唯一标识直接打开', [
        ['search-result', '返回精简检索结果', '最多返回三十条匹配项，只包含标识、名称、分组与站内链接。',
          '准备超过三十条同组模块，按组查询并核对字段与数量。', '返回结果不得含有草稿或个人资料。', projection],
        ['deep-link', '生成模块跳转链接', '每个结果携带可还原原模块标识的经营总览链接。',
          '按分组查询同名模块，分别解析结果链接并比对选中标识。', '不得仅按名称确定跳转目标。', projection],
        ['late-search', '丢弃过期搜索结果', '用户变化或后续查询替换请求时，旧结果不能回填。',
          '连续发起两次查询并切换成员，最后返回首个请求。', '不得将前一成员的结果交给新会话。',
          unit('read-ownership.test.tsx', 'drops stale %s results before the local user notification',
            '已验证切换身份作废搜索，连续搜索乱序回填仍待联验。')],
      ], { detail: '经营总览 · 模块明细' })));

const nodes = [overview, build, governance, security];
const readonly = { write: '禁止', approve: '禁止', export: '禁止', personalApi: '无独立入口' };

export const HUB_BLUEPRINT_SPEC: BlueprintWorkbenchSpec & { version: string } = {
  id: 'hub', title: '经营工作台', version: 'v1.0', gatePolicy: 'pstack-v2', nodes,
  domainNodes: nodes.map(({ id, title }) => ({ id, title })),
  domainRelations: [
    { from: overview.id, to: build.id, label: '按模块核对进度' },
    { from: overview.id, to: governance.id, label: '查阅归口与制度' },
    ...[overview, build, governance].map(({ id }) => ({ from: security.id, to: id, label: '校验读取范围' })),
  ],
  architecture: {
    layers: [
      { id: 'shell', name: '统一入口', responsibility: '发布获准菜单和检索入口', components: ['侧栏', '全局搜索', '系统蓝图'] },
      { id: 'views', name: '业务视图', responsibility: '按当前范围展示模块与进度', components: ['经营总览', '建设总览', '分层目录'] },
      { id: 'read', name: '读取服务', responsibility: '校验角色并限制输出字段', components: ['会话', '目录', '阶段', '待办摘要', '搜索'] },
      { id: 'source', name: '数据来源', responsibility: '区分宿主身份、只读配置与临时数据', components: ['宿主成员', '模块配置', '会话草稿'] },
    ],
    stateMachines: [{
      id: 'read', objectName: '模块读取', states: ['加载中', '可展示', '等待重试', '失败', '已取消', '无权', '待登录'],
      transitions: [
        { from: '加载中', to: '可展示', trigger: '收到有效响应', guard: '请求仍属于当前身份和页面' },
        { from: '加载中', to: '等待重试', trigger: '临时故障', guard: '非手动刷新且仍有重试次数' },
        { from: '等待重试', to: '加载中', trigger: '等待结束', guard: '会话仍有效' },
        { from: '加载中', to: '失败', trigger: '不可恢复或重试耗尽', guard: '当前请求有效' },
        { from: '加载中', to: '已取消', trigger: '首次读取取消', guard: '尚无可展示数据' },
        { from: '加载中', to: '无权', trigger: '访问被拒', guard: '身份已识别' },
        { from: '加载中', to: '待登录', trigger: '身份失效', guard: '服务端要求登录' },
        { from: '失败', to: '加载中', trigger: '手动重试', guard: '当前页面有效' },
        { from: '已取消', to: '加载中', trigger: '重新加载', guard: '当前页面有效' },
        { from: '可展示', to: '加载中', trigger: '刷新', guard: '身份未变' },
      ], invariants: ['旧响应不得覆盖新身份的数据', '无权时停止重试', '手动刷新不自动重放'],
    }],
    dataBoundaries: [
      { id: 'identity', objectName: '身份与角色', singleSourceOfTruth: '宿主会话', readonlyConsumers: ['读取服务', '外壳'],
        contract: '以当前有效角色和已知成员归属为准，不信任请求自报的角色。' },
      { id: 'catalog', objectName: '模块目录', singleSourceOfTruth: '只读目录配置', readonlyConsumers: ['经营总览', '治理台账', '全局搜索'],
        contract: '按唯一模块标识关联，只接收标识、名称和分组。' },
      { id: 'progress', objectName: '建设阶段', singleSourceOfTruth: '只读阶段配置', readonlyConsumers: ['建设总览'],
        contract: '阶段仅引用已知模块，未提供时显示未设置。' },
      { id: 'draft', objectName: '备注与筛选', singleSourceOfTruth: '当前成员会话内存', readonlyConsumers: ['同身份下的其他视图'],
        contract: '仅在会话内编辑，不写入业务目录或浏览器持久存储。' },
    ],
    permissionMatrix: {
      rows: [
        { role: '管理员', objectName: '经营目录与进度', read: '有效管理角色可读', ...readonly },
        { role: '获准业务成员', objectName: '经营目录与进度', read: '获准角色可读', ...readonly },
        { role: '未获准成员', objectName: '全部读取', read: '拒绝', ...readonly },
        { role: '匿名访问者', objectName: '全部读取', read: '须先登录', ...readonly },
      ],
      securityGuards: ['宿主与动作逐次校验', '固定角色优先', '拒绝时清空响应', '不收集个人信息'],
    },
    qualityBaselines: [
      { id: 'integrity', dimension: '配置完整性', targetOrRule: '模块标识唯一，阶段归属有效', fallbackOrRollback: '停止装载并修正配置' },
      { id: 'privacy', dimension: '字段最小化', targetOrRule: '拒收受限字段', fallbackOrRollback: '中止读取并阻止缓存' },
      { id: 'recovery', dimension: '可恢复性', targetOrRule: '临时故障最多自动重试三次', fallbackOrRollback: '提示手动重试' },
      { id: 'ownership', dimension: '会话隔离', targetOrRule: '仅当前身份可见', fallbackOrRollback: '取消旧请求并清除旧草稿' },
    ],
    adrs: [
      { id: 'menu', topic: '分层目录', decision: '按宿主菜单提供的链接或同名分组确定范围', rejectedAlternatives: '固化组织专属路由' },
      { id: 'notes', topic: '备注归属', decision: '按会话保存临时草稿', rejectedAlternatives: '将草稿回写只读目录' },
    ],
    trimmed: ['不维护独立账号', '不提供业务数据写回、审批或导出'],
  },
};
