import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  PlmEcnAction,
  PlmEcnStatus,
  PlmEcrAction,
  PlmEcrStatus,
  PlmPartRequestStatus,
} from '../src/shared/plm/index';
import type { WorkbenchActor } from '../src/server/auth-helpers';
import {
  DEFAULT_ORG_CONFIG,
  getOrgConfig,
  loadOrgConfig,
  OrgConfigError,
  resetOrgConfigCacheForTests,
} from '../src/server/org-config';
import {
  CAD_LOCK_TRANSITION_TABLE,
  ECN_TRANSITION_TABLE,
  ECR_TRANSITION_TABLE,
  evaluateCadLockTransition,
  evaluateEcnTransition,
  evaluateEcnVerifyClose,
  evaluateEcrTransition,
  evaluatePartRequestReview,
  evaluateReleasePackageFiles,
  evaluateSeparationOfDuties,
  evaluateVaultFileTransition,
  evaluateVaultRevisionGuard,
  PART_REQUEST_TRANSITION_TABLE,
  type PartRequestReviewAction,
  VAULT_FILE_TRANSITION_TABLE,
  type VaultFileAction,
  type VaultFileLifecycleState,
} from '../src/server/plm/state-machines';

const ACTOR_INITIATOR: WorkbenchActor = { userId: 'u_initiator_01', name: '研发工程师' };
const ACTOR_REVIEWER: WorkbenchActor = { userId: 'u_reviewer_02', name: '品质审核负责人' };
const ACTOR_SAME_NAME_OTHER_ID: WorkbenchActor = { userId: 'u_other_03', name: '研发工程师' };

describe('PLM Declarative State Machines, SoD & Org-Config Seam', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    resetOrgConfigCacheForTests();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ==================== 1. ECN Lifecycle State Machine ====================
  describe('ECN Lifecycle State Machine', () => {
    const allStatuses: PlmEcnStatus[] = ['草稿', '评审中', '待推 SAP', '已驳回', '已生效'];
    const allActions: PlmEcnAction[] = ['submit', 'approve', 'reject', 'push_sap'];

    it('exhaustively validates every allowed and illegal (status, action) pair', () => {
      for (const status of allStatuses) {
        for (const action of allActions) {
          const expected = ECN_TRANSITION_TABLE[status]?.[action];
          const res = evaluateEcnTransition({
            ecnId: 'ECN-2026-099',
            currentStatus: status,
            action,
            initiatorUserId: ACTOR_INITIATOR.userId,
            actor: ACTOR_REVIEWER,
          });
          if (expected) {
            expect(res.ok).toBe(true);
            if (res.ok) {
              expect(res.value.fromStatus).toBe(status);
              expect(res.value.nextStatus).toBe(expected);
            }
          } else {
            expect(res.ok).toBe(false);
            if (!res.ok) {
              expect(res.error.status).toBe(422);
              expect(res.error.code).toBe('INVALID_ECN_TRANSITION');
            }
          }
        }
      }
    });

    it('enforces SoD on ECN approve (403) including pilot override and production hard-block', () => {
      const selfBlocked = evaluateEcnTransition({
        ecnId: 'ECN-2026-100',
        currentStatus: '评审中',
        action: 'approve',
        initiatorUserId: ACTOR_INITIATOR.userId,
        actor: ACTOR_INITIATOR,
        env: { NODE_ENV: 'development' },
      });
      expect(selfBlocked.ok).toBe(false);
      if (!selfBlocked.ok) {
        expect(selfBlocked.error.status).toBe(403);
        expect(selfBlocked.error.code).toBe('SOD_VIOLATION');
      }

      // Short override reason (< 4 chars) is still blocked
      const shortOverride = evaluateEcnTransition({
        ecnId: 'ECN-2026-100',
        currentStatus: '评审中',
        action: 'approve',
        initiatorUserId: ACTOR_INITIATOR.userId,
        actor: ACTOR_INITIATOR,
        overrideReason: '急',
        env: { NODE_ENV: 'development' },
      });
      expect(shortOverride.ok).toBe(false);
      if (!shortOverride.ok) {
        expect(shortOverride.error.status).toBe(403);
      }

      // Valid pilot override succeeds with audit note
      const pilotAllowed = evaluateEcnTransition({
        ecnId: 'ECN-2026-100',
        currentStatus: '评审中',
        action: 'approve',
        initiatorUserId: ACTOR_INITIATOR.userId,
        actor: ACTOR_INITIATOR,
        overrideReason: '试点期间紧急产线切换特批',
        env: { NODE_ENV: 'development' },
      });
      expect(pilotAllowed.ok).toBe(true);
      if (pilotAllowed.ok) {
        expect(pilotAllowed.value.nextStatus).toBe('待推 SAP');
        expect(pilotAllowed.value.sodAuditNote).toContain('试点自审特批');
      }

      // Production all_company hard-blocks self-approval even with override reason
      const prodHardBlocked = evaluateEcnTransition({
        ecnId: 'ECN-2026-100',
        currentStatus: '评审中',
        action: 'approve',
        initiatorUserId: ACTOR_INITIATOR.userId,
        actor: ACTOR_INITIATOR,
        overrideReason: '试图绕过生产职责分离',
        env: { NODE_ENV: 'production', RD_ACCESS_MODE: 'all_company' },
      });
      expect(prodHardBlocked.ok).toBe(false);
      if (!prodHardBlocked.ok) {
        expect(prodHardBlocked.error.status).toBe(403);
        expect(prodHardBlocked.error.code).toBe('SOD_VIOLATION');
      }
    });

    it('guards ECN verify-close (422 before effective, 409 on duplicate close)', () => {
      for (const nonEffective of ['草稿', '评审中', '待推 SAP', '已驳回']) {
        const res = evaluateEcnVerifyClose({
          ecnId: 'ECN-2026-101',
          currentStatus: nonEffective,
          closedVerifiedAt: null,
        });
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.error.status).toBe(422);
          expect(res.error.code).toBe('INVALID_ECN_STATE');
        }
      }

      const valid = evaluateEcnVerifyClose({
        ecnId: 'ECN-2026-101',
        currentStatus: '已生效',
        closedVerifiedAt: null,
      });
      expect(valid.ok).toBe(true);

      const dup = evaluateEcnVerifyClose({
        ecnId: 'ECN-2026-101',
        currentStatus: '已生效',
        closedVerifiedAt: '2026-12-01T10:00:00.000Z',
        effectiveBatchOrWo: 'WO-20261201-01',
      });
      expect(dup.ok).toBe(false);
      if (!dup.ok) {
        expect(dup.error.status).toBe(409);
        expect(dup.error.code).toBe('ECN_ALREADY_CLOSED');
      }
    });
  });

  // ==================== 2. ECR Lifecycle State Machine ====================
  describe('ECR Lifecycle State Machine', () => {
    const allStatuses: PlmEcrStatus[] = ['draft', 'evaluating', 'approved', 'rejected', 'converted'];
    const allActions: PlmEcrAction[] = ['submit', 'approve', 'reject', 'convert_to_ecn'];

    it('exhaustively validates every allowed and illegal (status, action) pair', () => {
      for (const status of allStatuses) {
        for (const action of allActions) {
          const expected = ECR_TRANSITION_TABLE[status]?.[action];
          const res = evaluateEcrTransition({
            ecrNo: 'ECR-2026-011',
            currentStatus: status,
            action,
            convertedEcnNo: status === 'converted' ? 'ECN-2026-042' : null,
            applicantUserId: ACTOR_INITIATOR.userId,
            actor: ACTOR_REVIEWER,
          });
          if (expected) {
            expect(res.ok).toBe(true);
            if (res.ok) {
              expect(res.value.nextStatus).toBe(expected);
            }
          } else if (status === 'converted' && action === 'convert_to_ecn') {
            expect(res.ok).toBe(false);
            if (!res.ok) {
              expect(res.error.status).toBe(409);
              expect(res.error.code).toBe('ECR_ALREADY_CONVERTED');
            }
          } else {
            expect(res.ok).toBe(false);
            if (!res.ok) {
              expect(res.error.status).toBe(422);
              expect(res.error.code).toBe('INVALID_ECR_TRANSITION');
            }
          }
        }
      }
    });

    it('enforces SoD on ECR approve (403) and blocks duplicate convert when convertedEcnNo exists (409)', () => {
      const selfApprove = evaluateEcrTransition({
        ecrNo: 'ECR-2026-012',
        currentStatus: 'evaluating',
        action: 'approve',
        applicantUserId: ACTOR_INITIATOR.userId,
        actor: ACTOR_INITIATOR,
        env: { NODE_ENV: 'production', RD_ACCESS_MODE: 'all_company' },
      });
      expect(selfApprove.ok).toBe(false);
      if (!selfApprove.ok) {
        expect(selfApprove.error.status).toBe(403);
        expect(selfApprove.error.code).toBe('SOD_VIOLATION');
      }

      const dupConvert = evaluateEcrTransition({
        ecrNo: 'ECR-2026-012',
        currentStatus: 'approved',
        action: 'convert_to_ecn',
        convertedEcnNo: 'ECN-2026-050',
        applicantUserId: ACTOR_INITIATOR.userId,
        actor: ACTOR_REVIEWER,
      });
      expect(dupConvert.ok).toBe(false);
      if (!dupConvert.ok) {
        expect(dupConvert.error.status).toBe(409);
        expect(dupConvert.error.code).toBe('ECR_ALREADY_CONVERTED');
      }
    });
  });

  // ==================== 3. Controlled Vault File Lifecycle, Revision & Release Package ====================
  describe('Controlled Vault File Lifecycle, Revision & Release Package Guards', () => {
    const allStates: VaultFileLifecycleState[] = ['WIP', '发布中', '已发布', '已作废'];
    const allActions: VaultFileAction[] = ['start_release', 'release', 'reject_release', 'obsolete'];

    it('exhaustively validates WIP -> 发布中/已发布 -> 已作废 transition table', () => {
      for (const state of allStates) {
        for (const action of allActions) {
          const expected = VAULT_FILE_TRANSITION_TABLE[state]?.[action];
          const res = evaluateVaultFileTransition({
            fileId: 'VLT-TEST-01',
            currentLifecycle: state,
            action,
            isLatest: true,
            supersededByFileId: null,
            createdByUserId: ACTOR_INITIATOR.userId,
            actor: ACTOR_REVIEWER,
          });
          if (expected) {
            expect(res.ok).toBe(true);
            if (res.ok) {
              expect(res.value.nextLifecycle).toBe(expected);
            }
          } else if (state === '已发布' && action === 'release') {
            expect(res.ok).toBe(false);
            if (!res.ok) {
              expect(res.error.status).toBe(409);
              expect(res.error.code).toBe('FILE_ALREADY_RELEASED');
            }
          } else {
            expect(res.ok).toBe(false);
            if (!res.ok) {
              expect(res.error.status).toBe(422);
              expect(res.error.code).toBe('INVALID_FILE_LIFECYCLE');
            }
          }
        }
      }
    });

    it('blocks self-release via created_by_user_id SoD (403) and superseded WIP release (409)', () => {
      const selfRelease = evaluateVaultFileTransition({
        fileId: 'VLT-TEST-02',
        currentLifecycle: 'WIP',
        action: 'release',
        isLatest: true,
        createdByUserId: ACTOR_INITIATOR.userId,
        actor: ACTOR_INITIATOR,
      });
      expect(selfRelease.ok).toBe(false);
      if (!selfRelease.ok) {
        expect(selfRelease.error.status).toBe(403);
        expect(selfRelease.error.code).toBe('SOD_VIOLATION');
      }

      const supersededRelease = evaluateVaultFileTransition({
        fileId: 'VLT-TEST-02',
        currentLifecycle: 'WIP',
        action: 'release',
        isLatest: false,
        supersededByFileId: 'VLT-TEST-03',
        createdByUserId: ACTOR_INITIATOR.userId,
        actor: ACTOR_REVIEWER,
      });
      expect(supersededRelease.ok).toBe(false);
      if (!supersededRelease.ok) {
        expect(supersededRelease.error.status).toBe(409);
        expect(supersededRelease.error.code).toBe('REVISION_SUPERSEDED');
      }
    });

    it('enforces major/minor revision guard (WIP minor bump, 已发布 requires major+ECN 409, sapCode hijack 409, 发布中 lock 409)', () => {
      // 1. WIP -> minor bump A.1 -> A.2
      const wipMinor = evaluateVaultRevisionGuard({
        docMasterId: 'DOC-201-010-HSG',
        providedSapCode: 'DEMO-X1-010',
        canonicalSapCode: 'DEMO-X1-010',
        latestFileId: 'VLT-A1',
        latestVersion: 'A.1',
        latestMajorRev: 'A',
        latestMinorIter: 1,
        latestLifecycle: 'WIP',
        revAction: 'minor',
        nextMajorRev: 'B',
      });
      expect(wipMinor.ok).toBe(true);
      if (wipMinor.ok) {
        expect(wipMinor.value.version).toBe('A.2');
        expect(wipMinor.value.requiresActiveEcn).toBe(false);
        expect(wipMinor.value.supersedeWipFileId).toBe('VLT-A1');
      }

      // 2. 已发布 + minor -> 409 RELEASED_REQUIRES_MAJOR_REV
      const releasedMinorBlocked = evaluateVaultRevisionGuard({
        docMasterId: 'DOC-201-010-HSG',
        providedSapCode: 'DEMO-X1-010',
        canonicalSapCode: 'DEMO-X1-010',
        latestFileId: 'VLT-A2',
        latestVersion: 'A.2',
        latestMajorRev: 'A',
        latestMinorIter: 2,
        latestLifecycle: '已发布',
        revAction: 'minor',
        nextMajorRev: 'B',
      });
      expect(releasedMinorBlocked.ok).toBe(false);
      if (!releasedMinorBlocked.ok) {
        expect(releasedMinorBlocked.error.status).toBe(409);
        expect(releasedMinorBlocked.error.code).toBe('RELEASED_REQUIRES_MAJOR_REV');
      }

      // 3. 已发布 + major -> B.1 requiring active ECN, without superseding active A.2 yet
      const releasedMajor = evaluateVaultRevisionGuard({
        docMasterId: 'DOC-201-010-HSG',
        providedSapCode: 'DEMO-X1-010',
        canonicalSapCode: 'DEMO-X1-010',
        latestFileId: 'VLT-A2',
        latestVersion: 'A.2',
        latestMajorRev: 'A',
        latestMinorIter: 2,
        latestLifecycle: '已发布',
        revAction: 'major',
        requestedEcnNo: 'ECN-2026-042',
        nextMajorRev: 'B',
      });
      expect(releasedMajor.ok).toBe(true);
      if (releasedMajor.ok) {
        expect(releasedMajor.value.version).toBe('B.1');
        expect(releasedMajor.value.requiresActiveEcn).toBe(true);
        expect(releasedMajor.value.supersedeWipFileId).toBeNull();
      }

      // 4. 发布中 -> 409 REVISION_RELEASE_IN_PROGRESS
      const inProgressBlocked = evaluateVaultRevisionGuard({
        docMasterId: 'DOC-201-010-HSG',
        providedSapCode: 'DEMO-X1-010',
        canonicalSapCode: 'DEMO-X1-010',
        latestFileId: 'VLT-A2',
        latestVersion: 'A.2',
        latestMajorRev: 'A',
        latestMinorIter: 2,
        latestLifecycle: '发布中',
        revAction: 'minor',
        nextMajorRev: 'B',
      });
      expect(inProgressBlocked.ok).toBe(false);
      if (!inProgressBlocked.ok) {
        expect(inProgressBlocked.error.status).toBe(409);
        expect(inProgressBlocked.error.code).toBe('REVISION_RELEASE_IN_PROGRESS');
      }

      // 5. Spoofed sapCode -> 409 DOC_MASTER_SAP_MISMATCH
      const spoofedSap = evaluateVaultRevisionGuard({
        docMasterId: 'DOC-201-010-HSG',
        providedSapCode: '999-FAKE-001',
        canonicalSapCode: 'DEMO-X1-010',
        latestFileId: 'VLT-A2',
        latestVersion: 'A.2',
        latestMajorRev: 'A',
        latestMinorIter: 2,
        latestLifecycle: '已发布',
        revAction: 'major',
        nextMajorRev: 'B',
      });
      expect(spoofedSap.ok).toBe(false);
      if (!spoofedSap.ok) {
        expect(spoofedSap.error.status).toBe(409);
        expect(spoofedSap.error.code).toBe('DOC_MASTER_SAP_MISMATCH');
      }
    });

    it('blocks WIP/发布中/已作废 files from supplier release packages with 422', () => {
      const okPkg = evaluateReleasePackageFiles(
        [
          { fileId: 'F-1', fileName: 'housing.pdf', lifecycle: '已发布' },
          { fileId: 'F-2', fileName: 'housing.step', lifecycle: '已发布' },
        ],
        'create',
      );
      expect(okPkg.ok).toBe(true);

      const wipBlocked = evaluateReleasePackageFiles(
        [
          { fileId: 'F-1', fileName: 'housing.pdf', lifecycle: '已发布' },
          { fileId: 'F-2', fileName: 'draft.step', lifecycle: 'WIP' },
        ],
        'create',
      );
      expect(wipBlocked.ok).toBe(false);
      if (!wipBlocked.ok) {
        expect(wipBlocked.error.status).toBe(422);
        expect(wipBlocked.error.code).toBe('UNRELEASED_FILE_FORBIDDEN');
      }

      const obsoleteDownloadBlocked = evaluateReleasePackageFiles(
        [{ fileId: 'F-1', fileName: 'old.pdf', lifecycle: '已作废' }],
        'download',
      );
      expect(obsoleteDownloadBlocked.ok).toBe(false);
      if (!obsoleteDownloadBlocked.ok) {
        expect(obsoleteDownloadBlocked.error.status).toBe(422);
        expect(obsoleteDownloadBlocked.error.code).toBe('PACKAGE_CONTAINS_OBSOLETE_FILE');
      }
    });
  });

  // ==================== 4. Part Request Approval State Machine ====================
  describe('Part Request Approval State Machine', () => {
    const allStatuses: PlmPartRequestStatus[] = ['draft', 'review', 'approved', 'rejected'];
    const allDecisions: PartRequestReviewAction[] = ['approve', 'reject'];

    it('exhaustively validates all Part Request statuses and decisions', () => {
      for (const status of allStatuses) {
        for (const decision of allDecisions) {
          const expected = PART_REQUEST_TRANSITION_TABLE[status]?.[decision];
          const res = evaluatePartRequestReview({
            requestNo: 'PRQ-2026-009',
            currentStatus: status,
            decision,
            applicantUserId: ACTOR_INITIATOR.userId,
            actor: ACTOR_REVIEWER,
          });
          if (expected) {
            expect(res.ok).toBe(true);
            if (res.ok) {
              expect(res.value.nextStatus).toBe(expected);
            }
          } else {
            expect(res.ok).toBe(false);
            if (!res.ok) {
              expect(res.error.status).toBe(422);
              expect(res.error.code).toBe('INVALID_PART_REQUEST_STATE');
            }
          }
        }
      }
    });

    it('blocks applicant self-approval with 403 SOD_VIOLATION while allowing self-reject', () => {
      const selfApprove = evaluatePartRequestReview({
        requestNo: 'PRQ-2026-010',
        currentStatus: 'review',
        decision: 'approve',
        applicantUserId: ACTOR_INITIATOR.userId,
        actor: ACTOR_INITIATOR,
      });
      expect(selfApprove.ok).toBe(false);
      if (!selfApprove.ok) {
        expect(selfApprove.error.status).toBe(403);
        expect(selfApprove.error.code).toBe('SOD_VIOLATION');
      }

      const selfReject = evaluatePartRequestReview({
        requestNo: 'PRQ-2026-010',
        currentStatus: 'review',
        decision: 'reject',
        applicantUserId: ACTOR_INITIATOR.userId,
        actor: ACTOR_INITIATOR,
      });
      expect(selfReject.ok).toBe(true);
      if (selfReject.ok) {
        expect(selfReject.value.nextStatus).toBe('rejected');
      }
    });
  });

  // ==================== 5. CAD Lock Concurrency State Machine ====================
  describe('CAD Lock Concurrency State Machine', () => {
    it('enforces checkout/checkin transitions and 409 lock conflicts by userId', () => {
      expect(CAD_LOCK_TRANSITION_TABLE.controlled.checkout).toBe('checked_out');
      expect(CAD_LOCK_TRANSITION_TABLE.checked_out.checkin).toBe('controlled');

      // Controlled -> checkout succeeds
      const co = evaluateCadLockTransition({
        fileName: 'housing.SLDPRT',
        currentState: 'controlled',
        action: 'checkout',
        actor: ACTOR_INITIATOR,
      });
      expect(co.ok).toBe(true);
      if (co.ok) {
        expect(co.value.nextState).toBe('checked_out');
        expect(co.value.isSameOwnerRefresh).toBe(false);
      }

      // Same owner re-checkout refreshes lock
      const sameOwnerRefresh = evaluateCadLockTransition({
        fileName: 'housing.SLDPRT',
        currentState: 'checked_out',
        action: 'checkout',
        lockedByUserId: ACTOR_INITIATOR.userId,
        lockedByName: ACTOR_INITIATOR.name,
        actor: ACTOR_INITIATOR,
      });
      expect(sameOwnerRefresh.ok).toBe(true);
      if (sameOwnerRefresh.ok) {
        expect(sameOwnerRefresh.value.isSameOwnerRefresh).toBe(true);
      }

      // Different userId WITH IDENTICAL NAME -> 409 CAD_LOCK_CONFLICT on both checkout & checkin
      const conflictCo = evaluateCadLockTransition({
        fileName: 'housing.SLDPRT',
        currentState: 'checked_out',
        action: 'checkout',
        lockedByUserId: ACTOR_INITIATOR.userId,
        lockedByName: ACTOR_INITIATOR.name,
        actor: ACTOR_SAME_NAME_OTHER_ID,
      });
      expect(conflictCo.ok).toBe(false);
      if (!conflictCo.ok) {
        expect(conflictCo.error.status).toBe(409);
        expect(conflictCo.error.code).toBe('CAD_LOCK_CONFLICT');
      }

      const conflictCi = evaluateCadLockTransition({
        fileName: 'housing.SLDPRT',
        currentState: 'checked_out',
        action: 'checkin',
        lockedByUserId: ACTOR_INITIATOR.userId,
        lockedByName: ACTOR_INITIATOR.name,
        actor: ACTOR_SAME_NAME_OTHER_ID,
      });
      expect(conflictCi.ok).toBe(false);
      if (!conflictCi.ok) {
        expect(conflictCi.error.status).toBe(409);
        expect(conflictCi.error.code).toBe('CAD_LOCK_CONFLICT');
      }

      // Checkin on controlled file -> 409 CAD_NOT_CHECKED_OUT
      const notCheckedOut = evaluateCadLockTransition({
        fileName: 'housing.SLDPRT',
        currentState: 'controlled',
        action: 'checkin',
        actor: ACTOR_INITIATOR,
      });
      expect(notCheckedOut.ok).toBe(false);
      if (!notCheckedOut.ok) {
        expect(notCheckedOut.error.status).toBe(409);
        expect(notCheckedOut.error.code).toBe('CAD_NOT_CHECKED_OUT');
      }
    });

    it('supports legacy name-fallback SoD only when matchNameWhenNoUserId is true and initiatorUserId is missing', () => {
      const legacySameName = evaluateSeparationOfDuties({
        initiatorUserId: null,
        initiatorName: '研发工程师',
        matchNameWhenNoUserId: true,
        actor: ACTOR_INITIATOR,
        entityLabel: 'AVL 准入审批',
      });
      expect(legacySameName.ok).toBe(false);
      if (!legacySameName.ok) {
        expect(legacySameName.error.status).toBe(403);
        expect(legacySameName.error.code).toBe('SOD_VIOLATION');
      }
    });
  });

  // ==================== 6. Runtime Org-Config Seam ====================
  describe('Runtime Org-Config Loader Seam', () => {
    it('falls back cleanly to existing defaults when no env or config file is set', () => {
      const cfg = loadOrgConfig({});
      expect(cfg.brandName).toBe(DEFAULT_ORG_CONFIG.brandName);
      expect(cfg.brandDisplayName).toBe(DEFAULT_ORG_CONFIG.brandDisplayName);
      expect(cfg.defaultHostUrl).toBe(DEFAULT_ORG_CONFIG.defaultHostUrl);
      expect(cfg.sapMaterialTypeLabels['FERT']).toBe(DEFAULT_ORG_CONFIG.sapMaterialTypeLabels['FERT']);
      expect(cfg.demoSeedMeta.enableDemoSeed).toBe(true);
    });

    it('loads JSON overlay from RD_WORKBENCH_ORG_CONFIG and applies env override precedence', () => {
      const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'rd-org-cfg-'));
      tempDirs.push(tmpDir);
      const cfgPath = path.join(tmpDir, 'org.json');
      writeFileSync(
        cfgPath,
        JSON.stringify({
          brandName: 'ACME-RD',
          brandDisplayName: '示例精密仪器',
          brandWatermarkSuffix: '示例受控严禁外传',
          defaultHostUrl: 'https://rd.example.com/',
          sapMaterialTypeLabels: {
            'FERT': '定制成品',
            '9999': '实验物料',
          },
          demoSeedMeta: {
            companyName: '示例精密仪器',
            enableDemoSeed: false,
          },
        }),
        'utf8',
      );

      const fromFile = getOrgConfig({ RD_WORKBENCH_ORG_CONFIG: cfgPath });
      expect(fromFile.brandName).toBe('ACME-RD');
      expect(fromFile.defaultHostUrl).toBe('https://rd.example.com');
      expect(fromFile.sapMaterialTypeLabels['FERT']).toBe('定制成品');
      expect(fromFile.sapMaterialTypeLabels['9999']).toBe('实验物料');
      // Non-overridden defaults stay intact
      expect(fromFile.sapMaterialTypeLabels['ROH']).toBe(
        DEFAULT_ORG_CONFIG.sapMaterialTypeLabels['ROH'],
      );
      expect(fromFile.demoSeedMeta.enableDemoSeed).toBe(false);

      // Env overrides take precedence over JSON file
      const fromEnvOverride = loadOrgConfig({
        RD_WORKBENCH_ORG_CONFIG: cfgPath,
        RD_WORKBENCH_BRAND_NAME: 'OVERRIDE-ORG',
        RD_WORKBENCH_SAP_MATERIAL_TYPE_LABELS: JSON.stringify({ 'FERT': '环境变量成品' }),
      });
      expect(fromEnvOverride.brandName).toBe('OVERRIDE-ORG');
      expect(fromEnvOverride.brandDisplayName).toBe('示例精密仪器');
      expect(fromEnvOverride.sapMaterialTypeLabels['FERT']).toBe('环境变量成品');
    });

    it('gracefully falls back when RD_WORKBENCH_ORG_CONFIG points to a non-existent file and rejects malformed JSON', () => {
      const missing = loadOrgConfig({
        RD_WORKBENCH_ORG_CONFIG: '/tmp/non-existent-org-config-12345.json',
      });
      expect(missing.brandName).toBe(DEFAULT_ORG_CONFIG.brandName);

      const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'rd-org-cfg-bad-'));
      tempDirs.push(tmpDir);
      const badPath = path.join(tmpDir, 'bad.json');
      writeFileSync(badPath, '{not valid json', 'utf8');

      expect(() => loadOrgConfig({ RD_WORKBENCH_ORG_CONFIG: badPath })).toThrow(OrgConfigError);
    });
  });
});
