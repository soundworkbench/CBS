export const COMMAND_SEARCH_GROUPS = [
  'actions',
  'projects',
  'tasks',
  'issues',
  'parts',
] as const;
export type CommandSearchGroup = (typeof COMMAND_SEARCH_GROUPS)[number];

export const COMMAND_SEARCH_GROUP_LABELS: Record<CommandSearchGroup, string> = {
  actions: '快速导航与新建',
  projects: '研发项目',
  tasks: '研发任务',
  issues: '问题与缺陷',
  parts: 'SAP 物料',
};
