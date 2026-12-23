import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  QMS_FREEZE_STATUSES, QMS_FREEZE_TARGETS, QMS_PLM_SYNC_STATUSES, type QmsSupplierFreeze,
} from '../../shared/supplierQuality';
import { QmsAccessError, type TrustedQmsActor } from '../access-control';
import { execSql, withQmsTransaction } from '../db';
import { insertTimestamps } from '../timestamps';
import type { PlmBridge } from '../plm-bridge';
import { syncSupplierRisk } from '../plm-bridge/supplierRisk';
import { issueDecisionProof } from './decisionProof';
import { audit, checkVersion, code, invalid, listRecords, parse, positiveId, record, text, type Params } from './inspectionDb';
import { getSupplierScorecard } from './supplierScorecards';

const table = 'qms_supplier_freezes';
const targetRiskLevel = z.enum(QMS_FREEZE_TARGETS);
const request = z.object({
  scorecardId: positiveId.nullish(), supplierCode: code(80).optional(),
  supplierName: text(200).pipe(z.string().min(1)).optional(), partSapCode: code(80).nullish(),
  targetRiskLevel, freezePreferred: z.boolean().optional(), reason: text(2000).pipe(z.string().min(1)),
});

type FreezeRow = QmsSupplierFreeze & { requesterKey: string };
function publicFreeze({ requesterKey, ...item }: FreezeRow): QmsSupplierFreeze {
  return item;
}

export async function listSupplierFreezes(db: Database, query: Params) {
  const result = await listRecords<FreezeRow>(db, table, query, {
    scorecardId: positiveId, supplierCode: code(80), supplierName: code(200), partSapCode: code(80),
    status: z.enum(QMS_FREEZE_STATUSES), targetRiskLevel, plmSyncStatus: z.enum(QMS_PLM_SYNC_STATUSES),
  });
  return { ...result, items: result.items.map(publicFreeze) };
}

export async function createSupplierFreeze(db: Database, actor: TrustedQmsActor, raw: Params) {
  const input = parse(request, raw);
  return withQmsTransaction(db, async tx => {
    const card = input.scorecardId ? await getSupplierScorecard(db, { id: input.scorecardId }, tx) : undefined;
    const supplierName = input.supplierName ?? card?.supplierName;
    const supplierCode = input.supplierCode ?? card?.supplierCode;
    if (!supplierCode || !supplierName) invalid('请提供供应商编码和名称');
    if (card && (card.snapshotJson.supplierCodeConflict || card.supplierName !== supplierName ||
        (card.supplierCode && card.supplierCode !== supplierCode))) invalid('供应商与绩效卡不一致');
    const timestamps = await insertTimestamps(db, 'qms_supplier_freezes', tx);
    const [row] = await execSql(db, `WITH next AS (
        SELECT nextval(pg_get_serial_sequence('qms_supplier_freezes','id')) AS seq
      )
      INSERT INTO qms_supplier_freezes
        (id,freeze_code,scorecard_id,supplier_code,supplier_name,part_sap_code,target_risk_level,freeze_preferred,
         reason,status,requested_by,requester_key,plm_sync_status${timestamps.columns})
      SELECT seq,'SFR-' || to_char(now() AT TIME ZONE 'UTC','YYYY') || '-' || lpad(seq::text,greatest(4,length(seq::text)),'0'),
        $1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,'pending'${timestamps.values} FROM next RETURNING *`,
    [input.scorecardId ?? null, supplierCode, supplierName, input.partSapCode ?? null, input.targetRiskLevel,
      input.freezePreferred ?? (input.targetRiskLevel === 'frozen'), input.reason, actor.displayName, actor.userId], tx);
    const item = publicFreeze(record<FreezeRow>(row));
    await audit(db, tx, actor, table, item.freezeCode, '申请供应商风险处置', { ...item });
    return item;
  });
}

export async function decideSupplierFreeze(db: Database, actor: TrustedQmsActor, raw: Params, bridge?: PlmBridge) {
  const id = parse(positiveId, raw.id ?? raw.freezeId);
  const version = parse(positiveId, raw.rowVersion ?? raw.expectedVersion);
  const decision = parse(z.enum(['approved', 'rejected']), raw.decision ?? raw.status);
  const approved = decision === 'approved';
  const item = await withQmsTransaction(db, async tx => {
    const [row] = await execSql(db, 'SELECT * FROM qms_supplier_freezes WHERE id=$1 FOR UPDATE', [id], tx);
    const current = record<FreezeRow>(row);
    checkVersion(current.rowVersion, version);
    if (current.status !== 'pending') throw new QmsAccessError('ALREADY_DECIDED', 409, '申请已裁决');
    if (current.requesterKey === actor.userId) throw new QmsAccessError('FORBIDDEN', 403, '申请人不得审批本人申请');
    const before = publicFreeze(current);
    const card = approved && before.scorecardId
      ? await getSupplierScorecard(db, { id: before.scorecardId }, tx) : undefined;
    // Cards computed before versions were recorded carry none.
    const scored = card?.snapshotJson.configVersion;
    const proof = approved ? await issueDecisionProof(db, tx, actor, {
      decisionType: 'supplier_freeze', subjectType: table, subjectId: id, subjectCode: before.freezeCode,
      trustLevel: 'constitutional_proven', verdict: 'pass', inputSnapshotJson: { ...before },
      checksJson: { decision, separateApprover: true, rowVersion: version },
    }, scored === undefined ? undefined : { 'qms/supplier_scorecard': scored }) : null;
    const [saved] = await execSql(db, `UPDATE qms_supplier_freezes SET status=$2, approved_by=$3, approved_at=$4,
      proof_id=$5, proof_code=$6, plm_sync_status=$7, row_version=row_version+1 WHERE id=$1 RETURNING *`,
    [id, decision, actor.displayName, new Date().toISOString(), proof?.id ?? null, proof?.proofCode ?? null,
      approved ? 'deferred' : 'pending'], tx);
    const after = publicFreeze(record<FreezeRow>(saved));
    await audit(db, tx, actor, table, after.freezeCode, approved ? '批准供应商风险处置' : '驳回供应商风险处置',
      { ...after }, { ...before });
    return after;
  });

  // Commit the approved proof before any remote side effect. A failed delivery stays deferred.
  if (!approved) return item;
  const riskId = await syncSupplierRisk(item, bridge);
  if (!riskId) return item;
  return withQmsTransaction(db, async tx => {
    const [row] = await execSql(db, `UPDATE qms_supplier_freezes SET plm_sync_status='synced',plm_risk_id=$2
      WHERE id=$1 AND row_version=$3 AND status='approved' AND plm_sync_status='deferred' RETURNING *`,
    [id, riskId, item.rowVersion], tx);
    if (!row) throw new QmsAccessError('VERSION_CONFLICT', 409, '申请已更新');
    const synced = publicFreeze(record<FreezeRow>(row));
    await audit(db, tx, actor, table, item.freezeCode, '同步供应商风险', { ...synced }, { ...item });
    if (item.scorecardId) {
      const [card] = await execSql(db, `UPDATE qms_supplier_scorecards SET plm_risk_level=$2,row_version=row_version+1
        WHERE id=$1 AND (supplier_code='' OR supplier_code=$3) RETURNING scorecard_code,row_version`,
      [item.scorecardId, item.targetRiskLevel, item.supplierCode], tx);
      if (card) await audit(db, tx, actor, 'qms_supplier_scorecards', String(card.scorecard_code), '关联供应商风险',
        { plmRiskLevel: item.targetRiskLevel, freezeCode: item.freezeCode, rowVersion: card.row_version });
    }
    return synced;
  });
}
