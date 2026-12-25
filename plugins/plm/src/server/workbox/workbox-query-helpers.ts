import { canPlmAction, plmDefaults, type PlmPolicyAction } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import { projectCollection, projectScope } from '../project-scope';
import {
  scopeCoversCategory,
  type WorkboxApprovalCategory,
  type WorkboxApprovalItem,
  type WorkboxDelegationRecord,
  type WorkboxDeliverableItem,
  type WorkboxTaskItem,
  type WorkboxUrgency,
} from '../../shared/workbox/index.js';
import { isPostgresDb } from '../sap-plm-service.js';
import { CLOSED_NODE_STATUSES, openNodes } from '../workflow-node-query';
import { toPlain } from './errors.js';

const MS_PER_DAY = 86_400_000;

const PRIORITY_RANK: Record<string, number> = {
  P0: 0,
  S0: 0,
  P1: 1,
  S1: 1,
  P2: 2,
  S2: 2,
  P3: 3,
  S3: 3,
};

const URGENCY_RANK: Record<WorkboxUrgency, number> = {
  overdue: 0,
  due_soon: 1,
  normal: 2,
};

const ROLE_TO_LABELS: Record<string, readonly string[]> = {
  root: ['研发管理员'],
  admin: ['研发管理员'],
  rd_admin: ['研发管理员'],
  plm_admin: ['PLM管理员'],
  rd_builder: ['研发工程师', '研发构建者'],
  pdt_manager: ['PDT经理'],
  rd_pm: ['研发项目经理', 'PDT经理'],
  rd_engineer: ['研发工程师'],
  rd_hardware: ['硬件工程师', '硬件负责人'],
  hardware_engineer: ['硬件工程师', '硬件负责人'],
  ee_engineer: ['硬件工程师', '硬件负责人'],
  rd_structural: ['结构工程师', '结构负责人'],
  structural_engineer: ['结构工程师', '结构负责人'],
  me_engineer: ['结构工程师', '结构负责人'],
  rd_qa: ['测试负责人', '品质工程师', '品质采购'],
  qa_engineer: ['测试负责人', '品质工程师', '品质采购'],
  sqe: ['品质工程师', '品质采购'],
  procurement: ['采购工程师', '品质采购'],
};

const PROTECTED_ROLE_LABELS = new Set<string>(
  Object.values(ROLE_TO_LABELS)
    .flat()
    .map((s) => s.toLowerCase()),
);

export const PLM_ECR_REVIEW_ROLES = new Set<string>(plmDefaults['ecr.review']);

const ccbActions: Record<string, PlmPolicyAction> = {
  研发: 'ccb.rd', 结构: 'ccb.me', 硬件: 'ccb.ee', 品质采购: 'ccb.qa',
};

const CCB_DEPT_LABEL_KEYWORDS: Record<string, readonly string[]> = {
  研发: ['研发', 'pdt', '项目经理'],
  结构: ['结构', '机械'],
  硬件: ['硬件', '电子', '电路'],
  品质采购: ['品质', '测试', '采购', 'sqe', 'qa'],
};

export interface ReviewerIdentity {
  userId: string;
  name: string;
  roles: readonly string[];
  matchTokens: ReadonlySet<string>;
  isDelegated: boolean;
  delegation?: WorkboxDelegationRecord;
}

export function normalizeStr(val: unknown): string {
  return typeof val === 'string' ? val.trim() : val != null ? String(val).trim() : '';
}

export function parseJsonArray<T = Record<string, any>>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Splits multi-owner strings such as Feishu synced `'PDT经理、硬件工程师'` by Chinese/ASCII delimiters.
 */
export function splitOwnerTokens(rawName: unknown): string[] {
  const str = normalizeStr(rawName);
  if (!str) return [];
  return str
    .split(/[、,，;/|]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Builds canonical match tokens for matching source tables that lack a `user_id` column:
 * - Always derives trusted role labels from canonical `roles` (so `#userId` audit suffixes
 *   never break role matching).
 * - When `dbRolesVerified` is true, blocks a low-privilege user from impersonating a
 *   protected role label via self-edited `nickname`.
 */
export function buildIdentityMatchTokens(
  displayName: string,
  roles: readonly string[],
  dbRolesVerified = false,
): Set<string> {
  const tokens = new Set<string>();
  for (const role of roles) {
    const cleanRole = role.trim().toLowerCase();
    if (!cleanRole) continue;
    tokens.add(cleanRole);
    const mappedLabels = ROLE_TO_LABELS[role.trim()] ?? ROLE_TO_LABELS[cleanRole];
    if (mappedLabels) {
      for (const lbl of mappedLabels) tokens.add(lbl.toLowerCase());
    }
  }

  const baseName = displayName.trim().replace(/#\d+$/, '').trim();
  if (baseName) {
    const lower = baseName.toLowerCase();
    const isSpoofedProtectedRole =
      dbRolesVerified && PROTECTED_ROLE_LABELS.has(lower) && !tokens.has(lower);
    if (!isSpoofedProtectedRole) {
      tokens.add(lower);
    }
  }
  return tokens;
}

export function hasPlmEcrReviewRole(roles: readonly string[]): boolean {
  return canPlmAction('ecr.review', roles.map(role => role.trim()));
}

export function matchesCcbDepartment(dept: string, identity: ReviewerIdentity): boolean {
  const cleanDept = dept.trim();
  if (!cleanDept) return false;
  const action = ccbActions[cleanDept];
  if (Object.hasOwn(ccbActions, cleanDept) && canPlmAction(action, identity.roles.map(role => role.trim()))) {
    return true;
  }
  // For delegated identities (where DB roles of delegator may not be embedded), match delegator label
  if (identity.isDelegated) {
    const keywords = CCB_DEPT_LABEL_KEYWORDS[cleanDept] ?? [cleanDept.toLowerCase()];
    const lowerName = identity.name.toLowerCase();
    if (keywords.some((kw) => lowerName.includes(kw))) {
      return true;
    }
  }
  return false;
}

function parseDateMs(raw: unknown): number | null {
  if (raw instanceof Date && Number.isFinite(raw.getTime())) return raw.getTime();
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    const isoCandidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? `${trimmed}T23:59:59.999Z`
      : trimmed;
    const ms = new Date(isoCandidate).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function computeDueMeta(
  dueRaw: unknown,
  nowMs: number,
  dueSoonDays: number,
  forceOverdue = false,
): { dueDate: string | null; daysUntilDue: number | null; urgency: WorkboxUrgency } {
  const dueMs = parseDateMs(dueRaw);
  if (dueMs === null) {
    return { dueDate: null, daysUntilDue: null, urgency: forceOverdue ? 'overdue' : 'normal' };
  }
  const diffDays = Math.floor((dueMs - nowMs) / MS_PER_DAY);
  const dueDate = new Date(dueMs).toISOString().slice(0, 10);
  if (forceOverdue || diffDays < 0) {
    return { dueDate, daysUntilDue: diffDays, urgency: 'overdue' };
  }
  if (diffDays <= dueSoonDays) {
    return { dueDate, daysUntilDue: diffDays, urgency: 'due_soon' };
  }
  return { dueDate, daysUntilDue: diffDays, urgency: 'normal' };
}

export function matchesIdentity(
  rowUserId: unknown,
  rowName: unknown,
  identity: Pick<ReviewerIdentity, 'userId' | 'name' | 'matchTokens'>,
): boolean {
  const uid = normalizeStr(rowUserId);
  if (uid) return uid === identity.userId;
  const rowTokens = splitOwnerTokens(rowName);
  if (rowTokens.length === 0) return false;
  for (const tok of rowTokens) {
    if (identity.matchTokens.has(tok)) return true;
  }
  return false;
}

function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    /does not exist/i.test(msg) ||
    /no such table/i.test(msg) ||
    /unknown table/i.test(msg) ||
    /42P01/.test(msg)
  );
}

const nodeFields = ['id', 'project_work_item_id', 'node_key', 'code', 'archived', 'status',
  'is_tailored_out', 'node_type', 'lane_key', 'owner_name', 'owner_role'];
const nodeDetails = ['name', 'stage_label', 'delay_days', 'planned_end'];
const optionalFields = ['reviewer_user_id', 'owner_user_id', 'review_round', 'round', 'due_date'];

export const CLOSED_TASK_STATUSES = ['done', 'cancelled', 'closed', 'finished', '已完成', '已取消'];
export const CLOSED_ISSUE_STATUSES = ['closed', 'resolved', 'cancelled', '已闭环', '已关闭'];

function pendingItemQuery(db: Database, model: any, task: boolean) {
  const closed = task ? CLOSED_TASK_STATUSES : CLOSED_ISSUE_STATUSES;
  const fields = [
    'id', 'project_id', 'project_work_item_id', 'status', 'deleted_at', 'verification_round', 'round',
    'assignee_user_id', 'owner_user_id', 'user_id', 'assignee_name',
    ...(task ? ['task_code', 'owner_role'] : ['issue_code', 'owner_name', 'source_type']),
  ];
  const attributes = fields.filter(key => !model.rawAttributes || Object.hasOwn(model.rawAttributes, key));
  // Only fixed status constants enter SQL. Identity and delegation checks stay in the service.
  const open = db.sequelize?.literal
    ? { [Symbol.for('and')]: db.sequelize.literal(
        `LOWER(TRIM(COALESCE(status, ''))) NOT IN ('${closed.join("', '")}')`,
      ) }
    : { [Symbol.for('or')]: [{ status: null }, { status: { [Symbol.for('notIn')]: closed } }] };
  return {
    raw: true, attributes,
    where: {
      // Legacy models may omit this column. safeReadTable also checks returned rows.
      ...(model.rawAttributes?.deleted_at && { deleted_at: null }),
      ...(attributes.includes('status') && open),
    },
  };
}

function nodeQuery(db: Database, model: any, pendingOnly: boolean, probe: boolean) {
  const attributes: (string | [unknown, string])[] = probe ? ['id'] : [
    ...nodeFields, ...(pendingOnly ? [] : nodeDetails),
    ...optionalFields.filter(key => model.rawAttributes?.[key]),
  ];
  if (!probe && !pendingOnly && isPostgresDb(db) && db.sequelize.literal && model.rawAttributes?.raw_json) {
    attributes.push([db.sequelize.literal("raw_json->>'planned_end'"), 'legacy_planned_end']);
  }
  return { raw: true, attributes, where: openNodes(pendingOnly), ...(probe && { limit: 1 }) };
}

function nodeSelectSql(pendingOnly: boolean, probe: boolean) {
  const columns = probe ? ['id'] : [...nodeFields, ...(pendingOnly ? [] : nodeDetails)];
  const excluded = pendingOnly ? [...CLOSED_NODE_STATUSES, 'not_started'] : CLOSED_NODE_STATUSES;
  return `SELECT ${columns.join(', ')} FROM "rd_workflow_nodes"
    WHERE (archived = FALSE OR archived IS NULL)
      AND (is_tailored_out = FALSE OR is_tailored_out IS NULL)
      AND (status IS NULL OR status NOT IN ('${excluded.join("', '")}'))
      ${pendingOnly ? "AND (node_type = 'gate' OR lane_key = 'gate')" : ''}
      ${probe ? 'LIMIT 1' : ''}`;
}

/**
 * Gracefully queries the first available table among `candidateNames` (breaks on first hit).
 * Appends `logicalSource` to `degradedSources` and returns `[]` if missing.
 */
export async function safeReadTable(
  db: Database,
  logicalSource: string,
  candidateNames: readonly string[],
  degradedSources: string[],
  probe = false,
  pendingOnly = false,
): Promise<Record<string, any>[]> {
  for (const name of candidateNames) {
    const col = db.getCollection?.(name);
    if (col?.model && typeof col.model.findAll === 'function') {
      try {
        const options = name === 'rd_workflow_nodes'
          ? nodeQuery(db, col.model, pendingOnly, probe)
          : probe ? { limit: 1 }
          : pendingOnly && (logicalSource === 'rd_tasks' || logicalSource === 'rd_issues')
            ? pendingItemQuery(db, col.model, logicalSource === 'rd_tasks')
            : {};
        const rows = await col.model.findAll(options);
        return rows.map((r: unknown) => toPlain(r)).filter(row => !row.deleted_at);
      } catch (err) {
        if (!isMissingTableError(err)) {
          degradedSources.push(logicalSource);
          return [];
        }
      }
    }
  }

  const seq = db?.sequelize as any;
  if (seq && typeof seq.query === 'function') {
    for (const name of candidateNames) {
      // A missing model must never fall back to unrestricted project SQL.
      if (projectScope(db) && projectCollection(name)) continue;
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) continue;
      try {
        if (isPostgresDb(db)) {
          const check = await seq.query('SELECT to_regclass($1) AS rel', { bind: [name] });
          const checkRows = Array.isArray(check?.[0]) ? check[0] : check;
          if (!checkRows?.[0]?.rel) continue;
        } else {
          const check = await seq.query(
            `SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
            { replacements: [name] },
          );
          const checkRows = Array.isArray(check?.[0]) ? check[0] : check;
          if (!checkRows?.length) continue;
        }
        const res = await seq.query(name === 'rd_workflow_nodes'
          ? nodeSelectSql(pendingOnly, probe)
          : `SELECT * FROM "${name}" ${['rd_projects','rd_ipd_tasks','rd_ipd_issues'].includes(name) ? 'WHERE deleted_at IS NULL' : ''} LIMIT ${probe ? 1 : 1000}`);
        const rows = Array.isArray(res?.[0]) ? res[0] : res;
        return Array.isArray(rows) ? rows.map((r: unknown) => toPlain(r)) : [];
      } catch {
        // Ignore and fall through to next candidate
      }
    }
  }

  degradedSources.push(logicalSource);
  return [];
}

export function findMatchingReviewer(
  identities: readonly ReviewerIdentity[],
  category: WorkboxApprovalCategory,
  rowUserId: unknown,
  rowName: unknown,
  excludeUserIds?: ReadonlySet<string>,
): ReviewerIdentity | null {
  for (const id of identities) {
    if (excludeUserIds?.has(id.userId)) continue;
    if (id.isDelegated && id.delegation && !scopeCoversCategory(id.delegation.scope, category)) {
      continue;
    }
    if (matchesIdentity(rowUserId, rowName, id)) {
      return id;
    }
  }
  return null;
}

export function buildDelegationFields(matched: ReviewerIdentity) {
  if (!matched.isDelegated || !matched.delegation) {
    return { isDelegated: false };
  }
  return {
    isDelegated: true,
    delegatedFromUserId: matched.delegation.delegator_user_id,
    delegatedFromName: matched.delegation.delegator_name,
    delegationId: matched.delegation.id,
    delegationScope: matched.delegation.scope,
    delegationValidTo: matched.delegation.valid_to,
  };
}

export function sortTasks(items: WorkboxTaskItem[]): WorkboxTaskItem[] {
  return [...items].sort((a, b) => {
    const uDiff = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
    if (uDiff !== 0) return uDiff;
    const aDue = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    const bDue = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    if (aDue !== bDue) return aDue - bDue;
    const aPrio = PRIORITY_RANK[a.priority] ?? 9;
    const bPrio = PRIORITY_RANK[b.priority] ?? 9;
    if (aPrio !== bPrio) return aPrio - bPrio;
    return a.code.localeCompare(b.code);
  });
}

export function sortApprovals(items: WorkboxApprovalItem[]): WorkboxApprovalItem[] {
  return [...items].sort((a, b) => {
    const uDiff = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
    if (uDiff !== 0) return uDiff;
    if (a.isDelegated !== b.isDelegated) return a.isDelegated ? 1 : -1;
    const aDue = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    const bDue = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    if (aDue !== bDue) return aDue - bDue;
    return a.refCode.localeCompare(b.refCode);
  });
}

export function sortDeliverables(items: WorkboxDeliverableItem[]): WorkboxDeliverableItem[] {
  return [...items].sort((a, b) => {
    const uDiff = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
    if (uDiff !== 0) return uDiff;
    const aDue = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    const bDue = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    if (aDue !== bDue) return aDue - bDue;
    return a.deliverableName.localeCompare(b.deliverableName);
  });
}

export function extractRoundNumber(rawRound: unknown, codeFallback?: string): number {
  const num = Number(rawRound);
  if (Number.isInteger(num) && num >= 1) return num;
  if (codeFallback) {
    const match = /-R(\d+)(?:-|$)/i.exec(codeFallback);
    if (match) {
      const parsed = Number.parseInt(match[1]!, 10);
      if (Number.isInteger(parsed) && parsed >= 1) return parsed;
    }
  }
  return 1;
}

/**
 * Collapses duplicate Workbox tasks/issues sharing the same deterministic `dedupeKey`,
 * while preserving distinct verification rounds as separate items.
 */
export function dedupeWorkboxTasks(items: WorkboxTaskItem[]): WorkboxTaskItem[] {
  const seen = new Map<string, WorkboxTaskItem>();
  for (const item of items) {
    const key = item.dedupeKey ?? item.id;
    if (!seen.has(key)) seen.set(key, item);
  }
  return Array.from(seen.values());
}

/**
 * Collapses duplicate approval references to the same approval round (e.g. direct vs delegated)
 * into a single actionable entry (preferring direct `!isDelegated` over delegated), while
 * keeping distinct approval rounds (`r1`, `r2`, ...) separate.
 */
export function dedupeWorkboxApprovals(items: WorkboxApprovalItem[]): WorkboxApprovalItem[] {
  const seen = new Map<string, WorkboxApprovalItem>();
  for (const item of items) {
    const key = item.dedupeKey ?? item.id;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, item);
    } else if (existing.isDelegated && !item.isDelegated) {
      seen.set(key, item);
    }
  }
  return Array.from(seen.values());
}
