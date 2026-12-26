import { z } from 'zod';
import type { TaskProgressExtras, WorkItemDocLink } from './collaboration';

// 1. Unified WBS Tasks (rd_ipd_tasks)

export const IPD_TASK_TYPES = ['dev', 'test_submit', 'review_action', 'milestone_sub'] as const;
export type IpdTaskType = (typeof IPD_TASK_TYPES)[number];

export const IPD_TASK_PRIORITIES = ['P0', 'P1', 'P2'] as const;
export type IpdTaskPriority = (typeof IPD_TASK_PRIORITIES)[number];

export const IPD_TASK_STATUSES = ['todo', 'in_progress', 'blocked', 'done', 'cancelled'] as const;
export type IpdTaskStatus = (typeof IPD_TASK_STATUSES)[number];

export const IPD_TASK_TYPE_LABELS: Record<IpdTaskType, string> = {
  dev: '研发任务',
  test_submit: '软件提测',
  review_action: '评审遗留项',
  milestone_sub: '阶段标准子任务',
};

export const IPD_TASK_PRIORITY_LABELS: Record<IpdTaskPriority, string> = {
  P0: 'P0 紧急',
  P1: 'P1 高优',
  P2: 'P2 常规',
};

export const IPD_TASK_STATUS_LABELS: Record<IpdTaskStatus, string> = {
  todo: '待开始',
  in_progress: '进行中',
  blocked: '已阻塞',
  done: '已完成',
  cancelled: '已取消',
};

export interface IpdTaskRecord {
  id: number;
  taskCode: string;
  readonly sourceRiskId?: number | null;
  parentTaskId: number | null;
  projectId: string;
  phase: string;
  title: string;
  description?: string | null;
  progress?: string | null;
  taskType: IpdTaskType;
  priority: IpdTaskPriority;
  status: IpdTaskStatus;
  ownerRole: string;
  assigneeName: string;
  assigneeDepartmentName?: string;
  plannedStart: string | null;
  plannedEnd: string | null;
  actualEnd: string | null;
  estimatedHours?: number | null;
  loggedHours?: number | null;
  /** Calendar days past plannedEnd. Only set on unfinished tasks, as a read-only hint. */
  overdueDays?: number;
  assigneeUserId?: string | null;
  requirementId?: string | null;
  sourceSystem?: 'native' | 'meegle';
  externalWorkItemId?: string | null;
  externalParentWorkItemId?: string | null;
  externalItemType?: string | null;
  syncedAt?: string | null;
  localEditedFields?: string[];
  localEditedAt?: string | null;
  localEditedBy?: string | null;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface IpdTaskRollupHint {
  totalChildren: number;
  doneChildren: number;
  blockedChildren: number;
  inProgressChildren: number;
  suggestedStatus: IpdTaskStatus | null;
  needsStatusSync: boolean;
  message: string | null;
}

export interface IpdTaskTreeNode extends IpdTaskRecord {
  depth: number;
  children: IpdTaskTreeNode[];
  rollupHint: IpdTaskRollupHint | null;
}

export interface IpdTaskSummary {
  total: number;
  todo: number;
  inProgress: number;
  blocked: number;
  done: number;
  cancelled: number;
}

export interface IpdTaskListResponse {
  total: number;
  summary: IpdTaskSummary;
  flat: IpdTaskRecord[];
  tree: IpdTaskTreeNode[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidCalendarDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [yStr, mStr, dStr] = value.split('-');
  const y = Number.parseInt(yStr ?? '', 10);
  const m = Number.parseInt(mStr ?? '', 10);
  const d = Number.parseInt(dStr ?? '', 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const IsoDateStringSchema = z
  .string()
  .trim()
  .refine(isValidCalendarDate, '日期必须为有效的 YYYY-MM-DD 公历日期');

const OptionalDateStringSchema = z
  .union([IsoDateStringSchema, z.literal(''), z.null()])
  .optional()
  .transform((val) => (val === '' || val === undefined ? null : val));

const PartialDateStringSchema = z
  .union([IsoDateStringSchema, z.literal(''), z.null()])
  .optional()
  .transform((val) => (val === undefined ? undefined : val === '' ? null : val));

export const TASK_TEXT_MAX_LENGTH = 4000;
const taskText = z.string().trim().max(TASK_TEXT_MAX_LENGTH).nullable().optional()
  .transform(value => value === '' ? null : value);
export const taskTextFields = { description: taskText, progress: taskText };

export const IpdTaskCreateSchema = z
  .object({
    taskCode: z.string().trim().min(2).max(64).optional(),
    parentTaskId: z.number().int().positive().nullable().optional(),
    projectId: z.string().trim().min(1).max(120),
    phase: z.string().trim().min(1).max(64).default('开发'),
    title: z.string().trim().min(1).max(240),
    ...taskTextFields,
    taskType: z.enum(IPD_TASK_TYPES).default('dev'),
    priority: z.enum(IPD_TASK_PRIORITIES).default('P1'),
    status: z.enum(IPD_TASK_STATUSES).default('todo'),
    ownerRole: z.string().trim().max(80).default('研发工程师'),
    assigneeUserId: z.string().trim().max(64).nullable().optional(),
    assigneeName: z.string().trim().max(80).default(''),
    assigneeDepartmentName: z.string().trim().min(1).max(80).optional(),
    plannedStart: OptionalDateStringSchema,
    plannedEnd: OptionalDateStringSchema,
    actualEnd: OptionalDateStringSchema,
  })
  .strict();

export type IpdTaskCreateInput = z.input<typeof IpdTaskCreateSchema>;

export const IpdTaskUpdateSchema = z
  .object({
    parentTaskId: z.number().int().positive().nullable().optional(),
    projectId: z.string().trim().min(1).max(120).optional(),
    phase: z.string().trim().min(1).max(64).optional(),
    title: z.string().trim().min(1).max(240).optional(),
    ...taskTextFields,
    taskType: z.enum(IPD_TASK_TYPES).optional(),
    priority: z.enum(IPD_TASK_PRIORITIES).optional(),
    status: z.enum(IPD_TASK_STATUSES).optional(),
    ownerRole: z.string().trim().max(80).optional(),
    assigneeUserId: z.string().trim().max(64).nullable().optional(),
    assigneeName: z.string().trim().max(80).optional(),
    assigneeDepartmentName: z.string().trim().min(1).max(80).optional(),
    plannedStart: PartialDateStringSchema,
    plannedEnd: PartialDateStringSchema,
    actualEnd: PartialDateStringSchema,
    /** Confirms closing while linked records are still open. */
    forceClose: z.boolean().optional(),
    lockVersion: z.number().int().positive(),
  })
  .strict();

export type IpdTaskUpdateInput = z.input<typeof IpdTaskUpdateSchema> & TaskProgressExtras;

export interface IpdTaskListFilter {
  productLines?: string[];
  projectId?: string;
  phase?: string;
  taskType?: IpdTaskType | 'ALL';
  priority?: IpdTaskPriority | 'ALL';
  status?: IpdTaskStatus | 'ALL';
  assigneeUserId?: string;
  mine?: boolean;
  requirementId?: string;
  sourceSystem?: 'native' | 'meegle' | 'ALL';
  externalItemType?: string;
  q?: string;
  sortBy?: 'recent' | 'due_asc' | 'updated_desc' | 'created_desc';
}

// 2. Unified Issues / Defects / Complaints (rd_ipd_issues)

export const IPD_ISSUE_SOURCE_TYPES = [
  'hardware_dvt',
  'software_bug',
  'customer_complaint',
  'risk',
] as const;
export type IpdIssueSourceType = (typeof IPD_ISSUE_SOURCE_TYPES)[number];

export const IPD_ISSUE_PRIORITIES = [...IPD_TASK_PRIORITIES, 'P3'] as const;
export type IpdIssuePriority = (typeof IPD_ISSUE_PRIORITIES)[number];
export const IPD_ISSUE_SEVERITIES = ['S0', 'S1', 'S2', 'S3'] as const;
export type IpdIssueSeverity = (typeof IPD_ISSUE_SEVERITIES)[number];

export const IPD_ISSUE_STATUSES = ['open', 'triaged', 'fixing', 'verifying', 'closed'] as const;
export type IpdIssueStatus = (typeof IPD_ISSUE_STATUSES)[number];

export const IPD_ISSUE_SOURCE_LABELS: Record<IpdIssueSourceType, string> = {
  hardware_dvt: '硬件/试产',
  software_bug: '软研缺陷',
  customer_complaint: '客户投诉',
  risk: '项目风险',
};

export const IPD_ISSUE_SEVERITY_LABELS: Record<IpdIssueSeverity, string> = {
  S0: 'S0 致命',
  S1: 'S1 严重',
  S2: 'S2 一般',
  S3: 'S3 建议',
};

export const IPD_ISSUE_STATUS_LABELS: Record<IpdIssueStatus, string> = {
  open: '待分诊',
  triaged: '已定级',
  fixing: '整改中',
  verifying: '验证中',
  closed: '已闭环',
};

export const IPD_ISSUE_ALLOWED_TRANSITIONS: Record<IpdIssueStatus, readonly IpdIssueStatus[]> = {
  open: ['triaged', 'fixing', 'closed'],
  triaged: ['fixing', 'open', 'closed'],
  fixing: ['verifying', 'triaged', 'open'],
  verifying: ['closed', 'fixing'],
  closed: ['open'],
};

export interface WritebackCapabilities {
  writebackEnabled?: boolean;
  writebackFields?: string[];
  writebackOptions?: Record<string, string[]>;
}

export interface IpdIssueRecord extends WritebackCapabilities {
  pilotBatchId?: number;
  priority?: IpdIssuePriority;
  productLine?: string;
  maskedCustomer?: string;
  productModel?: string;
  faultCategory?: string;
  collaborators?: string[];
  followUpNames?: string[];
  reportedOn?: string;
  temporarilyClosed?: boolean;
  id: number;
  issueCode: string;
  sourceType: IpdIssueSourceType;
  severity: IpdIssueSeverity;
  projectId: string;
  productCode: string;
  title: string;
  reproSteps: string;
  rootCause: string;
  status: IpdIssueStatus;
  ownerName: string;
  ownerDepartmentName?: string;
  ownerUserId?: string | null;
  stageName?: string;
  /** YYYY-MM-DD. Kept in the workbench only. */
  dueDate?: string | null;
  docLinks?: WorkItemDocLink[];
  attachmentIds?: string[];
  linkedEcrNo: string | null;
  sourceSystem?: 'native' | 'meegle';
  externalWorkItemId?: string | null;
  externalItemType?: string | null;
  syncedAt?: string | null;
  localEditedFields?: string[];
  localEditedAt?: string | null;
  localEditedBy?: string | null;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface IpdIssueEcrEscalationMetadata {
  issueId: number;
  issueCode: string;
  eligible: boolean;
  alreadyLinked: boolean;
  linkedEcrNo: string | null;
  reason: string | null;
  suggestedEcrPayload: {
    title: string;
    reasonType: '品质整改' | '客户定制';
    productCode: string;
    evalNote: string;
    sourceIssueCode: string;
  };
}

export interface IpdIssueListResponse {
  complaintFacets?: Record<'lines' | 'projects' | 'statuses' | 'severities', Record<string, number>>;
  createOptions?: Partial<Record<IpdIssueSourceType, Record<string, string[]>>>;
  total: number;
  openCount: number;
  criticalOpenCount: number;
  countsBySource: Record<string, number>;
  countsBySeverity: Record<IpdIssueSeverity, number>;
  items: IpdIssueRecord[];
}

export interface IpdIssueEscalateEcrResponse {
  ok: true;
  issue: IpdIssueRecord;
  escalation: IpdIssueEcrEscalationMetadata;
  ecrNo: string;
}

export const IpdIssueCreateSchema = z
  .object({
    issueCode: z.string().trim().min(2).max(64).optional(),
    sourceType: z.enum(IPD_ISSUE_SOURCE_TYPES).default('hardware_dvt'),
    priority: z.enum(IPD_ISSUE_PRIORITIES).default('P1'),
    severity: z.enum(IPD_ISSUE_SEVERITIES).default('S1'),
    projectId: z.string().trim().min(1).max(120),
    productCode: z.string().trim().max(80).default(''),
    title: z.string().trim().min(1).max(240),
    reproSteps: z.string().trim().max(4000).default(''),
    rootCause: z.string().trim().max(4000).default(''),
    ownerUserId: z.string().trim().max(64).nullable().optional(),
    ownerName: z.string().trim().max(80).optional(),
    ownerDepartmentName: z.string().trim().min(1).max(80).optional(),
    stageName: z.string().trim().min(1).max(64).optional(),
    dueDate: OptionalDateStringSchema,
  })
  .strict();

export type IpdIssueCreateInput = z.input<typeof IpdIssueCreateSchema> & { docLinks?: WorkItemDocLink[] };

export const IpdIssueUpdateSchema = z
  .object({
    sourceType: z.enum(IPD_ISSUE_SOURCE_TYPES).optional(),
    priority: z.enum(IPD_ISSUE_PRIORITIES).optional(),
    severity: z.enum(IPD_ISSUE_SEVERITIES).optional(),
    projectId: z.string().trim().min(1).max(120).optional(),
    productCode: z.string().trim().max(80).optional(),
    title: z.string().trim().min(1).max(240).optional(),
    reproSteps: z.string().trim().max(4000).optional(),
    rootCause: z.string().trim().max(4000).optional(),
    status: z.enum(IPD_ISSUE_STATUSES).optional(),
    ownerUserId: z.string().trim().max(64).nullable().optional(),
    ownerName: z.string().trim().max(80).optional(),
    ownerDepartmentName: z.string().trim().min(1).max(80).optional(),
    dueDate: PartialDateStringSchema,
    forceClose: z.boolean().optional(),
    lockVersion: z.number().int().positive(),
  })
  .strict();

export type IpdIssueUpdateInput = z.input<typeof IpdIssueUpdateSchema> & TaskProgressExtras;

export const IpdIssueTransitionSchema = z
  .object({
    targetStatus: z.enum(IPD_ISSUE_STATUSES),
    rootCause: z.string().trim().max(4000).optional(),
    forceClose: z.boolean().optional(),
    lockVersion: z.number().int().positive(),
  })
  .strict();

export type IpdIssueTransitionInput = z.input<typeof IpdIssueTransitionSchema>;

export const IpdIssueEscalateEcrSchema = z
  .object({
    lockVersion: z.number().int().positive(),
    note: z.string().trim().max(600).optional(),
    explicitEcrNo: z.string().trim().min(3).max(64).optional(),
  })
  .strict();

export type IpdIssueEscalateEcrInput = z.input<typeof IpdIssueEscalateEcrSchema>;

export interface IpdIssueListFilter {
  page?: number;
  pageSize?: number;
  complaintSelection?: string;
  productLine?: string;
  sourceType?: IpdIssueSourceType | 'rd_issue' | 'ALL';
  excludeRisk?: boolean;
  sourceSystem?: 'native' | 'meegle' | 'ALL';
  externalItemType?: string;
  severity?: IpdIssueSeverity | 'ALL';
  status?: IpdIssueStatus | 'ALL';
  projectId?: string;
  productCode?: string;
  q?: string;
}

// 3. Lightweight Daily Timesheet (rd_ipd_timesheets)

export const IPD_TIMESHEET_WORK_TYPES = [
  'design',
  'coding',
  'testing',
  'debug',
  'onsite_support',
  'review',
  'other',
] as const;
export type IpdTimesheetWorkType = (typeof IPD_TIMESHEET_WORK_TYPES)[number];

export const IPD_TIMESHEET_CATEGORIES = ['normal', 'overtime', 'travel'] as const;
export type IpdTimesheetCategory = (typeof IPD_TIMESHEET_CATEGORIES)[number];

export const IPD_TIMESHEET_ONSITE_TYPES = ['none', 'domestic', 'overseas'] as const;
export type IpdTimesheetOnsiteType = (typeof IPD_TIMESHEET_ONSITE_TYPES)[number];

export const IPD_TIMESHEET_WORK_TYPE_LABELS: Record<IpdTimesheetWorkType, string> = {
  design: '方案/原理设计',
  coding: '软件/固件开发',
  testing: '验证测试',
  debug: '联调排障',
  onsite_support: '现场驻场支持',
  review: '技术评审',
  other: '其他研发事项',
};

export const IPD_TIMESHEET_CATEGORY_LABELS: Record<IpdTimesheetCategory, string> = {
  normal: '常规工时',
  overtime: '加班工时',
  travel: '出差在途',
};

export const IPD_TIMESHEET_ONSITE_LABELS: Record<IpdTimesheetOnsiteType, string> = {
  none: '无驻场',
  domestic: '国内驻场',
  overseas: '海外驻场',
};

export interface IpdTimesheetRecord extends WritebackCapabilities {
  sourceSystem?: 'native' | 'meegle';
  externalItemType?: string;
  externalWorkItemId?: string;
  id: number;
  entryDate: string;
  projectId: string;
  projectName: string;
  department: string;
  workType: IpdTimesheetWorkType;
  category: IpdTimesheetCategory;
  hours: number;
  onsiteType: IpdTimesheetOnsiteType;
  transitHours: number;
  onsiteAllowanceEligible: boolean;
  totalHours: number;
  summary: string;
  submittedByUserId: string;
  taskId?: number | null;
  taskCode?: string | null;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface IpdTimesheetListResponse {
  scope?: 'self' | 'all';
  total: number;
  totalHours: number;
  workHours: number;
  transitHours: number;
  onsiteEligibleCount: number;
  items: IpdTimesheetRecord[];
}

export interface IpdTimesheetProjectSummary {
  projectId: string;
  projectName: string;
  totalHours: number;
  workHours: number;
  transitHours: number;
  onsiteDays: number;
  allowanceEligibleDays: number;
  entryCount: number;
}

export interface IpdTimesheetDepartmentSummary {
  department: string;
  totalHours: number;
  workHours: number;
  transitHours: number;
  onsiteDays: number;
  allowanceEligibleDays: number;
  entryCount: number;
}

export interface IpdTimesheetSummaryResponse {
  scope?: 'self' | 'all';
  period: 'week' | 'month' | 'custom';
  startDate: string;
  endDate: string;
  totalHours: number;
  workHours: number;
  transitHours: number;
  onsiteEligibleCount: number;
  onsiteEligibleDays: number;
  byProject: IpdTimesheetProjectSummary[];
  byDepartment: IpdTimesheetDepartmentSummary[];
}

export const IpdTimesheetCreateSchema = z
  .object({
    entryDate: IsoDateStringSchema,
    projectId: z.string().trim().min(1).max(120),
    projectName: z.string().trim().min(1).max(200),
    department: z.string().trim().min(1).max(100),
    workType: z.enum(IPD_TIMESHEET_WORK_TYPES),
    category: z.enum(IPD_TIMESHEET_CATEGORIES).default('normal'),
    hours: z.number().finite().min(0.5, '单次工时不能小于 0.5 小时').max(24, '单次工时不能超过 24 小时'),
    onsiteType: z.enum(IPD_TIMESHEET_ONSITE_TYPES).default('none'),
    transitHours: z.number().finite().min(0).max(24).default(0),
    onsiteAllowanceEligible: z.boolean().optional(),
    summary: z.string().trim().min(1).max(600),
    taskId: z.number().int().positive().nullable().optional(),
    taskCode: z
      .union([z.string().trim().max(64), z.null()])
      .optional()
      .transform((v) => (v === '' || v === undefined ? null : v)),
  })
  .strict();

export type IpdTimesheetCreateInput = z.input<typeof IpdTimesheetCreateSchema>;

export const IpdTimesheetUpdateSchema = z
  .object({
    entryDate: IsoDateStringSchema.optional(),
    projectId: z.string().trim().min(1).max(120).optional(),
    projectName: z.string().trim().min(1).max(200).optional(),
    department: z.string().trim().min(1).max(100).optional(),
    workType: z.enum(IPD_TIMESHEET_WORK_TYPES).optional(),
    category: z.enum(IPD_TIMESHEET_CATEGORIES).optional(),
    hours: z.number().finite().min(0.5).max(24).optional(),
    onsiteType: z.enum(IPD_TIMESHEET_ONSITE_TYPES).optional(),
    transitHours: z.number().finite().min(0).max(24).optional(),
    onsiteAllowanceEligible: z.boolean().optional(),
    summary: z.string().trim().min(1).max(600).optional(),
    taskId: z.number().int().positive().nullable().optional(),
    taskCode: z
      .union([z.string().trim().max(64), z.null()])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === '' ? null : v)),
    lockVersion: z.number().int().positive(),
  })
  .strict();

export type IpdTimesheetUpdateInput = z.input<typeof IpdTimesheetUpdateSchema>;

export interface IpdTimesheetListFilter {
  startDate?: string;
  endDate?: string;
  projectId?: string;
  department?: string;
  workType?: IpdTimesheetWorkType | 'ALL';
  category?: IpdTimesheetCategory | 'ALL';
  onsiteType?: IpdTimesheetOnsiteType | 'ALL';
  submittedByUserId?: string;
  q?: string;
}

export interface IpdTimesheetSummaryFilter {
  period?: 'week' | 'month' | 'custom';
  anchorDate?: string;
  startDate?: string;
  endDate?: string;
  projectId?: string;
  department?: string;
  submittedByUserId?: string;
}

export interface MonthlyAccounting {
  month: string;
  scope: 'self' | 'all';
  coverage: number | null;
  expected: number;
  submitted: number;
  yesterday: string;
  missingCount: number;
  onsiteDays: number;
  live: boolean;
  canRemind: boolean;
}

export interface ReminderResult {
  missingCount: number;
  sent: number;
  dryRun: number;
  skipped: number;
}

export type IpdTimesheetDepartmentSource =
  | 'ontology'
  | 'profile'
  | 'timesheet_history'
  | 'default';

export interface IpdTimesheetDepartmentOption {
  code: string;
  name: string;
  parentName?: string;
  source: IpdTimesheetDepartmentSource;
}

export interface IpdTimesheetDepartmentsResponse {
  departments: IpdTimesheetDepartmentOption[];
  defaultDepartment: string | null;
}

export const DEFAULT_TIMESHEET_DEPARTMENTS: readonly IpdTimesheetDepartmentOption[] = [
  { code: 'rd_hardware', name: '硬件研发部', parentName: '研发中心', source: 'default' },
  { code: 'rd_embedded', name: '嵌入式研发部', parentName: '研发中心', source: 'default' },
  { code: 'rd_software', name: '软件研发部', parentName: '研发中心', source: 'default' },
  { code: 'rd_mechanical', name: '结构设计部', parentName: '研发中心', source: 'default' },
  { code: 'rd_measurement', name: '测量与算法部', parentName: '研发中心', source: 'default' },
  { code: 'rd_test_qa', name: '测试与质量部', parentName: '研发中心', source: 'default' },
  { code: 'rd_pmo', name: '项目管理部 (PMO)', parentName: '研发中心', source: 'default' },
  { code: 'product_mgmt', name: '产品管理部', parentName: '产品中心', source: 'default' },
  { code: 'mfg_engineering', name: '工艺与试产部', parentName: '制造中心', source: 'default' },
  { code: 'field_support', name: '技术支持与交付部', parentName: '客户服务', source: 'default' },
];
