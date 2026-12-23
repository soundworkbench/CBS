// Auto-generated neutral standard IPD template (产品开发流程, 6 stages / 148 nodes / 21 reviews / 193 deliverables).
import type { IpdTemplateDeliverableSpec, IpdTemplateNode, IpdTemplatePhase } from './types';

export const PRODUCT_DEV_FLOW_TEMPLATE_KEY = 'ipd_product_dev_flow_20260923';
export const PRODUCT_DEV_FLOW_TEMPLATE_NAME = '产品开发流程';
export const PRODUCT_DEV_FLOW_TEMPLATE_VERSION = '20260923';

export const PRODUCT_DEV_FLOW_PHASES: readonly IpdTemplatePhase[] = [
  {
    "key": "charter",
    "label": "立项",
    "order": 1
  },
  {
    "key": "concept",
    "label": "概念",
    "order": 2
  },
  {
    "key": "plan",
    "label": "计划",
    "order": 3
  },
  {
    "key": "develop",
    "label": "开发",
    "order": 4
  },
  {
    "key": "verify",
    "label": "验证",
    "order": 5
  },
  {
    "key": "release",
    "label": "发布",
    "order": 6
  }
];

export const PRODUCT_DEV_FLOW_ROLES: readonly string[] = [
  "ID代表",
  "产品经理",
  "品质代表",
  "工程代表",
  "市场经理",
  "测试代表",
  "生产",
  "硬件代表",
  "系统工程师",
  "结构代表",
  "软件代表",
  "采购代表",
  "销售代表",
  "项目经理"
];

export const PRODUCT_DEV_FLOW_NODES: readonly IpdTemplateNode[] = [
  {
    "nodeKey": "node_1_1",
    "code": "1.1",
    "name": "产品初步构想",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 1,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [],
    "successors": [
      "node_1_2"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "产品初步构想/机会说明"
    ]
  },
  {
    "nodeKey": "node_1_2",
    "code": "1.2",
    "name": "初步市场分析",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 2,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_1_1"
    ],
    "successors": [
      "node_1_3",
      "node_1_4"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "初步市场分析"
    ]
  },
  {
    "nodeKey": "node_1_3",
    "code": "1.3",
    "name": "产品定位及战略目标",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 3,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_1_2"
    ],
    "successors": [
      "node_1_7"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "产品定位及战略目标"
    ]
  },
  {
    "nodeKey": "node_1_4",
    "code": "1.4",
    "name": "初步竞争分析",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 4,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_1_2"
    ],
    "successors": [
      "node_1_5"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "初步竞争分析"
    ]
  },
  {
    "nodeKey": "node_1_5",
    "code": "1.5",
    "name": "产品初步功能性能设定",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 5,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_1_4"
    ],
    "successors": [
      "node_1_6",
      "node_1_10"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "初步功能性能清单"
    ]
  },
  {
    "nodeKey": "node_1_6",
    "code": "1.6",
    "name": "产品卖点初步设计",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 6,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_1_5"
    ],
    "successors": [
      "node_1_7"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "产品卖点初稿"
    ]
  },
  {
    "nodeKey": "node_1_7",
    "code": "1.7",
    "name": "初步销售策略制定",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 7,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_1_6",
      "node_1_3"
    ],
    "successors": [
      "node_1_8"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "初步销售策略"
    ]
  },
  {
    "nodeKey": "node_1_8",
    "code": "1.8",
    "name": "初步销量预测及承诺",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 8,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_1_7"
    ],
    "successors": [
      "node_1_9"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "初步销量预测及承诺"
    ]
  },
  {
    "nodeKey": "node_1_9",
    "code": "1.9",
    "name": "初步成本需求",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 9,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_1_8"
    ],
    "successors": [
      "node_1_11"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "目标成本初稿"
    ]
  },
  {
    "nodeKey": "node_1_10",
    "code": "1.10",
    "name": "初步进度需求",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 10,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_1_5"
    ],
    "successors": [
      "node_1_12"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 1,
    "deliverables": [
      "阶段进度计划"
    ]
  },
  {
    "nodeKey": "node_1_11",
    "code": "1.11",
    "name": "产品三年财务目标初步分析",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 11,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_1_9"
    ],
    "successors": [
      "node_1_12"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "三年财务目标初稿"
    ]
  },
  {
    "nodeKey": "node_1_12",
    "code": "1.12",
    "name": "编制产品开发项目任务书",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 12,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_1_10",
      "node_1_11"
    ],
    "successors": [
      "node_1_13"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "产品开发项目任务书"
    ]
  },
  {
    "nodeKey": "node_1_13",
    "code": "1.13",
    "name": "市场立项（任务书评审）",
    "phaseKey": "charter",
    "phaseLabel": "立项",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "产品经理",
    "order": 13,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "立项",
    "predecessors": [
      "node_1_12"
    ],
    "successors": [
      "node_2_1",
      "node_2_2",
      "node_2_3",
      "node_2_4"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "决策评审/研发一级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "DCP",
    "durationDays": 1,
    "deliverables": [
      "产品开发项目任务书",
      "市场立项评审决议"
    ],
    "foolproofTip": "市场调研/立项评审"
  },
  {
    "nodeKey": "node_2_1",
    "code": "2.1",
    "name": "组建概念阶段项目团队",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 14,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_1_13"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 1,
    "deliverables": [
      "项目团队"
    ]
  },
  {
    "nodeKey": "node_2_2",
    "code": "2.2",
    "name": "制定项目一级计划",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 15,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_1_13"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "项目一级计划"
    ]
  },
  {
    "nodeKey": "node_2_3",
    "code": "2.3",
    "name": "制定营销领域二级计划",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 16,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_1_13"
    ],
    "successors": [
      "node_2_5"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "项目营销二级计划"
    ]
  },
  {
    "nodeKey": "node_2_4",
    "code": "2.4",
    "name": "市场细分",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 17,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_1_13"
    ],
    "successors": [
      "node_2_5"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": []
  },
  {
    "nodeKey": "node_2_5",
    "code": "2.5",
    "name": "编制客户需求调研计划",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 18,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_2_3",
      "node_2_4"
    ],
    "successors": [
      "node_2_6"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "客户调研计划"
    ]
  },
  {
    "nodeKey": "node_2_6",
    "code": "2.6",
    "name": "编制产品早期售前胶片",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 19,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_2_5"
    ],
    "successors": [
      "node_2_7",
      "node_2_8"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "售前胶片"
    ]
  },
  {
    "nodeKey": "node_2_7",
    "code": "2.7",
    "name": "重点客户 A 需求调研",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 20,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_2_6"
    ],
    "successors": [
      "node_2_9",
      "node_2_10",
      "node_2_11"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [],
    "foolproofTip": "模板占位符：立项后按实际重点客户名称替换"
  },
  {
    "nodeKey": "node_2_8",
    "code": "2.8",
    "name": "重点客户 B 需求调研",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 21,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_2_6"
    ],
    "successors": [
      "node_2_9",
      "node_2_10",
      "node_2_11"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [],
    "foolproofTip": "模板占位符：立项后按实际重点客户名称替换"
  },
  {
    "nodeKey": "node_2_9",
    "code": "2.9",
    "name": "目标客户及决策链识别",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 22,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_2_7",
      "node_2_8"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "目标客户清单及需求总结"
    ]
  },
  {
    "nodeKey": "node_2_10",
    "code": "2.10",
    "name": "标杆/竞品应用场景分析",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 23,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_2_7",
      "node_2_8"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "竞争分析及策略"
    ]
  },
  {
    "nodeKey": "node_2_11",
    "code": "2.11",
    "name": "客户需求分析",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 24,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_2_7",
      "node_2_8"
    ],
    "successors": [
      "node_2_12",
      "node_2_13"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "客户需求分析"
    ]
  },
  {
    "nodeKey": "node_2_12",
    "code": "2.12",
    "name": "需求映射",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 25,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_2_11"
    ],
    "successors": [
      "node_2_14"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "需求映射表（产品功能技术指标）"
    ]
  },
  {
    "nodeKey": "node_2_13",
    "code": "2.13",
    "name": "客户价值及产品卖点设计（BAFF）",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 26,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_2_11"
    ],
    "successors": [
      "node_2_14",
      "node_2_15"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "产品卖点设计（BAF）"
    ]
  },
  {
    "nodeKey": "node_2_14",
    "code": "2.14",
    "name": "销量预测",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 27,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_2_13",
      "node_2_12"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "销量预测"
    ]
  },
  {
    "nodeKey": "node_2_15",
    "code": "2.15",
    "name": "确定产品四个基线（初版）",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 28,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_2_13"
    ],
    "successors": [
      "node_2_16"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "市场基线",
      "功能基线",
      "时间基线",
      "成本基线"
    ]
  },
  {
    "nodeKey": "node_2_16",
    "code": "2.16",
    "name": "编制市场评审报告",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 29,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_2_15"
    ],
    "successors": [
      "node_2_17"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "确定产品四个基线（初版）",
      "市场调研分析报告"
    ]
  },
  {
    "nodeKey": "node_2_17",
    "code": "2.17",
    "name": "方案立项（市场评审）",
    "phaseKey": "concept",
    "phaseLabel": "概念",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "市场经理",
    "order": 30,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "需求",
    "predecessors": [
      "node_2_16"
    ],
    "successors": [
      "node_3_1",
      "node_3_4",
      "node_3_4_1",
      "node_3_4_2",
      "node_3_4_3"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "决策评审/研发一级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "DCP",
    "durationDays": 1,
    "deliverables": [
      "市场评审报告"
    ],
    "foolproofTip": "需求评审"
  },
  {
    "nodeKey": "node_3_1",
    "code": "3.1",
    "name": "目标客户需求验证",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 31,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_2_17"
    ],
    "successors": [
      "node_3_2"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "客户需求验证记录"
    ],
    "foolproofTip": "模板占位符：立项后按实际目标客户替换"
  },
  {
    "nodeKey": "node_3_2",
    "code": "3.2",
    "name": "识别早期销售的目标客户",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 32,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_3_1"
    ],
    "successors": [
      "node_3_3"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "早期目标客户清单"
    ]
  },
  {
    "nodeKey": "node_3_3",
    "code": "3.3",
    "name": "销量承诺",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 33,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_3_2"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "销量承诺"
    ]
  },
  {
    "nodeKey": "node_3_4",
    "code": "3.4",
    "name": "需求映射及产品需求分析",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 34,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_2_17"
    ],
    "successors": [
      "node_3_5"
    ],
    "parentNodeKey": null,
    "isSummary": true,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": []
  },
  {
    "nodeKey": "node_3_4_1",
    "code": "3.4.1",
    "name": "可测试性分析",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "测试代表",
    "order": 35,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_2_17"
    ],
    "successors": [],
    "parentNodeKey": "node_3_4",
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "可测试性分析报告"
    ]
  },
  {
    "nodeKey": "node_3_4_2",
    "code": "3.4.2",
    "name": "可制造性需求定义",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "工程代表",
    "order": 36,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_2_17"
    ],
    "successors": [],
    "parentNodeKey": "node_3_4",
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "可制造性需求/DFM输入"
    ]
  },
  {
    "nodeKey": "node_3_4_3",
    "code": "3.4.3",
    "name": "可采购性需求定义",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "采购代表",
    "order": 37,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_2_17"
    ],
    "successors": [],
    "parentNodeKey": "node_3_4",
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "可采购性需求/关键物料策略"
    ]
  },
  {
    "nodeKey": "node_3_5",
    "code": "3.5",
    "name": "需求分解分配及CBB应用分析",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "系统工程师",
    "order": 38,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_3_4"
    ],
    "successors": [
      "node_3_6"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "需求分解分配矩阵/CBB分析"
    ]
  },
  {
    "nodeKey": "node_3_6",
    "code": "3.6",
    "name": "技术可行性论证",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "系统工程师",
    "order": 39,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_3_5"
    ],
    "successors": [
      "node_3_7"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "技术可行性论证报告"
    ]
  },
  {
    "nodeKey": "node_3_7",
    "code": "3.7",
    "name": "技术可行性评审",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 40,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "总设计方案",
    "predecessors": [
      "node_3_6"
    ],
    "successors": [
      "node_3_8",
      "node_3_11",
      "node_3_12",
      "node_3_13"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "PEER_REVIEW",
    "durationDays": 1,
    "deliverables": [
      "技术可行性评审结论"
    ]
  },
  {
    "nodeKey": "node_3_8",
    "code": "3.8",
    "name": "产品总体方案设计",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "系统工程师",
    "order": 41,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_3_7"
    ],
    "successors": [
      "node_3_9"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "产品总体方案"
    ]
  },
  {
    "nodeKey": "node_3_9",
    "code": "3.9",
    "name": "总设计方案预评审",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 42,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "总设计方案",
    "predecessors": [
      "node_3_8"
    ],
    "successors": [
      "node_3_10"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "PRE_REVIEW",
    "durationDays": 1,
    "deliverables": [
      "系统设计方案评审结论"
    ]
  },
  {
    "nodeKey": "node_3_10",
    "code": "3.10",
    "name": "产品总设计方案评审",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 43,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "总设计方案",
    "predecessors": [
      "node_3_9"
    ],
    "successors": [
      "node_3_15",
      "node_3_16",
      "node_3_17",
      "node_3_19"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发一级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "TR",
    "durationDays": 1,
    "deliverables": [
      "产品总体设计方案",
      "关键器件清单",
      "风险清单（更新）",
      "新增物料清单",
      "总设计方案评审报告"
    ]
  },
  {
    "nodeKey": "node_3_11",
    "code": "3.11",
    "name": "明确关键路径与关键资源",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 44,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_3_7"
    ],
    "successors": [
      "node_3_14"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "关键路径/关键资源清单"
    ]
  },
  {
    "nodeKey": "node_3_12",
    "code": "3.12",
    "name": "产品成本分析及项目预算",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 45,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_3_7"
    ],
    "successors": [
      "node_3_14"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "目标成本/BOM估算/项目预算"
    ]
  },
  {
    "nodeKey": "node_3_13",
    "code": "3.13",
    "name": "签订销量承诺",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 46,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_3_7"
    ],
    "successors": [
      "node_3_14"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 1,
    "deliverables": [
      "销量承诺基线"
    ],
    "foolproofTip": "word模板需加上功能性能指标"
  },
  {
    "nodeKey": "node_3_14",
    "code": "3.14",
    "name": "明确功能性能成本时间基线及关键资源",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 47,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_3_11",
      "node_3_12",
      "node_3_13"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 1,
    "deliverables": [
      "四基线（冻结版）/资源承诺"
    ]
  },
  {
    "nodeKey": "node_3_15",
    "code": "3.15",
    "name": "硬件概要设计",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 48,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_3_10"
    ],
    "successors": [
      "node_3_18"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "硬件概要设计文档"
    ]
  },
  {
    "nodeKey": "node_3_16",
    "code": "3.16",
    "name": "软件概要设计",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "软件代表",
    "order": 49,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_3_10"
    ],
    "successors": [
      "node_3_18"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "软件总体设计文档"
    ]
  },
  {
    "nodeKey": "node_3_17",
    "code": "3.17",
    "name": "结构概要设计",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 50,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_3_10"
    ],
    "successors": [
      "node_3_18"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "结构概要设计文档"
    ]
  },
  {
    "nodeKey": "node_3_18",
    "code": "3.18",
    "name": "概设方案评审",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 51,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "总设计方案",
    "predecessors": [
      "node_3_15",
      "node_3_16",
      "node_3_17"
    ],
    "successors": [
      "node_3_21"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发一级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": "TR",
    "durationDays": 1,
    "deliverables": [
      "概设方案评审通过结论"
    ]
  },
  {
    "nodeKey": "node_3_19",
    "code": "3.19",
    "name": "ID设计",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "ID代表",
    "order": 52,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_3_10"
    ],
    "successors": [
      "node_3_20"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": [
      "工业设计方案"
    ]
  },
  {
    "nodeKey": "node_3_20",
    "code": "3.20",
    "name": "ID方案评审",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 53,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "总设计方案",
    "predecessors": [
      "node_3_19"
    ],
    "successors": [
      "node_3_21"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发一级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "TR",
    "durationDays": 1,
    "deliverables": [
      "ID方案评审通过结论"
    ]
  },
  {
    "nodeKey": "node_3_21",
    "code": "3.21",
    "name": "编制研发评审报告",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 54,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_3_18",
      "node_3_20"
    ],
    "successors": [
      "node_3_22"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "研发评审报告",
      "研发沟通要素",
      "财经沟通要素",
      "计划资源沟通要素"
    ]
  },
  {
    "nodeKey": "node_3_22",
    "code": "3.22",
    "name": "研发立项（计划决策评审）",
    "phaseKey": "plan",
    "phaseLabel": "计划",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 55,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "总设计方案",
    "predecessors": [
      "node_3_21"
    ],
    "successors": [
      "node_4_1",
      "node_4_5",
      "node_4_5_1",
      "node_4_6",
      "node_4_7"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "决策评审/研发一级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "DCP",
    "durationDays": 1,
    "deliverables": [
      "研发评审报告",
      "研发沟通要素表",
      "财经沟通要素表",
      "计划资源沟通要素表",
      "决策评审要素表",
      "内部项目合同书",
      "研发立项评审决议"
    ]
  },
  {
    "nodeKey": "node_4_1",
    "code": "4.1",
    "name": "编制产品销售一纸禅",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 56,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_3_22"
    ],
    "successors": [
      "node_4_2"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "产品销售一纸禅"
    ]
  },
  {
    "nodeKey": "node_4_2",
    "code": "4.2",
    "name": "目标大客户筛选",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 57,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_4_1"
    ],
    "successors": [
      "node_4_3"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "目标大客户清单"
    ]
  },
  {
    "nodeKey": "node_4_3",
    "code": "4.3",
    "name": "制定早期销售的产品配置及定价策略",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 58,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_4_2"
    ],
    "successors": [
      "node_4_4"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "产品配置及定价策略"
    ]
  },
  {
    "nodeKey": "node_4_4",
    "code": "4.4",
    "name": "目标大客户早期客户交流",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 59,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_4_3"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "客户交流记录"
    ]
  },
  {
    "nodeKey": "node_4_5",
    "code": "4.5",
    "name": "硬件详细方案设计",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 60,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_3_22"
    ],
    "successors": [
      "node_4_8"
    ],
    "parentNodeKey": null,
    "isSummary": true,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 15,
    "deliverables": [
      "硬件详细方案"
    ]
  },
  {
    "nodeKey": "node_4_5_1",
    "code": "4.5.1",
    "name": "原理图设计",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 61,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_3_22"
    ],
    "successors": [
      "node_4_5_2"
    ],
    "parentNodeKey": "node_4_5",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": [
      "电路原理图"
    ]
  },
  {
    "nodeKey": "node_4_5_2",
    "code": "4.5.2",
    "name": "PCB Layout",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 62,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_4_5_1"
    ],
    "successors": [],
    "parentNodeKey": "node_4_5",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "PCB LAYOUT"
    ]
  },
  {
    "nodeKey": "node_4_6",
    "code": "4.6",
    "name": "软件详细方案设计",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "软件代表",
    "order": 63,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_3_22"
    ],
    "successors": [
      "node_4_8"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": [
      "软件详细方案"
    ]
  },
  {
    "nodeKey": "node_4_7",
    "code": "4.7",
    "name": "结构详细方案设计",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 64,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_3_22"
    ],
    "successors": [
      "node_4_8"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 15,
    "deliverables": [
      "结构详细方案"
    ]
  },
  {
    "nodeKey": "node_4_8",
    "code": "4.8",
    "name": "详细设计方案预评审",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 65,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "EVT",
    "predecessors": [
      "node_4_6",
      "node_4_7",
      "node_4_5"
    ],
    "successors": [
      "node_4_9"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "PRE_REVIEW",
    "durationDays": 1,
    "deliverables": [
      "详细设计方案评审结论"
    ]
  },
  {
    "nodeKey": "node_4_9",
    "code": "4.9",
    "name": "详设方案评审",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 66,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "EVT",
    "predecessors": [
      "node_4_8"
    ],
    "successors": [
      "node_4_10",
      "node_4_10_1",
      "node_4_11",
      "node_4_12",
      "node_4_12_1",
      "node_4_13",
      "node_4_13_1"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发一级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "TR",
    "durationDays": 1,
    "deliverables": [
      "硬件详设方案",
      "结构详设方案",
      "软件详设方案",
      "初版BOM清单及成本核算",
      "问题履历表",
      "风险清单",
      "新增物料清单",
      "详细设计评审报告"
    ]
  },
  {
    "nodeKey": "node_4_10",
    "code": "4.10",
    "name": "硬件详细开发",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 67,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_4_9"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": true,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 30,
    "deliverables": [
      "硬件详细设计文档/图纸/BOM"
    ]
  },
  {
    "nodeKey": "node_4_10_1",
    "code": "4.10.1",
    "name": "原理图设计",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 68,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_4_9"
    ],
    "successors": [
      "node_4_10_2"
    ],
    "parentNodeKey": "node_4_10",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": []
  },
  {
    "nodeKey": "node_4_10_2",
    "code": "4.10.2",
    "name": "PCB Layout及评审",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "硬件代表",
    "order": 69,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "EVT",
    "predecessors": [
      "node_4_10_1"
    ],
    "successors": [
      "node_4_10_3"
    ],
    "parentNodeKey": "node_4_10",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": "PEER_REVIEW",
    "durationDays": 5,
    "deliverables": []
  },
  {
    "nodeKey": "node_4_10_3",
    "code": "4.10.3",
    "name": "PCBA打样",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 70,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_4_10_2"
    ],
    "successors": [
      "node_4_10_4"
    ],
    "parentNodeKey": "node_4_10",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": []
  },
  {
    "nodeKey": "node_4_10_4",
    "code": "4.10.4",
    "name": "硬件调试测试",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 71,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_4_10_3"
    ],
    "successors": [
      "node_4_14"
    ],
    "parentNodeKey": "node_4_10",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": [
      "硬件单板测试报告"
    ]
  },
  {
    "nodeKey": "node_4_11",
    "code": "4.11",
    "name": "软件详细开发",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "软件代表",
    "order": 72,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_4_9"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 25,
    "deliverables": [
      "软件详细设计文档/代码"
    ]
  },
  {
    "nodeKey": "node_4_12",
    "code": "4.12",
    "name": "结构详细开发",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 73,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_4_9"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": true,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 15,
    "deliverables": [
      "结构详细设计文档/图纸"
    ]
  },
  {
    "nodeKey": "node_4_12_1",
    "code": "4.12.1",
    "name": "结构设计及评审",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "结构代表",
    "order": 74,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "EVT",
    "predecessors": [
      "node_4_9"
    ],
    "successors": [
      "node_4_12_2"
    ],
    "parentNodeKey": "node_4_12",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": "PEER_REVIEW",
    "durationDays": 10,
    "deliverables": []
  },
  {
    "nodeKey": "node_4_12_2",
    "code": "4.12.2",
    "name": "手板打样",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 75,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_4_12_1"
    ],
    "successors": [
      "node_4_14"
    ],
    "parentNodeKey": "node_4_12",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": []
  },
  {
    "nodeKey": "node_4_13",
    "code": "4.13",
    "name": "测试用例评审",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "测试代表",
    "order": 76,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_4_9"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": true,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 6,
    "deliverables": [],
    "foolproofTip": "父级汇总节点，含编写与评审两步"
  },
  {
    "nodeKey": "node_4_13_1",
    "code": "4.13.1",
    "name": "测试用例编写",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "测试代表",
    "order": 77,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_4_9"
    ],
    "successors": [
      "node_4_13_2"
    ],
    "parentNodeKey": "node_4_13",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "测试用例"
    ]
  },
  {
    "nodeKey": "node_4_13_2",
    "code": "4.13.2",
    "name": "测试用例评审",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "测试代表",
    "order": 78,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "EVT",
    "predecessors": [
      "node_4_13_1"
    ],
    "successors": [],
    "parentNodeKey": "node_4_13",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": "PEER_REVIEW",
    "durationDays": 1,
    "deliverables": [
      "测试用例评审结论"
    ]
  },
  {
    "nodeKey": "node_4_14",
    "code": "4.14",
    "name": "原型机组装",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 79,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_4_10_4",
      "node_4_12_2"
    ],
    "successors": [
      "node_4_15"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": []
  },
  {
    "nodeKey": "node_4_15",
    "code": "4.15",
    "name": "原型机测试",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "测试代表",
    "order": 80,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_4_14"
    ],
    "successors": [
      "node_4_16"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": [
      "原型机测试报告"
    ]
  },
  {
    "nodeKey": "node_4_16",
    "code": "4.16",
    "name": "原型机（EVT）预评审",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 81,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "EVT",
    "predecessors": [
      "node_4_15"
    ],
    "successors": [
      "node_4_17"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "PRE_REVIEW",
    "durationDays": 1,
    "deliverables": [
      "原型机预评审结论"
    ]
  },
  {
    "nodeKey": "node_4_17",
    "code": "4.17",
    "name": "验证立项（研发决策评审）",
    "phaseKey": "develop",
    "phaseLabel": "开发",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 82,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "EVT",
    "predecessors": [
      "node_4_16"
    ],
    "successors": [
      "node_5_1"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "决策评审",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "DCP",
    "durationDays": 1,
    "deliverables": [
      "硬件测试报告",
      "结构设计检查清单",
      "软件测试报告",
      "质量问题履历表",
      "新增物料清单",
      "测试用例",
      "产品定义（更新）",
      "BOM清单及成本核算",
      "风险清单",
      "研发决策评审（原型机评审）报告",
      "销售一纸禅&售前胶片初稿、早期定价策略"
    ],
    "foolproofTip": "原型机评审"
  },
  {
    "nodeKey": "node_5_1",
    "code": "5.1",
    "name": "模具设计评审/开模",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "结构代表",
    "order": 83,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "DVT",
    "predecessors": [
      "node_4_17"
    ],
    "successors": [
      "node_5_2",
      "node_5_2_1"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发一级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "TR",
    "durationDays": 1,
    "deliverables": [
      "结构设计规范自检表",
      "结构件模具加工要求及模具设计",
      "结构设计方案",
      "CMF（终版）",
      "模具清单及报价",
      "模具DFM报告"
    ]
  },
  {
    "nodeKey": "node_5_2",
    "code": "5.2",
    "name": "模具设计",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 84,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_1"
    ],
    "successors": [
      "node_5_3",
      "node_5_9",
      "node_5_9_1",
      "node_5_9_1_1",
      "node_5_9_2",
      "node_5_9_2_1",
      "node_5_9_3",
      "node_5_9_4",
      "node_5_9_4_1",
      "node_5_9_4_2",
      "node_5_9_4_3"
    ],
    "parentNodeKey": null,
    "isSummary": true,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 6,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_2_1",
    "code": "5.2.1",
    "name": "模具设计需求提交",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 85,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_1"
    ],
    "successors": [
      "node_5_2_2"
    ],
    "parentNodeKey": "node_5_2",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_2_2",
    "code": "5.2.2",
    "name": "模具报价",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "采购代表",
    "order": 86,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_2_1"
    ],
    "successors": [
      "node_5_2_3"
    ],
    "parentNodeKey": "node_5_2",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "模具报价清单"
    ]
  },
  {
    "nodeKey": "node_5_2_3",
    "code": "5.2.3",
    "name": "模具设计DFM评审",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "结构代表",
    "order": 87,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "DVT",
    "predecessors": [
      "node_5_2_2"
    ],
    "successors": [],
    "parentNodeKey": "node_5_2",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": "PEER_REVIEW",
    "durationDays": 1,
    "deliverables": [
      "模具开模检查表",
      "结构件模具加工要求及模具设计",
      "结合ID配色、表面处理、工艺要求等"
    ]
  },
  {
    "nodeKey": "node_5_3",
    "code": "5.3",
    "name": "模具开发",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 88,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_2"
    ],
    "successors": [
      "node_5_4"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 25,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_4",
    "code": "5.4",
    "name": "T0修模",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 89,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_3"
    ],
    "successors": [
      "node_5_5"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_5",
    "code": "5.5",
    "name": "T0试模",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 90,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_4"
    ],
    "successors": [
      "node_5_6"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_6",
    "code": "5.6",
    "name": "T0试模验收",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 91,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_5"
    ],
    "successors": [
      "node_5_7",
      "node_5_10",
      "node_5_11"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_7",
    "code": "5.7",
    "name": "T1修模+试模",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 92,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_6"
    ],
    "successors": [
      "node_5_8"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_8",
    "code": "5.8",
    "name": "T1试模验收",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 93,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_7"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_9",
    "code": "5.9",
    "name": "试产前准备",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 94,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_2"
    ],
    "successors": [
      "node_5_10",
      "node_5_11"
    ],
    "parentNodeKey": null,
    "isSummary": true,
    "planLevel": "研发一级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 22,
    "deliverables": [
      "包装规范",
      "BOM导入",
      "工艺文件（工艺流程图、半成品测试、产测、成品测试）",
      "检验文件（来料检验、半成品检验、出货检验）",
      "PCB生产文件（PCB制板要求、PCB装配图、坐标文件、Gerber文件、BOM清单）",
      "结构2D图纸",
      "外观检验标准",
      "试产条件确认表"
    ]
  },
  {
    "nodeKey": "node_5_9_1",
    "code": "5.9.1",
    "name": "DVT试产备料",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 95,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_2"
    ],
    "successors": [],
    "parentNodeKey": "node_5_9",
    "isSummary": true,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 22,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_9_1_1",
    "code": "5.9.1.1",
    "name": "DVT试产数量需求收集",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 96,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_2"
    ],
    "successors": [
      "node_5_9_1_2"
    ],
    "parentNodeKey": "node_5_9_1",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 4,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_9_1_2",
    "code": "5.9.1.2",
    "name": "下单备料",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "采购代表",
    "order": 97,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_9_1_1"
    ],
    "successors": [],
    "parentNodeKey": "node_5_9_1",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 4,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 20,
    "deliverables": [
      "BOM表"
    ]
  },
  {
    "nodeKey": "node_5_9_2",
    "code": "5.9.2",
    "name": "硬件资料准备",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 98,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_2"
    ],
    "successors": [],
    "parentNodeKey": "node_5_9",
    "isSummary": true,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 8,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_9_2_1",
    "code": "5.9.2.1",
    "name": "原理图更新",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 99,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_2"
    ],
    "successors": [
      "node_5_9_2_2"
    ],
    "parentNodeKey": "node_5_9_2",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 4,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_9_2_2",
    "code": "5.9.2.2",
    "name": "PCB Layout",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 100,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_9_2_1"
    ],
    "successors": [
      "node_5_9_2_3"
    ],
    "parentNodeKey": "node_5_9_2",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 4,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_9_2_3",
    "code": "5.9.2.3",
    "name": "硬件生产资料",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 101,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_9_2_2"
    ],
    "successors": [],
    "parentNodeKey": "node_5_9_2",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 4,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "Gerber、BOM等硬件生产资料"
    ]
  },
  {
    "nodeKey": "node_5_9_3",
    "code": "5.9.3",
    "name": "结构资料",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 102,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_2"
    ],
    "successors": [],
    "parentNodeKey": "node_5_9",
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "产品2D图纸、CMF（配色、表面处理等）"
    ]
  },
  {
    "nodeKey": "node_5_9_4",
    "code": "5.9.4",
    "name": "产品资料",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 103,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_2"
    ],
    "successors": [],
    "parentNodeKey": "node_5_9",
    "isSummary": true,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_9_4_1",
    "code": "5.9.4.1",
    "name": "产品包装规范",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 104,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_2"
    ],
    "successors": [],
    "parentNodeKey": "node_5_9_4",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 4,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_9_4_2",
    "code": "5.9.4.2",
    "name": "产品BOM",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 105,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_2"
    ],
    "successors": [],
    "parentNodeKey": "node_5_9_4",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 4,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_9_4_3",
    "code": "5.9.4.3",
    "name": "产品工艺文件",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 106,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_2"
    ],
    "successors": [
      "node_5_9_4_4",
      "node_5_9_4_5"
    ],
    "parentNodeKey": "node_5_9_4",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 4,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "组装SOP、产测软件、固件烧录&产测SOP等工艺文件",
      "试产治工具、测试设备清单/准备"
    ]
  },
  {
    "nodeKey": "node_5_9_4_4",
    "code": "5.9.4.4",
    "name": "产品检验文件",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 107,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_9_4_3"
    ],
    "successors": [],
    "parentNodeKey": "node_5_9_4",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 4,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "来料&半成品&成品检验SOP"
    ]
  },
  {
    "nodeKey": "node_5_9_4_5",
    "code": "5.9.4.5",
    "name": "外观试验标准",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 108,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_9_4_3"
    ],
    "successors": [],
    "parentNodeKey": "node_5_9_4",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 4,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_10",
    "code": "5.10",
    "name": "试生产条件确认表",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 109,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_6",
      "node_5_9"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 1,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_11",
    "code": "5.11",
    "name": "试生产条件评审/试产前会议",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 110,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "DVT",
    "predecessors": [
      "node_5_6",
      "node_5_9"
    ],
    "successors": [
      "node_5_12",
      "node_5_12_1"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "PEER_REVIEW",
    "durationDays": 1,
    "deliverables": [
      "物料齐套确认",
      "产品工艺文件、检验文件",
      "试产治工具、测试设备确认",
      "上线组装测试安排及注意事项确认"
    ]
  },
  {
    "nodeKey": "node_5_12",
    "code": "5.12",
    "name": "DVT试产",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 111,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_11"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": true,
    "planLevel": "研发一级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 6,
    "deliverables": [
      "DVT试产总结",
      "试产直通率"
    ]
  },
  {
    "nodeKey": "node_5_12_1",
    "code": "5.12.1",
    "name": "DVT来料检",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "品质代表",
    "order": 112,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_11"
    ],
    "successors": [
      "node_5_12_2"
    ],
    "parentNodeKey": "node_5_12",
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 1,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_12_2",
    "code": "5.12.2",
    "name": "DVT组装",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "生产",
    "order": 113,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_12_1"
    ],
    "successors": [
      "node_5_12_3"
    ],
    "parentNodeKey": "node_5_12",
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_12_3",
    "code": "5.12.3",
    "name": "DVT产测",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "工程代表",
    "order": 114,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_12_2"
    ],
    "successors": [
      "node_5_13",
      "node_5_16"
    ],
    "parentNodeKey": "node_5_12",
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_13",
    "code": "5.13",
    "name": "DVT功能/性能测试",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "测试代表",
    "order": 115,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_12_3"
    ],
    "successors": [
      "node_5_14",
      "node_5_15",
      "node_5_18"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": [
      "软件功能测试报告",
      "整机功能测试报告",
      "性能测试报告",
      "可靠性测试报告",
      "产品质量履历表"
    ]
  },
  {
    "nodeKey": "node_5_14",
    "code": "5.14",
    "name": "产品认证测试",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "测试代表",
    "order": 116,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_13"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 20,
    "deliverables": [
      "整机/锂电池/适配器认证测试报告及资料"
    ],
    "foolproofTip": "包含：整机、锂电池、适配器"
  },
  {
    "nodeKey": "node_5_15",
    "code": "5.15",
    "name": "产品BETA测试",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "测试代表",
    "order": 117,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_13"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": [
      "BETA测试报告"
    ]
  },
  {
    "nodeKey": "node_5_16",
    "code": "5.16",
    "name": "DVT试产问题关闭",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 118,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_12_3"
    ],
    "successors": [
      "node_5_17"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_17",
    "code": "5.17",
    "name": "DVT试产总结",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 119,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_16"
    ],
    "successors": [
      "node_5_23"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 1,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_18",
    "code": "5.18",
    "name": "重点客户 A 样品送样",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "销售代表",
    "order": 120,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_13"
    ],
    "successors": [
      "node_5_19"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "早期客户销售记录"
    ],
    "foolproofTip": "模板占位符：立项后按实际目标客户替换"
  },
  {
    "nodeKey": "node_5_19",
    "code": "5.19",
    "name": "重点客户 A 样品完成测试",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 121,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_18"
    ],
    "successors": [
      "node_5_20"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": [
      "客户样品测试报告"
    ]
  },
  {
    "nodeKey": "node_5_20",
    "code": "5.20",
    "name": "重点客户 A 样品销售",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "销售代表",
    "order": 122,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_19"
    ],
    "successors": [
      "node_5_21"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": []
  },
  {
    "nodeKey": "node_5_21",
    "code": "5.21",
    "name": "销售常见问题解答整理",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 123,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_20"
    ],
    "successors": [
      "node_5_22"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "销售FAQ"
    ]
  },
  {
    "nodeKey": "node_5_22",
    "code": "5.22",
    "name": "成功案例总结",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 124,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_21"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "成功案例"
    ]
  },
  {
    "nodeKey": "node_5_23",
    "code": "5.23",
    "name": "研发交付预评审",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 125,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "DVT",
    "predecessors": [
      "node_5_17"
    ],
    "successors": [
      "node_5_24"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "PRE_REVIEW",
    "durationDays": 1,
    "deliverables": [
      "研发交付评审结论"
    ]
  },
  {
    "nodeKey": "node_5_24",
    "code": "5.24",
    "name": "研发交付评审",
    "phaseKey": "verify",
    "phaseLabel": "验证",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 126,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "DVT",
    "autoRules": [
      "ebom_frozen",
      "markups_closed",
      "dvt_critical_zero"
    ],
    "predecessors": [
      "node_5_23"
    ],
    "successors": [
      "node_6_1",
      "node_6_1_1",
      "node_6_1_2",
      "node_6_1_3",
      "node_6_1_4",
      "node_6_2",
      "node_6_10",
      "node_6_12"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发一级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "TR",
    "durationDays": 1,
    "deliverables": [
      "软件功能测试报告",
      "整机功能测试报告",
      "性能测试报告",
      "可靠性测试报告",
      "关键器件验证报告",
      "关键器件规格书",
      "质量问题履历表",
      "风险清单",
      "BOM清单及成本核算",
      "新增物料清单",
      "产品资料（产品官方名称、价格清单、产品信息地图、产品宣传彩页、产品手册、用户手册）",
      "研发交付评审报告"
    ],
    "foolproofTip": "验证阶段收口评审，通过后进入发布阶段（含PVT小批试产）"
  },
  {
    "nodeKey": "node_6_1",
    "code": "6.1",
    "name": "小批量生产条件通过",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 127,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_24"
    ],
    "successors": [
      "node_6_3"
    ],
    "parentNodeKey": null,
    "isSummary": true,
    "planLevel": "研发一级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "小批试生产条件确认表"
    ],
    "foolproofTip": "PVT试产准入条件汇总"
  },
  {
    "nodeKey": "node_6_1_1",
    "code": "6.1.1",
    "name": "硬件资料",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "硬件代表",
    "order": 128,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_24"
    ],
    "successors": [],
    "parentNodeKey": "node_6_1",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "硬件生产资料、PCB工艺文件等"
    ]
  },
  {
    "nodeKey": "node_6_1_2",
    "code": "6.1.2",
    "name": "结构资料",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "结构代表",
    "order": 129,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_24"
    ],
    "successors": [],
    "parentNodeKey": "node_6_1",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "2D图纸"
    ]
  },
  {
    "nodeKey": "node_6_1_3",
    "code": "6.1.3",
    "name": "产品资料",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 130,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_24"
    ],
    "successors": [],
    "parentNodeKey": "node_6_1",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "包装规范、BOM、外观镭雕/标签设计资料等"
    ]
  },
  {
    "nodeKey": "node_6_1_4",
    "code": "6.1.4",
    "name": "工艺资料",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "工程代表",
    "order": 131,
    "mandatoryGrades": [
      "S"
    ],
    "predecessors": [
      "node_5_24"
    ],
    "successors": [],
    "parentNodeKey": "node_6_1",
    "isSummary": false,
    "planLevel": "研发三级计划",
    "wbsLevel": 3,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "生产流程、工艺规范、SOP初稿、质检要求等"
    ]
  },
  {
    "nodeKey": "node_6_2",
    "code": "6.2",
    "name": "PVT备料",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 132,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_5_24"
    ],
    "successors": [
      "node_6_3",
      "node_6_3_1"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": []
  },
  {
    "nodeKey": "node_6_3",
    "code": "6.3",
    "name": "PVT试产",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 133,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_6_1",
      "node_6_2"
    ],
    "successors": [
      "node_6_4",
      "node_6_5"
    ],
    "parentNodeKey": null,
    "isSummary": true,
    "planLevel": "研发一级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 6,
    "deliverables": [
      "PVT试产总结",
      "试产直通率"
    ]
  },
  {
    "nodeKey": "node_6_3_1",
    "code": "6.3.1",
    "name": "PVT来料检",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "品质代表",
    "order": 134,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_6_2"
    ],
    "successors": [
      "node_6_3_2"
    ],
    "parentNodeKey": "node_6_3",
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 1,
    "deliverables": []
  },
  {
    "nodeKey": "node_6_3_2",
    "code": "6.3.2",
    "name": "PVT组装",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "生产",
    "order": 135,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_6_3_1"
    ],
    "successors": [
      "node_6_3_3"
    ],
    "parentNodeKey": "node_6_3",
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": []
  },
  {
    "nodeKey": "node_6_3_3",
    "code": "6.3.3",
    "name": "PVT产测",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "工程代表",
    "order": 136,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_6_3_2"
    ],
    "successors": [],
    "parentNodeKey": "node_6_3",
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 3,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": []
  },
  {
    "nodeKey": "node_6_4",
    "code": "6.4",
    "name": "PVT功能/性能测试",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "测试代表",
    "order": 137,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_6_3"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "软件功能测试报告",
      "整机功能测试报告",
      "性能测试报告",
      "可靠性测试报告",
      "产品质量履历表"
    ]
  },
  {
    "nodeKey": "node_6_5",
    "code": "6.5",
    "name": "PVT试产问题关闭",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 138,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_6_3"
    ],
    "successors": [
      "node_6_6",
      "node_6_7",
      "node_6_8",
      "node_6_9"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": []
  },
  {
    "nodeKey": "node_6_6",
    "code": "6.6",
    "name": "CBB建议",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "系统工程师",
    "order": 139,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_6_5"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "CBB建议"
    ]
  },
  {
    "nodeKey": "node_6_7",
    "code": "6.7",
    "name": "采购准备评估",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "采购代表",
    "order": 140,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_6_5"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "采购准备评估结论"
    ]
  },
  {
    "nodeKey": "node_6_8",
    "code": "6.8",
    "name": "制造准备评估",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "mfg",
    "nodeType": "activity",
    "ownerRole": "工程代表",
    "order": 141,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_6_5"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 2,
    "deliverables": [
      "制造准备评估结论"
    ]
  },
  {
    "nodeKey": "node_6_9",
    "code": "6.9",
    "name": "PVT试产总结",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "eng",
    "nodeType": "activity",
    "ownerRole": "项目经理",
    "order": 142,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "predecessors": [
      "node_6_5"
    ],
    "successors": [
      "node_6_15"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "研发二级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": null,
    "durationDays": 1,
    "deliverables": []
  },
  {
    "nodeKey": "node_6_10",
    "code": "6.10",
    "name": "修订销售工具包",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 143,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_24",
      "node_6_12"
    ],
    "successors": [
      "node_6_11"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 5,
    "deliverables": [
      "修订版销售工具包"
    ]
  },
  {
    "nodeKey": "node_6_11",
    "code": "6.11",
    "name": "销售工具包培训",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "产品经理",
    "order": 144,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_6_10"
    ],
    "successors": [
      "node_6_13",
      "node_6_14"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 1,
    "deliverables": [
      "销售工具包",
      "培训记录"
    ]
  },
  {
    "nodeKey": "node_6_12",
    "code": "6.12",
    "name": "样板点建设",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 145,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_5_24"
    ],
    "successors": [
      "node_6_10"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 10,
    "deliverables": [
      "样板点建设结果"
    ],
    "foolproofTip": "研发交付评审（5.24）通过后进入阶段6样板点建设"
  },
  {
    "nodeKey": "node_6_13",
    "code": "6.13",
    "name": "制定市场宣传及推广计划",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 146,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_6_11"
    ],
    "successors": [
      "node_6_15"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "市场宣传及推广计划"
    ]
  },
  {
    "nodeKey": "node_6_14",
    "code": "6.14",
    "name": "编制软性文章/Blog/发布素材等",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "biz",
    "nodeType": "activity",
    "ownerRole": "市场经理",
    "order": 147,
    "mandatoryGrades": [
      "S",
      "A"
    ],
    "predecessors": [
      "node_6_11"
    ],
    "successors": [
      "node_6_15"
    ],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "营销二级计划",
    "wbsLevel": 2,
    "isCritical": false,
    "reviewType": null,
    "durationDays": 3,
    "deliverables": [
      "软文/Blog/官网/发布素材等"
    ]
  },
  {
    "nodeKey": "node_6_15",
    "code": "6.15",
    "name": "推广立项（发布决策评审）",
    "phaseKey": "release",
    "phaseLabel": "发布",
    "laneKey": "gate",
    "nodeType": "gate",
    "ownerRole": "项目经理",
    "order": 148,
    "mandatoryGrades": [
      "S",
      "A",
      "B"
    ],
    "preReviewStage": "MP",
    "autoRules": [
      "ebom_frozen",
      "dvt_critical_zero",
      "vault_released"
    ],
    "predecessors": [
      "node_6_9",
      "node_6_13",
      "node_6_14"
    ],
    "successors": [],
    "parentNodeKey": null,
    "isSummary": false,
    "planLevel": "决策评审/研发一级计划",
    "wbsLevel": 2,
    "isCritical": true,
    "reviewType": "DCP",
    "durationDays": 1,
    "deliverables": [
      "BOM清单",
      "质量问题履历表",
      "认证资料",
      "材质证明",
      "产品资料（产品官方名称、价格清单、产品信息地图、产品宣传彩页、产品手册、用户手册）",
      "稳定性测试报告",
      "新增物料清单",
      "中英文官网Blog",
      "转量产评审报告",
      "BOM清单及成本核算",
      "CBB建议、销售工具包发布及培训",
      "产品量产准备评估"
    ],
    "foolproofTip": "量产发布评审"
  }
];

export const PRODUCT_DEV_FLOW_DELIVERABLES: readonly IpdTemplateDeliverableSpec[] = [
  {
    "key": "pdf26_1_1_1",
    "stage": "立项",
    "sortOrder": 1,
    "name": "产品初步构想/机会说明",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.1 产品初步构想"
  },
  {
    "key": "pdf26_1_2_1",
    "stage": "立项",
    "sortOrder": 2,
    "name": "初步市场分析",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.2 初步市场分析"
  },
  {
    "key": "pdf26_1_3_1",
    "stage": "立项",
    "sortOrder": 3,
    "name": "产品定位及战略目标",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.3 产品定位及战略目标"
  },
  {
    "key": "pdf26_1_4_1",
    "stage": "立项",
    "sortOrder": 4,
    "name": "初步竞争分析",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.4 初步竞争分析"
  },
  {
    "key": "pdf26_1_5_1",
    "stage": "立项",
    "sortOrder": 5,
    "name": "初步功能性能清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.5 产品初步功能性能设定"
  },
  {
    "key": "pdf26_1_6_1",
    "stage": "立项",
    "sortOrder": 6,
    "name": "产品卖点初稿",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.6 产品卖点初步设计"
  },
  {
    "key": "pdf26_1_7_1",
    "stage": "立项",
    "sortOrder": 7,
    "name": "初步销售策略",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.7 初步销售策略制定"
  },
  {
    "key": "pdf26_1_8_1",
    "stage": "立项",
    "sortOrder": 8,
    "name": "初步销量预测及承诺",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.8 初步销量预测及承诺"
  },
  {
    "key": "pdf26_1_9_1",
    "stage": "立项",
    "sortOrder": 9,
    "name": "目标成本初稿",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.9 初步成本需求"
  },
  {
    "key": "pdf26_1_10_1",
    "stage": "立项",
    "sortOrder": 10,
    "name": "阶段进度计划",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.10 初步进度需求"
  },
  {
    "key": "pdf26_1_11_1",
    "stage": "立项",
    "sortOrder": 11,
    "name": "三年财务目标初稿",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.11 产品三年财务目标初步分析"
  },
  {
    "key": "pdf26_1_12_1",
    "stage": "立项",
    "sortOrder": 12,
    "name": "产品开发项目任务书",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.12 编制产品开发项目任务书"
  },
  {
    "key": "pdf26_1_13_1",
    "stage": "立项",
    "sortOrder": 13,
    "name": "产品开发项目任务书",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.13 市场立项（任务书评审）"
  },
  {
    "key": "pdf26_1_13_2",
    "stage": "立项",
    "sortOrder": 14,
    "name": "市场立项评审决议",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "1.13 市场立项（任务书评审）"
  },
  {
    "key": "pdf26_2_1_1",
    "stage": "需求",
    "sortOrder": 15,
    "name": "项目团队",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.1 组建概念阶段项目团队"
  },
  {
    "key": "pdf26_2_2_1",
    "stage": "需求",
    "sortOrder": 16,
    "name": "项目一级计划",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.2 制定项目一级计划"
  },
  {
    "key": "pdf26_2_3_1",
    "stage": "需求",
    "sortOrder": 17,
    "name": "项目营销二级计划",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.3 制定营销领域二级计划"
  },
  {
    "key": "pdf26_2_5_1",
    "stage": "需求",
    "sortOrder": 18,
    "name": "客户调研计划",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.5 编制客户需求调研计划"
  },
  {
    "key": "pdf26_2_6_1",
    "stage": "需求",
    "sortOrder": 19,
    "name": "售前胶片",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.6 编制产品早期售前胶片"
  },
  {
    "key": "pdf26_2_9_1",
    "stage": "需求",
    "sortOrder": 20,
    "name": "目标客户清单及需求总结",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.9 目标客户及决策链识别"
  },
  {
    "key": "pdf26_2_10_1",
    "stage": "需求",
    "sortOrder": 21,
    "name": "竞争分析及策略",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.10 标杆/竞品应用场景分析"
  },
  {
    "key": "pdf26_2_11_1",
    "stage": "需求",
    "sortOrder": 22,
    "name": "客户需求分析",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.11 客户需求分析"
  },
  {
    "key": "pdf26_2_12_1",
    "stage": "需求",
    "sortOrder": 23,
    "name": "需求映射表（产品功能技术指标）",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.12 需求映射"
  },
  {
    "key": "pdf26_2_13_1",
    "stage": "需求",
    "sortOrder": 24,
    "name": "产品卖点设计（BAF）",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.13 客户价值及产品卖点设计（BAFF）"
  },
  {
    "key": "pdf26_2_14_1",
    "stage": "需求",
    "sortOrder": 25,
    "name": "销量预测",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.14 销量预测"
  },
  {
    "key": "pdf26_2_15_1",
    "stage": "需求",
    "sortOrder": 26,
    "name": "市场基线",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.15 确定产品四个基线（初版）"
  },
  {
    "key": "pdf26_2_15_2",
    "stage": "需求",
    "sortOrder": 27,
    "name": "功能基线",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.15 确定产品四个基线（初版）"
  },
  {
    "key": "pdf26_2_15_3",
    "stage": "需求",
    "sortOrder": 28,
    "name": "时间基线",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.15 确定产品四个基线（初版）"
  },
  {
    "key": "pdf26_2_15_4",
    "stage": "需求",
    "sortOrder": 29,
    "name": "成本基线",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.15 确定产品四个基线（初版）"
  },
  {
    "key": "pdf26_2_16_1",
    "stage": "需求",
    "sortOrder": 30,
    "name": "确定产品四个基线（初版）",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.16 编制市场评审报告"
  },
  {
    "key": "pdf26_2_16_2",
    "stage": "需求",
    "sortOrder": 31,
    "name": "市场调研分析报告",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.16 编制市场评审报告"
  },
  {
    "key": "pdf26_2_17_1",
    "stage": "需求",
    "sortOrder": 32,
    "name": "市场评审报告",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "2.17 方案立项（市场评审）"
  },
  {
    "key": "pdf26_3_1_1",
    "stage": "总设计方案",
    "sortOrder": 33,
    "name": "客户需求验证记录",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.1 目标客户需求验证"
  },
  {
    "key": "pdf26_3_2_1",
    "stage": "总设计方案",
    "sortOrder": 34,
    "name": "早期目标客户清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.2 识别早期销售的目标客户"
  },
  {
    "key": "pdf26_3_3_1",
    "stage": "总设计方案",
    "sortOrder": 35,
    "name": "销量承诺",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.3 销量承诺"
  },
  {
    "key": "pdf26_3_4_1_1",
    "stage": "总设计方案",
    "sortOrder": 36,
    "name": "可测试性分析报告",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.4.1 可测试性分析"
  },
  {
    "key": "pdf26_3_4_2_1",
    "stage": "总设计方案",
    "sortOrder": 37,
    "name": "可制造性需求/DFM输入",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.4.2 可制造性需求定义"
  },
  {
    "key": "pdf26_3_4_3_1",
    "stage": "总设计方案",
    "sortOrder": 38,
    "name": "可采购性需求/关键物料策略",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.4.3 可采购性需求定义"
  },
  {
    "key": "pdf26_3_5_1",
    "stage": "总设计方案",
    "sortOrder": 39,
    "name": "需求分解分配矩阵/CBB分析",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.5 需求分解分配及CBB应用分析"
  },
  {
    "key": "pdf26_3_6_1",
    "stage": "总设计方案",
    "sortOrder": 40,
    "name": "技术可行性论证报告",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.6 技术可行性论证"
  },
  {
    "key": "pdf26_3_7_1",
    "stage": "总设计方案",
    "sortOrder": 41,
    "name": "技术可行性评审结论",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.7 技术可行性评审"
  },
  {
    "key": "pdf26_3_8_1",
    "stage": "总设计方案",
    "sortOrder": 42,
    "name": "产品总体方案",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.8 产品总体方案设计"
  },
  {
    "key": "pdf26_3_9_1",
    "stage": "总设计方案",
    "sortOrder": 43,
    "name": "系统设计方案评审结论",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.9 总设计方案预评审"
  },
  {
    "key": "pdf26_3_10_1",
    "stage": "总设计方案",
    "sortOrder": 44,
    "name": "产品总体设计方案",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.10 产品总设计方案评审"
  },
  {
    "key": "pdf26_3_10_2",
    "stage": "总设计方案",
    "sortOrder": 45,
    "name": "关键器件清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.10 产品总设计方案评审"
  },
  {
    "key": "pdf26_3_10_3",
    "stage": "总设计方案",
    "sortOrder": 46,
    "name": "风险清单（更新）",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.10 产品总设计方案评审"
  },
  {
    "key": "pdf26_3_10_4",
    "stage": "总设计方案",
    "sortOrder": 47,
    "name": "新增物料清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.10 产品总设计方案评审"
  },
  {
    "key": "pdf26_3_10_5",
    "stage": "总设计方案",
    "sortOrder": 48,
    "name": "总设计方案评审报告",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.10 产品总设计方案评审"
  },
  {
    "key": "pdf26_3_11_1",
    "stage": "总设计方案",
    "sortOrder": 49,
    "name": "关键路径/关键资源清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.11 明确关键路径与关键资源"
  },
  {
    "key": "pdf26_3_12_1",
    "stage": "总设计方案",
    "sortOrder": 50,
    "name": "目标成本/BOM估算/项目预算",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "3.12 产品成本分析及项目预算"
  },
  {
    "key": "pdf26_3_13_1",
    "stage": "总设计方案",
    "sortOrder": 51,
    "name": "销量承诺基线",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.13 签订销量承诺"
  },
  {
    "key": "pdf26_3_14_1",
    "stage": "总设计方案",
    "sortOrder": 52,
    "name": "四基线（冻结版）/资源承诺",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.14 明确功能性能成本时间基线及关键资源"
  },
  {
    "key": "pdf26_3_15_1",
    "stage": "总设计方案",
    "sortOrder": 53,
    "name": "硬件概要设计文档",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.15 硬件概要设计"
  },
  {
    "key": "pdf26_3_16_1",
    "stage": "总设计方案",
    "sortOrder": 54,
    "name": "软件总体设计文档",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.16 软件概要设计"
  },
  {
    "key": "pdf26_3_17_1",
    "stage": "总设计方案",
    "sortOrder": 55,
    "name": "结构概要设计文档",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "3.17 结构概要设计"
  },
  {
    "key": "pdf26_3_18_1",
    "stage": "总设计方案",
    "sortOrder": 56,
    "name": "概设方案评审通过结论",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.18 概设方案评审"
  },
  {
    "key": "pdf26_3_19_1",
    "stage": "总设计方案",
    "sortOrder": 57,
    "name": "工业设计方案",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.19 ID设计"
  },
  {
    "key": "pdf26_3_20_1",
    "stage": "总设计方案",
    "sortOrder": 58,
    "name": "ID方案评审通过结论",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.20 ID方案评审"
  },
  {
    "key": "pdf26_3_21_1",
    "stage": "总设计方案",
    "sortOrder": 59,
    "name": "研发评审报告",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.21 编制研发评审报告"
  },
  {
    "key": "pdf26_3_21_2",
    "stage": "总设计方案",
    "sortOrder": 60,
    "name": "研发沟通要素",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.21 编制研发评审报告"
  },
  {
    "key": "pdf26_3_21_3",
    "stage": "总设计方案",
    "sortOrder": 61,
    "name": "财经沟通要素",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.21 编制研发评审报告"
  },
  {
    "key": "pdf26_3_21_4",
    "stage": "总设计方案",
    "sortOrder": 62,
    "name": "计划资源沟通要素",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.21 编制研发评审报告"
  },
  {
    "key": "pdf26_3_22_1",
    "stage": "总设计方案",
    "sortOrder": 63,
    "name": "研发评审报告",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.22 研发立项（计划决策评审）"
  },
  {
    "key": "pdf26_3_22_2",
    "stage": "总设计方案",
    "sortOrder": 64,
    "name": "研发沟通要素表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.22 研发立项（计划决策评审）"
  },
  {
    "key": "pdf26_3_22_3",
    "stage": "总设计方案",
    "sortOrder": 65,
    "name": "财经沟通要素表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.22 研发立项（计划决策评审）"
  },
  {
    "key": "pdf26_3_22_4",
    "stage": "总设计方案",
    "sortOrder": 66,
    "name": "计划资源沟通要素表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.22 研发立项（计划决策评审）"
  },
  {
    "key": "pdf26_3_22_5",
    "stage": "总设计方案",
    "sortOrder": 67,
    "name": "决策评审要素表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.22 研发立项（计划决策评审）"
  },
  {
    "key": "pdf26_3_22_6",
    "stage": "总设计方案",
    "sortOrder": 68,
    "name": "内部项目合同书",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.22 研发立项（计划决策评审）"
  },
  {
    "key": "pdf26_3_22_7",
    "stage": "总设计方案",
    "sortOrder": 69,
    "name": "研发立项评审决议",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "3.22 研发立项（计划决策评审）"
  },
  {
    "key": "pdf26_4_1_1",
    "stage": "EVT",
    "sortOrder": 70,
    "name": "产品销售一纸禅",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.1 编制产品销售一纸禅"
  },
  {
    "key": "pdf26_4_2_1",
    "stage": "EVT",
    "sortOrder": 71,
    "name": "目标大客户清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.2 目标大客户筛选"
  },
  {
    "key": "pdf26_4_3_1",
    "stage": "EVT",
    "sortOrder": 72,
    "name": "产品配置及定价策略",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.3 制定早期销售的产品配置及定价策略"
  },
  {
    "key": "pdf26_4_4_1",
    "stage": "EVT",
    "sortOrder": 73,
    "name": "客户交流记录",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.4 目标大客户早期客户交流"
  },
  {
    "key": "pdf26_4_5_1",
    "stage": "EVT",
    "sortOrder": 74,
    "name": "硬件详细方案",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.5 硬件详细方案设计"
  },
  {
    "key": "pdf26_4_5_1_1",
    "stage": "EVT",
    "sortOrder": 75,
    "name": "电路原理图",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.5.1 原理图设计"
  },
  {
    "key": "pdf26_4_5_2_1",
    "stage": "EVT",
    "sortOrder": 76,
    "name": "PCB LAYOUT",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.5.2 PCB Layout"
  },
  {
    "key": "pdf26_4_6_1",
    "stage": "EVT",
    "sortOrder": 77,
    "name": "软件详细方案",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.6 软件详细方案设计"
  },
  {
    "key": "pdf26_4_7_1",
    "stage": "EVT",
    "sortOrder": 78,
    "name": "结构详细方案",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "4.7 结构详细方案设计"
  },
  {
    "key": "pdf26_4_8_1",
    "stage": "EVT",
    "sortOrder": 79,
    "name": "详细设计方案评审结论",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.8 详细设计方案预评审"
  },
  {
    "key": "pdf26_4_9_1",
    "stage": "EVT",
    "sortOrder": 80,
    "name": "硬件详设方案",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.9 详设方案评审"
  },
  {
    "key": "pdf26_4_9_2",
    "stage": "EVT",
    "sortOrder": 81,
    "name": "结构详设方案",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "4.9 详设方案评审"
  },
  {
    "key": "pdf26_4_9_3",
    "stage": "EVT",
    "sortOrder": 82,
    "name": "软件详设方案",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.9 详设方案评审"
  },
  {
    "key": "pdf26_4_9_4",
    "stage": "EVT",
    "sortOrder": 83,
    "name": "初版BOM清单及成本核算",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "4.9 详设方案评审"
  },
  {
    "key": "pdf26_4_9_5",
    "stage": "EVT",
    "sortOrder": 84,
    "name": "问题履历表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.9 详设方案评审"
  },
  {
    "key": "pdf26_4_9_6",
    "stage": "EVT",
    "sortOrder": 85,
    "name": "风险清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.9 详设方案评审"
  },
  {
    "key": "pdf26_4_9_7",
    "stage": "EVT",
    "sortOrder": 86,
    "name": "新增物料清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.9 详设方案评审"
  },
  {
    "key": "pdf26_4_9_8",
    "stage": "EVT",
    "sortOrder": 87,
    "name": "详细设计评审报告",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.9 详设方案评审"
  },
  {
    "key": "pdf26_4_10_1",
    "stage": "EVT",
    "sortOrder": 88,
    "name": "硬件详细设计文档/图纸/BOM",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "4.10 硬件详细开发"
  },
  {
    "key": "pdf26_4_10_4_1",
    "stage": "EVT",
    "sortOrder": 89,
    "name": "硬件单板测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "4.10.4 硬件调试测试"
  },
  {
    "key": "pdf26_4_11_1",
    "stage": "EVT",
    "sortOrder": 90,
    "name": "软件详细设计文档/代码",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.11 软件详细开发"
  },
  {
    "key": "pdf26_4_12_1",
    "stage": "EVT",
    "sortOrder": 91,
    "name": "结构详细设计文档/图纸",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "4.12 结构详细开发"
  },
  {
    "key": "pdf26_4_13_1_1",
    "stage": "EVT",
    "sortOrder": 92,
    "name": "测试用例",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.13.1 测试用例编写"
  },
  {
    "key": "pdf26_4_13_2_1",
    "stage": "EVT",
    "sortOrder": 93,
    "name": "测试用例评审结论",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.13.2 测试用例评审"
  },
  {
    "key": "pdf26_4_15_1",
    "stage": "EVT",
    "sortOrder": 94,
    "name": "原型机测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "4.15 原型机测试"
  },
  {
    "key": "pdf26_4_16_1",
    "stage": "EVT",
    "sortOrder": 95,
    "name": "原型机预评审结论",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.16 原型机（EVT）预评审"
  },
  {
    "key": "pdf26_4_17_1",
    "stage": "EVT",
    "sortOrder": 96,
    "name": "硬件测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "4.17 验证立项（研发决策评审）"
  },
  {
    "key": "pdf26_4_17_2",
    "stage": "EVT",
    "sortOrder": 97,
    "name": "结构设计检查清单",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "4.17 验证立项（研发决策评审）"
  },
  {
    "key": "pdf26_4_17_3",
    "stage": "EVT",
    "sortOrder": 98,
    "name": "软件测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "4.17 验证立项（研发决策评审）"
  },
  {
    "key": "pdf26_4_17_4",
    "stage": "EVT",
    "sortOrder": 99,
    "name": "质量问题履历表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.17 验证立项（研发决策评审）"
  },
  {
    "key": "pdf26_4_17_5",
    "stage": "EVT",
    "sortOrder": 100,
    "name": "新增物料清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.17 验证立项（研发决策评审）"
  },
  {
    "key": "pdf26_4_17_6",
    "stage": "EVT",
    "sortOrder": 101,
    "name": "测试用例",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.17 验证立项（研发决策评审）"
  },
  {
    "key": "pdf26_4_17_7",
    "stage": "EVT",
    "sortOrder": 102,
    "name": "产品定义（更新）",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.17 验证立项（研发决策评审）"
  },
  {
    "key": "pdf26_4_17_8",
    "stage": "EVT",
    "sortOrder": 103,
    "name": "BOM清单及成本核算",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "4.17 验证立项（研发决策评审）"
  },
  {
    "key": "pdf26_4_17_9",
    "stage": "EVT",
    "sortOrder": 104,
    "name": "风险清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.17 验证立项（研发决策评审）"
  },
  {
    "key": "pdf26_4_17_10",
    "stage": "EVT",
    "sortOrder": 105,
    "name": "研发决策评审（原型机评审）报告",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.17 验证立项（研发决策评审）"
  },
  {
    "key": "pdf26_4_17_11",
    "stage": "EVT",
    "sortOrder": 106,
    "name": "销售一纸禅&售前胶片初稿、早期定价策略",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "4.17 验证立项（研发决策评审）"
  },
  {
    "key": "pdf26_5_1_1",
    "stage": "DVT",
    "sortOrder": 107,
    "name": "结构设计规范自检表",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "5.1 模具设计评审/开模"
  },
  {
    "key": "pdf26_5_1_2",
    "stage": "DVT",
    "sortOrder": 108,
    "name": "结构件模具加工要求及模具设计",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "5.1 模具设计评审/开模"
  },
  {
    "key": "pdf26_5_1_3",
    "stage": "DVT",
    "sortOrder": 109,
    "name": "结构设计方案",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "5.1 模具设计评审/开模"
  },
  {
    "key": "pdf26_5_1_4",
    "stage": "DVT",
    "sortOrder": 110,
    "name": "CMF（终版）",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.1 模具设计评审/开模"
  },
  {
    "key": "pdf26_5_1_5",
    "stage": "DVT",
    "sortOrder": 111,
    "name": "模具清单及报价",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "5.1 模具设计评审/开模"
  },
  {
    "key": "pdf26_5_1_6",
    "stage": "DVT",
    "sortOrder": 112,
    "name": "模具DFM报告",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "5.1 模具设计评审/开模"
  },
  {
    "key": "pdf26_5_2_2_1",
    "stage": "DVT",
    "sortOrder": 113,
    "name": "模具报价清单",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "5.2.2 模具报价"
  },
  {
    "key": "pdf26_5_2_3_1",
    "stage": "DVT",
    "sortOrder": 114,
    "name": "模具开模检查表",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "5.2.3 模具设计DFM评审"
  },
  {
    "key": "pdf26_5_2_3_2",
    "stage": "DVT",
    "sortOrder": 115,
    "name": "结构件模具加工要求及模具设计",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "5.2.3 模具设计DFM评审"
  },
  {
    "key": "pdf26_5_2_3_3",
    "stage": "DVT",
    "sortOrder": 116,
    "name": "结合ID配色、表面处理、工艺要求等",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.2.3 模具设计DFM评审"
  },
  {
    "key": "pdf26_5_9_1",
    "stage": "DVT",
    "sortOrder": 117,
    "name": "包装规范",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.9 试产前准备"
  },
  {
    "key": "pdf26_5_9_2",
    "stage": "DVT",
    "sortOrder": 118,
    "name": "BOM导入",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "5.9 试产前准备"
  },
  {
    "key": "pdf26_5_9_3",
    "stage": "DVT",
    "sortOrder": 119,
    "name": "工艺文件（工艺流程图、半成品测试、产测、成品测试）",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.9 试产前准备"
  },
  {
    "key": "pdf26_5_9_4",
    "stage": "DVT",
    "sortOrder": 120,
    "name": "检验文件（来料检验、半成品检验、出货检验）",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.9 试产前准备"
  },
  {
    "key": "pdf26_5_9_5",
    "stage": "DVT",
    "sortOrder": 121,
    "name": "PCB生产文件（PCB制板要求、PCB装配图、坐标文件、Gerber文件、BOM清单）",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "5.9 试产前准备"
  },
  {
    "key": "pdf26_5_9_6",
    "stage": "DVT",
    "sortOrder": 122,
    "name": "结构2D图纸",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "5.9 试产前准备"
  },
  {
    "key": "pdf26_5_9_7",
    "stage": "DVT",
    "sortOrder": 123,
    "name": "外观检验标准",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.9 试产前准备"
  },
  {
    "key": "pdf26_5_9_8",
    "stage": "DVT",
    "sortOrder": 124,
    "name": "试产条件确认表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.9 试产前准备"
  },
  {
    "key": "pdf26_5_9_1_2_1",
    "stage": "DVT",
    "sortOrder": 125,
    "name": "BOM表",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "5.9.1.2 下单备料"
  },
  {
    "key": "pdf26_5_9_2_3_1",
    "stage": "DVT",
    "sortOrder": 126,
    "name": "Gerber、BOM等硬件生产资料",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "5.9.2.3 硬件生产资料"
  },
  {
    "key": "pdf26_5_9_3_1",
    "stage": "DVT",
    "sortOrder": 127,
    "name": "产品2D图纸、CMF（配色、表面处理等）",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "5.9.3 结构资料"
  },
  {
    "key": "pdf26_5_9_4_3_1",
    "stage": "DVT",
    "sortOrder": 128,
    "name": "组装SOP、产测软件、固件烧录&产测SOP等工艺文件",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.9.4.3 产品工艺文件"
  },
  {
    "key": "pdf26_5_9_4_3_2",
    "stage": "DVT",
    "sortOrder": 129,
    "name": "试产治工具、测试设备清单/准备",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.9.4.3 产品工艺文件"
  },
  {
    "key": "pdf26_5_9_4_4_1",
    "stage": "DVT",
    "sortOrder": 130,
    "name": "来料&半成品&成品检验SOP",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.9.4.4 产品检验文件"
  },
  {
    "key": "pdf26_5_11_1",
    "stage": "DVT",
    "sortOrder": 131,
    "name": "物料齐套确认",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.11 试生产条件评审/试产前会议"
  },
  {
    "key": "pdf26_5_11_2",
    "stage": "DVT",
    "sortOrder": 132,
    "name": "产品工艺文件、检验文件",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.11 试生产条件评审/试产前会议"
  },
  {
    "key": "pdf26_5_11_3",
    "stage": "DVT",
    "sortOrder": 133,
    "name": "试产治工具、测试设备确认",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.11 试生产条件评审/试产前会议"
  },
  {
    "key": "pdf26_5_11_4",
    "stage": "DVT",
    "sortOrder": 134,
    "name": "上线组装测试安排及注意事项确认",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.11 试生产条件评审/试产前会议"
  },
  {
    "key": "pdf26_5_12_1",
    "stage": "DVT",
    "sortOrder": 135,
    "name": "DVT试产总结",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.12 DVT试产"
  },
  {
    "key": "pdf26_5_12_2",
    "stage": "DVT",
    "sortOrder": 136,
    "name": "试产直通率",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.12 DVT试产"
  },
  {
    "key": "pdf26_5_13_1",
    "stage": "DVT",
    "sortOrder": 137,
    "name": "软件功能测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.13 DVT功能/性能测试"
  },
  {
    "key": "pdf26_5_13_2",
    "stage": "DVT",
    "sortOrder": 138,
    "name": "整机功能测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.13 DVT功能/性能测试"
  },
  {
    "key": "pdf26_5_13_3",
    "stage": "DVT",
    "sortOrder": 139,
    "name": "性能测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.13 DVT功能/性能测试"
  },
  {
    "key": "pdf26_5_13_4",
    "stage": "DVT",
    "sortOrder": 140,
    "name": "可靠性测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.13 DVT功能/性能测试"
  },
  {
    "key": "pdf26_5_13_5",
    "stage": "DVT",
    "sortOrder": 141,
    "name": "产品质量履历表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.13 DVT功能/性能测试"
  },
  {
    "key": "pdf26_5_14_1",
    "stage": "DVT",
    "sortOrder": 142,
    "name": "整机/锂电池/适配器认证测试报告及资料",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.14 产品认证测试"
  },
  {
    "key": "pdf26_5_15_1",
    "stage": "DVT",
    "sortOrder": 143,
    "name": "BETA测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.15 产品BETA测试"
  },
  {
    "key": "pdf26_5_18_1",
    "stage": "DVT",
    "sortOrder": 144,
    "name": "早期客户销售记录",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.18 重点客户 A样品送样"
  },
  {
    "key": "pdf26_5_19_1",
    "stage": "DVT",
    "sortOrder": 145,
    "name": "客户样品测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.19 重点客户 A样品完成测试"
  },
  {
    "key": "pdf26_5_21_1",
    "stage": "DVT",
    "sortOrder": 146,
    "name": "销售FAQ",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.21 销售常见问题解答整理"
  },
  {
    "key": "pdf26_5_22_1",
    "stage": "DVT",
    "sortOrder": 147,
    "name": "成功案例",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.22 成功案例总结"
  },
  {
    "key": "pdf26_5_23_1",
    "stage": "DVT",
    "sortOrder": 148,
    "name": "研发交付评审结论",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.23 研发交付预评审"
  },
  {
    "key": "pdf26_5_24_1",
    "stage": "DVT",
    "sortOrder": 149,
    "name": "软件功能测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_5_24_2",
    "stage": "DVT",
    "sortOrder": 150,
    "name": "整机功能测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_5_24_3",
    "stage": "DVT",
    "sortOrder": 151,
    "name": "性能测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_5_24_4",
    "stage": "DVT",
    "sortOrder": 152,
    "name": "可靠性测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_5_24_5",
    "stage": "DVT",
    "sortOrder": 153,
    "name": "关键器件验证报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_5_24_6",
    "stage": "DVT",
    "sortOrder": 154,
    "name": "关键器件规格书",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_5_24_7",
    "stage": "DVT",
    "sortOrder": 155,
    "name": "质量问题履历表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_5_24_8",
    "stage": "DVT",
    "sortOrder": 156,
    "name": "风险清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_5_24_9",
    "stage": "DVT",
    "sortOrder": 157,
    "name": "BOM清单及成本核算",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_5_24_10",
    "stage": "DVT",
    "sortOrder": 158,
    "name": "新增物料清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_5_24_11",
    "stage": "DVT",
    "sortOrder": 159,
    "name": "产品资料（产品官方名称、价格清单、产品信息地图、产品宣传彩页、产品手册、用户手册）",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_5_24_12",
    "stage": "DVT",
    "sortOrder": 160,
    "name": "研发交付评审报告",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "5.24 研发交付评审"
  },
  {
    "key": "pdf26_6_1_1",
    "stage": "MP",
    "sortOrder": 161,
    "name": "小批试生产条件确认表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.1 小批量生产条件通过"
  },
  {
    "key": "pdf26_6_1_1_1",
    "stage": "MP",
    "sortOrder": 162,
    "name": "硬件生产资料、PCB工艺文件等",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.1.1 硬件资料"
  },
  {
    "key": "pdf26_6_1_2_1",
    "stage": "MP",
    "sortOrder": 163,
    "name": "2D图纸",
    "isRequired": true,
    "suggestedArtifactKind": "vault_file_3d",
    "description": "6.1.2 结构资料"
  },
  {
    "key": "pdf26_6_1_3_1",
    "stage": "MP",
    "sortOrder": 164,
    "name": "包装规范、BOM、外观镭雕/标签设计资料等",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "6.1.3 产品资料"
  },
  {
    "key": "pdf26_6_1_4_1",
    "stage": "MP",
    "sortOrder": 165,
    "name": "生产流程、工艺规范、SOP初稿、质检要求等",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.1.4 工艺资料"
  },
  {
    "key": "pdf26_6_3_1",
    "stage": "MP",
    "sortOrder": 166,
    "name": "PVT试产总结",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.3 PVT试产"
  },
  {
    "key": "pdf26_6_3_2",
    "stage": "MP",
    "sortOrder": 167,
    "name": "试产直通率",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.3 PVT试产"
  },
  {
    "key": "pdf26_6_4_1",
    "stage": "MP",
    "sortOrder": 168,
    "name": "软件功能测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "6.4 PVT功能/性能测试"
  },
  {
    "key": "pdf26_6_4_2",
    "stage": "MP",
    "sortOrder": 169,
    "name": "整机功能测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "6.4 PVT功能/性能测试"
  },
  {
    "key": "pdf26_6_4_3",
    "stage": "MP",
    "sortOrder": 170,
    "name": "性能测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "6.4 PVT功能/性能测试"
  },
  {
    "key": "pdf26_6_4_4",
    "stage": "MP",
    "sortOrder": 171,
    "name": "可靠性测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "6.4 PVT功能/性能测试"
  },
  {
    "key": "pdf26_6_4_5",
    "stage": "MP",
    "sortOrder": 172,
    "name": "产品质量履历表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.4 PVT功能/性能测试"
  },
  {
    "key": "pdf26_6_6_1",
    "stage": "MP",
    "sortOrder": 173,
    "name": "CBB建议",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.6 CBB建议"
  },
  {
    "key": "pdf26_6_7_1",
    "stage": "MP",
    "sortOrder": 174,
    "name": "采购准备评估结论",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.7 采购准备评估"
  },
  {
    "key": "pdf26_6_8_1",
    "stage": "MP",
    "sortOrder": 175,
    "name": "制造准备评估结论",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.8 制造准备评估"
  },
  {
    "key": "pdf26_6_10_1",
    "stage": "MP",
    "sortOrder": 176,
    "name": "修订版销售工具包",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.10 修订销售工具包"
  },
  {
    "key": "pdf26_6_11_1",
    "stage": "MP",
    "sortOrder": 177,
    "name": "销售工具包",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.11 销售工具包培训"
  },
  {
    "key": "pdf26_6_11_2",
    "stage": "MP",
    "sortOrder": 178,
    "name": "培训记录",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.11 销售工具包培训"
  },
  {
    "key": "pdf26_6_12_1",
    "stage": "MP",
    "sortOrder": 179,
    "name": "样板点建设结果",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.12 样板点建设"
  },
  {
    "key": "pdf26_6_13_1",
    "stage": "MP",
    "sortOrder": 180,
    "name": "市场宣传及推广计划",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.13 制定市场宣传及推广计划"
  },
  {
    "key": "pdf26_6_14_1",
    "stage": "MP",
    "sortOrder": 181,
    "name": "软文/Blog/官网/发布素材等",
    "isRequired": true,
    "suggestedArtifactKind": "release_package",
    "description": "6.14 编制软性文章/Blog/发布素材等"
  },
  {
    "key": "pdf26_6_15_1",
    "stage": "MP",
    "sortOrder": 182,
    "name": "BOM清单",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "6.15 推广立项（发布决策评审）"
  },
  {
    "key": "pdf26_6_15_2",
    "stage": "MP",
    "sortOrder": 183,
    "name": "质量问题履历表",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.15 推广立项（发布决策评审）"
  },
  {
    "key": "pdf26_6_15_3",
    "stage": "MP",
    "sortOrder": 184,
    "name": "认证资料",
    "isRequired": true,
    "suggestedArtifactKind": "compliance_cert",
    "description": "6.15 推广立项（发布决策评审）"
  },
  {
    "key": "pdf26_6_15_4",
    "stage": "MP",
    "sortOrder": 185,
    "name": "材质证明",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.15 推广立项（发布决策评审）"
  },
  {
    "key": "pdf26_6_15_5",
    "stage": "MP",
    "sortOrder": 186,
    "name": "产品资料（产品官方名称、价格清单、产品信息地图、产品宣传彩页、产品手册、用户手册）",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.15 推广立项（发布决策评审）"
  },
  {
    "key": "pdf26_6_15_6",
    "stage": "MP",
    "sortOrder": 187,
    "name": "稳定性测试报告",
    "isRequired": true,
    "suggestedArtifactKind": "dvt_report",
    "description": "6.15 推广立项（发布决策评审）"
  },
  {
    "key": "pdf26_6_15_7",
    "stage": "MP",
    "sortOrder": 188,
    "name": "新增物料清单",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.15 推广立项（发布决策评审）"
  },
  {
    "key": "pdf26_6_15_8",
    "stage": "MP",
    "sortOrder": 189,
    "name": "中英文官网Blog",
    "isRequired": true,
    "suggestedArtifactKind": "document",
    "description": "6.15 推广立项（发布决策评审）"
  },
  {
    "key": "pdf26_6_15_9",
    "stage": "MP",
    "sortOrder": 190,
    "name": "转量产评审报告",
    "isRequired": true,
    "suggestedArtifactKind": "release_package",
    "description": "6.15 推广立项（发布决策评审）"
  },
  {
    "key": "pdf26_6_15_10",
    "stage": "MP",
    "sortOrder": 191,
    "name": "BOM清单及成本核算",
    "isRequired": true,
    "suggestedArtifactKind": "ebom_baseline",
    "description": "6.15 推广立项（发布决策评审）"
  },
  {
    "key": "pdf26_6_15_11",
    "stage": "MP",
    "sortOrder": 192,
    "name": "CBB建议、销售工具包发布及培训",
    "isRequired": true,
    "suggestedArtifactKind": "release_package",
    "description": "6.15 推广立项（发布决策评审）"
  },
  {
    "key": "pdf26_6_15_12",
    "stage": "MP",
    "sortOrder": 193,
    "name": "产品量产准备评估",
    "isRequired": true,
    "suggestedArtifactKind": "release_package",
    "description": "6.15 推广立项（发布决策评审）"
  }
];
