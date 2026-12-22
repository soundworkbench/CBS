import { domain } from './domain';

export const lead = domain('lead', '线索管理', 'leads', [
  ['intake', '线索接入', 'RecordDetailLayout',
    ['capture', '录入', ['crm.lead.create', '新建线索', '来源与产品线齐备后生成线索编号。'],
      ['crm.lead.import', '批量导入', '预检逐行列出缺失字段和重复记录。']],
    ['quality', '查重', ['crm.lead.match', '候选匹配', '仅对可见候选展示匹配依据。'],
      ['crm.lead.merge', '合并线索', '合并前确认字段取舍并保留来源关系。']]],
  ['dispatch', '线索分配', 'HierarchyTreeTable',
    ['route', '路由', ['crm.lead.route', '规则分发', '按产品线和优先级命中一条生效规则。'],
      ['crm.lead.unmatched', '未命中队列', '无匹配规则时进入待分配队列。']],
    ['accept', '接收', ['crm.lead.assign', '指定负责人', '只列出同产线可接收成员。'],
      ['crm.lead.accept', '接收确认', '登记首次接收时间且重复操作不覆盖。']]],
  ['progress', '线索推进', 'InlineStatusSelect',
    ['qualify', '评估', ['crm.lead.score', '意向评级', '评级同时展示最近一次判断依据。'],
      ['crm.lead.qualify', '确认有效', '满足必填条件后方可转为有效。']],
    ['convert', '转化', ['crm.lead.convert', '转为客户', '转化后回链客户且重复提交不重复建档。']],
    ['close', '关闭', ['crm.lead.disqualify', '标记无效', '记录无效原因并停止后续催办。']]],
]);
