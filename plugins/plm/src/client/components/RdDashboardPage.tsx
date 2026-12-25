import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  CollectionView,
  Skeleton,
  StatusPill,
  WorkbenchPageHeader,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import type {
  RdDashboardOverviewData,
  RdDashboardPlanProject,
  RdDashboardResponse,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { requestAction } from '../api/workbenchApi';

type TopStayIssue = RdDashboardOverviewData['issues']['topStays'][number];

const LIST_ONLY_MODES: readonly ['list'] = ['list'];
const LOWEST_EXPORTABLE = { fileName: '计划完成率最低项目.csv' } as const;
const WARNINGS_EXPORTABLE = { fileName: '预警项目清单.csv' } as const;
const ISSUES_EXPORTABLE = { fileName: '超阈值滞留问题排行.csv' } as const;
const getPlanProjectId = (item: RdDashboardPlanProject) => item.projectId;
const getTopStayId = (item: TopStayIssue) => `${item.projectId}:${item.issueCode}`;

type WarningFilter = 'all' | 'level1' | 'level2' | 'level3';
type ProjectScope = 'all' | 'company';
type OverviewQuery = { module: 'overview'; productLine?: string; projectScope: ProjectScope };
type OverviewResponse = RdDashboardResponse & {
  totalProjectCount?: number;
  visibleProjectCount?: number;
  overview: RdDashboardOverviewData & {
    projects: RdDashboardOverviewData['keyProjects'] & {
      projectScope: ProjectScope;
      allCount: number;
      companyCount: number;
      departmentCount: number;
    };
  };
};

async function fetchOverview(params: OverviewQuery) {
  return (await requestAction<OverviewResponse>({ action: 'ipdRdDashboard', params })).data;
}

export interface RdDashboardPageProps {
  onOpenProject?: (projectId: string) => void;
  initialData?: OverviewResponse;
  onFetchDashboard?: (params: OverviewQuery) => Promise<OverviewResponse>;
}

const SECTION_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  paddingTop: 12,
  borderTop: '1px solid var(--border)',
};

const FIRST_SECTION_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

const KPI_GRID_STYLE: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
  gap: 10,
};

const KPI_ITEM_STYLE: React.CSSProperties = {
  background: 'var(--muted)',
  border: '1px solid var(--border)',
  borderRadius: 6,
  padding: '10px 12px',
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
};

const NUM_CELL_STYLE: React.CSSProperties = {
  textAlign: 'right',
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
};

const SECTION_TITLE_STYLE: React.CSSProperties = {
  margin: 0,
  fontSize: 'var(--sw-text-card-title)',
  fontWeight: 600,
  color: 'var(--foreground)',
};

const TAB_BAR_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 6,
};

const CARD_HEADER_STYLE: React.CSSProperties = { ...TAB_BAR_STYLE, justifyContent: 'space-between' };
const HINT_STYLE: React.CSSProperties = { ...NUM_CELL_STYLE, fontSize: 12, color: 'var(--muted-foreground)' };

const WARNING_META: Record<
  Exclude<RdDashboardPlanProject['warningLevel'], 'none'>,
  { label: string; tone: 'danger' | 'warn' | 'info' }
> = {
  level1: { label: '一级预警', tone: 'danger' },
  level2: { label: '二级预警', tone: 'warn' },
  level3: { label: '三级预警', tone: 'info' },
};

const ISSUE_STATUS_LABELS: Record<string, string> = {
  open: '待处理',
  in_progress: '处理中',
  resolved: '待验证',
  closed: '已闭环',
};

function fmtRate(rate: number | null | undefined): string {
  return rate === null || rate === undefined ? '—' : `${rate.toFixed(1)}%`;
}

function tabButtonStyle(active: boolean): React.CSSProperties {
  return {
    padding: '5px 10px',
    borderRadius: 6,
    border: active ? '1px solid var(--primary)' : '1px solid var(--border)',
    background: active ? 'var(--primary)' : 'var(--card)',
    color: active ? 'var(--primary-foreground)' : 'var(--foreground)',
    fontSize: 12.5,
    fontWeight: active ? 600 : 500,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontVariantNumeric: 'tabular-nums',
  };
}

export function RdDashboardPage({
  onOpenProject,
  initialData,
  onFetchDashboard = fetchOverview,
}: RdDashboardPageProps) {
  const [selectedLine, setSelectedLine] = useState<string>('');
  const [projectScope, setProjectScope] = useState<ProjectScope>(initialData?.overview.projects.projectScope ?? 'all');
  const [warningFilter, setWarningFilter] = useState<WarningFilter>('all');
  const [data, setData] = useState<OverviewResponse | null>(initialData ?? null);
  const [loading, setLoading] = useState(!initialData);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const reqSeqRef = useRef(0);

  const loadData = useCallback(
    async (productLine: string, scope: ProjectScope) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await onFetchDashboard({
          module: 'overview',
          projectScope: scope,
          ...(productLine ? { productLine } : {}),
        });
        if (seq === reqSeqRef.current) setData(res);
      } catch (err) {
        if (seq === reqSeqRef.current) setErrorMsg(errorText(err, '加载研发看板失败'));
      } finally {
        if (seq === reqSeqRef.current) setLoading(false);
      }
    },
    [onFetchDashboard],
  );

  useEffect(() => {
    if (!initialData) void loadData('', 'all');
  }, [initialData, loadData]);

  const handleSelectLine = (code: string) => {
    if (code === selectedLine) return;
    setSelectedLine(code);
    void loadData(code, projectScope);
  };

  const handleSelectScope = (scope: ProjectScope) => {
    if (scope === projectScope) return;
    setProjectScope(scope);
    void loadData(selectedLine, scope);
  };

  const productLines = data?.productLines ?? [];
  const overview = data?.overview;
  const totalProjectCount = data?.totalProjectCount
    ?? (selectedLine ? undefined : overview?.projects.allCount)
    ?? data?.visibleProjectCount
    ?? productLines.reduce((sum, line) => sum + line.projectCount, 0);
  const thresholds = data?.thresholds;
  const filteredWarnings = useMemo(() => {
    const list = overview?.warnings.projects ?? [];
    if (warningFilter === 'all') return list;
    return list.filter((item) => item.warningLevel === warningFilter);
  }, [overview?.warnings.projects, warningFilter]);

  const ruleHint = thresholds?.planRateOnlyInProgress === false
    ? '统计口径：全部项目'
    : '统计口径：仅统计进行中项目';

  const handleOpenProjectId = useMemo(
    () => (onOpenProject ? (id: string | null) => { if (id) onOpenProject(id); } : undefined),
    [onOpenProject],
  );

  const lowestProjectColumns = useMemo<readonly CollectionColumnOption<RdDashboardPlanProject>[]>(
    () => [
      {
        key: 'projectName',
        label: '项目名称',
        primary: true,
        minWidth: 160,
        filter: 'text',
        filterValueGetter: (item) => item.projectName || item.projectId,
        render: (item) => item.projectName || item.projectId,
      },
      {
        key: 'productLine',
        label: '产品线',
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (item) => item.productLine || '',
        render: (item) => item.productLine || '—',
      },
      {
        key: 'projectGradeLabel',
        label: '项目等级',
        width: 100,
        minWidth: 88,
        filter: 'text',
        filterValueGetter: (item) => item.projectGradeLabel,
        render: (item) => item.projectGradeLabel,
      },
      {
        key: 'rate',
        label: '计划完成率',
        align: 'right',
        minWidth: 130,
        filter: 'number',
        filterValueGetter: (item) => item.rate,
        render: (item) => (
          <div style={NUM_CELL_STYLE}>
            <span>{fmtRate(item.rate)}</span>
            {(item.changeCount ?? 0) > 0 && (
              <span
                data-plan-rate-discount={item.projectId}
                style={{ display: 'block', fontSize: 11, color: 'var(--muted-foreground)' }}
              >
                {item.baseRate != null ? `${fmtRate(item.baseRate)} ` : ''}×{item.changeFactor ?? 0.9}^{item.changeCount}（变更 {item.changeCount} 次）
              </span>
            )}
          </div>
        ),
      },
      {
        key: 'mainDelayedReview',
        label: '主拖期评审节点',
        minWidth: 160,
        filter: 'text',
        filterValueGetter: (item) =>
          item.mainDelayedReview
            ? `${item.mainDelayedReview.label}（逾期 ${item.mainDelayedReview.overdueDays} 天）`
            : '无',
        render: (item) =>
          item.mainDelayedReview
            ? `${item.mainDelayedReview.label}（逾期 ${item.mainDelayedReview.overdueDays} 天）`
            : '无',
      },
    ],
    [],
  );

  const warningProjectColumns = useMemo<readonly CollectionColumnOption<RdDashboardPlanProject>[]>(
    () => [
      {
        key: 'projectName',
        label: '项目',
        primary: true,
        minWidth: 150,
        filter: 'text',
        filterValueGetter: (item) => item.projectName || item.projectId,
        render: (item) => (
          <span data-warning-project={item.projectId}>{item.projectName || item.projectId}</span>
        ),
      },
      {
        key: 'productLine',
        label: '产品线',
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (item) => item.productLine || '',
        render: (item) => item.productLine || '—',
      },
      {
        key: 'projectGradeLabel',
        label: '项目等级',
        width: 96,
        minWidth: 84,
        filter: 'text',
        filterValueGetter: (item) => item.projectGradeLabel,
        render: (item) => item.projectGradeLabel,
      },
      {
        key: 'rate',
        label: '计划完成率',
        align: 'right',
        minWidth: 120,
        filter: 'number',
        filterValueGetter: (item) => item.rate,
        render: (item) => (
          <div style={NUM_CELL_STYLE}>
            <span>{fmtRate(item.rate)}</span>
            {(item.changeCount ?? 0) > 0 && (
              <span
                data-warning-rate-discount={item.projectId}
                style={{ display: 'block', fontSize: 11, color: 'var(--muted-foreground)' }}
              >
                {item.baseRate != null ? `${fmtRate(item.baseRate)} ` : ''}×{item.changeFactor ?? 0.9}^{item.changeCount}（变更 {item.changeCount} 次）
              </span>
            )}
          </div>
        ),
      },
      {
        key: 'warningLevel',
        label: '预警等级',
        width: 104,
        minWidth: 92,
        filter: 'text',
        filterValueGetter: (item) => (item.warningLevel !== 'none' ? WARNING_META[item.warningLevel].label : ''),
        render: (item) => {
          const meta = item.warningLevel !== 'none' ? WARNING_META[item.warningLevel] : null;
          return meta ? <StatusPill tone={meta.tone}>{meta.label}</StatusPill> : '—';
        },
      },
      {
        key: 'currentReview',
        label: '当前评审',
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (item) => item.currentReview || '',
        render: (item) => item.currentReview || '—',
      },
      {
        key: 'overdueDays',
        label: '逾期天数',
        align: 'right',
        width: 92,
        minWidth: 80,
        filter: 'number',
        filterValueGetter: (item) => item.overdueDays,
        render: (item) => <span style={NUM_CELL_STYLE}>{item.overdueDays}</span>,
      },
      {
        key: 'projectManager',
        label: '项目经理',
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (item) => item.projectManager || '',
        render: (item) => item.projectManager || '—',
      },
    ],
    [],
  );

  const criticalLimit = thresholds?.criticalIssueStayDays ?? 3;
  const majorLimit = thresholds?.majorIssueStayDays ?? 7;

  const topStayColumns = useMemo<readonly CollectionColumnOption<TopStayIssue>[]>(
    () => [
      {
        key: 'issueCode',
        label: '问题编号',
        primary: true,
        minWidth: 130,
        filter: 'text',
        filterValueGetter: (item) => item.issueCode,
        render: (item) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{item.issueCode}</span>,
      },
      {
        key: 'projectId',
        label: '所属项目',
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (item) => item.projectId,
        render: (item) => item.projectId,
      },
      {
        key: 'severity',
        label: '严重度',
        width: 88,
        minWidth: 78,
        filter: 'text',
        filterValueGetter: (item) => item.severity,
        render: (item) => (
          <StatusPill tone={item.severity === 'S0' ? 'danger' : 'warn'}>{item.severity}</StatusPill>
        ),
      },
      {
        key: 'status',
        label: '当前状态',
        width: 100,
        minWidth: 88,
        filter: 'text',
        filterValueGetter: (item) => ISSUE_STATUS_LABELS[item.status] ?? item.status,
        render: (item) => ISSUE_STATUS_LABELS[item.status] ?? item.status,
      },
      {
        key: 'stayDays',
        label: '停留天数',
        align: 'right',
        width: 96,
        minWidth: 84,
        filter: 'number',
        filterValueGetter: (item) => item.stayDays,
        render: (item) => <span style={NUM_CELL_STYLE}>{item.stayDays}</span>,
      },
      {
        key: 'escalation',
        label: '升级预警',
        minWidth: 126,
        filter: 'text',
        filterValueGetter: (item) => `超阈值 ≥${item.severity === 'S0' ? criticalLimit : majorLimit}天`,
        render: (item) => {
          const limit = item.severity === 'S0' ? criticalLimit : majorLimit;
          return <StatusPill tone="danger">超阈值 ≥{limit}天</StatusPill>;
        },
      },
    ],
    [criticalLimit, majorLimit],
  );

  return (
    <section className="sw-page rd-ipd-page" data-testid="rd-dashboard-page">
      <WorkbenchPageHeader
        title="研发看板"
        actions={data?.asOf ? <span style={HINT_STYLE}>截至 {data.asOf}</span> : null}
      />

      <div
        role="tablist"
        aria-label="产品线切换"
        data-testid="rd-dashboard-line-switcher"
        style={TAB_BAR_STYLE}
      >
        <button
          type="button"
          role="tab"
          aria-selected={selectedLine === ''}
          data-line-code=""
          style={tabButtonStyle(selectedLine === '')}
          onClick={() => handleSelectLine('')}
        >
          <span>总览</span>
          <span>{totalProjectCount}</span>
        </button>
        {productLines.map((line) => (
          <button
            key={line.code}
            type="button"
            role="tab"
            aria-selected={selectedLine === line.code}
            data-line-code={line.code}
            style={tabButtonStyle(selectedLine === line.code)}
            onClick={() => handleSelectLine(line.code)}
          >
            <span>{line.label}</span>
            <span>{line.projectCount}</span>
          </button>
        ))}
      </div>

      {errorMsg ? (
        <Alert variant="destructive" onRetry={() => void loadData(selectedLine, projectScope)}>
          {errorMsg}
        </Alert>
      ) : null}

      {loading ? (
        <div aria-busy="true" aria-label="正在加载研发看板" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      ) : overview && !errorMsg ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* 1. 项目概况 */}
          <div style={FIRST_SECTION_STYLE} data-testid="rd-dashboard-key-projects">
            <div style={CARD_HEADER_STYLE}>
              <h2 style={SECTION_TITLE_STYLE}>项目概况</h2>
              <div role="group" aria-label="项目范围" style={TAB_BAR_STYLE}>
                <span style={HINT_STYLE}>
                  公司级 {overview.projects.companyCount} · 部门级 {overview.projects.departmentCount}
                </span>
                {(['all', 'company'] as const).map(scope => (
                  <button key={scope} type="button" aria-pressed={projectScope === scope}
                    style={tabButtonStyle(projectScope === scope)} onClick={() => handleSelectScope(scope)}>
                    {scope === 'all' ? '全部' : '仅公司级'}
                  </button>
                ))}
              </div>
            </div>
            <div style={KPI_GRID_STYLE}>
              {[
                { label: '项目总数', value: overview.projects.total },
                { label: '进行中', value: overview.projects.inProgress },
                { label: '维护中', value: overview.projects.maintenance },
                { label: '已暂停', value: overview.projects.paused },
                { label: '已结项', value: overview.projects.closed },
              ].map((kpi) => (
                <div key={kpi.label} style={KPI_ITEM_STYLE}>
                  <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{kpi.label}</span>
                  <strong style={{ ...NUM_CELL_STYLE, fontSize: 20 }}>{kpi.value}</strong>
                </div>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 8 }}>
              {overview.projects.stages.map((stage) => (
                <div
                  key={stage.key}
                  data-stage-key={stage.key}
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '8px 10px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 12.5,
                  }}
                >
                  <span style={{ color: 'var(--muted-foreground)' }}>{stage.label}</span>
                  <strong style={NUM_CELL_STYLE}>{stage.count}</strong>
                </div>
              ))}
            </div>
          </div>

          {/* 2. 计划完成率 */}
          <div style={SECTION_STYLE} data-testid="rd-dashboard-plan-completion">
            <div style={CARD_HEADER_STYLE}>
              <h2 style={SECTION_TITLE_STYLE}>计划完成率</h2>
              <span data-testid="rd-dashboard-rule-hint" style={HINT_STYLE}>{ruleHint}</span>
            </div>
            <div style={KPI_GRID_STYLE}>
              {[
                { label: '整体平均', value: fmtRate(overview.planCompletion.overallAvgRate) },
                { label: '公司级平均', value: fmtRate(overview.planCompletion.companyGradeAvgRate) },
                { label: '部门级平均', value: fmtRate(overview.planCompletion.departmentGradeAvgRate) },
              ].map((kpi) => (
                <div key={kpi.label} style={KPI_ITEM_STYLE}>
                  <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{kpi.label}</span>
                  <strong style={{ ...NUM_CELL_STYLE, fontSize: 20 }}>{kpi.value}</strong>
                </div>
              ))}
            </div>
            <CollectionView<RdDashboardPlanProject>
              label="计划完成率最低项目"
              manual
              items={overview.planCompletion.lowestProjects}
              getItemId={getPlanProjectId}
              totalCount={overview.planCompletion.lowestProjects.length}
              columns={lowestProjectColumns}
              modes={LIST_ONLY_MODES}
              defaultDisplayMode="list"
              tableEngine="grid"
              density="compact"
              exportable={LOWEST_EXPORTABLE}
              onActiveIdChange={handleOpenProjectId}
              emptyTitle="暂无符合口径的计划完成率记录"
            />
          </div>

          {/* 3. 预警项目 */}
          <div style={SECTION_STYLE} data-testid="rd-dashboard-warnings">
            <div style={CARD_HEADER_STYLE}>
              <h2 style={SECTION_TITLE_STYLE}>预警项目</h2>
              <div role="tablist" aria-label="预警等级筛选" style={TAB_BAR_STYLE}>
                {(
                  [
                    { key: 'all', label: '全部预警', count: overview.warnings.projects.length },
                    { key: 'level1', label: '一级 (<70%)', count: overview.warnings.level1 },
                    { key: 'level2', label: '二级 (70%–80%)', count: overview.warnings.level2 },
                    { key: 'level3', label: '三级 (80%–90%)', count: overview.warnings.level3 },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={warningFilter === item.key}
                    data-warning-filter={item.key}
                    style={tabButtonStyle(warningFilter === item.key)}
                    onClick={() => setWarningFilter(item.key)}
                  >
                    <span>{item.label}</span>
                    <span>{item.count}</span>
                  </button>
                ))}
              </div>
            </div>
            <CollectionView<RdDashboardPlanProject>
              label="预警项目清单"
              manual
              items={filteredWarnings}
              getItemId={getPlanProjectId}
              totalCount={filteredWarnings.length}
              columns={warningProjectColumns}
              modes={LIST_ONLY_MODES}
              defaultDisplayMode="list"
              tableEngine="grid"
              density="compact"
              exportable={WARNINGS_EXPORTABLE}
              onActiveIdChange={handleOpenProjectId}
              emptyTitle="当前筛选下暂无预警项目"
            />
          </div>

          {/* 4. 问题关闭率与滞留排行 */}
          <div style={SECTION_STYLE} data-testid="rd-dashboard-issues">
            <h2 style={SECTION_TITLE_STYLE}>问题关闭率与滞留排行</h2>
            <div style={KPI_GRID_STYLE}>
              {[
                { label: '总关闭率', value: fmtRate(overview.issues.closureRate) },
                { label: '致命严重关闭率', value: fmtRate(overview.issues.criticalMajor.closureRate) },
                { label: '未闭环总数', value: String(overview.issues.open) },
                { label: '致命严重未闭环', value: String(overview.issues.criticalMajor.open) },
              ].map((kpi) => (
                <div key={kpi.label} style={KPI_ITEM_STYLE}>
                  <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{kpi.label}</span>
                  <strong style={{ ...NUM_CELL_STYLE, fontSize: 20 }}>{kpi.value}</strong>
                </div>
              ))}
            </div>
            <CollectionView<TopStayIssue>
              label="超阈值滞留问题排行"
              manual
              items={overview.issues.topStays}
              getItemId={getTopStayId}
              totalCount={overview.issues.topStays.length}
              columns={topStayColumns}
              modes={LIST_ONLY_MODES}
              defaultDisplayMode="list"
              tableEngine="grid"
              density="compact"
              exportable={ISSUES_EXPORTABLE}
              emptyTitle="暂无超阈值滞留的致命或严重问题"
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}
