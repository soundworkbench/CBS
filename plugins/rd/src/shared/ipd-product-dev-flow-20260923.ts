import type { IpdPhaseKey } from './ipd/types';

export const PRODUCT_DEV_FLOW_TEMPLATE_KEY = 'ipd_product_dev_flow_20260923';

const levels = {
  L1: '营销二级计划',
  L2: '决策评审/研发一级计划',
  L3: '研发二级计划',
  L4: '研发一级计划',
  L5: '研发三级计划',
  L6: '决策评审',
} as const;

const roles = {
  R1: '产品经理',
  R2: '市场经理',
  R3: '项目经理',
  R4: null,
  R5: '测试代表',
  R6: '工程代表',
  R7: '采购代表',
  R8: '系统工程师',
  R9: '硬件代表',
  R10: '软件代表',
  R11: '结构代表',
  R12: 'ID代表',
  R13: '品质代表',
  R14: '生产',
  R15: '销售代表',
} as const;

export interface ProductDevFlowNode {
  id: number;
  wbs: string;
  name: string;
  level: typeof levels[keyof typeof levels];
  durationDays: number;
  role: typeof roles[keyof typeof roles];
  predecessorIds: readonly number[];
  critical: boolean;
  summary: boolean;
  reviewType?: 'DCP' | 'PEER_REVIEW' | 'PRE_REVIEW' | 'TR';
  deliverables: readonly string[];
}

export interface ProductDevFlowStage {
  order: number;
  code: IpdPhaseKey;
  name: string;
  shortName: string;
  durationDays: number;
  closingReviewWbs: string;
  nodes: readonly ProductDevFlowNode[];
}

export const PRODUCT_DEV_FLOW_STAGES: readonly ProductDevFlowStage[] = [
  {
    order: 1,
    code: 'charter',
    name: '立项阶段（Charter）',
    shortName: '立项',
    durationDays: 25,
    closingReviewWbs: '1.13',
    nodes: [
      {
        id: 2, wbs: '1.1', name: '产品初步构想',
        level: levels.L1, durationDays: 2, role: roles.R1,
        predecessorIds: [], critical: true, summary: false,
        deliverables: ['产品初步构想/机会说明'],
      },
      {
        id: 3, wbs: '1.2', name: '初步市场分析',
        level: levels.L1, durationDays: 3, role: roles.R2,
        predecessorIds: [2], critical: true, summary: false,
        deliverables: ['初步市场分析'],
      },
      {
        id: 4, wbs: '1.3', name: '产品定位及战略目标',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [3], critical: true, summary: false,
        deliverables: ['产品定位及战略目标'],
      },
      {
        id: 5, wbs: '1.4', name: '初步竞争分析',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [3], critical: true, summary: false,
        deliverables: ['初步竞争分析'],
      },
      {
        id: 6, wbs: '1.5', name: '产品初步功能性能设定',
        level: levels.L1, durationDays: 3, role: roles.R1,
        predecessorIds: [5], critical: true, summary: false,
        deliverables: ['初步功能性能清单'],
      },
      {
        id: 7, wbs: '1.6', name: '产品卖点初步设计',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [6], critical: true, summary: false,
        deliverables: ['产品卖点初稿'],
      },
      {
        id: 8, wbs: '1.7', name: '初步销售策略制定',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [7, 4], critical: true, summary: false,
        deliverables: ['初步销售策略'],
      },
      {
        id: 9, wbs: '1.8', name: '初步销量预测及承诺',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [8], critical: true, summary: false,
        deliverables: ['初步销量预测及承诺'],
      },
      {
        id: 10, wbs: '1.9', name: '初步成本需求',
        level: levels.L1, durationDays: 2, role: roles.R1,
        predecessorIds: [9], critical: true, summary: false,
        deliverables: ['目标成本初稿'],
      },
      {
        id: 11, wbs: '1.10', name: '初步进度需求',
        level: levels.L1, durationDays: 1, role: roles.R3,
        predecessorIds: [6], critical: false, summary: false,
        deliverables: ['阶段进度计划'],
      },
      {
        id: 12, wbs: '1.11', name: '产品三年财务目标初步分析',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [10], critical: true, summary: false,
        deliverables: ['三年财务目标初稿'],
      },
      {
        id: 13, wbs: '1.12', name: '编制产品开发项目任务书',
        level: levels.L1, durationDays: 2, role: roles.R1,
        predecessorIds: [11, 12], critical: true, summary: false,
        deliverables: ['产品开发项目任务书'],
      },
      {
        id: 14, wbs: '1.13', name: '市场立项（任务书评审）',
        level: levels.L2, durationDays: 1, role: roles.R1,
        predecessorIds: [13], critical: true, summary: false, reviewType: 'DCP',
        deliverables: ['产品开发项目任务书', '市场立项评审决议'],
      },
    ],
  },
  {
    order: 2,
    code: 'concept',
    name: '概念阶段',
    shortName: '概念',
    durationDays: 24,
    closingReviewWbs: '2.17',
    nodes: [
      {
        id: 16, wbs: '2.1', name: '组建概念阶段项目团队',
        level: levels.L3, durationDays: 1, role: roles.R3,
        predecessorIds: [14], critical: false, summary: false,
        deliverables: ['项目团队'],
      },
      {
        id: 17, wbs: '2.2', name: '制定项目一级计划',
        level: levels.L3, durationDays: 2, role: roles.R3,
        predecessorIds: [14], critical: false, summary: false,
        deliverables: ['项目一级计划'],
      },
      {
        id: 18, wbs: '2.3', name: '制定营销领域二级计划',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [14], critical: false, summary: false,
        deliverables: ['项目营销二级计划'],
      },
      {
        id: 19, wbs: '2.4', name: '市场细分',
        level: levels.L1, durationDays: 3, role: roles.R2,
        predecessorIds: [14], critical: true, summary: false,
        deliverables: [],
      },
      {
        id: 20, wbs: '2.5', name: '编制客户需求调研计划',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [18, 19], critical: true, summary: false,
        deliverables: ['客户调研计划'],
      },
      {
        id: 21, wbs: '2.6', name: '编制产品早期售前胶片',
        level: levels.L1, durationDays: 3, role: roles.R2,
        predecessorIds: [20], critical: true, summary: false,
        deliverables: ['售前胶片'],
      },
      {
        id: 22, wbs: '2.7', name: '重点客户 A需求调研',
        level: levels.L1, durationDays: 5, role: roles.R2,
        predecessorIds: [21], critical: true, summary: false,
        deliverables: [],
      },
      {
        id: 23, wbs: '2.8', name: '重点客户 B需求调研',
        level: levels.L1, durationDays: 5, role: roles.R2,
        predecessorIds: [21], critical: true, summary: false,
        deliverables: [],
      },
      {
        id: 24, wbs: '2.9', name: '目标客户及决策链识别',
        level: levels.L1, durationDays: 3, role: roles.R2,
        predecessorIds: [22, 23], critical: false, summary: false,
        deliverables: ['目标客户清单及需求总结'],
      },
      {
        id: 25, wbs: '2.10', name: '标杆/竞品应用场景分析',
        level: levels.L1, durationDays: 3, role: roles.R2,
        predecessorIds: [22, 23], critical: false, summary: false,
        deliverables: ['竞争分析及策略'],
      },
      {
        id: 26, wbs: '2.11', name: '客户需求分析',
        level: levels.L1, durationDays: 3, role: roles.R2,
        predecessorIds: [22, 23], critical: true, summary: false,
        deliverables: ['客户需求分析'],
      },
      {
        id: 27, wbs: '2.12', name: '需求映射',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [26], critical: false, summary: false,
        deliverables: ['需求映射表（产品功能技术指标）'],
      },
      {
        id: 28, wbs: '2.13', name: '客户价值及产品卖点设计（BAFF）',
        level: levels.L1, durationDays: 3, role: roles.R2,
        predecessorIds: [26], critical: true, summary: false,
        deliverables: ['产品卖点设计（BAF）'],
      },
      {
        id: 29, wbs: '2.14', name: '销量预测',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [28, 27], critical: false, summary: false,
        deliverables: ['销量预测'],
      },
      {
        id: 30, wbs: '2.15', name: '确定产品四个基线（初版）',
        level: levels.L1, durationDays: 2, role: roles.R1,
        predecessorIds: [28], critical: true, summary: false,
        deliverables: [
          '市场基线',
          '功能基线',
          '时间基线',
          '成本基线',
        ],
      },
      {
        id: 31, wbs: '2.16', name: '编制市场评审报告',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [30], critical: true, summary: false,
        deliverables: ['确定产品四个基线（初版）', '市场调研分析报告'],
      },
      {
        id: 32, wbs: '2.17', name: '方案立项（市场评审）',
        level: levels.L2, durationDays: 1, role: roles.R2,
        predecessorIds: [31], critical: true, summary: false, reviewType: 'DCP',
        deliverables: ['市场评审报告'],
      },
    ],
  },
  {
    order: 3,
    code: 'plan',
    name: '计划阶段',
    shortName: '计划',
    durationDays: 30,
    closingReviewWbs: '3.22',
    nodes: [
      {
        id: 34, wbs: '3.1', name: '目标客户需求验证',
        level: levels.L1, durationDays: 3, role: roles.R2,
        predecessorIds: [32], critical: false, summary: false,
        deliverables: ['客户需求验证记录'],
      },
      {
        id: 35, wbs: '3.2', name: '识别早期销售的目标客户',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [34], critical: false, summary: false,
        deliverables: ['早期目标客户清单'],
      },
      {
        id: 36, wbs: '3.3', name: '销量承诺',
        level: levels.L1, durationDays: 2, role: roles.R2,
        predecessorIds: [35], critical: false, summary: false,
        deliverables: ['销量承诺'],
      },
      {
        id: 37, wbs: '3.4', name: '需求映射及产品需求分析',
        level: levels.L3, durationDays: 3, role: roles.R4,
        predecessorIds: [32], critical: true, summary: true,
        deliverables: [],
      },
      {
        id: 38, wbs: '3.4.1', name: '可测试性分析',
        level: levels.L3, durationDays: 3, role: roles.R5,
        predecessorIds: [32], critical: true, summary: false,
        deliverables: ['可测试性分析报告'],
      },
      {
        id: 39, wbs: '3.4.2', name: '可制造性需求定义',
        level: levels.L3, durationDays: 2, role: roles.R6,
        predecessorIds: [32], critical: false, summary: false,
        deliverables: ['可制造性需求/DFM输入'],
      },
      {
        id: 40, wbs: '3.4.3', name: '可采购性需求定义',
        level: levels.L3, durationDays: 2, role: roles.R7,
        predecessorIds: [32], critical: false, summary: false,
        deliverables: ['可采购性需求/关键物料策略'],
      },
      {
        id: 41, wbs: '3.5', name: '需求分解分配及CBB应用分析',
        level: levels.L3, durationDays: 3, role: roles.R8,
        predecessorIds: [37], critical: true, summary: false,
        deliverables: ['需求分解分配矩阵/CBB分析'],
      },
      {
        id: 42, wbs: '3.6', name: '技术可行性论证',
        level: levels.L3, durationDays: 2, role: roles.R8,
        predecessorIds: [41], critical: true, summary: false,
        deliverables: ['技术可行性论证报告'],
      },
      {
        id: 43, wbs: '3.7', name: '技术可行性评审',
        level: levels.L3, durationDays: 1, role: roles.R3,
        predecessorIds: [42], critical: true, summary: false, reviewType: 'PEER_REVIEW',
        deliverables: ['技术可行性评审结论'],
      },
      {
        id: 44, wbs: '3.8', name: '产品总体方案设计',
        level: levels.L3, durationDays: 5, role: roles.R8,
        predecessorIds: [43], critical: true, summary: false,
        deliverables: ['产品总体方案'],
      },
      {
        id: 45, wbs: '3.9', name: '总设计方案预评审',
        level: levels.L3, durationDays: 1, role: roles.R3,
        predecessorIds: [44], critical: true, summary: false, reviewType: 'PRE_REVIEW',
        deliverables: ['系统设计方案评审结论'],
      },
      {
        id: 46, wbs: '3.10', name: '产品总设计方案评审',
        level: levels.L4, durationDays: 1, role: roles.R3,
        predecessorIds: [45], critical: true, summary: false, reviewType: 'TR',
        deliverables: [
          '产品总体设计方案',
          '关键器件清单',
          '风险清单（更新）',
          '新增物料清单',
          '总设计方案评审报告',
        ],
      },
      {
        id: 47, wbs: '3.11', name: '明确关键路径与关键资源',
        level: levels.L3, durationDays: 2, role: roles.R3,
        predecessorIds: [43], critical: false, summary: false,
        deliverables: ['关键路径/关键资源清单'],
      },
      {
        id: 48, wbs: '3.12', name: '产品成本分析及项目预算',
        level: levels.L3, durationDays: 3, role: roles.R1,
        predecessorIds: [43], critical: false, summary: false,
        deliverables: ['目标成本/BOM估算/项目预算'],
      },
      {
        id: 49, wbs: '3.13', name: '签订销量承诺',
        level: levels.L1, durationDays: 1, role: roles.R2,
        predecessorIds: [43], critical: false, summary: false,
        deliverables: ['销量承诺基线'],
      },
      {
        id: 50, wbs: '3.14', name: '明确功能性能成本时间基线及关键资源',
        level: levels.L1, durationDays: 1, role: roles.R1,
        predecessorIds: [47, 48, 49], critical: false, summary: false,
        deliverables: ['四基线（冻结版）/资源承诺'],
      },
      {
        id: 51, wbs: '3.15', name: '硬件概要设计',
        level: levels.L3, durationDays: 5, role: roles.R9,
        predecessorIds: [46], critical: false, summary: false,
        deliverables: ['硬件概要设计文档'],
      },
      {
        id: 52, wbs: '3.16', name: '软件概要设计',
        level: levels.L3, durationDays: 5, role: roles.R10,
        predecessorIds: [46], critical: false, summary: false,
        deliverables: ['软件总体设计文档'],
      },
      {
        id: 53, wbs: '3.17', name: '结构概要设计',
        level: levels.L3, durationDays: 5, role: roles.R11,
        predecessorIds: [46], critical: false, summary: false,
        deliverables: ['结构概要设计文档'],
      },
      {
        id: 54, wbs: '3.18', name: '概设方案评审',
        level: levels.L4, durationDays: 1, role: roles.R3,
        predecessorIds: [51, 52, 53], critical: false, summary: false, reviewType: 'TR',
        deliverables: ['概设方案评审通过结论'],
      },
      {
        id: 55, wbs: '3.19', name: 'ID设计',
        level: levels.L3, durationDays: 10, role: roles.R12,
        predecessorIds: [46], critical: true, summary: false,
        deliverables: ['工业设计方案'],
      },
      {
        id: 56, wbs: '3.20', name: 'ID方案评审',
        level: levels.L4, durationDays: 1, role: roles.R3,
        predecessorIds: [55], critical: true, summary: false, reviewType: 'TR',
        deliverables: ['ID方案评审通过结论'],
      },
      {
        id: 57, wbs: '3.21', name: '编制研发评审报告',
        level: levels.L3, durationDays: 2, role: roles.R3,
        predecessorIds: [54, 56], critical: true, summary: false,
        deliverables: [
          '研发评审报告',
          '研发沟通要素',
          '财经沟通要素',
          '计划资源沟通要素',
        ],
      },
      {
        id: 58, wbs: '3.22', name: '研发立项（计划决策评审）',
        level: levels.L2, durationDays: 1, role: roles.R3,
        predecessorIds: [57], critical: true, summary: false, reviewType: 'DCP',
        deliverables: [
          '研发评审报告',
          '研发沟通要素表',
          '财经沟通要素表',
          '计划资源沟通要素表',
          '决策评审要素表',
          '内部项目合同书',
          '研发立项评审决议',
        ],
      },
    ],
  },
];
