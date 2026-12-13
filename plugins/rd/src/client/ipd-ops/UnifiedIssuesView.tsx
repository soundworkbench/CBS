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
  StatMetric,
} from './sharedStyles';

export type { IssueProjectOption };
export type IssuesHubSubTab = 'ipd' | 'unified_defects' | 'feishu_approvals';

export interface UnifiedIssuesViewProps {
  projectId?: string;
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
  projectOptions,
  initialSubTab = 'ipd',
  initialData,
  onFetchIssues = fetchIpdIssues,
  onCreateIssue = createIpdIssueApi,
  onUpdateIssue = updateIpdIssueApi,
  onEscalateToEcr = escalateIpdIssueToEcrApi,
}: UnifiedIssuesViewProps) {
  const [subTab, setSubTab] = useState<IssuesHubSubTab>(initialSubTab);
  const [data, setData] = useState<IpdIssueListResponse | null>(initialData ?? null);
  const [loading, setLoading] = useState(!initialData);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerConflict, setDrawerConflict] = useState(false);

  const [sourceFilter, setSourceFilter] = useState<'ALL' | IpdIssueSourceType>('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | IpdIssueSeverity>('ALL');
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
      const res = await onFetchIssues({ projectId });
      if (reqId !== requestIdRef.current) return;
      setData(res);
    } catch (err: any) {
      if (reqId !== requestIdRef.current) return;
      setErrorMsg(errorText(err, '加载研发问题列表失败'));
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [onFetchIssues, projectId]);

  useEffect(() => {
    if (!initialData && subTab === 'ipd') void loadIssues();
  }, [initialData, loadIssues, subTab]);

  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    const q = query.trim().toLowerCase();
    return items.filter((issue) => {
      if (sourceFilter !== 'ALL' && issue.sourceType !== sourceFilter) return false;
      if (severityFilter !== 'ALL' && issue.severity !== severityFilter) return false;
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
    if (severityFilter !== 'ALL') out.severity = severityFilter;
    if (query.trim()) out.q = query.trim();
    if (projectId) out.projectId = projectId;
    return out;
  }, [sourceFilter, severityFilter, query, projectId]);

  const handleApplySavedView = (view: SavedViewRecord | null) => {
    setActiveSavedViewId(view?.id ?? null);
    if (!view) {
      setSourceFilter('ALL');
      setSeverityFilter('ALL');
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
    setSeverityFilter(
      typeof f.severity === 'string' &&
        (IPD_ISSUE_SEVERITIES as readonly string[]).includes(f.severity)
        ? (f.severity as IpdIssueSeverity)
        : 'ALL',
    );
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

  const toggleSelectAll = () => {
    if (filteredItems.length > 0 && filteredItems.every((it) => selectedIds.has(it.id))) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredItems.map((it) => it.id)));
    }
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
    if (!newTitle.trim()) return;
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
    if (!selectedIssue) return;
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
    if (!selectedIssue) return;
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
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>统一研发问题与缺陷</h2>
          <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary, marginTop: 2 }}>
            收口硬件试产问题、软研缺陷、IPD+PLM 统一缺陷桥接与飞书双工审批追踪
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <TabList
            aria-label="问题协同子视图"
            style={{
              display: 'inline-flex',
              padding: 3,
              borderRadius: 8,
              border: NEUTRAL_BORDER,
              background: IPD_OPS_TOKENS.surfaceMuted,
              gap: 2,
            }}
          >
            {(
              [
                { key: 'ipd', label: '问题池' },
                { key: 'unified_defects', label: '缺陷桥接' },
                { key: 'feishu_approvals', label: '飞书审批' },
              ] as const
            ).map((tab) => {
              const active = subTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-issues-subtab={tab.key}
                  onClick={() => setSubTab(tab.key)}
                  style={{
                    height: 28,
                    padding: '0 10px',
                    borderRadius: 6,
                    border: 'none',
                    background: active ? IPD_OPS_TOKENS.surface : 'transparent',
                    color: active ? IPD_OPS_TOKENS.textPrimary : IPD_OPS_TOKENS.textSecondary,
                    fontSize: 12,
                    fontWeight: active ? 600 : 500,
                    cursor: 'pointer',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </TabList>
          {subTab === 'ipd' && (
            <button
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
            </button>
          )}
        </div>
      </div>

      {subTab === 'unified_defects' ? (
        <div data-unified-defect-board-mount="true">
          <UnifiedDefectBoard projectId={projectId} />
        </div>
      ) : subTab === 'feishu_approvals' ? (
        <div data-feishu-approval-log-mount="true">
          <FeishuApprovalLogPanel />
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <StatMetric label="问题总数" value={data?.total ?? 0} />
            <StatMetric label="未闭环" value={data?.openCount ?? 0} tone="warning" />
            <StatMetric label="S0 / S1 高危未闭环" value={data?.criticalOpenCount ?? 0} tone="danger" />
          </div>

          <SavedViewsBar
            scope="issues"
            currentFilters={savedFilters}
            activeViewId={activeSavedViewId}
            onApplyView={handleApplySavedView}
          />

          <BulkActionBar
            entityType="issues"
            selectedIds={Array.from(selectedIds)}
            onClearSelection={() => setSelectedIds(new Set())}
            onCompleted={() => {
              setSelectedIds(new Set());
              if (!initialData) void loadIssues();
            }}
          />

          {errorMsg ? (
            <div
              role="alert"
              style={{
                padding: '10px 12px',
                border: NEUTRAL_BORDER,
                borderRadius: 8,
                background: 'var(--cs-danger-bg)',
                color: IPD_OPS_TOKENS.danger,
                fontSize: 12.5,
              }}
            >
              {errorMsg}
            </div>
          ) : null}

          <IssuesFilterBar
            data={data}
            sourceFilter={sourceFilter}
            severityFilter={severityFilter}
            query={query}
            onChangeSource={setSourceFilter}
            onChangeSeverity={setSeverityFilter}
            onChangeQuery={setQuery}
          />

          <IpdIssuesTable
            loading={loading}
            items={filteredItems}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelect}
            onToggleSelectAll={toggleSelectAll}
            onOpenDetail={openDetail}
          />
        </>
      )}

      <IssueCreateDrawer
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
      />

      <IssueDetailDrawer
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
      />
    </section>
  );
}
