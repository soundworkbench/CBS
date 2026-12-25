import type { Database } from '@nocobase/database';
import { userId as accountId } from '../../../../workbench-shell/src/shared/notifications';
import { activeDirectoryPeople, directoryLinks } from '../plm/org-directory';
import { personName } from '../../shared/ipd-ops/person';
import { scanZeroPiiStrict } from '../pii-guard';
import { isPostgresDb } from '../sap-plm-service';
import { parseJsonArray, parseJsonObject, toPlainRow } from './ipd-error';

export type EmployeeDirectorySource = 'directory' | 'project_fallback';

export interface EmployeeDirectoryItem {
  userId?: string | null;
  departmentName?: string;
  name: string;
  source: EmployeeDirectorySource;
}

export interface EmployeeDirectoryResponse {
  items: EmployeeDirectoryItem[];
  total: number;
  source: EmployeeDirectorySource | 'empty';
}

const IGNORED_NAMES = new Set([
  'root',
  'admin',
  'administrator',
  'guest',
  'anonymous',
  'nocobase',
  'system',
  '待分配',
  '未分配',
  'pdt',
]);

/**
 * Sanitizes a display name so ONLY pure human names / non-PII labels are exposed.
 * Strictly strips emails, phone numbers, Feishu open_id/union_id, and Meegle user keys.
 */
export function sanitizeEmployeeDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed || trimmed.length > 64) return null;
  if (IGNORED_NAMES.has(trimmed.toLowerCase())) return null;
  if (scanZeroPiiStrict(trimmed).length > 0) return null;
  return trimmed;
}

function splitOwnerTokens(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(/[、,，;；/]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export async function readUsersDirectoryEntries(
  db: Database,
  transaction?: unknown,
): Promise<Array<{ userId: string | null; name: string }>> {
  const entries: Array<{ userId: string | null; name: string }> = [];

  if (isPostgresDb(db)) {
    try {
      const colCheck = (await db.sequelize.query(
        `SELECT column_name
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'users'
            AND column_name IN ('id', 'nickname')`, { transaction },
      )) as [Array<{ column_name?: string }>, unknown];
      const colNames = new Set(
        (Array.isArray(colCheck?.[0]) ? colCheck[0] : [])
          .map((c) => c?.column_name)
          .filter(Boolean),
      );
      if (!colNames.size && transaction) return [];
      if (colNames.has('nickname')) {
        const hasId = colNames.has('id');
        const sql = hasId
          ? `SELECT "id", "nickname"
               FROM "public"."users"
              WHERE "nickname" IS NOT NULL
                AND BTRIM("nickname") <> ''
              ORDER BY "nickname" ASC, "id" ASC`
          : `SELECT DISTINCT "nickname"
               FROM "public"."users"
              WHERE "nickname" IS NOT NULL
                AND BTRIM("nickname") <> ''
              ORDER BY "nickname" ASC`;
        const res = (await db.sequelize.query(sql, { transaction })) as [
          Array<{ id?: unknown; nickname?: unknown }>,
          unknown,
        ];
        const rows = Array.isArray(res?.[0]) ? res[0] : [];
        for (const row of rows) {
          const clean = sanitizeEmployeeDisplayName(row?.nickname);
          if (!clean) continue;
          const uid =
            hasId && row?.id != null && String(row.id).trim() ? String(row.id).trim() : null;
          entries.push({ userId: uid, name: clean });
        }
        return entries;
      }
    } catch {
      // Fall through to ORM lookup
    }
  }

  const usersCol = db.getCollection?.('users');
  if (usersCol?.model && typeof usersCol.model.findAll === 'function') {
    try {
      const attrs = usersCol.model.rawAttributes;
      const attributes = attrs && !('id' in attrs) ? ['nickname'] : ['id', 'nickname'];
      const rows = (await usersCol.model.findAll({ attributes, transaction })) as unknown[];
      for (const item of rows) {
        const plain = toPlainRow(item);
        const clean = sanitizeEmployeeDisplayName(plain.nickname);
        if (!clean) continue;
        const uid = plain.id != null && String(plain.id).trim() ? String(plain.id).trim() : null;
        entries.push({ userId: uid, name: clean });
      }
    } catch {
      // Ignore unavailable users collection
    }
  }

  return entries;
}

export async function readEmployeeDirectory(db: Database, transaction?: unknown): Promise<{
  authoritative: boolean;
  entries: Array<{ name: string; userId: string | null; departmentName?: string }>;
}> {
  const people = await activeDirectoryPeople(db, transaction);
  if (people === null) return { authoritative: false, entries: await readUsersDirectoryEntries(db, transaction) };
  const accounts = new Map<string, string>();
  if (people.some(p => p.userId)) {
    for (const user of await readUsersDirectoryEntries(db, transaction)) {
      if (user.userId) accounts.set(user.userId, user.name);
    }
  }
  const entries = people.filter(p => personName(sanitizeEmployeeDisplayName(p.name)))
    .map(({ name, departmentName, userId }) => ({
      name, departmentName, userId: userId && accounts.get(userId) === name ? userId : null,
    }));
  return { authoritative: true, entries };
}

const accountFields = ['status', 'disabled', 'isDisabled', 'is_disabled', 'active', 'isActive', 'is_active',
  'isGuest', 'deletedAt', 'deleted_at'];

/** Attributes to select so that `isEnabledAccount` can judge the row. */
export function accountAttributes(model: Record<string, any>, ...fields: string[]) {
  const known: object | undefined = model.rawAttributes;
  return ['id', ...[...fields, ...accountFields].filter(key => !known || key in known)];
}

export function isEnabledAccount(user: Record<string, unknown>): boolean {
  return !user.deletedAt && !user.deleted_at &&
    ![user.disabled, user.isDisabled, user.is_disabled, user.isGuest].some(v => v === true || v === 1) &&
    ![user.active, user.isActive, user.is_active].some(v => v === false || v === 0) &&
    !['disabled', 'inactive', 'locked', 'suspended'].includes(String(user.status).trim().toLowerCase());
}

interface AccountRef { userId?: string | null; memberId?: string | null; displayName?: string }

/**
 * Finds accounts for people whose directory link has not been synced yet, such as after a first login.
 * The directory holds no contact identifiers, so an unlinked member can only match by exact name.
 * Namesakes, departed members and accounts linked to someone else never match.
 */
async function accountLookup(db: Database, transaction?: unknown) {
  const model = db.getCollection?.('users')?.model;
  const users: Record<string, unknown>[] = model
    ? (await model.findAll({ attributes: accountAttributes(model, 'nickname'), transaction })).map(toPlainRow) : [];
  const enabled = new Map<string, string | null>();
  const idByName = new Map<string, string | null>();
  for (const user of users) {
    const id = accountId.safeParse(user.id);
    if (!id.success || !isEnabledAccount(user)) continue;
    const name = sanitizeEmployeeDisplayName(user.nickname);
    enabled.set(id.data, name);
    if (name) idByName.set(name, idByName.has(name) ? null : id.data);
  }

  const members = await directoryLinks(db, transaction);
  const reserved = new Set(members.map(m => m.linkedUserId).filter(Boolean));
  const membersByName = new Map<string, typeof members>();
  for (const m of members) {
    const namesakes = membersByName.get(m.displayName);
    if (namesakes) namesakes.push(m);
    else membersByName.set(m.displayName, [m]);
  }
  const unlinked = (name: string | null) => {
    if (!name) return null;
    const namesakes = membersByName.get(name) ?? [];
    if (namesakes.length > 1 || namesakes.some(m => !m.active || m.linkedUserId)) return null;
    const id = idByName.get(name);
    return id && !reserved.has(id) ? id : null;
  };
  const resolve = ({ memberId, displayName }: AccountRef) => {
    const name = sanitizeEmployeeDisplayName(displayName);
    const namesakes = membersByName.get(name ?? '') ?? [];
    const member = (memberId && members.find(m => m.memberKey === memberId))
      || (namesakes.length === 1 ? namesakes[0] : null);
    if (!member) return unlinked(name);
    if (!member.active || (name && name !== member.displayName)) return null;
    if (!member.linkedUserId) return unlinked(member.displayName);
    return enabled.has(member.linkedUserId) ? member.linkedUserId : null;
  };
  const byMemberKey = new Map<string, typeof members[number]>();
  for (const m of members) {
    if (m.memberKey) byMemberKey.set(m.memberKey, m);
  }
  const inactive = new Set(members.filter(m => !m.active).map(m => m.linkedUserId));
  const activeId = (value: unknown) => {
    const id = accountId.safeParse(value);
    return id.success && enabled.has(id.data) && !inactive.has(id.data) ? id.data : null;
  };
  return { unlinked, resolve, byMemberKey, activeId, nickname: (id: string) => enabled.get(id) };
}

export async function readAccountLookup(db: Database, transaction?: unknown) {
  return accountLookup(db, transaction);
}

/** Fills in missing account IDs. Refs that do not match exactly one enabled account stay unchanged. */
export async function fillAccountIds<T extends AccountRef>(db: Database, refs: T[], transaction?: unknown): Promise<T[]> {
  if (refs.every(ref => ref.userId)) return refs;
  const { resolve } = await accountLookup(db, transaction);
  return refs.map(ref => {
    const userId = ref.userId ? null : resolve(ref);
    return userId ? { ...ref, userId } : ref;
  });
}

/**
 * The directory as people pick from it. `readEmployeeDirectory` stays limited to confirmed links
 * because it also decides project ownership and matches names from external syncs.
 */
export async function readSelectableDirectory(db: Database, transaction?: unknown) {
  const directory = await readEmployeeDirectory(db, transaction);
  if (!directory.authoritative || directory.entries.every(entry => entry.userId)) return directory;
  const { unlinked } = await accountLookup(db, transaction);
  return { ...directory, entries: directory.entries.map(entry =>
    entry.userId ? entry : { ...entry, userId: unlinked(entry.name) }) };
}

async function readSyncedProjectMemberFallbackNames(db: Database): Promise<string[]> {
  const names: string[] = [];

  const projCol = db.getCollection?.('rd_projects');
  if (projCol?.model && typeof projCol.model.findAll === 'function') {
    try {
      const rows = (await projCol.model.findAll({
        limit: 500,
      })) as unknown[];
      for (const item of rows) {
        const plain = toPlainRow(item);
        for (const token of splitOwnerTokens(plain.lpdt_role_code)) {
          const clean = sanitizeEmployeeDisplayName(token);
          if (clean) names.push(clean);
        }
        const rawJson = parseJsonObject<Record<string, unknown>>(plain.raw_json);
        const rm = parseJsonObject<Record<string, unknown>>(rawJson?.roadmap);
        for (const token of splitOwnerTokens(rm?.owner)) {
          const clean = sanitizeEmployeeDisplayName(token);
          if (clean) names.push(clean);
        }
      }
    } catch {
      // Ignore unavailable rd_projects table
    }
  }

  const nodeCol = db.getCollection?.('rd_workflow_nodes');
  if (nodeCol?.model && typeof nodeCol.model.findAll === 'function') {
    try {
      const rows = (await nodeCol.model.findAll({
        limit: 1000,
      })) as unknown[];
      for (const item of rows) {
        const plain = toPlainRow(item);
        for (const token of splitOwnerTokens(plain.owner_name)) {
          const clean = sanitizeEmployeeDisplayName(token);
          if (clean) names.push(clean);
        }
        const rawJson = parseJsonObject<Record<string, unknown>>(plain.raw_json);
        for (const ow of parseJsonArray<unknown>(rawJson?.ow)) {
          const clean = sanitizeEmployeeDisplayName(ow);
          if (clean) names.push(clean);
        }
      }
    } catch {
      // Ignore unavailable rd_workflow_nodes table
    }
  }

  return names;
}

/**
 * Strictly Zero-PII read-only employee directory for Project Manager selection.
 * Never reads or returns emails, phone numbers, open_id, union_id, or employee numbers.
 * Falls back to distinct synced project member names when the org user directory is empty.
 */
export async function listIpdEmployeeDirectory(
  db: Database,
  options: { search?: string | null; limit?: number } = {},
): Promise<EmployeeDirectoryResponse> {
  const search = typeof options.search === 'string' ? options.search.trim().toLowerCase() : '';
  const limit = Math.max(1, Math.min(1000, Number(options.limit ?? 100) || 100));

  const { authoritative, entries: dirEntries } = await readSelectableDirectory(db);
  const seen = new Map<string, EmployeeDirectoryItem>();
  let source: EmployeeDirectoryResponse['source'] = 'empty';

  if (authoritative || dirEntries.length > 0) {
    source = 'directory';
    for (const entry of dirEntries) {
      const { departmentName } = entry;
      const key = entry.userId ? `uid:${entry.userId}` : `name:${entry.name.toLowerCase()}:${departmentName}`;
      if (!seen.has(key)) {
        seen.set(
          key,
          { name: entry.name, source: 'directory', ...(entry.userId && { userId: entry.userId }),
            ...(departmentName && { departmentName }) },
        );
      }
    }
  } else {
    const fallbackNames = await readSyncedProjectMemberFallbackNames(db);
    if (fallbackNames.length > 0) {
      source = 'project_fallback';
      for (const name of fallbackNames) {
        const key = name.toLowerCase();
        if (!seen.has(key)) seen.set(key, { name, source: 'project_fallback' });
      }
    }
  }

  let items = Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  if (search) {
    const terms = search.split(/\s+/);
    items = items.filter(item => terms.every(term => item.name.toLowerCase().includes(term)
      || item.departmentName?.toLowerCase().includes(term)));
  }

  const total = items.length;
  return {
    items: items.slice(0, limit),
    total,
    source,
  };
}
