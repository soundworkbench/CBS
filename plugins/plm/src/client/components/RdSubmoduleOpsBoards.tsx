import React, { useMemo } from 'react';
import {
  CollectionView,
  StatusPill,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import type { RdDashboardPolicy } from '../../shared/adminConfig';
import type {
  RdDashboardCapacityData,
  RdDashboardCapacityLoadItem,
  RdDashboardTestingData,
  RdDashboardTimesheetShareItem,
  RdDashboardTimesheetsData,
} from '../../shared/ipd-ops/index';

type TestingNotReadyItem = RdDashboardTestingData['notReady'][number];
type TestingStageItem = RdDashboardTestingData['stages'][number];
type CapacityMatrixRow = RdDashboardCapacityData['matrix'][number];
type TimesheetReminderItem = RdDashboardTimesheetsData['reminders'][number];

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
  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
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
const BAR_TRACK_STYLE: React.CSSProperties = {
  width: '100%',
  minWidth: 80,
  height: 6,
  borderRadius: 3,
  background: 'var(--muted)',
  overflow: 'hidden',
};

function fmtPct(value: number | undefined): string {
  return value === undefined ? '—' : `${value.toFixed(1)}%`;
}

const CAPACITY_GROUP_LABELS: Record<string, string> = {
  measurement: '测量组',
  hardware: '硬件组',
  embedded: '嵌入式组',
  mechanical: '结构组',
  software: '软件与算法组',
  test_qa: '测试与质量组',
  pm_pmo: '项目管理(PMO)',
  other: '其他组',
};

function groupLabel(code?: string): string {
  if (!code) return '—';
  return CAPACITY_GROUP_LABELS[code] ?? code;
}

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

function ShareBar({ pct, danger = false }: { pct: number; danger?: boolean }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div style={BAR_TRACK_STYLE} aria-hidden="true">
      <div
        style={{
          width: `${clamped}%`,
          height: '100%',
          background: danger ? 'var(--destructive)' : 'var(--primary)',
          borderRadius: 3,
        }}
      />
    </div>
  );
}

const getTestingNotReadyId = (plan: TestingNotReadyItem) => `${plan.projectId}:${plan.planCode}`;
const getTestingStageId = (item: TestingStageItem) => item.stage;
const getCapacityAlertId = (person: RdDashboardCapacityLoadItem) => person.member;
const getCapacityMatrixId = (row: CapacityMatrixRow) => row.group;
const getTimesheetShareId = (row: RdDashboardTimesheetShareItem) => row.group;
const getTimesheetReminderId = (item: TimesheetReminderItem) => item.member;

export function TestingOverviewBoard({
  data,
  thresholds,
}: {
  data: RdDashboardTestingData;
  thresholds?: RdDashboardPolicy;
}) {
  const { summary, notReady, stages } = data;
  const exitPct = thresholds?.testExitPassRatePct ?? 95;

  const notReadyColumns = useMemo<readonly CollectionColumnOption<TestingNotReadyItem>[]>(
    () => [
      {
        key: 'planCode',
        label: '计划名称',
        primary: true,
        minWidth: 140,
        filter: 'text',
        filterValueGetter: (plan) => plan.planCode,
        render: (plan) => (
          <span
            data-testing-not-ready={plan.planCode}
            style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}
          >
            {plan.planCode}
          </span>
        ),
      },
      {
        key: 'projectId',
        label: '关联项目',
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (plan) => plan.projectId,
        render: (plan) => plan.projectId,
      },
      {
        key: 'stage',
        label: '阶段',
        width: 88,
        minWidth: 76,
        filter: 'text',
        filterValueGetter: (plan) => plan.stage || '',
        render: (plan) => plan.stage || '—',
      },
      {
        key: 'passRate',
        label: '通过率',
        align: 'right',
        width: 96,
        minWidth: 84,
        filter: 'number',
        filterValueGetter: (plan) => plan.passRate,
        render: (plan) => <span style={NUM_STYLE}>{fmtPct(plan.passRate)}</span>,
      },
      {
        key: 'openCriticalMajor',
        label: '未关闭高优缺陷数',
        align: 'right',
        width: 130,
        minWidth: 112,
        filter: 'number',
        filterValueGetter: (plan) => plan.openCriticalMajor,
        render: (plan) => <span style={NUM_STYLE}>{plan.openCriticalMajor}</span>,
      },
      {
        key: 'exitStatus',
        label: '准出状态',
        minWidth: 170,
        filter: 'text',
        filterValueGetter: (plan) => {
          const lowRate = plan.passRate < exitPct;
          const hasBlockers = plan.openCriticalMajor > 0;
          return lowRate && hasBlockers
            ? `未达准出 <${exitPct}% 且有高优缺陷`
            : lowRate
              ? `通过率 <${exitPct}%`
              : '存在未闭环高优缺陷';
        },
        render: (plan) => {
          const lowRate = plan.passRate < exitPct;
          const hasBlockers = plan.openCriticalMajor > 0;
          const reason = lowRate && hasBlockers
            ? `未达准出 <${exitPct}% 且有高优缺陷`
            : lowRate
              ? `通过率 <${exitPct}%`
              : '存在未闭环高优缺陷';
          return <StatusPill tone="danger">{reason}</StatusPill>;
        },
      },
    ],
    [exitPct],
  );

  const stageColumns = useMemo<readonly CollectionColumnOption<TestingStageItem>[]>(
    () => [
      {
        key: 'stage',
        label: '阶段',
        primary: true,
        width: 100,
        minWidth: 84,
        filter: 'text',
        filterValueGetter: (item) => item.stage,
        render: (item) => (
          <span data-testing-stage={item.stage} style={{ fontWeight: 500 }}>
            {item.stage}
          </span>
        ),
      },
      {
        key: 'progress',
        label: '通过率进度',
        minWidth: 160,
        render: (item) => <ShareBar pct={item.passRate} danger={item.passRate < exitPct} />,
      },
      {
        key: 'passRate',
        label: '通过率',
        align: 'right',
        width: 96,
        minWidth: 84,
        filter: 'number',
        filterValueGetter: (item) => item.passRate,
        render: (item) => <span style={NUM_STYLE}>{fmtPct(item.passRate)}</span>,
      },
      {
        key: 'exitStatus',
        label: '准出状态',
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (item) =>
          item.passRate >= exitPct ? `达标 ≥${exitPct}%` : `低于 ${exitPct}%`,
        render: (item) => {
          const ok = item.passRate >= exitPct;
          return (
            <StatusPill tone={ok ? 'ok' : 'warn'}>
              {ok ? `达标 ≥${exitPct}%` : `低于 ${exitPct}%`}
            </StatusPill>
          );
        },
      },
    ],
    [exitPct],
  );

  return (
    <div data-testid="rd-submodule-board-testing" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <KpiStrip
        items={[
          { label: '测试计划总数', value: summary.total },
          { label: '执行中', value: summary.running },
          { label: '已通过', value: summary.passed },
          { label: '缺陷检出数', value: summary.detectedDefects },
          { label: '缺陷关闭率', value: fmtPct(summary.defectClosureRate) },
        ]}
      />
      <div style={SECTION_STYLE}>
        <h3 style={TITLE_STYLE}>临近评审未达准出清单</h3>
        <CollectionView<TestingNotReadyItem>
          label="临近评审未达准出清单"
          manual
          items={notReady}
          getItemId={getTestingNotReadyId}
          totalCount={notReady.length}
          columns={notReadyColumns}
          modes={LIST_ONLY_MODES}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: '临近评审未达准出清单.csv' }}
          emptyTitle="当前无临近评审未达准出的测试计划"
        />
      </div>
      <div style={SECTION_STYLE}>
        <h3 style={TITLE_STYLE}>EVT、DVT、PVT 分阶段通过率</h3>
        <CollectionView<TestingStageItem>
          label="分阶段通过率"
          manual
          items={stages}
          getItemId={getTestingStageId}
          totalCount={stages.length}
          columns={stageColumns}
          modes={LIST_ONLY_MODES}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: '分阶段通过率.csv' }}
          emptyTitle="暂无分阶段测试数据"
        />
      </div>
    </div>
  );
}

export function CapacityOverviewBoard({ data }: { data: RdDashboardCapacityData }) {
  const { summary, overloaded, conflicts, matrix } = data;
  const alertPeople = useMemo(() => {
    const mergedMap = new Map<string, RdDashboardCapacityLoadItem>();
    for (const item of [...overloaded, ...conflicts]) {
      if (!mergedMap.has(item.member)) mergedMap.set(item.member, item);
    }
    return [...mergedMap.values()].sort((a, b) => b.loadPct - a.loadPct);
  }, [conflicts, overloaded]);
  const weekHeaders = useMemo(() => matrix[0]?.loads.map((l) => l.week) ?? [], [matrix]);

  const alertColumns = useMemo<readonly CollectionColumnOption<RdDashboardCapacityLoadItem>[]>(
    () => [
      {
        key: 'member',
        label: '姓名',
        primary: true,
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (person) => person.member,
        render: (person) => (
          <span data-capacity-alert={person.member} style={{ fontWeight: 500 }}>
            {person.member}
          </span>
        ),
      },
      {
        key: 'group',
        label: '专业组',
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (person) => groupLabel(person.group),
        render: (person) => groupLabel(person.group),
      },
      {
        key: 'loadPct',
        label: '当前负载率',
        align: 'right',
        width: 108,
        minWidth: 96,
        filter: 'number',
        filterValueGetter: (person) => person.loadPct,
        render: (person) => <span style={NUM_STYLE}>{fmtPct(person.loadPct)}</span>,
      },
      {
        key: 'projectCount',
        label: '并行项目数',
        align: 'right',
        width: 108,
        minWidth: 96,
        filter: 'number',
        filterValueGetter: (person) => person.projects.length,
        render: (person) => (
          <span style={NUM_STYLE} title={person.projects.join('、')}>
            {person.projects.length}
          </span>
        ),
      },
      {
        key: 'loadStatus',
        label: '负载状态',
        minWidth: 140,
        filter: 'text',
        filterValueGetter: (person) => {
          const isConflict = person.projects.length > 1;
          if (person.overloaded && isConflict) return '超载且多项目冲突';
          if (person.overloaded) return '超载 >100%';
          if (isConflict) return '多项目冲突';
          if (person.idle) return '空闲 <50%';
          return '正常';
        },
        render: (person) => {
          const isConflict = person.projects.length > 1;
          const badge = person.overloaded && isConflict
            ? { tone: 'danger' as const, text: '超载且多项目冲突' }
            : person.overloaded
              ? { tone: 'danger' as const, text: '超载 >100%' }
              : isConflict
                ? { tone: 'warn' as const, text: '多项目冲突' }
                : person.idle
                  ? { tone: 'quiet' as const, text: '空闲 <50%' }
                  : { tone: 'ok' as const, text: '正常' };
          return <StatusPill tone={badge.tone}>{badge.text}</StatusPill>;
        },
      },
    ],
    [],
  );

  const matrixColumns = useMemo<readonly CollectionColumnOption<CapacityMatrixRow>[]>(
    () => [
      {
        key: 'group',
        label: '专业组',
        primary: true,
        minWidth: 130,
        filter: 'text',
        filterValueGetter: (row) => groupLabel(row.group),
        render: (row) => (
          <span data-capacity-matrix-row={row.group} style={{ fontWeight: 500 }}>
            {groupLabel(row.group)}
          </span>
        ),
      },
      ...weekHeaders.map<CollectionColumnOption<CapacityMatrixRow>>((week) => ({
        key: `week:${week}`,
        label: week,
        align: 'right',
        minWidth: 108,
        filter: 'number',
        filterValueGetter: (row) => row.loads.find((l) => l.week === week)?.loadPct ?? null,
        render: (row) => {
          const cell = row.loads.find((l) => l.week === week);
          if (!cell) return '—';
          const band = cell.loadPct > 100 ? 'overload' : cell.loadPct < 50 ? 'idle' : 'normal';
          return (
            <span
              data-capacity-cell={`${row.group}:${cell.week}`}
              data-load-band={band}
              style={NUM_STYLE}
            >
              {band === 'overload' ? (
                <StatusPill tone="danger">{fmtPct(cell.loadPct)}</StatusPill>
              ) : band === 'idle' ? (
                <StatusPill tone="quiet">{fmtPct(cell.loadPct)}</StatusPill>
              ) : (
                fmtPct(cell.loadPct)
              )}
            </span>
          );
        },
      })),
    ],
    [weekHeaders],
  );

  return (
    <div data-testid="rd-submodule-board-capacity" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <KpiStrip
        items={[
          { label: '参与总人数', value: summary.participants },
          { label: '平均负载率', value: fmtPct(summary.averageLoadPct) },
          { label: '超载人数', value: summary.overloaded },
          { label: '空闲人数', value: summary.idle },
        ]}
      />
      <div style={SECTION_STYLE}>
        <h3 style={TITLE_STYLE}>超载与多项目冲突人员清单</h3>
        <CollectionView<RdDashboardCapacityLoadItem>
          label="超载与多项目冲突人员清单"
          manual
          items={alertPeople}
          getItemId={getCapacityAlertId}
          totalCount={alertPeople.length}
          columns={alertColumns}
          modes={LIST_ONLY_MODES}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: '超载与多项目冲突人员清单.csv' }}
          emptyTitle="当前无超载或多项目冲突人员"
        />
      </div>
      <div style={SECTION_STYLE}>
        <h3 style={TITLE_STYLE}>专业组未来 4 周负载矩阵</h3>
        <CollectionView<CapacityMatrixRow>
          label="专业组未来4周负载矩阵"
          manual
          items={matrix}
          getItemId={getCapacityMatrixId}
          totalCount={matrix.length}
          columns={matrixColumns}
          modes={LIST_ONLY_MODES}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: '专业组未来4周负载矩阵.csv' }}
          emptyTitle="暂无专业组负载矩阵数据"
        />
      </div>
    </div>
  );
}

function TimesheetShareCard({
  title,
  colLabel,
  rows,
}: {
  title: string;
  colLabel: string;
  rows: RdDashboardTimesheetShareItem[];
}) {
  const columns = useMemo<readonly CollectionColumnOption<RdDashboardTimesheetShareItem>[]>(
    () => [
      {
        key: 'group',
        label: colLabel,
        primary: true,
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (row) => row.group,
        render: (row) => <span style={{ fontWeight: 500 }}>{row.group}</span>,
      },
      {
        key: 'bar',
        label: '占比分布',
        minWidth: 120,
        render: (row) => <ShareBar pct={row.sharePct} />,
      },
      {
        key: 'hours',
        label: '工时',
        align: 'right',
        width: 88,
        minWidth: 78,
        filter: 'number',
        filterValueGetter: (row) => row.hours,
        render: (row) => <span style={NUM_STYLE}>{row.hours} h</span>,
      },
      {
        key: 'sharePct',
        label: '占比',
        align: 'right',
        width: 84,
        minWidth: 76,
        filter: 'number',
        filterValueGetter: (row) => row.sharePct,
        render: (row) => <span style={NUM_STYLE}>{fmtPct(row.sharePct)}</span>,
      },
    ],
    [colLabel],
  );

  return (
    <div style={SECTION_STYLE}>
      <h3 style={TITLE_STYLE}>{title}</h3>
      <CollectionView<RdDashboardTimesheetShareItem>
        label={title}
        manual
        items={rows}
        getItemId={getTimesheetShareId}
        totalCount={rows.length}
        columns={columns}
        modes={LIST_ONLY_MODES}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        exportable={{ fileName: `${title}.csv` }}
        emptyTitle="暂无工时分布数据"
      />
    </div>
  );
}

export function TimesheetsOverviewBoard({ data }: { data: RdDashboardTimesheetsData }) {
  const { summary, byProject, byProductLine, reminders } = data;

  const reminderColumns = useMemo<readonly CollectionColumnOption<TimesheetReminderItem>[]>(
    () => [
      {
        key: 'member',
        label: '姓名',
        primary: true,
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (item) => item.member,
        render: (item) => (
          <span data-timesheet-reminder={item.member} style={{ fontWeight: 500 }}>
            {item.member}
          </span>
        ),
      },
      {
        key: 'department',
        label: '所属部门',
        minWidth: 130,
        filter: 'text',
        filterValueGetter: (item) => item.department || '',
        render: (item) => item.department || '—',
      },
      {
        key: 'reminderStatus',
        label: '提醒状态',
        minWidth: 140,
        filter: 'text',
        filterValueGetter: (item) =>
          item.missingDays ? `连续 ${item.missingDays} 天未填` : '连续未填报',
        render: (item) => (
          <StatusPill tone="warn">
            {item.missingDays ? `连续 ${item.missingDays} 天未填` : '连续未填报'}
          </StatusPill>
        ),
      },
    ],
    [],
  );

  return (
    <div data-testid="rd-submodule-board-timesheets" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <KpiStrip
        items={[
          { label: '本周填报覆盖率', value: fmtPct(summary.coverageRate) },
          { label: '本周总工时', value: `${summary.totalHours} h` },
          { label: '未按时填报人数', value: summary.missingCount },
          { label: '应填报人数', value: summary.expected },
        ]}
      />
      <div style={SPLIT_GRID_STYLE}>
        <TimesheetShareCard title="按项目工时占比分布" colLabel="项目" rows={byProject} />
        <TimesheetShareCard title="按产品线工时占比分布" colLabel="产品线" rows={byProductLine} />
      </div>
      <div style={SECTION_STYLE}>
        <h3 style={TITLE_STYLE}>连续未填报提醒名单</h3>
        <CollectionView<TimesheetReminderItem>
          label="连续未填报提醒名单"
          manual
          items={reminders}
          getItemId={getTimesheetReminderId}
          totalCount={reminders.length}
          columns={reminderColumns}
          modes={LIST_ONLY_MODES}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: '连续未填报提醒名单.csv' }}
          emptyTitle="当前无连续未填报提醒人员"
        />
      </div>
    </div>
  );
}
