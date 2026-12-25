import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Skeleton,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/patterns';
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
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12,
};
const NUM_STYLE: React.CSSProperties = {
  textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
};
const TITLE_STYLE: React.CSSProperties = {
  margin: 0, fontSize: 'var(--sw-text-card-title)', fontWeight: 600, color: 'var(--foreground)',
};
const RISK_LEVEL_LABELS: Record<string, string> = { high: '高风险', medium: '中风险', low: '低风险' };
const ISSUE_STATUS_LABELS: Record<string, string> = {
  open: '待处理', in_progress: '处理中', resolved: '待验证', closed: '已闭环',
};

function fmtPct(value: number | undefined): string {
  return value === undefined ? '—' : `${value.toFixed(1)}%`;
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

function DistributionTable({
  title,
  colLabel,
  rows,
}: {
  title: string;
  colLabel: string;
  rows: RdDashboardDistributionItem[];
}) {
  return (
    <div style={CARD_STYLE}>
      <h3 style={TITLE_STYLE}>{title}</h3>
      <Table aria-label={title}>
        <TableHeader>
          <TableRow>
            <TableHead>{colLabel}</TableHead>
            <TableHead style={NUM_STYLE}>数量</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={2} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                暂无数据
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => (
              <TableRow key={row.group}>
                <TableCell>{row.group}</TableCell>
                <TableCell style={NUM_STYLE}>{row.count}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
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

  const thresholds = data?.thresholds;

  if (module === 'issues' && data?.issues) {
    const { summary, stayRanking, openByProject, openByOwner } = data.issues;
    const criticalDays = thresholds?.criticalIssueStayDays ?? 3;
    const majorDays = thresholds?.majorIssueStayDays ?? 7;
    return (
      <div data-testid="rd-submodule-board-issues" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <KpiStrip
          items={[
            { label: '问题总数', value: summary.total },
            { label: '进行中', value: summary.inProgress },
            { label: '已闭环', value: summary.closed },
            { label: '总关闭率', value: fmtPct(summary.closureRate) },
            { label: '致命严重关闭率', value: fmtPct(summary.criticalMajor.closureRate) },
          ]}
        />
        <div style={CARD_STYLE}>
          <h3 style={TITLE_STYLE}>致命与严重停留时长排行</h3>
          <Table aria-label="致命与严重停留时长排行">
            <TableHeader>
              <TableRow>
                <TableHead>项目</TableHead>
                <TableHead>问题编号</TableHead>
                <TableHead>严重度</TableHead>
                <TableHead>当前状态</TableHead>
                <TableHead style={NUM_STYLE}>已停留自然天数</TableHead>
                <TableHead>升级阈值</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stayRanking.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                    暂无未闭环的致命或严重问题
                  </TableCell>
                </TableRow>
              ) : (
                stayRanking.map((item) => {
                  const limit = item.severity === 'S0' ? criticalDays : majorDays;
                  return (
                    <TableRow key={`${item.projectId}:${item.issueCode}`}>
                      <TableCell>{item.projectId}</TableCell>
                      <TableCell style={{ fontVariantNumeric: 'tabular-nums' }}>{item.issueCode}</TableCell>
                      <TableCell>
                        <StatusPill tone={item.severity === 'S0' ? 'danger' : 'warn'}>{item.severity}</StatusPill>
                      </TableCell>
                      <TableCell>{ISSUE_STATUS_LABELS[item.status] ?? item.status}</TableCell>
                      <TableCell style={NUM_STYLE}>{item.stayDays}</TableCell>
                      <TableCell>
                        {item.exceededEscalationThreshold ? (
                          <StatusPill tone="danger">超阈值 ≥{limit}天</StatusPill>
                        ) : (
                          <StatusPill tone="ok">正常</StatusPill>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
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
    const overdueHours = thresholds?.reviewSignoffOverdueHours ?? 48;
    const sortedSignoffs = [...signoffs].sort((a, b) => Number(b.overdue) - Number(a.overdue));
    return (
      <div data-testid="rd-submodule-board-reviews" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <KpiStrip
          items={[
            { label: '待发起', value: summary.pending },
            { label: '会签中', value: summary.signing },
            { label: '已通过', value: summary.passed },
            { label: '首轮一次通过率', value: fmtPct(summary.firstPassRate) },
          ]}
        />
        <div style={CARD_STYLE}>
          <h3 style={TITLE_STYLE}>会签中超期评审</h3>
          <Table aria-label="会签中超期评审">
            <TableHeader>
              <TableRow>
                <TableHead>项目</TableHead>
                <TableHead>评审节点</TableHead>
                <TableHead style={NUM_STYLE}>轮次</TableHead>
                <TableHead>尚未表决评审人</TableHead>
                <TableHead style={NUM_STYLE}>已等待小时</TableHead>
                <TableHead>会签状态</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sortedSignoffs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                    当前无会签中评审
                  </TableCell>
                </TableRow>
              ) : (
                sortedSignoffs.map((row) => {
                  const maxHours = row.reviewers.reduce((max, r) => Math.max(max, r.stayHours), 0);
                  const names = row.reviewers.map((r) => r.reviewer || '未分配').join('、') || '—';
                  return (
                    <TableRow key={`${row.projectId}:${row.nodeKey}:${row.roundNo}`}>
                      <TableCell>{row.projectId}</TableCell>
                      <TableCell>{row.nodeKey}</TableCell>
                      <TableCell style={NUM_STYLE}>第 {row.roundNo} 轮</TableCell>
                      <TableCell>{names}</TableCell>
                      <TableCell style={NUM_STYLE}>{maxHours.toFixed(1)}</TableCell>
                      <TableCell>
                        {row.overdue ? (
                          <StatusPill tone="danger">超期 &gt;{overdueHours}小时</StatusPill>
                        ) : (
                          <StatusPill tone="info">会签中</StatusPill>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
        <div style={CARD_STYLE}>
          <h3 style={TITLE_STYLE}>近 14 天待发起关口排期</h3>
          <Table aria-label="近14天待发起关口排期">
            <TableHeader>
              <TableRow>
                <TableHead>项目</TableHead>
                <TableHead>评审节点</TableHead>
                <TableHead style={NUM_STYLE}>计划完成日期</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {upcomingGates.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={3} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                    近 14 天暂无待发起关口
                  </TableCell>
                </TableRow>
              ) : (
                upcomingGates.map((gate) => (
                  <TableRow key={`${gate.projectId}:${gate.nodeKey}`}>
                    <TableCell>{gate.projectId}</TableCell>
                    <TableCell>{gate.nodeKey}</TableCell>
                    <TableCell style={NUM_STYLE}>{gate.plannedEnd || '—'}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    );
  }

  if (module === 'risks' && data?.risks) {
    const { summary, highRisks, byLevelAndStage } = data.risks;
    const staleLimit = thresholds?.riskStaleDays ?? 14;
    return (
      <div data-testid="rd-submodule-board-risks" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <KpiStrip
          items={[
            { label: '风险总数', value: summary.total },
            { label: '敞口中', value: summary.exposed },
            { label: '已缓解', value: summary.mitigated },
            { label: '高风险未闭环', value: summary.openHigh },
          ]}
        />
        <div style={CARD_STYLE}>
          <h3 style={TITLE_STYLE}>高风险敞口清单</h3>
          <Table aria-label="高风险敞口清单">
            <TableHeader>
              <TableRow>
                <TableHead>项目</TableHead>
                <TableHead>风险编号</TableHead>
                <TableHead style={NUM_STYLE}>暴露天数</TableHead>
                <TableHead style={NUM_STYLE}>未更新天数</TableHead>
                <TableHead>跟进状态</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {highRisks.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                    暂无未闭环高风险敞口
                  </TableCell>
                </TableRow>
              ) : (
                highRisks.map((risk) => (
                  <TableRow key={`${risk.projectId}:${risk.riskCode}`}>
                    <TableCell>{risk.projectId}</TableCell>
                    <TableCell style={{ fontVariantNumeric: 'tabular-nums' }}>{risk.riskCode}</TableCell>
                    <TableCell style={NUM_STYLE}>{risk.exposureDays}</TableCell>
                    <TableCell style={NUM_STYLE}>{risk.staleDays}</TableCell>
                    <TableCell>
                      {risk.overdue ? (
                        <StatusPill tone="danger">超期 &gt;{staleLimit}天</StatusPill>
                      ) : (
                        <StatusPill tone="ok">正常</StatusPill>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
        <div style={CARD_STYLE}>
          <h3 style={TITLE_STYLE}>风险等级与阶段分布</h3>
          <Table aria-label="风险等级与阶段分布">
            <TableHeader>
              <TableRow>
                <TableHead>风险等级</TableHead>
                <TableHead>阶段分布</TableHead>
                <TableHead style={NUM_STYLE}>合计</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byLevelAndStage.map((group) => {
                const total = group.stages.reduce((acc, s) => acc + s.count, 0);
                return (
                  <TableRow key={group.level}>
                    <TableCell>{RISK_LEVEL_LABELS[group.level] ?? group.level}</TableCell>
                    <TableCell>
                      {group.stages.length
                        ? group.stages.map((s) => `${s.group} ${s.count}`).join('、')
                        : '—'}
                    </TableCell>
                    <TableCell style={NUM_STYLE}>{total}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </div>
    );
  }

  if (module === 'tasks' && data?.tasks) {
    const { summary, overdue, dueSoon, topByResponsible, topByStage } = data.tasks;
    const criticalTasks = [...overdue, ...dueSoon];
    return (
      <div data-testid="rd-submodule-board-tasks" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <KpiStrip
          items={[
            { label: '任务总数', value: summary.total },
            { label: '进行中', value: summary.inProgress },
            { label: '已完成', value: summary.completed },
            { label: '逾期任务', value: summary.overdueCount },
            { label: '阻塞任务', value: summary.blocked },
          ]}
        />
        <div style={CARD_STYLE}>
          <h3 style={TITLE_STYLE}>逾期与 3 天内到期关键任务</h3>
          <Table aria-label="逾期与3天内到期关键任务">
            <TableHeader>
              <TableRow>
                <TableHead>项目</TableHead>
                <TableHead>任务编号</TableHead>
                <TableHead>优先级</TableHead>
                <TableHead>阶段</TableHead>
                <TableHead>责任人</TableHead>
                <TableHead style={NUM_STYLE}>计划完成</TableHead>
                <TableHead>时效状态</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {criticalTasks.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} style={{ color: 'var(--muted-foreground)', textAlign: 'center' }}>
                    暂无逾期或 3 天内到期的关键任务
                  </TableCell>
                </TableRow>
              ) : (
                criticalTasks.map((task) => (
                  <TableRow key={`${task.projectId}:${task.taskCode}`}>
                    <TableCell>{task.projectId}</TableCell>
                    <TableCell style={{ fontVariantNumeric: 'tabular-nums' }}>{task.taskCode}</TableCell>
                    <TableCell>
                      <StatusPill tone={task.priority === 'P0' ? 'danger' : 'warn'}>{task.priority}</StatusPill>
                    </TableCell>
                    <TableCell>{task.phase || '—'}</TableCell>
                    <TableCell>{task.responsible || '未分配'}</TableCell>
                    <TableCell style={NUM_STYLE}>{task.plannedEnd}</TableCell>
                    <TableCell>
                      {task.remainingDays < 0 ? (
                        <StatusPill tone="danger">逾期 {Math.abs(task.remainingDays)} 天</StatusPill>
                      ) : (
                        <StatusPill tone="warn">剩余 {task.remainingDays} 天</StatusPill>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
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
