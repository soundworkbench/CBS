import React from 'react';
import {
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/patterns';
import type { RdDashboardPolicy } from '../../shared/adminConfig';
import type {
  RdDashboardCapacityData,
  RdDashboardCapacityLoadItem,
  RdDashboardTestingData,
  RdDashboardTimesheetShareItem,
  RdDashboardTimesheetsData,
} from '../../shared/ipd-ops/index';

const CARD_STYLE: React.CSSProperties = {
  background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius, 8px)',
  padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10,
};
const KPI_GRID_STYLE: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8,
};
const KPI_TILE_STYLE: React.CSSProperties = {
  background: 'var(--muted)', border: '1px solid var(--border)', borderRadius: 6,
  padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 4,
};
const SPLIT_GRID_STYLE: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12,
};
const NUM_STYLE: React.CSSProperties = {
  textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
};
const TITLE_STYLE: React.CSSProperties = {
  margin: 0, fontSize: 'var(--sw-text-card-title)', fontWeight: 600, color: 'var(--foreground)',
};
const BAR_TRACK_STYLE: React.CSSProperties = {
  width: '100%', minWidth: 80, height: 6, borderRadius: 3, background: 'var(--muted)', overflow: 'hidden',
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

export function TestingOverviewBoard({
  data,
  thresholds,
}: {
  data: RdDashboardTestingData;
  thresholds?: RdDashboardPolicy;
}) {
  const { summary, notReady, stages } = data;
  const exitPct = thresholds?.testExitPassRatePct ?? 95;
  return (
    <div data-testid="rd-submodule-board-testing" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <KpiStrip
        items={[
          { label: '测试计划总数', value: summary.total },
          { label: '执行中', value: summary.running },
          { label: '已通过', value: summary.passed },
          { label: '缺陷检出数', value: summary.detectedDefects },
          { label: '缺陷关闭率', value: fmtPct(summary.defectClosureRate) },
        ]}
      />
      <div style={CARD_STYLE}>
        <h3 style={TITLE_STYLE}>临近评审未达准出清单</h3>
        <Table aria-label="临近评审未达准出清单">
          <TableHeader>
            <TableRow>
              <TableHead>计划名称</TableHead>
              <TableHead>关联项目</TableHead>
              <TableHead>阶段</TableHead>
              <TableHead style={NUM_STYLE}>通过率</TableHead>
              <TableHead style={NUM_STYLE}>未关闭高优缺陷数</TableHead>
              <TableHead>准出状态</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {notReady.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                  当前无临近评审未达准出的测试计划
                </TableCell>
              </TableRow>
            ) : (
              notReady.map((plan) => {
                const lowRate = plan.passRate < exitPct;
                const hasBlockers = plan.openCriticalMajor > 0;
                const reason = lowRate && hasBlockers
                  ? `未达准出 <${exitPct}% 且有高优缺陷`
                  : lowRate
                    ? `通过率 <${exitPct}%`
                    : '存在未闭环高优缺陷';
                return (
                  <TableRow key={`${plan.projectId}:${plan.planCode}`} data-testing-not-ready={plan.planCode}>
                    <TableCell style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}>
                      {plan.planCode}
                    </TableCell>
                    <TableCell>{plan.projectId}</TableCell>
                    <TableCell>{plan.stage || '—'}</TableCell>
                    <TableCell style={NUM_STYLE}>{fmtPct(plan.passRate)}</TableCell>
                    <TableCell style={NUM_STYLE}>{plan.openCriticalMajor}</TableCell>
                    <TableCell>
                      <StatusPill tone="danger">{reason}</StatusPill>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
      <div style={CARD_STYLE}>
        <h3 style={TITLE_STYLE}>EVT、DVT、PVT 分阶段通过率</h3>
        <Table aria-label="分阶段通过率">
          <TableHeader>
            <TableRow>
              <TableHead>阶段</TableHead>
              <TableHead>通过率进度</TableHead>
              <TableHead style={NUM_STYLE}>通过率</TableHead>
              <TableHead>准出状态</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {stages.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                  暂无分阶段测试数据
                </TableCell>
              </TableRow>
            ) : (
              stages.map((item) => {
                const ok = item.passRate >= exitPct;
                return (
                  <TableRow key={item.stage} data-testing-stage={item.stage}>
                    <TableCell style={{ fontWeight: 500 }}>{item.stage}</TableCell>
                    <TableCell style={{ width: '45%' }}>
                      <ShareBar pct={item.passRate} danger={!ok} />
                    </TableCell>
                    <TableCell style={NUM_STYLE}>{fmtPct(item.passRate)}</TableCell>
                    <TableCell>
                      <StatusPill tone={ok ? 'ok' : 'warn'}>
                        {ok ? `达标 ≥${exitPct}%` : `低于 ${exitPct}%`}
                      </StatusPill>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export function CapacityOverviewBoard({ data }: { data: RdDashboardCapacityData }) {
  const { summary, overloaded, conflicts, matrix } = data;
  const mergedMap = new Map<string, RdDashboardCapacityLoadItem>();
  for (const item of [...overloaded, ...conflicts]) {
    if (!mergedMap.has(item.member)) mergedMap.set(item.member, item);
  }
  const alertPeople = [...mergedMap.values()].sort((a, b) => b.loadPct - a.loadPct);
  const weekHeaders = matrix[0]?.loads.map((l) => l.week) ?? [];

  return (
    <div data-testid="rd-submodule-board-capacity" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <KpiStrip
        items={[
          { label: '参与总人数', value: summary.participants },
          { label: '平均负载率', value: fmtPct(summary.averageLoadPct) },
          { label: '超载人数', value: summary.overloaded },
          { label: '空闲人数', value: summary.idle },
        ]}
      />
      <div style={CARD_STYLE}>
        <h3 style={TITLE_STYLE}>超载与多项目冲突人员清单</h3>
        <Table aria-label="超载与多项目冲突人员清单">
          <TableHeader>
            <TableRow>
              <TableHead>姓名</TableHead>
              <TableHead>专业组</TableHead>
              <TableHead style={NUM_STYLE}>当前负载率</TableHead>
              <TableHead style={NUM_STYLE}>并行项目数</TableHead>
              <TableHead>负载状态</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {alertPeople.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                  当前无超载或多项目冲突人员
                </TableCell>
              </TableRow>
            ) : (
              alertPeople.map((person) => {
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
                return (
                  <TableRow key={person.member} data-capacity-alert={person.member}>
                    <TableCell style={{ fontWeight: 500 }}>{person.member}</TableCell>
                    <TableCell>{groupLabel(person.group)}</TableCell>
                    <TableCell style={NUM_STYLE}>{fmtPct(person.loadPct)}</TableCell>
                    <TableCell style={NUM_STYLE} title={person.projects.join('、')}>
                      {person.projects.length}
                    </TableCell>
                    <TableCell>
                      <StatusPill tone={badge.tone}>{badge.text}</StatusPill>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
      <div style={CARD_STYLE}>
        <h3 style={TITLE_STYLE}>专业组未来 4 周负载矩阵</h3>
        <Table aria-label="专业组未来4周负载矩阵">
          <TableHeader>
            <TableRow>
              <TableHead>专业组</TableHead>
              {weekHeaders.map((week) => (
                <TableHead key={week} style={NUM_STYLE}>{week}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {matrix.length === 0 ? (
              <TableRow>
                <TableCell colSpan={1 + weekHeaders.length} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                  暂无专业组负载矩阵数据
                </TableCell>
              </TableRow>
            ) : (
              matrix.map((row) => (
                <TableRow key={row.group} data-capacity-matrix-row={row.group}>
                  <TableCell style={{ fontWeight: 500 }}>{groupLabel(row.group)}</TableCell>
                  {row.loads.map((cell) => {
                    const band = cell.loadPct > 100 ? 'overload' : cell.loadPct < 50 ? 'idle' : 'normal';
                    return (
                      <TableCell
                        key={cell.week}
                        style={NUM_STYLE}
                        data-capacity-cell={`${row.group}:${cell.week}`}
                        data-load-band={band}
                      >
                        {band === 'overload' ? (
                          <StatusPill tone="danger">{fmtPct(cell.loadPct)}</StatusPill>
                        ) : band === 'idle' ? (
                          <StatusPill tone="quiet">{fmtPct(cell.loadPct)}</StatusPill>
                        ) : (
                          <span>{fmtPct(cell.loadPct)}</span>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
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
  return (
    <div style={CARD_STYLE}>
      <h3 style={TITLE_STYLE}>{title}</h3>
      <Table aria-label={title}>
        <TableHeader>
          <TableRow>
            <TableHead>{colLabel}</TableHead>
            <TableHead>占比分布</TableHead>
            <TableHead style={NUM_STYLE}>工时</TableHead>
            <TableHead style={NUM_STYLE}>占比</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={4} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                暂无工时分布数据
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => (
              <TableRow key={row.group}>
                <TableCell style={{ fontWeight: 500 }}>{row.group}</TableCell>
                <TableCell style={{ width: '36%' }}>
                  <ShareBar pct={row.sharePct} />
                </TableCell>
                <TableCell style={NUM_STYLE}>{row.hours} h</TableCell>
                <TableCell style={NUM_STYLE}>{fmtPct(row.sharePct)}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

export function TimesheetsOverviewBoard({ data }: { data: RdDashboardTimesheetsData }) {
  const { summary, byProject, byProductLine, reminders } = data;
  return (
    <div data-testid="rd-submodule-board-timesheets" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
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
      <div style={CARD_STYLE}>
        <h3 style={TITLE_STYLE}>连续未填报提醒名单</h3>
        <Table aria-label="连续未填报提醒名单">
          <TableHeader>
            <TableRow>
              <TableHead>姓名</TableHead>
              <TableHead>所属部门</TableHead>
              <TableHead>提醒状态</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {reminders.length === 0 ? (
              <TableRow>
                <TableCell colSpan={3} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                  当前无连续未填报提醒人员
                </TableCell>
              </TableRow>
            ) : (
              reminders.map((item) => (
                <TableRow key={item.member} data-timesheet-reminder={item.member}>
                  <TableCell style={{ fontWeight: 500 }}>{item.member}</TableCell>
                  <TableCell>{item.department || '—'}</TableCell>
                  <TableCell>
                    <StatusPill tone="warn">
                      {item.missingDays ? `连续 ${item.missingDays} 天未填` : '连续未填报'}
                    </StatusPill>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
