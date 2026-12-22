import { domain } from './domain';

export const customer = domain('customer', '客户管理', 'customers', [
  ['profile', '客户档案', 'RecordDetailLayout',
    ['base', '基本信息', ['crm.customer.profile', '客户主档', '按唯一编号关联客户信息与状态。'],
      ['crm.customer.classify', '客户分级', '展示当前等级与最近生效日期。']],
    ['people', '联系人', ['crm.customer.contacts', '联系人管理', '默认隐藏未授权的联系方式。'],
      ['crm.customer.primary', '首要联系人', '同一客户至多保留一个首要联系人。']]],
  ['relations', '关系管理', 'HierarchyTreeTable',
    ['hierarchy', '层级', ['crm.customer.hierarchy', '客户层级', '展开上下级关系并阻止循环挂接。'],
      ['crm.customer.related', '关联客户', '双向查询关联关系时分别校验可见性。']],
    ['coverage', '负责关系', ['crm.customer.owner', '客户归属', '按产品线展示生效的负责人。'],
      ['crm.customer.share', '协作授权', '到期后移除协作成员的临时访问。']]],
  ['lifecycle', '客户经营', 'SavedViewsBar',
    ['history', '往来', ['crm.customer.timeline', '跟进时间轴', '按业务发生时间倒序排列活动。'],
      ['crm.customer.deals', '商机汇总', '从客户进入其可见商机明细。']],
    ['health', '健康度', ['crm.customer.inactive', '沉默客户', '列出超过指定周期没有有效活动的客户。']],
    ['handoff', '交接', ['crm.customer.transfer', '转交客户', '接收后原负责人失去专属访问范围。']]],
]);
