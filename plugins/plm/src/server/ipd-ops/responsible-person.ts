import type { Database } from '@nocobase/database';
import { personName, singlePersonName } from '../../shared/ipd-ops/person';
import { parseLocalEditedFields } from '../../shared/local-edit-fields';
import {
  readAccountLookup,
  readEmployeeDirectory,
  sanitizeEmployeeDisplayName,
} from '../ipd/employee-directory-service';
import { IpdOpsServiceError } from './errors';

type Person = { name: string; userId: string | null; departmentName?: string };
type Actor = { name: string; userId?: string | null };
type OwnerInput = { ownerName?: string; ownerUserId?: string | null; ownerDepartmentName?: string };
type TaskInput = { assigneeName?: string; assigneeUserId?: string | null; assigneeDepartmentName?: string };
type OwnerFieldValue = string | string[] | null | undefined;
type IncomingAssignment = {
  ownerName?: string | null;
  ownerUserId?: string | null;
  assigneeName?: string | null;
  assigneeUserId?: string | null;
};
export type IncomingIssueAssignment = IncomingAssignment & {
  ownerNames?: OwnerFieldValue;
  currentStatusOperator?: OwnerFieldValue;
  current_status_operator?: OwnerFieldValue;
  currentOwners?: OwnerFieldValue;
  current_owners?: OwnerFieldValue;
  owner?: OwnerFieldValue;
  ownerMemberKey?: OwnerFieldValue;
  ownerMemberKeys?: OwnerFieldValue;
};
type Row = Record<string, any>;

function parseOwnerSource(value: OwnerFieldValue): { present: boolean; hasRaw: boolean; names: string[] } {
  if (value === undefined) return { present: false, hasRaw: false, names: [] };
  if (value === null) return { present: true, hasRaw: false, names: [] };
  const items = Array.isArray(value) ? value : [value];
  const rawTokens = items
    .flatMap((entry) => (typeof entry === 'string' ? entry.split(/[、,，;；/\r\n]+/) : []))
    .map((part) => part.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const names: string[] = [];
  for (const token of rawTokens) {
    const clean = sanitizeEmployeeDisplayName(token);
    const valid = singlePersonName(clean);
    if (!valid) continue;
    const key = valid.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      names.push(valid);
    }
  }
  return { present: true, hasRaw: rawTokens.length > 0, names };
}

function parseMemberKeys(...values: OwnerFieldValue[]): { present: boolean; keys: string[] } {
  let present = false;
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const value of values) {
    if (value === undefined) continue;
    present = true;
    if (value === null) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      const clean = typeof item === 'string' ? item.trim() : '';
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      keys.push(clean);
    }
  }
  return { present, keys };
}

function joinOwnerNames(names: string[], maxLen = 240): string {
  const out: string[] = [];
  let len = 0;
  for (const name of names) {
    const add = out.length ? name.length + 1 : name.length;
    if (len + add > maxLen) break;
    out.push(name);
    len += add;
  }
  return out.join('、');
}

function isOwnerLocallyProtected(previous: Row | undefined, prefix: 'owner' | 'assignee'): boolean {
  if (previous?.local_override === true) return true;
  const edited = parseLocalEditedFields(previous?.local_edited_fields);
  return edited.has(`${prefix}_name`) || edited.has(`${prefix}_user_id`) || edited.has(`${prefix}_department_name`);
}

async function directoryIndex(db: Database, transaction?: unknown) {
  const byId = new Map<string, Person>();
  const byName = new Map<string, Person | null>();
  const { entries, authoritative } = await readEmployeeDirectory(db, transaction);
  for (const person of entries) {
    if (!personName(person.name)) continue;
    if (person.userId) byId.set(person.userId, person);
    const key = person.name.toLowerCase();
    byName.set(key, byName.has(key) ? null : person);
    if (person.departmentName) {
      const qualified = key + ':' + person.departmentName;
      byName.set(qualified, byName.has(qualified) ? null : person);
    }
  }
  return { byId, byName, authoritative };
}

function invalid(): never {
  throw new IpdOpsServiceError('INVALID_RESPONSIBLE_PERSON', 400, '请从员工目录重新选择责任人');
}

// Only a validated assignment may persist a picker suggestion. Directory reads and imports stay read-only.
async function linkAssignedMember(db: Database, transaction: unknown, person: Person, key: string, id: string) {
  const options = { bind: [id, key, person.name, person.departmentName], transaction };
  const [linked] = await db.sequelize.query(`UPDATE rd_org_directory_members SET linked_user_id=$1
    WHERE member_key=$2 AND display_name=$3 AND department_name=$4 AND active AND linked_user_id IS NULL
      AND (SELECT count(*) FROM rd_org_directory_members WHERE display_name=$3)=1
      AND NOT EXISTS (SELECT 1 FROM rd_org_directory_members WHERE linked_user_id=$1)
    RETURNING member_key`, options);
  if (!linked.length) {
    // A concurrent assignment can win the same link. Never accept a different winner.
    const [same] = await db.sequelize.query(`SELECT 1 FROM rd_org_directory_members
      WHERE linked_user_id=$1 AND member_key=$2 AND display_name=$3 AND department_name=$4 AND active`, options);
    if (!same.length) invalid();
    return;
  }
  await db.getCollection('rd_workbox_audit_logs')!.model.create({
    action: 'linkOrgDirectoryAccount', actor_user_id: 0, actor_name: '系统自动关联', created_at: new Date(),
    detail_json: { memberKey: key, matchedBy: 'unique_name', before: { linkedUserId: null }, after: { linkedUserId: id } },
  }, { transaction });
}

export async function resolvePerson(db: Database, transaction: unknown, name?: string,
  userId?: string | null, creator?: Actor, departmentName?: string): Promise<Person> {
  const id = userId?.trim();
  const clean = sanitizeEmployeeDisplayName(name);
  if ((name && !clean) || (departmentName && !clean)) invalid();
  if (!id && !clean) {
    return creator ? { name: sanitizeEmployeeDisplayName(creator.name) ?? '', userId: creator.userId || null }
      : { name: '', userId: null };
  }
  const { byId, byName, authoritative } = await directoryIndex(db, transaction);
  if (!authoritative && !departmentName && id && id === creator?.userId && (!clean || clean === creator.name)) {
    return { name: sanitizeEmployeeDisplayName(creator.name) ?? '', userId: id };
  }
  let match = id ? byId.get(id) : byName.get(clean!.toLowerCase() + (departmentName ? ':' + departmentName : ''));
  let pendingKey: string | undefined;
  if (authoritative && !match?.userId && (id || match)) {
    const lookup = await readAccountLookup(db, transaction);
    if (id) match = [...byName.values()].find(person => person && !person.userId && lookup.unlinked(person.name) === id);
    if (match) {
      const candidate = lookup.unlinked(match.name);
      pendingKey = lookup.membersByName.get(match.name)?.[0]?.memberKey;
      // Without a transaction only an explicit picker ID can be accepted.
      if (candidate && (id || (transaction && pendingKey))) match = { ...match, userId: candidate };
    }
  }
  if (match) {
    if ((clean && clean.toLowerCase() !== match.name.toLowerCase()) ||
        (departmentName && departmentName !== match.departmentName)) invalid();
    if (transaction && pendingKey && match.userId) await linkAssignedMember(db, transaction, match, pendingKey, match.userId);
    return match;
  }
  // Older clients can submit a display name on hosts without a user directory.
  if (!authoritative && !departmentName && !id && clean && !byName.size) return { name: clean, userId: null };
  return invalid();
}

export async function taskAssignment(db: Database, transaction: unknown, data: TaskInput, creator?: Actor) {
  if (!creator && data.assigneeName === undefined && data.assigneeUserId === undefined && !data.assigneeDepartmentName) return {};
  const person = await resolvePerson(db, transaction, data.assigneeName, data.assigneeUserId, creator, data.assigneeDepartmentName);
  return { assignee_name: person.name, assignee_user_id: person.userId, assignee_department_name: person.departmentName ?? null };
}

export async function itemAssignment(db: Database, transaction: unknown, data: OwnerInput, creator?: Actor) {
  if (!creator && data.ownerName === undefined && data.ownerUserId === undefined && !data.ownerDepartmentName) return {};
  const person = await resolvePerson(db, transaction, data.ownerName, data.ownerUserId, creator, data.ownerDepartmentName);
  return { owner_name: person.name, owner_user_id: person.userId, owner_department_name: person.departmentName ?? null };
}

// Build the index at most once per import. Neither an upstream role nor an
// unverified external ID can assign a host account.
export function incomingAssignments(db: Database, transaction?: unknown) {
  let directory: ReturnType<typeof directoryIndex> | undefined;
  let accountLookupPromise: ReturnType<typeof readAccountLookup> | undefined;
  const getDirectory = () => (directory ??= directoryIndex(db, transaction));
  const getAccountLookup = () => (accountLookupPromise ??= readAccountLookup(db, transaction));

  const assign = async (item: IncomingAssignment, previous?: Row, task = false) => {
    const prefix = task ? 'assignee' : 'owner';
    const nameKey = prefix + '_name';
    const idKey = prefix + '_user_id';
    const departmentKey = prefix + '_department_name';
    if (isOwnerLocallyProtected(previous, prefix)) return {};
    const rawName = task ? item.assigneeName : item.ownerName;
    const id = task ? item.assigneeUserId : item.ownerUserId;
    if (rawName === undefined && id === undefined) return {};
    // Only an explicit clear revokes access. A rejected role label is not a clear.
    if (!rawName && !id) return { [nameKey]: '', [idKey]: null, [departmentKey]: null };
    const name = personName(sanitizeEmployeeDisplayName(rawName));
    if (!name && !id) return {};
    const { byId, byName, authoritative } = await getDirectory();
    const match = id ? byId.get(id) : byName.get(name.toLowerCase());
    if (match === null || (id && (!match || (name && name !== match.name)))) return {};
    // When the org directory is authoritative, never fall back to a bare name that could match a namesake account.
    if (!match && (authoritative || previous?.[idKey] || previous?.[departmentKey])) return {};
    return { [nameKey]: match?.name ?? name, [idKey]: match?.userId ?? null, [departmentKey]: match?.departmentName ?? null };
  };

  assign.forIssue = async (
    item: IncomingIssueAssignment,
    previous?: Row,
    sourceType?: string,
  ): Promise<Record<string, unknown>> => {
    if (isOwnerLocallyProtected(previous, 'owner')) return {};

    // Priority order: current_status_operator > current_owners > owner > ownerNames > ownerName
    const sources = [
      parseOwnerSource(item.currentStatusOperator),
      parseOwnerSource(item.current_status_operator),
      parseOwnerSource(item.currentOwners),
      parseOwnerSource(item.current_owners),
      parseOwnerSource(item.owner),
      parseOwnerSource(item.ownerNames),
      parseOwnerSource(item.ownerName),
    ];
    const memberKeysInfo = parseMemberKeys(item.ownerMemberKeys, item.ownerMemberKey);
    const id = item.ownerUserId?.trim() || null;
    const anyPresent =
      sources.some((s) => s.present) ||
      item.ownerUserId !== undefined ||
      memberKeysInfo.present;
    if (!anyPresent) return {};

    const anyHasRaw = sources.some((s) => s.hasRaw);
    const selected = sources.find((s) => s.names.length > 0)?.names ?? [];
    const memberKeys = memberKeysInfo.keys;

    // Only an explicit clear revokes access. Rejected role labels are not a clear.
    if (!selected.length && !id && !memberKeys.length) {
      if (anyHasRaw) return {};
      return { owner_name: '', owner_user_id: null, owner_department_name: null };
    }

    // Complaints use display names only, but explicit clears (above) still remove any stale binding.
    if (sourceType === 'customer_complaint') {
      if (selected.length) return { owner_name: joinOwnerNames(selected) };
      return item.ownerName ? { owner_name: item.ownerName } : {};
    }

    const { byId, byName, authoritative } = await getDirectory();
    const lookup = authoritative || memberKeys.length > 0 ? await getAccountLookup() : undefined;

    let names = selected;
    if (!names.length && memberKeys.length > 0 && lookup) {
      const resolvedNames: string[] = [];
      const seen = new Set<string>();
      for (const key of memberKeys) {
        const member = lookup.byMemberKey.get(key);
        if (!member?.active) continue;
        const clean = singlePersonName(sanitizeEmployeeDisplayName(member.displayName));
        if (!clean || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        resolvedNames.push(clean);
      }
      names = resolvedNames;
    }

    // Single owner or explicit ownerUserId
    if (names.length <= 1) {
      const name = names[0] ?? '';
      if (id) {
        const match = byId.get(id);
        if (!match || (name && name.toLowerCase() !== match.name.toLowerCase())) return {};
        return {
          owner_name: match.name,
          owner_user_id: match.userId,
          owner_department_name: match.departmentName ?? null,
        };
      }
      if (!name) return {};

      const primaryKey = memberKeys[0];
      const match = byName.get(name.toLowerCase());
      if (match === null) {
        // Ambiguous namesake: only resolve if memberKey uniquely identifies an active member.
        if (primaryKey && lookup) {
          const member = lookup.byMemberKey.get(primaryKey);
          if (member?.active && member.displayName === name) {
            const resolvedId = lookup.resolve({ memberId: primaryKey, displayName: name });
            return {
              owner_name: name,
              owner_user_id: resolvedId ?? null,
              owner_department_name: null,
            };
          }
        }
        return {};
      }
      if (match) {
        const resolvedId =
          match.userId ??
          (lookup ? lookup.resolve({ memberId: primaryKey, displayName: match.name }) : null);
        return {
          owner_name: match.name,
          owner_user_id: resolvedId ?? null,
          owner_department_name: match.departmentName ?? null,
        };
      }
      if (authoritative) {
        const resolvedId = lookup ? lookup.resolve({ memberId: primaryKey, displayName: name }) : null;
        if (resolvedId) {
          return { owner_name: name, owner_user_id: resolvedId, owner_department_name: null };
        }
        return {};
      }
      if (previous?.owner_user_id || previous?.owner_department_name) return {};
      return { owner_name: name, owner_user_id: null, owner_department_name: null };
    }

    // Multiple current owners: display all real names joined by `、`, bind first valid owner's userId.
    const displayName = joinOwnerNames(names);
    let resolvedUserId: string | null = null;
    let resolvedDepartment: string | null = null;

    if (id) {
      const match = byId.get(id);
      if (match && names.some((n) => n.toLowerCase() === match.name.toLowerCase())) {
        resolvedUserId = match.userId;
        resolvedDepartment = match.departmentName ?? null;
      }
    }

    if (!resolvedUserId && memberKeys.length > 0 && lookup) {
      for (const key of memberKeys) {
        const member = lookup.byMemberKey.get(key);
        const uid = lookup.resolve({ memberId: key, displayName: member?.displayName });
        if (uid) {
          resolvedUserId = uid;
          const dirMatch = member ? byName.get(member.displayName.toLowerCase()) : undefined;
          resolvedDepartment = dirMatch?.departmentName ?? null;
          break;
        }
      }
    }

    if (!resolvedUserId) {
      let fallbackDept: string | null = null;
      for (const name of names) {
        const match = byName.get(name.toLowerCase());
        if (match) {
          if (!fallbackDept && match.departmentName) fallbackDept = match.departmentName;
          const uid = match.userId ?? (lookup ? lookup.resolve({ displayName: match.name }) : null);
          if (uid) {
            resolvedUserId = uid;
            resolvedDepartment = match.departmentName ?? null;
            break;
          }
        } else if (match === undefined && lookup) {
          const uid = lookup.resolve({ displayName: name });
          if (uid) {
            resolvedUserId = uid;
            resolvedDepartment = null;
            break;
          }
        }
      }
      if (!resolvedUserId) resolvedDepartment = fallbackDept;
    }

    return {
      owner_name: displayName,
      owner_user_id: resolvedUserId,
      owner_department_name: resolvedDepartment,
    };
  };

  return assign;
}
