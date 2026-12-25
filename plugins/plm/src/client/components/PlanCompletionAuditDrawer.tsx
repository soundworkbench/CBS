import React, { useEffect, useMemo, useState } from 'react';
import {
  Button,
  CollectionView,
  DetailDrawer,
  EmptyState,
  StatusPill,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import type { PlanCompletionSummary } from '../../shared/ipd/planCompletionRate';
import type { RdProject } from '../../shared/types';
import { fetchIpdStageBaseline } from '../ipd/ipdEngineApi';
import type {
  StageBaselineChangeRecord,
  StageBaselineResponse,
} from '../ipd/ipdApiTypes';
import { errorText } from '../api/feedback';
import {
  formatPlanRate,
  PLAN_STAGE_LABELS,
  PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY,
  PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY,
  resolveProjectGradeLabel,
  resolveWarningLevel,
  stageTemplateKey,
  TREND_DEV_FLOW_TEMPLATE_KEY,
  warningLevelMeta,
} from '../../shared/projectStages';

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

const LIST_ONLY_MODES: readonly ['list'] = ['list'];
const AUDIT_EXPORTABLE = { fileName: '计划完成率核算明细.csv' } as const;

interface AuditReviewRow {
  id: string;
  stageKey: string;
  label: string;
  stageLabel: string;
  base: string;
  plannedEnd: string;
  end: string;
  passedAt: string;
  score: number | null;
  isCharter: boolean;
  isPlaceholder: boolean;
  hasAnomaly: boolean;
  reason: string;
}

const getAuditRowId = (row: AuditReviewRow) => row.id;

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
> & Partial<Pick<RdProject, 'templateKey' | 'tpl'>>;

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
  const resolvedTemplateKey = project
    ? stageTemplateKey({ templateKey: project.templateKey, tpl: project.tpl ?? '' })
    : undefined;
  const isTrendDev = resolvedTemplateKey === TREND_DEV_FLOW_TEMPLATE_KEY;
  const publicTask = resolvedTemplateKey === PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY;
  const isProductImprovement = resolvedTemplateKey === PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY;
  const showCharterRow = !isTrendDev && !isProductImprovement;
  const visibleItems = summary
    ? (isProductImprovement ? summary.items.filter((item) => item.stageKey !== 'concept') : summary.items)
    : [];
  const auditTableLabel = isTrendDev
    ? '5个正式评审核算明细'
    : isProductImprovement
      ? '4个正式评审核算明细'
      : '6个正式评审核算明细';
  const scoringScopeBadge = isTrendDev
    ? '趋势开发 · 5评审计分'
    : isProductImprovement
      ? '产品改进 · 4评审计分'
      : null;

  const auditRows = useMemo<AuditReviewRow[]>(() => {
    if (!summary) return [];
    const rows: AuditReviewRow[] = [];
    if (showCharterRow) {
      rows.push({
        id: 'charter',
        stageKey: 'charter',
        label: '任务书评审',
        stageLabel: '立项',
        base: summary.t0 ?? '—',
        plannedEnd: charterBaseline?.plannedEnd ?? '—',
        end: '—',
        passedAt: charterBaseline?.actualEnd ?? '—',
        score: null,
        isCharter: true,
        isPlaceholder: false,
        hasAnomaly: false,
        reason: '仅作起点，不计分',
      });
    }
    for (const item of visibleItems) {
      rows.push({
        id: item.stageKey,
        stageKey: item.stageKey,
        label: item.label,
        stageLabel: PLAN_STAGE_LABELS[item.stageKey],
        base: item.base ?? '—',
        plannedEnd: item.plannedEnd ?? '—',
        end: item.end ?? '—',
        passedAt: item.passedAt ?? '—',
        score: item.score ?? null,
        isCharter: false,
        isPlaceholder: Boolean(item.isPlaceholder),
        hasAnomaly: summary.anomalies.some((a) => a.includes(item.label)),
        reason: explainItemReason(item, summary.anomalies),
      });
    }
    return rows;
  }, [charterBaseline?.actualEnd, charterBaseline?.plannedEnd, showCharterRow, summary, visibleItems]);

  const auditColumns = useMemo<readonly CollectionColumnOption<AuditReviewRow>[]>(
    () => [
      {
        key: 'label',
        label: '评审节点',
        primary: true,
        minWidth: 140,
        filter: 'text',
        filterValueGetter: (row) => `${row.label} ${row.stageLabel}`,
        render: (row) => (
          <div data-audit-review-row={row.stageKey}>
            <div style={{ fontWeight: 500 }}>{row.label}</div>
            <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{row.stageLabel}</div>
          </div>
        ),
      },
      {
        key: 'base',
        label: '起算日 B',
        width: 112,
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (row) => row.base,
        render: (row) => (
          <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{row.base}</span>
        ),
      },
      {
        key: 'plannedEnd',
        label: '计划完成日 P',
        width: 116,
        minWidth: 104,
        filter: 'text',
        filterValueGetter: (row) => row.plannedEnd,
        render: (row) => (
          <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{row.plannedEnd}</span>
        ),
      },
      {
        key: 'end',
        label: '计算截止日 E',
        width: 116,
        minWidth: 104,
        filter: 'text',
        filterValueGetter: (row) => row.end,
        render: (row) => (
          <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{row.end}</span>
        ),
      },
      {
        key: 'passedAt',
        label: '原始通过日',
        width: 112,
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (row) => row.passedAt,
        render: (row) => (
          <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{row.passedAt}</span>
        ),
      },
      {
        key: 'score',
        label: '单项得分',
        align: 'right',
        width: 96,
        minWidth: 88,
        filter: 'number',
        filterValueGetter: (row) => row.score,
        render: (row) => (
          <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontWeight: 500 }}>
            {formatScore(row.score)}
          </span>
        ),
      },
      {
        key: 'reason',
        label: '计分原因',
        minWidth: 170,
        filter: 'text',
        filterValueGetter: (row) => row.reason,
        render: (row) => {
          if (row.isCharter) {
            return <StatusPill tone="quiet">仅作起点，不计分</StatusPill>;
          }
          if (row.isPlaceholder) {
            return (
              <span data-placeholder-badge="true">
                <StatusPill tone="info">暂占位，不代表通过</StatusPill>
              </span>
            );
          }
          return (
            <span style={{ fontSize: 12, color: row.hasAnomaly ? 'var(--destructive)' : 'var(--muted-foreground)' }}>
              {row.reason}
            </span>
          );
        },
      },
    ],
    [],
  );

  return (
    <DetailDrawer
      open={open && Boolean(project)}
      onOpenChange={(next) => { if (!next) onClose(); }}
      size="xl"
      code={project?.id}
      status={
        <div
          data-plan-audit-status="true"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
        >
          <StatusPill tone={gradeLabel === '公司级' ? 'warn' : 'quiet'}>{gradeLabel}</StatusPill>
          {scoringScopeBadge ? (
            <span data-plan-scoring-scope="true">
              <StatusPill tone="info">{scoringScopeBadge}</StatusPill>
            </span>
          ) : null}
          {warningInfo.tone ? (
            <StatusPill tone={warningInfo.tone}>{warningInfo.label}</StatusPill>
          ) : null}
          {!publicTask && summary && summary.changeCount > 0 ? (
            <span data-plan-audit-discount-pill="true">
              <StatusPill tone="warn">
                变更 {summary.changeCount} 次 · ×{summary.changeFactor}^{summary.changeCount}
              </StatusPill>
            </span>
          ) : null}
        </div>
      }
      title="计划完成率核算明细"
      description={project ? `${project.n}（${project.id}）` : undefined}
    >
      <div
        data-plan-audit-drawer="true"
        style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
      >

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
              {publicTask ? '不计入考核' : formatPlanRate(rate)}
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
          {!publicTask && summary && summary.changeCount > 0 && (
            <div data-plan-audit-discount="true">
              <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>变更折算（3.22 研发评审后 {summary.changeCount} 次）</div>
              <div style={{ fontSize: 13, fontWeight: 500, fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>
                {formatPlanRate(summary.baseRate)} × {summary.changeFactor}^{summary.changeCount} = {formatPlanRate(summary.rate)}
              </div>
            </div>
          )}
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

            {publicTask ? (
              <EmptyState title="公共研发任务流程无需正式评审，不计入计划完成率考核" />
            ) : !summary && !loading ? (
              <EmptyState title="暂无计划完成率核算数据" />
            ) : (
              <CollectionView<AuditReviewRow>
                label={auditTableLabel}
                manual
                items={auditRows}
                getItemId={getAuditRowId}
                totalCount={auditRows.length}
                columns={auditColumns}
                modes={LIST_ONLY_MODES}
                defaultDisplayMode="list"
                tableEngine="grid"
                density="compact"
                exportable={AUDIT_EXPORTABLE}
                loading={loading && !summary}
                loadingMessage="正在加载核算明细…"
                emptyTitle="暂无计划完成率核算数据"
              />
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
                          <span data-unapproved-anomaly="true">
                            <StatusPill tone="danger">公司级未经审批异常</StatusPill>
                          </span>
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
      </div>
    </DetailDrawer>
  );
}
