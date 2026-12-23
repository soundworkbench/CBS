import type { Database } from '@nocobase/database';
import {
  buildTxOpts,
  EcnImpactServiceError,
  normalizeOptionalString,
  toPlain,
} from './errors';
import {
  collectDraftRowAncestorCodes,
  resolveVerifiedDraftParentBinding,
} from './mass-replace-helpers';

export interface UnverifiedDraftInfo {
  bomId: number;
  draftCode: string;
  planningModelCode: string | null;
  reason: string;
}

export async function assertNewPartNotFrozen(
  db: Database,
  newSapCode: string,
  transaction?: unknown,
): Promise<Record<string, unknown> | null> {
  const partsCol = db.getCollection('rd_plm_parts');
  if (!partsCol?.model) {
    throw new EcnImpactServiceError(
      'EX_GUARD_DATA_UNAVAILABLE',
      503,
      '关键数据表 rd_plm_parts 未注册，按 Fail-Closed 原则拒绝继续批量替料',
    );
  }
  const found = await partsCol.model.findOne({
    where: { sap_code: newSapCode },
    ...buildTxOpts(transaction),
  });
  if (!found) return null;
  const plain = toPlain(found);
  const isDeleted = Boolean(plain.is_marked_for_deletion) || Boolean(plain.sap_deletion_flag);
  const lifecycle = String(plain.lifecycle ?? '').trim();
  const preferredGrade = String(plain.preferred_grade ?? '').trim();
  if (
    isDeleted ||
    lifecycle === '已停用/冻结' ||
    lifecycle === '已停用' ||
    preferredGrade === '停产禁选'
  ) {
    throw new EcnImpactServiceError(
      'REPLACEMENT_PART_FROZEN',
      409,
      `替换新料号 ${newSapCode} 已标记停用/冻结，禁止作为批量替料目标`,
      { new_sap_code: newSapCode, lifecycle: lifecycle || null },
    );
  }
  return plain;
}

/**
 * P0-2 / P0-3C / P1-7:
 * Resolves editable drafts containing `oldSapCode`, verifies each draft's `planning_model_code`
 * uniquely maps to a verified `FERT` finished product in `rd_plm_parts`,
 * isolates unverified/unmapped drafts without mutation, and extracts `parent_row_id`
 * draft-only intermediate assemblies for Ex-proof evaluation.
 */
export async function resolveVerifiedDraftBoms(
  db: Database,
  oldSapCode: string,
  transaction?: unknown,
): Promise<{
  verifiedPartsBySap: Map<string, Record<string, unknown>>;
  draftBomIdsByOwner: Map<string, number[]>;
  draftRowCountByBomId: Map<number, number>;
  draftIntermediatesByParent: Map<string, string[]>;
  unverifiedDrafts: UnverifiedDraftInfo[];
}> {
  const txOpts = buildTxOpts(transaction);
  const draftBomsCol = db.getCollection('rd_plm_draft_boms');
  const draftRowsCol = db.getCollection('rd_plm_draft_bom_rows');
  const partsCol = db.getCollection('rd_plm_parts');
  const verifiedPartsBySap = new Map<string, Record<string, unknown>>();
  const draftBomIdsByOwner = new Map<string, number[]>();
  const draftRowCountByBomId = new Map<number, number>();
  const draftIntermediatesByParent = new Map<string, string[]>();
  const unverifiedDrafts: UnverifiedDraftInfo[] = [];

  if (!draftBomsCol?.model || !draftRowsCol?.model || !partsCol?.model) {
    return {
      verifiedPartsBySap,
      draftBomIdsByOwner,
      draftRowCountByBomId,
      draftIntermediatesByParent,
      unverifiedDrafts,
    };
  }

  const [rawHeaders, rawMatchingRows] = await Promise.all([
    draftBomsCol.model.findAll({ where: { status: 'draft' }, ...txOpts }),
    draftRowsCol.model.findAll({ where: { sap_code: oldSapCode }, ...txOpts }),
  ]);

  const impactedBomIds = new Set<number>();
  for (const raw of rawMatchingRows) {
    const row = toPlain(raw);
    const bomId = Number(row.draft_bom_id);
    if (!Number.isInteger(bomId) || bomId <= 0) continue;
    impactedBomIds.add(bomId);
    draftRowCountByBomId.set(bomId, (draftRowCountByBomId.get(bomId) ?? 0) + 1);
  }

  const impactedHeaders = rawHeaders
    .map(toPlain)
    .filter((h) => impactedBomIds.has(Number(h.id)));

  const planningCodes = Array.from(
    new Set(
      impactedHeaders
        .map((h) => normalizeOptionalString(h.planning_model_code, 80))
        .filter((v): v is string => v !== null),
    ),
  );

  const [rawParts, allDraftRowsOfImpacted] = await Promise.all([
    planningCodes.length > 0
      ? partsCol.model.findAll({ where: { sap_code: planningCodes }, ...txOpts })
      : Promise.resolve([]),
    impactedHeaders.length > 0
      ? draftRowsCol.model.findAll({
          where: { draft_bom_id: impactedHeaders.map((h) => Number(h.id)) },
          ...txOpts,
        })
      : Promise.resolve([]),
  ]);

  for (const raw of rawParts) {
    const plain = toPlain(raw);
    const code = normalizeOptionalString(plain.sap_code, 80);
    if (code) verifiedPartsBySap.set(code, plain);
  }

  const allRowsByBomId = new Map<number, Record<string, unknown>[]>();
  for (const raw of allDraftRowsOfImpacted) {
    const row = toPlain(raw);
    const bomId = Number(row.draft_bom_id);
    const list = allRowsByBomId.get(bomId);
    if (list) list.push(row);
    else allRowsByBomId.set(bomId, [row]);
  }

  for (const header of impactedHeaders) {
    const bomId = Number(header.id);
    const binding = resolveVerifiedDraftParentBinding(header, verifiedPartsBySap);
    if (!binding.verified || !binding.parentSapCode) {
      unverifiedDrafts.push({
        bomId,
        draftCode: binding.draftCode ?? `DRAFT#${bomId}`,
        planningModelCode: binding.planningModelCode,
        reason: binding.reason ?? '草稿未绑定经核验的整机料号',
      });
      continue;
    }

    const owner = binding.parentSapCode;
    const list = draftBomIdsByOwner.get(owner);
    if (list) list.push(bomId);
    else draftBomIdsByOwner.set(owner, [bomId]);

    const draftAncestors = collectDraftRowAncestorCodes(allRowsByBomId.get(bomId) ?? [], oldSapCode);
    if (draftAncestors.length > 0) {
      const existing = new Set(draftIntermediatesByParent.get(owner) ?? []);
      for (const code of draftAncestors) existing.add(code);
      draftIntermediatesByParent.set(owner, Array.from(existing).sort());
    }
  }

  return {
    verifiedPartsBySap,
    draftBomIdsByOwner,
    draftRowCountByBomId,
    draftIntermediatesByParent,
    unverifiedDrafts,
  };
}
