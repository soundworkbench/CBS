import type { Database } from '@nocobase/database';
import { personName } from '../../shared/ipd-ops/person';
import { parseLocalEditedFields } from '../../shared/local-edit-fields';
import { readUsersDirectoryEntries, sanitizeEmployeeDisplayName } from '../ipd/employee-directory-service';
import { IpdOpsServiceError } from './errors';

type Person = { name: string; userId: string | null };
type Actor = { name: string; userId?: string | null };
type OwnerInput = { ownerName?: string; ownerUserId?: string | null };
type TaskInput = { assigneeName?: string; assigneeUserId?: string | null };
type Row = Record<string, any>;

async function directoryIndex(db: Database, transaction?: unknown) {
  const byId = new Map<string, Person>();
  const byName = new Map<string, Person | null>();
  for (const person of await readUsersDirectoryEntries(db, transaction)) {
    if (!personName(person.name)) continue;
    if (person.userId) byId.set(person.userId, person);
    const key = person.name.toLowerCase();
    byName.set(key, byName.has(key) ? null : person);
  }
  return { byId, byName };
}

function invalid(): never {
  throw new IpdOpsServiceError('INVALID_RESPONSIBLE_PERSON', 400, '请从员工目录重新选择责任人');
}

export async function resolvePerson(db: Database, transaction: unknown, name?: string,
  userId?: string | null, creator?: Actor): Promise<Person> {
  const id = userId?.trim();
  const clean = sanitizeEmployeeDisplayName(name);
  if (name && !clean) invalid();
  if (!id && !clean) {
    return creator ? { name: sanitizeEmployeeDisplayName(creator.name) ?? '', userId: creator.userId || null }
      : { name: '', userId: null };
  }
  if (id && id === creator?.userId && (!clean || clean === creator.name)) {
    return { name: sanitizeEmployeeDisplayName(creator.name) ?? '', userId: id };
  }
  const { byId, byName } = await directoryIndex(db, transaction);
  const match = id ? byId.get(id) : byName.get(clean!.toLowerCase());
  if (match && (!clean || clean.toLowerCase() === match.name.toLowerCase())) return match;
  // Older clients can submit a display name on hosts without a user directory.
  if (!id && clean && !byName.size) return { name: clean, userId: null };
  return invalid();
}

export async function taskAssignment(db: Database, transaction: unknown, data: TaskInput, creator?: Actor) {
  if (!creator && data.assigneeName === undefined && data.assigneeUserId === undefined) return {};
  const person = await resolvePerson(db, transaction, data.assigneeName, data.assigneeUserId, creator);
  return { assignee_name: person.name, assignee_user_id: person.userId };
}

export async function itemAssignment(db: Database, transaction: unknown, data: OwnerInput, creator?: Actor) {
  if (!creator && data.ownerName === undefined && data.ownerUserId === undefined) return {};
  const person = await resolvePerson(db, transaction, data.ownerName, data.ownerUserId, creator);
  return { owner_name: person.name, owner_user_id: person.userId };
}

// Build the index at most once per import. Neither an upstream role nor an
// unverified external ID can assign a host account.
export function incomingAssignments(db: Database, transaction?: unknown) {
  let directory: ReturnType<typeof directoryIndex> | undefined;
  return async (item: OwnerInput & TaskInput, previous?: Row, task = false) => {
    const prefix = task ? 'assignee' : 'owner';
    const nameKey = prefix + '_name';
    const idKey = prefix + '_user_id';
    const edited = parseLocalEditedFields(previous?.local_edited_fields);
    if (edited.has(nameKey) || edited.has(idKey)) return {};
    const name = personName(sanitizeEmployeeDisplayName(task ? item.assigneeName : item.ownerName));
    const id = task ? item.assigneeUserId : item.ownerUserId;
    if (!name && !id) return {};
    const { byId, byName } = await (directory ??= directoryIndex(db, transaction));
    const match = id ? byId.get(id) : byName.get(name.toLowerCase());
    if (match === null || (id && (!match || (name && name !== match.name)))) return {};
    if (!match && previous?.[idKey]) return {};
    return { [nameKey]: match?.name ?? name, [idKey]: match?.userId ?? null };
  };
}
