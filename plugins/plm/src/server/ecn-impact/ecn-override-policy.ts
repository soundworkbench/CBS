import type { Database } from '@nocobase/database';
import { buildTxOpts, normalizeOptionalString, parseJsonArray, toPlain } from './errors';

const APPROVED_ECN_STATUSES = new Set(['已生效', '待推 SAP', 'approved', 'effective']);
const APPROVED_ECR_STATUSES = new Set(['approved', 'converted']);
const REPLACEMENT_OPS = new Set(['替换', 'replace', 'substitute', 'mass_replace']);

export interface StructuredEcnChangeEntry {
  op: string;
  oldSap: string | null;
  newSap: string | null;
  parentSaps: string[];
}

export interface VerifiedEcrContext {
  ecrNo: string;
  status: string;
  convertedEcnNo: string | null;
  targetMaterials: Set<string>;
  affectedProducts: Set<string>;
}

export interface EcnOverrideEvaluation {
  exists: boolean;
  approved: boolean;
  ecnNo: string | null;
  status: string | null;
  sourceEcrNo: string | null;
  changes: StructuredEcnChangeEntry[];
  impactCodes: Set<string>;
  verifiedEcr: VerifiedEcrContext | null;
  note: string | null;
}

export interface EcnReplacementScopeCheck {
  valid: boolean;
  overrideEcnNo: string | null;
  overrideEcrNo: string | null;
  reason: string | null;
}

function extractLeadingCodeToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const firstToken = trimmed.split(/[\s,，;；/()（）]+/)[0]?.trim() ?? '';
  return firstToken || null;
}

function collectExactParentCodes(raw: unknown): Set<string> {
  const codes = new Set<string>();
  for (const item of parseJsonArray(raw)) {
    if (typeof item === 'string') {
      const token = extractLeadingCodeToken(item);
      if (token) codes.add(token);
      continue;
    }
    if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      for (const key of ['parent_sap_code', 'product_id', 'material', 'sap_code', 'sap']) {
        const val = normalizeOptionalString(obj[key], 80);
        if (val) codes.add(val);
      }
    }
  }
  return codes;
}

function parseStructuredChanges(raw: unknown): StructuredEcnChangeEntry[] {
  const entries: StructuredEcnChangeEntry[] = [];
  for (const item of parseJsonArray(raw)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const op = normalizeOptionalString(obj.op, 40) ?? '';
    const oldSap =
      normalizeOptionalString(obj.old_sap_code, 80) ??
      normalizeOptionalString(obj.from_sap_code, 80) ??
      normalizeOptionalString(obj.sap, 80) ??
      normalizeOptionalString(obj.sap_code, 80);
    const newSap =
      normalizeOptionalString(obj.new_sap_code, 80) ??
      normalizeOptionalString(obj.to_sap_code, 80) ??
      normalizeOptionalString(obj.replacement_sap_code, 80) ??
      normalizeOptionalString(obj.substitute_sap_code, 80) ??
      normalizeOptionalString(obj.target_sap_code, 80);

    const parentSaps: string[] = [];
    const directParent =
      normalizeOptionalString(obj.parent_sap_code, 80) ??
      normalizeOptionalString(obj.product_id, 80);
    if (directParent) parentSaps.push(directParent);
    for (const key of ['affected_parents', 'target_parents', 'parent_sap_codes']) {
      for (const p of parseJsonArray(obj[key])) {
        const s = normalizeOptionalString(p, 80);
        if (s) parentSaps.push(s);
      }
    }
    entries.push({ op, oldSap, newSap, parentSaps: Array.from(new Set(parentSaps)) });
  }
  return entries;
}

export async function evaluateApprovedEcnOverride(
  db: Database,
  ecnNo: string | null | undefined,
  transaction?: unknown,
): Promise<EcnOverrideEvaluation> {
  const clean = normalizeOptionalString(ecnNo, 80);
  if (!clean) {
    return {
      exists: false,
      approved: false,
      ecnNo: null,
      status: null,
      sourceEcrNo: null,
      changes: [],
      impactCodes: new Set(),
      verifiedEcr: null,
      note: '未提供已批准 ECN 编号',
    };
  }

  const ecnCol = db.getCollection('rd_plm_ecns');
  if (!ecnCol?.model) {
    return {
      exists: false,
      approved: false,
      ecnNo: clean,
      status: null,
      sourceEcrNo: null,
      changes: [],
      impactCodes: new Set(),
      verifiedEcr: null,
      note: `ECN 表未注册，无法核验变更单 ${clean}`,
    };
  }

  const found = await ecnCol.model.findOne({
    where: { ecn_no: clean },
    ...buildTxOpts(transaction),
  });
  if (!found) {
    return {
      exists: false,
      approved: false,
      ecnNo: clean,
      status: null,
      sourceEcrNo: null,
      changes: [],
      impactCodes: new Set(),
      verifiedEcr: null,
      note: `ECN 变更单 ${clean} 不存在`,
    };
  }

  const plain = toPlain(found);
  const status = normalizeOptionalString(plain.status, 40) ?? '';
  const approved = APPROVED_ECN_STATUSES.has(status);
  const sourceEcrNo = normalizeOptionalString(plain.source_ecr_no, 80);
  const changes = parseStructuredChanges(plain.changes_json);
  const impactCodes = collectExactParentCodes(plain.impact_json);

  let verifiedEcr: VerifiedEcrContext | null = null;
  if (approved && sourceEcrNo) {
    const ecrCol = db.getCollection('rd_plm_ecrs');
    if (ecrCol?.model) {
      const ecrFound = await ecrCol.model.findOne({
        where: { ecr_no: sourceEcrNo },
        ...buildTxOpts(transaction),
      });
      if (ecrFound) {
        const ecrPlain = toPlain(ecrFound);
        const ecrStatus = normalizeOptionalString(ecrPlain.status, 40) ?? '';
        const convertedEcnNo = normalizeOptionalString(ecrPlain.converted_ecn_no, 80);
        if (
          APPROVED_ECR_STATUSES.has(ecrStatus) &&
          (!convertedEcnNo || convertedEcnNo === clean)
        ) {
          const targetMaterials = new Set(
            parseJsonArray(ecrPlain.target_materials_json)
              .map((v) => normalizeOptionalString(v, 80))
              .filter((v): v is string => v !== null),
          );
          const affectedProducts = collectExactParentCodes(ecrPlain.affected_products_json);
          verifiedEcr = {
            ecrNo: sourceEcrNo,
            status: ecrStatus,
            convertedEcnNo,
            targetMaterials,
            affectedProducts,
          };
        }
      }
    }
  }

  if (!approved) {
    return {
      exists: true,
      approved: false,
      ecnNo: clean,
      status,
      sourceEcrNo,
      changes,
      impactCodes,
      verifiedEcr: null,
      note: `ECN ${clean} 当前状态为「${status || '未知'}」，尚未评审通过生效`,
    };
  }

  return {
    exists: true,
    approved: true,
    ecnNo: clean,
    status,
    sourceEcrNo,
    changes,
    impactCodes,
    verifiedEcr,
    note: `ECN ${clean} 已审批通过（${status}）`,
  };
}

/**
 * Strictly verifies that an approved ECN proves:
 * 1) replacement operation (`op === '替换'` / `replace`),
 * 2) exact replacement direction `oldSapCode -> newSapCode`, AND
 * 3) exact coverage of `parentSapCode` (within the same change item, ECN impact_json, or verified source ECR).
 */
export function verifyEcnReplacementScope(
  ecnEval: EcnOverrideEvaluation,
  oldSapCode: string,
  newSapCode: string,
  parentSapCode: string,
): EcnReplacementScopeCheck {
  if (!ecnEval.approved || !ecnEval.ecnNo) {
    return {
      valid: false,
      overrideEcnNo: null,
      overrideEcrNo: null,
      reason: ecnEval.note ?? '未提供已批准 ECN 编号',
    };
  }

  const replacementChanges = ecnEval.changes.filter((c) =>
    REPLACEMENT_OPS.has(c.op.trim().toLowerCase()),
  );
  if (replacementChanges.length === 0) {
    return {
      valid: false,
      overrideEcnNo: null,
      overrideEcrNo: null,
      reason: `ECN ${ecnEval.ecnNo} 未包含结构化「替换」变更项，禁止用于防爆机型替料放行`,
    };
  }

  const ecr = ecnEval.verifiedEcr;
  const ecrCoversPairAndParent =
    ecr !== null &&
    ecr.targetMaterials.has(oldSapCode) &&
    ecr.targetMaterials.has(newSapCode) &&
    ecr.affectedProducts.has(parentSapCode);

  // P0-1: A SINGLE structured replacement item MUST prove BOTH exact direction (oldSap -> newSap)
  // AND exact parent coverage (item's explicit parentSaps if constrained, else ECN impactCodes).
  // Undirected ECR targetMaterials can NEVER substitute for missing newSap or override restricted parentSaps.
  const structuredItemMatch = replacementChanges.some((item) => {
    if (item.oldSap !== oldSapCode || item.newSap !== newSapCode) return false;
    if (item.parentSaps.length > 0) {
      return item.parentSaps.includes(parentSapCode);
    }
    return ecnEval.impactCodes.has(parentSapCode);
  });

  if (!structuredItemMatch) {
    return {
      valid: false,
      overrideEcnNo: null,
      overrideEcrNo: null,
      reason: `ECN ${ecnEval.ecnNo} 缺少同一条结构化「替换」审批项以同时证明整机 ${parentSapCode} 及定向替换（${oldSapCode} -> ${newSapCode}），拒绝放行`,
    };
  }

  return {
    valid: true,
    overrideEcnNo: ecnEval.ecnNo,
    overrideEcrNo: ecrCoversPairAndParent && ecr ? ecr.ecrNo : null,
    reason: null,
  };
}

export function doesEcnCoverMassReplaceTarget(
  ecnEval: EcnOverrideEvaluation,
  oldSapCode: string,
  newSapCode: string,
  parentSapCode: string,
): boolean {
  return verifyEcnReplacementScope(ecnEval, oldSapCode, newSapCode, parentSapCode).valid;
}
