import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  DEFAULT_TIMESHEET_DEPARTMENTS,
  type IpdTimesheetDepartmentOption,
  type IpdTimesheetDepartmentsResponse,
} from '../../shared/ipd-ops/index';
import type { WorkbenchActor } from '../auth-helpers';
import { isPostgresDb } from '../sap-plm-service';
import { IpdOpsServiceError, toPlain } from './errors';
import { scanWorkItemsSyncPii } from './pii-check';

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);
const ONTOLOGY_ORG_TYPES = new Set(['department', 'org_unit', 'organization']);
const ONTOLOGY_ALL_TYPES = new Set(['department', 'org_unit', 'organization', 'product_line']);
const INACTIVE_STATUSES = new Set(['archived', 'inactive', 'deleted', 'disabled']);
const SAFE_USER_DEPT_COLUMNS = ['department', 'department_name', 'dept_name'] as const;

function sanitizeDepartmentLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed || trimmed.length > 100) return null;
  if (trimmed.includes('@')) return null;
  if (scanWorkItemsSyncPii(trimmed).length > 0) return null;
  return trimmed;
}

function makeDeterministicCode(prefix: string, name: string): string {
  if (/^[A-Za-z0-9][A-Za-z0-9._-]{1,47}$/.test(name)) {
    return name;
  }
  const digest = createHash('sha256').update(name).digest('hex').slice(0, 10);
  return `${prefix}_${digest}`;
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function extractSqlRows(raw: unknown): Record<string, any>[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    if (raw.length > 0 && Array.isArray(raw[0])) {
      return (raw[0] as unknown[]).map((r) => toPlain(r));
    }
    return raw.map((r) => toPlain(r));
  }
  if (typeof raw === 'object' && Array.isArray((raw as { rows?: unknown }).rows)) {
    return ((raw as { rows: unknown[] }).rows).map((r) => toPlain(r));
  }
  return [];
}

async function safePgQuery(
  db: Database,
  sql: string,
  bind?: unknown[],
): Promise<Record<string, any>[] | null> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return null;
  }
  try {
    const raw = await db.sequelize.query(sql, bind ? { bind } : undefined);
    return extractSqlRows(raw);
  } catch {
    return null;
  }
}

/**
 * Extracts strictly non-PII department name metadata from the session user object.
 * Never reads emails, phone numbers, employee numbers, or personal identifiers.
 */
export function extractViewerDepartmentHint(
  user: Record<string, unknown> | undefined,
): string | null {
  if (!user || typeof user !== 'object') return null;
  const nested = [user.profile, user.metadata, user.oidc, user.claims].filter(
    (obj): obj is Record<string, unknown> => Boolean(obj && typeof obj === 'object' && !Array.isArray(obj)),
  );
  const candidates: unknown[] = [
    user.department,
    user.departmentName,
    user.department_name,
    user.deptName,
    user.dept_name,
    user.dept,
    user.orgUnit,
    user.org_unit,
  ];
  for (const bag of nested) {
    candidates.push(
      bag.department,
      bag.departmentName,
      bag.department_name,
      bag.deptName,
      bag.dept_name,
      bag.orgUnit,
      bag.org_unit,
    );
  }
  for (const raw of candidates) {
    const safe = sanitizeDepartmentLabel(raw);
    if (safe) return safe;
  }
  return null;
}

function parseConfiguredFallbackDepartments(
  env: Record<string, string | undefined>,
): IpdTimesheetDepartmentOption[] {
  const raw = env.RD_TIMESHEET_DEPARTMENTS?.trim();
  if (!raw) {
    return DEFAULT_TIMESHEET_DEPARTMENTS.map((item) => ({ ...item }));
  }

  const parsedList: IpdTimesheetDepartmentOption[] = [];
  if (raw.startsWith('[')) {
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        for (const entry of arr) {
          if (typeof entry === 'string') {
            const name = sanitizeDepartmentLabel(entry);
            if (name) {
              parsedList.push({
                code: makeDeterministicCode('cfg', name),
                name,
                source: 'default',
              });
            }
          } else if (entry && typeof entry === 'object') {
            const obj = entry as Record<string, unknown>;
            const name = sanitizeDepartmentLabel(obj.name);
            if (!name) continue;
            const code = sanitizeDepartmentLabel(obj.code) ?? makeDeterministicCode('cfg', name);
            const parentName = sanitizeDepartmentLabel(obj.parentName) ?? undefined;
            parsedList.push({
              code,
              name,
              ...(parentName ? { parentName } : {}),
              source: 'default',
            });
          }
        }
      }
    } catch {
      // Fall through to comma-split / built-in defaults
    }
  } else {
    for (const part of raw.split(',')) {
      const name = sanitizeDepartmentLabel(part);
      if (name) {
        parsedList.push({
          code: makeDeterministicCode('cfg', name),
          name,
          source: 'default',
        });
      }
    }
  }

  return parsedList.length > 0
    ? parsedList
    : DEFAULT_TIMESHEET_DEPARTMENTS.map((item) => ({ ...item }));
}

async function readOntologyDepartments(db: Database): Promise<{
  orgItems: IpdTimesheetDepartmentOption[];
  lineItems: IpdTimesheetDepartmentOption[];
}> {
  let entityRows: Record<string, any>[] | null = null;
  let relationRows: Record<string, any>[] = [];

  if (isPostgresDb(db)) {
    const reg = await safePgQuery(
      db,
      `SELECT to_regclass('public.ont_entities') AS entities_tbl,
              to_regclass('public.ont_entity_relations') AS rels_tbl`,
    );
    const hasEntities = Boolean(reg?.[0]?.entities_tbl);
    const hasRels = Boolean(reg?.[0]?.rels_tbl);
    if (hasEntities) {
      const [entities, rels] = await Promise.all([
        safePgQuery(
          db,
          `SELECT "entity_id", "entity_type", "canonical_code", "display_name", "owner_line", "status", "attrs_json"
           FROM "public"."ont_entities"
           WHERE "entity_type" IN ('department', 'org_unit', 'organization', 'product_line')
             AND "expired_at" IS NULL`,
        ),
        hasRels
          ? safePgQuery(
              db,
              `SELECT "from_entity_id", "to_entity_id", "relation_type"
               FROM "public"."ont_entity_relations"
               WHERE "relation_type" IN ('BELONGS_TO', 'BELONGS_TO_ORG', 'BELONGS_TO_DEPARTMENT', 'CHILD_OF', 'PARENT_OF', 'BELONGS_TO_LINE')
                 AND "expired_at" IS NULL`,
            )
          : Promise.resolve(null),
      ]);
      entityRows = entities;
      relationRows = rels ?? [];
    }
  } else {
    const ontCol = db.getCollection?.('ont_entities');
    if (ontCol?.model && typeof ontCol.model.findAll === 'function') {
      try {
        const rows = await ontCol.model.findAll();
        entityRows = (rows as unknown[])
          .map((r) => toPlain(r))
          .filter(
            (r) =>
              ONTOLOGY_ALL_TYPES.has(String(r.entity_type ?? '').trim()) &&
              (r.expired_at === null || r.expired_at === undefined),
          );
      } catch {
        entityRows = null;
      }
    }
    const relCol = db.getCollection?.('ont_entity_relations');
    if (relCol?.model && typeof relCol.model.findAll === 'function') {
      try {
        const rows = await relCol.model.findAll();
        relationRows = (rows as unknown[])
          .map((r) => toPlain(r))
          .filter((r) => r.expired_at === null || r.expired_at === undefined);
      } catch {
        relationRows = [];
      }
    }
  }

  if (!entityRows || entityRows.length === 0) {
    return { orgItems: [], lineItems: [] };
  }

  const nameByEntityId = new Map<string, string>();
  const nameByCode = new Map<string, string>();
  const activeRows: Record<string, any>[] = [];

  for (const row of entityRows) {
    const status = String(row.status ?? 'active').trim().toLowerCase();
    if (INACTIVE_STATUSES.has(status)) continue;
    const entityType = String(row.entity_type ?? '').trim();
    if (!ONTOLOGY_ALL_TYPES.has(entityType)) continue;
    const name = sanitizeDepartmentLabel(row.display_name ?? row.canonical_code);
    if (!name) continue;
    activeRows.push(row);
    const entityId = typeof row.entity_id === 'string' ? row.entity_id.trim() : '';
    const canonicalCode = typeof row.canonical_code === 'string' ? row.canonical_code.trim() : '';
    if (entityId) nameByEntityId.set(entityId, name);
    if (canonicalCode) nameByCode.set(canonicalCode, name);
  }

  const parentEntityIdByChild = new Map<string, string>();
  for (const rel of relationRows) {
    const fromId = typeof rel.from_entity_id === 'string' ? rel.from_entity_id.trim() : '';
    const toId = typeof rel.to_entity_id === 'string' ? rel.to_entity_id.trim() : '';
    const relType = String(rel.relation_type ?? '').trim().toUpperCase();
    if (!fromId || !toId) continue;
    if (relType === 'PARENT_OF') {
      parentEntityIdByChild.set(toId, fromId);
    } else {
      parentEntityIdByChild.set(fromId, toId);
    }
  }

  const orgItems: IpdTimesheetDepartmentOption[] = [];
  const lineItems: IpdTimesheetDepartmentOption[] = [];

  for (const row of activeRows) {
    const entityType = String(row.entity_type ?? '').trim();
    const entityId = typeof row.entity_id === 'string' ? row.entity_id.trim() : '';
    const canonicalCode = sanitizeDepartmentLabel(row.canonical_code);
    const name = sanitizeDepartmentLabel(row.display_name ?? row.canonical_code);
    if (!name) continue;

    const attrs = parseJsonObject(row.attrs_json);
    const relParentId = entityId ? parentEntityIdByChild.get(entityId) : undefined;
    const rawParent =
      (relParentId ? nameByEntityId.get(relParentId) : undefined) ??
      attrs.parent_name ??
      attrs.parentName ??
      attrs.parent_department ??
      attrs.parentDepartment ??
      (typeof attrs.parent_code === 'string' ? nameByCode.get(attrs.parent_code.trim()) : undefined) ??
      (entityType !== 'product_line' && typeof row.owner_line === 'string'
        ? nameByCode.get(row.owner_line.trim()) ?? row.owner_line
        : undefined);
    const parentName = sanitizeDepartmentLabel(rawParent);
    const code = canonicalCode ?? makeDeterministicCode('ont', name);

    const option: IpdTimesheetDepartmentOption = {
      code,
      name,
      ...(parentName && parentName !== name ? { parentName } : {}),
      source: 'ontology',
    };
    if (ONTOLOGY_ORG_TYPES.has(entityType)) {
      orgItems.push(option);
    } else {
      lineItems.push(option);
    }
  }

  return { orgItems, lineItems };
}

async function readUsersNonPiiDepartments(
  db: Database,
  userId: string,
): Promise<{ viewerDept: string | null; allUserDepts: string[] }> {
  let viewerDept: string | null = null;
  const allUserDepts: string[] = [];

  if (isPostgresDb(db)) {
    const colRows = await safePgQuery(
      db,
      `SELECT "column_name"
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'users'
         AND column_name IN ('department', 'department_name', 'dept_name')`,
    );
    const available = new Set((colRows ?? []).map((r) => String(r.column_name ?? '')));
    const chosenCol = SAFE_USER_DEPT_COLUMNS.find((c) => available.has(c));
    if (chosenCol) {
      const [mineRows, distinctRows] = await Promise.all([
        safePgQuery(
          db,
          `SELECT "${chosenCol}" AS dept
           FROM "public"."users"
           WHERE CAST("id" AS TEXT) = $1
           LIMIT 1`,
          [userId],
        ),
        safePgQuery(
          db,
          `SELECT DISTINCT "${chosenCol}" AS dept
           FROM "public"."users"
           WHERE "${chosenCol}" IS NOT NULL AND TRIM("${chosenCol}") <> ''
           LIMIT 200`,
        ),
      ]);
      viewerDept = sanitizeDepartmentLabel(mineRows?.[0]?.dept);
      for (const row of distinctRows ?? []) {
        const safe = sanitizeDepartmentLabel(row.dept);
        if (safe) allUserDepts.push(safe);
      }
    }
    return { viewerDept, allUserDepts };
  }

  // Mock/non-Postgres fallback: read ONLY non-PII department fields from users collection
  const usersCol = db.getCollection?.('users');
  if (usersCol?.model && typeof usersCol.model.findAll === 'function') {
    try {
      const rows = (await usersCol.model.findAll()) as unknown[];
      for (const rawRow of rows) {
        const plain = toPlain(rawRow);
        const safe = sanitizeDepartmentLabel(
          plain.department ?? plain.department_name ?? plain.dept_name,
        );
        if (!safe) continue;
        allUserDepts.push(safe);
        if (!viewerDept && String(plain.id ?? '').trim() === userId) {
          viewerDept = safe;
        }
      }
    } catch {
      // Ignore unavailable users table
    }
  }

  return { viewerDept, allUserDepts };
}

async function readTimesheetHistoricalDepartments(
  db: Database,
  userId: string,
): Promise<{ historicalDepts: string[]; recentUserDept: string | null }> {
  const historicalDepts: string[] = [];
  let recentUserDept: string | null = null;

  const col = db.getCollection?.('rd_ipd_timesheets');
  if (!col?.model || typeof col.model.findAll !== 'function') {
    return { historicalDepts, recentUserDept };
  }

  try {
    const rows = (await col.model.findAll({
      order: [
        ['entry_date', 'DESC'],
        ['id', 'DESC'],
      ],
    })) as unknown[];
    for (const rawRow of rows) {
      const plain = toPlain(rawRow);
      const safe = sanitizeDepartmentLabel(plain.department);
      if (!safe) continue;
      historicalDepts.push(safe);
      if (!recentUserDept && String(plain.submitted_by_user_id ?? '').trim() === userId) {
        recentUserDept = safe;
      }
    }
  } catch {
    // Gracefully degrade if timesheet table not initialized yet
  }

  return { historicalDepts, recentUserDept };
}

export interface ListIpdTimesheetDepartmentsOptions {
  viewerDepartmentHint?: string | null;
  env?: Record<string, string | undefined>;
}

/**
 * Lightweight, strictly Zero-PII read-only department directory for Timesheet UX.
 * Sources (priority order):
 *  1. Synced org/department entities from `public.ont_entities`
 *  2. Non-PII `department` metadata from viewer profile / `users` table
 *  3. Configurable / standard R&D fallback list when ontology has no org rows yet
 *  4. Distinct historical `department` values from `rd_ipd_timesheets`
 */
export async function listIpdTimesheetDepartments(
  db: Database,
  actor: WorkbenchActor,
  options: ListIpdTimesheetDepartmentsOptions = {},
): Promise<IpdTimesheetDepartmentsResponse> {
  const userId = actor?.userId?.trim() ?? '';
  if (!userId || GUEST_IDENTIFIERS.has(userId.toLowerCase())) {
    throw new IpdOpsServiceError('UNAUTHORIZED', 401, '请先登录后再获取所属部门目录');
  }

  const [{ orgItems, lineItems }, { viewerDept, allUserDepts }, { historicalDepts, recentUserDept }] =
    await Promise.all([
      readOntologyDepartments(db),
      readUsersNonPiiDepartments(db, userId),
      readTimesheetHistoricalDepartments(db, userId),
    ]);

  const byName = new Map<string, IpdTimesheetDepartmentOption>();
  const codeToName = new Map<string, string>();

  const addOption = (opt: IpdTimesheetDepartmentOption) => {
    const safeName = sanitizeDepartmentLabel(opt.name);
    if (!safeName) return;
    const key = safeName.toLowerCase();
    const safeParent = sanitizeDepartmentLabel(opt.parentName) ?? undefined;
    const existing = byName.get(key);
    if (existing) {
      if (!existing.parentName && safeParent && safeParent !== safeName) {
        existing.parentName = safeParent;
      }
      if (!codeToName.has(opt.code.toLowerCase())) {
        codeToName.set(opt.code.toLowerCase(), existing.name);
      }
      return;
    }
    const normalized: IpdTimesheetDepartmentOption = {
      code: opt.code,
      name: safeName,
      ...(safeParent && safeParent !== safeName ? { parentName: safeParent } : {}),
      source: opt.source,
    };
    byName.set(key, normalized);
    codeToName.set(normalized.code.toLowerCase(), normalized.name);
  };

  // 1. Ontology departments / org_units / organizations, then product_lines
  for (const item of orgItems) addOption(item);
  for (const item of lineItems) addOption(item);

  // 2. Fallback standard R&D/org list when ontology has no department/org_unit/organization rows yet
  if (orgItems.length === 0) {
    for (const item of parseConfiguredFallbackDepartments(options.env ?? process.env)) {
      addOption(item);
    }
  }

  // 3. Non-PII viewer profile & users.department values (avoid duplicating canonical code matches)
  const viewerHint = sanitizeDepartmentLabel(options.viewerDepartmentHint);
  const matchedViewerDept = viewerHint ?? viewerDept;
  if (matchedViewerDept && !codeToName.has(matchedViewerDept.toLowerCase())) {
    addOption({
      code: makeDeterministicCode('profile', matchedViewerDept),
      name: matchedViewerDept,
      source: 'profile',
    });
  }
  for (const deptName of allUserDepts) {
    if (!codeToName.has(deptName.toLowerCase())) {
      addOption({
        code: makeDeterministicCode('profile', deptName),
        name: deptName,
        source: 'profile',
      });
    }
  }

  // 4. Distinct historical departments from rd_ipd_timesheets so legacy values never break
  for (const deptName of historicalDepts) {
    if (!codeToName.has(deptName.toLowerCase())) {
      addOption({
        code: makeDeterministicCode('hist', deptName),
        name: deptName,
        source: 'timesheet_history',
      });
    }
  }

  const resolveCanonical = (candidate: string | null): string | null => {
    if (!candidate) return null;
    const lower = candidate.toLowerCase();
    return byName.get(lower)?.name ?? codeToName.get(lower) ?? candidate;
  };

  const defaultDepartment = resolveCanonical(matchedViewerDept) ?? resolveCanonical(recentUserDept);

  return {
    departments: Array.from(byName.values()),
    defaultDepartment,
  };
}
