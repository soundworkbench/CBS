import type { Database } from '@nocobase/database';
import type {
  SapComplianceLockEvidence,
  SapWritebackOperationType,
} from '../../shared/wave4-readiness/index';
import {
  findBomAncestorsMap,
  MAX_WHERE_USED_ANCESTOR_DEPTH,
} from '../bom-substitute/bom-graph-helpers';
import { buildTxOpts, getOptionalModel, toPlain } from './errors';

/**
 * HARD SECURITY REDLINE:
 * Pure local PLM context loader & Ex-proof / hard-lock / ECR guard helpers.
 * NEVER imports or invokes fetch/http/https/axios and NEVER touches live SAP S/4HANA.
 */
const EX_TAG_TOKENS = new Set(['ex', 'atex', 'iecex', 'ccc-ex', '防爆', '防爆ex', 'ex-proof']);
const EX_TEXT_RE =
  /(?:(?<!非)防爆|\bATEX\b|\bIECEx\b|\bCCC-Ex\b|\bEx[-\s]?(?:ia|ib|ic|d|e|m|p|q|o|nA|t|proof)\b)/i;
const APPROVED_ECR_STATUSES = new Set(['approved', 'converted']);

export interface ExGuardLockRow {
  id: number | null;
  part_sap_code: string;
  parent_sap_code: string | null;
  guard_type: string;
  cert_no: string | null;
  allow_substitute_with_ecr: boolean;
  reason: string;
  lock_version: number;
}

export interface LocalPlmContext {
  partsBySap: Map<string, Record<string, any>>;
  bomRowsByParent: Map<string, Record<string, any>[]>;
  ancestorsBySap: Map<string, string[]>;
  activeExCertsByMaterial: Map<string, Array<{ certNo: string; certType: string }>>;
  locksByPart: Map<string, ExGuardLockRow[]>;
  ecrsByNo: Map<string, Record<string, any>>;
  unavailableSources: string[];
}

export function parseStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((v) => String(v ?? '').trim()).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v ?? '').trim()).filter(Boolean);
    } catch {
      return raw.split(/[,;，；]/).map((s) => s.trim()).filter(Boolean);
    }
  }
  return [];
}

export function hasAutoExSignal(sapCode: string, ctx: LocalPlmContext): boolean {
  if ((ctx.activeExCertsByMaterial.get(sapCode)?.length ?? 0) > 0) return true;
  const part = ctx.partsBySap.get(sapCode);
  if (!part) return false;
  for (const tag of parseStringList(part.compliance_tags_json)) {
    if (EX_TAG_TOKENS.has(tag.toLowerCase()) || EX_TEXT_RE.test(tag)) return true;
  }
  return [part.name, part.spec, part.category, part.custom_attr1].some(
    (f) => typeof f === 'string' && EX_TEXT_RE.test(f),
  );
}

/**
 * Matches explicit `rd_plm_ex_guard_locks` using the exact scope semantics of
 * `bom-substitute/ex-guard-evaluator.ts`:
 * - `local_row`: matches global locks (`parent_sap_code === null`) OR locks whose
 *   `parent_sap_code` is in `[parentSapCode, ...parentAncestors]`. Unrelated assembly
 *   locks do NOT falsely block other non-Ex assemblies.
 * - `global_part`: matches ALL active locks on the part (global or parent-scoped).
 */
export function matchExplicitExLocks(params: {
  scope: 'local_row' | 'global_part';
  primarySapCode: string;
  substituteSapCode?: string;
  parentSapCode?: string;
  parentAncestors: string[];
  ctx: LocalPlmContext;
}): ExGuardLockRow[] {
  const effectiveParentChain = params.parentSapCode
    ? [params.parentSapCode, ...params.parentAncestors]
    : [...params.parentAncestors];
  const parentChainSet = new Set(effectiveParentChain);
  const matched: ExGuardLockRow[] = [];
  const seenKeys = new Set<string>();

  const pushIfNew = (lock: ExGuardLockRow) => {
    const key = `${lock.id ?? 'noid'}::${lock.part_sap_code}::${lock.parent_sap_code ?? '*'}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      matched.push(lock);
    }
  };

  for (const lock of params.ctx.locksByPart.get(params.primarySapCode) ?? []) {
    if (params.scope === 'global_part') {
      pushIfNew(lock);
    } else if (lock.parent_sap_code === null || parentChainSet.has(lock.parent_sap_code)) {
      pushIfNew(lock);
    }
  }

  // Also check explicit locks directly attached to the parent assembly or upward ancestors
  for (const anc of effectiveParentChain) {
    for (const lock of params.ctx.locksByPart.get(anc) ?? []) {
      if (lock.parent_sap_code === null || parentChainSet.has(lock.parent_sap_code)) {
        pushIfNew(lock);
      }
    }
  }

  // And global locks attached to the substitute part itself
  if (params.substituteSapCode) {
    for (const lock of params.ctx.locksByPart.get(params.substituteSapCode) ?? []) {
      if (lock.parent_sap_code === null || parentChainSet.has(lock.parent_sap_code)) {
        pushIfNew(lock);
      }
    }
  }

  return matched;
}

export interface ExSubstitutionGuardVerdict {
  blocked: boolean;
  code: 'EX_HARD_LOCK_FORBIDDEN' | 'EX_PROOF_SUBSTITUTE_BLOCKED' | null;
  reason: string;
  matchedLocks: SapComplianceLockEvidence[];
  verifiedEcr: { ecrNo: string; status: string; safetyImpactFlag: boolean } | null;
}

/**
 * Unified Ex-proof substitution guard matching `ex-guard-evaluator.ts` hard-lock semantics
 * PLUS special-approval ECR verification (`safety_impact_flag === true` + full scope).
 */
export function evaluateExSubstitutionGuard(params: {
  scope: 'local_row' | 'global_part';
  primarySapCode: string;
  substituteSapCode?: string;
  parentSapCode?: string;
  parentAncestors: string[];
  parentExplicitExFlag?: boolean;
  ecrNo: string;
  ctx: LocalPlmContext;
}): ExSubstitutionGuardVerdict {
  const matchedLockRows = matchExplicitExLocks({
    scope: params.scope,
    primarySapCode: params.primarySapCode,
    substituteSapCode: params.substituteSapCode,
    parentSapCode: params.parentSapCode,
    parentAncestors: params.parentAncestors,
    ctx: params.ctx,
  });

  const matchedLocks: SapComplianceLockEvidence[] = matchedLockRows.map((l) => ({
    id: l.id,
    partSapCode: l.part_sap_code,
    parentSapCode: l.parent_sap_code,
    allowSubstituteWithEcr: l.allow_substitute_with_ecr,
    lockVersion: l.lock_version,
  }));

  // 1. Explicit hard lock (`allow_substitute_with_ecr === false`) ALWAYS blocks — ZERO ECR bypass!
  if (matchedLockRows.length > 0) {
    const hardLocks = matchedLockRows.filter((l) => !l.allow_substitute_with_ecr);
    if (hardLocks.length > 0) {
      const first = hardLocks[0]!;
      return {
        blocked: true,
        code: 'EX_HARD_LOCK_FORBIDDEN',
        reason: first.reason
          ? `命中防爆/安规绝对禁替硬锁（不支持 ECR 特批）：${first.reason}`
          : `料号 ${first.part_sap_code} 已配置绝对禁替硬锁（allow_substitute_with_ecr=false），严禁任何 ECR 特批放行`,
        matchedLocks,
        verifiedEcr: null,
      };
    }

    const ecrCheck = verifyExSpecialEcr(
      params.ecrNo,
      {
        primarySapCode: params.primarySapCode,
        substituteSapCode: params.substituteSapCode,
        parentSapCode: params.parentSapCode,
        ancestors: params.parentAncestors,
        isSubstitution: true,
      },
      params.ctx,
    );
    if (!ecrCheck.ok) {
      return {
        blocked: true,
        code: 'EX_PROOF_SUBSTITUTE_BLOCKED',
        reason: `命中可特批防爆禁替锁，需专项 ECR 放行：${ecrCheck.reason}`,
        matchedLocks,
        verifiedEcr: null,
      };
    }
    return {
      blocked: false,
      code: null,
      reason: `已凭防爆专项 ECR ${params.ecrNo} 放行`,
      matchedLocks,
      verifiedEcr: ecrCheck.ecrSummary,
    };
  }

  // 2. Auto Ex-proof protection from compliance certs, tags, or parent/ancestor signals
  const parentChain = [
    ...(params.parentSapCode ? [params.parentSapCode] : []),
    ...params.parentAncestors,
  ];
  const autoProtected =
    Boolean(params.parentExplicitExFlag) ||
    hasAutoExSignal(params.primarySapCode, params.ctx) ||
    parentChain.some((c) => hasAutoExSignal(c, params.ctx)) ||
    (params.substituteSapCode ? hasAutoExSignal(params.substituteSapCode, params.ctx) : false);

  if (!autoProtected) {
    return { blocked: false, code: null, reason: '', matchedLocks: [], verifiedEcr: null };
  }

  const ecrCheck = verifyExSpecialEcr(
    params.ecrNo,
    {
      primarySapCode: params.primarySapCode,
      substituteSapCode: params.substituteSapCode,
      parentSapCode: params.parentSapCode,
      ancestors: params.parentAncestors,
      isSubstitution: true,
    },
    params.ctx,
  );
  if (!ecrCheck.ok) {
    return {
      blocked: true,
      code: 'EX_PROOF_SUBSTITUTE_BLOCKED',
      reason: ecrCheck.reason,
      matchedLocks: [],
      verifiedEcr: null,
    };
  }
  return {
    blocked: false,
    code: null,
    reason: `已凭防爆专项 ECR ${params.ecrNo} 放行`,
    matchedLocks: [],
    verifiedEcr: ecrCheck.ecrSummary,
  };
}

export function collectReferencedSapCodesAndEcrs(
  targetSapCode: string,
  payload: Record<string, unknown>,
): { sapCodes: string[]; ecrNos: string[] } {
  const sapCodes = [targetSapCode];
  const ecrNos: string[] = [];

  if (typeof payload.ex_approval_ecr_no === 'string' && payload.ex_approval_ecr_no.trim()) {
    ecrNos.push(payload.ex_approval_ecr_no.trim());
  }
  if (Array.isArray(payload.items)) {
    for (const item of payload.items) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.child_sap_code === 'string' && rec.child_sap_code.trim()) {
        sapCodes.push(rec.child_sap_code.trim());
      }
      if (typeof rec.substitute_sap_code === 'string' && rec.substitute_sap_code.trim()) {
        sapCodes.push(rec.substitute_sap_code.trim());
      }
      if (typeof rec.ex_approval_ecr_no === 'string' && rec.ex_approval_ecr_no.trim()) {
        ecrNos.push(rec.ex_approval_ecr_no.trim());
      }
    }
  }
  if (Array.isArray(payload.affected_parts)) {
    for (const p of payload.affected_parts) {
      if (!p || typeof p !== 'object') continue;
      const rec = p as Record<string, unknown>;
      if (typeof rec.sap_code === 'string' && rec.sap_code.trim()) sapCodes.push(rec.sap_code.trim());
      if (typeof rec.substitute_sap_code === 'string' && rec.substitute_sap_code.trim()) {
        sapCodes.push(rec.substitute_sap_code.trim());
      }
    }
  }
  return { sapCodes, ecrNos };
}

export async function loadLocalPlmContext(
  db: Database,
  sapCodes: string[],
  ecrNos: string[],
  operationType: SapWritebackOperationType,
  transaction?: unknown,
): Promise<LocalPlmContext> {
  const partsBySap = new Map<string, Record<string, any>>();
  const bomRowsByParent = new Map<string, Record<string, any>[]>();
  let ancestorsBySap = new Map<string, string[]>();
  const activeExCertsByMaterial = new Map<string, Array<{ certNo: string; certType: string }>>();
  const locksByPart = new Map<string, ExGuardLockRow[]>();
  const ecrsByNo = new Map<string, Record<string, any>>();
  const unavailableSources: string[] = [];
  const txOpts = buildTxOpts(transaction, false);

  const uniqueCodes = Array.from(new Set(sapCodes.map((c) => c.trim()).filter(Boolean)));
  const uniqueEcrs = Array.from(new Set(ecrNos.map((c) => c.trim()).filter(Boolean)));

  const bomModel = getOptionalModel(db, 'rd_plm_bom_rows');
  if (operationType === 'update_bom' || operationType === 'release_ecn') {
    if (!bomModel || typeof bomModel.findAll !== 'function') {
      unavailableSources.push('rd_plm_bom_rows');
    } else if (uniqueCodes.length > 0) {
      try {
        for (const r of await bomModel.findAll({ where: { parent_material: uniqueCodes }, ...txOpts })) {
          const plain = toPlain(r);
          const parent = String(plain.parent_material ?? plain.product_id ?? '').trim();
          if (!parent) continue;
          const list = bomRowsByParent.get(parent) ?? [];
          list.push(plain);
          bomRowsByParent.set(parent, list);
        }
        // Reuse canonical 6-level cycle-safe Where-Used ancestor traversal (`child_material` + `sap_code`)
        ancestorsBySap = await findBomAncestorsMap(db, uniqueCodes, {
          maxDepth: MAX_WHERE_USED_ANCESTOR_DEPTH,
          transaction,
        });
      } catch {
        unavailableSources.push('rd_plm_bom_rows');
      }
    }
  }

  const expandedCodes = new Set<string>(uniqueCodes);
  for (const ancList of ancestorsBySap.values()) {
    for (const anc of ancList) expandedCodes.add(anc);
  }
  const allLookupCodes = Array.from(expandedCodes);

  const partsModel = getOptionalModel(db, 'rd_plm_parts');
  if (!partsModel || typeof partsModel.findAll !== 'function') {
    unavailableSources.push('rd_plm_parts');
  } else if (allLookupCodes.length > 0) {
    try {
      for (const r of await partsModel.findAll({ where: { sap_code: allLookupCodes }, ...txOpts })) {
        const plain = toPlain(r);
        const code = String(plain.sap_code ?? '').trim();
        if (code) partsBySap.set(code, plain);
      }
    } catch {
      unavailableSources.push('rd_plm_parts');
    }
  }

  // Real live column on `rd_plm_compliance_certs` is `material`.
  const certsModel = getOptionalModel(db, 'rd_plm_compliance_certs');
  if (!certsModel || typeof certsModel.findAll !== 'function') {
    unavailableSources.push('rd_plm_compliance_certs');
  } else if (allLookupCodes.length > 0) {
    try {
      for (const r of await certsModel.findAll({ where: { material: allLookupCodes }, ...txOpts })) {
        const plain = toPlain(r);
        const status = String(plain.status ?? 'valid').trim().toLowerCase();
        const certType = String(plain.cert_type ?? '').trim();
        const mat = String(plain.material ?? '').trim();
        const certNo = String(plain.cert_no ?? '').trim();
        const isExOrSafety =
          plain.safety_critical === true ||
          certType.includes('防爆') ||
          EX_TEXT_RE.test(certType) ||
          certType.toLowerCase() === 'ex';
        if (mat && status !== 'expired' && isExOrSafety) {
          const list = activeExCertsByMaterial.get(mat) ?? [];
          list.push({ certNo: certNo || `CERT-${mat}`, certType });
          activeExCertsByMaterial.set(mat, list);
        }
      }
    } catch {
      unavailableSources.push('rd_plm_compliance_certs');
    }
  }

  // Preserve full `rd_plm_ex_guard_locks` rows including `parent_sap_code` & `allow_substitute_with_ecr`
  const exLocksModel = getOptionalModel(db, 'rd_plm_ex_guard_locks');
  if (operationType === 'update_bom' || operationType === 'release_ecn') {
    if (!exLocksModel || typeof exLocksModel.findAll !== 'function') {
      unavailableSources.push('rd_plm_ex_guard_locks');
    } else if (allLookupCodes.length > 0) {
      try {
        for (const r of await exLocksModel.findAll({
          where: { part_sap_code: allLookupCodes, status: 'locked' },
          ...txOpts,
        })) {
          const plain = toPlain(r);
          const partCode = String(plain.part_sap_code ?? '').trim();
          if (!partCode) continue;
          const parentRaw = plain.parent_sap_code;
          const parentCode =
            typeof parentRaw === 'string' && parentRaw.trim() ? parentRaw.trim() : null;
          // Fail-closed default: `allow_substitute_with_ecr` defaults to false unless explicitly true
          const lockRow: ExGuardLockRow = {
            id: plain.id !== undefined && plain.id !== null ? Number(plain.id) : null,
            part_sap_code: partCode,
            parent_sap_code: parentCode,
            guard_type: String(plain.guard_type ?? 'ex_proof'),
            cert_no: plain.cert_no ? String(plain.cert_no).trim() : null,
            allow_substitute_with_ecr: plain.allow_substitute_with_ecr === true,
            reason: String(plain.reason ?? '').trim(),
            lock_version: Number(plain.lock_version ?? 1),
          };
          const list = locksByPart.get(partCode) ?? [];
          list.push(lockRow);
          locksByPart.set(partCode, list);
        }
      } catch {
        unavailableSources.push('rd_plm_ex_guard_locks');
      }
    }
  }

  const ecrModel = getOptionalModel(db, 'rd_plm_ecrs');
  if (uniqueEcrs.length > 0) {
    if (!ecrModel || typeof ecrModel.findAll !== 'function') {
      unavailableSources.push('rd_plm_ecrs');
    } else {
      try {
        for (const r of await ecrModel.findAll({ where: { ecr_no: uniqueEcrs }, ...txOpts })) {
          const plain = toPlain(r);
          const ecrNo = String(plain.ecr_no ?? '').trim();
          if (ecrNo) ecrsByNo.set(ecrNo, plain);
        }
      } catch {
        unavailableSources.push('rd_plm_ecrs');
      }
    }
  }

  return {
    partsBySap,
    bomRowsByParent,
    ancestorsBySap,
    activeExCertsByMaterial,
    locksByPart,
    ecrsByNo,
    unavailableSources,
  };
}

export function verifyExSpecialEcr(
  ecrNo: string,
  params: {
    primarySapCode: string;
    substituteSapCode?: string;
    parentSapCode?: string;
    ancestors: string[];
    isSubstitution?: boolean;
  },
  ctx: LocalPlmContext,
): {
  ok: boolean;
  reason: string;
  ecrSummary: { ecrNo: string; status: string; safetyImpactFlag: boolean } | null;
} {
  if (params.isSubstitution && !params.substituteSapCode) {
    return { ok: false, reason: '防爆替代放行必须绑定具体替代料号 substitute_sap_code', ecrSummary: null };
  }
  if (!ecrNo) return { ok: false, reason: '缺少已批准的防爆/安规专项 ECR 编号', ecrSummary: null };
  const rec = ctx.ecrsByNo.get(ecrNo);
  if (!rec) return { ok: false, reason: `ECR 编号 ${ecrNo} 不存在`, ecrSummary: null };
  const status = String(rec.status ?? '').trim().toLowerCase();
  if (!APPROVED_ECR_STATUSES.has(status)) {
    return { ok: false, reason: `ECR ${ecrNo} 当前状态为「${rec.status ?? '未知'}」，未评审通过`, ecrSummary: null };
  }
  if (rec.safety_impact_flag !== true) {
    return {
      ok: false,
      reason: `ECR ${ecrNo} 未勾选安规/防爆专项评估（safety_impact_flag），不可用于防爆替代放行`,
      ecrSummary: null,
    };
  }
  const targetSet = new Set(parseStringList(rec.target_materials_json));
  const affectedSet = new Set(parseStringList(rec.affected_products_json));
  const scopeChain = [
    params.primarySapCode,
    ...(params.parentSapCode ? [params.parentSapCode] : []),
    ...params.ancestors,
  ];
  const coversSource = scopeChain.some((c) => targetSet.has(c) || affectedSet.has(c));
  if (!coversSource) {
    return { ok: false, reason: `ECR ${ecrNo} 未覆盖原物料 ${params.primarySapCode} 或其所属整机范围`, ecrSummary: null };
  }
  if (params.substituteSapCode && !targetSet.has(params.substituteSapCode)) {
    return { ok: false, reason: `ECR ${ecrNo} 的目标物料清单未覆盖替代料 ${params.substituteSapCode}`, ecrSummary: null };
  }
  return {
    ok: true,
    reason: '',
    ecrSummary: { ecrNo, status, safetyImpactFlag: true },
  };
}
