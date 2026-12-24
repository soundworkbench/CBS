import { withHistory } from '../ipd-ops/work-item-history';
import type { Database } from '@nocobase/database';
import {
  UnifiedDefectSyncSchema,
  type DefectBridgeLinkRecord,
  type DefectBridgePersistedStatus,
  type UnifiedDefectStatusAudit,
  type UnifiedDefectSyncResponse,
} from '../../shared/defect-feishu/index';
import {
  IPD_ISSUE_ALLOWED_TRANSITIONS,
  IPD_ISSUE_STATUS_LABELS,
  type IpdIssueStatus,
} from '../../shared/ipd-ops/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  DefectFeishuError,
  assertNoPiiText,
  buildRowLockOpts,
  buildTxOpts,
  isUniqueConstraintError,
  nextSeqNumber,
  runInDefectFeishuTx,
  sanitizeActorDisplayName,
  toPlain,
} from './errors';
import {
  buildMergedRecord,
  findBridgeForSide,
  generateUnifiedCode,
  getBridgeCollection,
  getIpdIssuesCollection,
  getPlmDefectsCollection,
  ipdStatusToUnified,
  mapBridgeRow,
  normalizeSeverity,
  pickHigherSeverity,
  plmStatusToUnified,
  toPlmSeverity,
  unifiedToIpdStatus,
  unifiedToPlmStatus,
} from './unified-defect-mappers';
import { listUnifiedDefects } from './unified-defect-query';

export {
  ipdStatusToUnified,
  listUnifiedDefects,
  mapBridgeRow,
  normalizeSeverity,
  plmStatusToUnified,
  toPlmSeverity,
  unifiedToIpdStatus,
  unifiedToPlmStatus,
};

function assertValidIpdTransition(fromRaw: unknown, to: IpdIssueStatus): void {
  const from = (String(fromRaw ?? 'open').trim() || 'open') as IpdIssueStatus;
  if (from === to) return;
  const allowed = IPD_ISSUE_ALLOWED_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new DefectFeishuError(
      'INVALID_ISSUE_TRANSITION',
      400,
      `问题状态不允许从「${IPD_ISSUE_STATUS_LABELS[from] ?? from}」直接流转至「${IPD_ISSUE_STATUS_LABELS[to] ?? to}」`,
      { from, to, allowed },
    );
  }
}

function assertCasAffected(updateRes: unknown, entityLabel: string): void {
  const affected = Array.isArray(updateRes) ? Number(updateRes[0] ?? 0) : Number(updateRes ?? 0);
  if (affected !== 1) {
    throw new DefectFeishuError(
      'VERSION_CONFLICT',
      409,
      `${entityLabel} 发生并发更新冲突，请刷新后重试`,
      { entityLabel },
    );
  }
}

export async function syncUnifiedDefect(
  db: Database,
  rawInput: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<UnifiedDefectSyncResponse> {
  const parsed = UnifiedDefectSyncSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DefectFeishuError(
      'INVALID_DEFECT_SYNC_INPUT',
      400,
      `统一缺陷同步参数校验失败：${parsed.error.issues[0]?.message ?? '参数无效'}`,
      { issues: parsed.error.issues.slice(0, 8) },
    );
  }
  const input = parsed.data;
  const safeActorName = sanitizeActorDisplayName(actor.name);

  // P1-3: Zero-PII enforcement on all free-text fields
  if ('capaAction' in input && input.capaAction) {
    assertNoPiiText(input.capaAction, 'CAPA 措施');
  }
  if ('rootCause' in input && input.rootCause) {
    assertNoPiiText(input.rootCause, '根因分析');
  }
  if ('comment' in input && input.comment) {
    assertNoPiiText(input.comment, '流转备注');
  }

  const ipdCol = getIpdIssuesCollection(db);
  const plmCol = getPlmDefectsCollection(db);
  const bridgeCol = getBridgeCollection(db);
  if (!bridgeCol) {
    throw new DefectFeishuError('BRIDGE_COLLECTION_MISSING', 500, 'rd_defect_bridge_links 桥接表尚未注册');
  }

  const now = new Date(nowMs);
  const nowIso = now.toISOString();
  const year = nowIso.slice(0, 4);

  // P1-3: Unified sequence lock for code-allocating ops; unified sync lock so bridged ipd/plm IDs serialize together
  const isSeqAllocOp =
    input.operation === 'upgrade_to_plm_dvt' ||
    input.operation === 'bridge_to_ipd' ||
    input.operation === 'link_existing';
  const lockKey = isSeqAllocOp ? 'defect-feishu:seq' : 'defect-feishu:sync';

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await runInDefectFeishuTx(db, lockKey, async (tx) => {
        const lockOpts = buildRowLockOpts(tx);
        const txOpts = buildTxOpts(tx);

        if (input.operation === 'upgrade_to_plm_dvt') {
          if (!ipdCol || !plmCol) {
            throw new DefectFeishuError('DEFECT_TABLES_MISSING', 500, '缺少 IPD 或 PLM 缺陷数据表');
          }
          const ipdRow = await ipdCol.model.findOne({ where: { id: input.ipdIssueId }, ...lockOpts });
          if (!ipdRow) {
            throw new DefectFeishuError('IPD_ISSUE_NOT_FOUND', 404, `未找到 IPD 问题 #${input.ipdIssueId}`);
          }
          const ipd = toPlain(ipdRow);
          const existingBridge = await findBridgeForSide(db, { ipdIssueId: input.ipdIssueId }, tx);
          if (existingBridge && existingBridge.plm_defect_id != null) {
            const plmRow = await plmCol.model.findOne({
              where: { id: Number(existingBridge.plm_defect_id) },
              ...txOpts,
            });
            const bridgeRec = mapBridgeRow(existingBridge);
            return {
              ok: true,
              operation: input.operation,
              alreadyBridged: true,
              bridge: bridgeRec,
              defect: buildMergedRecord(bridgeRec, ipd, plmRow ? toPlain(plmRow) : null),
            };
          }

          const existingPlm = (
            await plmCol.model.findAll({ attributes: ['issue_no'], order: [['id', 'DESC']], ...txOpts })
          ).map(toPlain);
          const qisSeq = nextSeqNumber(existingPlm.map((r) => String(r.issue_no ?? '')), /^QIS-\d{4}-(\d+)$/);
          const issueNo = `QIS-${year}-${String(qisSeq).padStart(3, '0')}`;
          const plmStatus = unifiedToPlmStatus(ipdStatusToUnified(ipd.status));
          const createdPlm = toPlain(
            await plmCol.model.create(
              {
                issue_no: issueNo,
                title: String(ipd.title ?? ''),
                project_work_item_id: String(ipd.project_id ?? ''),
                material: input.material?.trim() || String(ipd.product_code ?? '').trim() || 'PENDING-MAT',
                stage: input.stage ?? 'DVT',
                severity: toPlmSeverity(normalizeSeverity(ipd.severity)),
                status: plmStatus,
                root_cause: String(ipd.root_cause ?? ''),
                capa_action: input.capaAction?.trim() || '',
                linked_ecr_no: ipd.linked_ecr_no ?? null,
                linked_ecn_no: null,
                resolved_rev: null,
                owner_name: sanitizeActorDisplayName(ipd.owner_name, safeActorName),
                reported_by_user_id: actor.userId,
                closed_at: plmStatus === 'closed' ? now : null,
                created_at: now,
              },
              txOpts,
            ),
          );

          let bridgeRec: DefectBridgeLinkRecord;
          if (existingBridge) {
            await bridgeCol.model.update(
              { plm_defect_id: Number(createdPlm.id), sync_status: 'synced', last_synced_at: now, updated_at: now },
              { where: { id: existingBridge.id }, ...txOpts },
            );
            bridgeRec = mapBridgeRow({
              ...existingBridge,
              plm_defect_id: Number(createdPlm.id),
              sync_status: 'synced',
              last_synced_at: now,
              updated_at: now,
            });
          } else {
            const unifiedCode = await generateUnifiedCode(db, nowMs, tx);
            bridgeRec = mapBridgeRow(
              toPlain(
                await bridgeCol.model.create(
                  {
                    ipd_issue_id: Number(ipd.id),
                    plm_defect_id: Number(createdPlm.id),
                    unified_code: unifiedCode,
                    source_origin: 'ipd',
                    sync_status: 'synced',
                    last_synced_at: now,
                    created_at: now,
                    updated_at: now,
                  },
                  txOpts,
                ),
              ),
            );
          }
          return {
            ok: true,
            operation: input.operation,
            alreadyBridged: false,
            bridge: bridgeRec,
            defect: buildMergedRecord(bridgeRec, ipd, createdPlm),
          };
        }

        if (input.operation === 'bridge_to_ipd') {
          if (!ipdCol || !plmCol) {
            throw new DefectFeishuError('DEFECT_TABLES_MISSING', 500, '缺少 IPD 或 PLM 缺陷数据表');
          }
          const plmRow = await plmCol.model.findOne({ where: { id: input.plmDefectId }, ...lockOpts });
          if (!plmRow) {
            throw new DefectFeishuError('PLM_DEFECT_NOT_FOUND', 404, `未找到 PLM 缺陷 #${input.plmDefectId}`);
          }
          const plm = toPlain(plmRow);
          const existingBridge = await findBridgeForSide(db, { plmDefectId: input.plmDefectId }, tx);
          if (existingBridge && existingBridge.ipd_issue_id != null) {
            const ipdRow = await ipdCol.model.findOne({
              where: { id: Number(existingBridge.ipd_issue_id) },
              ...txOpts,
            });
            const bridgeRec = mapBridgeRow(existingBridge);
            return {
              ok: true,
              operation: input.operation,
              alreadyBridged: true,
              bridge: bridgeRec,
              defect: buildMergedRecord(bridgeRec, ipdRow ? toPlain(ipdRow) : null, plm),
            };
          }

          const existingIpd = (
            await ipdCol.model.findAll({ attributes: ['issue_code'], order: [['id', 'DESC']], ...txOpts })
          ).map(toPlain);
          const issSeq = nextSeqNumber(existingIpd.map((r) => String(r.issue_code ?? '')), /^ISS-\d{4}-(\d+)$/);
          const createdIpd = toPlain(
            await ipdCol.model.create(
              withHistory(null, {
                issue_code: `ISS-${year}-${String(issSeq).padStart(3, '0')}`,
                source_type: input.sourceType ?? 'hardware_dvt',
                severity: normalizeSeverity(plm.severity),
                project_id: input.projectId?.trim() || String(plm.project_work_item_id ?? '') || 'UNASSIGNED',
                product_code: String(plm.material ?? ''),
                title: String(plm.title ?? ''),
                repro_steps: String(plm.capa_action ?? ''),
                root_cause: String(plm.root_cause ?? ''),
                status: unifiedToIpdStatus(plmStatusToUnified(plm.status)),
                owner_name: sanitizeActorDisplayName(plm.owner_name, safeActorName),
                linked_ecr_no: plm.linked_ecr_no ?? null,
                lock_version: 1,
              }, actor, nowMs),
              txOpts,
            ),
          );
          const unifiedCode = await generateUnifiedCode(db, nowMs, tx);
          const bridgeRec = mapBridgeRow(
            toPlain(
              await bridgeCol.model.create(
                {
                  ipd_issue_id: Number(createdIpd.id),
                  plm_defect_id: Number(plm.id),
                  unified_code: unifiedCode,
                  source_origin: 'plm_dvt',
                  sync_status: 'synced',
                  last_synced_at: now,
                  created_at: now,
                  updated_at: now,
                },
                txOpts,
              ),
            ),
          );
          return {
            ok: true,
            operation: input.operation,
            alreadyBridged: false,
            bridge: bridgeRec,
            defect: buildMergedRecord(bridgeRec, createdIpd, plm),
          };
        }

        if (input.operation === 'link_existing') {
          if (!ipdCol || !plmCol) {
            throw new DefectFeishuError('DEFECT_TABLES_MISSING', 500, '缺少 IPD 或 PLM 缺陷数据表');
          }
          const [ipdRow, plmRow] = await Promise.all([
            ipdCol.model.findOne({ where: { id: input.ipdIssueId }, ...lockOpts }),
            plmCol.model.findOne({ where: { id: input.plmDefectId }, ...lockOpts }),
          ]);
          if (!ipdRow) throw new DefectFeishuError('IPD_ISSUE_NOT_FOUND', 404, `未找到 IPD 问题 #${input.ipdIssueId}`);
          if (!plmRow) throw new DefectFeishuError('PLM_DEFECT_NOT_FOUND', 404, `未找到 PLM 缺陷 #${input.plmDefectId}`);
          const ipd = toPlain(ipdRow);
          const plm = toPlain(plmRow);
          const [byIpd, byPlm] = await Promise.all([
            bridgeCol.model.findOne({ where: { ipd_issue_id: input.ipdIssueId }, ...lockOpts }),
            bridgeCol.model.findOne({ where: { plm_defect_id: input.plmDefectId }, ...lockOpts }),
          ]);
          const pIpd = byIpd ? toPlain(byIpd) : null;
          const pPlm = byPlm ? toPlain(byPlm) : null;
          if (pIpd && pPlm && Number(pIpd.id) === Number(pPlm.id)) {
            const bridgeRec = mapBridgeRow(pIpd);
            return {
              ok: true,
              operation: input.operation,
              alreadyBridged: true,
              bridge: bridgeRec,
              defect: buildMergedRecord(bridgeRec, ipd, plm),
            };
          }
          if (pIpd || pPlm) {
            throw new DefectFeishuError('BRIDGE_LINK_CONFLICT', 409, '目标 IPD 问题或 PLM 缺陷已存在其他双表桥接关系');
          }
          const syncStatus: DefectBridgePersistedStatus =
            ipdStatusToUnified(ipd.status) === plmStatusToUnified(plm.status) ? 'synced' : 'conflict';
          const unifiedCode = await generateUnifiedCode(db, nowMs, tx);
          const bridgeRec = mapBridgeRow(
            toPlain(
              await bridgeCol.model.create(
                {
                  ipd_issue_id: input.ipdIssueId,
                  plm_defect_id: input.plmDefectId,
                  unified_code: unifiedCode,
                  source_origin: 'ipd',
                  sync_status: syncStatus,
                  last_synced_at: now,
                  created_at: now,
                  updated_at: now,
                },
                txOpts,
              ),
            ),
          );
          return {
            ok: true,
            operation: input.operation,
            alreadyBridged: false,
            bridge: bridgeRec,
            defect: buildMergedRecord(bridgeRec, ipd, plm),
          };
        }

        if (input.ipdIssueId == null && input.plmDefectId == null) {
          throw new DefectFeishuError('MISSING_DEFECT_TARGET', 400, '必须提供 ipdIssueId 或 plmDefectId');
        }
        const existingBridge = await findBridgeForSide(
          db,
          { ipdIssueId: input.ipdIssueId, plmDefectId: input.plmDefectId },
          tx,
        );
        const resolvedIpdId =
          input.ipdIssueId ??
          (existingBridge?.ipd_issue_id != null ? Number(existingBridge.ipd_issue_id) : null);
        const resolvedPlmId =
          input.plmDefectId ??
          (existingBridge?.plm_defect_id != null ? Number(existingBridge.plm_defect_id) : null);

        let ipd =
          resolvedIpdId != null && ipdCol
            ? await ipdCol.model.findOne({ where: { id: resolvedIpdId }, ...lockOpts }).then((r) => (r ? toPlain(r) : null))
            : null;
        let plm =
          resolvedPlmId != null && plmCol
            ? await plmCol.model.findOne({ where: { id: resolvedPlmId }, ...lockOpts }).then((r) => (r ? toPlain(r) : null))
            : null;
        if (!ipd && !plm) {
          throw new DefectFeishuError('DEFECT_NOT_FOUND', 404, '未找到指定的 IPD 问题或 PLM 缺陷记录');
        }

        if (ipd?.source_type === 'customer_complaint') {
          throw new DefectFeishuError('COMPLAINT_REQUIRED', 409, '请在客诉 8D 详情中修改');
        }
        const beforeIpdStatus = ipd ? String(ipd.status) : null;
        const beforePlmStatus = plm ? String(plm.status) : null;
        let auditComment: string | null = null;

        if (input.operation === 'link_ecr') {
          const ecrCol = db.getCollection('rd_plm_ecrs');
          if (ecrCol) {
            const ecrRow = await ecrCol.model.findOne({ where: { ecr_no: input.ecrNo }, ...txOpts });
            if (!ecrRow) throw new DefectFeishuError('ECR_NOT_FOUND', 404, `工程变更申请 ${input.ecrNo} 不存在`);
          }
          if (ipd && ipdCol) {
            const curLock = Number(ipd.lock_version ?? 1);
            const nextIpd =
              ipd.status === 'open' || ipd.status === 'triaged' ? 'fixing' : String(ipd.status);
            const upd = await ipdCol.model.update(
              withHistory(ipd, { linked_ecr_no: input.ecrNo, status: nextIpd, lock_version: curLock + 1 }, actor, nowMs),
              { where: { id: ipd.id, lock_version: curLock }, ...txOpts },
            );
            assertCasAffected(upd, `IPD 问题 #${ipd.id}`);
            ipd = { ...ipd, linked_ecr_no: input.ecrNo, status: nextIpd, lock_version: curLock + 1 };
          }
          if (plm && plmCol) {
            const nextPlm =
              plm.status === 'open' || plm.status === 'analyzing' ? 'capa_pending' : String(plm.status);
            await plmCol.model.update(
              { linked_ecr_no: input.ecrNo, status: nextPlm },
              { where: { id: plm.id }, ...txOpts },
            );
            plm = { ...plm, linked_ecr_no: input.ecrNo, status: nextPlm };
          }
          auditComment = `关联 ECR ${input.ecrNo}`;
        } else {
          const effSev =
            ipd && plm
              ? pickHigherSeverity(normalizeSeverity(ipd.severity), normalizeSeverity(plm.severity))
              : normalizeSeverity(ipd?.severity ?? plm?.severity);
          const mergedRootCause =
            input.rootCause?.trim() || String(plm?.root_cause || ipd?.root_cause || '').trim();
          if (input.targetStatus === 'closed' && (effSev === 'S0' || effSev === 'S1') && !mergedRootCause) {
            throw new DefectFeishuError(
              'ROOT_CAUSE_REQUIRED',
              400,
              `关闭 ${effSev} 高危缺陷前必须填写根因分析（Root Cause）`,
              { severity: effSev },
            );
          }

          const nextIpd = unifiedToIpdStatus(input.targetStatus);
          const nextPlm = unifiedToPlmStatus(input.targetStatus);

          // P1-3: Enforce IPD_ISSUE_ALLOWED_TRANSITIONS state machine & optimistic lock CAS
          if (ipd) {
            assertValidIpdTransition(ipd.status, nextIpd);
          } else if (plm) {
            assertValidIpdTransition(unifiedToIpdStatus(plmStatusToUnified(plm.status)), nextIpd);
          }

          if (ipd && ipdCol) {
            const curLock = Number(ipd.lock_version ?? 1);
            const updates = {
              status: nextIpd,
              root_cause: mergedRootCause || String(ipd.root_cause ?? ''),
              lock_version: curLock + 1,
            };
            const upd = await ipdCol.model.update(withHistory(ipd, updates, actor, nowMs), {
              where: { id: ipd.id, lock_version: curLock },
              ...txOpts,
            });
            assertCasAffected(upd, `IPD 问题 #${ipd.id}`);
            ipd = { ...ipd, ...updates };
          }
          if (plm && plmCol) {
            const updates = {
              status: nextPlm,
              root_cause: mergedRootCause || String(plm.root_cause ?? ''),
              capa_action: input.capaAction?.trim() || String(plm.capa_action ?? ''),
              closed_at: nextPlm === 'closed' ? plm.closed_at ?? now : null,
            };
            await plmCol.model.update(updates, { where: { id: plm.id }, ...txOpts });
            plm = { ...plm, ...updates };
          }
          auditComment = input.comment?.trim() || null;
        }

        let bridgeRec: DefectBridgeLinkRecord | null = null;
        if (existingBridge) {
          await bridgeCol.model.update(
            { sync_status: 'synced', last_synced_at: now, updated_at: now },
            { where: { id: existingBridge.id }, ...txOpts },
          );
          bridgeRec = mapBridgeRow({
            ...existingBridge,
            sync_status: 'synced',
            last_synced_at: now,
            updated_at: now,
          });
        }

        const audit: UnifiedDefectStatusAudit = {
          beforeIpdStatus,
          afterIpdStatus: ipd ? String(ipd.status) : null,
          beforePlmStatus,
          afterPlmStatus: plm ? String(plm.status) : null,
          actorUserId: actor.userId,
          actorName: safeActorName,
          syncedAt: nowIso,
          comment: auditComment,
        };
        return {
          ok: true,
          operation: input.operation,
          bridge: bridgeRec,
          defect: buildMergedRecord(bridgeRec, ipd, plm),
          audit,
        };
      });
    } catch (err) {
      if (isSeqAllocOp && isUniqueConstraintError(err) && attempt < 2) {
        continue;
      }
      throw err;
    }
  }

  throw new DefectFeishuError('SEQUENCE_CONFLICT', 409, '统一缺陷编号分配冲突，请重试');
}
