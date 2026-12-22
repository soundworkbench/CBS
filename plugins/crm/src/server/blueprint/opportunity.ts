import { domain } from './domain';

export const opportunity = domain('opportunity', '商机管理', 'opportunities', [
  ['pipeline', '商机管道', 'SavedViewsBar',
    ['register', '报备', ['crm.opportunity.create', '商机建档', '客户和产品线相符后生成商机。'],
      ['crm.opportunity.source', '来源回溯', '显示转化线索和首次触达渠道。']],
    ['view', '看板', ['crm.opportunity.board', '阶段看板', '按阶段分栏汇总商机数量。'],
      ['crm.opportunity.views', '个人视图', '按身份隔离已保存的筛选条件。']]],
  ['track', '阶段推进', 'InlineStatusSelect',
    ['milestone', '里程碑', ['crm.opportunity.stage', '阶段变更', '校验必要资料后仅允许合法流转。'],
      ['crm.opportunity.history', '阶段历史', '保留变更前后阶段和停留时长。']],
    ['plan', '行动计划', ['crm.opportunity.next-step', '下一步计划', '指定负责人和下一次行动时间。'],
      ['crm.opportunity.risks', '风险记录', '未解除风险持续显示在商机详情。']]],
  ['outcome', '预测与结案', 'RecordDetailLayout',
    ['forecast', '预测', ['crm.opportunity.forecast', '预计成交', '按预计签约月归集在途金额。'],
      ['crm.opportunity.weighted', '加权预测', '按阶段概率折算金额并区分币种。']],
    ['won', '赢单', ['crm.opportunity.win', '确认赢单', '成交凭据完备后从在途预测移除。']],
    ['lost', '输单', ['crm.opportunity.loss', '输单复盘', '结案时记录原因并保留竞争分析。']]],
]);
