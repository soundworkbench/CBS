import type { Database } from '@nocobase/database';
import {
  DEFECT_SOURCE_ORIGINS,
  UNIFIED_DEFECT_SEVERITIES,
  type DefectSourceOrigin,
  type UnifiedDefectListFilter,
  type UnifiedDefectListResponse,
  type UnifiedDefectRecord,
  type UnifiedDefectSeverity,
} from '../../shared/defect-feishu/index';
import { toPlain } from './errors';
import {
  buildMergedRecord,
  getBridgeCollection,
  getIpdIssuesCollection,
  getPlmDefectsCollection,
  mapBridgeRow,
} from './unified-defect-mappers';

export async function listUnifiedDefects(
  db: Database,
  filter: UnifiedDefectListFilter = {},
): Promise<UnifiedDefectListResponse> {
  const ipdCol = getIpdIssuesCollection(db);
  const plmCol = getPlmDefectsCollection(db);
  const bridgeCol = getBridgeCollection(db);

  const [ipdRowsRaw, plmRowsRaw, bridgeRowsRaw] = await Promise.all([
    ipdCol ? ipdCol.model.findAll({ order: [['id', 'DESC']] }) : Promise.resolve([]),
    plmCol ? plmCol.model.findAll({ order: [['id', 'DESC']] }) : Promise.resolve([]),
    bridgeCol ? bridgeCol.model.findAll({ order: [['id', 'DESC']] }) : Promise.resolve([]),
  ]);

  const ipdById = new Map<number, Record<string, any>>();
  for (const r of ipdRowsRaw) {
    const p = toPlain(r);
    if (p.id != null) ipdById.set(Number(p.id), p);
  }
  const plmById = new Map<number, Record<string, any>>();
  for (const r of plmRowsRaw) {
    const p = toPlain(r);
    if (p.id != null) plmById.set(Number(p.id), p);
  }

  const consumedIpd = new Set<number>();
  const consumedPlm = new Set<number>();
  const merged: UnifiedDefectRecord[] = [];

  for (const bRaw of bridgeRowsRaw) {
    const bridge = mapBridgeRow(toPlain(bRaw));
    const ipd = bridge.ipdIssueId != null ? ipdById.get(bridge.ipdIssueId) ?? null : null;
    const plm = bridge.plmDefectId != null ? plmById.get(bridge.plmDefectId) ?? null : null;
    if (!ipd && !plm) continue;
    if (ipd) consumedIpd.add(Number(ipd.id));
    if (plm) consumedPlm.add(Number(plm.id));
    merged.push(buildMergedRecord(bridge, ipd, plm));
  }

  for (const [id, ipd] of ipdById.entries()) {
    if (!consumedIpd.has(id)) merged.push(buildMergedRecord(null, ipd, null));
  }
  for (const [id, plm] of plmById.entries()) {
    if (!consumedPlm.has(id)) merged.push(buildMergedRecord(null, null, plm));
  }

  merged.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));

  const projectId = (filter.projectId ?? '').trim().toLowerCase();
  const material = (filter.material ?? '').trim().toLowerCase();
  const status = (filter.status ?? '').trim();
  const severity = (filter.severity ?? '').trim();
  const sourceOrigin = (filter.sourceOrigin ?? 'all').trim();
  const q = (filter.q ?? '').trim().toLowerCase();

  const baseScoped = merged.filter((item) => {
    if (projectId && item.projectId.toLowerCase() !== projectId) return false;
    if (material && item.materialCode.toLowerCase() !== material) return false;
    if (status && status !== 'ALL' && item.status !== status) return false;
    if (q) {
      const hay = [
        item.unifiedCode,
        item.ipdIssueCode ?? '',
        item.plmIssueNo ?? '',
        item.title,
        item.projectId,
        item.materialCode,
        item.rootCause,
        item.capaAction,
        item.ownerName,
        item.linkedEcrNo ?? '',
        item.linkedEcnNo ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const countsByOrigin: Record<DefectSourceOrigin, number> = { ipd: 0, plm_dvt: 0 };
  const countsBySeverity: Record<UnifiedDefectSeverity, number> = { S0: 0, S1: 0, S2: 0, S3: 0 };
  for (const item of baseScoped) {
    if ((DEFECT_SOURCE_ORIGINS as readonly string[]).includes(item.sourceOrigin)) {
      countsByOrigin[item.sourceOrigin] += 1;
    }
    if ((UNIFIED_DEFECT_SEVERITIES as readonly string[]).includes(item.severity)) {
      countsBySeverity[item.severity] += 1;
    }
  }

  const items = baseScoped.filter((item) => {
    if (sourceOrigin && sourceOrigin !== 'all' && item.sourceOrigin !== sourceOrigin) return false;
    if (severity && severity !== 'ALL' && item.severity !== severity) return false;
    return true;
  });

  return {
    total: items.length,
    openCount: items.filter((i) => i.status !== 'closed').length,
    criticalOpenCount: items.filter(
      (i) => i.status !== 'closed' && (i.severity === 'S0' || i.severity === 'S1'),
    ).length,
    bridgedCount: items.filter((i) => i.bridged).length,
    conflictCount: items.filter((i) => i.syncStatus === 'conflict').length,
    countsByOrigin,
    countsBySeverity,
    items,
  };
}
