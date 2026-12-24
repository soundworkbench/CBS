import { COMMAND_SEARCH_GROUPS, type CommandSearchGroup } from './commandGroups';
export * from './commandGroups';
import { z } from 'zod';
import {
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_STATUSES,
  IPD_TASK_PRIORITIES,
  IPD_TASK_STATUSES,
  isValidCalendarDate,
  type IpdIssueSeverity,
  type IpdIssueStatus,
  type IpdTaskPriority,
  type IpdTaskStatus,
  type IpdWorkItemLink,
} from '../ipd-ops/index';

// ==================== 1. Saved Views (rd_saved_views) ====================

export const SAVED_VIEW_SCOPES = [
  'tasks',
  'issues',
  'projects',
  'plm_parts',
  'ebom',
] as const;
export type SavedViewScope = (typeof SAVED_VIEW_SCOPES)[number];

export const SAVED_VIEW_SCOPE_LABELS: Record<SavedViewScope, string> = {
  tasks: '研发任务',
  issues: '问题与缺陷',
  projects: '研发项目',
  plm_parts: '物料主数据',
  ebom: 'EBOM 结构',
};

export const MAX_SAVED_VIEWS_PER_USER_SCOPE = 30;
export const MAX_SAVED_VIEW_FILTERS_BYTES = 16 * 1024; // 16KB UTF-8
export const MAX_SAVED_VIEW_SORT_BYTES = 4 * 1024;
export const MAX_SAVED_VIEW_ARRAY_ITEMS = 50;

export const SAVED_VIEW_FILTER_WHITELIST: Record<SavedViewScope, readonly string[]> = {
  tasks: [
    'projectId',
    'phase',
    'taskType',
    'priority',
    'status',
    'ownerRole',
    'assigneeName',
    'parentTaskId',
    'onlyOverdue',
    'onlyMine',
    'q',
  ],
  issues: [
    'projectId',
    'productCode',
    'sourceType',
    'severity',
    'status',
    'ownerName',
    'linkedEcrNo',
    'onlyOpen',
    'onlyCritical',
    'onlyMine',
    'q',
  ],
  projects: [
    'stage',
    'status',
    'lineName',
    'templateName',
    'isKeyProject',
    'isTest',
    'onlyOverdue',
    'onlyMissingDeliverables',
    'q',
  ],
  plm_parts: [
    'tool',
    'category',
    'reuseGrade',
    'lifecycle',
    'productType',
    'productGroup',
    'dataSource',
    'hasBom',
    'sapSyncStatus',
    'ownerName',
    'q',
  ],
  ebom: [
    'sapCode',
    'draftCode',
    'projectId',
    'planningModelCode',
    'status',
    'category',
    'reuseGrade',
    'onlyMissingSap',
    'q',
  ],
};

export const SAVED_VIEW_SORT_WHITELIST: Record<SavedViewScope, readonly string[]> = {
  tasks: [
    'id',
    'taskCode',
    'priority',
    'status',
    'plannedStart',
    'plannedEnd',
    'updatedAt',
    'createdAt',
  ],
  issues: [
    'id',
    'issueCode',
    'severity',
    'status',
    'sourceType',
    'updatedAt',
    'createdAt',
  ],
  projects: [
    'id',
    'name',
    'stage',
    'plannedReleaseDate',
    'overdueDays',
    'updatedAt',
  ],
  plm_parts: [
    'id',
    'sapCode',
    'name',
    'lifecycle',
    'reuseGrade',
    'updatedAt',
  ],
  ebom: [
    'id',
    'itemNo',
    'sortOrder',
    'sapCode',
    'partName',
    'qty',
    'updatedAt',
  ],
};

export type SavedViewFilterPrimitive = string | number | boolean | null;
export type SavedViewFilterValue = SavedViewFilterPrimitive | SavedViewFilterPrimitive[];
export type SavedViewFilters = Record<string, SavedViewFilterValue>;

export interface SavedViewSortSpec {
  field: string;
  direction: 'asc' | 'desc';
}

export interface SavedViewRecord {
  id: number;
  ownerUserId: string;
  scope: SavedViewScope;
  name: string;
  filters: SavedViewFilters;
  sort: SavedViewSortSpec | null;
  isPinned: boolean;
  isDefault: boolean;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface SavedViewListResponse {
  scope: SavedViewScope | null;
  total: number;
  limitPerScope: number;
  items: SavedViewRecord[];
}

export interface SavedViewDeleteResponse {
  deletedId: number;
  scope: SavedViewScope;
}

export function getUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return Buffer.byteLength(text, 'utf8');
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isAllowedFilterPrimitive(value: unknown): value is SavedViewFilterPrimitive {
  if (value === null) return true;
  if (typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.length <= 512;
  return false;
}

export function validateSavedViewFilters(
  scope: SavedViewScope,
  raw: unknown,
): { ok: true; value: SavedViewFilters } | { ok: false; code: string; message: string } {
  const input = raw === undefined || raw === null ? {} : raw;
  if (!isPlainRecord(input)) {
    return { ok: false, code: 'INVALID_FILTERS_JSON', message: '筛选条件必须为键值对象' };
  }

  const allowed = new Set<string>(SAVED_VIEW_FILTER_WHITELIST[scope] ?? []);
  const sanitized: SavedViewFilters = {};

  for (const [key, val] of Object.entries(input)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype' || !allowed.has(key)) {
      return {
        ok: false,
        code: 'DISALLOWED_FILTER_FIELD',
        message: `视图作用域「${SAVED_VIEW_SCOPE_LABELS[scope]}」不支持筛选字段：${key}`,
      };
    }
    if (val === undefined) continue;
    if (Array.isArray(val)) {
      if (val.length > MAX_SAVED_VIEW_ARRAY_ITEMS) {
        return {
          ok: false,
          code: 'INVALID_FILTERS_JSON',
          message: `筛选字段 ${key} 数组项不能超过 ${MAX_SAVED_VIEW_ARRAY_ITEMS} 项`,
        };
      }
      if (!val.every(isAllowedFilterPrimitive)) {
        return {
          ok: false,
          code: 'INVALID_FILTERS_JSON',
          message: `筛选字段 ${key} 包含非法值类型`,
        };
      }
      sanitized[key] = [...val];
    } else if (isAllowedFilterPrimitive(val)) {
      sanitized[key] = val;
    } else {
      return {
        ok: false,
        code: 'INVALID_FILTERS_JSON',
        message: `筛选字段 ${key} 仅支持标量或标量数组值`,
      };
    }
  }

  const serialized = JSON.stringify(sanitized);
  if (getUtf8ByteLength(serialized) > MAX_SAVED_VIEW_FILTERS_BYTES) {
    return {
      ok: false,
      code: 'FILTERS_PAYLOAD_TOO_LARGE',
      message: `筛选条件体积超过上限（最大 ${MAX_SAVED_VIEW_FILTERS_BYTES / 1024}KB）`,
    };
  }

  return { ok: true, value: sanitized };
}

export function validateSavedViewSort(
  scope: SavedViewScope,
  raw: unknown,
): { ok: true; value: SavedViewSortSpec | null } | { ok: false; code: string; message: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (!isPlainRecord(raw)) {
    return { ok: false, code: 'INVALID_SORT_JSON', message: '排序配置必须为对象' };
  }
  const field = typeof raw.field === 'string' ? raw.field.trim() : '';
  const direction = raw.direction;
  const allowed = new Set<string>(SAVED_VIEW_SORT_WHITELIST[scope] ?? []);
  if (!field || !allowed.has(field)) {
    return {
      ok: false,
      code: 'DISALLOWED_SORT_FIELD',
      message: `视图作用域「${SAVED_VIEW_SCOPE_LABELS[scope]}」不支持排序字段：${field || '(空)'}`,
    };
  }
  if (direction !== 'asc' && direction !== 'desc') {
    return {
      ok: false,
      code: 'INVALID_SORT_JSON',
      message: '排序方向仅支持 asc 或 desc',
    };
  }
  const spec: SavedViewSortSpec = { field, direction };
  if (getUtf8ByteLength(JSON.stringify(spec)) > MAX_SAVED_VIEW_SORT_BYTES) {
    return {
      ok: false,
      code: 'SORT_PAYLOAD_TOO_LARGE',
      message: '排序配置体积超过上限',
    };
  }
  return { ok: true, value: spec };
}

export const SavedViewUpsertSchema = z
  .object({
    id: z.number().int().positive().optional(),
    scope: z.enum(SAVED_VIEW_SCOPES),
    name: z.string().trim().min(1, '视图名称不能为空').max(80, '视图名称不能超过 80 个字符'),
    filters: z.record(z.string(), z.unknown()).optional(),
    sort: z
      .object({
        field: z.string().trim().min(1).max(64),
        direction: z.enum(['asc', 'desc']),
      })
      .nullable()
      .optional(),
    isPinned: z.boolean().optional(),
    isDefault: z.boolean().optional(),
    lockVersion: z.number().int().positive().optional(),
  })
  .strict();

export type SavedViewUpsertInput = z.input<typeof SavedViewUpsertSchema>;

export const SavedViewDeleteSchema = z
  .object({
    id: z.number().int().positive('视图 ID 必须为正整数'),
  })
  .strict();

// ==================== 2. Bulk Edit (rd_ipd_tasks & rd_ipd_issues) ====================

export const BULK_EDIT_ENTITY_TYPES = ['tasks', 'issues'] as const;
export type BulkEditEntityType = (typeof BULK_EDIT_ENTITY_TYPES)[number];

export const MAX_BULK_EDIT_IDS = 100;

export const BULK_EDIT_ALLOWED_ROLES = [
  'root',
  'admin',
  'rd_admin',
  'rd_manager',
  'rd_pm',
  'rd_pmo',
  'pdt_manager',
  'rd_engineer',
  'rd_builder',
  'rd_member',
  'plm_admin',
  'plm_engineer',
  'qa_lead',
  'quality_admin',
  'member',
] as const;

export const COMMAND_SEARCH_READ_ROLES = [
  ...BULK_EDIT_ALLOWED_ROLES,
  'viewer',
  'readonly',
  'rd_viewer',
  'pmo',
  'planning_lead',
  'rd_lead',
  'procurement_admin',
  'compliance_admin',
  'avl_admin',
  'mcp_readonly',
  'loggedIn',
] as const;

export const SAVED_VIEWS_READ_ROLES: readonly string[] = COMMAND_SEARCH_READ_ROLES;

export const SAVED_VIEWS_WRITE_ROLES: readonly string[] = COMMAND_SEARCH_READ_ROLES.filter(
  (role) => role !== 'mcp_readonly',
);

const BulkDateSchema = z
  .union([
    z
      .string()
      .trim()
      .refine(isValidCalendarDate, '截止日期必须为有效的 YYYY-MM-DD 公历日期'),
    z.literal(''),
    z.null(),
  ])
  .transform((v) => (v === '' ? null : v));

export interface BulkEditPatch {
  status?: IpdTaskStatus | IpdIssueStatus;
  priority?: IpdTaskPriority;
  severity?: IpdIssueSeverity;
  assigneeName?: string;
  departmentName?: string;
  assigneeUserId?: string | number | null;
  ownerName?: string;
  dueDate?: string | null;
  plannedEnd?: string | null;
}

export const BulkEditPatchSchema = z
  .object({
    status: z.string().trim().min(1).max(32).optional(),
    priority: z.string().trim().min(1).max(16).optional(),
    severity: z.string().trim().min(1).max(16).optional(),
    assigneeName: z.string().trim().max(80).optional(),
    departmentName: z.string().trim().min(1).max(80).optional(),
    assigneeUserId: z.union([z.string().trim().min(1).max(64), z.number().int().positive(), z.null()]).optional(),
    ownerName: z.string().trim().max(80).optional(),
    dueDate: BulkDateSchema.optional(),
    plannedEnd: BulkDateSchema.optional(),
  })
  .strict();

export const BulkEditWorkItemsSchema = z
  .object({
    entityType: z.enum(BULK_EDIT_ENTITY_TYPES),
    ids: z
      .array(z.number().int().positive('条目 ID 必须为正整数'))
      .min(1, '请至少选择 1 条记录')
      .max(MAX_BULK_EDIT_IDS, `单次批量修改最多支持 ${MAX_BULK_EDIT_IDS} 条记录`),
    patch: BulkEditPatchSchema,
    expectedVersions: z.record(z.string(), z.number().int().positive()).optional(),
    /** Confirms closing rows whose linked records are still open. */
    forceClose: z.boolean().optional(),
  })
  .strict();

export type BulkEditWorkItemsInput = z.input<typeof BulkEditWorkItemsSchema>;

export interface BulkEditItemOutcome {
  id: number;
  code: string;
  reason: string;
  unclosedLinks?: IpdWorkItemLink[];
}

export interface BulkEditWorkItemsResult {
  entityType: BulkEditEntityType;
  requestedCount: number;
  updatedIds: number[];
  skipped: BulkEditItemOutcome[];
  failed: BulkEditItemOutcome[];
  /** Present only when some rows stayed open because of unclosed links. */
  hasUnclosedLinks?: true;
  unclosedLinks?: IpdWorkItemLink[];
}

export function isValidTaskStatus(val: string): val is IpdTaskStatus {
  return (IPD_TASK_STATUSES as readonly string[]).includes(val);
}

export function isValidTaskPriority(val: string): val is IpdTaskPriority {
  return (IPD_TASK_PRIORITIES as readonly string[]).includes(val);
}

export function isValidIssueStatus(val: string): val is IpdIssueStatus {
  return (IPD_ISSUE_STATUSES as readonly string[]).includes(val);
}

export function isValidIssueSeverity(val: string): val is IpdIssueSeverity {
  return (IPD_ISSUE_SEVERITIES as readonly string[]).includes(val);
}

// ==================== 3. Command Palette Search (Cmd+K) ====================

export const MAX_COMMAND_SEARCH_PER_GROUP = 8;

export interface CommandSearchItem {
  id: string;
  group: CommandSearchGroup;
  title: string;
  subtitle?: string;
  badge?: string;
  code?: string;
  navKey?: string;
  plmTab?: string;
  actionKey?: string;
  entityId?: number | string;
  keywords?: string[];
}

export interface CommandPaletteSearchResponse {
  query: string;
  limitPerGroup: number;
  totalCount: number;
  groups: Record<CommandSearchGroup, CommandSearchItem[]>;
}

export const CommandPaletteSearchSchema = z
  .object({
    q: z.string().trim().max(120, '搜索关键字不能超过 120 个字符').default(''),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_COMMAND_SEARCH_PER_GROUP)
      .default(MAX_COMMAND_SEARCH_PER_GROUP),
    groups: z.array(z.enum(COMMAND_SEARCH_GROUPS)).max(COMMAND_SEARCH_GROUPS.length).optional(),
  })
  .strict();

export type CommandPaletteSearchInput = z.input<typeof CommandPaletteSearchSchema>;
