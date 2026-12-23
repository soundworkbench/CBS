export const weeklyFields = [
  { key: 'completed', column: 'weekly_completed', remote: 'field_90147d', label: '本周完成情况' },
  { key: 'nextPlan', column: 'weekly_next_plan', remote: 'field_e73934', label: '下周计划' },
  { key: 'risks', column: 'weekly_risks', remote: 'field_ec94b9', label: '风险及进展' },
  { key: 'required', column: 'weekly_required', remote: 'field_9385be', label: '是否需要周会' },
] as const;

export const weeklyTextLimit = 4000;
export interface Weekly {
  completed: string | null;
  nextPlan: string | null;
  risks: string | null;
  required: boolean | null;
}
export interface WeeklySnapshot extends Weekly {
  weekStart: string;
}

export function weeklyMonday(time: number) {
  const date = new Date(time + 8 * 3600_000);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}
