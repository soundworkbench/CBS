export const categories = {
  bug: ['功能缺陷', 'Bug'], suggestion: ['体验建议', 'Suggestion'], data_issue: ['数据异常', 'Data issue'],
} as const;
export const statuses = {
  open: ['待处理', 'Pending'], in_progress: ['处理中', 'In progress'],
  resolved: ['已解决', 'Resolved'], closed: ['已关闭', 'Closed'],
} as const;
