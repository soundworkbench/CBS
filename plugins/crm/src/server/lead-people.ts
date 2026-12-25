import type { Database } from '@nocobase/database';
import { hasContactData } from '../shared/lead-domain';
import type { CrmRole } from '../shared/roles';
import {
  CrmDenied, requireApproval, requireRecordAccess, requireRoleAccess, requireWritable, requireWritableRecordAccess,
  type ActorReader, type CrmActor, type SalesRecordScope,
} from './access';
import { LeadError } from './lead-input';

export const APPROVERS: CrmRole[] = ['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead'];
export const ROUTERS: CrmRole[] = [...APPROVERS, 'crm_marketing'];
export const CONFIRMERS: CrmRole[] = ['crm_admin', 'crm_mgmt', 'crm_marketing'];
export const STAGE_ROLES: CrmRole[] = [...APPROVERS, 'crm_sales'];
export const EDITORS: CrmRole[] = [...ROUTERS, 'crm_sales', 'crm_ops_channel'];
const SELLERS: CrmRole[] = ['crm_sales', 'crm_team_lead', 'crm_dept_head'];

export interface Territory {
  region: string;
  productLine: string;
}

export const isSeller = (member: CrmActor) => member.roles.some(role => SELLERS.includes(role));
export const covers = (member: CrmActor, territory: Territory) =>
  member.region === territory.region && member.productLines.includes(territory.productLine);

export const recordFor = (owner: CrmActor, { region, productLine }: Territory): SalesRecordScope =>
  ({ ownerId: owner.id, department: owner.department, team: owner.team, region, productLine });

export function canAccess(actor: CrmActor, record: SalesRecordScope) {
  try {
    requireRecordAccess(actor, record);
    return true;
  } catch (error) {
    if (error instanceof CrmDenied) return false;
    throw error;
  }
}

// Handing over one's own lead is not an approval. Taking one from somebody else is.
export function requireReassign(actor: CrmActor, record: SalesRecordScope) {
  if (record.ownerId === actor.id) requireRoleAccess(actor, APPROVERS, record);
  else requireApproval(actor, record, record.ownerId);
}

// A bare number or a contact detail in the host directory is not a name to show.
function displayName(row: Record<string, unknown>) {
  return [row.nickname, row.username].map(value => typeof value === 'string' ? value.trim() : '')
    .find(value => value && !/^#?\d+$/.test(value) && !hasContactData(value));
}

export function createPeople(db: Database, read: ActorReader) {
  const canLead = (member: CrmActor) => !member.roles.includes('crm_marketing') &&
    member.roles.some(role => role === 'crm_team_lead' || role === 'crm_dept_head');

  async function member(id: string): Promise<CrmActor | undefined> {
    try {
      return await read(id);
    } catch (error) {
      if (error instanceof CrmDenied) return undefined;
      throw error;
    }
  }

  // Names only decorate an answer. Without the directory it goes out unnamed instead of failing.
  async function names(ids: readonly (string | null | undefined)[]) {
    const wanted = [...new Set(ids.filter((id): id is string => !!id && id !== '0'))];
    const found = new Map<string, string>();
    if (!wanted.length) return found;
    try {
      const users = await db.getRepository('users').find({
        filter: { id: { $in: wanted } }, fields: ['id', 'nickname', 'username'], raw: true,
      });
      for (const user of users) {
        const name = displayName(user);
        if (name) found.set(String(user.id), name);
      }
    } catch {
      return found;
    }
    return found;
  }

  return {
    member, names,

    async named<T extends { ownerId: string }>(leads: readonly T[]): Promise<(T & { ownerName: string | null })[]> {
      const found = await names(leads.map(lead => lead.ownerId));
      return leads.map(lead => ({ ...lead, ownerName: found.get(lead.ownerId) ?? null }));
    },

    // Live members of a territory who may take over a lead or lead its team. The write checks the choice again.
    async candidates(territory: Territory, purpose: 'owner' | 'leader') {
      const scopes = await db.getRepository('crm_user_scope_ext').find({
        filter: { region: territory.region, enabled: true }, raw: true,
      });
      const ids = scopes.filter(scope => Array.isArray(scope.product_lines) && scope.product_lines.includes(territory.productLine))
        .map(scope => String(scope.user_id)).sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
      const eligible = purpose === 'owner' ? isSeller : canLead;
      const members: CrmActor[] = [];
      for (const id of ids) {
        const found = await member(id);
        if (found && eligible(found) && covers(found, territory)) members.push(found);
      }
      return members;
    },

    // Department and team always come from the live directory record, never from the request.
    async owner(actor: CrmActor, ownerId: string | null, territory: Territory, assign = false): Promise<CrmActor> {
      if (!ownerId) {
        if (actor.region !== territory.region) throw new LeadError(400, 'OWNER_REQUIRED');
        return actor;
      }
      const target = await read(ownerId);
      requireWritable(target);
      if (!covers(target, territory)) throw new CrmDenied('OWNER_OUT_OF_SCOPE');
      if (assign) {
        if (!isSeller(target)) throw new CrmDenied('OWNER_NOT_ELIGIBLE');
        requireRoleAccess(actor, APPROVERS, recordFor(target, territory));
      } else requireWritableRecordAccess(actor, recordFor(target, territory));
      return target;
    },

    // Prefers the current team, then the current department. Ties resolve to the lowest member ID.
    async leader(territory: Territory, prefer: { department: string; team: string }, sameTeam = false) {
      const grants = await db.getRepository('rolesUsers').find({
        filter: { roleName: 'crm_team_lead' }, fields: ['userId', 'roleName'], raw: true,
      });
      const ids = [...new Set(grants.map(grant => String(grant.userId)))]
        .sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
      let best: { member: CrmActor; rank: number } | undefined;
      for (const id of ids) {
        const found = await member(id);
        if (!found?.roles.includes('crm_team_lead') || !canLead(found) || !covers(found, territory)) continue;
        const rank = found.department !== prefer.department ? 0 : found.team === prefer.team ? 2 : 1;
        if (sameTeam && rank < 2) continue;
        if (!best || rank > best.rank) best = { member: found, rank };
      }
      return best?.member;
    },

    async explicitLeader(id: string, territory: Territory) {
      const found = await read(id);
      if (!canLead(found) || !covers(found, territory)) throw new CrmDenied('LEADER_NOT_ELIGIBLE');
      return found;
    },
  };
}
