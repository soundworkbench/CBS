import type { BlueprintFeatureNode, BlueprintWorkbenchSpec } from '@soundworkbench/workbench-kit/blueprint';

type Feature = [
  key: string, title: string, behavior: string, steps: string, redline: string,
  options?: { planned?: boolean; mcp?: string; sync?: string; service?: string },
];

interface Scene {
  key: string;
  title: string;
  viewForm: string;
  tabs: string[];
  drawer?: string;
  source: string;
  benchmarks: [product: string, summary: string][];
  features: Feature[];
}

function moduleNode(key: string, title: string, scenes: Scene[]): BlueprintFeatureNode {
  const id = 'platform.' + key;
  return {
    id, title,
    children: scenes.map(scene => ({
      id: id + '.' + scene.key, title: scene.title,
      children: scene.features.map(([feature, name, behavior, steps, redline, options]): BlueprintFeatureNode => {
        const leafId = id + '.' + scene.key + '.' + feature;
        const entryCoverage = {
          page: options?.service ? '不适用' : title,
          drawer: scene.drawer ?? '不适用',
          detail: options?.service ?? scene.title + ' / ' + name,
          mcp: options?.mcp ?? '不适用',
          sync: options?.sync ?? '不适用',
        };
        return {
          id: leafId, title: name, summary: behavior,
          status: options?.planned ? 'planned' : 'in_progress', evidenceTier: 'L0',
          viewForm: scene.viewForm, tabs: scene.tabs, entryCoverage,
          coveredPaths: ['plugins/ontology-core/src/' + scene.source],
          contract: {
            observableBehaviors: [behavior],
            userEntrypoints: Object.values(entryCoverage).filter(entry => entry !== '不适用'),
            preconditionsAndSteps: [steps],
            knownPitfallsAndRedlines: [redline],
          },
          benchmarks: scene.benchmarks.map(([product, summary], index) => ({
            id: leafId + '.bm-' + (index + 1), era: 'gen3', product, summary: '「' + name + '」' + summary,
          })),
        };
      }),
    })),
  };
}

const nodes: BlueprintFeatureNode[] = [
  {
    id: 'platform.identity', title: '主数据管理',
    children: [
      moduleNode('entities', '实体目录', [
        {
          key: 'browse', title: '型号定位', viewForm: '多视图目录', tabs: ['总览', '列表', '图谱'],
          source: 'client/Entities.tsx',
          benchmarks: [['分面目录', '按类型与产线逐层收窄范围。'], ['数据透视表', '支持从汇总数量下钻到对应明细。']],
          features: [
            ['models', '浏览产品型号主实体', '列表展示当前型号的标准码、名称、产线和状态。',
              '准备现行和过期两个版本，筛选产品型号，核对列表与总数。', '历史版本不得重复计入当前数量。'],
            ['filter', '多维检索', '名称或标准码与类型、产线、状态共同限定结果。',
              '准备同名不同产线的实体，输入名称并逐项选择筛选条件，翻页核对。', '分页不得丢失条件或把本页条数当作总数。'],
            ['matrix', '总览下钻', '从总览单元格进入对应范围的清单。',
              '选取非空单元格，转入列表后核对类型与产线。', '局部样本不得标作全量统计。'],
          ],
        },
        {
          key: 'inspect', title: '实体全景', viewForm: '侧边抽屉', tabs: ['基础属性', '上下游关系', '映射台账', '审计'],
          drawer: '实体目录 · 实体全景', source: 'client/Entities.tsx',
          benchmarks: [['主数据卡片', '保留列表定位并按实体标识查看详情。'], ['关系浏览器', '以当前版本为中心追踪关联对象。']],
          features: [
            ['attributes', '属性视图', '抽屉区分业务有效期与系统记录期。',
              '在第二页打开一个有修订的型号，核对两组时间并关闭抽屉。', '不得互换时间含义或重置列表位置。', { mcp: 'ontology_get_entity_360' }],
            ['graph', '关系图谱抽屉', '展示上下游方向及相邻实体，支持沿关系查看详情。',
              '准备一对有向关系，从图谱选择终点，沿上游关系返回起点。', '不得按行序拼接关系或混入其他实体的映射。', { mcp: 'ontology_get_entity_360' }],
          ],
        },
      ]),
      moduleNode('crosswalk', '映射台账', [
        {
          key: 'trace', title: '跨系统身份核对', viewForm: '台账与详情栏', tabs: ['来源', '身份'],
          drawer: '身份详情', source: 'client/OntologyWorkbenchApp.tsx',
          benchmarks: [['统一标识目录', '按来源隔离相同的原生编号。'], ['数据血缘视图', '能从主实体回溯外部记录。']],
          features: [
            ['urn', 'URN 跨系统主键映射', '按完整 URN 查到对应主实体及主记录或别名标记。',
              '准备同一原生编号的两个来源，分别输入对应 URN 并打开详情。', '不得只按编号后缀命中其他来源。'],
            ['origin', '来源追踪', '按主实体查看各来源的原生编号。',
              '从实体全景进入映射台账，逐条比对来源与原生编号。', '别名不得被标记为主记录。', { mcp: 'ontology_get_entity_360' }],
            ['sku', 'SKU 关联查询', '按来源和 SKU 查找当前关联型号与历史版本。',
              '准备同一 SKU 的两次关联，按来源检索并核对生效区间。', '过期关联不得作为当前型号返回。', { planned: true }],
          ],
        },
        {
          key: 'sync', title: '来源接入', viewForm: '服务端动作', tabs: ['批次', '变更'],
          source: 'server/service.ts',
          benchmarks: [['版本台账', '保留业务标识和历次变更。'], ['增量同步服务', '重复输入不产生重复的有效记录。']],
          features: [
            ['link', '登记 SKU 关联', '更新关联时保留逻辑标识并关闭旧版本。',
              '以治理角色将同一来源的 SKU 改关联到另一个有效型号，核对版本。', '同一来源与 SKU 不得同时有两个当前版本。', { service: 'registerSkuLink' }],
            ['ingest', '同步来源快照', '重复导入同一批次后实体、映射与关系数量保持稳定。',
              '用集成角色两次导入相同样本，比较两次批次结果和台账。', '不得回写来源系统或覆盖归属冲突的实体。', { service: 'ingestBatch', sync: '上游只读批次' }],
          ],
        },
      ]),
    ],
  },
  {
    id: 'platform.reconciliation', title: '身份核对',
    children: [
      moduleNode('conflicts', '冲突审批', [
        {
          key: 'queue', title: '实体冲突队列', viewForm: '审批列表', tabs: ['证据', '审计'],
          source: 'client/OntologyWorkbenchApp.tsx',
          benchmarks: [['任务收件箱', '按处理状态区分待办与历史记录。'], ['协作队列', '明确当前页与全部待办的统计范围。']],
          features: [
            ['filter', '筛选冲突队列', '按状态和冲突类型筛选，并在当前页定位候选编号。',
              '准备两个类型的冲突，选定状态和类型，再检索候选编号。', '本页搜索不得显示为全库搜索。'],
            ['assign', '确认并分派', '新冲突经确认后进入指定审核角色的队列。',
              '以治理角色确认一条新冲突，选择审核角色并提交，再查看状态。', '人工提交的普通冲突不得跳过分派直接裁决。'],
            ['pending', '待办计数联动', '待办合计覆盖新建、已确认和已分派三种状态。',
              '准备跨页待办，裁决其中一项后刷新，核对总数减少一项。', '宿主已提供的计数不得重复累加。'],
          ],
        },
        {
          key: 'decide', title: '候选裁决', viewForm: '审批详情栏', tabs: ['证据', '审计'],
          drawer: '冲突详情', source: 'server/service.ts',
          benchmarks: [['证据对照台', '以提交时的证据版本约束决策。'], ['事务审批流', '决策、业务变更与审计保持一致。']],
          features: [
            ['compare', '比对来源证据', '并列呈现候选编号、字段来源和匹配权重。',
              '打开含差异字段的冲突，核对来源值和权重。', '缺失权重不得展示为完全匹配。'],
            ['create', '一键裁决新建主实体', '确认后主实体、来源映射、冲突状态与审计原子落盘。',
              '由指定审核员裁决自动分派样本，新建主实体，再按来源编号回查。', '写入审计失败时不得留下实体、映射或已决状态。'],
            ['merge', '合并到已有实体', '选择目标实体后将来源映射到该实体并记录决议。',
              '选择现有型号进行合并，核对映射目标和冲突状态。', '目标不存在或映射归属冲突时不得部分提交。'],
            ['reject', '驳回冲突', '记录驳回理由与裁决人，保留原始候选。',
              '先留空理由再填写理由提交，核对仅后一次生效。', '不得将驳回解释为合并或新建实体。'],
            ['undo', '撤销决议', '原裁决人撤销后冲突返回已分派状态。',
              '用原裁决角色撤销一项新建决议，核对队列及台账。', '重新打开冲突不得删除已创建的实体或映射。'],
          ],
        },
      ]),
    ],
  },
  {
    id: 'platform.content', title: '知识治理',
    children: [
      moduleNode('drafts', '待审草稿', [
        {
          key: 'review', title: '草稿审核队列', viewForm: '队列与详情抽屉', tabs: ['草稿', '影响评估'],
          drawer: '草稿详情', source: 'client/DraftReviewQueue.tsx',
          benchmarks: [['内容发布队列', '区分草稿、已发布与驳回状态。'], ['变更评审台', '把责任人、影响范围和审批条件放在同一上下文。']],
          features: [
            ['propose', '提交知识草稿', '新增内容进入经验层草稿，记录当前提交人。',
              '用成员身份填写标识、业务域、标题和正文，提交后由审核员查找。', '提交人不得指定已发布状态。', { mcp: 'ontology_propose_draft' }],
            ['queue', '查看待审条目', '审核员可按业务域定位可见草稿并查看正文。',
              '以审核员筛选业务域，打开草稿，再以普通成员访问队列。', '普通成员不得读取审核队列。'],
            ['impact', '预览发布影响', '显示关联实体、关系、指标和锁定目标。',
              '打开命中锁定节点的草稿，再切换到另一草稿核对影响报告。', '不得复用上一条报告或在预览时发布。', { mcp: 'ontology_preview_draft_impact' }],
            ['publish', '审批发布', '独立审核员确认后，当前版本进入授权范围内的检索结果。',
              '由提交人和另一名审核员依次尝试通过同一草稿，核对检索结果。', '禁止自批和旧版本覆盖。'],
            ['reject', '退回草稿', '驳回后保留审核说明并排除在已发布结果之外。',
              '在详情中填写驳回理由，提交后再按标识检索。', '驳回内容不得对读者发布。'],
          ],
        },
      ]),
      moduleNode('knowledge', '知识检索', [
        {
          key: 'search', title: '跨系统检索', viewForm: '分类结果列表', tabs: ['检索结果', '健康度治理'],
          source: 'server/knowledge.ts',
          benchmarks: [['联合搜索', '按业务域分组展示不同来源。'], ['知识目录', '优先采用已认证且可见的内容。']],
          features: [
            ['domains', '发现可见业务域', '返回当前角色可检索的业务域集合。',
              '准备只包含受限知识的业务域，分别用有权和无权角色列举。', '不得通过域名暴露受限知识。', { mcp: 'ontology_list_domains', service: '业务域枚举' }],
            ['keyword', '联合关键词检索', '关键词分别命中主实体、已发布知识与启用指标。',
              '准备同词样本，选择业务域后检索并核对三类结果。', '同键建模内容优先，禁止以经验内容绕过可见性。', { mcp: 'ontology_search' }],
            ['semantic', '跨系统语义检索', '同义表述可定位关联实体与知识并显示来源。',
              '准备不同来源的同义术语，在指定域内分别检索并核对关联对象。', '语义扩展不得扩大授权范围或将推断标作认证结论。', { planned: true }],
          ],
        },
        {
          key: 'health', title: '知识健康度面板', viewForm: '统计卡与榜单', tabs: ['引用榜', '负面反馈', '零引用'],
          source: 'client/KnowledgeHealthPanel.tsx',
          benchmarks: [['内容质量看板', '按有效引用衡量使用情况。'], ['反馈工作台', '将复核信号关联到具体条目。']],
          features: [
            ['rank', '查看引用健康度', '区分高频引用、低有用率和零引用内容。',
              '准备零反馈和半数反馈有用的条目，对照各榜单。', '已失效或不可见引用不得参与排名。'],
            ['feedback', '提交有用性反馈', '记录当前条目的评价及复核备注。',
              '打开一个片段，输入备注后切换条目，再提交评价并核对目标。', '备注不得串到下一条内容或在审计中公开。', { mcp: 'ontology_submit_feedback' }],
          ],
        },
      ]),
    ],
  },
  {
    id: 'platform.assets', title: '共享资产',
    children: [
      moduleNode('metrics', '认证指标', [
        {
          key: 'explore', title: '认证指标目录', viewForm: '指标列表与详情抽屉', tabs: ['指标口径', '只读试算'],
          drawer: '指标详情', source: 'client/MetricExplorer.tsx',
          benchmarks: [['指标字典', '展示口径、单位和可信度。'], ['自助分析台', '在授权维度内预览分组结果。']],
          features: [
            ['catalog', '浏览认证指标', '按编码或名称查阅可见口径及数据来源。',
              '准备启用、停用和角色受限的指标，切换角色后搜索。', '待接入数据不得标作已认证实测值。'],
            ['query', '按维度试算', '执行只读查询并展示分组值。',
              '选择一个允许维度试算，随后切换指标核对展示值。', '旧请求结果不得覆盖新指标。', { mcp: 'ontology_query_metric' }],
            ['edit', '维护指标定义', '授权治理员可更新口径并递增版本。',
              '打开同一指标两次，保存第一次修改后用旧版本提交。', '不得覆盖并发修改或删除未编辑的扩展字段。'],
          ],
        },
        {
          key: 'source', title: '查询源管理', viewForm: '服务端注册表', tabs: ['查询源', '维度'],
          source: 'server/metrics.ts',
          benchmarks: [['指标语义层', '将维度约束绑定到查询源。'], ['只读查询服务', '仅执行服务端登记的查询。']],
          features: [
            ['register', '注册指标查询', '登记只读执行器及支持维度，提供注销操作。',
              '注册样例查询源，试算后注销，再次解析同一来源。', '重复注册不得替换原执行器。', { service: 'metricQueries.register' }],
            ['validate', '校验来源和维度', '拒绝未知来源和未获准的分组维度。',
              '分别指定未知来源和越界维度，再用合规配置试算。', '校验失败不得执行查询。', { service: '指标定义校验与试算', mcp: 'ontology_query_metric' }],
          ],
        },
      ]),
      moduleNode('components', '设计系统', [
        {
          key: 'gallery', title: '设计系统中心', viewForm: '组件示例库', tabs: ['目录', '状态示例'],
          source: 'shell-registration.ts',
          benchmarks: [['组件目录', '按用途定位可复用组件。'], ['交互样例库', '使用独立样例比较不同状态。']],
          features: [
            ['browse', '浏览组件示例', '按用途查看表格、筛选和抽屉示例。',
              '进入组件目录，依次选择表格和抽屉核对示例。', '演示内容不得包含真实业务记录。', { planned: true }],
            ['states', '预览组件状态', '对照加载、空数据和失败状态。',
              '对同一组件依次切换三种状态并恢复初始样例。', '预览不得触发业务写入。', { planned: true }],
          ],
        },
      ]),
    ],
  },
  {
    id: 'platform.governance', title: '审计与授权治理',
    children: [
      moduleNode('audit', '防篡改审计', [
        {
          key: 'chain', title: '审计追溯', viewForm: '审计时间线', tabs: ['事件', '变更', '验真'],
          source: 'server/integrity.ts',
          benchmarks: [['追加式日志', '按序号追溯事件与前序记录。'], ['完整性校验服务', '显式区分记录展示和验真结果。']],
          features: [
            ['events', '查阅哈希链审计记录', '按时间查看事件、序号、条目哈希与变更信息。',
              '执行一次样例裁决，分别从工作台设置和冲突详情核对事件。', '知识、指标及反馈审计只保留摘要。'],
            ['verify', '哈希链验真', '按序校验记录连续性与变更摘要。',
              '对完整样例链和缺少中间事件的副本分别验真。', '缺失记录或摘要不符不得判为通过。', { service: 'verifyAudit' }],
          ],
        },
      ]),
      moduleNode('access', '授权治理', [
        {
          key: 'policy', title: '写入策略', viewForm: '策略注册表', tabs: ['规则', '决策'],
          source: 'server/policy-gate.ts',
          benchmarks: [['策略中心', '按应用隔离规则并支持注销。'], ['决策审计台', '记录拒绝依据和规则摘要。']],
          features: [
            ['register', '注册策略校验', '对支持确认的操作依次执行已注册规则。',
              '登记两条样例规则，注销其中一条后重新检查调用记录。', '规则异常不得视作放行。', { service: 'policyGate.register' }],
            ['deny', '记录策略拒绝', '常规请求被拒时仅追加拒绝审计并保留待用确认。',
              '让一条规则拒绝已确认的写入，核对业务记录、确认状态与审计。', '拒绝原因不得泄露规则内部说明。', { service: '受控写入动作' }],
          ],
        },
        {
          key: 'scope', title: '访问控制', viewForm: '服务端动作', tabs: ['身份', '权限', '节点锁'],
          source: 'server/plugin.ts',
          benchmarks: [['统一身份服务', '使用宿主当前角色确定操作范围。'], ['权限矩阵', '分别核验读取、维护和审批资格。']],
          features: [
            ['roles', '角色读写隔离', '只在当前角色与宿主有效授权的交集内执行动作。',
              '用具备多个角色的样例成员切到只读角色，查询实体后尝试维护映射。', '不得凭旧会话、客户端角色或直接集合访问扩大权限。', { service: '会话与工作台动作' }],
            ['lock', '管理节点锁', '管理员按目标和版本锁定或解锁关键节点。',
              '锁定样例实体，再以非管理员尝试批准影响该实体的草稿。', '不得沿用其他节点的标识或旧版本解锁。', { service: 'setNodeLock' }],
          ],
        },
      ]),
    ],
  },
];

export const PLATFORM_BLUEPRINT_SPEC: BlueprintWorkbenchSpec & { version: string } = {
  id: 'platform', title: '数智底座', version: 'v1.0', gatePolicy: 'pstack-v2', nodes,
  domainNodes: nodes.map(({ id, title }) => ({ id, title })),
  domainRelations: [
    { from: 'platform.identity', to: 'platform.reconciliation', label: '提交匹配冲突' },
    { from: 'platform.reconciliation', to: 'platform.identity', label: '裁决并更新映射' },
    { from: 'platform.identity', to: 'platform.content', label: '关联实体知识' },
    { from: 'platform.identity', to: 'platform.assets', label: '按维度统计实体' },
    { from: 'platform.assets', to: 'platform.content', label: '提供可检索指标' },
    { from: 'platform.governance', to: 'platform.reconciliation', label: '校验策略并留痕' },
    { from: 'platform.governance', to: 'platform.content', label: '控制发布权限' },
  ],
  architecture: {
    layers: [
      { id: 'entry', name: '工作台入口', responsibility: '按角色呈现导航与待办', components: ['七项业务菜单', '统一搜索', '工作台设置'] },
      { id: 'domain', name: '本体服务', responsibility: '维护实体身份与知识口径', components: ['冲突裁决', '映射管理', '草稿审核', '指标查询'] },
      { id: 'control', name: '授权与审计', responsibility: '校验写入资格并记录决策', components: ['宿主角色', '策略校验', '操作确认', '节点锁', '审计链'] },
      { id: 'storage', name: '数据存储', responsibility: '管理版本和只读来源', components: ['宿主集合', '关系与映射', '上游快照'] },
    ],
    stateMachines: [
      {
        id: 'conflict', objectName: '实体冲突', states: ['新建', '已确认', '已分派', '已决策'],
        transitions: [
          { from: '新建', to: '已确认', trigger: '确认冲突', guard: '具备治理权限' },
          { from: '已确认', to: '已分派', trigger: '指定审核角色', guard: '版本与证据一致' },
          { from: '已分派', to: '已决策', trigger: '裁决或驳回', guard: '符合分派规则且非提交人' },
          { from: '已决策', to: '已分派', trigger: '撤销决议', guard: '原裁决人仍有权限' },
        ],
        invariants: ['裁决校验版本和证据摘要', '主实体、映射、决议与审计同事务提交', '撤销仅重开审批'],
      },
      {
        id: 'draft', objectName: '知识草稿', states: ['待审', '已发布', '已驳回', '已归档'],
        transitions: [
          { from: '待审', to: '已发布', trigger: '批准', guard: '独立审核且通过节点锁检查' },
          { from: '待审', to: '已驳回', trigger: '驳回', guard: '独立审核且版本一致' },
          { from: '待审', to: '已归档', trigger: '归档草稿', guard: '独立审核且版本一致' },
          { from: '已发布', to: '已归档', trigger: '停止发布', guard: '独立审核且版本一致' },
          { from: '已驳回', to: '已归档', trigger: '归档记录', guard: '独立审核且版本一致' },
        ],
        invariants: ['禁止自批', '仅检索可见的已发布知识', '同键建模层优先'],
      },
    ],
    dataBoundaries: [
      { id: 'roles', objectName: '成员授权', singleSourceOfTruth: '宿主成员目录', readonlyConsumers: ['工作台动作', '工具服务'],
        contract: '按当前身份核验有效授权，禁止客户端自行指定操作者。' },
      { id: 'sources', objectName: '来源记录', singleSourceOfTruth: '上游业务系统', readonlyConsumers: ['同步服务', '冲突核对'],
        contract: '仅读取授权字段，批次更新本地快照，不向来源写回。' },
      { id: 'master', objectName: '主实体与映射', singleSourceOfTruth: '本体主数据集合', readonlyConsumers: ['实体目录', '知识检索', '指标试算'],
        contract: '按稳定实体标识关联版本，一个 URN 唯一指向一个实体。' },
    ],
    permissionMatrix: {
      rows: [
        { role: '系统管理员', objectName: '主数据与治理规则', read: '全部本体记录', write: '维护主数据、指标和节点锁', approve: '符合分派规则且非本人', export: '无直接导出', personalApi: '按当前角色授权' },
        { role: '本体治理员', objectName: '实体、映射与指标', read: '可见记录及审计', write: '维护实体与口径、分派冲突', approve: '可见草稿及授权冲突，禁止自批', export: '无直接导出', personalApi: '按当前角色授权' },
        { role: '审核员', objectName: '冲突与知识', read: '可见队列及审计', write: '审核动作与反馈', approve: '可见草稿及授权冲突，禁止自批', export: '无直接导出', personalApi: '按当前角色授权' },
        { role: '本体读者', objectName: '目录、知识与指标', read: '可见记录及审计', write: '提交草稿与反馈', approve: '禁止', export: '无直接导出', personalApi: '按当前角色授权' },
        { role: '集成角色', objectName: '来源快照', read: '授权来源与批次', write: '导入快照与提交冲突', approve: '禁止', export: '无直接导出', personalApi: '按当前角色授权' },
      ],
      securityGuards: ['禁止直接操作底层集合', '操作确认绑定发起人、目标和载荷', '切换身份后隔离缓存和在途结果'],
    },
    qualityBaselines: [
      { id: 'version', dimension: '并发一致性', targetOrRule: '审核前校验版本', fallbackOrRollback: '拒绝过期提交并重新加载' },
      { id: 'audit', dimension: '审计完整性', targetOrRule: '变更与审计同事务写入', fallbackOrRollback: '追加失败时回滚整笔变更' },
      { id: 'policy', dimension: '策略可靠性', targetOrRule: '校验所有已注册规则', fallbackOrRollback: '计算异常时终止动作，禁止覆写异常' },
      { id: 'scope', dimension: '身份隔离', targetOrRule: '每次调用核验授权', fallbackOrRollback: '身份失效时拒绝请求并清除旧视图' },
    ],
    adrs: [
      { id: 'identity', topic: '跨系统标识', decision: '以 URN 关联来源与稳定主实体标识', rejectedAlternatives: '仅按名称合并' },
      { id: 'query', topic: '指标执行', decision: '仅执行注册的只读查询并校验维度', rejectedAlternatives: '直接运行客户端查询文本' },
    ],
    trimmed: ['不复制宿主账号体系', '不提供上游写回', '不开放审计记录编辑'],
  },
};
