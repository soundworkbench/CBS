import { tasksAllDefaultRoles, tasksMineDefaultRoles } from '../../shared/access-control/roles';

export const TASKS_SCOPE_STORAGE_KEY = 'sw.rd.tasks.scopeTab';

const TASKS_ALL_DEFAULT_ROLES = new Set<string>(tasksAllDefaultRoles);

const TASKS_MINE_DEFAULT_ROLES = new Set<string>(tasksMineDefaultRoles);

export function resolveDefaultTasksScope(
  roles?: readonly string[],
  readOnly?: boolean,
): 'all' | 'mine' {
  if (readOnly) return 'all';
  if (!roles || roles.length === 0) return 'all';
  const normalized = roles.map((r) => String(r ?? '').trim().toLowerCase()).filter(Boolean);
  if (normalized.some((r) => TASKS_ALL_DEFAULT_ROLES.has(r))) return 'all';
  if (normalized.some((r) => TASKS_MINE_DEFAULT_ROLES.has(r))) return 'mine';
  return 'all';
}

export function readStoredTasksScope(): 'all' | 'mine' | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(TASKS_SCOPE_STORAGE_KEY);
    if (raw === 'all' || raw === 'mine') return raw;
  } catch {
    // ignore storage errors
  }
  return null;
}

export function writeStoredTasksScope(scope: 'all' | 'mine'): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(TASKS_SCOPE_STORAGE_KEY, scope);
    }
  } catch {
    // ignore storage errors
  }
}
