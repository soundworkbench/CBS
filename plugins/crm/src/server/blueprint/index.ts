import type { BlueprintArchitectureSpec, BlueprintWorkbenchSpec } from '@soundworkbench/workbench-kit/blueprint';
import { crmRoles, type CrmRole } from '../../shared/roles';
import { policy } from '../auth';
import { collaboration } from './collaboration';
import { customer } from './customer';
import { focus } from './focus';
import { governance } from './governance';
import { lead } from './lead';
import { opportunity } from './opportunity';
import { pool } from './pool';

function architecture(): BlueprintArchitectureSpec {
  const scopes = { self: '本人', team: '本组', department: '本部门', line: '本产品线' };
  return {
    layers: [
      { id: 'shell', name: '共享外壳', responsibility: '登录与切台', components: ['Sidebar', 'SidebarInset'] },
      { id: 'ui', name: '业务视图', responsibility: '展示按身份过滤的业务记录',
        components: ['RecordDetailLayout', 'InlineStatusSelect', 'SavedViewsBar', 'HierarchyTreeTable'] },
      { id: 'services', name: '业务服务', responsibility: '校验操作与归属变更', components: ['角色鉴权', '线索路由', '公海回收'] },
      { id: 'storage', name: '数据层', responsibility: '保存规则与成员范围', components: ['宿主角色', '业务扩展表', '共享审计底座'] },
    ],
    stateMachines: [{
      id: 'lead', objectName: '线索', states: ['待分配', '跟进中', '已转化', '公海'],
      transitions: [
        { from: '待分配', to: '跟进中', trigger: '接收', guard: '负责人具备该产线权限' },
        { from: '跟进中', to: '已转化', trigger: '建立客户', guard: '通过查重和资格校验' },
        { from: '跟进中', to: '公海', trigger: '超期回收', guard: '无有效保护期' },
        { from: '公海', to: '跟进中', trigger: '领取', guard: '额度充足且版本一致' },
      ],
      invariants: ['同一产线仅有一个有效负责人', '已转化线索禁止重复领取'],
    }],
    dataBoundaries: [
      { id: 'membership', objectName: '角色授权', singleSourceOfTruth: '宿主成员关系', readonlyConsumers: ['销售工作台'],
        contract: '每个请求复核当前角色和成员关系，业务规则不能授予宿主角色。' },
      { id: 'product', objectName: '产品线', singleSourceOfTruth: '上游产品目录', readonlyConsumers: ['销售路由', '公海'],
        contract: '仅引用产品线标识，禁止回写目录。' },
    ],
    permissionMatrix: {
      rows: (Object.keys(crmRoles) as CrmRole[]).map(key => {
        const { scope, actions } = policy[key];
        return { role: crmRoles[key], objectName: '销售业务', read: scopes[scope],
          write: actions.includes('write') ? scopes[scope] : actions.includes('configure') ? '限规则配置' : '禁止',
          approve: actions.includes('approve') ? '限他人申请' : '禁止', export: '禁止', personalApi: '未开放' };
      }),
      securityGuards: ['授权逐产品线匹配', '管理员透视只读', '禁止自批', '查询失败拒绝访问'],
    },
    qualityBaselines: [
      { id: 'concurrency', dimension: '归属一致性', targetOrRule: '更新前核对版本', fallbackOrRollback: '冲突时回滚并刷新' },
      { id: 'session', dimension: '身份隔离', targetOrRule: '切台后丢弃旧响应', fallbackOrRollback: '无法确认身份时隐藏数据' },
    ],
    adrs: [
      { id: 'identity', topic: '身份管理', decision: '复用宿主成员关系', rejectedAlternatives: '复制成员和角色目录' },
      { id: 'entry', topic: '蓝图入口', decision: '通过外壳统一展示', rejectedAlternatives: '新增业务侧栏菜单' },
    ],
    trimmed: ['本批仅提供工作区占位与访问核验，业务操作尚未开放。'],
  };
}

export function buildCrmBlueprintSpec(): BlueprintWorkbenchSpec {
  const nodes = [focus, lead, customer, opportunity, pool, collaboration, governance];
  return {
    id: 'crm', title: '销售工作台', gatePolicy: 'pstack-v2', nodes, architecture: architecture(),
    domainNodes: nodes.map(({ id, title }) => ({ id, title })),
    domainRelations: [
      { from: 'lead', to: 'customer', label: '转化' },
      { from: 'customer', to: 'opportunity', label: '商机报备' },
      { from: 'pool', to: 'lead', label: '领取' },
      { from: 'collaboration', to: 'focus', label: '待办' },
      { from: 'governance', to: 'pool', label: '规则约束' },
    ],
  };
}
