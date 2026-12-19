import { SOFTWARE_FLOW_STAGES, SOFTWARE_FLOW_TEMPLATE_KEY } from '../projectStages';
import { projectFlowTemplate } from './projectFlowTemplate';

export { SOFTWARE_FLOW_TEMPLATE_KEY };
export const SOFTWARE_FLOW_TEMPLATE = projectFlowTemplate(SOFTWARE_FLOW_TEMPLATE_KEY, '软研项目流程', SOFTWARE_FLOW_STAGES, [
  ['1.1', 'charter', '立项/需求资料输出', [], '产品经理', ['需求说明书', '项目计划']],
  ['1.2', 'charter', '立项/需求评审', ['1.1'], '产品经理', []],
  ['2.1', 'design', '详细设计评审', ['1.1', '1.2'], '软件代表', ['详细设计方案']],
  ['2.2', 'design', '测试用例评审', ['1.1', '1.2', '2.1'], '测试代表', ['测试用例']],
  ['3.1', 'develop', '软件开发', ['2.1'], '软件代表', ['提测版本']],
  ['4.1', 'verify', '软件测试', ['2.2', '3.1'], '测试代表', []],
  ['4.2', 'verify', '测试报告评审', ['4.1'], '测试代表', ['测试报告']],
  ['5.1', 'release', '软件发布', ['4.2'], '项目经理', ['发布包', '发布说明']],
]);
