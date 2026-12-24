import {
  warningLevelForRate,
  type StageKey,
  type WarningLevel,
} from '../../shared/ipd/planCompletionRate';
import type { RdProject } from '../../shared/types';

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
