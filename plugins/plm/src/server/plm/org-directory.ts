import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { PlmDirectoryMember, PlmEcrReviewNodeInput } from '../../shared/plm/index';
import { scanZeroPiiStrict } from '../pii-guard';
import { isPostgresDb } from '../sap-plm-service';
import { PlmServiceError } from './common';

// The host supplies a keyed digest. No upstream identifiers or contact fields cross this boundary.
export const memberKey = z.string().regex(/^[a-f0-9]{64}$/).refine(key => /[a-f]/.test(key));
const displayName = z.string().trim().regex(/^\p{Script=Han}{2,24}$/u)
  .refine(name => !/^(待指派|待分配|未分配)/.test(name));
export { displayName as directoryDisplayName };
const department = z.string().trim().min(1).max(80)
  .regex(/^[\p{Script=Han}a-zA-Z0-9 （）()·&/、-]+$/u)
  .refine(name => /[\p{Script=Han}A-Za-z]/u.test(name) && name.replace(/\D/g, '').length < 7);
const accountId = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
  .refine(id => !/^(ou|on)_/i.test(id) && !/^\d{15}(?:\d{2}[\dXx])?$/.test(id) && !scanZeroPiiStrict(id).length);
const member = z.object({
  memberKey, displayName, departmentName: department, active: z.boolean(),
  linkedUserId: accountId.nullable().default(null),
}).strict();
type Member = z.infer<typeof member>;
const batch = z.object({ items: z.array(member).min(1).max(1000) }).strict()
  .refine(({ items }) => new Set(items.map(m => m.memberKey)).size === items.length);

export async function ensureOrgDirectory(db: Database) {
  await db.sequelize.query(`CREATE TABLE IF NOT EXISTS rd_org_directory_members (
    member_key varchar(64) PRIMARY KEY,
    display_name varchar(48) NOT NULL,
    department_name varchar(80) NOT NULL,
    active boolean NOT NULL,
    linked_user_id varchar(80) UNIQUE
  )`);
}

export async function directoryAccounts(db: Database, transaction?: unknown) {
  const rows = await db.getCollection('users')!.model.findAll({
    attributes: ['id', 'nickname'], raw: true, transaction,
  });
  const users = new Map<string, string>();
  for (const row of rows) {
    const name = displayName.safeParse(row.nickname);
    const id = accountId.safeParse(String(row.id ?? ''));
    if (name.success && id.success) users.set(id.data, name.data);
  }
  return users;
}

async function directoryRows(db: Database, transaction?: unknown): Promise<Member[]> {
  if (!isPostgresDb(db)) return [];
  const [rows] = await db.sequelize.query(`SELECT member_key AS "memberKey", display_name AS "displayName",
    department_name AS "departmentName", active, linked_user_id AS "linkedUserId"
    FROM rd_org_directory_members`, { transaction });
  return z.array(member).parse(rows);
}

// Unlike directoryRows, this tolerates a missing table. Inactive members are included because
// they still count as namesakes and still hold their linked account.
export async function directoryLinks(db: Database, transaction?: unknown) {
  if (!isPostgresDb(db)) return [];
  const [tables] = await db.sequelize.query("SELECT to_regclass('rd_org_directory_members') AS directory", { transaction });
  if (!tables[0]?.directory) return [];
  const [rows] = await db.sequelize.query(`SELECT member_key AS "memberKey", display_name AS "displayName",
    active, linked_user_id AS "linkedUserId" FROM rd_org_directory_members`, { transaction });
  return rows as Array<{ memberKey: string; displayName: string; active: boolean; linkedUserId: string | null }>;
}

// Null means the directory has not been populated. An all-inactive directory is authoritative.
export async function activeDirectoryPeople(db: Database, transaction?: unknown) {
  if (!isPostgresDb(db)) return null;
  const [tables] = await db.sequelize.query("SELECT to_regclass('rd_org_directory_members') AS directory", { transaction });
  if (!tables[0]?.directory) return null;
  const [rows] = await db.sequelize.query(`SELECT display_name AS "displayName", department_name AS "departmentName",
    active, linked_user_id AS "linkedUserId" FROM rd_org_directory_members`, { transaction });
  if (!rows.length) return null;
  const schema = member.omit({ memberKey: true });
  return rows.flatMap((row: unknown) => {
    const parsed = schema.safeParse(row);
    if (!parsed.success || !parsed.data.active || scanZeroPiiStrict(parsed.data).length) return [];
    const { displayName: name, departmentName, linkedUserId: userId } = parsed.data;
    return [{ name, departmentName, userId }];
  }) as Array<{ name: string; departmentName: string; userId: string | null }>;
}

export async function syncOrgDirectory(db: Database, input: unknown, actorId: string | number = 0) {
  const parsed = batch.safeParse(input);
  if (!parsed.success || scanZeroPiiStrict(parsed.data).length) {
    throw new PlmServiceError('INVALID_DIRECTORY_BATCH', 400, '目录字段或脱敏格式无效');
  }
  const { items } = parsed.data;
  return db.sequelize.transaction(async transaction => {
    const users = await directoryAccounts(db, transaction);
    const prior = await directoryRows(db, transaction);
    const byKey = new Map(prior.map(m => [m.memberKey, m]));
    const claimed = new Map(prior.filter(m => m.linkedUserId).map(m => [m.linkedUserId, m.memberKey]));
    const changes = [];
    for (const item of items) {
      const { memberKey: key, displayName, linkedUserId: id } = item;
      if (id) {
        if (users.get(id) !== displayName || (claimed.has(id) && claimed.get(id) !== key)) {
          throw new PlmServiceError('INVALID_DIRECTORY_LINK', 422, '站内账号与目录成员不匹配');
        }
        claimed.set(id, key);
      }
      const before = byKey.get(key);
      if (before && before.displayName === displayName && before.departmentName === item.departmentName &&
          before.active === item.active && before.linkedUserId === id) continue;
      changes.push({ ...item, before });
    }
    if (changes.length) {
      // Compare all prior fields so concurrent batches cannot silently overwrite one another.
      const [saved] = await db.sequelize.query(`WITH incoming AS (
        SELECT * FROM jsonb_to_recordset($1::jsonb) AS x("memberKey" text, "displayName" text,
          "departmentName" text, active boolean, "linkedUserId" text, "before" jsonb)
      ), updated AS (
        UPDATE rd_org_directory_members m SET display_name=x."displayName", department_name=x."departmentName",
          active=x.active, linked_user_id=x."linkedUserId" FROM incoming x
        WHERE m.member_key=x."memberKey" AND m.display_name=x."before"->>'displayName'
          AND m.department_name=x."before"->>'departmentName' AND m.active=(x."before"->>'active')::boolean
          AND m.linked_user_id IS NOT DISTINCT FROM (x."before"->>'linkedUserId') RETURNING 1
      ), inserted AS (
        INSERT INTO rd_org_directory_members (member_key, display_name, department_name, active, linked_user_id)
        SELECT "memberKey", "displayName", "departmentName", active, "linkedUserId" FROM incoming
        WHERE "before" IS NULL ON CONFLICT DO NOTHING RETURNING 1
      ) SELECT (SELECT count(*) FROM updated) + (SELECT count(*) FROM inserted) AS total`,
      { bind: [JSON.stringify(changes)], transaction });
      if (Number(saved[0].total) !== changes.length) {
        throw new PlmServiceError('DIRECTORY_CONFLICT', 409, '目录已变化，请重新同步');
      }
      await db.getCollection('rd_workbox_audit_logs')!.model.create({
        action: 'syncOrgDirectory', actor_user_id: actorId, actor_name: '同步服务',
        created_at: new Date(), detail_json: { changed: changes.length },
      }, { transaction });
    }
    return { ok: true, changed: changes.length, unchanged: items.length - changes.length };
  });
}

async function mergedDirectory(db: Database, transaction?: unknown, allowUniqueMatch = true) {
  const rows = await directoryRows(db, transaction);
  const users = await directoryAccounts(db, transaction);
  const names = new Map<string, string | null>();
  for (const [id, name] of users) names.set(name, names.has(name) ? null : id);
  const counts = new Map<string, number>();
  const reserved = new Set<string>();
  for (const row of rows) {
    counts.set(row.displayName, (counts.get(row.displayName) ?? 0) + 1);
    if (row.linkedUserId) reserved.add(row.linkedUserId);
  }
  const items: PlmDirectoryMember[] = [];
  for (const row of rows) {
    const { memberKey, displayName: name, departmentName, linkedUserId } = row;
    // Check uniqueness before filtering by keyword, department or employment status.
    const candidate = allowUniqueMatch && counts.get(name) === 1 ? names.get(name) : null;
    const userId = linkedUserId
      ? (users.get(linkedUserId) === name ? linkedUserId : null)
      : (candidate && !reserved.has(candidate) ? candidate : null);
    if (userId) reserved.add(userId);
    if (row.active) items.push({ memberKey, name, departmentName, userId });
  }
  for (const [userId, name] of users) {
    if (!reserved.has(userId)) items.push({ memberKey: null, name, departmentName: '', userId });
  }
  return items;
}

export async function searchOrgDirectory(db: Database, search = '', limit = 20) {
  const q = search.trim().toLowerCase();
  if (q.length > 80 || !Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new PlmServiceError('INVALID_DIRECTORY_QUERY', 400, '目录查询参数无效');
  }
  const matches = (await mergedDirectory(db))
    .filter(m => m.name.includes(q) || m.departmentName.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.departmentName.localeCompare(b.departmentName, 'zh-CN')
      || (a.memberKey ?? a.userId!).localeCompare(b.memberKey ?? b.userId!));
  return { items: matches.slice(0, limit), total: matches.length };
}

export async function resolveReviewers<T extends PlmEcrReviewNodeInput>(
  db: Database, nodes: T[], transaction?: unknown, signing = false,
): Promise<T[]> {
  if (!nodes.some(n => n.assigneeMemberKey || n.assigneeUserId)) return nodes;
  // An unbound pending node needs a host-confirmed link. A changed nickname cannot claim it.
  const items = await mergedDirectory(db, transaction, !signing || !!nodes[0]?.assigneeUserId);
  return nodes.map(node => {
    const { assigneeMemberKey: key, assigneeUserId: id } = node;
    if (!key && !id) return node;
    const match = items.find(m => key ? m.memberKey === key : m.userId === id);
    if (!match || (id && match.userId !== id) || (node.assigneeName && match.name !== node.assigneeName)) {
      throw new PlmServiceError('INVALID_DIRECTORY_REVIEWER', 422, '会签人员信息已变更，请从员工目录重新选择');
    }
    return { ...node, assigneeName: match.name, assigneeMemberKey: match.memberKey, assigneeUserId: match.userId };
  });
}
