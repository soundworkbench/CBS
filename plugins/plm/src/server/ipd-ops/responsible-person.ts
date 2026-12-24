import type { Database } from '@nocobase/database';
import { personName } from '../../shared/ipd-ops/person';
import { parseLocalEditedFields } from '../../shared/local-edit-fields';
import { readEmployeeDirectory, readSelectableDirectory, sanitizeEmployeeDisplayName } from '../ipd/employee-directory-service';
import { IpdOpsServiceError } from './errors';

type Person = { name: string; userId: string | null; departmentName?: string };
type Actor = { name: string; userId?: string | null };
type OwnerInput = { ownerName?: string; ownerUserId?: string | null; ownerDepartmentName?: string };
type TaskInput = { assigneeName?: string; assigneeUserId?: string | null; assigneeDepartmentName?: string };
type IncomingAssignment = {
  ownerName?: string | null;
  ownerUserId?: string | null;
  assigneeName?: string | null;
  assigneeUserId?: string | null;
};
type Row = Record<string, any>;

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
  // The picker can offer an account whose directory link is not synced yet. Accept that explicit choice.
  if (id && !match && authoritative) {
    match = (await readSelectableDirectory(db, transaction)).entries.find(person => person.userId === id);
  }
  if (match && (!clean || clean.toLowerCase() === match.name.toLowerCase())
      && (!departmentName || departmentName === match.departmentName)) return match;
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
  return async (item: IncomingAssignment, previous?: Row, task = false) => {
    const prefix = task ? 'assignee' : 'owner';
    const nameKey = prefix + '_name';
    const idKey = prefix + '_user_id';
    const edited = parseLocalEditedFields(previous?.local_edited_fields);
    const departmentKey = prefix + '_department_name';
    if (edited.has(nameKey) || edited.has(idKey) || edited.has(departmentKey)) return {};
    const rawName = task ? item.assigneeName : item.ownerName;
    const id = task ? item.assigneeUserId : item.ownerUserId;
    if (rawName === undefined && id === undefined) return {};
    // Only an explicit clear revokes access. A rejected role label is not a clear.
    if (!rawName && !id) return { [nameKey]: '', [idKey]: null, [departmentKey]: null };
    const name = personName(sanitizeEmployeeDisplayName(rawName));
    if (!name && !id) return {};
    const { byId, byName, authoritative } = await (directory ??= directoryIndex(db, transaction));
    const match = id ? byId.get(id) : byName.get(name.toLowerCase());
    if (match === null || (id && (!match || (name && name !== match.name)))) return {};
    // When the org directory is authoritative, never fall back to a bare name that could match a namesake account.
    if (!match && (authoritative || previous?.[idKey] || previous?.[departmentKey])) return {};
    return { [nameKey]: match?.name ?? name, [idKey]: match?.userId ?? null, [departmentKey]: match?.departmentName ?? null };
  };
}
