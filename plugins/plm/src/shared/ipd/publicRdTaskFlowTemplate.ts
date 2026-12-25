import { PUBLIC_RD_TASK_FLOW_STAGES, PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY } from '../projectStages';
import { projectFlowTemplate } from './projectFlowTemplate';
import { PUBLIC_RD_TASK_DEADLINE } from './projectMilestones';

export { PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY };
export const PUBLIC_RD_TASK_FLOW_TEMPLATE = projectFlowTemplate(
  PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY, '公共研发任务流程', PUBLIC_RD_TASK_FLOW_STAGES, [
    ['1.1', 'pub_start', '任务范围确认', [], '项目经理', [], 'node_pub_1'],
    ['2.1', 'pub_execute', '日常研发任务与工时归集', ['1.1'], '项目经理', [], 'node_pub_2'],
    ['3.1', 'pub_close', '总结与归档', ['2.1'], '项目经理', [], PUBLIC_RD_TASK_DEADLINE.nodeKey],
  ],
);
