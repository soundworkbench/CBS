import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  CollectionView,
  Skeleton,
  StatusPill,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import type {
  RdDashboardDistributionItem,
  RdDashboardResponse,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { fetchRdDashboard } from '../ipd-ops/ipdOpsApi';
import { CapacityOverviewBoard, TestingOverviewBoard, TimesheetsOverviewBoard } from './RdSubmoduleOpsBoards';

export type RdSubmoduleBoardKind = 'issues' | 'reviews' | 'risks' | 'tasks' | 'testing' | 'capacity' | 'timesheets';

export interface RdSubmoduleOverviewBoardProps {
  module: RdSubmoduleBoardKind;
  productLine?: string;
  initialData?: RdDashboardResponse;
  onFetchDashboard?: (params: {
    module: RdSubmoduleBoardKind;
    productLine?: string;
  }) => Promise<RdDashboardResponse>;
}

type IssueStayRow = NonNullable<RdDashboardResponse['issues']>['stayRanking'][number];
type ReviewSignoffRow = NonNullable<RdDashboardResponse['reviews']>['signoffs'][number];
type ReviewGateRow = NonNullable<RdDashboardResponse['reviews']>['upcomingGates'][number];
type HighRiskRow = NonNullable<RdDashboardResponse['risks']>['highRisks'][number];
type RiskStageGroupRow = NonNullable<RdDashboardResponse['risks']>['byLevelAndStage'][number];
type CriticalTaskRow = NonNullable<RdDashboardResponse['tasks']>['overdue'][number];

const LIST_ONLY_MODES: readonly ['list'] = ['list'];

const SECTION_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
};
const KPI_GRID_STYLE: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
  gap: 8,
};
const KPI_TILE_STYLE: React.CSSProperties = {
  background: 'var(--muted)',
  border: '1px solid var(--border)',
  borderRadius: 6,
  padding: '8px 10px',
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
};
const SPLIT_GRID_STYLE: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
  gap: 12,
};
const NUM_STYLE: React.CSSProperties = {
  textAlign: 'right',
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
};
const TITLE_STYLE: React.CSSProperties = {
  margin: 0,
  fontSize: 'var(--sw-text-card-title)',
  fontWeight: 600,
  color: 'var(--foreground)',
};
const RISK_LEVEL_LABELS: Record<string, string> = { high: '高风险', medium: '中风险', low: '低风险' };
const ISSUE_STATUS_LABELS: Record<string, string> = {
  open: '待处理',
  in_progress: '处理中',
  resolved: '待验证',
  closed: '已闭环',
};

function fmtPct(value: number | undefined): string {
  return value === undefined ? '—' : `${value.toFixed(1)}%`;
}

const getDistRowId = (row: RdDashboardDistributionItem) => row.group;
const getIssueStayId = (row: IssueStayRow) => `${row.projectId}:${row.issueCode}`;
const getReviewSignoffId = (row: ReviewSignoffRow) => `${row.projectId}:${row.nodeKey}:${row.roundNo}`;
const getReviewGateId = (row: ReviewGateRow) => `${row.projectId}:${row.nodeKey}`;
const getHighRiskId = (row: HighRiskRow) => `${row.projectId}:${row.riskCode}`;
const getRiskStageGroupId = (row: RiskStageGroupRow) => row.level;
const getCriticalTaskId = (row: CriticalTaskRow) => `${row.projectId}:${row.taskCode}`;

function KpiStrip({ items }: { items: Array<{ label: string; value: string | number }> }) {
  return (
    <div style={KPI_GRID_STYLE}>
      {items.map((item) => (
        <div key={item.label} style={KPI_TILE_STYLE}>
          <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{item.label}</span>
          <strong style={{ fontSize: 18, fontVariantNumeric: 'tabular-nums' }}>{item.value}</strong>
        </div>
      ))}
    </div>
  );
}

function DistributionTable({
  title,
  colLabel,
  rows,
}: {
  title: string;
  colLabel: string;
  rows: RdDashboardDistributionItem[];
}) {
  const columns = useMemo<readonly CollectionColumnOption<RdDashboardDistributionItem>[]>(
    () => [
      {
        key: 'group',
        label: colLabel,
        primary: true,
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (row) => row.group,
        render: (row) => row.group,
      },
      {
        key: 'count',
        label: '数量',
        align: 'right',
        width: 90,
        minWidth: 78,
        filter: 'number',
        filterValueGetter: (row) => row.count,
        render: (row) => <span style={NUM_STYLE}>{row.count}</span>,
      },
    ],
    [colLabel],
  );

  return (
    <div style={SECTION_STYLE}>
      <h3 style={TITLE_STYLE}>{title}</h3>
      <CollectionView<RdDashboardDistributionItem>
        label={title}
        manual
        items={rows}
        getItemId={getDistRowId}
        totalCount={rows.length}
        columns={columns}
        modes={LIST_ONLY_MODES}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        exportable={{ fileName: `${title}.csv` }}
        emptyTitle="暂无数据"
      />
    </div>
  );
}

export function RdSubmoduleOverviewBoard({
  module,
  productLine,
  initialData,
  onFetchDashboard = fetchRdDashboard,
}: RdSubmoduleOverviewBoardProps) {
  const [data, setData] = useState<RdDashboardResponse | null>(initialData ?? null);
  const [loading, setLoading] = useState(!initialData);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const seqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await onFetchDashboard({
        module,
        ...(productLine ? { productLine } : {}),
      });
      if (seq === seqRef.current) setData(res);
    } catch (err) {
      if (seq === seqRef.current) setErrorMsg(errorText(err, '加载子模块看板失败'));
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [module, productLine, onFetchDashboard]);

  useEffect(() => {
    if (!initialData) void load();
  }, [initialData, load]);

  const thresholds = data?.thresholds;
  const criticalDays = thresholds?.criticalIssueStayDays ?? 3;
  const majorDays = thresholds?.majorIssueStayDays ?? 7;
  const overdueHours = thresholds?.reviewSignoffOverdueHours ?? 48;
  const staleLimit = thresholds?.riskStaleDays ?? 14;

  const issueStayColumns = useMemo<readonly CollectionColumnOption<IssueStayRow>[]>(
    () => [
      {
        key: 'projectId',
        label: '项目',
        primary: true,
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (item) => item.projectId,
        render: (item) => item.projectId,
      },
      {
        key: 'issueCode',
        label: '问题编号',
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (item) => item.issueCode,
        render: (item) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{item.issueCode}</span>,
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
        label: '已停留自然天数',
        align: 'right',
        width: 120,
        minWidth: 104,
        filter: 'number',
        filterValueGetter: (item) => item.stayDays,
        render: (item) => <span style={NUM_STYLE}>{item.stayDays}</span>,
      },
      {
        key: 'threshold',
        label: '升级阈值',
        minWidth: 124,
        filter: 'text',
        filterValueGetter: (item) =>
          item.exceededEscalationThreshold
            ? `超阈值 ≥${item.severity === 'S0' ? criticalDays : majorDays}天`
            : '正常',
        render: (item) => {
          const limit = item.severity === 'S0' ? criticalDays : majorDays;
          return item.exceededEscalationThreshold ? (
            <StatusPill tone="danger">超阈值 ≥{limit}天</StatusPill>
          ) : (
            <StatusPill tone="ok">正常</StatusPill>
          );
        },
      },
    ],
    [criticalDays, majorDays],
  );

  const reviewSignoffColumns = useMemo<readonly CollectionColumnOption<ReviewSignoffRow>[]>(
    () => [
      {
        key: 'projectId',
        label: '项目',
        primary: true,
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (row) => row.projectId,
        render: (row) => row.projectId,
      },
      {
        key: 'nodeKey',
        label: '评审节点',
        width: 104,
        minWidth: 90,
        filter: 'text',
        filterValueGetter: (row) => row.nodeKey,
        render: (row) => row.nodeKey,
      },
      {
        key: 'roundNo',
        label: '轮次',
        align: 'right',
        width: 88,
        minWidth: 78,
        filter: 'number',
        filterValueGetter: (row) => row.roundNo,
        render: (row) => <span style={NUM_STYLE}>第 {row.roundNo} 轮</span>,
      },
      {
        key: 'reviewers',
        label: '尚未表决评审人',
        minWidth: 150,
        filter: 'text',
        filterValueGetter: (row) => row.reviewers.map((r) => r.reviewer || '未分配').join('、') || '',
        render: (row) => row.reviewers.map((r) => r.reviewer || '未分配').join('、') || '—',
      },
      {
        key: 'stayHours',
        label: '已等待小时',
        align: 'right',
        width: 108,
        minWidth: 94,
        filter: 'number',
        filterValueGetter: (row) => row.reviewers.reduce((max, r) => Math.max(max, r.stayHours), 0),
        render: (row) => {
          const maxHours = row.reviewers.reduce((max, r) => Math.max(max, r.stayHours), 0);
          return <span style={NUM_STYLE}>{maxHours.toFixed(1)}</span>;
        },
      },
      {
        key: 'status',
        label: '会签状态',
        minWidth: 126,
        filter: 'text',
        filterValueGetter: (row) => (row.overdue ? `超期 >${overdueHours}小时` : '会签中'),
        render: (row) =>
          row.overdue ? (
            <StatusPill tone="danger">超期 &gt;{overdueHours}小时</StatusPill>
          ) : (
            <StatusPill tone="info">会签中</StatusPill>
          ),
      },
    ],
    [overdueHours],
  );

  const reviewGateColumns = useMemo<readonly CollectionColumnOption<ReviewGateRow>[]>(
    () => [
      {
        key: 'projectId',
        label: '项目',
        primary: true,
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (gate) => gate.projectId,
        render: (gate) => gate.projectId,
      },
      {
        key: 'nodeKey',
        label: '评审节点',
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (gate) => gate.nodeKey,
        render: (gate) => gate.nodeKey,
      },
      {
        key: 'plannedEnd',
        label: '计划完成日期',
        align: 'right',
        width: 126,
        minWidth: 112,
        filter: 'text',
        filterValueGetter: (gate) => gate.plannedEnd || '',
        render: (gate) => <span style={NUM_STYLE}>{gate.plannedEnd || '—'}</span>,
      },
    ],
    [],
  );

  const highRiskColumns = useMemo<readonly CollectionColumnOption<HighRiskRow>[]>(
    () => [
      {
        key: 'projectId',
        label: '项目',
        primary: true,
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (risk) => risk.projectId,
        render: (risk) => risk.projectId,
      },
      {
        key: 'riskCode',
        label: '风险编号',
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (risk) => risk.riskCode,
        render: (risk) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{risk.riskCode}</span>,
      },
      {
        key: 'exposureDays',
        label: '暴露天数',
        align: 'right',
        width: 96,
        minWidth: 84,
        filter: 'number',
        filterValueGetter: (risk) => risk.exposureDays,
        render: (risk) => <span style={NUM_STYLE}>{risk.exposureDays}</span>,
      },
      {
        key: 'staleDays',
        label: '未更新天数',
        align: 'right',
        width: 108,
        minWidth: 94,
        filter: 'number',
        filterValueGetter: (risk) => risk.staleDays,
        render: (risk) => <span style={NUM_STYLE}>{risk.staleDays}</span>,
      },
      {
        key: 'overdue',
        label: '跟进状态',
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (risk) => (risk.overdue ? `超期 >${staleLimit}天` : '正常'),
        render: (risk) =>
          risk.overdue ? (
            <StatusPill tone="danger">超期 &gt;{staleLimit}天</StatusPill>
          ) : (
            <StatusPill tone="ok">正常</StatusPill>
          ),
      },
    ],
    [staleLimit],
  );

  const riskStageColumns = useMemo<readonly CollectionColumnOption<RiskStageGroupRow>[]>(
    () => [
      {
        key: 'level',
        label: '风险等级',
        primary: true,
        width: 110,
        minWidth: 96,
        filter: 'text',
        filterValueGetter: (group) => RISK_LEVEL_LABELS[group.level] ?? group.level,
        render: (group) => RISK_LEVEL_LABELS[group.level] ?? group.level,
      },
      {
        key: 'stages',
        label: '阶段分布',
        minWidth: 200,
        filter: 'text',
        filterValueGetter: (group) => group.stages.map((s) => `${s.group} ${s.count}`).join('、'),
        render: (group) =>
          group.stages.length
            ? group.stages.map((s) => `${s.group} ${s.count}`).join('、')
            : '—',
      },
      {
        key: 'total',
        label: '合计',
        align: 'right',
        width: 84,
        minWidth: 74,
        filter: 'number',
        filterValueGetter: (group) => group.stages.reduce((acc, s) => acc + s.count, 0),
        render: (group) => (
          <span style={NUM_STYLE}>{group.stages.reduce((acc, s) => acc + s.count, 0)}</span>
        ),
      },
    ],
    [],
  );

  const criticalTaskColumns = useMemo<readonly CollectionColumnOption<CriticalTaskRow>[]>(
    () => [
      {
        key: 'projectId',
        label: '项目',
        primary: true,
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (task) => task.projectId,
        render: (task) => task.projectId,
      },
      {
        key: 'taskCode',
        label: '任务编号',
        minWidth: 118,
        filter: 'text',
        filterValueGetter: (task) => task.taskCode,
        render: (task) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{task.taskCode}</span>,
      },
      {
        key: 'priority',
        label: '优先级',
        width: 84,
        minWidth: 74,
        filter: 'text',
        filterValueGetter: (task) => task.priority,
        render: (task) => (
          <StatusPill tone={task.priority === 'P0' ? 'danger' : 'warn'}>{task.priority}</StatusPill>
        ),
      },
      {
        key: 'phase',
        label: '阶段',
        width: 88,
        minWidth: 76,
        filter: 'text',
        filterValueGetter: (task) => task.phase || '',
        render: (task) => task.phase || '—',
      },
      {
        key: 'responsible',
        label: '责任人',
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (task) => task.responsible || '未分配',
        render: (task) => task.responsible || '未分配',
      },
      {
        key: 'plannedEnd',
        label: '计划完成',
        align: 'right',
        width: 112,
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (task) => task.plannedEnd,
        render: (task) => <span style={NUM_STYLE}>{task.plannedEnd}</span>,
      },
      {
        key: 'remainingDays',
        label: '时效状态',
        minWidth: 116,
        filter: 'text',
        filterValueGetter: (task) =>
          task.remainingDays < 0
            ? `逾期 ${Math.abs(task.remainingDays)} 天`
            : `剩余 ${task.remainingDays} 天`,
        render: (task) =>
          task.remainingDays < 0 ? (
            <StatusPill tone="danger">逾期 {Math.abs(task.remainingDays)} 天</StatusPill>
          ) : (
            <StatusPill tone="warn">剩余 {task.remainingDays} 天</StatusPill>
          ),
      },
    ],
    [],
  );

  if (errorMsg) {
    return (
      <Alert variant="destructive" onRetry={() => void load()}>
        {errorMsg}
      </Alert>
    );
  }

  if (loading && !data) {
    return (
      <div aria-busy="true" aria-label="正在加载看板数据" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Skeleton />
        <Skeleton />
      </div>
    );
  }

  if (module === 'issues' && data?.issues) {
    const { summary, stayRanking, openByProject, openByOwner } = data.issues;
    return (
      <div data-testid="rd-submodule-board-issues" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <KpiStrip
          items={[
            { label: '问题总数', value: summary.total },
            { label: '进行中', value: summary.inProgress },
            { label: '已闭环', value: summary.closed },
            { label: '总关闭率', value: fmtPct(summary.closureRate) },
            { label: '致命严重关闭率', value: fmtPct(summary.criticalMajor.closureRate) },
          ]}
        />
        <div style={SECTION_STYLE}>
          <h3 style={TITLE_STYLE}>致命与严重停留时长排行</h3>
          <CollectionView<IssueStayRow>
            label="致命与严重停留时长排行"
            manual
            items={stayRanking}
            getItemId={getIssueStayId}
            totalCount={stayRanking.length}
            columns={issueStayColumns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable={{ fileName: '致命与严重停留时长排行.csv' }}
            emptyTitle="暂无未闭环的致命或严重问题"
          />
        </div>
        <div style={SPLIT_GRID_STYLE}>
          <DistributionTable title="按项目未闭环分布" colLabel="项目" rows={openByProject} />
          <DistributionTable title="按责任人未闭环分布" colLabel="责任人" rows={openByOwner} />
        </div>
      </div>
    );
  }

  if (module === 'reviews' && data?.reviews) {
    const { summary, signoffs, upcomingGates } = data.reviews;
    const sortedSignoffs = [...signoffs].sort((a, b) => Number(b.overdue) - Number(a.overdue));
    return (
      <div data-testid="rd-submodule-board-reviews" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <KpiStrip
          items={[
            { label: '待发起', value: summary.pending },
            { label: '会签中', value: summary.signing },
            { label: '已通过', value: summary.passed },
            { label: '首轮一次通过率', value: fmtPct(summary.firstPassRate) },
          ]}
        />
        <div style={SECTION_STYLE}>
          <h3 style={TITLE_STYLE}>会签中超期评审</h3>
          <CollectionView<ReviewSignoffRow>
            label="会签中超期评审"
            manual
            items={sortedSignoffs}
            getItemId={getReviewSignoffId}
            totalCount={sortedSignoffs.length}
            columns={reviewSignoffColumns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable={{ fileName: '会签中超期评审.csv' }}
            emptyTitle="当前无会签中评审"
          />
        </div>
        <div style={SECTION_STYLE}>
          <h3 style={TITLE_STYLE}>近 14 天待发起关口排期</h3>
          <CollectionView<ReviewGateRow>
            label="近14天待发起关口排期"
            manual
            items={upcomingGates}
            getItemId={getReviewGateId}
            totalCount={upcomingGates.length}
            columns={reviewGateColumns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable={{ fileName: '近14天待发起关口排期.csv' }}
            emptyTitle="近 14 天暂无待发起关口"
          />
        </div>
      </div>
    );
  }

  if (module === 'risks' && data?.risks) {
    const { summary, highRisks, byLevelAndStage } = data.risks;
    return (
      <div data-testid="rd-submodule-board-risks" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <KpiStrip
          items={[
            { label: '风险总数', value: summary.total },
            { label: '敞口中', value: summary.exposed },
            { label: '已缓解', value: summary.mitigated },
            { label: '高风险未闭环', value: summary.openHigh },
          ]}
        />
        <div style={SECTION_STYLE}>
          <h3 style={TITLE_STYLE}>高风险敞口清单</h3>
          <CollectionView<HighRiskRow>
            label="高风险敞口清单"
            manual
            items={highRisks}
            getItemId={getHighRiskId}
            totalCount={highRisks.length}
            columns={highRiskColumns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable={{ fileName: '高风险敞口清单.csv' }}
            emptyTitle="暂无未闭环高风险敞口"
          />
        </div>
        <div style={SECTION_STYLE}>
          <h3 style={TITLE_STYLE}>风险等级与阶段分布</h3>
          <CollectionView<RiskStageGroupRow>
            label="风险等级与阶段分布"
            manual
            items={byLevelAndStage}
            getItemId={getRiskStageGroupId}
            totalCount={byLevelAndStage.length}
            columns={riskStageColumns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable={{ fileName: '风险等级与阶段分布.csv' }}
            emptyTitle="暂无风险分布数据"
          />
        </div>
      </div>
    );
  }

  if (module === 'tasks' && data?.tasks) {
    const { summary, overdue, dueSoon, topByResponsible, topByStage } = data.tasks;
    const criticalTasks = [...overdue, ...dueSoon];
    return (
      <div data-testid="rd-submodule-board-tasks" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <KpiStrip
          items={[
            { label: '任务总数', value: summary.total },
            { label: '进行中', value: summary.inProgress },
            { label: '已完成', value: summary.completed },
            { label: '逾期任务', value: summary.overdueCount },
            { label: '阻塞任务', value: summary.blocked },
          ]}
        />
        <div style={SECTION_STYLE}>
          <h3 style={TITLE_STYLE}>逾期与 3 天内到期关键任务</h3>
          <CollectionView<CriticalTaskRow>
            label="逾期与3天内到期关键任务"
            manual
            items={criticalTasks}
            getItemId={getCriticalTaskId}
            totalCount={criticalTasks.length}
            columns={criticalTaskColumns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable={{ fileName: '逾期与3天内到期关键任务.csv' }}
            emptyTitle="暂无逾期或 3 天内到期的关键任务"
          />
        </div>
        <div style={SPLIT_GRID_STYLE}>
          <DistributionTable title="按责任人堆积排行" colLabel="责任人" rows={topByResponsible} />
          <DistributionTable title="按阶段堆积排行" colLabel="阶段" rows={topByStage} />
        </div>
      </div>
    );
  }

  if (module === 'testing' && data?.testing) return <TestingOverviewBoard data={data.testing} thresholds={thresholds} />;
  if (module === 'capacity' && data?.capacity) return <CapacityOverviewBoard data={data.capacity} />;
  if (module === 'timesheets' && data?.timesheets) return <TimesheetsOverviewBoard data={data.timesheets} />;

  return null;
}
