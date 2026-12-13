import type { Database } from '@nocobase/database';
import type { PlanningBundleData } from '../../shared/types';
import {
  CBB_DEFACTO_CROSS_PRODUCT_THRESHOLD,
  CBB_TRL_MAX_BOM_DEPTH,
  type BomPartReuseCategory,
  type BomReusePartDetail,
} from '../../shared/cbb-trl-score/index';
import { getPlanningBundle } from '../planning-service';
import type { ExplodedPartAcc } from './bom-graph-loader';
import { isControlledSapRow, normStr } from './bom-selection-helpers';
import { buildTxOpts, getOptionalModel, toIsoTimestamp, toPlainRow } from './errors';

export interface PlanningCbbEvidence {
  inPlanningCatalog: boolean;
  planningCbbId: string | null;
  claimedViaAudit: boolean;
}

const FINISHED_PRODUCT_TYPES = new Set(['FERT']);
const INACTIVE_PLANNING_STATUSES = new Set([
  'deprecated',
  'rejected',
  'inactive',
  'obsolete',
  '已停用',
  '已作废',
]);

/**
 * Strictly confirms finished-assembly status ONLY via controlled `sap_live` master data
 * (`product_type IN ('FERT')`). NEVER guesses from SAP code prefix when master is absent.
 */
export function isControlledFinishedProduct(
  sapCode: string,
  partMap: ReadonlyMap<string, Record<string, any>>,
): boolean {
  const part = partMap.get(sapCode);
  if (!part || !isControlledSapRow(part)) return false;
  const pt = String(part.product_type ?? '').trim().toUpperCase();
  return FINISHED_PRODUCT_TYPES.has(pt);
}

/**
 * Batch-loads Planning CBB catalog linkage from the SAME production source as `cbb-shelf-service.ts`
 * (`getPlanningBundle` -> `cbbs[]` with `CBB-SAP-<sapCode>` mapping) AND claim audit evidence from
 * `rd_plm_cbb_tag_audits` (latest claim per SAP code), preserving distinct semantics for each.
 */
export async function batchLoadPlanningCbbEvidence(
  db: Database,
  uniquePartCodes: readonly string[],
  options: {
    planningBundle?: PlanningBundleData | null;
    transaction?: unknown;
  } = {},
): Promise<Map<string, PlanningCbbEvidence>> {
  const evidenceMap = new Map<string, PlanningCbbEvidence>();
  if (uniquePartCodes.length === 0) return evidenceMap;

  const canonicalByUpper = new Map<string, string>();
  for (const code of uniquePartCodes) {
    canonicalByUpper.set(code.trim().toUpperCase(), code);
  }

  const upsertEvidence = (
    sapCode: string,
    patch: Partial<PlanningCbbEvidence>,
  ): void => {
    const prev = evidenceMap.get(sapCode) ?? {
      inPlanningCatalog: false,
      planningCbbId: null,
      claimedViaAudit: false,
    };
    evidenceMap.set(sapCode, {
      inPlanningCatalog: prev.inPlanningCatalog || Boolean(patch.inPlanningCatalog),
      planningCbbId: patch.planningCbbId ?? prev.planningCbbId,
      claimedViaAudit: prev.claimedViaAudit || Boolean(patch.claimedViaAudit),
    });
  };

  // 1. Live/bundled Planning Center CBB catalog (identical source & CBB-SAP-<sapCode> mapping to cbb-shelf-service)
  let planningCbbs: Array<{ id?: string; name?: string; status?: string }> = [];
  if (options.planningBundle !== undefined) {
    planningCbbs = options.planningBundle?.cbbs ?? [];
  } else {
    try {
      const plan = await getPlanningBundle({ forceRefresh: false });
      planningCbbs = plan?.cbbs ?? [];
    } catch {
      planningCbbs = [];
    }
  }

  for (const item of planningCbbs) {
    if (!item || !item.id) continue;
    const rawId = String(item.id).trim();
    const statusLower = String(item.status ?? '').trim().toLowerCase();
    if (statusLower && INACTIVE_PLANNING_STATUSES.has(statusLower)) continue;

    const sapMatch = /^CBB-SAP-([A-Za-z0-9_-]+)$/i.exec(rawId);
    const extractedSap = sapMatch?.[1]?.trim() ?? '';
    if (!extractedSap) continue;

    const matchedCode = canonicalByUpper.get(extractedSap.toUpperCase());
    if (!matchedCode) continue;

    upsertEvidence(matchedCode, {
      inPlanningCatalog: true,
      planningCbbId: rawId,
    });
  }

  // 2. Existing Wave 2 `rd_plm_cbb_tag_audits` (latest claim/tag audit per SAP code)
  const auditsModel = getOptionalModel(db, 'rd_plm_cbb_tag_audits');
  if (auditsModel) {
    const auditRows = await auditsModel.findAll({
      where: { sap_code: [...uniquePartCodes] },
      ...buildTxOpts(options.transaction),
    });
    const latestBySap = new Map<string, { ts: string; id: number; grade: string }>();
    for (const raw of Array.isArray(auditRows) ? auditRows : []) {
      const p = toPlainRow(raw);
      const sapRaw = normStr(p.sap_code, 80);
      if (!sapRaw) continue;
      const matchedCode = canonicalByUpper.get(sapRaw.toUpperCase());
      if (!matchedCode) continue;
      const ts = toIsoTimestamp(p.created_at ?? p.createdAt);
      const id = Number(p.id ?? 0);
      const grade = String(p.new_reuse_grade ?? '').trim();
      const prev = latestBySap.get(matchedCode);
      if (!prev || ts > prev.ts || (ts === prev.ts && id > prev.id)) {
        latestBySap.set(matchedCode, { ts, id, grade });
      }
    }
    for (const [sap, latest] of latestBySap.entries()) {
      if (latest.grade === 'CBB 复用') {
        upsertEvidence(sap, { claimedViaAudit: true });
      }
    }
  }

  return evidenceMap;
}

export function collectReachableFinishedProducts(
  startPartCode: string,
  rootProductSapCode: string,
  rootIsFinished: boolean,
  parentsByChild: ReadonlyMap<string, Set<string>>,
  partMap: ReadonlyMap<string, Record<string, any>>,
): string[] {
  const finished = new Set<string>();
  if (rootIsFinished) {
    finished.add(rootProductSapCode);
  }

  const visited = new Set<string>([startPartCode]);
  let frontier: string[] = [startPartCode];

  for (let hop = 1; hop <= CBB_TRL_MAX_BOM_DEPTH && frontier.length > 0; hop++) {
    const next: string[] = [];
    for (const node of frontier) {
      const parents = parentsByChild.get(node);
      if (!parents) continue;
      for (const parent of parents) {
        if (isControlledFinishedProduct(parent, partMap)) {
          finished.add(parent);
        }
        if (!visited.has(parent)) {
          visited.add(parent);
          next.push(parent);
        }
      }
    }
    frontier = next;
  }

  return Array.from(finished).sort();
}

export function classifyBomPart(
  partCode: string,
  acc: ExplodedPartAcc,
  partRow: Record<string, any> | undefined,
  planningEvidence: PlanningCbbEvidence | undefined,
  usedInFinishedProducts: string[],
): BomReusePartDetail {
  const rawReuseGrade = normStr(partRow?.reuse_grade, 64) ?? '专用件';
  const rawPreferredGrade = normStr(partRow?.preferred_grade, 64);
  const cbbCode = normStr(partRow?.cbb_code, 80);
  const partPlanningId = normStr(partRow?.planning_cbb_id, 80);

  const reuseUpper = rawReuseGrade.toUpperCase();
  const preferredUpper = rawPreferredGrade ? rawPreferredGrade.toUpperCase() : '';

  const inPlanningCatalog =
    Boolean(planningEvidence?.inPlanningCatalog) ||
    partRow?.in_planning_catalog === true ||
    Boolean(partPlanningId);
  const planningCbbId = planningEvidence?.planningCbbId ?? partPlanningId;
  const isCbbClaimed = Boolean(planningEvidence?.claimedViaAudit);
  const isPlanningCbb = inPlanningCatalog;

  const isExplicitCbb =
    inPlanningCatalog ||
    isCbbClaimed ||
    partRow?.is_cbb === true ||
    Boolean(cbbCode) ||
    rawReuseGrade === 'CBB 复用' ||
    reuseUpper === 'CBB' ||
    preferredUpper === 'CBB';

  const isPreferred =
    rawReuseGrade === '优选标准件' ||
    rawReuseGrade === '优选' ||
    rawPreferredGrade === '优选';

  const crossProductCount = usedInFinishedProducts.length;
  const isDeFactoReused = crossProductCount >= CBB_DEFACTO_CROSS_PRODUCT_THRESHOLD;
  const isCbbOrReused = isExplicitCbb || isDeFactoReused;
  const isNewCustom = !isPreferred && !isCbbOrReused;

  let classification: BomPartReuseCategory;
  if (isPreferred && isCbbOrReused) {
    classification = 'cbb_and_preferred';
  } else if (isCbbOrReused) {
    classification = 'cbb_reused';
  } else if (isPreferred) {
    classification = 'preferred_standard';
  } else {
    classification = 'new_custom';
  }

  return {
    sapCode: partCode,
    name: normStr(partRow?.name, 200) ?? partCode,
    productType: normStr(partRow?.product_type, 32) ?? '',
    category: normStr(partRow?.eng_category, 64) ?? normStr(partRow?.category, 64) ?? '未分类',
    reuseGradeLabel: rawReuseGrade,
    preferredGradeLabel: rawPreferredGrade,
    cbbCode,
    inPlanningCatalog,
    isPlanningCbb,
    planningCbbId,
    isCbbClaimed,
    isExplicitCbb,
    isPreferred,
    isDeFactoReused,
    isCbbOrReused,
    isNewCustom,
    classification,
    crossProductCount,
    usedInFinishedProducts: usedInFinishedProducts,
    minLevel: acc.minLevel,
    totalQtyPerUnit: Math.round(acc.totalQtyPerUnit * 10000) / 10000,
    unit: acc.unit,
    isAssembly: acc.isAssembly,
    missingMasterData: !partRow,
  };
}
