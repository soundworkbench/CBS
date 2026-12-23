export const TASKS_SCOPE_STORAGE_KEY = 'sw.rd.tasks.scopeTab';

const TASKS_ALL_DEFAULT_ROLES = new Set([
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_pmo',
  'pmo',
  'rd_viewer',
]);

const TASKS_MINE_DEFAULT_ROLES = new Set([
  'rd_member',
  'rd_engineer',
  'plm_engineer',
  'qa_lead',
]);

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
