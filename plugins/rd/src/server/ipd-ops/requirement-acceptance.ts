import type { Database } from '@nocobase/database';
import { pendingAcceptance, type IpdRequirementUpdateInput, type IpdReqStatus } from '../../shared/ipd-ops/wave2a';
import { mergeLocalEditedFields } from '../../shared/local-edit-fields';
import { IpdOpsServiceError, isAdminRoles } from './errors';

export type AcceptanceViewer = { userId?: string | null; verifiedRoles?: readonly string[] };
type Row = Record<string, any>;

function isRequester(row: Row, viewer: AcceptanceViewer) {
  return !!viewer.userId && String(row.requester_user_id ?? '') === String(viewer.userId);
}

export function canAccept(row: Row, viewer: AcceptanceViewer) {
  return row.status === pendingAcceptance && !!viewer.userId &&
    (isRequester(row, viewer) || isAdminRoles(viewer.verifiedRoles));
}

function invalid(): never {
  throw new IpdOpsServiceError('INVALID_ACCEPTANCE_TRANSITION', 409, '请先提交验收，再由提出人验收通过或退回修改');
}

export function acceptanceTransition(row: Row, data: IpdRequirementUpdateInput, viewer: AcceptanceViewer, now: Date) {
  const action = data.acceptanceAction;
  const decision = action === 'accept' || action === 'return';
  const pending = row.status === pendingAcceptance;
  if ((decision || (pending && data.status && data.status !== pendingAcceptance)) &&
      !isRequester(row, viewer) && !isAdminRoles(viewer.verifiedRoles)) {
    throw new IpdOpsServiceError('ACCEPTANCE_FORBIDDEN', 403, '仅需求提出人或管理员可验收');
  }
  if (!action) {
    if (pending || data.returnReason !== undefined || data.status === pendingAcceptance ||
        (data.status === '已发布' && row.status !== '已发布')) invalid();
    return;
  }
  if (!viewer.userId || Object.keys(data).some(k => !['lockVersion', 'acceptanceAction', 'returnReason'].includes(k))) invalid();
  if (decision ? !canAccept(row, viewer) : !['开发中', '已验证'].includes(row.status)) invalid();
  if (action === 'return' && !data.returnReason) {
    throw new IpdOpsServiceError('RETURN_REASON_REQUIRED', 400, '请填写退回原因');
  }
  if (action !== 'return' && data.returnReason !== undefined) invalid();

  const status: IpdReqStatus = action === 'submit' ? pendingAcceptance : action === 'accept' ? '已发布' : '开发中';
  const reason = data.returnReason ?? null;
  const adminOverride = decision && !isRequester(row, viewer);
  return {
    patch: {
      status, return_reason: reason,
      ...(row.source_system === 'meegle' && {
        local_edited_fields: mergeLocalEditedFields(row.local_edited_fields, ['status']),
        local_edited_at: now, local_edited_by: viewer.userId,
      }),
    },
    async audit(db: Database, transaction: unknown) {
      await db.sequelize.query(`INSERT INTO rd_requirement_acceptance_audit
        (requirement_id,lock_version,actor_user_id,admin_override,action,previous_status,next_status,reason)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, { transaction, bind: [
        row.id, data.lockVersion + 1, viewer.userId, adminOverride, action, row.status, status, reason,
      ] });
    },
  };
}
