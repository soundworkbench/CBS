import React, { useCallback, useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  CollectionView,
  StatusPill,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { useListPage } from '../ui/useListPage';
import { TestDrawer } from './TestDrawer';
import { TestOwnerPicker } from './TestOwnerPicker';
import { TestPlanDetailDrawer } from './TestPlanDetailDrawer';
import {
  DEFAULT_STAGES,
  PLAN_STATUS_LABELS,
  reviewNodeOptions,
  useProjectReviewNodes,
  useTestTypeDictionary,
  type TestMgmtApiClient,
  type TestPlanRecord,
  type TestPlanStatus,
} from './testMgmtApi';

export interface TestProjectOption {
  projectId: string;
  projectName: string;
}

export interface TestPlansTabProps {
  api: TestMgmtApiClient;
  plans: TestPlanRecord[];
  loading: boolean;
  canWrite: boolean;
  projectOptions: TestProjectOption[];
  includeArchived?: boolean;
  onIncludeArchivedChange?: (next: boolean) => void;
  createOpen: boolean;
  onCloseCreate: () => void;
  onOpenPlan: (plan: TestPlanRecord) => void;
  onRefresh: () => Promise<void> | void;
  onToast?: (msg: string) => void;
}

const ALL_STATUSES: readonly TestPlanStatus[] = ['in_progress', 'blocked', 'completed', 'draft', 'cancelled', 'archived'];

export function TestPlansTab({
  api,
  plans,
  loading,
  canWrite,
  projectOptions,
  includeArchived = false,
  onIncludeArchivedChange,
  createOpen,
  onCloseCreate,
  onOpenPlan,
  onRefresh,
  onToast,
}: TestPlansTabProps) {
  const testTypeDict = useTestTypeDictionary();
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [detailPlanId, setDetailPlanId] = useState<string | null>(null);

  // Create plan drawer form state
  const [formName, setFormName] = useState('');
  const [formProjectId, setFormProjectId] = useState(projectOptions[0]?.projectId ?? '');
  const [formProjectName, setFormProjectName] = useState(projectOptions[0]?.projectName ?? '');
  const [formStage, setFormStage] = useState<string>('DVT');
  const [formType, setFormType] = useState<string>('functional');
  const [formOwnerUserId, setFormOwnerUserId] = useState<string | null>(null);
  const [formOwnerName, setFormOwnerName] = useState('');
  const [formPlannedStart, setFormPlannedStart] = useState('');
  const [formPlannedEnd, setFormPlannedEnd] = useState('');
  const [formHwVersion, setFormHwVersion] = useState('');
  const [formFwVersion, setFormFwVersion] = useState('');
  const [formSwVersion, setFormSwVersion] = useState('');
  const [formTargetReview, setFormTargetReview] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const reviewNodes = useProjectReviewNodes(api, formProjectId, createOpen && canWrite);

  const projectMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of projectOptions) {
      map.set(opt.projectId, opt.projectName || opt.projectId);
    }
    for (const plan of plans) {
      const key = plan.projectId || plan.projectName;
      if (key && !map.has(key)) map.set(key, plan.projectName || plan.projectId);
    }
    return map;
  }, [projectOptions, plans]);

  const projectFacetOptions = useMemo(() => {
    return Array.from(projectMap.entries()).map(([value, label]) => ({
      value,
      label,
      count: plans.filter((p) => (p.projectId || p.projectName) === value).length,
    }));
  }, [projectMap, plans]);

  const typeFacetOptions = useMemo(() => {
    const known = new Map<string, string>();
    for (const opt of testTypeDict.choices()) {
      known.set(opt.value, opt.label);
    }
    for (const p of plans) {
      if (p.testType && !known.has(p.testType)) {
        known.set(p.testType, testTypeDict.labelOf(p.testType));
      }
    }
    return Array.from(known.entries()).map(([value, label]) => ({
      value,
      label,
      count: plans.filter((p) => p.testType === value).length,
    }));
  }, [plans, testTypeDict]);

  const statusFacetOptions = useMemo(() => {
    return ALL_STATUSES.map((value) => ({
      value,
      label: PLAN_STATUS_LABELS[value].label,
      count: plans.filter((p) => p.status === value).length,
    }));
  }, [plans]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return plans.filter((p) => {
      if (projectFilter.length && !projectFilter.includes(p.projectId || p.projectName)) return false;
      if (typeFilter.length && !typeFilter.includes(p.testType)) return false;
      if (statusFilter.length && !statusFilter.includes(p.status)) return false;
      if (q) {
        const hay = `${p.planCode} ${p.name} ${p.projectName} ${p.projectId} ${p.ownerName} ${p.targetReviewNode} ${p.reviewNodeName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [plans, projectFilter, typeFilter, statusFilter, search]);

  const filterKey = JSON.stringify({ search, projectFilter, typeFilter, statusFilter });
  const { rows: pagedPlans, offset, pagination } = useListPage(filtered, '测试计划分页', filterKey, 20);
  const hasFilters = Boolean(search.trim() || projectFilter.length || typeFilter.length || statusFilter.length);

  const resetFilters = () => {
    setSearch('');
    setProjectFilter([]);
    setTypeFilter([]);
    setStatusFilter([]);
  };

  const selectedIdList = useMemo(() => Array.from(selectedIds), [selectedIds]);
  const handleSelectedIdsChange = useCallback((ids: readonly string[]) => {
    setSelectedIds(new Set(ids));
  }, []);

  const planById = useMemo(() => new Map(pagedPlans.map((p) => [String(p.id), p])), [pagedPlans]);

  const handleDelegatedRowClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          'button, a, input, select, textarea, label, [role="button"], [role="checkbox"], [role="columnheader"], .ag-header, .ag-selection-checkbox, .sw-cv-toolbar',
        )
      ) {
        return;
      }
      const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
      if (!rowId) return;
      const matched = planById.get(rowId);
      if (matched) onOpenPlan(matched);
    },
    [planById, onOpenPlan],
  );

  const handleRowStatus = useCallback(
    async (plan: TestPlanRecord, nextStatus: TestPlanStatus, actionLabel: string) => {
      if (!canWrite) return;
      const key = String(plan.id);
      setRowBusyId(key);
      try {
        await api.updatePlan({
          id: plan.id,
          status: nextStatus,
          expectedLockVersion: plan.lockVersion,
        });
        await onRefresh();
        onToast?.(`测试计划「${plan.name}」已${actionLabel}`);
      } catch (err) {
        onToast?.(errorText(err, `计划${actionLabel}失败`));
      } finally {
        setRowBusyId(null);
      }
    },
    [api, canWrite, onRefresh, onToast],
  );

  const handleRowArchive = useCallback(
    async (plan: TestPlanRecord, restore: boolean) => {
      if (!canWrite) return;
      const key = String(plan.id);
      setRowBusyId(key);
      try {
        await api.archiveOrRestoreTestPlan({
          planId: plan.id,
          restore,
          expectedLockVersion: plan.lockVersion,
        });
        await onRefresh();
        onToast?.(restore ? `已恢复测试计划「${plan.name}」` : `已归档测试计划「${plan.name}」`);
      } catch (err) {
        onToast?.(errorText(err, restore ? '恢复计划失败' : '归档计划失败'));
      } finally {
        setRowBusyId(null);
      }
    },
    [api, canWrite, onRefresh, onToast],
  );

  const collectionFilters = useMemo<CollectionFilterDef<TestPlanRecord>[]>(() => {
    const defs: CollectionFilterDef<TestPlanRecord>[] = [];
    if (projectFacetOptions.length > 0) {
      defs.push({
        key: 'project',
        label: '关联项目',
        pinned: true,
        options: projectFacetOptions,
      });
    }
    if (typeFacetOptions.length > 0) {
      defs.push({
        key: 'testType',
        label: '测试类型',
        pinned: true,
        options: typeFacetOptions,
      });
    }
    defs.push({
      key: 'status',
      label: '状态',
      pinned: true,
      options: statusFacetOptions,
    });
    return defs;
  }, [projectFacetOptions, statusFacetOptions, typeFacetOptions]);

  const collectionFilterValues: CollectionFilterValues = {
    ...(projectFilter.length ? { project: projectFilter } : {}),
    ...(typeFilter.length ? { testType: typeFilter } : {}),
    ...(statusFilter.length ? { status: statusFilter } : {}),
  };

  const handleFilterValuesChange = useCallback((next: CollectionFilterValues) => {
    setProjectFilter([...(next.project ?? [])]);
    setTypeFilter([...(next.testType ?? [])]);
    setStatusFilter([...(next.status ?? [])]);
  }, []);

  const columns = useMemo<readonly CollectionColumnOption<TestPlanRecord>[]>(
    () => [
      {
        key: 'name',
        label: '计划名称',
        primary: true,
        locked: true,
        pinned: 'left',
        minWidth: 230,
        filter: 'text',
        filterValueGetter: (plan) => `${plan.name} ${plan.planCode}`,
        render: (plan) => (
          <div data-test-plan-row={String(plan.id)}>
            <div className="rd-tm-cell-title rd-cell-clamp-2" title={plan.name}>
              {plan.name}
            </div>
            <div className="rd-tm-cell-sub">
              {plan.planCode}
              {plan.targetReviewNode ? ` · ${plan.reviewNodeName || plan.targetReviewNode}` : ''}
              {plan.reviewBound ? ' · 已关联准出' : ''}
            </div>
            {(plan.hwVersion || plan.fwVersion || plan.swVersion) && (
              <div className="rd-tm-version-row" data-plan-versions={String(plan.id)}>
                {plan.hwVersion && <span className="rd-tm-version-tag">HW {plan.hwVersion}</span>}
                {plan.fwVersion && <span className="rd-tm-version-tag">FW {plan.fwVersion}</span>}
                {plan.swVersion && <span className="rd-tm-version-tag">SW {plan.swVersion}</span>}
              </div>
            )}
          </div>
        ),
      },
      {
        key: 'project',
        label: '所属项目',
        width: 144,
        minWidth: 116,
        filter: 'text',
        filterValueGetter: (plan) =>
          formatProjectDisplayName(plan.projectId, plan.projectName || projectMap.get(plan.projectId)),
        render: (plan) => {
          const projectDisplay = formatProjectDisplayName(
            plan.projectId,
            plan.projectName || projectMap.get(plan.projectId),
          );
          return (
            <div className="rd-cell-clamp-2" title={projectDisplay}>
              {projectDisplay}
            </div>
          );
        },
      },
      {
        key: 'stage',
        label: '阶段',
        width: 84,
        minWidth: 74,
        filter: 'text',
        filterValueGetter: (plan) => `${plan.stage} 阶段`,
        render: (plan) => <span className="rd-col-nowrap">{plan.stage} 阶段</span>,
      },
      {
        key: 'testType',
        label: '测试类型',
        width: 108,
        minWidth: 96,
        filter: 'text',
        filterValueGetter: (plan) => testTypeDict.labelOf(plan.testType),
        render: (plan) => (
          <StatusPill tone="neutral">{testTypeDict.labelOf(plan.testType)}</StatusPill>
        ),
      },
      {
        key: 'schedule',
        label: '计划周期',
        width: 156,
        minWidth: 132,
        filter: 'text',
        filterValueGetter: (plan) =>
          plan.plannedStart || plan.plannedEnd
            ? `${plan.plannedStart || '待定'} 至 ${plan.plannedEnd || '待定'}`
            : '',
        render: (plan) => {
          const text = plan.plannedStart || plan.plannedEnd
            ? `${plan.plannedStart || '待定'} 至 ${plan.plannedEnd || '待定'}`
            : '—';
          return <span className="rd-tm-mono rd-col-nowrap">{text}</span>;
        },
      },
      {
        key: 'ownerName',
        label: '负责人',
        width: 100,
        minWidth: 88,
        filter: 'text',
        filterValueGetter: (plan) => plan.ownerName || '',
        render: (plan) => <span className="rd-col-nowrap">{plan.ownerName || '—'}</span>,
      },
      {
        key: 'currentRound',
        label: '当前轮次',
        width: 78,
        minWidth: 72,
        filter: 'number',
        filterValueGetter: (plan) => plan.currentRound ?? 1,
        render: (plan) => <StatusPill tone="neutral">R{plan.currentRound ?? 1}</StatusPill>,
      },
      {
        key: 'progress',
        label: '执行进度',
        width: 184,
        minWidth: 164,
        render: (plan) => {
          const { stats } = plan;
          const passPct = stats.total > 0 ? (stats.pass / stats.total) * 100 : 0;
          const failPct = stats.total > 0 ? (stats.fail / stats.total) * 100 : 0;
          const blockPct = stats.total > 0 ? (stats.block / stats.total) * 100 : 0;
          return (
            <div className="rd-tm-prog-cell">
              <div className="rd-tm-prog-track" aria-label={`通过率 ${stats.passRate}%`}>
                <div className="rd-tm-prog-seg rd-tm-prog-seg--pass" style={{ width: `${passPct}%` }} />
                <div className="rd-tm-prog-seg rd-tm-prog-seg--fail" style={{ width: `${failPct}%` }} />
                <div className="rd-tm-prog-seg rd-tm-prog-seg--block" style={{ width: `${blockPct}%` }} />
              </div>
              <div className="rd-tm-prog-meta rd-col-nowrap">
                <span className="rd-tm-t-ok">通过 {stats.pass}</span>
                <span className="rd-tm-t-err">失败 {stats.fail}</span>
                <span className="rd-tm-t-warn">阻塞 {stats.block}</span>
              </div>
            </div>
          );
        },
      },
      {
        key: 'passRate',
        label: '通过率',
        width: 78,
        minWidth: 72,
        align: 'right',
        filter: 'number',
        filterValueGetter: (plan) => plan.stats.passRate,
        render: (plan) => {
          const rateTone =
            plan.stats.passRate >= 85 ? 'ok' : plan.stats.passRate >= 60 ? 'neutral' : 'danger';
          return (
            <span className="rd-tm-pass-rate rd-align-right" data-tone={rateTone}>
              {plan.stats.passRate}%
            </span>
          );
        },
      },
      {
        key: 'status',
        label: '状态',
        width: 90,
        minWidth: 82,
        filter: 'text',
        filterValueGetter: (plan) => (PLAN_STATUS_LABELS[plan.status] ?? PLAN_STATUS_LABELS.in_progress).label,
        render: (plan) => {
          const statusMeta = PLAN_STATUS_LABELS[plan.status] ?? PLAN_STATUS_LABELS.in_progress;
          return <StatusPill tone={statusMeta.tone}>{statusMeta.label}</StatusPill>;
        },
      },
      {
        key: 'actions',
        label: '操作',
        width: 210,
        minWidth: 186,
        render: (plan) => {
          const busy = rowBusyId === String(plan.id);
          return (
            <div className="rd-tm-row-actions" onClick={(e) => e.stopPropagation()}>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                data-open-plan-detail={String(plan.id)}
                onClick={() => setDetailPlanId(String(plan.id))}
              >
                详情
              </Button>
              {canWrite && plan.status === 'draft' && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  data-plan-start={String(plan.id)}
                  onClick={() => void handleRowStatus(plan, 'in_progress', '启动')}
                >
                  启动
                </Button>
              )}
              {canWrite && (plan.status === 'in_progress' || plan.status === 'blocked') && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    data-plan-complete={String(plan.id)}
                    onClick={() => void handleRowStatus(plan, 'completed', '完成')}
                  >
                    完成
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    data-plan-cancel={String(plan.id)}
                    onClick={() => void handleRowStatus(plan, 'cancelled', '取消')}
                  >
                    取消
                  </Button>
                </>
              )}
              {canWrite && (
                plan.status === 'archived' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    data-plan-restore={String(plan.id)}
                    onClick={() => void handleRowArchive(plan, true)}
                  >
                    恢复
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    data-plan-archive={String(plan.id)}
                    onClick={() => void handleRowArchive(plan, false)}
                  >
                    归档
                  </Button>
                )
              )}
            </div>
          );
        },
      },
    ],
    [canWrite, handleRowArchive, handleRowStatus, projectMap, rowBusyId, testTypeDict],
  );

  const handleBatchBindReview = async () => {
    if (!canWrite || selectedIds.size === 0) return;
    setBatchBusy(true);
    try {
      const targets = plans.filter((p) => selectedIds.has(String(p.id)));
      const results = await Promise.allSettled(
        targets.map(async (plan) => {
          const updated = await api.updatePlan({
            id: plan.id,
            reviewBound: true,
            targetReviewNode: plan.targetReviewNode,
            expectedLockVersion: plan.lockVersion,
          });
          if (!updated.reviewBound) throw new Error('关联评审准出未生效，请刷新后重试');
        }),
      );
      // Keep only the plans that still need attention selected.
      const failed = results.flatMap((result, index) =>
        result.status === 'rejected' ? [{ plan: targets[index]!, reason: result.reason as unknown }] : []);
      setSelectedIds(new Set(failed.map(({ plan }) => String(plan.id))));
      await onRefresh();
      const linked = targets.length - failed.length;
      const [firstFailure] = failed;
      onToast?.(firstFailure
        ? `已关联 ${linked} 条，${failed.length} 条关联失败。「${firstFailure.plan.name}」：${errorText(firstFailure.reason, '关联评审准出失败')}`
        : `已将 ${linked} 条测试计划关联至对应阶段评审准出`);
    } catch (err) {
      onToast?.(errorText(err, '批量关联评审失败'));
    } finally {
      setBatchBusy(false);
    }
  };

  const handleCreatePlan = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canWrite) return;
    const trimmedName = formName.trim();
    if (!trimmedName) {
      setCreateError('请填写测试计划名称');
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    try {
      const resolvedProjName =
        projectOptions.find((p) => p.projectId === formProjectId)?.projectName ?? formProjectName.trim();
      const created = await api.createPlan({
        name: trimmedName,
        projectId: formProjectId || undefined,
        projectName: resolvedProjName || undefined,
        stage: formStage,
        testType: formType.trim() || 'functional',
        ownerUserId: formOwnerUserId,
        ownerName: formOwnerName.trim() || undefined,
        plannedStart: formPlannedStart || null,
        plannedEnd: formPlannedEnd || null,
        hwVersion: formHwVersion.trim() || undefined,
        fwVersion: formFwVersion.trim() || undefined,
        swVersion: formSwVersion.trim() || undefined,
        targetReviewNode: formTargetReview || undefined,
      });
      setFormName('');
      setFormOwnerUserId(null);
      setFormOwnerName('');
      setFormPlannedStart('');
      setFormPlannedEnd('');
      setFormHwVersion('');
      setFormFwVersion('');
      setFormSwVersion('');
      setFormTargetReview('');
      onCloseCreate();
      await onRefresh();
      const linkedTo = created.reviewBound ? `，已关联至「${created.reviewNodeName || created.targetReviewNode}」` : '';
      onToast?.(`已创建测试计划「${trimmedName}」${linkedTo}`);
    } catch (err) {
      setCreateError(errorText(err, '创建测试计划失败'));
    } finally {
      setCreateBusy(false);
    }
  };

  const rangeStart = filtered.length === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(filtered.length, offset + pagedPlans.length);

  return (
    <>
      <div className="rd-tm-flat-panel" data-test-plans-panel="true" onClick={handleDelegatedRowClick}>
        <CollectionView<TestPlanRecord>
          label="测试计划列表"
          manual
          items={pagedPlans}
          getItemId={(plan) => String(plan.id)}
          totalCount={filtered.length}
          columns={columns}
          modes={['list']}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: '测试计划.csv' }}
          searchable
          searchPlaceholder="搜索计划名称、项目或负责人…"
          search={search}
          onSearchChange={setSearch}
          filters={collectionFilters}
          filterValues={collectionFilterValues}
          onFilterValuesChange={handleFilterValuesChange}
          onClearAllFilters={resetFilters}
          actions={
            onIncludeArchivedChange ? (
              <label className="rd-tm-archived-toggle" data-toggle-show-archived="true">
                <Checkbox
                  aria-label="显示已归档"
                  checked={includeArchived}
                  onCheckedChange={(checked) => onIncludeArchivedChange(checked === true)}
                />
                <span>显示已归档</span>
              </label>
            ) : undefined
          }
          selectedIds={canWrite ? selectedIdList : undefined}
          onSelectedIdsChange={canWrite ? handleSelectedIdsChange : undefined}
          bulkActions={
            canWrite
              ? () => (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={batchBusy}
                    data-batch-bind-review="true"
                    onClick={() => void handleBatchBindReview()}
                  >
                    {batchBusy ? '关联中…' : '批量关联评审'}
                  </Button>
                )
              : undefined
          }
          loading={loading && plans.length === 0}
          loadingMessage="正在加载测试计划…"
          emptyTitle={
            hasFilters
              ? '当前筛选条件下暂无测试计划'
              : canWrite
                ? '暂无测试计划，点击右上角「+ 新建计划」创建'
                : '暂无测试计划'
          }
          footer={
            <div className="rd-tm-footer" data-ledger-footer="true">
              <span>
                {filtered.length === 0
                  ? '共 0 条'
                  : `显示第 ${rangeStart}–${rangeEnd} 条，共 ${filtered.length} 条`}
              </span>
              {pagination}
            </div>
          }
        />
      </div>

      <TestDrawer
        open={createOpen && canWrite}
        title="新建测试计划"
        subtitle="创建后可从用例库批量挑选用例进入执行台"
        drawerKey="create-plan"
        onClose={() => {
          setCreateError(null);
          onCloseCreate();
        }}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onCloseCreate}>
              取消
            </Button>
            <Button
              type="submit"
              form="rd-tm-create-plan-form"
              className="cs-btn--primary"
              disabled={createBusy}
              data-submit-create-plan="true"
            >
              {createBusy ? '创建中…' : '创建计划'}
            </Button>
          </>
        }
      >
        <form id="rd-tm-create-plan-form" onSubmit={(e) => void handleCreatePlan(e)} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {createError && <div className="rd-tm-error-box" role="alert">{createError}</div>}

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-plan-name">
              测试计划名称
            </label>
            <input
              id="tm-plan-name"
              className="rd-tm-input"
              type="text"
              required
              placeholder="例如：新品 DVT 综合验证计划"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
            />
          </div>

          <div className="rd-tm-field-grid-2">
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-plan-project">
                关联项目
              </label>
              {projectOptions.length > 0 ? (
                <RdSelect
                  id="tm-plan-project"
                  aria-label="关联项目"
                  value={formProjectId}
                  onValueChange={(nextVal) => {
                    setFormProjectId(nextVal);
                    setFormTargetReview('');
                    const matched = projectOptions.find((p) => p.projectId === nextVal);
                    setFormProjectName(matched?.projectName ?? '');
                  }}
                  options={[
                    { value: '', label: '未关联项目' },
                    ...projectOptions.map((p) => ({ value: p.projectId, label: p.projectName || p.projectId })),
                  ]}
                />
              ) : (
                <input
                  id="tm-plan-project"
                  className="rd-tm-input"
                  type="text"
                  placeholder="输入项目名称或编号"
                  value={formProjectName}
                  onChange={(e) => setFormProjectName(e.target.value)}
                />
              )}
            </div>

            <div className="rd-tm-field">
              <span className="rd-tm-field-label">研发阶段</span>
              <div className="rd-tm-choice-group" role="group" aria-label="选择研发阶段">
                {DEFAULT_STAGES.map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    className="rd-tm-choice-pill"
                    data-active={formStage === stage ? 'true' : undefined}
                    onClick={() => setFormStage(stage)}
                  >
                    {stage}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rd-tm-field-grid-2">
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-plan-type">
                测试类型
              </label>
              <RdSelect
                id="tm-plan-type"
                aria-label="测试类型"
                value={formType}
                onValueChange={setFormType}
                options={testTypeDict.choices(formType)}
              />
            </div>

            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-plan-owner">
                负责人
              </label>
              <TestOwnerPicker
                api={api}
                id="tm-plan-owner"
                ariaLabel="负责人"
                enabled={createOpen && canWrite}
                ownerUserId={formOwnerUserId}
                ownerName={formOwnerName}
                onChange={(next) => {
                  setFormOwnerUserId(next.ownerUserId);
                  setFormOwnerName(next.ownerName);
                }}
              />
            </div>
          </div>

          <div className="rd-tm-field-grid-2">
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-plan-start">
                计划开始日期
              </label>
              <input
                id="tm-plan-start"
                className="rd-tm-input"
                type="date"
                value={formPlannedStart}
                onChange={(e) => setFormPlannedStart(e.target.value)}
              />
            </div>

            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-plan-end">
                计划结束日期
              </label>
              <input
                id="tm-plan-end"
                className="rd-tm-input"
                type="date"
                value={formPlannedEnd}
                onChange={(e) => setFormPlannedEnd(e.target.value)}
              />
            </div>
          </div>

          <div className="rd-tm-field-grid-3">
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-plan-hw">
                硬件版本
              </label>
              <input
                id="tm-plan-hw"
                className="rd-tm-input"
                type="text"
                placeholder="如 HW-V1.0"
                value={formHwVersion}
                onChange={(e) => setFormHwVersion(e.target.value)}
              />
            </div>
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-plan-fw">
                固件版本
              </label>
              <input
                id="tm-plan-fw"
                className="rd-tm-input"
                type="text"
                placeholder="如 FW-2.0.0"
                value={formFwVersion}
                onChange={(e) => setFormFwVersion(e.target.value)}
              />
            </div>
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-plan-sw">
                软件版本
              </label>
              <input
                id="tm-plan-sw"
                className="rd-tm-input"
                type="text"
                placeholder="如 SW-3.1.0"
                value={formSwVersion}
                onChange={(e) => setFormSwVersion(e.target.value)}
              />
            </div>
          </div>

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-plan-review-node">
              目标评审准出节点
            </label>
            <RdSelect
              id="tm-plan-review-node"
              aria-label="目标评审准出节点"
              value={formTargetReview}
              disabled={reviewNodes.nodes.length === 0}
              onValueChange={setFormTargetReview}
              options={reviewNodeOptions(reviewNodes, formProjectId, formTargetReview)}
            />
          </div>
        </form>
      </TestDrawer>

      <TestPlanDetailDrawer
        open={Boolean(detailPlanId)}
        api={api}
        plan={detailPlanId ? plans.find((p) => String(p.id) === detailPlanId) ?? null : null}
        canWrite={canWrite}
        onClose={() => setDetailPlanId(null)}
        onPlanUpdated={async () => {
          await onRefresh();
        }}
        onToast={onToast}
      />
    </>
  );
}
