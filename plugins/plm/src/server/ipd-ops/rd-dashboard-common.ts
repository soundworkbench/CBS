import { calendarDay } from '../../shared/ipd/calendarDay';
import type { RdDashboardPolicy } from '../../shared/adminConfig';
import { scanZeroPiiStrict } from '../pii-guard';

export type Row = Record<string, any>;
export interface Project {
  projectId: string;
  projectName: string;
  productLine: string;
  category: string;
  stage: string;
  projectGradeLabel: string;
  projectManager: string | null;
}
export interface Dashboard {
  projects: Map<string, Project>;
  thresholds: RdDashboardPolicy;
  today: string;
  now: number;
  person: (id: unknown, name?: unknown, department?: unknown) => string | null;
}

// Return business labels and codes only. Never serialize the underlying records or identity keys.
export function label(value: unknown) {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  return scanZeroPiiStrict(text).length ? '' : text;
}

export function anonymousPeople() {
  const aliases = new Map<string, string>();
  return (id: unknown, name?: unknown, department?: unknown) => {
    const uid = String(id ?? '').trim();
    const display = String(name ?? '').trim();
    if (!uid && !display) return null;
    const key = uid ? 'id:' + uid : JSON.stringify([display, department ?? '']);
    if (!aliases.has(key)) aliases.set(key, '成员' + (aliases.size + 1));
    return aliases.get(key)!;
  };
}

export function days(today: string, value: unknown) {
  const date = calendarDay(value);
  return date ? (Date.parse(today) - Date.parse(date)) / 86_400_000 : null;
}
export const elapsed = (today: string, value: unknown) => Math.max(0, days(today, value) ?? 0);
export const round = (n: number) => Math.round(n * 10) / 10;
export const percent = (count: number, total: number) => total ? round(100 * count / total) : 0;

export function distribution<T>(rows: T[], key: (item: T) => string) {
  const counts = new Map<string, number>();
  for (const item of rows) {
    const group = key(item);
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  return Array.from(counts, ([group, count]) => ({ group, count })).sort((a, b) => b.count - a.count);
}

export const severe = (issue: Row) => issue.severity === 'S0' || issue.severity === 'S1';
