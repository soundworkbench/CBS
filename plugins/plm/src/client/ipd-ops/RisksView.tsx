import { useDictionary } from '../admin-config/runtime';
import { ownerFields, type Person } from './ResponsiblePersonPicker';
import { personName } from '../../shared/ipd-ops/person';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchFacetedFilter,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import { BulkActionBar, FilterBar } from '@soundworkbench/workbench-kit';
import { useViewer } from '../viewer';
import { matchesCell, RiskMatrix, type RiskCell } from './RiskMatrix';
import { Plus } from 'lucide-react';
import {
  IPD_RISK_LEVELS,
  IPD_RISK_LEVEL_LABELS,
  IPD_RISK_STATUSES,
  IPD_RISK_STATUS_LABELS,
  type IpdDeriveResult,
  type IpdRiskCreateInput,
  type IpdRiskLevel,
  type IpdRiskListFilter,
  type IpdRiskListResponse,
  type IpdRiskRecord,
  type IpdRiskStatus,
  type IpdRiskUpdateInput,
  type IpdWorkItemLink,
  type IpdWorkItemLinksResponse,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { pages, getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { formatProjectDisplayName, isUnlinkedProjectId } from '../ui/formatFileSize';
import {
  GroupBySelect,
  groupItems,
  groupItemsByOwner,
  LIST_GROUP_OPTIONS,
  ListGroupHeaderRow,
  useCollapsedGroups,
  type ListGroupBy,
} from '../ui/listGrouping';
import { IPD_OPS_TOKENS, NEUTRAL_BORDER } from './sharedStyles';
import { useListPage } from '../ui/useListPage';
import {
  convertIpdRiskToTaskApi,
  createIpdRiskApi,
  deleteIpdRiskApi,
  fetchIpdRisks,
  fetchWorkItemCloseCheck,
  updateIpdRiskApi,
} from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import type { IpdProjectOption } from './RequirementsView';
import { RiskDrawer } from './RiskDrawer';
import { UnclosedLinksConfirmDialog } from './UnclosedLinksConfirmDialog';
import { extractUnclosedLinksError } from './workItemLinkHelpers';

const RISK_LEVEL_TONE = { high: 'danger', medium: 'warn', low: 'quiet' } as const;

const RISK_STATUS_TONE: Record<IpdRiskStatus, 'danger' | 'warn' | 'info' | 'ok'> = {
  triggered: 'danger',
  mitigating: 'info',
  monitoring: 'warn',
  closed: 'ok',
};

function stopClick(event: React.MouseEvent) {
  event.stopPropagation();
}

function projectLabelFor(projectId: string | null | undefined, map: Map<string, string>): string {
  return formatProjectDisplayName(projectId, projectId ? map.get(projectId) : undefined);
}

export interface RisksViewProps {
  initialRiskId?: string;
  onConvertRisk?: typeof convertIpdRiskToTaskApi;
  projectId?: string;
  projectOptions?: IpdProjectOption[];
  readOnly?: boolean;
  allowSyncedMove?: boolean;
  initialData?: IpdRiskListResponse;
  onFetchRisks?: (filter: IpdRiskListFilter) => Promise<IpdRiskListResponse>;
  onCreateRisk?: (input: IpdRiskCreateInput) => Promise<IpdRiskRecord>;
  onUpdateRisk?: (id: number, input: IpdRiskUpdateInput) => Promise<IpdRiskRecord>;
  onDeleteRisk?: (id: number, lockVersion?: number) => Promise<{ deletedId: number }>;
  onNavigatePath?: (path: string) => void;
}

export function RisksView({
  initialRiskId,
  onConvertRisk = convertIpdRiskToTaskApi,
  projectId,
  projectOptions = [],
  readOnly = false,
  allowSyncedMove = !readOnly,
  initialData,
  onFetchRisks = fetchIpdRisks,
  onCreateRisk = createIpdRiskApi,
  onUpdateRisk = updateIpdRiskApi,
  onDeleteRisk = deleteIpdRiskApi,
  onNavigatePath,
}: RisksViewProps) {
  useIpdWave2bStyles();
  const viewer = useViewer();
  const swrScopeKey = useSwrScopeKey();
  const useDefaultFetcher = onFetchRisks === fetchIpdRisks;
  const cacheKey = `ipd:risks:${projectId || 'all'}`;
  const initialCached = !initialData && useDefaultFetcher
    ? getCached<IpdRiskListResponse>(swrScopeKey, cacheKey)
    : undefined;
  const [data, setData] = useState<IpdRiskListResponse | null>(initialData ?? initialCached ?? null);
  const [loading, setLoading] = useState(!initialData && !initialCached);
  const hasDataRef = useRef(Boolean(initialData || initialCached));
  hasDataRef.current = Boolean(data);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [assignmentNotice, setAssignmentNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>(projectId ? [projectId] : []);
  const [groupBy, setGroupBy] = useState<ListGroupBy>('none');
  const { collapsedGroups, toggleGroup } = useCollapsedGroups(groupBy);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<IpdRiskRecord | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formProjectId, setFormProjectId] = useState(projectId ?? '');
  const types = useDictionary('risk_type');
  const [riskType, setRiskType] = useState('');
  const [cell, setCell] = useState<RiskCell>(null);
  const [probability, setProbability] = useState<IpdRiskLevel | null>(null);
  const [impact, setImpact] = useState<IpdRiskLevel | null>(null);
  const [converting, setConverting] = useState(false);
  const [formLevel, setFormLevel] = useState<IpdRiskLevel>('medium');
  const [formStatus, setFormStatus] = useState<IpdRiskStatus>('monitoring');
  const [formMitigation, setFormMitigation] = useState('');
  const [formOwner, setFormOwner] = useState<Person | null>(null);
  const [formDueDate, setFormDueDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [linkRelations, setLinkRelations] = useState<Map<number, '衍生自' | '已派生'>>(new Map());
  const [pendingClose, setPendingClose] = useState<{
    riskId: number;
    payload: IpdRiskUpdateInput;
    unclosedLinks: IpdWorkItemLink[];
  } | null>(null);

  const projectMap = useMemo(
    () => new Map(projectOptions.map((p) => [p.projectId, p.projectName || p.projectId])),
    [projectOptions],
  );
  const projectLineMap = useMemo(
    () => new Map(projectOptions.map((p) => [p.projectId, p.productLine?.trim() ?? ''])),
    [projectOptions],
  );

  const loadList = useCallback(async (forceRefresh = false) => {
    if (!hasDataRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const res = useDefaultFetcher
        ? await swrFetch(
            swrScopeKey,
            cacheKey,
            () => onFetchRisks(projectId ? { projectId } : {}),
            { forceRefresh },
          )
        : await onFetchRisks(projectId ? { projectId } : {});
      setData(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载风险列表失败'));
    } finally {
      setLoading(false);
    }
  }, [cacheKey, onFetchRisks, projectId, swrScopeKey, useDefaultFetcher]);

  useEffect(() => {
    if (!initialData) void loadList(false);
  }, [initialData, loadList]);

  const allItems = data?.items ?? [];

  const scopedItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allItems.filter((item) => {
      if (levelFilter.length && !levelFilter.includes(item.riskLevel)) return false;
      if (statusFilter.length && !statusFilter.includes(item.status)) return false;
      if (projectFilter.length && !projectFilter.includes(item.projectId ?? '')) return false;
      if (q) {
        const hay = `${item.riskCode} ${item.title} ${item.mitigationPlan} ${item.ownerName} ${projectLabelFor(item.projectId, projectMap)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allItems, levelFilter, statusFilter, projectFilter, query, projectMap]);

  const filteredItems = useMemo(() => scopedItems.filter(item => matchesCell(item, cell)), [scopedItems, cell]);
  const filterKey = JSON.stringify({ query, levelFilter, statusFilter, projectFilter, cell });
  const { rows, offset, pagination } = useListPage(filteredItems, '风险列表分页', filterKey, 20);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterKey, offset]);

  const activeCount = Number(Boolean(query.trim())) + levelFilter.length + statusFilter.length
    + (projectId ? 0 : projectFilter.length) + Number(Boolean(cell));

  const resetFilters = () => {
    setCell(null);
    setQuery('');
    setLevelFilter([]);
    setStatusFilter([]);
    if (!projectId) setProjectFilter([]);
  };

  const allSelected = rows.length > 0 && rows.every((r) => selectedIds.has(r.id));
  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const row of rows) {
        if (checked) next.add(row.id);
        else next.delete(row.id);
      }
      return next;
    });
  };
  const toggleSelectRow = (id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const openCreate = () => {
    setEditing(null);
    setFormTitle('');
    setFormDesc('');
    setFormProjectId(projectId ?? projectOptions[0]?.projectId ?? '');
    setRiskType('');
    setProbability(null);
    setImpact(null);
    setFormLevel('medium');
    setFormStatus('monitoring');
    setFormMitigation('');
    setFormOwner(null);
    setFormDueDate('');
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const openEdit = (item: IpdRiskRecord) => {
    setEditing(item);
    setFormTitle(item.title);
    setFormDesc(item.description);
    setFormProjectId(item.projectId ?? '');
    setRiskType(item.riskType ?? '');
    setProbability(item.probability ?? null);
    setImpact(item.impact ?? null);
    setFormLevel(item.riskLevel);
    setFormStatus(item.status);
    setFormMitigation(item.mitigationPlan);
    setFormOwner(null);
    setFormDueDate(item.dueDate ?? '');
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const openedRisk = useRef<string>();
  useEffect(() => {
    if (!initialRiskId || initialRiskId === openedRisk.current) return;
    const item = data?.items.find(r => String(r.id) === initialRiskId);
    if (item) {
      openedRisk.current = initialRiskId;
      openEdit(item);
    }
  }, [data, initialRiskId]);

  const synced = editing?.sourceSystem === 'meegle';
  const isDrawerReadOnly = readOnly;
  const canMove = synced && allowSyncedMove && !editing.linkedTaskId;
  const moved = canMove && formProjectId && formProjectId !== editing.projectId;

  const submitRiskUpdate = async (riskId: number, payload: IpdRiskUpdateInput) => {
    const isClosing =
      payload.status === 'closed' &&
      Boolean(editing && editing.status !== 'closed') &&
      !payload.forceClose;
    setBusy(true);
    setDrawerError(null);
    try {
      if (isClosing) {
        try {
          const check = await fetchWorkItemCloseCheck('risk', riskId);
          if (check.hasUnclosedLinks && check.unclosedLinks.length > 0) {
            setPendingClose({ riskId, payload, unclosedLinks: check.unclosedLinks });
            return;
          }
        } catch {
          // Fall through so server-side close check enforces 409 UNCLOSED_LINKS.
        }
      }
      const updated = await onUpdateRisk(riskId, payload);
      if (payload.ownerName && payload.ownerName !== editing?.ownerName) {
        setAssignmentNotice(`已更新风险责任人并自动发送飞书指派通知（责任人：${payload.ownerName}）`);
      }
      setPendingClose(null);
      setData(prev => prev && projectId && updated.projectId !== projectId
        ? { ...prev, total: prev.total - 1, items: prev.items.filter(x => x.id !== updated.id) }
        : prev && { ...prev, items: prev.items.map(x => x.id === updated.id ? updated : x) });
      invalidateSwr('ipd:risks');
      setDrawerOpen(false);
      if (!initialData) void loadList(true);
    } catch (err) {
      const unclosed = extractUnclosedLinksError(err);
      if (unclosed && !payload.forceClose) {
        setPendingClose({ riskId, payload, unclosedLinks: unclosed });
        return;
      }
      setDrawerError(errorText(err, '保存风险失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((readOnly && !moved) || busy || converting || !formTitle.trim()) return;
    if (editing) {
      const payload: IpdRiskUpdateInput = readOnly ? { projectId: formProjectId, lockVersion: editing.lockVersion } : {
        ...(formTitle !== editing.title && { title: formTitle.trim() }),
        ...(probability !== (editing.probability ?? null) && { probability }),
        ...(impact !== (editing.impact ?? null) && { impact }),
        ...(formLevel !== editing.riskLevel && { riskLevel: formLevel }),
        ...(formMitigation !== editing.mitigationPlan && { mitigationPlan: formMitigation.trim() }),
        ...(formOwner && ownerFields(formOwner)),
        ...(riskType && riskType !== editing.riskType && { riskType }),
        ...(formDesc !== editing.description && { description: formDesc.trim() }),
        ...(formProjectId !== (editing.projectId ?? '') && { projectId: formProjectId.trim() || null }),
        ...(formStatus !== editing.status && { status: formStatus }),
        ...(formDueDate !== (editing.dueDate ?? '') && { dueDate: formDueDate || null }),
        lockVersion: editing.lockVersion,
      };
      await submitRiskUpdate(editing.id, payload);
      return;
    }
    setBusy(true);
    setDrawerError(null);
    setAssignmentNotice(null);
    try {
      const created = await onCreateRisk({
        title: formTitle.trim(),
        description: formDesc.trim(),
        projectId: formProjectId.trim() || null,
        ...(riskType && { riskType }),
        riskLevel: formLevel,
        probability, impact,
        status: formStatus,
        mitigationPlan: formMitigation.trim(),
        ...(formOwner && ownerFields(formOwner)),
        dueDate: formDueDate || null,
      });
      if (formOwner?.name?.trim()) {
        setAssignmentNotice(`已登记风险并自动发送飞书指派通知（责任人：${formOwner.name.trim()}）`);
      }
      setData((prev) => prev ? { ...prev, total: prev.total + 1, items: [created, ...prev.items] } : prev);
      invalidateSwr('ipd:risks');
      setDrawerOpen(false);
      if (!initialData) void loadList(true);
    } catch (err) {
      setDrawerError(errorText(err, '保存风险失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleRiskDerived = (result: IpdDeriveResult) => {
    const updatedSource = result.source as IpdRiskRecord;
    setEditing((prev) => (prev?.id === updatedSource.id ? updatedSource : prev));
    setFormStatus(updatedSource.status);
    setData((prev) => prev && {
      ...prev,
      items: prev.items.map((x) => (x.id === updatedSource.id ? updatedSource : x)),
    });
    invalidateSwr('ipd:risks');
    pages.issues.invalidate(viewer);
    pages.tasks.invalidate(viewer);
  };

  const handleLinksLoaded = (res: IpdWorkItemLinksResponse) => {
    const map = new Map<number, '衍生自' | '已派生'>();
    for (const item of res.inboundLinks) map.set(item.linkId, '衍生自');
    for (const item of res.outboundLinks) map.set(item.linkId, '已派生');
    setLinkRelations(map);
  };

  const handleDelete = async () => {
    if (isDrawerReadOnly || synced || !editing || busy) return;
    setBusy(true);
    setDrawerError(null);
    try {
      await onDeleteRisk(editing.id, editing.lockVersion);
      setData((prev) => prev ? { ...prev, total: Math.max(0, prev.total - 1), items: prev.items.filter((x) => x.id !== editing.id) } : prev);
      setSelectedIds((prev) => {
        if (!prev.has(editing.id)) return prev;
        const next = new Set(prev);
        next.delete(editing.id);
        return next;
      });
      invalidateSwr('ipd:risks');
      setDrawerOpen(false);
      if (!initialData) void loadList(true);
    } catch (err) {
      setDrawerError(errorText(err, '删除风险失败'));
    } finally {
      setBusy(false);
    }
  };

  const projectFacetOptions = useMemo(() => {
    const ids = new Set<string>(projectOptions.map((p) => p.projectId));
    for (const item of allItems) if (item.projectId) ids.add(item.projectId);
    return Array.from(ids).map((id) => ({
      value: id,
      label: projectLabelFor(id, projectMap),
      count: allItems.filter((item) => item.projectId === id).length,
    }));
  }, [allItems, projectMap, projectOptions]);

  const groupedRows = useMemo(() => {
    if (groupBy === 'none') return null;
    if (groupBy === 'productLine') {
      return groupItems(rows, (item) => (item.projectId ? projectLineMap.get(item.projectId) : ''), '未分类产品线');
    }
    if (groupBy === 'project') {
      return groupItems(rows, (item) => (item.projectId ? projectLabelFor(item.projectId, projectMap) : ''), '未关联项目');
    }
    return groupItemsByOwner(rows, (item) => ({ userId: item.ownerUserId, name: item.ownerName }), '待分配');
  }, [groupBy, projectLineMap, projectMap, rows]);

  const eligible = (risk: IpdRiskRecord) => !readOnly && risk.status !== 'closed'
    && !risk.linkedTaskId && !isUnlinkedProjectId(risk.projectId);
  const selected = rows.filter(r => selectedIds.has(r.id));
  const canConvertSelection = selected.length > 0 && selected.every(eligible)
    && selected.every(r => r.projectId === selected[0].projectId);

  const convert = async (items: IpdRiskRecord[]) => {
    if (busy || converting || !items.every(eligible)) return;
    setConverting(true);
    setDrawerError(null);
    setErrorMsg(null);
    try {
      for (const item of items) {
        const { risk } = await onConvertRisk({ id: item.id, projectId: item.projectId!, lockVersion: item.lockVersion });
        setData(prev => prev && { ...prev, items: prev.items.map(r => r.id === risk.id ? risk : r) });
        setEditing(prev => prev?.id === risk.id ? risk : prev);
        setSelectedIds(prev => {
          const next = new Set(prev);
          next.delete(risk.id);
          return next;
        });
        invalidateSwr('ipd:risks');
        pages.tasks.invalidate(viewer);
      }
    } catch (err) {
      const message = errorText(err, '风险转项失败');
      if (drawerOpen) setDrawerError(message);
      else setErrorMsg(message);
    } finally {
      setConverting(false);
    }
  };

  const taskAction = (risk: IpdRiskRecord, projectChanged = false) => {
    if (risk.linkedTaskCode) {
      return <a href={`/plm/ipd/tasks?taskCode=${encodeURIComponent(risk.linkedTaskCode)}`}>{risk.linkedTaskCode}</a>;
    }
    return eligible(risk) ? (
      <Button type="button" size="sm" variant="ghost" disabled={busy || converting || projectChanged}
        onClick={() => void convert([risk])}>转为处置任务</Button>
    ) : '—';
  };

  const renderRiskRow = (item: IpdRiskRecord) => (
    <TableRow
      key={item.id}
      data-risk-row={item.riskCode}
      data-clickable="true"
      onClick={() => openEdit(item)}
    >
      <TableCell className="rd-col-check" onClick={stopClick}>
        <Checkbox
          aria-label={`选择风险 ${item.riskCode}`}
          data-risk-select={item.id}
          checked={selectedIds.has(item.id)}
          onCheckedChange={(v) => toggleSelectRow(item.id, v === true)}
        />
      </TableCell>
      <TableCell>
        <div className="rd-cell-clamp-2" title={item.title} style={{ fontWeight: 500 }}>{item.title}</div>
      </TableCell>
      <TableCell className="rd-col-nowrap">{projectLabelFor(item.projectId, projectMap)}</TableCell>
      <TableCell className="rd-col-nowrap"><StatusPill tone={RISK_LEVEL_TONE[item.riskLevel]}>{IPD_RISK_LEVEL_LABELS[item.riskLevel]}</StatusPill></TableCell>
      <TableCell className="rd-col-nowrap">{item.riskType ? types.label(item.riskType) : '—'}</TableCell>
      <TableCell style={{ maxWidth: 280 }}><div className="rd-cell-clamp-2" title={item.mitigationPlan || '—'}>{item.mitigationPlan || '—'}</div></TableCell>
      <TableCell className="rd-col-nowrap">{personName(item.ownerName) || '待分配'}</TableCell>
      <TableCell className="rd-col-nowrap">{item.dueDate || '—'}</TableCell>
      <TableCell className="rd-col-nowrap"><StatusPill tone={RISK_STATUS_TONE[item.status]}>{IPD_RISK_STATUS_LABELS[item.status]}</StatusPill></TableCell>
      <TableCell className="rd-col-nowrap" onClick={stopClick}>{taskAction(item)}</TableCell>
    </TableRow>
  );

  return (
    <section className="rd-ipd-page" data-ipd-view="risks">
      <WorkbenchPageHeader
        title="项目风险"
        actions={!readOnly && (
          <Button className="cs-btn--primary" data-action="new-risk" onClick={openCreate}>
            <Plus size={14} aria-hidden />
            登记风险
          </Button>
        )}
      />

      {assignmentNotice ? (
        <div
          role="status"
          data-assignment-notice="risk"
          style={{
            padding: '8px 12px',
            marginBottom: 8,
            border: NEUTRAL_BORDER,
            borderRadius: 'var(--radius)',
            background: IPD_OPS_TOKENS.surfaceMuted,
            color: IPD_OPS_TOKENS.textPrimary,
            fontSize: 12.5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span>{assignmentNotice}</span>
          <button type="button" onClick={() => setAssignmentNotice(null)} style={{ border: 0, background: 'transparent', cursor: 'pointer', fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
            关闭
          </button>
        </div>
      ) : null}

      {errorMsg && <Alert variant="destructive" onRetry={loadList}>{errorMsg}</Alert>}

      <FilterBar
        search={query}
        searchLabel="搜索风险"
        placeholder="搜索风险编号、标题、缓解措施或责任人…"
        onSearchChange={setQuery}
        filters={
          <>
            <WorkbenchFacetedFilter
              title="风险等级"
              value={levelFilter}
              onChange={setLevelFilter}
              options={IPD_RISK_LEVELS.map((value) => ({
                value,
                label: IPD_RISK_LEVEL_LABELS[value],
                count: allItems.filter((r) => r.riskLevel === value).length,
              }))}
            />
            <WorkbenchFacetedFilter
              title="状态"
              value={statusFilter}
              onChange={setStatusFilter}
              options={IPD_RISK_STATUSES.map((value) => ({
                value,
                label: IPD_RISK_STATUS_LABELS[value],
                count: allItems.filter((r) => r.status === value).length,
              }))}
            />
            {!projectId && projectFacetOptions.length > 0 && (
              <WorkbenchFacetedFilter
                title="项目"
                value={projectFilter}
                onChange={setProjectFilter}
                options={projectFacetOptions}
              />
            )}
            <GroupBySelect value={groupBy} onChange={setGroupBy} options={LIST_GROUP_OPTIONS} />
          </>
        }
        activeCount={activeCount}
        onReset={resetFilters}
      />

      <RiskMatrix items={scopedItems} selected={cell} onChange={setCell} />
      <BulkActionBar selectedCount={selected.length} onClear={() => setSelectedIds(new Set())} drawerOpen={drawerOpen}>
        {!readOnly && <Button type="button" size="sm" disabled={!canConvertSelection || converting || busy}
          title="请选择同一项目中未关闭且未转项的风险" onClick={() => void convert(selected)}>
          批量转为处置任务
        </Button>}
      </BulkActionBar>

      <div className="rd-ledger-card">
        <div className="rd-ledger-table-wrap">
          <Table className="rd-ledger-table" aria-label="风险列表">
            <TableHeader>
              <TableRow>
                <TableHead className="rd-col-check" onClick={stopClick}>
                  <Checkbox
                    aria-label="全选风险"
                    disabled={!rows.length}
                    checked={allSelected}
                    onCheckedChange={(v) => toggleSelectAll(v === true)}
                  />
                </TableHead>
                <TableHead>风险标题</TableHead>
                <TableHead>所属项目</TableHead>
                <TableHead>风险等级</TableHead>
                <TableHead>风险类型</TableHead>
                <TableHead>缓解措施</TableHead>
                <TableHead>责任人</TableHead>
                <TableHead>截止日期</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>处置任务</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !data ? (
                <TableRow><TableCell colSpan={10} className="rd-empty-cell">正在加载风险数据…</TableCell></TableRow>
              ) : rows.length === 0 ? (
                <TableRow><TableCell colSpan={10} className="rd-empty-cell">当前筛选条件下暂无风险记录</TableCell></TableRow>
              ) : groupedRows ? (
                groupedRows.map((group) => {
                  const isCollapsed = collapsedGroups.has(group.key);
                  return (
                    <React.Fragment key={group.key}>
                      <ListGroupHeaderRow
                        colSpan={10}
                        groupKey={group.key}
                        label={group.label}
                        count={group.items.length}
                        collapsed={isCollapsed}
                        onToggle={toggleGroup}
                      />
                      {!isCollapsed && group.items.map(renderRiskRow)}
                    </React.Fragment>
                  );
                })
              ) : (
                rows.map(renderRiskRow)
              )}
            </TableBody>
          </Table>
        </div>

        <LedgerFooter
          summary={`共 ${filteredItems.length} 条风险${selectedIds.size > 0 ? ` · 已选 ${selectedIds.size} 条` : ''}`}
          pagination={pagination}
        />
      </div>

      <RiskDrawer
        open={drawerOpen}
        editing={editing}
        projectId={projectId}
        projectOptions={projectOptions}
        readOnly={readOnly}
        isDrawerReadOnly={isDrawerReadOnly}
        synced={synced}
        canMove={canMove}
        moved={Boolean(moved)}
        busy={busy || converting}
        taskAction={editing && taskAction(editing, formProjectId !== editing.projectId)}
        probability={probability}
        impact={impact}
        onProbabilityChange={setProbability}
        onImpactChange={setImpact}
        drawerError={drawerError}
        types={types}
        riskType={riskType}
        formTitle={formTitle}
        formLevel={formLevel}
        formStatus={formStatus}
        formProjectId={formProjectId}
        formDueDate={formDueDate}
        formOwner={formOwner}
        formMitigation={formMitigation}
        formDesc={formDesc}
        onRiskTypeChange={setRiskType}
        onTitleChange={setFormTitle}
        onLevelChange={setFormLevel}
        onStatusChange={setFormStatus}
        onProjectIdChange={setFormProjectId}
        onDueDateChange={setFormDueDate}
        onOwnerChange={setFormOwner}
        onMitigationChange={setFormMitigation}
        onDescChange={setFormDesc}
        onSave={handleSave}
        onDelete={handleDelete}
        onClose={() => setDrawerOpen(false)}
        onDerived={handleRiskDerived}
        onLinksLoaded={handleLinksLoaded}
        onNavigatePath={onNavigatePath}
      />

      {pendingClose ? (
        <UnclosedLinksConfirmDialog
          open
          entityType="risk"
          unclosedLinks={pendingClose.unclosedLinks}
          relationByLinkId={linkRelations}
          busy={busy}
          onCancel={() => setPendingClose(null)}
          onForceClose={() => {
            const { riskId, payload } = pendingClose;
            void submitRiskUpdate(riskId, { ...payload, forceClose: true });
          }}
          onNavigatePath={onNavigatePath}
        />
      ) : null}
    </section>
  );
}
