import { z } from 'zod';

export const CAPACITY_DEPT_CODES = [
  'measurement',
  'hardware',
  'embedded',
  'mechanical',
  'software',
  'test_qa',
  'pm_pmo',
] as const;

export type CapacityDeptCode = (typeof CAPACITY_DEPT_CODES)[number];

export interface CapacityDeptMeta {
  code: CapacityDeptCode;
  name: string;
  defaultHoursPerFte: number;
  aliases: readonly string[];
}

export const DEFAULT_MONTHLY_HOURS_PER_FTE = 168;
export const DEFAULT_HOURS_PER_TASK_WORKDAY = 8;
export const DEFAULT_HEATMAP_MONTHS = 6;

export const CAPACITY_DEPT_META: Readonly<Record<CapacityDeptCode, CapacityDeptMeta>> = {
  measurement: {
    code: 'measurement',
    name: '测量组',
    defaultHoursPerFte: DEFAULT_MONTHLY_HOURS_PER_FTE,
    aliases: ['测量', '测量组', '测量工程', '计量', 'measurement'],
  },
  hardware: {
    code: 'hardware',
    name: '硬件组',
    defaultHoursPerFte: DEFAULT_MONTHLY_HOURS_PER_FTE,
    aliases: ['硬件', '硬件组', '硬件工程', '电路', 'pcb', 'hardware'],
  },
  embedded: {
    code: 'embedded',
    name: '嵌入式组',
    defaultHoursPerFte: DEFAULT_MONTHLY_HOURS_PER_FTE,
    aliases: ['嵌入式', '嵌入式组', '固件', 'fpga', 'mcu', 'embedded', 'firmware'],
  },
  mechanical: {
    code: 'mechanical',
    name: '结构组',
    defaultHoursPerFte: DEFAULT_MONTHLY_HOURS_PER_FTE,
    aliases: ['结构', '结构组', '机械', '工业设计', 'mechanical'],
  },
  software: {
    code: 'software',
    name: '软件与算法组',
    defaultHoursPerFte: DEFAULT_MONTHLY_HOURS_PER_FTE,
    aliases: ['软件', '算法', '软件组', '软件与算法组', '上位机', '前端', '后端', 'software', 'algorithm'],
  },
  test_qa: {
    code: 'test_qa',
    name: '测试与质量组',
    defaultHoursPerFte: DEFAULT_MONTHLY_HOURS_PER_FTE,
    aliases: ['测试', '质量', '测试组', '测试与质量组', '验证', 'dqa', 'sqe', 'qa', 'test', 'test_qa'],
  },
  pm_pmo: {
    code: 'pm_pmo',
    name: '项目管理(PMO)',
    defaultHoursPerFte: DEFAULT_MONTHLY_HOURS_PER_FTE,
    aliases: ['pmo', 'pm', 'pm_pmo', 'pdt', 'lpdt', '项目管理', '项目经理'],
  },
};

export const UTILIZATION_BANDS = [
  'under_70',
  'optimal_70_95',
  'tight_95_105',
  'overloaded_gt105',
] as const;

export type UtilizationBand = (typeof UTILIZATION_BANDS)[number];

export const UTILIZATION_BAND_LABELS: Readonly<Record<UtilizationBand, string>> = {
  under_70: '低负荷 (<70%)',
  optimal_70_95: '健康区间 (70%-95%)',
  tight_95_105: '紧平衡 (95%-105%)',
  overloaded_gt105: '超载告警 (>105%)',
};

export const BASELINE_GATE_CODES = ['CDCP', 'PDCP', 'TR3', 'TR4'] as const;
export type BaselineGateCode = (typeof BASELINE_GATE_CODES)[number];

export const BASELINE_GATE_LABELS: Readonly<Record<BaselineGateCode, string>> = {
  CDCP: 'CDCP 概念决策评审',
  PDCP: 'PDCP 计划决策评审',
  TR3: 'TR3 概要设计评审',
  TR4: 'TR4 模块与原型评审',
};

export const YEAR_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const POSITIVE_BIGINT_STRING_REGEX = /^[1-9]\d{0,18}$/;
export const MAX_PG_BIGINT_VALUE = 9223372036854775807n;

export type BigIntId = number | string;

export function isValidPositiveBigIntString(raw: string): boolean {
  if (!POSITIVE_BIGINT_STRING_REGEX.test(raw)) return false;
  const parsed = BigInt(raw);
  return parsed >= 1n && parsed <= MAX_PG_BIGINT_VALUE;
}

/**
 * Strict BIGINT ID schema: accepts safe positive JS integers or exact positive
 * PostgreSQL BIGINT decimal strings (up to INT64_MAX), preserving exact decimal
 * string form without ever calling `z.coerce.number()`.
 */
export const PositiveBigIntIdSchema = z
  .union([z.number(), z.string()])
  .superRefine((val, ctx) => {
    if (typeof val === 'number') {
      if (!Number.isSafeInteger(val) || val <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'ID 必须是正安全整数（超出 Number.MAX_SAFE_INTEGER 请传十进制字符串）',
        });
      }
      return;
    }
    const trimmed = val.trim();
    if (!isValidPositiveBigIntString(trimmed)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'ID 必须是合法 PostgreSQL BIGINT 正整数十进制字符串',
      });
    }
  })
  .transform((val): string => (typeof val === 'number' ? String(val) : val.trim()));

// ==================== Zod Schemas ====================

export const CapacityBudgetUpsertSchema = z.object({
  deptCode: z.enum(CAPACITY_DEPT_CODES),
  deptName: z.string().trim().min(1).max(120).optional(),
  yearMonth: z.string().trim().regex(YEAR_MONTH_REGEX, '月份格式必须为 YYYY-MM'),
  headcountFte: z.coerce
    .number()
    .refine((v) => Number.isFinite(v) && v > 0 && v <= 500, 'FTE 人力数必须大于 0 且不超过 500'),
  availableHours: z.coerce
    .number()
    .refine((v) => Number.isFinite(v) && v > 0 && v <= 200_000, '月度可用工时必须大于 0 且不超过 200000')
    .optional(),
  lockVersion: z.coerce.number().int().positive().optional(),
});

export type CapacityBudgetUpsertInput = z.infer<typeof CapacityBudgetUpsertSchema>;

export const ScheduleBaselineFreezeSchema = z
  .object({
    projectId: PositiveBigIntIdSchema.optional(),
    projectCode: z.string().trim().min(1).max(128).optional(),
    gateCode: z.enum(BASELINE_GATE_CODES).default('PDCP'),
    baselineTag: z
      .string()
      .trim()
      .min(2, '基线标签至少 2 个字符')
      .max(64, '基线标签不超过 64 个字符')
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, '基线标签仅允许字母、数字、点、下划线和连字符')
      .optional(),
    notes: z.string().trim().max(1000, '基线说明不超过 1000 字').optional().default(''),
  })
  .refine((v) => v.projectId !== undefined || Boolean(v.projectCode), {
    message: '必须提供 projectId 或 projectCode',
    path: ['projectId'],
  });

export type ScheduleBaselineFreezeInput = z.input<typeof ScheduleBaselineFreezeSchema>;

// ==================== Domain Records & Responses ====================

export interface DeptCapacityBudgetRecord {
  id: number;
  deptCode: CapacityDeptCode;
  deptName: string;
  yearMonth: string;
  headcountFte: number;
  availableHours: number;
  lockVersion: number;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface CapacityProjectAllocation {
  projectId: string;
  projectName: string;
  loggedHours: number;
  plannedHours: number;
  totalHours: number;
  sharePct: number;
}

export interface CapacityHeatmapCell {
  deptCode: CapacityDeptCode;
  deptName: string;
  yearMonth: string;
  budgetId: number | null;
  budgetLockVersion: number | null;
  budgetConfigured: boolean;
  headcountFte: number;
  availableHours: number;
  loggedHours: number;
  plannedHours: number;
  totalDemandHours: number;
  utilizationPct: number | null;
  band: UtilizationBand;
  isOverloaded: boolean;
  configHint: string | null;
  topProjects: CapacityProjectAllocation[];
}

export interface CapacityHeatmapDepartmentRow {
  deptCode: CapacityDeptCode;
  deptName: string;
  cells: CapacityHeatmapCell[];
  avgUtilizationPct: number | null;
  overloadedMonthCount: number;
  unconfiguredMonthCount: number;
}

export interface CapacityHeatmapSummary {
  totalDepartments: number;
  totalCells: number;
  configuredCells: number;
  unconfiguredCells: number;
  overloadedCells: number;
  severeOverloadedCells: number;
  peakUtilizationPct: number | null;
  peakCell: {
    deptCode: CapacityDeptCode;
    deptName: string;
    yearMonth: string;
    utilizationPct: number;
  } | null;
  degradedSources: string[];
}

export interface CapacityHeatmapResponse {
  startMonth: string;
  months: string[];
  departments: CapacityHeatmapDepartmentRow[];
  summary: CapacityHeatmapSummary;
}

export interface CapacityBudgetsListResponse {
  items: DeptCapacityBudgetRecord[];
  total: number;
}

// ==================== Schedule Baseline Types ====================

export interface BaselineMilestoneSnapshot {
  nodeCode: string;
  nodeKey: string;
  nodeName: string;
  stageLabel: string;
  baselinePlannedEnd: string | null;
  baselineStatus?: string;
}

export interface ProjectScheduleBaselineRecord {
  id: BigIntId;
  projectId: BigIntId;
  projectCode: string;
  projectName: string;
  baselineTag: string;
  gateCode: BaselineGateCode;
  milestones: BaselineMilestoneSnapshot[];
  frozenAt: string;
  frozenByUserId: string;
  frozenByName: string;
  isActive: boolean;
  notes: string;
  createdAt: string;
}

export interface ProjectScheduleBaselineSummary {
  id: BigIntId;
  projectId: BigIntId;
  projectCode: string;
  projectName: string;
  baselineTag: string;
  gateCode: BaselineGateCode;
  milestoneCount: number;
  frozenAt: string;
  frozenByName: string;
  isActive: boolean;
  notes: string;
}

export interface BaselineProjectOption {
  projectId: BigIntId;
  projectCode: string;
  projectName: string;
  stage: string;
  activeBaselineTag: string | null;
}

export interface ScheduleBaselinesListResponse {
  items: ProjectScheduleBaselineSummary[];
  projects: BaselineProjectOption[];
  total: number;
}

export type ScheduleVarianceStatus =
  | 'on_time'
  | 'ahead'
  | 'delayed'
  | 'hidden_slip'
  | 'unscheduled';

export interface ScheduleNodeVarianceItem {
  nodeCode: string;
  nodeKey: string;
  nodeName: string;
  stageLabel: string;
  status: string;
  baselinePlannedEnd: string | null;
  currentPlannedEnd: string | null;
  actualEnd: string | null;
  effectiveCurrentDate: string | null;
  slipDays: number | null;
  varianceStatus: ScheduleVarianceStatus;
  isHiddenSlip: boolean;
}

export interface HiddenSlipAlertItem {
  nodeCode: string;
  nodeName: string;
  slipDays: number;
  baselinePlannedEnd: string;
  currentPlannedEnd: string;
  reason: string;
}

export interface ScheduleBaselineComparisonSummary {
  totalMilestones: number;
  comparableMilestones: number;
  onTimeOrAheadCount: number;
  delayedCount: number;
  commitmentAchievementRatePct: number | null;
  maxSlipDays: number;
  maxSlipNode: {
    nodeCode: string;
    nodeName: string;
    slipDays: number;
    baselinePlannedEnd: string;
    effectiveCurrentDate: string;
  } | null;
  hiddenSlipCount: number;
  hasHiddenSlipAlert: boolean;
  hiddenSlipAlerts: HiddenSlipAlertItem[];
}

export interface ScheduleBaselineComparisonResponse {
  project: {
    projectId: BigIntId;
    projectCode: string;
    projectName: string;
    stage: string;
  };
  baseline: ProjectScheduleBaselineRecord | null;
  availableBaselines: ProjectScheduleBaselineSummary[];
  nodes: ScheduleNodeVarianceItem[];
  summary: ScheduleBaselineComparisonSummary;
}

// ==================== Pure Date & Math Helpers ====================

export function roundTo1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

export function roundTo2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function formatYearMonth(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function shiftYearMonth(yearMonth: string, offsetMonths: number): string {
  if (!YEAR_MONTH_REGEX.test(yearMonth)) {
    return formatYearMonth(new Date());
  }
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1 + offsetMonths;
  const shifted = new Date(Date.UTC(year, monthIdx, 1));
  return formatYearMonth(shifted);
}

export function buildConsecutiveMonths(startMonth: string, count = DEFAULT_HEATMAP_MONTHS): string[] {
  const safeCount = Math.max(1, Math.min(12, Math.trunc(count || DEFAULT_HEATMAP_MONTHS)));
  const base = YEAR_MONTH_REGEX.test(startMonth) ? startMonth : formatYearMonth(new Date());
  const out: string[] = [];
  for (let i = 0; i < safeCount; i++) {
    out.push(shiftYearMonth(base, i));
  }
  return out;
}

export function classifyUtilizationBand(utilizationPct: number): UtilizationBand {
  if (!Number.isFinite(utilizationPct) || utilizationPct < 70) return 'under_70';
  if (utilizationPct < 95) return 'optimal_70_95';
  if (utilizationPct <= 105) return 'tight_95_105';
  return 'overloaded_gt105';
}

export function normalizeIsoDate(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date && Number.isFinite(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw >= 1e11 ? raw : raw * 1000;
    const dt = new Date(ms);
    if (Number.isFinite(dt.getTime())) {
      return dt.toISOString().slice(0, 10);
    }
    return null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{10,13}$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0) {
      const ms = trimmed.length >= 13 ? num : num * 1000;
      const dt = new Date(ms);
      if (Number.isFinite(dt.getTime())) {
        return dt.toISOString().slice(0, 10);
      }
    }
    return null;
  }
  const prefix = trimmed.slice(0, 10);
  if (ISO_DATE_REGEX.test(prefix)) {
    const [y, m, d] = prefix.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d
    ) {
      return prefix;
    }
  }
  const parsed = new Date(trimmed);
  if (Number.isFinite(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

/**
 * Computes signed calendar day difference: `targetDate - baselineDate`.
 * Positive = delayed past baseline commitment; negative = ahead of schedule.
 * Uses UTC midnight to avoid DST or local-timezone off-by-one bugs.
 */
export function diffCalendarDays(
  baselineDate: string | null,
  targetDate: string | null,
): number | null {
  const b = normalizeIsoDate(baselineDate);
  const t = normalizeIsoDate(targetDate);
  if (!b || !t) return null;
  const [by, bm, bd] = b.split('-').map(Number);
  const [ty, tm, td] = t.split('-').map(Number);
  const bMs = Date.UTC(by, bm - 1, bd);
  const tMs = Date.UTC(ty, tm - 1, td);
  return Math.round((tMs - bMs) / 86_400_000);
}

export function resolveDeptCodeFromLabel(raw: unknown): CapacityDeptCode | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return null;

  for (const code of CAPACITY_DEPT_CODES) {
    if (normalized === code) return code;
  }
  for (const code of CAPACITY_DEPT_CODES) {
    const meta = CAPACITY_DEPT_META[code];
    if (meta.name.toLowerCase() === normalized) return code;
    if (meta.aliases.some((alias) => normalized === alias.toLowerCase())) {
      return code;
    }
  }
  for (const code of CAPACITY_DEPT_CODES) {
    const meta = CAPACITY_DEPT_META[code];
    if (meta.aliases.some((alias) => normalized.includes(alias.toLowerCase()))) {
      return code;
    }
  }
  return null;
}
