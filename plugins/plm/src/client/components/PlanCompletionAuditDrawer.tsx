import React, { useEffect, useState } from 'react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@soundworkbench/workbench-kit';
import { Button, EmptyState, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/table';
import {
  PLAN_REVIEWS,
  warningLevelForRate,
  type PlanCompletionSummary,
  type StageKey,
  type WarningLevel,
} from '../../shared/ipd/planCompletionRate';
import type { RdProject } from '../../shared/types';
import {
  fetchIpdStageBaseline,
  type StageBaselineChangeRecord,
  type StageBaselineResponse,
} from '../ipd/index';
import { errorText } from '../api/feedback';

export const PLAN_STAGE_LABELS: Readonly<Record<StageKey, string>> = {
  charter: '立项',
  concept: '概念',
  plan: '计划',
  develop: '开发',
  verify: '验证',
  release: '发布',
};

export const PLAN_STAGE_OPTIONS: ReadonlyArray<{ value: 'current' | StageKey; label: string }> = [
  { value: 'current', label: '当前阶段' },
  { value: 'charter', label: '立项' },
  { value: 'concept', label: '概念' },
  { value: 'plan', label: '计划' },
  { value: 'develop', label: '开发' },
  { value: 'verify', label: '验证' },
  { value: 'release', label: '发布' },
];

export function formatPlanRate(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return '—';
  return `${rate.toFixed(1)}%`;
}

export function resolveProjectGradeLabel(
  project: Pick<RdProject, 'lv' | 'projectGradeLabel'>,
): '公司级' | '部门级' {
  if (project.projectGradeLabel === '公司级' || project.projectGradeLabel === '部门级') {
    return project.projectGradeLabel;
  }
  return project.lv === '公司级' ? '公司级' : '部门级';
}

export function resolveWarningLevel(
  project: Pick<RdProject, 'warningLevel' | 'planCompletionRate'>,
): WarningLevel {
  if (project.warningLevel) return project.warningLevel;
  return warningLevelForRate(project.planCompletionRate ?? null);
}

export function warningLevelMeta(level: WarningLevel | null | undefined): {
  label: string;
  tone: 'info' | 'warn' | 'danger' | null;
} {
  if (level === 'level1') return { label: '一级预警', tone: 'danger' };
  if (level === 'level2') return { label: '二级预警', tone: 'warn' };
  if (level === 'level3') return { label: '三级预警', tone: 'info' };
  return { label: '—', tone: null };
}

export function resolveStageDates(
  project: Pick<RdProject, 'stageBaselines'>,
  stageKey: string,
  fallbackEnd?: string | null,
): { plannedEnd: string | null; actualEnd: string | null } {
  const normalizedKey = stageKey === 'pilot' ? 'verify' : stageKey;
  const baseline = project.stageBaselines?.find((b) => b.stageKey === normalizedKey);
  if (baseline) {
    return {
      plannedEnd: baseline.plannedEnd ?? null,
      actualEnd: baseline.actualEnd ?? null,
    };
  }
  return {
    plannedEnd: fallbackEnd ?? null,
    actualEnd: null,
  };
}

function formatScore(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return '—';
  return `${(Math.round(score * 10) / 10).toFixed(1)}%`;
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function explainItemReason(
  item: PlanCompletionSummary['items'][number],
  anomalies: readonly string[],
): string {
  if (!item.applicable) return '已裁剪/合并，不计分';
  if (item.missing) return '评审节点缺失，未计分';
  if (item.isPlaceholder) return '暂占位，不代表通过';
  if (item.passed && item.score != null) {
    return item.score >= 100 ? '按期通过（满分）' : '逾期通过（按期长折算）';
  }
  if (item.isCurrent && item.score != null) {
    return '当前评审已逾期（按截止日折算）';
  }
  const matchedAnomaly = anomalies.find((msg) => msg.includes(item.label));
  if (matchedAnomaly) return matchedAnomaly;
  return '未进入计分';
}

export type AuditDrawerProject = Pick<
  RdProject,
  | 'id'
  | 'n'
  | 'lv'
  | 'projectGradeLabel'
  | 'planCompletionRate'
  | 'warningLevel'
  | 'planCompletionSummary'
  | 'stageBaselines'
>;

export interface PlanCompletionAuditDrawerProps {
  open: boolean;
  project: AuditDrawerProject | null;
  initialTab?: 'audit' | 'changes';
  baselineData?: StageBaselineResponse | null;
  onClose: () => void;
}

export function PlanCompletionAuditDrawer({
  open,
  project,
  initialTab = 'audit',
  baselineData,
  onClose,
}: PlanCompletionAuditDrawerProps) {
  const [tab, setTab] = useState<'audit' | 'changes'>(initialTab);
  const [fetched, setFetched] = useState<StageBaselineResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || !project) return;
    if (baselineData && baselineData.projectId === project.id) {
      setFetched(baselineData);
      setLoadError(null);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setLoadError(null);
    fetchIpdStageBaseline(project.id, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setFetched(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) {
          setLoadError(errorText(err, '加载核算明细失败'));
          setLoading(false);
        }
      });
    return () => ctrl.abort();
  }, [open, project?.id, baselineData]);

  const activeData =
    baselineData && project && baselineData.projectId === project.id
      ? baselineData
      : fetched && project && fetched.projectId === project.id
        ? fetched
        : null;

  const summary: PlanCompletionSummary | null =
    activeData?.planCompletionSummary ?? project?.planCompletionSummary ?? null;
  const rate = activeData?.planCompletionRate ?? project?.planCompletionRate ?? summary?.rate ?? null;
  const warning = activeData?.warningLevel ?? (project ? resolveWarningLevel(project) : 'none');
  const warningInfo = warningLevelMeta(warning);
  const gradeLabel = activeData?.projectGradeLabel ?? (project ? resolveProjectGradeLabel(project) : '部门级');
  const changes: StageBaselineChangeRecord[] = activeData?.changes ?? [];
  const charterBaseline =
    (activeData?.stageBaselines ?? project?.stageBaselines)?.find((s) => s.stageKey === 'charter') ?? null;

  return (
    <Sheet open={open && Boolean(project)} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent
        side="right"
        data-plan-audit-drawer="true"
        style={{
          width: 'min(760px, 94vw)',
          maxWidth: '94vw',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          overflowY: 'auto',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <SheetTitle style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
              计划完成率核算明细
            </SheetTitle>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <StatusPill tone={gradeLabel === '公司级' ? 'warn' : 'quiet'}>{gradeLabel}</StatusPill>
              {warningInfo.tone ? (
                <StatusPill tone={warningInfo.tone}>{warningInfo.label}</StatusPill>
              ) : null}
            </div>
          </div>
          <SheetDescription style={{ margin: 0, fontSize: 13, color: 'var(--muted-foreground)' }}>
            {project ? `${project.n}（${project.id}）` : ''}
          </SheetDescription>
        </div>

        {/* Summary strip */}
        <div
          data-plan-audit-summary="true"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
            gap: 10,
            padding: '12px 16px',
            borderRadius: 'var(--radius-md, 8px)',
            border: '1px solid var(--border)',
            background: 'var(--muted)',
          }}
        >
          <div>
            <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>计划完成率</div>
            <div style={{ fontSize: 18, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
              {formatPlanRate(rate)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>预警等级</div>
            <div style={{ marginTop: 2 }}>
              {warningInfo.tone ? (
                <StatusPill tone={warningInfo.tone}>{warningInfo.label}</StatusPill>
              ) : (
                <span style={{ fontSize: 13, color: 'var(--muted-foreground)' }}>—</span>
              )}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>参与计分 / 占位</div>
            <div style={{ fontSize: 13, fontWeight: 500, fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>
              {summary ? `${summary.scoredCount}/${summary.totalCount} · 占位 ${summary.placeholderCount}` : '—'}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>起算基准日 T0</div>
            <div style={{ fontSize: 13, fontWeight: 500, fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>
              {summary?.t0 ?? '—'}
            </div>
          </div>
        </div>

        {loadError && (
          <div
            role="alert"
            style={{
              padding: '10px 12px',
              borderRadius: 'var(--radius-md, 8px)',
              border: '1px solid var(--border)',
              color: 'var(--destructive)',
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <span>{loadError}</span>
            {project && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setLoading(true);
                  setLoadError(null);
                  fetchIpdStageBaseline(project.id)
                    .then((res) => { setFetched(res); setLoading(false); })
                    .catch((err) => { setLoadError(errorText(err, '加载核算明细失败')); setLoading(false); });
                }}
              >
                重试
              </Button>
            )}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            role="tablist"
            aria-label="核算明细与变更记录"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: 3,
              borderRadius: 'var(--radius-md, 8px)',
              border: '1px solid var(--border)',
              background: 'var(--muted)',
              alignSelf: 'flex-start',
            }}
          >
            {([
              { key: 'audit', label: '核算明细' },
              { key: 'changes', label: '变更记录' },
            ] as const).map((item) => {
              const selected = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-audit-tab={item.key}
                  onClick={() => setTab(item.key)}
                  style={{
                    height: 28,
                    padding: '0 12px',
                    border: 0,
                    borderRadius: 'var(--radius-sm, 6px)',
                    background: selected ? 'var(--card)' : 'transparent',
                    color: selected ? 'var(--foreground)' : 'var(--muted-foreground)',
                    fontSize: 13,
                    fontWeight: selected ? 600 : 500,
                    cursor: 'pointer',
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {tab === 'audit' && (
          <div role="tabpanel" aria-label="核算明细" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {summary && summary.anomalies.length > 0 && (
              <div
                data-plan-audit-anomalies="true"
                role="status"
                style={{
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md, 8px)',
                  border: '1px solid var(--border)',
                  background: 'var(--card)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--destructive)' }}>
                  排期与基线异常（{summary.anomalies.length} 项）
                </div>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--foreground)' }}>
                  {summary.anomalies.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}

            {loading && !summary ? (
              <div role="status" style={{ fontSize: 13, color: 'var(--muted-foreground)', padding: '16px 0' }}>
                正在加载核算明细…
              </div>
            ) : !summary ? (
              <EmptyState title="暂无计划完成率核算数据" />
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <Table aria-label="6个正式评审核算明细">
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">评审节点</TableHead>
                      <TableHead scope="col">起算日 B</TableHead>
                      <TableHead scope="col">计划完成日 P</TableHead>
                      <TableHead scope="col">计算截止日 E</TableHead>
                      <TableHead scope="col">原始通过日</TableHead>
                      <TableHead scope="col" align="right">单项得分</TableHead>
                      <TableHead scope="col">计分原因</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {/* Charter review row: fixed non-scored origin */}
                    <TableRow data-audit-review-row="charter">
                      <TableCell>
                        <div style={{ fontWeight: 500 }}>{PLAN_REVIEWS[0].label}</div>
                        <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>立项</div>
                      </TableCell>
                      <TableCell style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        {summary.t0 ?? '—'}
                      </TableCell>
                      <TableCell style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        {charterBaseline?.plannedEnd ?? '—'}
                      </TableCell>
                      <TableCell style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>—</TableCell>
                      <TableCell style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        {charterBaseline?.actualEnd ?? '—'}
                      </TableCell>
                      <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        —
                      </TableCell>
                      <TableCell>
                        <StatusPill tone="quiet">仅作起点，不计分</StatusPill>
                      </TableCell>
                    </TableRow>

                    {/* 5 scored formal reviews */}
                    {summary.items.map((item) => {
                      const reason = explainItemReason(item, summary.anomalies);
                      const hasItemAnomaly = summary.anomalies.some((a) => a.includes(item.label));
                      return (
                        <TableRow key={item.stageKey} data-audit-review-row={item.stageKey}>
                          <TableCell>
                            <div style={{ fontWeight: 500 }}>{item.label}</div>
                            <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                              {PLAN_STAGE_LABELS[item.stageKey]}
                            </div>
                          </TableCell>
                          <TableCell style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            {item.base ?? '—'}
                          </TableCell>
                          <TableCell style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            {item.plannedEnd ?? '—'}
                          </TableCell>
                          <TableCell style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            {item.end ?? '—'}
                          </TableCell>
                          <TableCell style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            {item.passedAt ?? '—'}
                          </TableCell>
                          <TableCell align="right" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontWeight: 500 }}>
                            {formatScore(item.score)}
                          </TableCell>
                          <TableCell>
                            {item.isPlaceholder ? (
                              <StatusPill tone="info" data-placeholder-badge="true">暂占位，不代表通过</StatusPill>
                            ) : hasItemAnomaly ? (
                              <span style={{ fontSize: 12, color: 'var(--destructive)' }}>{reason}</span>
                            ) : (
                              <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{reason}</span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
          )}

          {tab === 'changes' && (
          <div role="tabpanel" aria-label="变更记录">
            {loading && !activeData ? (
              <div role="status" style={{ fontSize: 13, color: 'var(--muted-foreground)', padding: '16px 0' }}>
                正在加载变更记录…
              </div>
            ) : changes.length === 0 ? (
              <EmptyState title="暂无阶段基线手工变更记录" />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-plan-change-list="true">
                {changes.map((chg) => (
                  <div
                    key={String(chg.id)}
                    data-plan-change-item={String(chg.id)}
                    style={{
                      padding: '12px 16px',
                      borderRadius: 'var(--radius-md, 8px)',
                      border: '1px solid var(--border)',
                      background: 'var(--card)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 13 }}>
                          {PLAN_STAGE_LABELS[chg.stageKey] ?? chg.stageKey}阶段基线
                        </strong>
                        <StatusPill tone={chg.approved ? 'ok' : 'quiet'}>
                          {chg.approved ? '已审批' : '未审批'}
                        </StatusPill>
                        {chg.unapprovedChangeAnomaly && (
                          <StatusPill tone="danger" data-unapproved-anomaly="true">
                            公司级未经审批异常
                          </StatusPill>
                        )}
                      </div>
                      <span style={{ fontSize: 12, color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>
                        {chg.actorUserId || '未知操作人'} · {formatTimestamp(chg.createdAt)}
                      </span>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                        gap: 8,
                        fontSize: 12,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      <div>
                        <span style={{ color: 'var(--muted-foreground)' }}>计划完成日：</span>
                        <span>{chg.before?.plannedEnd ?? '—'} → {chg.after?.plannedEnd ?? '—'}</span>
                      </div>
                      <div>
                        <span style={{ color: 'var(--muted-foreground)' }}>实际完成日：</span>
                        <span>{chg.before?.actualEnd ?? '—'} → {chg.after?.actualEnd ?? '—'}</span>
                      </div>
                      <div>
                        <span style={{ color: 'var(--muted-foreground)' }}>完成率变化：</span>
                        <span>
                          {formatPlanRate(chg.before?.planCompletionRate)} → {formatPlanRate(chg.after?.planCompletionRate)}
                        </span>
                      </div>
                      <div>
                        <span style={{ color: 'var(--muted-foreground)' }}>单项得分：</span>
                        <span>
                          {formatScore(chg.before?.score)} → {formatScore(chg.after?.score)}
                        </span>
                      </div>
                    </div>

                    {chg.reason && (
                      <div style={{ fontSize: 12, color: 'var(--foreground)' }}>
                        <span style={{ color: 'var(--muted-foreground)' }}>变更原因：</span>
                        {chg.reason}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
