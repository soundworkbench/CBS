import type { BlueprintFeatureNode, BlueprintWorkbenchSpec } from '@soundworkbench/workbench-kit/blueprint';
import { CRM_ROLES, ROLE_LABELS, type CrmRole } from '../shared/roles';
import { domains } from './catalog';

const readScope: Record<CrmRole, string> = {
  crm_admin: '授权产品线', crm_mgmt: '授权产品线', crm_product_lead: '所管产品线',
  crm_dept_head: '归一部门', crm_team_lead: '部门内团队', crm_sales: '本人负责',
  crm_marketing: '所在区域', crm_ops_channel: '所在区域', crm_viewer: '本人只读',
};

function feature(domain: string, path: string, scene: string, key: string,
  title: string, behavior: string): BlueprintFeatureNode {
  const page = path + ' · ' + scene;
  const tool = key.startsWith('mcp-');
  const drawer = title.includes('抽屉');
  const sync = key.includes('erp') || key.endsWith('sync');
  const entryCoverage = {
    page,
    drawer: drawer ? title : '不适用',
    detail: scene + ' / ' + title,
    mcp: tool ? '统一工具目录 · ' + title : '不适用',
    sync: sync ? '上游只读同步' : '不适用',
  };
  const isLeadsDelivered = domain === 'crm.leads';
  return {
    id: domain + '.' + key, title, summary: behavior,
    status: isLeadsDelivered ? 'in_progress' : 'planned',
    evidenceTier: isLeadsDelivered ? 'L1' : 'L0',
    viewForm: tool ? '工具目录' : drawer ? '侧边抽屉' : scene,
    tabs: ['概览', '明细', '验证'],
    coveredPaths: isLeadsDelivered
      ? [
        'plugins/crm/src/shared/leads.ts',
        'plugins/crm/src/server/leads-schema.ts',
        'plugins/crm/src/server/leads-service.ts',
        'plugins/crm/src/server/leads-actions.ts',
        'plugins/crm/src/client/LeadsPage.tsx',
      ]
      : ['plugins/crm/src/server/catalog.ts', 'plugins/crm/src/server/blueprint.ts'],
    entryCoverage,
    contract: {
      observableBehaviors: [behavior],
      userEntrypoints: Object.values(entryCoverage).filter(entry => entry !== '不适用'),
      preconditionsAndSteps: [
        '准备两组归属不同的样例，以有权成员打开' + page + '，执行「' + title + '」并核对结果。',
        '切换到范围外成员，重复相同步骤并检查可见内容。',
      ],
      knownPitfallsAndRedlines: [
        '「' + title + '」不得沿用上一成员的数据或权限。',
        sync ? '上游不可用时不得用空值覆盖已有记录。' : '授权失败时不得回显受限明细或改变业务状态。',
      ],
    },
    benchmarks: [
      { id: 'bm-1', era: 'gen3', product: '任务视图', summary: '在' + scene + '中直接核对「' + title + '」的操作条件与结果。' },
      { id: 'bm-2', era: 'gen3', product: '权限视图', summary: '按成员范围解释「' + title + '」的可用性与限制。' },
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
        write: role === 'crm_viewer' ? '禁止' : '仅限已授权动作',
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
