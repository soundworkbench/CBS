import { CBB_FLOW_STAGES, CBB_FLOW_TEMPLATE_KEY } from '../projectStages';
import { projectFlowTemplate, type Step } from './projectFlowTemplate';

export { CBB_FLOW_TEMPLATE_KEY };

function resultSteps(n: 1 | 2 | 3 | 4): Step[] {
  const phase = `result${n}` as const;
  const result = '成果' + n;
  const quarter = '一二三四'[n - 1] + '季度';
  const id = (offset: number) => 'T' + String(12 + (n - 1) * 8 + offset).padStart(3, '0');
  const carryOver = n === 1 ? '' : `、成果${n - 1}试点问题导入`;
  return [
    [id(1), phase, result + '开发计划细化', [id(0)], '项目经理', [result + '开发任务清单、迭代计划' + carryOver]],
    [id(2), phase, result + '硬件模块开发', [id(1)], '硬件工程师', ['硬件模块原理图/PCB、样板及调试记录']],
    [id(3), phase, result + '软件模块开发', [id(1)], '软件工程师', ['软件模块代码、单元测试报告']],
    [id(4), phase, result + '测试用例设计', [id(1)], '测试工程师', [result + '测试用例及评审记录']],
    [id(5), phase, result + '集成测试验证', [id(2), id(3), id(4)], '测试工程师', [result + '集成测试报告、问题清单及闭环记录']],
    [id(6), phase, result + '试点应用验证', [id(5)], '系统工程师', ['试点应用报告、使用反馈及改进项']],
    [id(7), phase, result + '文档编制及入库准备', [id(5)], '质量工程师', ['成果规格书、使用指南、测试报告、入库申请']],
    [id(8), phase, `CBB${result}阶段评审发布（${quarter}）`, [id(6), id(7)], '项目经理',
      [result + '评审记录及结论、' + result + '版本发布通知（版本号']],
  ];
}

// Keep the supplied deliverable summaries verbatim, including partial entries.
export const CBB_FLOW_TEMPLATE = projectFlowTemplate(CBB_FLOW_TEMPLATE_KEY, 'CBB项目流程', CBB_FLOW_STAGES, [
  ['T001', 'charter', '组建CBB项目团队', [], '项目经理', ['项目团队名单、职责分工表']],
  ['T002', 'charter', 'CBB需求收集与分析', ['T001'], '产品经理', ['CBB需求清单（复用场景、来源产品线、优先级）']],
  ['T003', 'charter', '现有CBB盘点与复用分析', ['T001'], '系统工程师', ['现有CBB盘点表、复用/改进/新开发边界']],
  ['T004', 'charter', 'CBB规划及项目计划制定', ['T002', 'T003'], '项目经理', ['CBB规划（4个阶段成果范围及节奏）、项目计划、']],
  ['T005', 'charter', '项目启动/需求评审', ['T004'], '项目经理', ['项目启动会纪要、CBB需求规格书（基线）、需求评']],
  ['T006', 'detail_design', 'CBB总体架构设计', ['T005'], '系统工程师', ['CBB总体架构方案、模块划分及分阶段实现范围']],
  ['T007', 'detail_design', '接口与设计规范定义', ['T006'], '系统工程师', ['接口规范（软硬件接口、通信协议、API）、CBB']],
  ['T008', 'detail_design', '硬件CBB详细设计', ['T007'], '硬件工程师', ['硬件详细设计说明、原理框图、关键器件选型']],
  ['T009', 'detail_design', '软件CBB详细设计', ['T007'], '软件工程师', ['软件详细设计说明、模块/接口设计']],
  ['T010', 'detail_design', '结构CBB详细设计（如涉及）', ['T007'], '结构工程师', ['结构设计方案、结构约束说明']],
  ['T011', 'detail_design', 'CBB测试方案及验证计划', ['T007'], '测试工程师', ['CBB测试方案、分阶段验证计划、测试用例框架']],
  ['T012', 'detail_design', '详设方案评审', ['T008', 'T009', 'T010', 'T011'], '项目经理', ['详设方案评审记录、问题清单及结论、详设基线']],
  ...resultSteps(1), ...resultSteps(2), ...resultSteps(3), ...resultSteps(4),
  ['T045', 'delivery', '全量回归及可靠性/兼容性测试', ['T044'], '测试工程师', ['全量回归测试报告、可靠性/兼容性/环境测试报告']],
  ['T046', 'delivery', '交付资料整理', ['T044'], '系统工程师', ['CBB规格书、设计文档、BOM及成本、使用指南、']],
  ['T047', 'delivery', '研发交付评审', ['T045', 'T046'], '项目经理', ['研发交付评审记录及结论、遗留问题清单']],
  ['T048', 'release', 'CBB入库归档及编码', ['T047'], '质量工程师', ['CBB库入库记录、物料/版本编码、资料归档清单']],
  ['T049', 'release', 'CBB推广培训', ['T047'], '系统工程师', ['培训材料、培训签到表']],
  ['T050', 'release', 'CBB发布', ['T048', 'T049'], '项目经理', ['CBB发布通知、CBB目录更新']],
  ['T051', 'release', '项目复盘与关闭', ['T050'], '项目经理', ['项目复盘报告、经验教训及改进项、项目关闭审批']],
]);
