import { personName } from '../../shared/ipd-ops/person';
import React from 'react';
import { StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { Calendar, ChevronDown, ChevronRight } from 'lucide-react';
import {
  IPD_TASK_STATUS_LABELS,
  type IpdTaskRecord,
  type IpdTaskStatus,
} from '../../shared/ipd-ops/index';
import { LedgerFooter } from './ipdWave2bStyles';
import { NEUTRAL_BORDER } from './sharedStyles';

const CANONICAL_PHASE_ORDER = ['概念', '计划', '开发', '验证', '试产', '发布'] as const;
const ONE_DAY_MS = 86_400_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseIsoDateMs(value: string | null | undefined): number | null {
  if (!value || !ISO_DATE_RE.test(value.trim())) return null;
  const [yStr, mStr, dStr] = value.trim().split('-');
  const y = Number.parseInt(yStr ?? '', 10);
  const m = Number.parseInt(mStr ?? '', 10);
  const d = Number.parseInt(dStr ?? '', 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const ms = Date.UTC(y, m - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return ms;
}

export function formatUtcIsoDate(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface ProjectScheduleTaskBar {
  task: IpdTaskRecord;
  scheduled: boolean;
  startMs: number | null;
  endMs: number | null;
  leftPct: number | null;
  widthPct: number | null;
  progressPct: number | null;
  dateLabel: string;
}

export interface ProjectSchedulePhaseGroup {
  phase: string;
  tasks: ProjectScheduleTaskBar[];
  scheduledCount: number;
  doneCount: number;
}

export interface ProjectScheduleModel {
  groups: ProjectSchedulePhaseGroup[];
  minDateMs: number | null;
  maxDateMs: number | null;
  ticks: Array<{ label: string; pct: number }>;
  scheduledCount: number;
  unscheduledCount: number;
  doneCount: number;
  totalCount: number;
}

export function buildProjectScheduleModel(tasks: readonly IpdTaskRecord[]): ProjectScheduleModel {
  const parsed = tasks.map((task) => {
    const s = parseIsoDateMs(task.plannedStart);
    const e = parseIsoDateMs(task.plannedEnd);
    let startMs: number | null = null;
    let endMs: number | null = null;
    let dateLabel = '待排期';
    if (s !== null && e !== null) {
      startMs = Math.min(s, e);
      endMs = Math.max(s, e);
      dateLabel = `${task.plannedStart} ~ ${task.plannedEnd}`;
    } else if (s !== null) {
      startMs = s;
      endMs = s;
      dateLabel = `${task.plannedStart} ~ 待定`;
    } else if (e !== null) {
      startMs = e;
      endMs = e;
      dateLabel = `待定 ~ ${task.plannedEnd}`;
    }
    let progressPct: number | null = null;
    if (task.status === 'done') {
      progressPct = 100;
    } else if (task.status === 'cancelled') {
      progressPct = 0;
    } else if (
      typeof task.estimatedHours === 'number' &&
      task.estimatedHours > 0 &&
      typeof task.loggedHours === 'number' &&
      task.loggedHours >= 0
    ) {
      progressPct = Math.min(100, Math.round((task.loggedHours / task.estimatedHours) * 100));
    }
    return {
      task,
      scheduled: startMs !== null && endMs !== null,
      startMs,
      endMs,
      progressPct,
      dateLabel,
    };
  });

  const scheduledEntries = parsed.filter((entry) => entry.scheduled);
  const minDateMs =
    scheduledEntries.length > 0
      ? Math.min(...scheduledEntries.map((entry) => entry.startMs!))
      : null;
  const maxDateMs =
    scheduledEntries.length > 0
      ? Math.max(...scheduledEntries.map((entry) => entry.endMs!))
      : null;

  const spanMs =
    minDateMs !== null && maxDateMs !== null
      ? Math.max(ONE_DAY_MS, maxDateMs - minDateMs + ONE_DAY_MS)
      : 0;

  const ticks: Array<{ label: string; pct: number }> = [];
  if (minDateMs !== null && maxDateMs !== null) {
    const tickCount = 5;
    for (let i = 0; i < tickCount; i += 1) {
      const ratio = i / (tickCount - 1);
      const tickMs = minDateMs + Math.round((maxDateMs - minDateMs) * ratio);
      ticks.push({ label: formatUtcIsoDate(tickMs), pct: ratio * 100 });
    }
  }

  const buckets = new Map<string, ProjectScheduleTaskBar[]>();
  for (const entry of parsed) {
    const phaseName = entry.task.phase?.trim() || '未分阶段';
    let leftPct: number | null = null;
    let widthPct: number | null = null;
    if (entry.scheduled && minDateMs !== null && spanMs > 0) {
      const rawLeft = ((entry.startMs! - minDateMs) / spanMs) * 100;
      const rawWidth = ((entry.endMs! - entry.startMs! + ONE_DAY_MS) / spanMs) * 100;
      leftPct = Math.max(0, Math.min(97, Math.round(rawLeft * 10) / 10));
      widthPct = Math.max(3, Math.min(100 - leftPct, Math.round(rawWidth * 10) / 10));
    }
    const bar: ProjectScheduleTaskBar = {
      task: entry.task,
      scheduled: entry.scheduled,
      startMs: entry.startMs,
      endMs: entry.endMs,
      leftPct,
      widthPct,
      progressPct: entry.progressPct,
      dateLabel: entry.dateLabel,
    };
    const list = buckets.get(phaseName) ?? [];
    list.push(bar);
    buckets.set(phaseName, list);
  }

  const phaseOrder: string[] = [];
  for (const canonical of CANONICAL_PHASE_ORDER) {
    if (buckets.has(canonical)) phaseOrder.push(canonical);
  }
  for (const key of buckets.keys()) {
    if (!phaseOrder.includes(key)) phaseOrder.push(key);
  }

  const groups: ProjectSchedulePhaseGroup[] = phaseOrder.map((phase) => {
    const phaseBars = buckets.get(phase) ?? [];
    phaseBars.sort((a, b) => {
      if (a.scheduled !== b.scheduled) return a.scheduled ? -1 : 1;
      if (a.startMs !== null && b.startMs !== null && a.startMs !== b.startMs) {
        return a.startMs - b.startMs;
      }
      return a.task.id - b.task.id;
    });
    return {
      phase,
      tasks: phaseBars,
      scheduledCount: phaseBars.filter((b) => b.scheduled).length,
      doneCount: phaseBars.filter((b) => b.task.status === 'done').length,
    };
  });

  const doneCount = parsed.filter((p) => p.task.status === 'done').length;
  return {
    groups,
    minDateMs,
    maxDateMs,
    ticks,
    scheduledCount: scheduledEntries.length,
    unscheduledCount: parsed.length - scheduledEntries.length,
    doneCount,
    totalCount: parsed.length,
  };
}

const SCHEDULE_STATUS_TONE: Record<IpdTaskStatus, 'ok' | 'info' | 'warn' | 'danger' | 'quiet'> = {
  done: 'ok',
  in_progress: 'info',
  blocked: 'danger',
  todo: 'quiet',
  cancelled: 'quiet',
};

function scheduleBarColor(status: IpdTaskStatus): string {
  if (status === 'done') return 'var(--sw-success, var(--chart-2))';
  if (status === 'blocked') return 'var(--destructive)';
  if (status === 'in_progress') return 'var(--primary)';
  if (status === 'cancelled') return 'var(--border)';
  return 'var(--muted-foreground)';
}

export interface TasksScheduleSectionProps {
  scheduleModel: ProjectScheduleModel;
  loading: boolean;
  readOnly: boolean;
  collapsedPhases: Record<string, boolean>;
  onTogglePhase: (phase: string) => void;
  onSelectTask: (task: IpdTaskRecord) => void;
}

export function TasksScheduleSection({
  scheduleModel,
  loading,
  readOnly,
  collapsedPhases,
  onTogglePhase,
  onSelectTask,
}: TasksScheduleSectionProps) {
  return (
    <div
      data-tasks-schedule-view="true"
      role="region"
      aria-label="项目阶段排期时间轴"
      style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          padding: '10px 14px',
          borderBottom: NEUTRAL_BORDER,
          background: 'var(--muted)',
          fontSize: 12.5,
          color: 'var(--muted-foreground)',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Calendar size={14} aria-hidden="true" />
          <span>
            共 <strong style={{ color: 'var(--foreground)' }}>{scheduleModel.totalCount}</strong> 项任务
            {' · '}已排期 <strong style={{ color: 'var(--foreground)' }}>{scheduleModel.scheduledCount}</strong> 项
            {' · '}待排期 <strong style={{ color: 'var(--foreground)' }}>{scheduleModel.unscheduledCount}</strong> 项
            {' · '}已完成 <strong style={{ color: 'var(--foreground)' }}>{scheduleModel.doneCount}</strong> 项
          </span>
        </span>
        {scheduleModel.minDateMs !== null && scheduleModel.maxDateMs !== null ? (
          <span data-schedule-range="true" style={{ fontVariantNumeric: 'tabular-nums' }}>
            计划窗口：{formatUtcIsoDate(scheduleModel.minDateMs)} ~ {formatUtcIsoDate(scheduleModel.maxDateMs)}
          </span>
        ) : (
          <span data-schedule-range="unscheduled">
            当前筛选任务均未设定计划起止日期（待排期）
          </span>
        )}
      </div>

      {loading ? (
        <div className="rd-empty-cell" role="status">正在加载项目排期数据…</div>
      ) : scheduleModel.groups.length === 0 ? (
        <div className="rd-empty-cell">当前筛选条件下暂无任务排期记录</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 720 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(240px, 320px) 1fr',
                borderBottom: NEUTRAL_BORDER,
                background: 'var(--card)',
                fontSize: 12,
                color: 'var(--muted-foreground)',
              }}
            >
              <div style={{ padding: '8px 14px', fontWeight: 600, borderRight: NEUTRAL_BORDER }}>
                IPD 阶段 / 任务
              </div>
              <div style={{ position: 'relative', padding: '8px 14px', minHeight: 34 }}>
                {scheduleModel.ticks.length > 0 ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontVariantNumeric: 'tabular-nums' }}>
                    {scheduleModel.ticks.map((tick, idx) => (
                      <span key={`${tick.label}-${idx}`} data-schedule-tick={tick.label}>
                        {tick.label}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span>时间轴（待补充计划起止日期）</span>
                )}
              </div>
            </div>

            {scheduleModel.groups.map((group) => {
              const isCollapsed = Boolean(collapsedPhases[group.phase]);
              return (
                <div key={group.phase} data-schedule-phase={group.phase}>
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    data-schedule-phase-toggle={group.phase}
                    onClick={() => onTogglePhase(group.phase)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 14px',
                      border: 0,
                      borderBottom: NEUTRAL_BORDER,
                      background: 'color-mix(in srgb, var(--muted) 55%, var(--card))',
                      color: 'var(--foreground)',
                      fontSize: 12.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {isCollapsed ? (
                        <ChevronRight size={14} aria-hidden="true" />
                      ) : (
                        <ChevronDown size={14} aria-hidden="true" />
                      )}
                      <span>{group.phase}</span>
                      <StatusPill tone="quiet">{group.tasks.length} 项</StatusPill>
                    </span>
                    <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--muted-foreground)' }}>
                      已排期 {group.scheduledCount}/{group.tasks.length} · 已完成 {group.doneCount}
                    </span>
                  </button>

                  {!isCollapsed &&
                    group.tasks.map((bar) => {
                      const { task } = bar;
                      const barColor = scheduleBarColor(task.status);
                      return (
                        <div
                          key={task.id}
                          data-schedule-task-row={task.taskCode}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'minmax(240px, 320px) 1fr',
                            borderBottom: NEUTRAL_BORDER,
                            background: 'var(--card)',
                            alignItems: 'center',
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (!readOnly) onSelectTask(task);
                            }}
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 4,
                              padding: '10px 14px',
                              border: 0,
                              borderRight: NEUTRAL_BORDER,
                              background: 'transparent',
                              textAlign: 'left',
                              cursor: readOnly ? 'default' : 'pointer',
                              minWidth: 0,
                            }}
                          >
                            <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                              <span
                                style={{
                                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                                  fontSize: 12,
                                  color: 'var(--muted-foreground)',
                                  flexShrink: 0,
                                }}
                              >
                                {task.taskCode}
                              </span>
                              <span
                                style={{
                                  fontSize: 13,
                                  fontWeight: 500,
                                  color: 'var(--foreground)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title={task.title}
                              >
                                {task.title}
                              </span>
                            </span>
                            <span
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                flexWrap: 'wrap',
                                fontSize: 12,
                                color: 'var(--muted-foreground)',
                              }}
                            >
                              <StatusPill tone={SCHEDULE_STATUS_TONE[task.status]}>
                                {IPD_TASK_STATUS_LABELS[task.status]}
                              </StatusPill>
                              <span>{personName(task.assigneeName) || '待分配'}</span>
                              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{bar.dateLabel}</span>
                            </span>
                          </button>

                          <div
                            style={{
                              position: 'relative',
                              padding: '10px 14px',
                              minHeight: 46,
                              display: 'flex',
                              alignItems: 'center',
                            }}
                          >
                            {bar.scheduled && bar.leftPct !== null && bar.widthPct !== null ? (
                              <div style={{ position: 'relative', width: '100%', height: 26 }}>
                                <button
                                  type="button"
                                  data-schedule-bar={task.taskCode}
                                  data-schedule-status={task.status}
                                  aria-label={`${task.title} ${bar.dateLabel} ${IPD_TASK_STATUS_LABELS[task.status]}`}
                                  title={`${task.taskCode} ${task.title}｜${bar.dateLabel}｜${IPD_TASK_STATUS_LABELS[task.status]}${bar.progressPct !== null ? ` (${bar.progressPct}%)` : ''}`}
                                  onClick={() => {
                                    if (!readOnly) onSelectTask(task);
                                  }}
                                  style={{
                                    position: 'absolute',
                                    left: `${bar.leftPct}%`,
                                    width: `${bar.widthPct}%`,
                                    minWidth: 16,
                                    height: 24,
                                    top: 1,
                                    borderRadius: 'var(--radius-sm, 6px)',
                                    border: `1px solid ${barColor}`,
                                    background: `color-mix(in srgb, ${barColor} 20%, var(--card))`,
                                    overflow: 'hidden',
                                    padding: '0 6px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    cursor: readOnly ? 'default' : 'pointer',
                                    color: 'var(--foreground)',
                                    fontSize: 12,
                                  }}
                                >
                                  {bar.progressPct !== null && bar.progressPct > 0 && (
                                    <span
                                      aria-hidden="true"
                                      data-schedule-progress={bar.progressPct}
                                      style={{
                                        position: 'absolute',
                                        inset: 0,
                                        width: `${bar.progressPct}%`,
                                        background: `color-mix(in srgb, ${barColor} 42%, transparent)`,
                                        pointerEvents: 'none',
                                      }}
                                    />
                                  )}
                                  <span
                                    style={{
                                      position: 'relative',
                                      zIndex: 1,
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {task.title}
                                  </span>
                                  {bar.progressPct !== null && (
                                    <span
                                      style={{
                                        position: 'relative',
                                        zIndex: 1,
                                        marginLeft: 6,
                                        flexShrink: 0,
                                        fontVariantNumeric: 'tabular-nums',
                                        fontWeight: 600,
                                      }}
                                    >
                                      {bar.progressPct}%
                                    </span>
                                  )}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                data-schedule-unscheduled={task.taskCode}
                                onClick={() => {
                                  if (!readOnly) onSelectTask(task);
                                }}
                                style={{
                                  border: 0,
                                  background: 'transparent',
                                  padding: 0,
                                  cursor: readOnly ? 'default' : 'pointer',
                                }}
                              >
                                <StatusPill tone="warn">待排期</StatusPill>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <LedgerFooter
        summary={`项目排期视图 · 共 ${scheduleModel.totalCount} 项（已排期 ${scheduleModel.scheduledCount} / 待排期 ${scheduleModel.unscheduledCount}）`}
      />
    </div>
  );
}
