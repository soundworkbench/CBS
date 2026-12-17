import { z } from 'zod';
import {
  IPD_ISSUE_PRIORITIES, IPD_ISSUE_SEVERITIES, IPD_ISSUE_STATUSES, IPD_TIMESHEET_CATEGORIES, IPD_TIMESHEET_WORK_TYPES,
} from '../../shared/ipd-ops/types';
import {
  IPD_REQ_PRIORITIES, IPD_RISK_LEVELS, IPD_RISK_STATUSES,
} from '../../shared/ipd-ops/wave2a';

const title = z.string().trim().min(1).max(240);
const text = z.string().max(4000);
const issue = z.object({
  title, priority: z.enum(IPD_ISSUE_PRIORITIES), severity: z.enum(IPD_ISSUE_SEVERITIES),
  status: z.enum(IPD_ISSUE_STATUSES), repro_steps: text,
}).strict();
const timesheet = z.object({
  entry_date: z.string().date(), hours: z.number().finite().min(0.5).max(24),
  work_type: z.enum(IPD_TIMESHEET_WORK_TYPES), category: z.enum(IPD_TIMESHEET_CATEGORIES),
  summary: z.string().trim().min(1).max(600), project_id: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/),
}).strict();
const requirement = z.object({
  title, priority: z.enum(IPD_REQ_PRIORITIES), description: text, target_version: z.string().max(120),
}).strict();
const risk = z.object({
  title, risk_level: z.enum(IPD_RISK_LEVELS), mitigation_plan: text, status: z.enum(IPD_RISK_STATUSES),
}).strict();

// SQL identifiers and type codes are constants. Deployment keys never select tables or columns.
export const workItems = {
  requirement: { code: '02', table: 'rd_ipd_requirements', schema: requirement },
  risk: { code: '03', table: 'rd_ipd_risks', schema: risk },
  timesheet: { code: '05', table: 'rd_ipd_timesheets', schema: timesheet },
  defect: { code: '06', table: 'rd_ipd_issues', schema: issue, source: 'software_bug' },
  issue: { code: '10', table: 'rd_ipd_issues', schema: issue, source: 'hardware_dvt' },
  complaint: { code: '11', table: 'rd_ipd_issues', schema: issue, source: 'customer_complaint' },
} as const;
export type WorkItem = keyof typeof workItems;
export const itemKinds = Object.keys(workItems) as WorkItem[];
export const isWorkItem = (key: string): key is WorkItem => Object.hasOwn(workItems, key);
export function itemForCode(code: string) {
  return itemKinds.find(kind => workItems[kind].code === code);
}
export function issueKind(source: string) {
  return (['issue', 'defect', 'complaint'] as const).find(kind => workItems[kind].source === source);
}
export function itemFields(kind: WorkItem) {
  return Object.keys(workItems[kind].schema.shape);
}
export const itemColumns = Object.fromEntries(itemKinds.map(kind => [kind, itemFields(kind)])) as Record<WorkItem, string[]>;

export function configuredItemTypes() {
  return Object.fromEntries(itemKinds.map(kind => [
    kind, process.env['RD_MEEGLE_WRITEBACK_' + kind.toUpperCase() + '_TYPE_KEY'],
  ]).filter(([, value]) => value !== undefined));
}
export function configuredItemFields(kind: WorkItem) {
  return Object.fromEntries(itemColumns[kind].map(column => {
    const override = process.env['RD_MEEGLE_WRITEBACK_' + kind.toUpperCase() + '_' + column.toUpperCase() + '_FIELD_KEY'];
    return [column, column === 'title' ? 'name' : override ?? (column === 'repro_steps' ? 'description' : column)];
  }));
}
