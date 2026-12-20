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
    domain('biz', '经营增长', growth()),
    domain('plan', '产品规划', planning()),
    domain('dev', '研发项目', projects()),
    domain('eng', '工程数据', engineering()),
    domain('platform', '平台底座', platform()),
  ];
  return {
    id: 'plm', title: '产品工作台系统蓝图', version: 'v6.1', updatedAt: '2026-12-21',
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
