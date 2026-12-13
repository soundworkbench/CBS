import type {
  BomHealthGrade,
  BomRiskFlag,
  BomRiskSeverity,
  CostShareBand,
  CostVarianceBand,
} from '../../shared/bom-rollup/index';
import { evaluateApprovedEcrRecord } from '../bom-substitute/ex-guard-evaluator';
import type { LeafOccurrence } from './bom-graph-engine';
import { normalizeOptionalString, roundMoney, roundPct } from './schemas';

export * from './bom-graph-engine';

const INACTIVE_AVL_STATUSES = new Set([
  'restricted',
  'inactive',
  'suspended',
  'retired',
  'disqualified',
  'blocked',
  'pending_ecn',
  'disabled',
  'obsolete',
]);

const EX_TAG_EXACT_TOKENS = new Set([
  'ex',
  'atex',
  'iecex',
  'ccc-ex',
  '防爆',
  '防爆ex',
  'ex-proof',
]);

const EX_TEXT_PATTERN =
  /(?:防爆|\bATEX\b|\bIECEx\b|\bCCC-Ex\b|\bEx[-\s]?(?:ia|ib|ic|d|e|m|p|q|o|nA|t|proof)\b)/i;

const EOL_LIFECYCLES = new Set(['已停用', '已停用/冻结', '停产', 'eol', 'obsolete']);

export function parseJsonList(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function parseJsonStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item ?? '').trim()).filter(Boolean);
      }
    } catch {
      return raw
        .split(/[,;，；]/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}

export function countValidAvlSuppliers(avlRaw: unknown): number {
  const entries = parseJsonList(avlRaw);
  const validVendors = new Set<string>();
  for (const item of entries) {
    if (typeof item === 'string') {
      const trimmed = item.trim().toLowerCase();
      if (trimmed) validVendors.add(trimmed);
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const status = String(obj.status ?? 'approved').trim().toLowerCase();
    if (INACTIVE_AVL_STATUSES.has(status)) continue;
    const vendor = String(obj.vendor ?? obj.supplier ?? obj.name ?? '').trim().toLowerCase();
    if (vendor) validVendors.add(vendor);
  }
  return validVendors.size;
}

export function isPartEolOrFrozen(part: Record<string, unknown> | undefined): boolean {
  if (!part) return false;
  if (Boolean(part.is_marked_for_deletion) || Boolean(part.sap_deletion_flag)) return true;
  const reuseGrade = String(part.reuse_grade ?? '').trim();
  const preferredGrade = String(part.preferred_grade ?? '').trim();
  if (reuseGrade === '停产禁选' || preferredGrade === '停产禁选') return true;
  const lifecycle = String(part.lifecycle ?? '').trim().toLowerCase();
  return EOL_LIFECYCLES.has(lifecycle);
}

export function isPartCbbReuse(part: Record<string, unknown> | undefined): boolean {
  if (!part) return false;
  if (Boolean(part.is_cbb)) return true;
  const reuseGrade = String(part.reuse_grade ?? '').trim().toUpperCase();
  const preferredGrade = String(part.preferred_grade ?? '').trim().toUpperCase();
  return reuseGrade.includes('CBB') || preferredGrade === 'CBB' || preferredGrade.includes('CBB');
}

export function detectPartExSignals(part: Record<string, unknown> | undefined): string[] {
  if (!part) return [];
  const signals: string[] = [];

  for (const tag of parseJsonStringList(part.compliance_tags_json)) {
    const lower = tag.toLowerCase();
    if (EX_TAG_EXACT_TOKENS.has(lower) || EX_TEXT_PATTERN.test(tag)) {
      signals.push(`合规标签:${tag}`);
    }
  }

  const name = typeof part.name === 'string' ? part.name.trim() : '';
  if (name && (name.includes('防爆') || EX_TEXT_PATTERN.test(name))) {
    signals.push(`防爆命名:${name}`);
  }

  const customAttr1 = typeof part.custom_attr1 === 'string' ? part.custom_attr1.trim() : '';
  if (customAttr1 && (customAttr1.includes('防爆') || EX_TEXT_PATTERN.test(customAttr1))) {
    signals.push(`自定义属性:${customAttr1}`);
  }

  return signals;
}

/**
 * Evaluates Ex-guard locks and effective substitutes per actual BOM row occurrence
 * (honoring `bom_row_id`, direct parent / ancestor chain, Ex-guard hard prohibition,
 * ECR approval status, Ex global-substitute isolation, and substitute part EOL status).
 */
export function evaluateLeafOccurrenceRisks(params: {
  sapCode: string;
  occurrences: readonly LeafOccurrence[];
  partsByCode: ReadonlyMap<string, Record<string, any>>;
  exLocksByPart: ReadonlyMap<string, Record<string, any>[]>;
  subsByPrimary: ReadonlyMap<string, Record<string, any>[]>;
  ecrsByNo: ReadonlyMap<string, Record<string, any>>;
  hasEcrTable: boolean;
  nowMs: number;
}): {
  isExCritical: boolean;
  exSignals: string[];
  effectiveSubstituteCount: number;
} {
  const {
    sapCode,
    occurrences,
    partsByCode,
    exLocksByPart,
    subsByPrimary,
    ecrsByNo,
    hasEcrTable,
    nowMs,
  } = params;

  const part = partsByCode.get(sapCode);
  const partExSignals = detectPartExSignals(part);
  const allLocksForPart = exLocksByPart.get(sapCode) ?? [];
  const allSubsForPart = subsByPrimary.get(sapCode) ?? [];

  const mergedSignals = new Set<string>(partExSignals);
  let anyExCritical = partExSignals.length > 0;
  let minEffectiveSubCount = occurrences.length > 0 ? Number.POSITIVE_INFINITY : 0;

  for (const occ of occurrences) {
    const ancestorSet = new Set<string>(occ.ancestorChain);

    const matchedLocks = allLocksForPart.filter((lock) => {
      const status = String(lock.status ?? 'locked').trim().toLowerCase();
      if (status !== 'locked') return false;
      const lockParent = normalizeOptionalString(lock.parent_sap_code, 80);
      return lockParent === null || ancestorSet.has(lockParent);
    });

    for (const l of matchedLocks) {
      anyExCritical = true;
      mergedSignals.add(
        `禁替锁:${String(l.guard_type ?? 'ex_proof_cdf')}${l.cert_no ? `(${l.cert_no})` : ''}`,
      );
    }

    let branchExProtected = matchedLocks.length > 0 || partExSignals.length > 0;
    if (!branchExProtected) {
      for (const anc of occ.ancestorChain) {
        if (detectPartExSignals(partsByCode.get(anc)).length > 0) {
          branchExProtected = true;
          break;
        }
      }
    }

    const hardBlocked = matchedLocks.some((l) => !Boolean(l.allow_substitute_with_ecr));
    if (hardBlocked) {
      minEffectiveSubCount = 0;
      continue;
    }

    const requiresApprovedEcr = matchedLocks.length > 0;
    const validSubCodes = new Set<string>();

    for (const sub of allSubsForPart) {
      const status = String(sub.status ?? '').trim().toLowerCase();
      if (status !== 'active') continue;

      if (sub.effective_from) {
        const fromMs = Date.parse(String(sub.effective_from));
        if (!Number.isNaN(fromMs) && nowMs < fromMs) continue;
      }
      if (sub.effective_to) {
        const toMs = Date.parse(String(sub.effective_to));
        if (!Number.isNaN(toMs) && nowMs > toMs) continue;
      }

      const subCode = normalizeOptionalString(sub.substitute_sap_code, 80);
      if (!subCode || subCode === sapCode) continue;

      const subPart = partsByCode.get(subCode);
      if (subPart && isPartEolOrFrozen(subPart)) continue;

      const scope = String(sub.scope ?? 'local_row').trim();
      if (scope === 'global_part') {
        if (branchExProtected) continue;
      } else {
        const subRowId =
          sub.bom_row_id !== null && sub.bom_row_id !== undefined && sub.bom_row_id !== ''
            ? Number(sub.bom_row_id)
            : null;
        if (subRowId !== null) {
          if (occ.bomRowId === null || occ.bomRowId !== subRowId) continue;
        }
        const subParent = normalizeOptionalString(sub.parent_sap_code, 80);
        if (subParent && subParent !== occ.parentMaterial && !ancestorSet.has(subParent)) {
          continue;
        }
      }

      if (requiresApprovedEcr) {
        // Fail-closed: if rd_plm_ecrs table is unavailable, NEVER approve an ECR without verification
        if (!hasEcrTable) continue;
        const ecrNo = normalizeOptionalString(sub.approval_ecr_no, 80);
        if (!ecrNo) continue;
        const ecrRow = ecrsByNo.get(ecrNo) ?? null;
        const ecrCheck = evaluateApprovedEcrRecord(ecrRow, ecrNo, {
          primarySapCode: sapCode,
          substituteSapCode: subCode,
          parentSapCode: occ.parentMaterial,
          parentAncestors: occ.ancestorChain.slice(0, -1),
        });
        if (!ecrCheck.valid) continue;
      }

      validSubCodes.add(subCode);
    }

    if (validSubCodes.size < minEffectiveSubCount) {
      minEffectiveSubCount = validSubCodes.size;
    }
  }

  return {
    isExCritical: anyExCritical,
    exSignals: Array.from(mergedSignals),
    effectiveSubstituteCount: Number.isFinite(minEffectiveSubCount) ? minEffectiveSubCount : 0,
  };
}

export function classifyCostShareBand(sharePct: number): CostShareBand {
  if (sharePct >= 25) return 'high';
  if (sharePct >= 10) return 'medium';
  return 'low';
}

export function classifyCostVarianceBand(variancePct: number | null): CostVarianceBand {
  if (variancePct === null || !Number.isFinite(variancePct)) return 'unbaselined';
  if (variancePct <= -10) return 'under_target';
  if (variancePct <= 0) return 'on_target';
  if (variancePct <= 10) return 'over_minor';
  return 'over_major';
}

export function classifyRiskSeverity(flags: readonly BomRiskFlag[]): BomRiskSeverity {
  if (flags.includes('eol_frozen')) return 'critical';
  if (flags.includes('single_source') && flags.includes('ex_critical')) return 'critical';
  if (flags.includes('single_source')) return 'high';
  if (flags.includes('ex_critical')) return 'medium';
  if (flags.includes('missing_cost')) return 'low';
  return 'healthy';
}

export function severityRank(severity: BomRiskSeverity): number {
  switch (severity) {
    case 'critical':
      return 0;
    case 'high':
      return 1;
    case 'medium':
      return 2;
    case 'low':
      return 3;
    case 'healthy':
      return 4;
  }
}

export function computeBomHealthScore(metrics: {
  uniqueLeafParts: number;
  eolPartCount: number;
  singleSourceCount: number;
  exCriticalCount: number;
  exCompoundedRiskCount: number;
  costCoveragePct: number;
  cycleDetected: boolean;
  emptyOrMissingBom?: boolean;
}): { riskScore: number; healthGrade: BomHealthGrade } {
  if (metrics.emptyOrMissingBom || metrics.uniqueLeafParts <= 0) {
    return { riskScore: 0, healthGrade: 'D' };
  }

  let penalty = 0;
  penalty += Math.min(45, metrics.eolPartCount * 15);

  const singleRatio = metrics.singleSourceCount / metrics.uniqueLeafParts;
  const singlePenalty =
    metrics.singleSourceCount > 0
      ? Math.min(30, Math.round(singleRatio * 20) + Math.min(10, metrics.singleSourceCount * 2))
      : 0;
  penalty += singlePenalty;

  const uncoveredRatio = Math.max(0, 100 - metrics.costCoveragePct) / 100;
  penalty += Math.min(15, Math.round(uncoveredRatio * 15));

  penalty += Math.min(10, metrics.exCompoundedRiskCount * 5 + Math.min(4, metrics.exCriticalCount));

  if (metrics.cycleDetected) {
    penalty += 10;
  }

  const riskScore = Math.max(0, Math.min(100, Math.round(100 - penalty)));
  const healthGrade: BomHealthGrade =
    riskScore >= 85 ? 'A' : riskScore >= 70 ? 'B' : riskScore >= 50 ? 'C' : 'D';
  return { riskScore, healthGrade };
}

export function computeVariance(
  rolledUpCost: number,
  targetCost: number | null,
): { varianceCny: number | null; variancePct: number | null } {
  if (targetCost === null) {
    return { varianceCny: null, variancePct: null };
  }
  const varianceCny = roundMoney(rolledUpCost - targetCost);
  if (targetCost <= 0) {
    return { varianceCny, variancePct: rolledUpCost > 0 ? 100 : 0 };
  }
  return {
    varianceCny,
    variancePct: roundPct(((rolledUpCost - targetCost) / targetCost) * 100),
  };
}
