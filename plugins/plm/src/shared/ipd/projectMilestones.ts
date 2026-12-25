import type { PLAN_REVIEWS } from './planCompletionRate';

export const PROJECT_MILESTONES = {
  node_1_13: '任务书评审（立项）',
  node_2_17: '市场评审（概念）',
  node_3_22: '研发评审（计划）',
  node_4_17: 'EVT验证评审（开发）',
  node_5_24: 'DVT交付评审（验证）',
  node_6_15: '（发布评审）-发布',
} as const satisfies Record<typeof PLAN_REVIEWS[number]['nodeKey'], string>;
