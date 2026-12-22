import type { BlueprintFeatureNode, BlueprintWorkbenchSpec } from '@soundworkbench/workbench-kit/blueprint';
import type { Tool } from './mcp/inputs';

function group(id: string, title: string, children: BlueprintFeatureNode[]): BlueprintFeatureNode {
  return { id: 'insights.' + id, title, children };
}

interface Check {
  source: string;
  suite: string;
  result: string;
}

interface Feature {
  view: string;
  entries: string[];
  tabs?: string[];
  behavior: string;
  steps: string;
  redline: string;
  benchmarks: [string, string];
  check?: Check;
}

// Only server scenarios exercised through a running adapter or bundle get a closure claim.
// Desktop flows remain planned until there is independent desktop evidence.
function leaf(key: string, title: string, feature: Feature): BlueprintFeatureNode {
  const { view, entries, tabs = [], behavior, steps, redline, benchmarks, check } = feature;
  const id = 'insights.' + key;
  const artifactRef = check && 'plugins/insights/tests/' + check.suite + '.test.ts';
  return {
    id, title, summary: behavior, viewForm: view, tabs,
    entryCoverage: key.startsWith('insight_') ? { mcp: entries[0] }
      : key.startsWith('sync-') ? { sync: entries[0] }
      : view.includes('抽屉') ? { drawer: entries[0] } : { page: entries[0] },
    contract: {
      observableBehaviors: [behavior], userEntrypoints: entries,
      preconditionsAndSteps: [steps], knownPitfallsAndRedlines: [redline],
    },
    benchmarks: [
      { id: id + '.flow', era: 'gen3', product: '行业情报平台', summary: benchmarks[0] },
      { id: id + '.quality', era: 'gen3', product: '数据治理平台', summary: benchmarks[1] },
    ],
    ...(check && artifactRef ? {
      status: 'done', evidenceTier: 'L2',
      coveredPaths: ['plugins/insights/src/server/' + check.source + '.ts', artifactRef],
      evidences: [{
        id: id + '.integration', kind: 'integration', title: title + ' · 合成数据联测',
        summary: check.result, artifactRef,
      }],
    } : { status: 'planned', evidenceTier: 'L0' }),
  };
}

const syncEntries = ['设置 / 数据同步 / 手动同步', '定时同步任务'];
const ingestion = group('ingestion', '情报采集与同步', [
  group('edge', '边缘采集接入', [
    group('projection', '读取上游投影', [
      leaf('sync-feed', '限定采集分区', {
        view: '同步任务', entries: syncEntries,
        behavior: '仅拉取动态、招标、公司、产品、行业、应用、展会和分类八个分区。',
        steps: '用模拟上游分别请求动态和未知分区，检查发出的请求与镜像行数。',
        redline: '未许可的分区在请求之前拒绝，禁止重定向到其他主机。',
        benchmarks: ['按数据源配置独立只读连接。', '在发起请求前校验主机与分区清单。'],
        check: { source: 'sync/sync-engine', suite: 'sync-engine', result: '模拟分页接口接入同步引擎，未许可分区没有触发网络或存储调用。' },
      }),
      leaf('sync-clean', '零 PII 清洗', {
        view: '入库检查', entries: syncEntries,
        behavior: '清除摘要和嵌套字段中的个人联系方式及认证信息，保留技术指标。',
        steps: '向样例摘要和公司事实混入合成联系字段，执行同步并逐字段检查落库投影。',
        redline: '不得把联系字段写入镜像，也不能按数字长度误删技术值。',
        benchmarks: ['采集时按字段语义提取公开事实。', '嵌套结构与正文使用一致的脱敏规则。'],
        check: { source: 'sync/pii-sanitizer', suite: 'sync-engine', result: '引擎写入内存镜像后检查摘要、嵌套公司和同长度技术值，联系内容已清除。' },
      }),
    ]),
    group('schedule', '调度执行', [
      leaf('sync-timer', '600 秒定时增量同步', {
        view: '后台定时任务', entries: ['插件启用 / 同步调度器'],
        behavior: '默认关闭，显式启用后按默认 600 秒间隔执行，停用时清理计时器。',
        steps: '分别以关闭及开启配置加载插件，记录定时间隔，停用后检查清理的句柄。',
        redline: '不能重复启动调度器或在停用后继续发起同步。',
        benchmarks: ['首次轮询从首个间隔到期开始。', '任务生命周期与插件启停一致。'],
        check: { source: 'sync/scheduler', suite: 'build', result: '加载 CJS 插件并捕获定时调用，验证默认间隔与停用时释放的句柄。' },
      }),
      leaf('sync-manual', '手动重建与互斥', {
        view: '同步控制面板', entries: ['设置 / 数据同步', 'syncNow'],
        behavior: '管理员可按分区请求全量重建，正在执行的轮次阻止重叠任务。',
        steps: '挂起一次定时读取，手动选择分区重建，再于原轮次结束后重试。',
        redline: '不能并行推进同一水位或向普通成员开放重建。',
        benchmarks: ['手动补录可指定受影响分区。', '自动与手动任务共用执行锁。'],
      }),
    ]),
  ]),
  group('mirror', '本地镜像', [
    group('commit', '增量提交', [
      leaf('sync-watermark', '游标与水位推进', {
        view: '分区水位', entries: syncEntries,
        behavior: '无水位时全量读取，随后按原水位增量翻页，完成提交才推进修订号。',
        steps: '先同步一条动态，再更新同一来源并执行增量，比较记录内容、水位和修订号。',
        redline: '分页中断不能提前推进水位或丢失微秒精度。',
        benchmarks: ['增量订阅可从已提交位置恢复。', '数据与检查点一起提交。'],
        check: { source: 'sync/sync-engine', suite: 'build', result: '驱动 CJS 引擎连续全量、增量写入模拟宿主，核对同一行的更新和两次修订。' },
      }),
      leaf('sync-batch', '去重批写与删除恢复', {
        view: '镜像批次', entries: syncEntries,
        behavior: '按分区及业务键比对变更，只批写差异，删除标记可重放和恢复。',
        steps: '准备跨批次更新及删除，重放增量，随后模拟第二批失败，比较前后行数及水位。',
        redline: '重复输入不重复写，批次失败须连同水位回滚。',
        benchmarks: ['差异导入只触及发生变化的键。', '批次失败后可从原版本重放。'],
        check: { source: 'sync/native-storage', suite: 'sync-batches', result: '同步引擎驱动原生存储适配器，103 个增量键重放无写入，后批失败回滚首批和水位。' },
      }),
    ]),
    group('protection', '阻止旁路写入', [
      leaf('sync-readonly', '只读镜像边界', {
        view: '集合访问控制', entries: ['宿主集合动作', '镜像模型写入钩子'],
        behavior: '允许受控同步事务写镜像，拒绝直接修改、批写和通过关联资源写入。',
        steps: '加载插件，分别尝试直接创建、关闭钩子批写和受控同步，核对拒绝结果与最终行数。',
        redline: '管理员身份不能替代受控事务，镜像不得反向写入上游。',
        benchmarks: ['业务查询与同步写入分离。', '资源层与存储层同时约束变更。'],
        check: { source: 'sync/write-boundary', suite: 'build', result: '实际 CJS 插件在模拟宿主拒绝原生动作与模型直写，允许引擎提交动态。' },
      }),
    ]),
  ]),
]);

const news = '/insights/news';
const digests = '/insights/digests';
const briefings = group('briefings', '资讯研判与简报', [
  group('reader', '资讯阅读', [
    group('discovery', '发现市场变化', [
      leaf('overview', '市场概览驾驶舱', {
        view: '概览面板', entries: ['/insights', '外壳 / 洞察 / 概览'],
        behavior: '展示有效情报、个人关注和最新简报要点，可下钻查看对应清单。',
        steps: '用两组关注不同的成员样例分别进入概览，打开要点并与日报比对。',
        redline: '概览缓存不得跨成员复用，过期招标不再计入开放项。',
        benchmarks: ['指标卡可下钻到明细。', '个人指标按当前身份重新计算。'],
      }),
      leaf('feed', '行业资讯流与精选分拣', {
        view: '动态卡片流', entries: [news, 'listNews'], tabs: ['全部', '精选', '关注', '收藏'],
        behavior: '按渠道、类别、企业及关键词筛选动态，精选和个人集合独立分页。',
        steps: '准备跨渠道动态，在精选中叠加类别和关键词，翻页后切到关注并清空筛选。',
        redline: '先筛选再分页，未公开或已删除的来源不能补位。',
        benchmarks: ['订阅流与精选流可直接切换。', '分页使用稳定的发布时间与来源编号。'],
      }),
      leaf('cluster', '同事件多源聚合', {
        view: '关联报道列表', entries: ['动态卡片 / 关联报道', '动态详情 / 关联报道'],
        behavior: '同一事件可查看多来源时间线，独立事件分开呈现。',
        steps: '投放两篇同事件报道和一篇同型号不同事件，打开关联列表核对标题及顺序。',
        redline: '不能仅凭同一型号或年份合并事件。',
        benchmarks: ['按事件串联来源以减少重复阅读。', '聚合后保留每篇独立出处。'],
      }),
    ]),
    group('trace', '原文核验', [
      leaf('story', '单篇详情与来源回溯', {
        view: '详情抽屉', entries: ['动态 / 标题', '关联报道 / 标题', '搜索结果 / 动态'],
        behavior: '按来源编号打开对应文章，可核对发布时间、摘要并回到公开原文。',
        steps: '从两篇同标题报道依次打开详情，对照来源编号和原文目标，关闭后核对原筛选。',
        redline: '切换文章时不得短暂展示另一来源的正文或打开非安全链接。',
        benchmarks: ['阅读详情时保留列表位置。', '原始来源与二次摘要清晰分列。'],
      }),
      leaf('share', '复制脱敏摘要', {
        view: '分享操作', entries: ['动态卡片 / 分享', '详情 / 分享'],
        behavior: '分享文本保留公开标题和站内深链，过滤摘要中的个人信息。',
        steps: '用含模拟联系字段的历史摘要执行复制，检查文本并通过深链定位原条目。',
        redline: '不得复制私有备注和未清洗片段。',
        benchmarks: ['分享片段携带可回溯链接。', '复制前重新检查历史内容。'],
      }),
      leaf('shared-drawer', '第二波公共抽屉替换', {
        view: '规划详情抽屉', entries: ['规划入口 / 动态及目录详情'],
        behavior: '改用共享抽屉后，同一条目的多个入口复用详情和关闭行为。',
        steps: '完成替换后分别从列表和深链打开同一条目，按退出键并检查焦点及返回路径。',
        redline: '避免重复挂载抽屉或丢失筛选状态。',
        benchmarks: ['详情容器支持统一键盘导航。', '返回路径随发起入口保存。'],
      }),
    ]),
  ]),
  group('digest', '简报编制', [
    group('edition', '按期自动生成', [
      leaf('daily', '日报自动汇编', {
        view: '简报预览', entries: [digests, '概览 / 最新要点', '动态 / 完整日报'], tabs: ['日报', '周报'],
        behavior: '根据有效动态和招标生成日期要点，同期已发布存档优先。',
        steps: '准备两个日期的内容和一份同日上游存档，比较概览、动态预览与日报条目。',
        redline: '没有合格来源时不得编造当日条目。',
        benchmarks: ['最新摘要直接链接完整期次。', '优先使用已发布版本。'],
      }),
      leaf('weekly', '周报自动汇编', {
        view: '简报归档页', entries: [digests, 'listDigests'], tabs: ['日报', '周报'],
        behavior: '按北京时间周一划分周报，分组展示当周来源。',
        steps: '在周日和周一各准备一条动态，切至周报并核对两期起止日期与条目。',
        redline: '不得按服务器本地时区错分跨周记录。',
        benchmarks: ['按业务周组织周期简报。', '日期边界由统一时区决定。'],
      }),
      leaf('archive', '保存指定期次', {
        view: '简报归档操作', entries: ['日报 / 选择期次 / 保存', 'generateDigest'],
        behavior: '管理员可保存生成版，已由上游发布的期次保持只读。',
        steps: '以管理员选择旧期并保存，再切换至上游期和只读成员核对操作权限。',
        redline: '不得覆盖上游存档或以界面隐藏代替服务端权限检查。',
        benchmarks: ['历史期次可独立归档。', '区分生成稿与外部发布稿的写权限。'],
      }),
    ]),
  ]),
]);

const radar = group('radar', '竞品与市场雷达', [
  group('competition', '竞品研究', [
    group('vendors', '公司追踪', [
      leaf('companies', '对标企业档案', {
        view: '公司目录', entries: ['/insights/companies', '/insights/company-directory'], tabs: ['对标企业', '展会'],
        behavior: '旧链接回到公司目录，组合地区、行业、应用过滤，档案显示公开事实。',
        steps: '从旧链接进入，叠加两个维度后切换视图，打开公司核对档案并清除筛选。',
        redline: '相同编码的行业和应用须分开，禁止展示个人联系事实。',
        benchmarks: ['视图切换保留多选条件。', '各分类维度使用独立标识。'],
      }),
      leaf('activity', '竞品动态与旗下机型', {
        view: '公司详情抽屉', entries: ['公司 / 对标企业 / 详情', '搜索结果 / 公司'],
        behavior: '展示企业近期报道及旗下机型，可限定公司跳至产品库。',
        steps: '准备同名不同编号公司和只归属其中一家的产品，核对近三个月动态并跳至机型列表。',
        redline: '歧义别名不得导致错误关联或重复计数。',
        benchmarks: ['同一档案串联事件与产品。', '关联使用稳定主体编号并限制时间窗。'],
      }),
    ]),
    group('models', '机型比较', [
      leaf('products', '竞品产品库', {
        view: '产品表格与图库', entries: ['/insights/products', '公司 / 查找研发对标机型', '动态 / 对标产品参数'],
        behavior: '按产品线、系列、厂商和核心参数缩小机型范围，可按推荐、更新或名称排序。',
        steps: '准备两条产品线，选定一条并设置参数区间，切换排序后核对机型及候选项。',
        redline: '筛选范围必须在分页前生效，旧产品线的参数选项不可混入。',
        benchmarks: ['参数候选随产品线收窄。', '排序在相同条件下可复现。'],
      }),
      leaf('matrix', '机型参数矩阵与证据', {
        view: '横向对比表', entries: ['产品 / 机型参数对比', '产品 / 详情 / 参数证据'],
        behavior: '按选择顺序并列机型，显示参数差异、条件、单位和核验依据。',
        steps: '选择两款同指标不同条件的样例，对照矩阵和详情中的证据链接，移除一款再核对列。',
        redline: '缺失值不能当作零，冲突参数不得标为已核验。',
        benchmarks: ['参数矩阵突出差异并保留条件。', '每项结论可返回公开证据。'],
      }),
      leaf('image', '受控图片代理', {
        view: '图片流接口', entries: ['productImage', '产品图库及详情', '动态封面和来源标志', '公司标志'],
        behavior: '已授权请求按来源编号解析媒体，返回受限的图片流。',
        steps: '为同一机型配置合法图片、跳转、伪装格式和超限流，依次请求并核对响应。',
        redline: '禁止接受任意远端地址、透传上游认证信息或发送超限内容。',
        benchmarks: ['客户端仅持有站内媒体引用。', '转发前核验来源、内容类型和大小。'],
        check: { source: 'product-image', suite: 'actions', result: '通过工作台动作驱动图片流，模拟正常响应、非许可主机、伪装格式及分块超限。' },
      }),
    ]),
  ]),
  group('signals', '市场信号', [
    group('procurement', '采购机会', [
      leaf('tenders', '国内外招投标追踪', {
        view: '招标清单', entries: ['/insights/tenders', '概览 / 优先招投标'], tabs: ['国内', '海外'],
        behavior: '按地区、阶段和相关性追踪公告，过期项目退出活跃集合。',
        steps: '准备境内外各一条活跃公告和一条过期公告，切换地区和状态并与概览核对。',
        redline: '阶段交叠不能重复统计，海外条目不得带出私人联系信息。',
        benchmarks: ['按截止时间自动更新机会阶段。', '汇总与明细按项目编号去重。'],
      }),
      leaf('notice', '公告金额与出处', {
        view: '招标详情抽屉', entries: ['招标 / 公告标题', '搜索结果 / 招标'],
        behavior: '核对项目编号、采购主体、预算币种、截止日及原始公告。',
        steps: '分别查看明确币种和缺少币种的海外公告，逐项比对金额与原文。',
        redline: '不能擅自折算金额或把未知预算记作零。',
        benchmarks: ['公告详情保留原币种。', '项目标识可定位到原始公告。'],
      }),
    ]),
    group('segments', '细分市场观察', [
      leaf('trends', '细分市场趋势与覆盖热度', {
        view: '行业趋势图表', entries: ['/insights/markets', '搜索结果 / 行业'], tabs: ['行业库', '应用库'],
        behavior: '按分类展示公司、产品和近期动态覆盖，详情可追溯细分方向与关联条目。',
        steps: '加载同名不同编码的行业样例，切换行业库和应用库，对照图表、卡片和详情计数。',
        redline: '不得按名称合并不同编码或跨分类复用统计。',
        benchmarks: ['图表与可下钻明细共享度量。', '按分类标识而非展示名聚合。'],
      }),
      leaf('calendar', '展会日历', {
        view: '月历与分布图', entries: ['/insights/exhibitions', '公司 / 展会'], tabs: ['即将举办', '往届'],
        behavior: '展示未来十二个月展会，支持按时间、地区、参展企业过滤。',
        steps: '准备跨月与往届展会，选择参展商和地区，检查月份分组及本人关注标记。',
        redline: '过期场次不混入未来统计，关注关联仅限当前成员。',
        benchmarks: ['月度分布可与展会名录核对。', '企业参展记录与个人关注分离。'],
      }),
      leaf('graph', '深度图谱关联', {
        view: '规划关系图', entries: ['规划入口 / 细分市场 / 关联图谱'],
        behavior: '沿企业、机型和细分市场逐层展开可核验的关联路径。',
        steps: '接入图谱后用一条循环路径和一条受限边验证去重、权限过滤与来源跳转。',
        redline: '不得通过隐藏节点推断未授权对象或把推测关系当作事实。',
        benchmarks: ['按需展开多跳关系。', '每条边携带授权范围与证据来源。'],
      }),
    ]),
  ]),
]);

const conversion = 'convertToOntology';
const personal = group('personal', '跨台本体转化与个人关注', [
  group('preferences', '个人情报管理', [
    group('subscriptions', '订阅与收藏', [
      leaf('follow', '个人关注与批量偏好', {
        view: '关注偏好表单', entries: ['/insights/settings/follows', '动态卡片 / 关注', '详情 / 关注', 'listFollows', 'toggleFollow', 'batchFollow'],
        behavior: '按目标维护个人订阅，批量增删后关注流反映最新选择。',
        steps: '两名成员关注同一目标，第一名重复提交取消并刷新，分别检查两人的关注列表。',
        redline: '不得接受客户端指定的归属人，同批增删冲突应拒绝。',
        benchmarks: ['批量维护订阅支持幂等重放。', '相同目标按成员隔离。'],
      }),
      leaf('bookmark', '收藏与取消收藏', {
        view: '收藏列表', entries: ['动态 / 收藏', '招标 / 收藏', '详情 / 待观察'],
        behavior: '收藏写入个人待观察状态，取消时恢复先前研判。',
        steps: '先标为有用并保存备注，再收藏、取消、刷新，检查原状态和备注。',
        redline: '取消收藏不能删除历史备注或改动他人的研判。',
        benchmarks: ['收藏操作可撤销。', '撤销后保留之前的业务判断。'],
      }),
      leaf('review', '研判标签与备注', {
        view: '研判抽屉', entries: ['情报详情 / 研判与转化', 'triage'],
        behavior: '保存有用、噪音或待观察状态以及个人标签与备注。',
        steps: '在同一来源重复保存重复标签，以另一成员重新打开，检查去重和可见范围。',
        redline: '不能向不存在的来源写入，也不能在备注中存放个人敏感内容。',
        benchmarks: ['判断与证据在同一视图维护。', '个人记录按成员和来源唯一归档。'],
      }),
    ]),
  ]),
  group('ontology', '跨台本体转化', [
    group('proposal', '发起结构化提报', [
      leaf('opportunity', '招标情报转商机', {
        view: '招标转化抽屉', entries: ['招标 / 转商机', '招标详情 / 转商机本体', conversion],
        behavior: '从公告构造商机提报，有两个不同候选客商时提交消歧确认。',
        steps: '先用一条公告提交无候选提报，再为另一条提供两个候选并核对确认内容与回执。',
        redline: '不接收单边或相同候选，排队不能显示为已建商机。',
        benchmarks: ['从原公告带入结构化商机字段。', '候选冲突交给专门的消歧流程。'],
      }),
      leaf('benchmark', '竞品情报转产品对标', {
        view: '产品转化抽屉', entries: ['产品详情 / 研发对标', conversion],
        behavior: '定位唯一有效自有型号并请求建立来源映射，保留后续处理引用。',
        steps: '分别输入唯一、缺失和重名型号，仅确认唯一目标，核对映射与提报记录。',
        redline: '型号歧义必须中止，禁止直接改写目标产品主数据。',
        benchmarks: ['来源产品与内部机型通过映射连接。', '仅接受唯一且当前有效的目标。'],
      }),
      leaf('planning', '市场情报转规划输入', {
        view: '市场转化抽屉', entries: ['行业详情 / 细分方向 / 市场空白说明', conversion],
        behavior: '按细分方向与空白说明形成规划提报，保留来源标识和处理状态。',
        steps: '选择有效细分方向，分别提交空说明与有效说明，核对台账和目标回执。',
        redline: '不能用自由文本代替分类标识或跳过目标台审批。',
        benchmarks: ['从细分市场直接生成规划线索。', '提报保留权威分类引用。'],
      }),
    ]),
    group('receipt', '确认与回执', [
      leaf('confirmation', '一次性确认令牌与审计闭环', {
        view: '本体确认对话框', entries: ['转化 / 确认提交', 'ontologyWorkbench / registerCrosswalk', 'ontologyWorkbench / submitConflict'],
        behavior: '由共享本体服务签发和消费确认，映射或消歧引用可关联操作审计。',
        steps: '准备两名提交人，测试过期、换人、改载荷和重复确认，再核对有效提交的台账与审计引用。',
        redline: '拒绝无效确认且不得以重复映射查询绕过拒绝，不保存确认明文。',
        benchmarks: ['敏感动作先预览再确认。', '确认绑定操作者、有效期和操作内容。'],
      }),
      leaf('retry', '排队提报与失败重试', {
        view: '转化回执', entries: ['详情 / 再次提报', conversion],
        behavior: '目标未接入时保留 queued_for_target，原提交人可重提排队项或显式重试失败项。',
        steps: '断开模拟目标并提交，再接入目标以原身份重提，核对幂等键和最终引用。',
        redline: '已完成项不能重复建单，不得替其他成员重试。',
        benchmarks: ['区分排队与目标已接收。', '重试沿用原业务幂等键。'],
      }),
    ]),
  ]),
]);

function tool(key: Tool, title: string, behavior: string, steps: string, redline: string,
  benchmarks: Feature['benchmarks'], result: string) {
  const name = 'insight_' + key;
  return leaf(name, title, {
    view: 'MCP 只读工具', entries: [name, key.startsWith('data_') ? '已配置的数据工具旧名' : '已配置的资讯工具旧名'],
    behavior, steps, redline, benchmarks,
    check: { source: key.startsWith('data_') ? 'mcp/data' : 'mcp/news', suite: 'mcp', result },
  });
}

const httpActions = [
  'overview', 'list', 'listNews', 'listFollows', 'batchFollow', 'listDigests',
  'generateDigest', 'syncNow', 'triage', 'toggleFollow', conversion, 'productImage',
];
const access = group('access', '统一搜索、MCP 工具与权限管控', [
  group('discovery-tools', '统一搜索', [
    group('lookup', '跨类检索', [
      leaf('search-adapter', '五类搜索与取消', {
        view: '外壳搜索适配器', entries: ['searchAdapter', 'searchAdapter / v2 分类回报'],
        behavior: '动态、招标、企业、产品、市场轮转合并至多二十条，向外壳报告截断及失败。',
        steps: '准备五类同词命中，设置小配额，比较分类数与可见项，再中断进行中的查询。',
        redline: '只返回站内合规路径，局部失败不得伪装成零命中，撤销后禁止继续翻页。',
        benchmarks: ['有限配额在不同来源间轮转。', '分开报告无结果与未完成扫描。'],
        check: { source: 'workbench-registration', suite: 'actions', result: '运行搜索适配器与外壳协议，核对五类裁切前计数、本地路径和中途取消。' },
      }),
      leaf('command', '全局 ⌘K 快速检索', {
        view: '全局搜索框', entries: ['外壳 / ⌘K', '外壳 / 全局搜索'],
        behavior: '目标为提交后首批有效结果低于 200 ms，可从命中项打开相应详情。',
        steps: '在脱敏存量数据下分冷暖查询计时，记录首次有效结果延迟并核对五类深链。',
        redline: '不得将本地截止时间、空结果或缓存单测耗时当作桌面达标证据。',
        benchmarks: ['键盘可直达业务详情。', '按用户可见首批有效命中衡量延迟。'],
      }),
    ]),
  ]),
  group('mcp', '九项只读 MCP 工具', [
    group('mirror-tools', '镜像数据查询', [
      tool('data_list', '分区列表', '按分区过滤并返回续页游标。',
        '用两个匹配机型和一条删除项，以单条页长连续读取两页。', '游标不可跨分区使用。',
        ['分区支持独立筛选字段。', '翻页按稳定标识续读。'], '通过工具注册表验证两页机型结果、删除过滤和跨分区游标拒绝。'),
      tool('data_get', '单条记录', '按分区和来源编号读取投影。',
        '分别查询有效和已删除的编号，对比返回字段与缺失响应。', '不得恢复已删除条目的正文。',
        ['精确编号可直接定位对象。', '删除项按缺失处理。'], '通过别名读取合成动态，并确认已删除机型返回未找到。'),
      tool('data_search', '跨分区搜索', '在七类实体中检索并返回所属分区。',
        '让七类样例匹配同一词，再限定为应用分区查询。', '行业和应用共表时禁止混读。',
        ['单次检索覆盖多个实体类型。', '限定分区后只返回对应实体。'], '工具调用在七类样例各命中一次，收窄后仅保留应用。'),
      tool('data_updated_since', '增量订阅', '按指定起点续读变更与删除标记。',
        '构造微秒级相邻变更与删除，使用相对时间翻页并核对起点。', '翻页不能重新计算相对起点或遗漏删除。',
        ['订阅者可按游标恢复。', '微秒变更保序并包含删除通知。'], '模拟时钟推进后逐页检查同一起点、删除标记与微秒变更。'),
      tool('data_taxonomy', '分类快照', '返回按快照位置排序的完整分类及独立水位。',
        '准备有序分类和失效节点，读取快照并核对顺序及水位。', '不得以其他分区的同步时间代替分类水位。',
        ['一次读取完整分类树。', '分类版本独立管理。'], '向镜像写入合成分类与失效节点，工具返回预期快照和版本。'),
    ]),
    group('news-tools', '资讯查询', [
      tool('get_latest', '最新资讯', '读取近一天或七天的精选或全部可见动态。',
        '准备窗口内外及隐藏报道，切换时间窗和精选模式比较结果。', '隐藏或已删除的文章不得出现。',
        ['可显式切换精选范围。', '以发布时间限定时窗。'], '固定时钟验证默认精选与七日全部模式的可见条目。'),
      tool('search', '七日资讯查找', '七日内优先返回匹配的精选，无精选命中时返回普通匹配。',
        '分别检索含精选的词和仅普通报道包含的词，检查返回模式。', '降级后仍须匹配关键词。',
        ['优先呈现高相关内容。', '返回实际使用的筛选模式。'], '两次工具查询分别命中精选和普通报道，验证模式切换。'),
      tool('get_story', '故事与相关报道', '按公开编号返回文章和关联时间线。',
        '查询含相关来源的文章，再查询隐藏和删除编号。', '不得通过直接传入编号绕过可见性检查。',
        ['原报道与关联来源一起呈现。', '详情与列表遵守相同可见范围。'], '工具返回关联报道，隐藏、删除和缺失编号均未返回正文。'),
      tool('get_daily', '已发布日报', '读取最新或指定日期的已发布日报摘要。',
        '准备日报、周报和未发布草稿，依次读取最新与指定日期。', '不得暴露草稿或提报人字段。',
        ['摘要支持日期回查。', '仅允许读取已发布日报的公开字段。'], '验证指定日期、排除草稿和周报，响应未携带人员字段。'),
    ]),
    group('compatibility', '兼容旧调用方', [
      leaf('aliases', '旧名兼容与撤销', {
        view: 'MCP 注册表', entries: ['数据工具旧前缀', '资讯工具旧前缀'],
        behavior: '旧名解析至同一只读工具，目录只展示九个规范名，停用时一并撤销。',
        steps: '配置两组旧前缀，枚举规范名，逐一解析旧名并在停用后复查。',
        redline: '别名冲突不能部分注册，已解析工具仍须在执行时检查访问资格。',
        benchmarks: ['旧接口平滑过渡且目录无重复。', '别名与规范名共享权限和生命周期。'],
        check: { source: 'mcp/index', suite: 'mcp', result: '真实注册表解析两组别名并执行样例读取，验证冲突、权限撤销和注销。' },
      }),
    ]),
  ]),
  group('governance', '权限与系统设置', [
    group('authorization', '逐次核验身份', [
      leaf('http', '十二个 HTTP 动作的实时授权', {
        view: '服务端动作', entries: httpActions.map(name => 'insightsWorkbench:' + name),
        behavior: '逐次查询 rolesUsers，以 activeRoleScope 收窄实际授权，核验失败默认拒绝。',
        steps: '使用无基础角色的管理员、仅有旧授权的会话和普通成员逐项调用，撤权后重读缓存页并模拟角色查询失败。',
        redline: '不得回退到会话声明的权限，普通读者不可同步或保存简报。',
        benchmarks: ['命名动作逐次核对数据库授权。', '角色收窄与撤权先于缓存读取。'],
        check: { source: 'roles', suite: 'actions', result: '驱动全部动作拒绝无授权身份，验证独立管理员、联合角色撤权和成员查询异常。' },
      }),
      leaf('isolation', '切换身份与缓存隔离', {
        view: '工作台会话', entries: ['根入口 / 切换工作台', '切换角色', '退出后重新登录'],
        behavior: '身份或角色变化后清空旧的在途读取及预取结果，个人台账仅按当前成员读取。',
        steps: '成员甲打开关注列表并挂起请求，切到成员乙后放行旧响应，再退出并重新登录。',
        redline: '禁止回显前一成员的关注、研判、转化和管理能力。',
        benchmarks: ['身份变化时撤销旧请求。', '个人缓存以成员和有效能力分区。'],
      }),
    ]),
    group('settings', '齿轮设置入口', [
      leaf('health', '分区同步健康度', {
        view: '同步状态表', entries: ['/insights/settings/sync', '设置齿轮 / 数据同步'],
        behavior: '按最近本地成功时间展示正常、滞后、待首次同步或读取失败，管理员可发起同步。',
        steps: '准备首次、滞后及失败分区，在读者与管理员之间切换，核对状态和可用操作。',
        redline: '失败优先于历史成功，不展示原始上游错误。',
        benchmarks: ['逐分区显示新鲜度。', '健康可见性与重建权限分离。'],
      }),
      leaf('settings-links', '接入说明与设置收口', {
        view: '外壳设置菜单', entries: ['右上角设置齿轮', '/insights/settings/access', '/insights/settings/follows'],
        behavior: '数据同步、只读数据与 MCP 接入、关注偏好统一从设置进入，业务导航保留七项。',
        steps: '从齿轮依次打开三个入口，检查八个只读分区、申请说明和本人偏好，再返回业务菜单。',
        redline: '接入示例仅用占位符，不得显示真实连接配置。',
        benchmarks: ['管理入口与日常浏览分开。', '接入说明按最小只读范围组织。'],
      }),
    ]),
  ]),
]);

const nodes = [ingestion, briefings, radar, personal, access];

export const INSIGHTS_BLUEPRINT_SPEC: BlueprintWorkbenchSpec = {
  id: 'insights', title: '洞察工作台', gatePolicy: 'pstack-v2', nodes,
  subtitle: '服务端证据使用合成数据联测。规划项包含待桌面验收的页面及后续功能。',
  domainNodes: nodes.map(({ id, title }) => ({ id, title })),
  domainRelations: [
    { from: ingestion.id, to: briefings.id, label: '动态与公告' },
    { from: ingestion.id, to: radar.id, label: '目录与分类' },
    { from: briefings.id, to: personal.id, label: '收藏与研判' },
    { from: radar.id, to: personal.id, label: '跨台提报' },
    { from: access.id, to: ingestion.id, label: '同步授权' },
    { from: access.id, to: briefings.id, label: '检索与只读工具' },
  ],
  architecture: {
    layers: [
      { id: 'shell', name: '交互层', responsibility: '统一访问业务页面与设置', components: ['外壳导航', '全局搜索', '详情抽屉', '系统蓝图'] },
      { id: 'service', name: '应用层', responsibility: '核验身份并限制读写入口', components: ['十二个 HTTP 动作', '九个只读 MCP 工具', '搜索适配器'] },
      { id: 'domain', name: '领域层', responsibility: '研判、汇编和跨台转化', components: ['事件聚合', '市场目录', '简报编制', '本体确认'] },
      { id: 'storage', name: '存储与集成层', responsibility: '维护镜像和个人记录', components: ['边缘只读接口', '分区水位', '宿主集合', '共享本体服务'] },
    ],
    stateMachines: [
      {
        id: 'sync', objectName: '分区同步任务', states: ['空闲', '读取', '提交', '失败'],
        transitions: [
          { from: '空闲', to: '读取', trigger: '定时或手动触发', guard: '没有在途轮次且分区获准' },
          { from: '读取', to: '提交', trigger: '完成所有分页', guard: '校验及清洗通过' },
          { from: '读取', to: '失败', trigger: '分区读取异常', guard: '未提交新水位' },
          { from: '提交', to: '空闲', trigger: '事务提交成功', guard: '原修订号匹配' },
          { from: '提交', to: '失败', trigger: '写入冲突或批次异常', guard: '本轮事务已回滚' },
          { from: '失败', to: '读取', trigger: '再次调度', guard: '从已提交的水位读取' },
        ],
        invariants: ['分区水位与镜像同事务提交', '一次只执行一个同步轮次'],
      },
      {
        id: 'conversion', objectName: '本体提报', states: ['待提交', '待确认', '处理中', '目标排队', '已完成', '失败'],
        transitions: [
          { from: '待提交', to: '待确认', trigger: '准备映射或消歧', guard: '来源有效且操作需要确认' },
          { from: '待确认', to: '处理中', trigger: '提交确认', guard: '当前用户和操作与有效确认一致' },
          { from: '待提交', to: '目标排队', trigger: '提交普通提报', guard: '无需本体确认且尚无完成回执' },
          { from: '处理中', to: '目标排队', trigger: '本体动作成功', guard: '记录匹配的本体引用' },
          { from: '处理中', to: '失败', trigger: '本体动作拒绝', guard: '仍持有当前处理租约' },
          { from: '失败', to: '待提交', trigger: '显式重试', guard: '原提报人及载荷匹配' },
          { from: '目标排队', to: '已完成', trigger: '目标服务接收提报', guard: '获得有效完成回执与目标引用' },
        ],
        invariants: ['排队不等于完成', '同一已完成提报不可重复写入'],
      },
    ],
    dataBoundaries: [
      { id: 'edge', objectName: '采集投影', singleSourceOfTruth: '边缘数据接口', readonlyConsumers: ['同步引擎'],
        contract: '仅消费八个分区，禁止写回，按投影规则清除个人信息。' },
      { id: 'local', objectName: '清洗后镜像', singleSourceOfTruth: '本地受控同步集合', readonlyConsumers: ['目录', '简报', '搜索', 'MCP'],
        contract: '仅同步引擎按分区提交，工具输出视为不可信外部内容。' },
      { id: 'identity', objectName: '成员授权', singleSourceOfTruth: '宿主角色成员关系', readonlyConsumers: ['工作台动作', '工具网关'],
        contract: '核实有效身份与角色范围，身份不明时拒绝。' },
      { id: 'staff', objectName: '个人关注、研判与提报', singleSourceOfTruth: '洞察个人台账', readonlyConsumers: ['本人列表', '本人概览'],
        contract: '归属从登录态派生，原生读取限定本人，禁止原生写入。' },
      { id: 'ontology', objectName: '映射、冲突与审计', singleSourceOfTruth: '共享本体服务', readonlyConsumers: ['洞察转化回执'],
        contract: '通过确认动作提报，台账保存引用，商机、对标和规划结果由目标服务负责。' },
    ],
    permissionMatrix: {
      rows: [
        { role: 'root / admin / insights_admin', objectName: '洞察业务', read: '公开投影、健康及本人台账', write: '同步、保存简报及本人动作',
          approve: '目标服务裁决', export: '无专用导出', personalApi: '仅本人' },
        { role: 'insights_reader / insights_viewer', objectName: '洞察业务', read: '公开投影、健康及本人台账', write: '本人关注、研判与提报',
          approve: '禁止', export: '无专用导出', personalApi: '仅本人' },
        { role: '获权 MCP 调用者', objectName: '镜像及已发布日报', read: '只读工具投影', write: '禁止',
          approve: '禁止', export: '无专用导出', personalApi: '禁止' },
        { role: '匿名、无授权或授权不可核实', objectName: '洞察动作', read: '禁止', write: '禁止',
          approve: '禁止', export: '禁止', personalApi: '禁止' },
      ],
      securityGuards: ['登录校验先于业务调用', '实时授权先于缓存命中', '原生写入受控', '确认不可跨人复用'],
    },
    qualityBaselines: [
      { id: 'freshness', dimension: '同步可靠性', targetOrRule: '启用后默认每 600 秒轮询，禁止重叠', fallbackOrRollback: '保留已提交水位，按失败分区重试' },
      { id: 'privacy', dimension: '个人信息', targetOrRule: '入库清洗并在读取历史投影时复核', fallbackOrRollback: '丢弃不安全字段或拒绝记录' },
      { id: 'latency', dimension: '搜索响应', targetOrRule: '桌面首批有效结果目标低于 200 ms，尚待实测', fallbackOrRollback: '遵守外壳截止时间，报告截断和局部失败' },
      { id: 'membership', dimension: '身份隔离', targetOrRule: '以当前授权范围限制每次操作', fallbackOrRollback: '核验失败立即拒绝，身份变化清理旧结果' },
      { id: 'delivery', dimension: '转化一致性', targetOrRule: '按业务键去重并核对目标回执', fallbackOrRollback: '未接入保留排队，失败由原提交人重试' },
    ],
    adrs: [
      { id: 'mirror', topic: '上游隔离', decision: '先同步公开投影再查询本地镜像', rejectedAlternatives: '桌面或工具直连采集源' },
      { id: 'tools', topic: '工具兼容', decision: '规范名和旧名解析到同一只读工具', rejectedAlternatives: '维护独立旧版授权逻辑' },
      { id: 'ownership', topic: '跨台归属', decision: '本体服务处理确认与审计，目标服务接收提报', rejectedAlternatives: '直接写其他工作台的业务表' },
      { id: 'navigation', topic: '设置入口', decision: '沿用外壳齿轮和蓝图注册表', rejectedAlternatives: '为设置和蓝图增加一级业务菜单' },
    ],
  },
};
