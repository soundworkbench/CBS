import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { IpdIssueListResponse } from '../../shared/ipd-ops';
import { normalizeComplaintLine } from '../../shared/ipd-ops/complaints';
import { pages } from '../api/routeCache';
import { errorText } from '../api/feedback';
import { useListPage } from '../ui/useListPage';
import { useViewer } from '../viewer';
import { fetchIpdIssues } from './ipdOpsApi';
import type { IssueProjectOption, IssuesHubSubTab, UnifiedIssuesViewProps } from './UnifiedIssuesView';

export const pageSize = 20;

export function useIssueList(sourceTab: IssuesHubSubTab, {
  projectId, projectOptions, initialData, onFetchIssues = fetchIpdIssues,
}: UnifiedIssuesViewProps) {
  const viewer = useViewer();
  const [lines, setLines] = useState<string[]>([]);
  const complaints = sourceTab === 'customer_complaint';
  const warmIssues = !projectId ? pages.issues.get(viewer) : undefined;
  const [data, setData] = useState<IpdIssueListResponse | null>(() => initialData ?? warmIssues ?? null);
  const [loading, setLoading] = useState(!initialData && !warmIssues);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const filterKey = JSON.stringify({ sourceTab, lines, severityFilter, statusFilter, projectFilter, query, projectId });
  const remote = complaints && !initialData;
  const [complaintPage, setComplaintPage] = useState<{
    key: string; offset: number; result: IpdIssueListResponse;
  }>();
  const currentPage = remote && complaintPage?.key === filterKey ? complaintPage : undefined;
  const facets = remote ? complaintPage?.result.complaintFacets : undefined;
  const requestIdRef = useRef(0);

  const nonRiskItems = useMemo(
    () => ((remote ? currentPage?.result : data)?.items ?? []).filter((item) => item.sourceType !== 'risk'),
    [remote, currentPage, data],
  );

  const availableProjects = useMemo<IssueProjectOption[]>(() => {
    const map = new Map<string, IssueProjectOption>();
    if (projectId) map.set(projectId, { projectId, projectName: projectId });
    for (const opt of projectOptions ?? []) {
      if (opt.projectId.trim()) map.set(opt.projectId.trim(), opt);
    }
    for (const id of Object.keys(facets?.projects ?? {})) {
      if (id && !map.has(id)) map.set(id, { projectId: id, projectName: id });
    }
    for (const item of nonRiskItems) {
      if (item.projectId && !map.has(item.projectId)) {
        map.set(item.projectId, { projectId: item.projectId, projectName: item.projectId });
      }
    }
    return Array.from(map.values());
  }, [nonRiskItems, projectId, projectOptions, facets]);

  const tabItems = useMemo(
    () => {
      if (sourceTab === 'ALL') return nonRiskItems;
      const items = nonRiskItems.filter(i => i.sourceType === sourceTab);
      if (sourceTab !== 'customer_complaint') return items;
      return items.filter(i => i.sourceSystem !== 'meegle')
        .map(i => ({ ...i, productLine: normalizeComplaintLine(i.productLine) }));
    },
    [nonRiskItems, sourceTab],
  );

  const filteredItems = useMemo(() => {
    if (remote) return tabItems;
    const q = query.trim().toLowerCase();
    return tabItems.filter((issue) => {
      if (lines.length && !lines.includes(issue.productLine || '未分类')) return false;
      if (severityFilter.length && !severityFilter.includes(issue.severity)) return false;
      if (statusFilter.length && !statusFilter.includes(issue.status)) return false;
      if (projectFilter.length && !projectFilter.includes(issue.projectId)) return false;
      if (q) {
        const hit =
          issue.productLine?.toLowerCase().includes(q) ||
          issue.productModel?.toLowerCase().includes(q) ||
          issue.faultCategory?.toLowerCase().includes(q) ||
          issue.maskedCustomer?.toLowerCase().includes(q) ||
          issue.projectId.toLowerCase().includes(q) ||
          issue.reproSteps.toLowerCase().includes(q) ||
          issue.issueCode.toLowerCase().includes(q) ||
          issue.title.toLowerCase().includes(q) ||
          issue.productCode.toLowerCase().includes(q) ||
          issue.rootCause.toLowerCase().includes(q) ||
          issue.ownerName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [remote, tabItems, lines, severityFilter, statusFilter, projectFilter, query]);

  const hasActiveFilters = Boolean(lines.length || query.trim() || severityFilter.length || statusFilter.length || projectFilter.length);
  const resetFilters = () => {
    setLines([]);
    setQuery('');
    setSeverityFilter([]);
    setStatusFilter([]);
    setProjectFilter([]);
  };

  const toggleSelect = (id: number, checked?: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const shouldAdd = typeof checked === 'boolean' ? checked : !next.has(id);
      if (shouldAdd) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const total = remote ? currentPage?.result.total ?? 0 : filteredItems.length;
  const { rows, offset, pagination } = useListPage(filteredItems, '问题分页', filterKey, pageSize,
    undefined, remote ? total : undefined);
  const complaintQuery = useMemo(() => remote ? {
    key: filterKey, offset,
    filter: {
      sourceType: 'customer_complaint' as const, projectId, excludeRisk: true,
      page: offset / pageSize + 1, pageSize, productLine: lines.join(','), q: query.trim(),
      complaintSelection: JSON.stringify({ projects: projectFilter, statuses: statusFilter, severities: severityFilter }),
    },
  } : undefined, [remote, filterKey, offset, projectId, lines, query, projectFilter, statusFilter, severityFilter]);

  const loadIssues = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      if (complaintQuery) {
        const { key, offset, filter } = complaintQuery;
        const result = await onFetchIssues(filter);
        if (reqId === requestIdRef.current) setComplaintPage({ key, offset, result });
      } else {
        const res = await pages.issues.refresh(projectId ? undefined : viewer, () =>
          onFetchIssues({ projectId, excludeRisk: true }),
        );
        if (reqId === requestIdRef.current) setData(res);
      }
    } catch (err: any) {
      if (reqId !== requestIdRef.current) return;
      setErrorMsg(errorText(err, '加载问题列表失败'));
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [complaintQuery, onFetchIssues, projectId, viewer]);

  useEffect(() => {
    if (!initialData) void loadIssues();
    return () => { requestIdRef.current++; };
  }, [initialData, loadIssues]);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterKey, offset]);

  const toggleSelectAll = () => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      const clear = rows.every(row => previous.has(row.id));
      for (const row of rows) {
        if (clear) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  };

  return {
    data, setData, loadIssues, loading, errorMsg, availableProjects, tabItems, lines, setLines, query,
    setQuery, severityFilter, setSeverityFilter, statusFilter, setStatusFilter, projectFilter,
    setProjectFilter, hasActiveFilters, resetFilters, selectedIds, setSelectedIds, toggleSelect,
    toggleSelectAll, facets, remote, currentPage, offset, rows, total, pagination,
  };
}
