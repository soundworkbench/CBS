import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import { useListPage } from '../ui/useListPage';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import {
  sortIpdTasks,
  type IpdTaskRecord,
  type IpdTaskTreeNode,
  type IpdTaskListResponse,
  type IpdTaskSortMode,
  type IpdTaskSummary,
} from '../../shared/ipd-ops';
import { readStoredTasksScope, resolveDefaultTasksScope, writeStoredTasksScope } from './tasksScopePreference';
import type { TasksWbsViewProps, TaskProjectOption } from './TasksWbsView';
import { fetchIpdTasks } from './ipdOpsApi';

function flattenVisibleTree(
  nodes: IpdTaskTreeNode[],
  collapsedIds: Set<number>,
): IpdTaskTreeNode[] {
  const out: IpdTaskTreeNode[] = [];
  const walk = (list: IpdTaskTreeNode[]) => {
    for (const node of list) {
      out.push(node);
      if (node.children.length > 0 && !collapsedIds.has(node.id)) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}

function buildClientTree(tasks: IpdTaskRecord[]): IpdTaskTreeNode[] {
  const byId = new Map<number, IpdTaskRecord>(tasks.map((t) => [t.id, t]));
  const childrenMap = new Map<number, IpdTaskRecord[]>();
  const roots: IpdTaskRecord[] = [];
  for (const t of tasks) {
    if (t.parentTaskId !== null && byId.has(t.parentTaskId) && t.parentTaskId !== t.id) {
      const list = childrenMap.get(t.parentTaskId) ?? [];
      list.push(t);
      childrenMap.set(t.parentTaskId, list);
    } else {
      roots.push(t);
    }
  }
  const makeNode = (task: IpdTaskRecord, depth: number, seen: Set<number>): IpdTaskTreeNode => {
    const nextSeen = new Set(seen);
    nextSeen.add(task.id);
    const children = (childrenMap.get(task.id) ?? [])
      .filter((c) => !nextSeen.has(c.id))
      .map((c) => makeNode(c, depth + 1, nextSeen));
    return { ...task, depth, children, rollupHint: null };
  };
  return roots.map((r) => makeNode(r, 0, new Set()));
}

function computeSummary(flat: IpdTaskRecord[]): IpdTaskSummary {
  return {
    total: flat.length,
    todo: flat.filter((t) => t.status === 'todo').length,
    inProgress: flat.filter((t) => t.status === 'in_progress').length,
    blocked: flat.filter((t) => t.status === 'blocked').length,
    done: flat.filter((t) => t.status === 'done').length,
    cancelled: flat.filter((t) => t.status === 'cancelled').length,
  };
}

const CANONICAL_TASK_PHASES = [
  '立项', '概念', '计划', '开发', '开发EVT', 'EVT', '验证', '验证DVT', 'DVT',
  '试产', '试产PVT', 'PVT', '发布', '发布MP', 'MP',
];

function taskPhaseLabel(phase?: string | null): string {
  return phase?.trim() || '未分阶段';
}

export { computeSummary, buildClientTree };

export function useTaskList({
  readOnly = false, projectId, currentUserId, userRoles, projectOptions, initialData,
  initialTaskCode, onFetchTasks = fetchIpdTasks,
}: TasksWbsViewProps) {
  const viewer = useViewer();
  const { roles: acRoles, standardRoles: acStandardRoles } = useWorkbenchCapabilities();
  const effectiveUserId = currentUserId ?? viewer?.viewerKey;
  const effectiveRoles = useMemo(() => {
    const merged: string[] = [];
    if (userRoles?.length) merged.push(...userRoles);
    if (acRoles?.length) merged.push(...acRoles);
    if (acStandardRoles?.length) merged.push(...acStandardRoles);
    if (viewer?.roles?.length) merged.push(...viewer.roles);
    return merged;
  }, [userRoles, acRoles, acStandardRoles, viewer?.roles]);

  const storedScope = useMemo(() => readStoredTasksScope(), []);
  const roleDefaultScope = useMemo(
    () => resolveDefaultTasksScope(effectiveRoles, readOnly),
    [effectiveRoles, readOnly],
  );
  const [scopeTab, setScopeTab] = useState<'all' | 'mine'>(() => initialTaskCode ? 'all' : storedScope ?? roleDefaultScope);
  const manualScopeRef = useRef(Boolean(initialTaskCode) || storedScope !== null);
  const autoFallbackDoneRef = useRef(false);
  const [autoFallbackHint, setAutoFallbackHint] = useState(false);

  useEffect(() => {
    if (!manualScopeRef.current && !autoFallbackDoneRef.current) {
      setScopeTab(roleDefaultScope);
    }
  }, [roleDefaultScope]);

  const handleScopeTabChange = useCallback((next: 'all' | 'mine') => {
    manualScopeRef.current = true;
    setAutoFallbackHint(false);
    writeStoredTasksScope(next);
    setScopeTab(next);
  }, []);
  const warmTasks = !projectId ? pages.tasks.get(viewer) : undefined;
  const [data, setData] = useState<IpdTaskListResponse | null>(() => initialData ?? warmTasks ?? null);
  const [loading, setLoading] = useState(!initialData && !warmTasks);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [query, setQuery] = useState(initialTaskCode ?? '');
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [priorityFilter, setPriorityFilter] = useState<string[]>([]);
  const [phaseFilter, setPhaseFilter] = useState<string[]>([]);
  const [lineFilter, setLineFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<IpdTaskSortMode>('recent');
  const [collapsedIds, setCollapsedIds] = useState<Set<number>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const requestIdRef = useRef(0);

  const availableProjects = useMemo<TaskProjectOption[]>(() => {
    const map = new Map<string, TaskProjectOption>();
    if (projectId) map.set(projectId, { projectId, projectName: projectId });
    for (const opt of projectOptions ?? []) {
      if (opt.projectId.trim()) map.set(opt.projectId.trim(), opt);
    }
    for (const t of data?.flat ?? []) {
      if (t.projectId && !map.has(t.projectId)) {
        map.set(t.projectId, { projectId: t.projectId, projectName: t.projectId });
      }
    }
    return Array.from(map.values());
  }, [data, projectId, projectOptions]);

  const lineByProject = useMemo(() => new Map(
    availableProjects.map(p => [p.projectId, p.productLine?.trim() ?? '']),
  ), [availableProjects]);
  const lineOptions = useMemo(() => [...new Set(lineByProject.values())]
    .filter(Boolean).map(value => ({ value, label: value })), [lineByProject]);

  const changeLines = (lines: string[]) => {
    if (!initialData) setData(null);
    setLineFilter(lines);
  };

  const loadTasks = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const mine = scopeTab === 'mine';
      const res = await pages.tasks.refresh(projectId || mine || lineFilter.length ? undefined : viewer, () =>
        onFetchTasks({ projectId, ...(mine && { mine: true }), ...(lineFilter.length && { productLines: lineFilter }) }),
      );
      if (reqId !== requestIdRef.current) return;
      setData(res);
    } catch (err: any) {
      if (reqId !== requestIdRef.current) return;
      setErrorMsg(errorText(err, '加载任务失败'));
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [onFetchTasks, projectId, scopeTab, viewer, lineFilter]);

  useEffect(() => {
    if (!initialData) void loadTasks();
  }, [initialData, loadTasks]);

  const scopeFlat = useMemo(() => {
    const rows = data?.flat ?? [];
    const flat = initialData && lineFilter.length
      ? rows.filter(task => lineFilter.includes(lineByProject.get(task.projectId) ?? ''))
      : rows;
    if (scopeTab !== 'mine') return flat;
    if (!initialData) return flat;
    if (!effectiveUserId) return [];
    return flat.filter(t => (t.assigneeUserId || (!t.assigneeDepartmentName && t.assigneeName)) === effectiveUserId);
  }, [data, effectiveUserId, initialData, scopeTab, lineFilter, lineByProject]);

  const phaseOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const task of scopeFlat) {
      const label = taskPhaseLabel(task.phase);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    for (const selected of phaseFilter) {
      if (!counts.has(selected)) counts.set(selected, 0);
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => {
        if (a === '未分阶段' && b !== '未分阶段') return 1;
        if (b === '未分阶段' && a !== '未分阶段') return -1;
        const ia = CANONICAL_TASK_PHASES.indexOf(a);
        const ib = CANONICAL_TASK_PHASES.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.localeCompare(b, 'zh-CN', { numeric: true });
      })
      .map(([value, count]) => ({ value, label: value, count }));
  }, [phaseFilter, scopeFlat]);

  const { filteredTree, filteredFlat, matchedCount } = useMemo(() => {
    if (!data) {
      return {
        filteredTree: [] as IpdTaskTreeNode[],
        filteredFlat: [] as IpdTaskRecord[],
        matchedCount: 0,
      };
    }
    const q = query.trim().toLowerCase();
    const isUnfiltered = !q && !statusFilter.length && !priorityFilter.length && !phaseFilter.length && !projectFilter.length && scopeFlat === data.flat;
    if (isUnfiltered) {
      return {
        filteredTree: sortIpdTasks(data.tree, sortBy),
        filteredFlat: sortIpdTasks(data.flat, sortBy),
        matchedCount: data.flat.length,
      };
    }

    const matched = scopeFlat.filter((task) => {
      if (statusFilter.length && !statusFilter.includes(task.status)) return false;
      if (priorityFilter.length && !priorityFilter.includes(task.priority)) return false;
      if (phaseFilter.length && !phaseFilter.includes(taskPhaseLabel(task.phase))) return false;
      if (projectFilter.length && !projectFilter.includes(task.projectId)) return false;
      if (q) {
        const hit =
          task.taskCode.toLowerCase().includes(q) ||
          task.title.toLowerCase().includes(q) ||
          task.assigneeName.toLowerCase().includes(q) ||
          task.phase.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
    return {
      filteredTree: sortIpdTasks(buildClientTree(matched), sortBy),
      filteredFlat: sortIpdTasks(matched, sortBy),
      matchedCount: matched.length,
    };
  }, [data, initialData, phaseFilter, priorityFilter, projectFilter, query, scopeFlat, scopeTab, sortBy, statusFilter]);

  const filterKey = JSON.stringify({ scopeTab, statusFilter, priorityFilter, phaseFilter, projectFilter, lineFilter, query, projectId, sortBy });
  const hasActiveFilters = Boolean(query.trim() || statusFilter.length || priorityFilter.length || phaseFilter.length || projectFilter.length || lineFilter.length);

  // Auto-fallback: when an ordinary R&D member lands on default "我的任务" with 0 tasks,
  // smoothly fall back to "全部任务" so they never see an empty board on entry.
  useEffect(() => {
    if (
      scopeTab === 'mine' &&
      !manualScopeRef.current &&
      !autoFallbackDoneRef.current &&
      !loading &&
      data !== null &&
      !hasActiveFilters &&
      scopeFlat.length === 0
    ) {
      autoFallbackDoneRef.current = true;
      setAutoFallbackHint(true);
      setScopeTab('all');
    }
  }, [scopeTab, loading, data, hasActiveFilters, scopeFlat.length]);
  const resetFilters = () => {
    setQuery('');
    setStatusFilter([]);
    setPriorityFilter([]);
    setPhaseFilter([]);
    setProjectFilter([]);
    if (lineFilter.length) changeLines([]);
  };

  // Page by root so that expanding a task never separates children from their parent.
  const { rows: roots, offset, pagination } = useListPage(filteredTree, '任务分页', filterKey);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterKey, offset]);
  const visibleRows = flattenVisibleTree(roots, collapsedIds);

  const toggleExpand = (taskId: number) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const toggleSelect = (taskId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      const clear = visibleRows.every(row => previous.has(row.id));
      for (const row of visibleRows) {
        if (clear) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  };

  return {
    data, setData, loadTasks, loading, errorMsg, availableProjects, scopeTab, handleScopeTabChange,
    autoFallbackHint, scopeFlat, query, setQuery, statusFilter, setStatusFilter, priorityFilter,
    setPriorityFilter, phaseFilter, setPhaseFilter, phaseOptions, lineFilter, changeLines, lineOptions,
    projectFilter, setProjectFilter, sortBy, setSortBy, hasActiveFilters, resetFilters, selectedIds,
    setSelectedIds, toggleSelect, toggleSelectAll, collapsedIds, setCollapsedIds, toggleExpand, roots, visibleRows,
    filteredFlat, filteredTree, matchedCount, pagination,
  };
}
