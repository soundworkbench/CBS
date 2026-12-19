import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import type { PlmEcr, PlmEcrReviewNode } from '../../shared/plm/change';
import { queryCanonicalDbRoles } from '../access-control/auth-resolver';
import { getActorFromContext, WORKBENCH_WRITE_ALLOWED_ROLES } from '../auth-helpers';
import { isPostgresDb } from '../sap-plm-service';
import { safeDisplayName } from '../pii-guard';
import { PlmServiceError, toPlain } from './common';
import { mapEcrRow } from './ecr-mapper';
import { isValidAssigneeName } from './ecr-review-helpers';
import { memberKey } from './org-directory';

export const personalActions = new Set(['plmEcrSignoffSummary', 'plmEcrSignoffDecision']);
const rdRoles = new Set<string>([...WORKBENCH_WRITE_ALLOWED_ROLES, 'rd_viewer', 'pmo', 'mcp_readonly']);
const oidcSession = z.object({ userId: z.union([z.string(), z.number()]), memberKey });
export function forbidden(): never {
  throw new PlmServiceError('SIGNOFF_FORBIDDEN', 403, '无权访问该会签记录');
}

export async function hasRdAccount(ctx: ActionContext, db: Database) {
  const id = String(ctx.state?.currentUser?.id ?? '').trim();
  if (!id || ctx.state.currentUser?.isGuest || ctx.state.feishuOidcSignoff) return false;
  const result = await queryCanonicalDbRoles(db, id, ctx);
  return result.verifiedFromDb && !result.dbQueryFailed && result.roles.some(role => rdRoles.has(role));
}

export async function isSignoffSession(ctx: ActionContext, db: Database) {
  if (ctx.state?.feishuOidcSignoff) return true;
  if (!ctx.state?.currentUser?.id || !isPostgresDb(db) || await hasRdAccount(ctx, db)) return false;
  const [rows] = await db.sequelize.query(
    'SELECT 1 FROM rd_org_directory_members WHERE linked_user_id=$1',
    { bind: [String(ctx.state.currentUser.id)] });
  return rows.length > 0;
}

// Only host middleware may supply an unlinked employee digest after OIDC verification.
// Otherwise the active directory record must be explicitly linked to the host user.
export async function personalActor(ctx: ActionContext, db: Database) {
  const { userId, name } = getActorFromContext(ctx);
  const user = ctx.state?.currentUser;
  if (!userId || user?.isGuest || ctx.state.sourceChannel === 'mcp' ||
      [userId, user?.username].some(value => /^(guest|anonymous)$/i.test(String(value).trim()))) forbidden();
  const claim = oidcSession.safeParse(ctx.state.feishuOidcSignoff);
  if (ctx.state.feishuOidcSignoff && (!claim.success || String(claim.data.userId) !== userId)) forbidden();
  const result = await queryCanonicalDbRoles(db, userId, ctx);
  if (result.hasOnlyGuestRole || result.dbQueryFailed) forbidden();
  const internal = !claim.success && result.verifiedFromDb && result.roles.some(role => rdRoles.has(role));
  return { userId, name: safeDisplayName(name) ?? '会签人', internal,
    memberKey: claim.success ? claim.data.memberKey : null };
}
export type PersonalActor = Awaited<ReturnType<typeof personalActor>>;

export async function signerDirectory(db: Database, actor: PersonalActor, transaction?: unknown) {
  if (!isPostgresDb(db)) {
    if (!actor.internal) forbidden();
    return null;
  }
  const [rows] = await db.sequelize.query(`SELECT member_key, linked_user_id, active, display_name
    FROM rd_org_directory_members WHERE linked_user_id=$1 OR member_key=$2 ${transaction ? 'FOR SHARE' : ''}`,
  { bind: [actor.userId, actor.memberKey], transaction });
  if (!rows.length && actor.internal) return null;
  const row = rows[0];
  if (rows.length !== 1 || row.active !== true ||
      (actor.memberKey && row.member_key !== actor.memberKey) ||
      (row.linked_user_id != null && String(row.linked_user_id) !== actor.userId)) forbidden();
  return { key: String(row.member_key), name: String(row.display_name) };
}

export function ownsNode(node: PlmEcrReviewNode, actor: PersonalActor,
  directory: Awaited<ReturnType<typeof signerDirectory>>) {
  if (!isValidAssigneeName(node.assigneeName)) return false;
  if (node.assigneeMemberKey && node.assigneeMemberKey !== directory?.key) return false;
  if (node.assigneeUserId ? node.assigneeUserId !== actor.userId : !node.assigneeMemberKey) return false;
  if (!actor.internal && !node.assigneeMemberKey && actor.memberKey) return false;
  return node.status === 'pending' || (['approved', 'rejected'].includes(node.status) &&
    node.signedByUserId === actor.userId);
}

export function summary(ecr: PlmEcr, mine: string[]) {
  const { applicantUserId, submittedByUserId, evaluatorUserId, externalTableKey, externalRecordId,
    reviewNodes, ...fields } = ecr;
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
  const directory = await signerDirectory(db, actor);
  const mine = (ecr.reviewNodes ?? []).filter(n => ownsNode(n, actor, directory) &&
    (n.status !== 'pending' || ecr.status === 'in_review')).map(n => n.nodeId);
  if (!mine.length) forbidden();
  return summary(ecr, mine);
}
