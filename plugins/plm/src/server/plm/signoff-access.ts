import { hasPilotPosition } from '../../shared/doc-rma-pilot/field-policy';
import { PILOT_ACTION_NAMES } from '../doc-rma-pilot/pilot-action-names';
import { plmConstraints } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import type { PlmEcr, PlmEcrReviewNode } from '../../shared/plm/change';
import { queryCanonicalDbRoles } from '../access-control/auth-resolver';
import { getActorFromContext } from '../auth-helpers';
import { isPostgresDb } from '../sap-plm-service';
import { safeDisplayName } from '../pii-guard';
import { PlmServiceError, toPlain } from './common';
import { mapEcrRow } from './ecr-mapper';
import { isValidAssigneeName } from './ecr-review-helpers';
import { memberKey } from './org-directory';

export const personalActions = new Set(['plmEcrSignoffSummary', 'plmEcrSignoffDecision']);
export const oidcSession = z.object({ userId: z.union([z.string(), z.number()]), memberKey });
export function forbidden(): never {
  throw new PlmServiceError('SIGNOFF_FORBIDDEN', 403, '无权访问该会签记录');
}

export async function hasRdAccount(ctx: ActionContext, db: Database, action?: string) {
  const id = String(ctx.state?.currentUser?.id ?? '').trim();
  if (!id || ctx.state.currentUser?.isGuest || ctx.state.feishuOidcSignoff) return false;
  const result = await queryCanonicalDbRoles(db, id, ctx);
  if (!result.verifiedFromDb || result.dbQueryFailed) return false;
  return result.roles.some(role => plmConstraints.accounts.has(role))
    || (PILOT_ACTION_NAMES.some(name => name === action) && hasPilotPosition(result.roles));
}

export async function isSignoffSession(ctx: ActionContext, db: Database, action?: string) {
  if (ctx.state?.feishuOidcSignoff) return true;
  if (!ctx.state?.currentUser?.id || !isPostgresDb(db) || await hasRdAccount(ctx, db, action)) return false;
  const [rows] = await db.sequelize.query(
    'SELECT 1 FROM rd_org_directory_members WHERE linked_user_id=$1',
    { bind: [String(ctx.state.currentUser.id)] });
  return rows.length > 0;
}

// Only host middleware may supply an employee digest after OIDC verification.
export function signoffUser(ctx: ActionContext) {
  const { userId, name } = getActorFromContext(ctx);
  const user = ctx.state?.currentUser;
  if (!userId || user?.isGuest || user?.disabled === true ||
      [user?.active, user?.isActive, user?.is_active].some(value => value === false || value === 0) ||
      ['disabled', 'inactive', 'locked'].includes(String(user?.status).trim().toLowerCase()) ||
      ctx.state.sourceChannel === 'mcp' ||
      [userId, user?.username].some(value => /^(guest|anonymous)$/i.test(String(value).trim()))) forbidden();
  return { userId, name: safeDisplayName(name) ?? '会签人' };
}

export async function personalActor(ctx: ActionContext, db: Database) {
  const { userId, name } = signoffUser(ctx);
  const claim = oidcSession.safeParse(ctx.state.feishuOidcSignoff);
  if (ctx.state.feishuOidcSignoff && (!claim.success || String(claim.data.userId) !== userId)) forbidden();
  const result = await queryCanonicalDbRoles(db, userId, ctx);
  if (result.hasOnlyGuestRole || result.dbQueryFailed) forbidden();
  const internal = !claim.success && result.verifiedFromDb && result.roles.some(role => plmConstraints.accounts.has(role));
  return { userId, name, internal,
    memberKey: claim.success ? claim.data.memberKey : null };
}
export type PersonalActor = Awaited<ReturnType<typeof personalActor>>;

export async function signerDirectory(db: Database, actor: PersonalActor, transaction?: unknown) {
  if (!isPostgresDb(db)) {
    if (!actor.internal) forbidden();
    return null;
  }
  // Keep inactive links visible so a disabled account cannot look like a missing link.
  const select = 'SELECT member_key, linked_user_id, active, display_name FROM rd_org_directory_members';
  const limit = transaction ? 'LIMIT 2 FOR SHARE' : 'LIMIT 2';
  const [linked] = await db.sequelize.query(`${select} WHERE linked_user_id=$1 ${limit}`,
    { bind: [actor.userId], transaction });
  let rows = linked;
  if (!linked.length && actor.memberKey) {
    // The directory stores only the host-verified digest, never raw contact identifiers.
    [rows] = await db.sequelize.query(`${select} WHERE member_key=$1 ${limit}`,
      { bind: [actor.memberKey], transaction });
    if (rows.length !== 1) return null;
  }
  if (!rows.length) return null;
  const row = rows[0];
  if (rows.length !== 1 || row.active !== true ||
      (actor.memberKey && row.member_key !== actor.memberKey) ||
      (row.linked_user_id != null && String(row.linked_user_id) !== actor.userId)) forbidden();
  return { key: String(row.member_key), name: String(row.display_name) };
}

export function ownsNode(node: PlmEcrReviewNode, actor: PersonalActor,
  directory: Awaited<ReturnType<typeof signerDirectory>>) {
  if (!isValidAssigneeName(node.assigneeName)) return false;
  const id = node.assigneeUserId;
  if (id != null && typeof id !== 'string' && typeof id !== 'number') return false;
  const assignedId = String(id ?? '').trim();
  if (assignedId) {
    if (assignedId !== actor.userId) return false;
    const key = directory?.key ?? actor.memberKey;
    if (node.assigneeMemberKey && key && node.assigneeMemberKey !== key) return false;
  } else if (!node.assigneeMemberKey || node.assigneeMemberKey !== directory?.key) return false;
  return node.status === 'pending' || (['approved', 'rejected'].includes(node.status) &&
    node.signedByUserId === actor.userId);
}

export async function ownedSignoffNodes(db: Database, actor: PersonalActor, nodes: PlmEcrReviewNode[], transaction?: unknown) {
  const directory = await signerDirectory(db, actor, transaction);
  const mine = nodes.filter(node => ownsNode(node, actor, directory));
  if (directory || !mine.length || !isPostgresDb(db)) return { directory, mine };
  const keys = mine.flatMap(node => node.assigneeMemberKey ? [node.assigneeMemberKey] : []);
  if (actor.memberKey) keys.push(actor.memberKey);
  if (!keys.length) return { directory, mine };

  // An assignment key can veto a direct ID match, but cannot establish the caller's identity.
  const [rows] = await db.sequelize.query(`SELECT member_key, active, linked_user_id
    FROM rd_org_directory_members WHERE member_key=ANY($1::text[]) ${transaction ? 'FOR SHARE' : ''}`,
  { bind: [keys], transaction });
  const blocked = new Set<string>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.member_key) || row.active !== true ||
        (row.linked_user_id != null && String(row.linked_user_id) !== actor.userId)) {
      blocked.add(row.member_key);
    }
    seen.add(row.member_key);
  }
  if (actor.memberKey && blocked.has(actor.memberKey)) forbidden();
  return { directory, mine: mine.filter(node => !blocked.has(node.assigneeMemberKey ?? '')) };
}

export function summary(ecr: PlmEcr, mine: string[]) {
  const { applicantUserId, submittedByUserId, evaluatorUserId, externalTableKey, externalRecordId,
    reviewNodes, signoffScope, ...fields } = ecr;
  return { ...fields, reviewNodes: (reviewNodes ?? []).map(node => ({
    nodeId: node.nodeId, roleLabel: node.roleLabel, assigneeName: node.assigneeName,
    status: node.status, comment: node.comment, signedBy: node.signedBy, signedAt: node.signedAt,
    required: node.required, lockedReason: node.lockedReason, mine: mine.includes(node.nodeId),
  })) };
}

export async function readSignoff(db: Database, actor: PersonalActor, ref: string) {
  if (!ref || ref.length > 64) forbidden();
  const where = /^[1-9]\d{0,17}$/.test(ref) ? { id: ref } : { ecr_no: ref };
  const row = await db.getCollection('rd_plm_ecrs')!.model.findOne({ where });
  if (!row) forbidden();
  const ecr = mapEcrRow(toPlain(row));
  if (ecr.isHistoricalImport || ['draft', 'evaluating'].includes(ecr.status)) forbidden();
  const { mine: owned } = await ownedSignoffNodes(db, actor, ecr.reviewNodes ?? []);
  const mine = owned.filter(n => n.status !== 'pending' || ecr.status === 'in_review').map(n => n.nodeId);
  if (!mine.length) forbidden();
  return summary(ecr, mine);
}
