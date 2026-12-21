import type { BlueprintArchitectureSpec, BlueprintFeatureNode } from '@soundworkbench/workbench-kit/blueprint';
import type { RegisteredBlueprint } from '../../../../workbench-shell/src/shared/server-registry';

import { growth } from './growth';
import { planning } from './planning';
import { projects } from './projects';
import { engineering } from './engineering';
import { platform } from './platform';

function domain(id: string, title: string, children: BlueprintFeatureNode[]): BlueprintFeatureNode {
  return { id, title, viewForm: '分组导航', tabs: [], children };
}

function architecture(): BlueprintArchitectureSpec {
  const stages = [
    'C1 商业立项', 'C2 客户原话与初版基线', 'C3 冻结基线与架构契约',
    'C4 详设实测与早期售前', 'C5 试产认证与资料母版', 'C6 量产主档与上市工具包',
  ];
  const pending = '变更标黄待同步';
  return {
    layers: [
      { id: 'shell', name: '共享外壳', responsibility: '根据当前身份组织入口', components: ['工作台切换', '侧栏', '个人菜单'] },
      { id: 'view', name: '业务视图', responsibility: '呈现当前项目和产品的状态', components: ['看板', '台账', '详情抽屉'] },
      { id: 'service', name: '领域服务', responsibility: '校验操作权限和状态转换', components: ['项目范围', '评审规则', '变更控制'] },
      { id: 'ai-execution', name: '双容器智能执行层', responsibility: '按节点隔离助手会话，源码任务仅在办公内网执行',
        components: ['工作伙伴隔离短容器', '内网源码构建 Runner 容器'], boundaryNote: '规划中，起草与冷读评审使用物理隔离的实例。' },
      { id: 'storage', name: '数据存储', responsibility: '保存业务记录与审计轨迹', components: ['宿主集合', '事务', '版本快照'] },
    ],
    stateMachines: [{
      id: 'change-review', objectName: '工程变更单', description: '从提交到评审决议',
      states: ['草稿', '评审中', '已驳回', '待推上游'],
      transitions: [
        { from: '草稿', to: '评审中', trigger: '提交', guard: '当前状态允许提交' },
        { from: '评审中', to: '已驳回', trigger: '驳回', guard: '具有评审权限' },
        { from: '评审中', to: '待推上游', trigger: '批准', guard: '审批人与发起人分离' },
      ],
      invariants: ['禁止跳过评审直接批准', '批准不代表上游已生效'],
    }, {
      id: 'project-dossier', objectName: '项目共享定稿档案袋', description: '按阶段封存定稿，工程变更只刷新受影响的引用。',
      states: [...stages, pending],
      transitions: [
        ...stages.slice(1).map((to, index) => ({
          from: stages[index], to, trigger: '下一阶段交付物定稿', guard: '引用已同步，交付物齐套且真人签核通过',
        })),
        ...stages.flatMap(stage => [
          { from: stage, to: pending, trigger: '工程变更获批', guard: '命中依赖图谱，记录原阶段与版本' },
          { from: pending, to: stage, trigger: '增量刷新完成', guard: '仅返回原阶段，全部差异已同步并经真人复核' },
        ]),
      ],
      invariants: ['定稿按项目和版本只读封存', '标黄期间禁止推进阶段或对外发布', 'AI 预审不能替代真人签核'],
    }],
    dataBoundaries: [
      { id: 'membership', objectName: '成员角色', singleSourceOfTruth: '宿主角色关系', readonlyConsumers: ['共享外壳', '访问控制'],
        contract: '按请求核对已授角色，目录异常时拒绝提权。' },
      { id: 'materials', objectName: '物料主数据', singleSourceOfTruth: '上游物料主档', readonlyConsumers: ['物料器件', '工程BOM'],
        contract: '通过物料编码关联同步副本，查询不得回写主档。' },
      { id: 'source-boundary', objectName: '办公内网源码与外部工作台边界', singleSourceOfTruth: '办公内网受控源码库与锁定规格',
        readonlyConsumers: ['内网源码构建 Runner 容器'],
        contract: '内网只读编译，源码和日志不得出网。外部工作台仅接收白名单内经人工核准的脱敏结果。' },
    ],
    permissionMatrix: {
      rows: [
        { role: '项目只读成员', objectName: '研发任务', read: '限可见项目', write: '禁止', approve: '禁止', export: '另行校验', personalApi: '限本人可读范围' },
        { role: '预研负责人', objectName: '预研文档', read: '需匹配负责人身份', write: '仅授权动作', approve: '无审批入口', export: '下载时复核身份', personalApi: '逐次核验负责人' },
        { role: '变更审批人', objectName: '工程变更单', read: '按业务授权', write: '限评审动作', approve: '禁止自批', export: '另行校验', personalApi: '不开放审批' },
        { role: '节点 AI 助手与物理隔离冷读红队评审', objectName: '项目定稿档案袋与送审快照',
          read: '按项目与节点授权，红队只读送审快照且隔离起草上下文', write: '助手仅写授权草稿，红队禁止写入',
          approve: '仅辅助预审，最终放行权归真人', export: '禁止自行外发', personalApi: 'MCP 逐次核验本人、项目与节点最小权限' },
      ],
      securityGuards: ['菜单可见性不能替代接口鉴权', '切换身份时丢弃旧请求结果', '公开规格仅引用合成用例'],
    },
    qualityBaselines: [
      { id: 'identity', dimension: '身份隔离', targetOrRule: '每次引导独立判定负责人', fallbackOrRollback: '身份不可核实时返回静态菜单' },
      { id: 'updates', dimension: '并发写入', targetOrRule: '更新前核对锁版本', fallbackOrRollback: '冲突时拒绝覆盖，刷新后重新核对' },
      { id: 'evidence', dimension: '验收证据', targetOrRule: '原子功能具备四段契约和可定位用例', fallbackOrRollback: '证据不全时撤销闭环标记' },
      { id: 'ai-prefill', dimension: 'AI 预填防幻觉与最小权限边界',
        targetOrRule: '逐字段标明来源版本，预研必填物理局限、代价与降级备选方案，工具调用逐次核权',
        fallbackOrRollback: '无据留空交由人工核实，权限无法确认时拒绝执行并记录审计' },
    ],
    adrs: [
      { id: 'navigation', topic: '预研入口', decision: '服务端按请求追加规划子项', rejectedAlternatives: '改写全局菜单或按管理员角色放行' },
      { id: 'blueprint', topic: '蓝图入口', decision: '共享外壳统一发现和展示蓝图', rejectedAlternatives: '在工作台设置中重复注册' },
      { id: 'ai-orchestration', topic: '前台单入口唯一助手与后台三类执行体、节点专业技能模板包解耦',
        decision: '节点自动挂载唯一助手，后台按任务选择起草助手、物理隔离冷读红队或内网构建 Runner，独立加载节点专业技能模板包。',
        rejectedAlternatives: '由用户选择多个助手、起草与评审共用会话或将源码传给外部执行体' },
    ],
    trimmed: ['不展示真实账号或业务样本', '不将单元测试当作上线验收'],
  };
}

export function buildRdBlueprintSpec(): RegisteredBlueprint {
  const nodes = [
    domain('biz', '经营增长', growth()),
    domain('plan', '产品规划', planning()),
    domain('dev', '研发项目', projects()),
    domain('eng', '工程数据', engineering()),
    domain('platform', '平台底座', platform()),
  ];
  return {
    id: 'plm', title: '产品工作台系统蓝图', version: 'v6.2', updatedAt: '2026-12-21',
    gatePolicy: 'pstack-v2',
    subtitle: '角色矩阵列出验收预期。单测仅计 L1，真实环境核验通过后方可闭环。',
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
