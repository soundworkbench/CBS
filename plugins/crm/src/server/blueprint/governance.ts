import { domain } from './domain';

export const governance = domain('governance', '权限与规则', 'today', [
  ['identity', '身份范围', 'HierarchyTreeTable',
    ['membership', '成员', ['crm.governance.roles', '角色核对', '按当前宿主成员关系核实角色。'],
      ['crm.governance.org', '组织归一', '仅按明确映射归并跨地部门和小组。']],
    ['scope', '数据范围', ['crm.governance.product-line', '产品线限制', '逐条验证角色、动作与产品线组合。'],
      ['crm.governance.impersonate', '只读透视', '透视期间所有写入动作均被拒绝。']]],
  ['rules', '业务规则', 'RecordDetailLayout',
    ['routing', '分配规则', ['crm.governance.priority', '规则优先级', '按生效状态和优先级选择分配规则。'],
      ['crm.governance.preview', '规则试算', '试算仅展示命中路径且不变更归属。']],
    ['pool', '公海规则', ['crm.governance.idle', '回收周期', '仅正整数天数可作为回收周期。'],
      ['crm.governance.limit', '额度配置', '不同产品线独立维护领取上限。']]],
  ['control', '操作治理', 'SavedViewsBar',
    ['approval', '审批', ['crm.governance.separation', '职责分离', '申请人与审批人相同时禁止通过。'],
      ['crm.governance.version', '并发校验', '版本过期时拒绝覆盖已生效变更。']],
    ['audit', '审计', ['crm.governance.audit', '共享审计底座', '业务修改与审计记录同事务提交。']],
    ['export', '导出', ['crm.governance.export', '受控导出', '导出前复核可见字段和数据范围。']]],
]);
