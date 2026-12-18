import type {
  PlmCadLockState,
  PlmEcnAction,
  PlmEcnStatus,
  PlmEcrAction,
  PlmEcrStatus,
  PlmPartRequestStatus,
  PlmVaultFileLifecycle,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';

// ==================== Shared State Machine Result Contract ====================

export type StateMachineErrorStatus = 403 | 409 | 422;

export interface StateMachineError {
  code: string;
  status: StateMachineErrorStatus;
  message: string;
  details?: Record<string, unknown>;
}

export type StateMachineResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: StateMachineError };

export function smOk<T>(value: T): StateMachineResult<T> {
  return { ok: true, value };
}

export function smErr<T = never>(
  code: string,
  status: StateMachineErrorStatus,
  message: string,
  details?: Record<string, unknown>,
): StateMachineResult<T> {
  return { ok: false, error: { code, status, message, details } };
}

// ==================== Separation of Duties (SoD) Guard ====================

export interface SodCheckParams {
  /** Authoritative creator/initiator user ID (`created_by_user_id` / `uploaded_by_user_id` / `applicant_user_id`). */
  initiatorUserId: string | null | undefined;
  initiatorName?: string | null | undefined;
  matchNameWhenNoUserId?: boolean;
  actor: WorkbenchActor;
  overrideReason?: string;
  entityLabel: string;
  env?: Record<string, string | undefined>;
}

export interface SodCheckSuccess {
  overridden: boolean;
  auditNote?: string;
}

export function evaluateSeparationOfDuties(
  params: SodCheckParams,
): StateMachineResult<SodCheckSuccess> {
  const env = params.env ?? process.env;
  const initId = params.initiatorUserId?.trim();
  const actorId = params.actor.userId?.trim();
  const initName = params.initiatorName?.trim();
  const actorName = params.actor.name?.trim();

  const sameById = Boolean(initId && actorId && initId === actorId);
  const sameByName = Boolean(
    !initId && params.matchNameWhenNoUserId && initName && actorName && initName === actorName,
  );

  if (!sameById && !sameByName) {
    return smOk({ overridden: false });
  }

  const isProductionAllCompany =
    env.NODE_ENV === 'production' && env.RD_ACCESS_MODE === 'all_company';
  const pilotOverrideAllowed =
    !isProductionAllCompany && env.RD_PILOT_ALLOW_SELF_APPROVE !== 'false';
  const cleanReason = params.overrideReason?.trim() ?? '';

  if (pilotOverrideAllowed && cleanReason.length >= 4) {
    return smOk({
      overridden: true,
      auditNote: `[SoD 试点自审特批] ${cleanReason}`,
    });
  }

  return smErr(
    'SOD_VIOLATION',
    403,
    isProductionAllCompany
      ? `${params.entityLabel} 触发职责分离（SoD）硬约束：生产全员模式下严禁发起人自审`
      : `${params.entityLabel} 触发职责分离（SoD）约束：发起人与审批人相同（${params.actor.name}），请由其他审核人审批或填写不少于 4 字的试点特批说明`,
    {
      initiatorUserId: initId ?? null,
      actorUserId: actorId ?? null,
      pilotOverrideAllowed,
    },
  );
}

// ==================== 1. ECN Lifecycle State Machine ====================

export const ECN_TRANSITION_TABLE: Readonly<
  Record<PlmEcnStatus, Readonly<Partial<Record<PlmEcnAction, PlmEcnStatus>>>>
> = Object.freeze({
  草稿: Object.freeze({ submit: '评审中' }),
  评审中: Object.freeze({ approve: '待推 SAP', reject: '已驳回' }),
  '待推 SAP': Object.freeze({ push_sap: '已生效', reject: '已驳回' }),
  已驳回: Object.freeze({ submit: '评审中' }),
  已生效: Object.freeze({}),
});

export interface EcnTransitionGuardInput {
  ecnId: string;
  currentStatus: PlmEcnStatus;
  action: PlmEcnAction;
  initiatorUserId: string | null | undefined;
  actor: WorkbenchActor;
  overrideReason?: string;
  env?: Record<string, string | undefined>;
  illegalTransitionStatus?: 422 | 409;
}

export interface EcnTransitionPlan {
  fromStatus: PlmEcnStatus;
  nextStatus: PlmEcnStatus;
  action: PlmEcnAction;
  sodAuditNote?: string;
}

export function evaluateEcnTransition(
  input: EcnTransitionGuardInput,
): StateMachineResult<EcnTransitionPlan> {
  const illegalStatus = input.illegalTransitionStatus ?? 422;
  const nextStatus = ECN_TRANSITION_TABLE[input.currentStatus]?.[input.action];

  if (!nextStatus) {
    const reasonByAction: Record<PlmEcnAction, string> = {
      submit: `变更单 ${input.ecnId} 当前状态为「${input.currentStatus}」，仅草稿或已驳回状态可提交会签`,
      approve: `变更单 ${input.ecnId} 当前状态为「${input.currentStatus}」，仅评审中状态可执行审批通过`,
      reject: `变更单 ${input.ecnId} 当前状态为「${input.currentStatus}」，无法执行驳回`,
      push_sap: `变更单 ${input.ecnId} 当前状态为「${input.currentStatus}」，必须先审批通过处于「待推 SAP」状态才可推送 SAP`,
    };
    return smErr('INVALID_ECN_TRANSITION', illegalStatus, reasonByAction[input.action], {
      ecnId: input.ecnId,
      fromStatus: input.currentStatus,
      action: input.action,
    });
  }

  if (input.action === 'approve') {
    const sod = evaluateSeparationOfDuties({
      initiatorUserId: input.initiatorUserId,
      actor: input.actor,
      overrideReason: input.overrideReason,
      entityLabel: `变更单 ${input.ecnId}`,
      env: input.env,
    });
    if (!sod.ok) return sod;
    return smOk({
      fromStatus: input.currentStatus,
      nextStatus,
      action: input.action,
      sodAuditNote: sod.value.auditNote,
    });
  }

  return smOk({
    fromStatus: input.currentStatus,
    nextStatus,
    action: input.action,
  });
}

export function evaluateEcnVerifyClose(params: {
  ecnId: string;
  currentStatus: string;
  closedVerifiedAt: string | null | undefined;
  effectiveBatchOrWo?: string | null;
  illegalTransitionStatus?: 422 | 409;
}): StateMachineResult<{ canClose: true }> {
  const illegalStatus = params.illegalTransitionStatus ?? 422;
  if (params.currentStatus !== '已生效') {
    return smErr(
      'INVALID_ECN_STATE',
      illegalStatus,
      `变更单 ${params.ecnId} 当前状态为「${params.currentStatus}」，仅「已生效」状态可执行产线切换核验闭环`,
      { ecnId: params.ecnId, currentStatus: params.currentStatus },
    );
  }
  if (params.closedVerifiedAt) {
    return smErr(
      'ECN_ALREADY_CLOSED',
      409,
      `变更单 ${params.ecnId} 已于 ${params.closedVerifiedAt.slice(0, 10)} 核验闭环（${params.effectiveBatchOrWo ?? ''}），禁止重复闭环覆盖`,
      { ecnId: params.ecnId, closedVerifiedAt: params.closedVerifiedAt },
    );
  }
  return smOk({ canClose: true });
}

// ==================== 2. ECR Lifecycle State Machine ====================

export const ECR_TRANSITION_TABLE: Readonly<
  Record<PlmEcrStatus, Readonly<Partial<Record<PlmEcrAction, PlmEcrStatus>>>>
> = Object.freeze({
  draft: Object.freeze({ update_applicant: 'draft', submit: 'evaluating', submit_review: 'in_review' }),
  evaluating: Object.freeze({ approve: 'approved', reject: 'rejected' }),
  approved: Object.freeze({ convert_to_ecn: 'converted' }),
  rejected: Object.freeze({ update_applicant: 'rejected', submit: 'evaluating', submit_review: 'in_review' }),
  converted: Object.freeze({}),
  in_review: Object.freeze({ reject: 'rejected' }),
  approved_pending_notify: Object.freeze({ convert_to_ecn: 'converted' }),
  notified_archived: Object.freeze({}),
});

export interface EcrTransitionGuardInput {
  ecrNo: string;
  currentStatus: PlmEcrStatus;
  action: PlmEcrAction;
  convertedEcnNo?: string | null;
  applicantUserId: string | null | undefined;
  submittedByUserId?: string | null | undefined;
  actor: WorkbenchActor;
  overrideReason?: string;
  env?: Record<string, string | undefined>;
  illegalTransitionStatus?: 422 | 409;
}

export interface EcrTransitionPlan {
  fromStatus: PlmEcrStatus;
  nextStatus: PlmEcrStatus;
  action: PlmEcrAction;
  sodAuditNote?: string;
}

export function evaluateEcrTransition(
  input: EcrTransitionGuardInput,
): StateMachineResult<EcrTransitionPlan> {
  const illegalStatus = input.illegalTransitionStatus ?? 422;

  if (
    input.action === 'convert_to_ecn' &&
    (input.currentStatus === 'converted' || Boolean(input.convertedEcnNo))
  ) {
    return smErr(
      'ECR_ALREADY_CONVERTED',
      409,
      `ECR ${input.ecrNo} 已转为正式变更单 ${input.convertedEcnNo ?? ''}`,
      { ecrNo: input.ecrNo, convertedEcnNo: input.convertedEcnNo ?? null },
    );
  }

  const nextStatus = ECR_TRANSITION_TABLE[input.currentStatus]?.[input.action];
  if (!nextStatus) {
    const reasonByAction: Record<PlmEcrAction, string> = {
      update_applicant: '仅草稿或已驳回的变更申请可修改申请人',
      submit: `ECR ${input.ecrNo} 当前状态不可提交评估`,
      submit_review: `ECR ${input.ecrNo} 当前状态为 ${input.currentStatus}，仅草稿或已驳回状态可提交发起会签`,
      approve:
        input.currentStatus === 'in_review'
          ? `ECR ${input.ecrNo} 处于会签评审中（in_review），必须通过会签节点电子签批完成全部必签复核，禁止通过通用 approve 跳过会签`
          : `ECR ${input.ecrNo} 当前状态为 ${input.currentStatus}，仅评估中（evaluating）状态可直接批准`,
      reject: `ECR ${input.ecrNo} 当前状态为 ${input.currentStatus}，仅评审/评估中状态可批准或驳回`,
      convert_to_ecn: `ECR ${input.ecrNo} 当前状态为「${input.currentStatus}」，必须先经独立评估批准（approved）后才可转为正式 ECN`,
    };
    return smErr('INVALID_ECR_TRANSITION', illegalStatus, reasonByAction[input.action], {
      ecrNo: input.ecrNo,
      fromStatus: input.currentStatus,
      action: input.action,
    });
  }

  if (input.action === 'approve') {
    const sod = evaluateSeparationOfDuties({
      initiatorUserId: input.applicantUserId,
      actor: input.actor,
      overrideReason: input.overrideReason,
      entityLabel: `变更申请 ${input.ecrNo}`,
      env: input.env,
    });
    if (!sod.ok) return sod;
    let sodAuditNote = sod.value.auditNote;
    if (input.submittedByUserId && input.submittedByUserId !== input.applicantUserId) {
      const submitterSod = evaluateSeparationOfDuties({
        initiatorUserId: input.submittedByUserId,
        actor: input.actor,
        overrideReason: input.overrideReason,
        entityLabel: `变更申请 ${input.ecrNo}`,
        env: input.env,
      });
      if (!submitterSod.ok) return submitterSod;
      sodAuditNote = sodAuditNote ?? submitterSod.value.auditNote;
    }
    return smOk({
      fromStatus: input.currentStatus,
      nextStatus,
      action: input.action,
      sodAuditNote,
    });
  }

  return smOk({
    fromStatus: input.currentStatus,
    nextStatus,
    action: input.action,
  });
}

// ==================== 3. Controlled Vault File Lifecycle & Revision State Machine ====================

export type VaultFileLifecycleState = PlmVaultFileLifecycle | '发布中';
export type VaultFileAction = 'start_release' | 'release' | 'reject_release' | 'obsolete';

export const VAULT_FILE_TRANSITION_TABLE: Readonly<
  Record<VaultFileLifecycleState, Readonly<Partial<Record<VaultFileAction, VaultFileLifecycleState>>>>
> = Object.freeze({
  WIP: Object.freeze({
    start_release: '发布中',
    release: '已发布',
    obsolete: '已作废',
  }),
  发布中: Object.freeze({
    release: '已发布',
    reject_release: 'WIP',
    obsolete: '已作废',
  }),
  已发布: Object.freeze({
    obsolete: '已作废',
  }),
  已作废: Object.freeze({}),
});

export interface VaultFileTransitionGuardInput {
  fileId: string;
  currentLifecycle: VaultFileLifecycleState;
  action: VaultFileAction;
  isLatest: boolean;
  supersededByFileId?: string | null;
  /** Creator/uploader user ID (`created_by_user_id` / `uploaded_by_user_id`). */
  createdByUserId: string | null | undefined;
  actor: WorkbenchActor;
  overrideReason?: string;
  env?: Record<string, string | undefined>;
  illegalTransitionStatus?: 422 | 409;
  allowIdempotentObsolete?: boolean;
}

export interface VaultFileTransitionPlan {
  fromLifecycle: VaultFileLifecycleState;
  nextLifecycle: VaultFileLifecycleState;
  action: VaultFileAction;
  sodAuditNote?: string;
}

export function evaluateVaultFileTransition(
  input: VaultFileTransitionGuardInput,
): StateMachineResult<VaultFileTransitionPlan> {
  const illegalStatus = input.illegalTransitionStatus ?? 422;

  if (input.action === 'obsolete' && input.currentLifecycle === '已作废') {
    if (input.allowIdempotentObsolete) {
      return smOk({
        fromLifecycle: input.currentLifecycle,
        nextLifecycle: '已作废',
        action: 'obsolete',
      });
    }
    return smErr(
      'INVALID_FILE_LIFECYCLE',
      illegalStatus,
      `受控图档 ${input.fileId} 已处于「已作废」终态，不可重复作废`,
      { fileId: input.fileId, fromLifecycle: input.currentLifecycle, action: input.action },
    );
  }

  if (input.action === 'release' && input.currentLifecycle === '已发布') {
    return smErr(
      'FILE_ALREADY_RELEASED',
      409,
      `受控图档 ${input.fileId} 已处于「已发布」状态，禁止重复发布或回滚历史版本`,
      { fileId: input.fileId, fromLifecycle: input.currentLifecycle },
    );
  }

  const nextLifecycle = VAULT_FILE_TRANSITION_TABLE[input.currentLifecycle]?.[input.action];
  if (!nextLifecycle) {
    const msg =
      input.action === 'release' && input.currentLifecycle === '已作废'
        ? `已作废图档 ${input.fileId} 不可重新发布`
        : `受控图档 ${input.fileId} 当前状态为「${input.currentLifecycle}」，不允许执行 ${input.action} 流转`;
    return smErr('INVALID_FILE_LIFECYCLE', illegalStatus, msg, {
      fileId: input.fileId,
      fromLifecycle: input.currentLifecycle,
      action: input.action,
    });
  }

  if (input.action === 'release' || input.action === 'start_release') {
    if (!input.isLatest || Boolean(input.supersededByFileId)) {
      return smErr(
        'REVISION_SUPERSEDED',
        409,
        `受控图档 ${input.fileId} 已被更新版本替代，禁止发布已替代的历史 WIP 版本`,
        { fileId: input.fileId, supersededByFileId: input.supersededByFileId ?? null },
      );
    }
  }

  if (input.action === 'release') {
    const sod = evaluateSeparationOfDuties({
      initiatorUserId: input.createdByUserId,
      actor: input.actor,
      overrideReason: input.overrideReason,
      entityLabel: `受控图档 ${input.fileId} 发布`,
      env: input.env,
    });
    if (!sod.ok) return sod;
    return smOk({
      fromLifecycle: input.currentLifecycle,
      nextLifecycle,
      action: input.action,
      sodAuditNote: sod.value.auditNote,
    });
  }

  return smOk({
    fromLifecycle: input.currentLifecycle,
    nextLifecycle,
    action: input.action,
  });
}

export interface VaultRevisionGuardInput {
  docMasterId: string;
  providedSapCode?: string;
  canonicalSapCode: string;
  latestFileId: string;
  latestVersion: string;
  latestMajorRev: string;
  latestMinorIter: number;
  latestLifecycle: VaultFileLifecycleState;
  latestEcnNo?: string | null;
  revAction?: 'minor' | 'major';
  requestedEcnNo?: string;
  nextMajorRev: string;
}

export interface VaultRevisionGuardPlan {
  majorRev: string;
  minorIter: number;
  version: string;
  requiresActiveEcn: boolean;
  ecnNo: string | null;
  supersedeWipFileId: string | null;
}

export function evaluateVaultRevisionGuard(
  input: VaultRevisionGuardInput,
): StateMachineResult<VaultRevisionGuardPlan> {
  const cleanProvidedSap = input.providedSapCode?.trim();
  if (cleanProvidedSap && cleanProvidedSap !== input.canonicalSapCode) {
    return smErr(
      'DOC_MASTER_SAP_MISMATCH',
      409,
      `文档主对象 ${input.docMasterId} 归属料号为 ${input.canonicalSapCode}，禁止使用不匹配的料号 ${cleanProvidedSap} 升版`,
      {
        docMasterId: input.docMasterId,
        expectedSapCode: input.canonicalSapCode,
        providedSapCode: cleanProvidedSap,
      },
    );
  }

  if (input.latestLifecycle === 'WIP') {
    const nextMinor = input.latestMinorIter + 1;
    return smOk({
      majorRev: input.latestMajorRev,
      minorIter: nextMinor,
      version: `${input.latestMajorRev}.${nextMinor}`,
      requiresActiveEcn: false,
      ecnNo: input.requestedEcnNo?.trim() || input.latestEcnNo || null,
      supersedeWipFileId: input.latestFileId,
    });
  }

  if (input.latestLifecycle === '发布中') {
    return smErr(
      'REVISION_RELEASE_IN_PROGRESS',
      409,
      `文档 ${input.docMasterId} 版本 ${input.latestVersion} 正在发布审批中，禁止并发升版覆盖`,
      {
        docMasterId: input.docMasterId,
        latestVersion: input.latestVersion,
        latestFileId: input.latestFileId,
      },
    );
  }

  if (input.latestLifecycle === '已发布') {
    if (input.revAction !== 'major') {
      return smErr(
        'RELEASED_REQUIRES_MAJOR_REV',
        409,
        `文档 ${input.docMasterId} 最新版本 ${input.latestVersion} 已发布受控，禁止覆盖小版本；请指定 revAction="major" 并关联活动 ECN 变更单以发起新大版 WIP`,
        {
          docMasterId: input.docMasterId,
          latestVersion: input.latestVersion,
          latestFileId: input.latestFileId,
        },
      );
    }
    return smOk({
      majorRev: input.nextMajorRev,
      minorIter: 1,
      version: `${input.nextMajorRev}.1`,
      requiresActiveEcn: true,
      ecnNo: input.requestedEcnNo?.trim() || null,
      supersedeWipFileId: null,
    });
  }

  // latestLifecycle === '已作废' -> branch new major WIP and supersede obsolete row
  return smOk({
    majorRev: input.nextMajorRev,
    minorIter: 1,
    version: `${input.nextMajorRev}.1`,
    requiresActiveEcn: false,
    ecnNo: input.requestedEcnNo?.trim() || null,
    supersedeWipFileId: input.latestFileId,
  });
}

export interface ReleasePackageFileCandidate {
  fileId: string;
  fileName: string;
  lifecycle: VaultFileLifecycleState;
}

export function evaluateReleasePackageFiles(
  files: readonly ReleasePackageFileCandidate[],
  mode: 'create' | 'download' = 'create',
): StateMachineResult<{ eligibleCount: number }> {
  const unreleased = files.filter((f) => f.lifecycle !== '已发布');
  if (unreleased.length === 0) {
    return smOk({ eligibleCount: files.length });
  }

  if (mode === 'download') {
    return smErr(
      'PACKAGE_CONTAINS_OBSOLETE_FILE',
      422,
      `外发受控包包含已作废或未发布图档（${unreleased.map((f) => `${f.fileName}(${f.lifecycle})`).join('、')}），下载已被阻断`,
      {
        invalidFileIds: unreleased.map((f) => f.fileId),
        invalidFiles: unreleased.map((f) => ({
          fileId: f.fileId,
          fileName: f.fileName,
          lifecycle: f.lifecycle,
        })),
      },
    );
  }

  return smErr(
    'UNRELEASED_FILE_FORBIDDEN',
    422,
    `严禁将未发布（WIP/已作废）图档打包外发供应商：${unreleased.map((f) => `${f.fileName}(${f.lifecycle})`).join('、')}`,
    {
      unreleasedFileIds: unreleased.map((f) => f.fileId),
      unreleasedFiles: unreleased.map((f) => ({
        fileId: f.fileId,
        fileName: f.fileName,
        lifecycle: f.lifecycle,
      })),
    },
  );
}

// ==================== 4. Part Request Approval State Machine ====================

export type PartRequestReviewAction = 'approve' | 'reject';

export const PART_REQUEST_TRANSITION_TABLE: Readonly<
  Record<PlmPartRequestStatus, Readonly<Partial<Record<PartRequestReviewAction, PlmPartRequestStatus>>>>
> = Object.freeze({
  draft: Object.freeze({ approve: 'approved', reject: 'rejected' }),
  review: Object.freeze({ approve: 'approved', reject: 'rejected' }),
  approved: Object.freeze({}),
  rejected: Object.freeze({}),
});

export interface PartRequestReviewGuardInput {
  requestNo: string;
  currentStatus: PlmPartRequestStatus;
  decision: PartRequestReviewAction;
  /** Applicant/creator user ID (`applicant_user_id` / `created_by_user_id`). */
  applicantUserId: string | null | undefined;
  actor: WorkbenchActor;
  overrideReason?: string;
  env?: Record<string, string | undefined>;
  illegalTransitionStatus?: 422 | 409;
}

export interface PartRequestReviewPlan {
  fromStatus: PlmPartRequestStatus;
  nextStatus: PlmPartRequestStatus;
  decision: PartRequestReviewAction;
  sodAuditNote?: string;
}

export function evaluatePartRequestReview(
  input: PartRequestReviewGuardInput,
): StateMachineResult<PartRequestReviewPlan> {
  const illegalStatus = input.illegalTransitionStatus ?? 422;
  const nextStatus = PART_REQUEST_TRANSITION_TABLE[input.currentStatus]?.[input.decision];

  if (!nextStatus) {
    return smErr(
      'INVALID_PART_REQUEST_STATE',
      illegalStatus,
      `申请单 ${input.requestNo} 当前状态为 ${input.currentStatus}，无法重复审批`,
      { requestNo: input.requestNo, fromStatus: input.currentStatus, decision: input.decision },
    );
  }

  if (input.decision === 'approve') {
    const sod = evaluateSeparationOfDuties({
      initiatorUserId: input.applicantUserId,
      actor: input.actor,
      overrideReason: input.overrideReason,
      entityLabel: `新料申请 ${input.requestNo}`,
      env: input.env,
    });
    if (!sod.ok) return sod;
    return smOk({
      fromStatus: input.currentStatus,
      nextStatus,
      decision: input.decision,
      sodAuditNote: sod.value.auditNote,
    });
  }

  return smOk({
    fromStatus: input.currentStatus,
    nextStatus,
    decision: input.decision,
  });
}

// ==================== 5. CAD Lock Concurrency State Machine ====================

export type PlmCadLockAction = 'checkout' | 'checkin';

export const CAD_LOCK_TRANSITION_TABLE: Readonly<
  Record<PlmCadLockState, Readonly<Partial<Record<PlmCadLockAction, PlmCadLockState>>>>
> = Object.freeze({
  controlled: Object.freeze({ checkout: 'checked_out' }),
  checked_out: Object.freeze({ checkout: 'checked_out', checkin: 'controlled' }),
});

export interface CadLockTransitionGuardInput {
  fileName: string;
  currentState: PlmCadLockState;
  action: PlmCadLockAction;
  lockedByUserId?: string | null;
  lockedByName?: string | null;
  lockedAt?: string | null;
  actor: WorkbenchActor;
}

export interface CadLockTransitionPlan {
  fromState: PlmCadLockState;
  nextState: PlmCadLockState;
  action: PlmCadLockAction;
  isSameOwnerRefresh: boolean;
}

export function isSameLockOwner(
  lockedByUserId: string | null | undefined,
  lockedByName: string | null | undefined,
  actor: WorkbenchActor,
): boolean {
  if (lockedByUserId && lockedByUserId.trim()) {
    return Boolean(actor.userId) && lockedByUserId.trim() === actor.userId;
  }
  if (!lockedByName) return true;
  return Boolean(actor.userId) || lockedByName === actor.name;
}

export function evaluateCadLockTransition(
  input: CadLockTransitionGuardInput,
): StateMachineResult<CadLockTransitionPlan> {
  if (input.action === 'checkout') {
    if (input.currentState === 'checked_out') {
      if (!isSameLockOwner(input.lockedByUserId, input.lockedByName, input.actor)) {
        return smErr(
          'CAD_LOCK_CONFLICT',
          409,
          `图档 ${input.fileName} 已被 ${input.lockedByName ?? '其他用户'} 检出锁定，禁止并发修改`,
          {
            checkedOutBy: input.lockedByName ?? null,
            lockedByUserId: input.lockedByUserId ?? null,
            checkedOutAt: input.lockedAt ?? null,
          },
        );
      }
      return smOk({
        fromState: 'checked_out',
        nextState: 'checked_out',
        action: 'checkout',
        isSameOwnerRefresh: true,
      });
    }
    return smOk({
      fromState: 'controlled',
      nextState: 'checked_out',
      action: 'checkout',
      isSameOwnerRefresh: false,
    });
  }

  // action === 'checkin'
  if (input.currentState !== 'checked_out') {
    return smErr(
      'CAD_NOT_CHECKED_OUT',
      409,
      `图档 ${input.fileName} 当前未处于检出状态，无需检入`,
      { fileName: input.fileName, currentState: input.currentState },
    );
  }
  if (!isSameLockOwner(input.lockedByUserId, input.lockedByName, input.actor)) {
    return smErr(
      'CAD_LOCK_CONFLICT',
      409,
      `图档 ${input.fileName} 由 ${input.lockedByName ?? '其他用户'} 检出，仅检出人可执行检入升版`,
      {
        checkedOutBy: input.lockedByName ?? null,
        lockedByUserId: input.lockedByUserId ?? null,
      },
    );
  }
  return smOk({
    fromState: 'checked_out',
    nextState: 'controlled',
    action: 'checkin',
    isSameOwnerRefresh: false,
  });
}
