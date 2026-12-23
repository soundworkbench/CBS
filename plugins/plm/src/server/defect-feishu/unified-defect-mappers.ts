import type { Database } from '@nocobase/database';
import type {
  DefectBridgeLinkRecord,
  DefectBridgePersistedStatus,
  DefectSourceOrigin,
  DefectSyncStatus,
  UnifiedDefectRecord,
  UnifiedDefectSeverity,
  UnifiedDefectStatus,
} from '../../shared/defect-feishu/index';
import {
  buildRowLockOpts,
  buildTxOpts,
  nextSeqNumber,
  toIso,
  toNullableIso,
  toPlain,
} from './errors';

export const SEVERITY_RANK: Readonly<Record<UnifiedDefectSeverity, number>> = {
  S0: 0,
  S1: 1,
  S2: 2,
  S3: 3,
};

export function getIpdIssuesCollection(db: Database) {
  return db.getCollection('rd_ipd_issues') ?? db.getCollection('rd_issues');
}

export function getPlmDefectsCollection(db: Database) {
  return db.getCollection('rd_plm_quality_issues');
}

export function getBridgeCollection(db: Database) {
  return db.getCollection('rd_defect_bridge_links');
}

export function normalizeSeverity(raw: unknown): UnifiedDefectSeverity {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s.startsWith('S0')) return 'S0';
  if (s.startsWith('S1')) return 'S1';
  if (s.startsWith('S2')) return 'S2';
  if (s.startsWith('S3')) return 'S3';
  return 'S1';
}

export function toPlmSeverity(sev: UnifiedDefectSeverity): 'S0致命' | 'S1严重' | 'S2一般' {
  if (sev === 'S0') return 'S0致命';
  if (sev === 'S1') return 'S1严重';
  return 'S2一般';
}

export function pickHigherSeverity(
  a: UnifiedDefectSeverity,
  b: UnifiedDefectSeverity,
): UnifiedDefectSeverity {
  return SEVERITY_RANK[a] <= SEVERITY_RANK[b] ? a : b;
}

export function ipdStatusToUnified(raw: unknown): UnifiedDefectStatus {
  const s = String(raw ?? 'open').trim().toLowerCase();
  if (s === 'triaged') return 'analyzing';
  if (s === 'fixing') return 'fixing';
  if (s === 'verifying') return 'verifying';
  if (s === 'closed') return 'closed';
  return 'open';
}

export function plmStatusToUnified(raw: unknown): UnifiedDefectStatus {
  const s = String(raw ?? 'open').trim().toLowerCase();
  if (s === 'analyzing') return 'analyzing';
  if (s === 'capa_pending') return 'fixing';
  if (s === 'verifying') return 'verifying';
  if (s === 'closed') return 'closed';
  return 'open';
}

export function unifiedToIpdStatus(
  status: UnifiedDefectStatus,
): 'open' | 'triaged' | 'fixing' | 'verifying' | 'closed' {
  if (status === 'analyzing') return 'triaged';
  return status;
}

export function unifiedToPlmStatus(
  status: UnifiedDefectStatus,
): 'open' | 'analyzing' | 'capa_pending' | 'verifying' | 'closed' {
  if (status === 'fixing') return 'capa_pending';
  return status;
}

export function mapBridgeRow(raw: Record<string, any>): DefectBridgeLinkRecord {
  return {
    id: Number(raw.id ?? 0),
    ipdIssueId: raw.ipd_issue_id != null ? Number(raw.ipd_issue_id) : null,
    plmDefectId: raw.plm_defect_id != null ? Number(raw.plm_defect_id) : null,
    unifiedCode: String(raw.unified_code ?? ''),
    sourceOrigin: (raw.source_origin === 'plm_dvt' ? 'plm_dvt' : 'ipd') as DefectSourceOrigin,
    syncStatus: (['linked', 'synced', 'conflict'].includes(String(raw.sync_status))
      ? String(raw.sync_status)
      : 'linked') as DefectBridgePersistedStatus,
    lastSyncedAt: toNullableIso(raw.last_synced_at),
    createdAt: toIso(raw.created_at ?? raw.createdAt),
    updatedAt: toIso(raw.updated_at ?? raw.updatedAt),
  };
}

export function buildMergedRecord(
  bridge: DefectBridgeLinkRecord | null,
  ipd: Record<string, any> | null,
  plm: Record<string, any> | null,
): UnifiedDefectRecord {
  const sourceOrigin: DefectSourceOrigin =
    bridge?.sourceOrigin ?? (plm && !ipd ? 'plm_dvt' : 'ipd');
  const bridged = Boolean(ipd && plm);

  const ipdNormStatus = ipd ? ipdStatusToUnified(ipd.status) : null;
  const plmNormStatus = plm ? plmStatusToUnified(plm.status) : null;
  const hasStatusConflict = Boolean(
    bridged && ipdNormStatus && plmNormStatus && ipdNormStatus !== plmNormStatus,
  );

  let syncStatus: DefectSyncStatus = 'unlinked';
  if (bridge) {
    syncStatus = hasStatusConflict ? 'conflict' : bridge.syncStatus;
  }

  const ipdSev = ipd ? normalizeSeverity(ipd.severity) : null;
  const plmSev = plm ? normalizeSeverity(plm.severity) : null;
  const severity: UnifiedDefectSeverity =
    ipdSev && plmSev ? pickHigherSeverity(ipdSev, plmSev) : (ipdSev ?? plmSev ?? 'S1');

  const status: UnifiedDefectStatus =
    sourceOrigin === 'plm_dvt'
      ? (plmNormStatus ?? ipdNormStatus ?? 'open')
      : (ipdNormStatus ?? plmNormStatus ?? 'open');

  const ipdUpdated = ipd ? toIso(ipd.updatedAt ?? ipd.updated_at ?? ipd.createdAt) : '';
  const plmUpdated = plm ? toIso(plm.updatedAt ?? plm.updated_at ?? plm.created_at) : '';
  const updatedAt =
    ipdUpdated && plmUpdated
      ? ipdUpdated >= plmUpdated
        ? ipdUpdated
        : plmUpdated
      : ipdUpdated || plmUpdated || bridge?.updatedAt || new Date().toISOString();

  const createdAt =
    (sourceOrigin === 'plm_dvt'
      ? plm && toIso(plm.created_at ?? plm.createdAt)
      : ipd && toIso(ipd.createdAt ?? ipd.created_at)) ||
    (ipd ? toIso(ipd.createdAt ?? ipd.created_at) : null) ||
    (plm ? toIso(plm.created_at ?? plm.createdAt) : null) ||
    bridge?.createdAt ||
    updatedAt;

  const unifiedCode =
    bridge?.unifiedCode ||
    (ipd ? String(ipd.issue_code ?? `ISS-${ipd.id}`) : String(plm?.issue_no ?? `QIS-${plm?.id}`));

  return {
    unifiedCode,
    bridgeId: bridge?.id ?? null,
    sourceOrigin,
    bridged,
    syncStatus,
    ipdIssueId: ipd ? Number(ipd.id) : null,
    ipdIssueCode: ipd ? String(ipd.issue_code ?? '') : null,
    ipdSourceType: ipd ? String(ipd.source_type ?? 'hardware_dvt') : null,
    ipdStatus: ipd ? String(ipd.status ?? 'open') : null,
    ipdLockVersion: ipd ? Number(ipd.lock_version ?? 1) : null,
    plmDefectId: plm ? Number(plm.id) : null,
    plmIssueNo: plm ? String(plm.issue_no ?? '') : null,
    plmStatus: plm ? String(plm.status ?? 'open') : null,
    stage: plm ? String(plm.stage ?? 'DVT') : null,
    title: String(
      (sourceOrigin === 'plm_dvt' ? plm?.title ?? ipd?.title : ipd?.title ?? plm?.title) ?? '',
    ),
    severity,
    status,
    projectId: String(ipd?.project_id || plm?.project_work_item_id || ''),
    materialCode: String(plm?.material || ipd?.product_code || ''),
    rootCause: String(plm?.root_cause || ipd?.root_cause || ''),
    capaAction: String(plm?.capa_action || ''),
    ownerName: String(ipd?.owner_name || plm?.owner_name || ''),
    linkedEcrNo:
      plm?.linked_ecr_no || ipd?.linked_ecr_no
        ? String(plm?.linked_ecr_no || ipd?.linked_ecr_no)
        : null,
    linkedEcnNo: plm?.linked_ecn_no ? String(plm.linked_ecn_no) : null,
    lastSyncedAt: bridge?.lastSyncedAt ?? null,
    createdAt,
    updatedAt,
  };
}

export async function generateUnifiedCode(
  db: Database,
  nowMs: number,
  tx: unknown,
): Promise<string> {
  const bridgeCol = getBridgeCollection(db);
  const existing = bridgeCol
    ? (
        await bridgeCol.model.findAll({
          attributes: ['unified_code'],
          order: [['id', 'DESC']],
          ...buildTxOpts(tx),
        })
      ).map(toPlain)
    : [];
  const year = new Date(nowMs).toISOString().slice(0, 4);
  const seq = nextSeqNumber(
    existing.map((r) => String(r.unified_code ?? '')),
    /^UDF-\d{4}-(\d+)$/,
  );
  return `UDF-${year}-${String(seq).padStart(3, '0')}`;
}

export async function findBridgeForSide(
  db: Database,
  side: { ipdIssueId?: number; plmDefectId?: number },
  tx: unknown,
): Promise<Record<string, any> | null> {
  const bridgeCol = getBridgeCollection(db);
  if (!bridgeCol) return null;
  const lockOpts = buildRowLockOpts(tx);
  if (side.ipdIssueId != null) {
    const found = await bridgeCol.model.findOne({
      where: { ipd_issue_id: side.ipdIssueId },
      ...lockOpts,
    });
    if (found) return toPlain(found);
  }
  if (side.plmDefectId != null) {
    const found = await bridgeCol.model.findOne({
      where: { plm_defect_id: side.plmDefectId },
      ...lockOpts,
    });
    if (found) return toPlain(found);
  }
  return null;
}
