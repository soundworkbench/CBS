import { domain } from './domain';

export const pool = domain('pool', '公海管理', 'pool', [
  ['browse', '公海资源', 'SavedViewsBar',
    ['inventory', '资源', ['crm.pool.leads', '公海线索', '展示本产线可领取线索的脱敏摘要。'],
      ['crm.pool.customers', '公海客户', '公海客户列表隐藏私人联系信息。']],
    ['filter', '筛选', ['crm.pool.filters', '资源筛选', '按来源和入池时间缩小候选范围。'],
      ['crm.pool.age', '入池时长', '按最近一次入池时间计算天数。']]],
  ['claim', '资源领取', 'RecordDetailLayout',
    ['check', '资格', ['crm.pool.quota', '领取额度', '按当前生效规则显示剩余额度。'],
      ['crm.pool.eligibility', '领取校验', '不满足保护期要求时说明不可领取原因。']],
    ['take', '领取', ['crm.pool.claim', '自主领取', '并发领取同一资源时只有一人成功。'],
      ['crm.pool.assign', '定向分配', '分配完成后从公海移除该资源。']]],
  ['return', '退回与回收', 'InlineStatusSelect',
    ['release', '退回', ['crm.pool.release', '主动退回', '提交退回原因后撤销专属归属。'],
      ['crm.pool.review', '退回审核', '审批人不能处理本人发起的退回。']],
    ['recycle', '回收', ['crm.pool.recycle', '到期回收', '回收前复查近期活动和最新版本。']],
    ['protect', '保护', ['crm.pool.protect', '保护期申请', '批准后在保护期内排除自动回收。']]],
]);
