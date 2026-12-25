import { PRE_RESEARCH_FLOW_STAGES, PRE_RESEARCH_FLOW_TEMPLATE_KEY } from '../projectStages';
import { projectFlowTemplate, type Step } from './projectFlowTemplate';
import type { IpdTemplate } from './types';

export { PRE_RESEARCH_FLOW_TEMPLATE_KEY };
export const PRE_RESEARCH_FLOW_TEMPLATE_NAME = '预研开发流程';

const manager = '项目经理';
const engineer = '系统工程师';
const steps: Step[] = [
  ['1.0', 'pr_charter', '立项阶段汇总', [], manager, []],
  ['1.1', 'pr_charter', '预研需求与技术调研', ['1.0'], engineer,
    ['预研需求说明', '项目团队名单', '技术调研报告', '职责分工表', '竞品分析', '专利检索报告']],
  ['1.2', 'pr_charter', '预研任务书及计划预算', ['1.1'], engineer, ['预研任务书', '预研计划资源及预算']],
  ['1.3', 'pr_charter', '预研立项评审', ['1.2'], manager, ['预研任务书（基线）', '项目启动会纪要']],
  ['2.0', 'pr_scheme', '方案阶段汇总', ['1.3'], engineer, []],
  ['2.1', 'pr_scheme', '技术方案设计与可行性验证', ['2.0'], engineer, [
    '关键技术清单', '技术难点及风险', '方案对比分析选型结论技术路线', '原型机验证计划', '技术风险清单及应对措施',
    '2~3套备选技术方案', '仿真报告', '原理验证记录', '测试大纲', '指标验收标准',
  ]],
  ['2.2', 'pr_scheme', '技术方案评审', ['2.1'], manager, ['技术路线（基线）']],
  ['3.0', 'pr_prototype', '原型阶段汇总', ['2.2'], engineer, []],
  ['3.1', 'pr_prototype', '原型机开发与组装调试', ['3.0'], engineer,
    ['原理图', 'PCB', 'PCBA样板及调试记录', '原型机', '组装调试记录', '原型软件/算法模型及验证记录', '结构图纸手板']],
  ['3.2', 'pr_prototype', '原型机测试验证及预研总结', ['3.1'], engineer,
    ['原型机测试报告', '技术指标达成对比表', '预研总结报告', '预研成果导入方案', '技术文档', '专利/软著申请材料', '技术移交清单']],
  ['3.3', 'pr_prototype', '原型机评审（导入决策）', ['3.2'], manager, ['预研方案导入决策']],
  ['3.4', 'pr_prototype', '项目复盘与关闭', ['3.3'], manager, ['项目复盘报告']],
];

function preResearchFlow(): IpdTemplate {
  const template = projectFlowTemplate(PRE_RESEARCH_FLOW_TEMPLATE_KEY, PRE_RESEARCH_FLOW_TEMPLATE_NAME,
    PRE_RESEARCH_FLOW_STAGES, steps, 'pr');
  for (const node of template.nodes) {
    const stage = PRE_RESEARCH_FLOW_STAGES[Number(node.code[0]) - 1].label;
    node.isSummary = node.code.endsWith('.0');
    if (node.isSummary) node.wbsLevel = 1;
    else node.parentNodeKey = 'pr_' + node.code[0] + '_0';
    const gate = node.nodeType === 'gate';
    // Each review's first output is the required baseline or decision.
    node.deliverables?.forEach((name, index) => template.deliverables.push({
      key: node.nodeKey + '_' + (index + 1), name, stage, sortOrder: template.deliverables.length + 1,
      description: node.code + ' ' + node.name, isRequired: gate && index === 0, suggestedArtifactKind: 'document',
    }));
  }
  return template;
}

export const PRE_RESEARCH_FLOW_TEMPLATE = preResearchFlow();
