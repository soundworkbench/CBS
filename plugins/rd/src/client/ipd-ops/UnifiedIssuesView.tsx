import { useVisibleColumns, savedChoices } from '../ui/tableFilters';
import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import { StandaloneHeading } from '../components/WorkbenchPage';
import { useListPage } from '../ui/useListPage';
import { WorkbenchDataTableToolbar } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_SOURCE_TYPES,
  type IpdIssueCreateInput,
  type IpdIssueEscalateEcrInput,
  type IpdIssueEscalateEcrResponse,
  type IpdIssueListFilter,
  type IpdIssueListResponse,
  type IpdIssueRecord,
  type IpdIssueSeverity,
  type IpdIssueSourceType,
  type IpdIssueStatus,
  type IpdIssueUpdateInput,
} from '../../shared/ipd-ops/index';
import type { SavedViewFilters, SavedViewRecord } from '../../shared/power-ux/index';
import { FeishuApprovalLogPanel, UnifiedDefectBoard } from '../defect-feishu/index';
import { BulkActionBar, SavedViewsBar } from '../power-ux/index';
import {
  createIpdIssueApi,
  escalateIpdIssueToEcrApi,
  fetchIpdIssues,
  updateIpdIssueApi,
} from './ipdOpsApi';
import { IpdIssuesTable } from './IpdIssuesTable';
import { IssuesFilterBar } from './IssuesFilterBar';
import {
  IssueCreateDrawer,
  IssueDetailDrawer,
  type IssueProjectOption,
} from './IssueDrawers';
import {
  CONTAINER_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
} from './sharedStyles';

export type { IssueProjectOption };
export type IssuesHubSubTab = 'ipd' | 'unified_defects' | 'feishu_approvals';

export interface UnifiedIssuesViewProps {
  projectId?: string;
  readOnly?: boolean;
  projectOptions?: IssueProjectOption[];
  initialSubTab?: IssuesHubSubTab;
  initialData?: IpdIssueListResponse;
  onFetchIssues?: (filter: IpdIssueListFilter) => Promise<IpdIssueListResponse>;
  onCreateIssue?: (input: IpdIssueCreateInput) => Promise<IpdIssueRecord>;
  onUpdateIssue?: (id: number, input: IpdIssueUpdateInput) => Promise<IpdIssueRecord>;
  onEscalateToEcr?: (
    id: number,
    input: IpdIssueEscalateEcrInput,
  ) => Promise<IpdIssueEscalateEcrResponse>;
}

function rebuildIssueListResponse(items: IpdIssueRecord[]): IpdIssueListResponse {
  return {
    total: items.length,
    openCount: items.filter((i) => i.status !== 'closed').length,
    criticalOpenCount: items.filter(
      (i) => i.status !== 'closed' && (i.severity === 'S0' || i.severity === 'S1'),
    ).length,
    countsBySource: {
      hardware_dvt: items.filter((i) => i.sourceType === 'hardware_dvt').length,
      software_bug: items.filter((i) => i.sourceType === 'software_bug').length,
      customer_complaint: items.filter((i) => i.sourceType === 'customer_complaint').length,
      risk: items.filter((i) => i.sourceType === 'risk').length,
    },
    countsBySeverity: {
      S0: items.filter((i) => i.severity === 'S0').length,
      S1: items.filter((i) => i.severity === 'S1').length,
      S2: items.filter((i) => i.severity === 'S2').length,
      S3: items.filter((i) => i.severity === 'S3').length,
    },
    items,
  };
}

export function UnifiedIssuesView({
  projectId,
  readOnly = false,
  projectOptions,
  initialSubTab = 'ipd',
  initialData,
  onFetchIssues = fetchIpdIssues,
  onCreateIssue = createIpdIssueApi,
  onUpdateIssue = updateIpdIssueApi,
  onEscalateToEcr = escalateIpdIssueToEcrApi,
}: UnifiedIssuesViewProps) {
  const [subTab, setSubTab] = useState<IssuesHubSubTab>(initialSubTab);
  const viewer = useViewer();
  const [data, setData] = useState<IpdIssueListResponse | null>(() => initialData ?? (!projectId && pages.issues.get(viewer) || null));
  const [loading, setLoading] = useState(!initialData);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerConflict, setDrawerConflict] = useState(false);

  const [sourceFilter, setSourceFilter] = useState<'ALL' | IpdIssueSourceType>('ALL');
  const columns = useVisibleColumns({ sourceType: '来源分类', severity: '严重等级', status: '状态',
    productCode: '产品 / 项目', ownerName: '责任角色', linkedEcrNo: 'ECR 变更' });
  const [severityFilter, setSeverityFilter] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [activeSavedViewId, setActiveSavedViewId] = useState<number | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newProjectId, setNewProjectId] = useState(projectId ?? '');
  const [newTitle, setNewTitle] = useState('');
  const [newSource, setNewSource] = useState<IpdIssueSourceType>('hardware_dvt');
  const [newSeverity, setNewSeverity] = useState<IpdIssueSeverity>('S1');
  const [newProductCode, setNewProductCode] = useState('');
  const [newReproSteps, setNewReproSteps] = useState('');
  const [newOwner, setNewOwner] = useState('硬件工程师');

  const [selectedIssue, setSelectedIssue] = useState<IpdIssueRecord | null>(null);
  const [detailRootCause, setDetailRootCause] = useState('');
  const [detailReproSteps, setDetailReproSteps] = useState('');
  const [detailSeverity, setDetailSeverity] = useState<IpdIssueSeverity>('S1');
  const [detailOwner, setDetailOwner] = useState('');
  const [busy, setBusy] = useState(false);
  const requestIdRef = useRef(0);

  const availableProjects = useMemo<IssueProjectOption[]>(() => {
    const map = new Map<string, IssueProjectOption>();
    if (projectId) map.set(projectId, { projectId, projectName: projectId });
    for (const opt of projectOptions ?? []) {
      if (opt.projectId.trim()) map.set(opt.projectId.trim(), opt);
    }
    for (const item of data?.items ?? []) {
      if (item.projectId && !map.has(item.projectId)) {
        map.set(item.projectId, { projectId: item.projectId, projectName: item.projectId });
      }
    }
    return Array.from(map.values());
  }, [data, projectId, projectOptions]);

  useEffect(() => {
    if (projectId) setNewProjectId(projectId);
    else if (!newProjectId && availableProjects.length === 1) {
      setNewProjectId(availableProjects[0]!.projectId);
    }
  }, [availableProjects, newProjectId, projectId]);

  const loadIssues = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await pages.issues.refresh(projectId ? undefined : viewer, () => onFetchIssues({ projectId }));
      if (reqId !== requestIdRef.current) return;
      setData(res);
    } catch (err: any) {
      if (reqId !== requestIdRef.current) return;
      setErrorMsg(errorText(err, '加载研发问题列表失败'));
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [onFetchIssues, projectId, viewer]);

  useEffect(() => {
    if (!initialData && subTab === 'ipd') void loadIssues();
  }, [initialData, loadIssues, subTab]);

  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    const q = query.trim().toLowerCase();
    return items.filter((issue) => {
      if (sourceFilter !== 'ALL' && issue.sourceType !== sourceFilter) return false;
      if (severityFilter.length && !severityFilter.includes(issue.severity)) return false;
      if (q) {
        const hit =
          issue.issueCode.toLowerCase().includes(q) ||
          issue.title.toLowerCase().includes(q) ||
          issue.productCode.toLowerCase().includes(q) ||
          issue.rootCause.toLowerCase().includes(q) ||
          issue.ownerName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [data, sourceFilter, severityFilter, query]);

  const savedFilters = useMemo<SavedViewFilters>(() => {
    const out: SavedViewFilters = {};
    if (sourceFilter !== 'ALL') out.sourceType = sourceFilter;
    if (severityFilter.length) out.severity = severityFilter;
    if (query.trim()) out.q = query.trim();
    if (projectId) out.projectId = projectId;
    return out;
  }, [sourceFilter, severityFilter, query, projectId]);

  const handleApplySavedView = (view: SavedViewRecord | null) => {
    setActiveSavedViewId(view?.id ?? null);
    if (!view) {
      setSourceFilter('ALL');
      setSeverityFilter([]);
      setQuery('');
      return;
    }
    const f = view.filters ?? {};
    setSourceFilter(
      typeof f.sourceType === 'string' &&
        (IPD_ISSUE_SOURCE_TYPES as readonly string[]).includes(f.sourceType)
        ? (f.sourceType as IpdIssueSourceType)
        : 'ALL',
    );
    setSeverityFilter(savedChoices(f.severity, IPD_ISSUE_SEVERITIES));
    setQuery(typeof f.q === 'string' ? f.q : '');
  };

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const { rows, pagination } = useListPage(filteredItems, '研发问题分页', JSON.stringify(savedFilters));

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

  const openDetail = (issue: IpdIssueRecord) => {
    setSelectedIssue(issue);
    setDetailRootCause(issue.rootCause);
    setDetailReproSteps(issue.reproSteps);
    setDetailSeverity(issue.severity);
    setDetailOwner(issue.ownerName);
    setDrawerError(null);
    setDrawerConflict(false);
  };

  const applyLocalIssueUpdate = (updated: IpdIssueRecord) => {
    setSelectedIssue(updated);
    setDetailRootCause(updated.rootCause);
    setDetailReproSteps(updated.reproSteps);
    setDetailSeverity(updated.severity);
    setDetailOwner(updated.ownerName);
    setData((prev) => {
      if (!prev) return prev;
      return rebuildIssueListResponse(prev.items.map((it) => (it.id === updated.id ? updated : it)));
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !newTitle.trim()) return;
    const targetProjectId = (projectId || newProjectId).trim();
    if (!targetProjectId) {
      setDrawerError('请先选择或填写所属研发项目 ID');
      return;
    }

    setBusy(true);
    setDrawerError(null);
    try {
      const created = await onCreateIssue({
        projectId: targetProjectId,
        sourceType: newSource,
        severity: newSeverity,
        productCode: newProductCode.trim(),
        title: newTitle.trim(),
        reproSteps: newReproSteps.trim(),
        ownerName: newOwner.trim() || '硬件工程师',
      });
      setCreateOpen(false);
      setNewTitle('');
      setNewProductCode('');
      setNewReproSteps('');
      if (initialData) {
        setData((prev) => rebuildIssueListResponse([created, ...(prev?.items ?? [])]));
      } else {
        await loadIssues();
      }
    } catch (err: any) {
      setDrawerError(errorText(err, '登记研发问题失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDetail = async (nextStatus?: IpdIssueStatus) => {
    if (readOnly || !selectedIssue) return;
    setBusy(true);
    setDrawerError(null);
    setDrawerConflict(false);
    try {
      const updated = await onUpdateIssue(selectedIssue.id, {
        rootCause: detailRootCause,
        reproSteps: detailReproSteps,
        severity: detailSeverity,
        ownerName: detailOwner,
        ...(nextStatus ? { status: nextStatus } : {}),
        lockVersion: selectedIssue.lockVersion,
      });
      applyLocalIssueUpdate(updated);
    } catch (err: any) {
      setDrawerError(errorText(err, '保存问题变更失败'));
      setDrawerConflict(err?.code === 'VERSION_CONFLICT' || err?.status === 409);
    } finally {
      setBusy(false);
    }
  };

  const handleEscalateEcr = async () => {
    if (readOnly || !selectedIssue) return;
    setBusy(true);
    setDrawerError(null);
    setDrawerConflict(false);
    try {
      const res = await onEscalateToEcr(selectedIssue.id, {
        lockVersion: selectedIssue.lockVersion,
      });
      applyLocalIssueUpdate(res.issue);
    } catch (err: any) {
      setDrawerError(errorText(err, '转 ECR 变更失败'));
      setDrawerConflict(err?.code === 'VERSION_CONFLICT' || err?.status === 409);
    } finally {
      setBusy(false);
    }
  };

  const handleReloadAfterConflict = async () => {
    setDrawerError(null);
    setDrawerConflict(false);
    await loadIssues();
    setSelectedIssue(null);
  };

  return (
    <section style={CONTAINER_STYLE} data-ipd-ops-view="unified-issues">
      <StandaloneHeading title="问题与缺陷" />
      <TabList aria-label="问题协同子视图" data-variant="pill">
        {([
          { key: 'ipd', label: '问题池' },
          { key: 'unified_defects', label: '缺陷桥接' },
          { key: 'feishu_approvals', label: '飞书审批' },
        ] as const).filter(tab => !projectId || tab.key !== 'feishu_approvals').map(tab => (
          <button key={tab.key} type="button" role="tab" aria-selected={subTab === tab.key}
            data-issues-subtab={tab.key} onClick={() => setSubTab(tab.key)}>
            {tab.label}
          </button>
        ))}
      </TabList>

      {subTab === 'unified_defects' ? (
        <div data-unified-defect-board-mount="true">
          <UnifiedDefectBoard readOnly={readOnly} projectId={projectId} />
        </div>
      ) : !projectId && subTab === 'feishu_approvals' ? (
        <div data-feishu-approval-log-mount="true">
          <FeishuApprovalLogPanel />
        </div>
      ) : (
        <div className="cs-sheet-panel rd-list-card border-border">
          <WorkbenchDataTableToolbar
            search={{
              'aria-label': '搜索研发问题', placeholder: '搜索编号、标题、产品编码…',
              value: query, onChange: event => setQuery(event.target.value),
            }}
            filters={<IssuesFilterBar
              data={data}
              sourceFilter={sourceFilter}
              severityFilter={severityFilter}
              onChangeSource={setSourceFilter}
              onChangeSeverity={setSeverityFilter}
            />}
            actions={<>
              {columns.toggle}
              <SavedViewsBar
                scope="issues"
                currentFilters={savedFilters}
                activeViewId={activeSavedViewId}
                onApplyView={handleApplySavedView}
              />
              {!readOnly && <button
                type="button"
                style={PRIMARY_BTN_STYLE}
                data-action="open-new-issue"
                onClick={() => {
                  setDrawerError(null);
                  setCreateOpen(true);
                }}
              >
                <Plus size={14} />
                登记问题
              </button>}
            </>}
            summary={<>
              <span>问题总数 {data?.total ?? 0}</span>
              <span>未闭环 {data?.openCount ?? 0}</span>
              <span>S0 / S1 高危未闭环 {data?.criticalOpenCount ?? 0}</span>
              <span>筛选后 {filteredItems.length} 条</span>
            </>}
            pagination={pagination}
          />

          {!readOnly && <BulkActionBar
            entityType="issues"
            selectedIds={Array.from(selectedIds)}
            onClearSelection={() => setSelectedIds(new Set())}
            onCompleted={() => {
              setSelectedIds(new Set());
              if (!initialData) void loadIssues();
            }}
          />}

          {errorMsg ? (
            <div
              role="alert"
              style={{
                padding: '10px 12px',
                border: NEUTRAL_BORDER,
                borderRadius: 'var(--radius)',
                background: 'color-mix(in srgb, var(--destructive) 10%, var(--card))',
                color: IPD_OPS_TOKENS.danger,
                fontSize: 12.5,
              }}
            >
              {errorMsg}
            </div>
          ) : null}

          <IpdIssuesTable
            readOnly={readOnly}
            visible={columns.visible}
            loading={loading}
            items={rows}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelect}
            onToggleSelectAll={toggleSelectAll}
            onOpenDetail={openDetail}
          />
        </div>
      )}

      {!readOnly && <IssueCreateDrawer
        open={createOpen}
        fixedProjectId={projectId}
        availableProjects={availableProjects}
        projectId={newProjectId}
        title={newTitle}
        sourceType={newSource}
        severity={newSeverity}
        productCode={newProductCode}
        reproSteps={newReproSteps}
        ownerName={newOwner}
        busy={busy}
        errorMsg={drawerError}
        onProjectIdChange={setNewProjectId}
        onTitleChange={setNewTitle}
        onSourceTypeChange={setNewSource}
        onSeverityChange={setNewSeverity}
        onProductCodeChange={setNewProductCode}
        onReproStepsChange={setNewReproSteps}
        onOwnerNameChange={setNewOwner}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreate}
      />}

      {!readOnly && <IssueDetailDrawer
        issue={selectedIssue}
        rootCause={detailRootCause}
        reproSteps={detailReproSteps}
        severity={detailSeverity}
        ownerName={detailOwner}
        busy={busy}
        errorMsg={drawerError}
        isVersionConflict={drawerConflict}
        onRootCauseChange={setDetailRootCause}
        onReproStepsChange={setDetailReproSteps}
        onSeverityChange={setDetailSeverity}
        onOwnerNameChange={setDetailOwner}
        onSave={(nextStatus) => void handleSaveDetail(nextStatus)}
        onEscalateEcr={() => void handleEscalateEcr()}
        onReload={() => void handleReloadAfterConflict()}
        onClose={() => {
          setSelectedIssue(null);
          setDrawerError(null);
          setDrawerConflict(false);
        }}
      />}
    </section>
  );
}
