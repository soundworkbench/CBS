import { domain } from './domain';

export const collaboration = domain('collaboration', '跟进协作', 'today', [
  ['activity', '跟进记录', 'RecordDetailLayout',
    ['log', '记录', ['crm.collaboration.note', '跟进纪要', '纪要关联业务对象和实际发生时间。'],
      ['crm.collaboration.file', '跟进附件', '预览附件时重新核对所属对象权限。']],
    ['visit', '拜访', ['crm.collaboration.plan', '预约拜访', '同一参与人时段冲突时给出提示。'],
      ['crm.collaboration.result', '拜访结果', '完成拜访后可回查结论与后续安排。']]],
  ['tasks', '任务协作', 'InlineStatusSelect',
    ['dispatch', '指派', ['crm.collaboration.task', '下达任务', '任务绑定可见业务对象与截止时间。'],
      ['crm.collaboration.delegate', '委派任务', '委派时校验接收人当前权限。']],
    ['complete', '反馈', ['crm.collaboration.complete', '提交结果', '完成后停止未完成提醒。'],
      ['crm.collaboration.reopen', '重新打开', '重新打开时保留上一轮完成记录。']]],
  ['messages', '共享通知通道', 'SavedViewsBar',
    ['inbox', '收件', ['crm.collaboration.mention', '提及通知', '仅向可访问关联记录的成员发送通知。'],
      ['crm.collaboration.dedupe', '重复抑制', '同一业务事件重放时不重复投递。']],
    ['remind', '催办', ['crm.collaboration.remind', '任务催办', '催办前重新计算当前责任人。']],
    ['receipt', '回执', ['crm.collaboration.receipt', '投递状态', '区分已排队、已投递和失败状态。']]],
]);
