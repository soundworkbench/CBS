import { domain } from './domain';

export const focus = domain('focus', '今日聚焦', 'today', [
  ['agenda', '个人日程', 'SavedViewsBar',
    ['tasks', '待办', ['crm.focus.today', '当日待办', '按到期时间排列本人今日任务。'],
      ['crm.focus.overdue', '逾期事项', '单列过期未完成事项并显示逾期天数。']],
    ['calendar', '日程', ['crm.focus.visits', '拜访计划', '按当地日期展示拜访时段和客户。'],
      ['crm.focus.reminders', '到期提醒', '同一任务同一轮只提醒一次。']]],
  ['signals', '销售动态', 'RecordDetailLayout',
    ['new', '新分配', ['crm.focus.new-leads', '新线索', '展示新分配且尚未接触的线索。'],
      ['crm.focus.handoffs', '待交接', '待接收事项关联原交接单。']],
    ['risk', '风险', ['crm.focus.stalled', '停滞商机', '按最后推进日期计算停滞时长。'],
      ['crm.focus.expiring', '回收预警', '标明预计回收时间及适用规则。']]],
  ['overview', '进展概览', 'HierarchyTreeTable',
    ['goals', '目标', ['crm.focus.goal', '目标达成', '展示当期目标和已完成金额。'],
      ['crm.focus.gap', '差额分析', '缺少目标时不计算完成率。']],
    ['funnel', '漏斗', ['crm.focus.funnel', '阶段漏斗', '按当前阶段去重统计在途商机。'],
      ['crm.focus.conversion', '转化趋势', '按同期线索批次计算转化比例。']],
    ['team', '团队', ['crm.focus.team', '团队汇总', '逐级展开可见小组的工作量。']]],
]);
