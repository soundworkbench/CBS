import React, { useCallback, useMemo, useState } from 'react';
import {
  Button,
  CollectionView,
  StatusPill,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { useListPage } from '../ui/useListPage';
import { TestFullReportPanel } from './TestFullReportPanel';
import {
  COVERAGE_STATUS_LABELS,
  RUN_RESULT_LABELS,
  type TestCoverageReportResponse,
  type TestCoverageRtmItem,
  type TestMgmtApiClient,
  type TestPlanRecord,
  TEST_COVERAGE_STATUSES,
} from './testMgmtApi';

export interface TestCoverageReportTabProps {
  api?: TestMgmtApiClient;
  plans?: TestPlanRecord[];
  showFullReport?: boolean;
  report: TestCoverageReportResponse | null;
  loading: boolean;
  canWrite: boolean;
  onFillMissingCase: (reqCode: string) => void;
  onTraceRequirement: (item: TestCoverageRtmItem) => void;
  onToast?: (msg: string) => void;
}

export function TestCoverageReportTab({
  api,
  plans = [],
  showFullReport = false,
  report,
  loading,
  canWrite,
  onFillMissingCase,
  onTraceRequirement,
  onToast,
}: TestCoverageReportTabProps) {
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);

  const kpis = report?.kpis ?? {
    activePlans: 0,
    totalPlans: 0,
    completedPlans: 0,
    overallPassRate: 0,
    passedRuns: 0,
    totalRuns: 0,
    reqCoverageRate: 0,
    linkedRequirementsCount: 0,
    coveredRequirements: 0,
    totalRequirements: 0,
    openIssuesFromTests: 0,
  };
  const linkedRate = kpis.totalRequirements ? 100 * kpis.linkedRequirementsCount / kpis.totalRequirements : 0;
  const rtmItems = report?.rtm ?? [];

  const projectOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of rtmItems) {
      const key = item.projectId || item.projectName;
      if (key && !map.has(key)) map.set(key, item.projectName || item.projectId);
    }
    return Array.from(map.entries()).map(([value, label]) => ({
      value,
      label,
      count: rtmItems.filter((item) => (item.projectId || item.projectName) === value).length,
    }));
  }, [rtmItems]);

  const filteredRtm = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rtmItems.filter((item) => {
      if (projectFilter.length && !projectFilter.includes(item.projectId || item.projectName)) return false;
      if (statusFilter.length && !statusFilter.includes(item.coverageStatus)) return false;
      if (q) {
        const hay = `${item.reqCode} ${item.title} ${item.projectName} ${item.linkedIssues.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rtmItems, projectFilter, statusFilter, search]);

  const filterKey = JSON.stringify({ search, projectFilter, statusFilter });
  const { rows: pagedRtm, offset, pagination } = useListPage(filteredRtm, '需求追踪矩阵分页', filterKey, 20);
  const hasFilters = Boolean(search.trim() || projectFilter.length || statusFilter.length);

  const rangeStart = filteredRtm.length === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(filteredRtm.length, offset + pagedRtm.length);

  const collectionFilters = useMemo<CollectionFilterDef<TestCoverageRtmItem>[]>(() => {
    const defs: CollectionFilterDef<TestCoverageRtmItem>[] = [];
    if (projectOptions.length > 0) {
      defs.push({
        key: 'project',
        label: '关联项目',
        pinned: true,
        options: projectOptions,
      });
    }
    defs.push({
      key: 'coverageStatus',
      label: '覆盖状态',
      pinned: true,
      options: TEST_COVERAGE_STATUSES.map((s) => ({
        value: s,
        label: COVERAGE_STATUS_LABELS[s].label,
        count: rtmItems.filter((item) => item.coverageStatus === s).length,
      })),
    });
    return defs;
  }, [projectOptions, rtmItems]);

  const collectionFilterValues: CollectionFilterValues = {
    ...(projectFilter.length ? { project: projectFilter } : {}),
    ...(statusFilter.length ? { coverageStatus: statusFilter } : {}),
  };

  const handleFilterValuesChange = useCallback((next: CollectionFilterValues) => {
    setProjectFilter([...(next.project ?? [])]);
    setStatusFilter([...(next.coverageStatus ?? [])]);
  }, []);

  const columns = useMemo<readonly CollectionColumnOption<TestCoverageRtmItem>[]>(
    () => [
      {
        key: 'reqCode',
        label: '需求编号',
        width: 120,
        minWidth: 104,
        filter: 'text',
        filterValueGetter: (item) => item.reqCode,
        render: (item) => (
          <span className="rd-col-nowrap rd-tm-mono" data-rtm-row={item.reqCode}>
            {item.reqCode}
          </span>
        ),
      },
      {
        key: 'title',
        label: '需求名称',
        primary: true,
        locked: true,
        pinned: 'left',
        minWidth: 220,
        filter: 'text',
        filterValueGetter: (item) => item.title,
        render: (item) => (
          <div className="rd-tm-cell-title rd-cell-clamp-2" title={item.title}>
            {item.title}
          </div>
        ),
      },
      {
        key: 'projectName',
        label: '所属项目',
        width: 148,
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (item) => formatProjectDisplayName(undefined, item.projectName),
        render: (item) => (
          <span className="rd-col-nowrap">{formatProjectDisplayName(undefined, item.projectName)}</span>
        ),
      },
      {
        key: 'linkedCaseCount',
        label: '关联用例',
        width: 92,
        minWidth: 84,
        filter: 'number',
        filterValueGetter: (item) => item.linkedCaseCount,
        render: (item) => <span className="rd-tm-mono">{item.linkedCaseCount} 条</span>,
      },
      {
        key: 'latestResult',
        label: '最新执行',
        width: 96,
        minWidth: 88,
        filter: 'text',
        filterValueGetter: (item) => RUN_RESULT_LABELS[item.latestResult].label,
        render: (item) => {
          const latestMeta = RUN_RESULT_LABELS[item.latestResult];
          return <StatusPill tone={latestMeta.tone}>{latestMeta.label}</StatusPill>;
        },
      },
      {
        key: 'linkedIssues',
        label: '关联问题',
        width: 132,
        minWidth: 112,
        filter: 'text',
        filterValueGetter: (item) => item.linkedIssues.join(', '),
        render: (item) =>
          item.linkedIssues.length > 0 ? (
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {item.linkedIssues.map((code) => (
                <StatusPill key={code} tone="danger">
                  {code}
                </StatusPill>
              ))}
            </div>
          ) : (
            <span className="rd-tm-cell-sub">无</span>
          ),
      },
      {
        key: 'coverageStatus',
        label: '覆盖状态',
        width: 96,
        minWidth: 88,
        filter: 'text',
        filterValueGetter: (item) => COVERAGE_STATUS_LABELS[item.coverageStatus].label,
        render: (item) => {
          const covMeta = COVERAGE_STATUS_LABELS[item.coverageStatus];
          return <StatusPill tone={covMeta.tone}>{covMeta.label}</StatusPill>;
        },
      },
      {
        key: 'actions',
        label: '操作',
        width: 108,
        minWidth: 96,
        render: (item) =>
          item.coverageStatus === 'uncovered' ? (
            canWrite ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-fill-req-case={item.reqCode}
                onClick={() => onFillMissingCase(item.reqCode)}
              >
                补用例
              </Button>
            ) : (
              <span className="rd-tm-cell-sub">—</span>
            )
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-trace-req={item.reqCode}
              onClick={() => onTraceRequirement(item)}
            >
              查看追溯
            </Button>
          ),
      },
    ],
    [canWrite, onFillMissingCase, onTraceRequirement],
  );

  if (showFullReport && api) {
    return <TestFullReportPanel api={api} plans={plans} onToast={onToast} />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-test-report-panel="true">
      {/* Top 4 Equal-Width 1px Bordered KPI Cards (Zero Left Color Bars) */}
      <div className="rd-tm-kpi-grid" data-test-kpi-grid="true">
        <div className="rd-tm-card rd-tm-kpi-card" data-kpi-card="active-plans">
          <div className="rd-tm-kpi-label">活跃测试计划</div>
          <div className="rd-tm-kpi-value" data-tone="brand">
            {kpis.activePlans}
          </div>
          <div className="rd-tm-kpi-sub">
            共 {kpis.totalPlans} 项计划 · {kpis.completedPlans} 项已完成
          </div>
        </div>

        <div className="rd-tm-card rd-tm-kpi-card" data-kpi-card="pass-rate">
          <div className="rd-tm-kpi-label">整体通过率</div>
          <div className="rd-tm-kpi-value" data-tone={kpis.overallPassRate >= 80 ? 'ok' : undefined}>
            {kpis.overallPassRate.toFixed(1)}%
          </div>
          <div className="rd-tm-kpi-sub">
            已通过 {kpis.passedRuns} / 总计 {kpis.totalRuns} 条执行实例
          </div>
        </div>

        <div className="rd-tm-card rd-tm-kpi-card" data-kpi-card="req-coverage">
          <div className="rd-tm-kpi-label">需求测试覆盖率</div>
          <div className="rd-tm-kpi-value">
            {kpis.reqCoverageRate.toFixed(1)}%
          </div>
          <div className="rd-tm-kpi-sub">
            已通过覆盖 {kpis.coveredRequirements} / {kpis.totalRequirements} 项需求
          </div>
          <div className="rd-tm-kpi-sub">
            <span>{kpis.linkedRequirementsCount} / {kpis.totalRequirements} 项需求已关联用例</span>
            {' · 关联率 '}<span>{linkedRate.toFixed(1)}%</span>
          </div>
        </div>

        <div className="rd-tm-card rd-tm-kpi-card" data-kpi-card="open-issues">
          <div className="rd-tm-kpi-label">测试转出待闭环问题</div>
          <div className="rd-tm-kpi-value" data-tone={kpis.openIssuesFromTests > 0 ? 'danger' : undefined}>
            {kpis.openIssuesFromTests}
          </div>
          <div className="rd-tm-kpi-sub">全部自动同步至「开发 → 问题」</div>
        </div>
      </div>

      {/* Requirement Traceability Matrix (RTM) */}
      <div className="rd-tm-flat-panel" data-rtm-card="true">
        <div className="rd-tm-rtm-head-title">需求追踪矩阵（RTM）</div>
        <CollectionView<TestCoverageRtmItem>
          label="需求追踪矩阵表"
          manual
          items={pagedRtm}
          getItemId={(item) => String(item.reqId || item.reqCode)}
          totalCount={filteredRtm.length}
          columns={columns}
          modes={['list']}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: '需求追踪矩阵.csv' }}
          searchable
          searchPlaceholder="搜索需求编号、名称或项目…"
          search={search}
          onSearchChange={setSearch}
          filters={collectionFilters}
          filterValues={collectionFilterValues}
          onFilterValuesChange={handleFilterValuesChange}
          onClearAllFilters={() => {
            setSearch('');
            setProjectFilter([]);
            setStatusFilter([]);
          }}
          loading={loading && !report}
          loadingMessage="正在加载测试覆盖与需求追踪矩阵…"
          emptyTitle={
            hasFilters ? '当前筛选条件下无匹配的需求追踪记录' : '暂无需求测试覆盖数据'
          }
          footer={
            <div className="rd-tm-footer" data-ledger-footer="true">
              <span>
                {filteredRtm.length === 0
                  ? '共 0 条'
                  : `显示第 ${rangeStart}–${rangeEnd} 条，共 ${filteredRtm.length} 条`}
              </span>
              {pagination}
            </div>
          }
        />
      </div>
    </div>
  );
}
