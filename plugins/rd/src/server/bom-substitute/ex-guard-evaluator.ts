import type { Database } from '@nocobase/database';
import type {
  ExGuardEvaluationResult,
  ExGuardLockRecord,
  ExGuardType,
  SubstituteAuditAction,
  SubstituteAuditResult,
  SubstituteScope,
} from '../../shared/bom-substitute/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  findBomAncestors,
  findBomAncestorsMap,
  MAX_WHERE_USED_ANCESTOR_DEPTH,
} from './bom-graph-helpers';
import {
  buildTxOpts,
  parseActorUserIdBigInt,
  sanitizeBomSubstituteActorName,
} from './errors';
import { mapExGuardLockRecord, normalizeOptionalString, toPlain } from './schemas';

export { findBomAncestors, findBomAncestorsMap, MAX_WHERE_USED_ANCESTOR_DEPTH };

const EX_TAG_EXACT_TOKENS = new Set(['ex', 'atex', 'iecex', 'ccc-ex', '防爆', '防爆ex', 'ex-proof']);
const EX_TEXT_PATTERN =
  /(?:防爆|\bATEX\b|\bIECEx\b|\bCCC-Ex\b|\bEx[-\s]?(?:ia|ib|ic|d|e|m|p|q|o|nA|t|proof)\b)/i;
const APPROVED_ECR_STATUSES = new Set(['approved', 'converted']);

export interface PartExSignalSummary {
  matched: boolean;
  signals: string[];
}

export interface EcrVerificationContext {
  primarySapCode: string;
  substituteSapCode?: string | null;
  parentSapCode?: string | null;
  parentAncestors?: readonly string[];
}

export interface EcrVerificationResult {
  valid: boolean;
  status: string | null;
  reason: string | null;
}

export interface EvaluateExGuardParams {
  scope: SubstituteScope;
  parentSapCode?: string | null;
  primarySapCode: string;
  substituteSapCode?: string | null;
  approvalEcrNo?: string | null;
}

export interface ExGuardPrefetchBundle {
  locksByPart: Map<string, ExGuardLockRecord[]>;
  partsBySap: Map<string, Record<string, unknown>>;
  activeCertsByMaterial: Map<string, Record<string, unknown>[]>;
  ecrsByNo: Map<string, Record<string, unknown>>;
  ancestorsBySap: Map<string, string[]>;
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

/**
 * Pure rule: detects Ex-proof signals on a `rd_plm_parts` row via
 * `compliance_tags_json` (`Ex`/`防爆`/`ATEX`/`IECEx`/`CCC-Ex`), `name`, or `custom_attr1`.
 */
export function hasExComplianceSignal(
  part: Record<string, unknown> | null | undefined,
): PartExSignalSummary {
  if (!part) return { matched: false, signals: [] };
  const signals: string[] = [];

  for (const tag of parseJsonStringList(part.compliance_tags_json)) {
    const lower = tag.toLowerCase();
    if (EX_TAG_EXACT_TOKENS.has(lower) || EX_TEXT_PATTERN.test(tag)) {
      signals.push(`合规标签:${tag}`);
    }
  }

  const name = typeof part.name === 'string' ? part.name.trim() : '';
  if (name && (name.includes('防爆') || EX_TEXT_PATTERN.test(name))) {
    signals.push(`物料名称:${name}`);
  }

  const customAttr1 = typeof part.custom_attr1 === 'string' ? part.custom_attr1.trim() : '';
  if (customAttr1 && (customAttr1.includes('防爆') || EX_TEXT_PATTERN.test(customAttr1))) {
    signals.push(`自定义属性:${customAttr1}`);
  }

  return { matched: signals.length > 0, signals };
}

/**
 * Pure rule: active Ex-proof certificate check (status !== 'expired' & Ex/防爆 cert_type).
 */
export function isActiveExComplianceCert(
  cert: Record<string, unknown> | null | undefined,
): boolean {
  if (!cert) return false;
  const status = String(cert.status ?? 'valid').trim().toLowerCase();
  if (status === 'expired') return false;
  const certType = String(cert.cert_type ?? '').trim();
  if (!certType) return false;
  return (
    certType.includes('防爆') ||
    EX_TEXT_PATTERN.test(certType) ||
    certType.toLowerCase() === 'ex'
  );
}

/**
 * Pure ECR verification against `rd_plm_ecrs` record, enforcing both approval status
 * (`approved` / `converted`) AND material/product scope coverage (`target_materials_json`
 * / `affected_products_json`) to prevent unrelated ECR cross-part reuse (P1-2).
 */
export function evaluateApprovedEcrRecord(
  ecrRow: Record<string, unknown> | null | undefined,
  ecrNo: string | null | undefined,
  context: EcrVerificationContext,
): EcrVerificationResult {
  const normalized = normalizeOptionalString(ecrNo, 80);
  if (!normalized) {
    return { valid: false, status: null, reason: '未提供已批准的变更特批 ECR 编号' };
  }
  if (!ecrRow) {
    return { valid: false, status: null, reason: `ECR 编号 ${normalized} 在变更库中不存在，拒绝放行` };
  }

  const status = String(ecrRow.status ?? '').trim();
  if (!APPROVED_ECR_STATUSES.has(status)) {
    return {
      valid: false,
      status,
      reason: `ECR 编号 ${normalized} 当前状态为「${status || '未知'}」，尚未评审通过或转正式 ECN`,
    };
  }

  const targetMaterials = parseJsonStringList(ecrRow.target_materials_json);
  const affectedProducts = parseJsonStringList(ecrRow.affected_products_json);
  const targetSet = new Set(targetMaterials);
  const affectedSet = new Set(affectedProducts);

  const primaryCode = context.primarySapCode.trim();
  const substituteCode = normalizeOptionalString(context.substituteSapCode, 80);
  const parentCode = normalizeOptionalString(context.parentSapCode, 80);
  const ancestorChain = [
    ...(parentCode ? [parentCode] : []),
    ...(context.parentAncestors ?? []),
  ];

  const coversPrimaryOrSub =
    targetSet.has(primaryCode) ||
    (substituteCode !== null && targetSet.has(substituteCode));
  const coversParentOrAncestor = ancestorChain.some(
    (code) => targetSet.has(code) || affectedSet.has(code),
  );

  if (!coversPrimaryOrSub && !coversParentOrAncestor) {
    return {
      valid: false,
      status,
      reason: `ECR 编号 ${normalized} 的目标物料/受影响成品清单未覆盖主料 ${primaryCode}${parentCode ? ` 或整机 ${parentCode}` : ''}，禁止跨物料复用特批变更单`,
    };
  }

  return { valid: true, status, reason: null };
}

export async function verifyApprovedEcr(
  db: Database,
  ecrNo: string | null | undefined,
  context: EcrVerificationContext,
  transaction?: unknown,
): Promise<EcrVerificationResult> {
  const normalized = normalizeOptionalString(ecrNo, 80);
  if (!normalized) {
    return { valid: false, status: null, reason: '未提供已批准的变更特批 ECR 编号' };
  }
  const ecrCol = db.getCollection('rd_plm_ecrs');
  if (!ecrCol?.model) {
    return {
      valid: false,
      status: null,
      reason: `系统未能核验 ECR 编号 ${normalized}（变更表未注册）`,
    };
  }
  const found = await ecrCol.model.findOne({
    where: { ecr_no: normalized },
    ...buildTxOpts(transaction),
  });
  return evaluateApprovedEcrRecord(found ? toPlain(found) : null, normalized, context);
}

export async function recordSubstituteAudit(
  db: Database,
  entry: {
    action: SubstituteAuditAction;
    parent_sap_code?: string | null;
    primary_sap_code: string;
    substitute_sap_code?: string | null;
    result: SubstituteAuditResult;
    block_reason?: string | null;
    actor: WorkbenchActor;
    actorRoles?: readonly string[];
  },
  transaction?: unknown,
): Promise<void> {
  const auditCol = db.getCollection('rd_plm_substitute_audits');
  if (!auditCol?.model) return;
  await auditCol.model.create(
    {
      action: entry.action,
      parent_sap_code: normalizeOptionalString(entry.parent_sap_code, 80),
      primary_sap_code: entry.primary_sap_code,
      substitute_sap_code: normalizeOptionalString(entry.substitute_sap_code, 80),
      result: entry.result,
      block_reason: normalizeOptionalString(entry.block_reason, 1000),
      actor_user_id: parseActorUserIdBigInt(entry.actor.userId),
      actor_name: sanitizeBomSubstituteActorName(entry.actor.name, entry.actorRoles),
      created_at: new Date(),
    },
    buildTxOpts(transaction),
  );
}

/**
 * Batch-prefetches `rd_plm_ex_guard_locks`, `rd_plm_parts`, `rd_plm_compliance_certs`,
 * and `rd_plm_ecrs` in 4 bounded indexed queries (eliminating N+1 loops).
 */
export async function prefetchExGuardBundle(
  db: Database,
  input: {
    partCodes: readonly string[];
    lockPartCodes: readonly string[];
    ecrNos?: readonly string[];
    ancestorsBySap?: Map<string, string[]>;
  },
  transaction?: unknown,
): Promise<ExGuardPrefetchBundle> {
  const txOpts = buildTxOpts(transaction);
  const uniqueParts = Array.from(new Set(input.partCodes.map((s) => s.trim()).filter(Boolean)));
  const uniqueLockParts = Array.from(
    new Set(input.lockPartCodes.map((s) => s.trim()).filter(Boolean)),
  );
  const uniqueEcrs = Array.from(
    new Set((input.ecrNos ?? []).map((s) => s.trim()).filter(Boolean)),
  );

  const locksByPart = new Map<string, ExGuardLockRecord[]>();
  const partsBySap = new Map<string, Record<string, unknown>>();
  const activeCertsByMaterial = new Map<string, Record<string, unknown>[]>();
  const ecrsByNo = new Map<string, Record<string, unknown>>();

  const locksCol = db.getCollection('rd_plm_ex_guard_locks');
  const partsCol = db.getCollection('rd_plm_parts');
  const certsCol = db.getCollection('rd_plm_compliance_certs');
  const ecrsCol = db.getCollection('rd_plm_ecrs');

  const [rawLocks, rawParts, rawCerts, rawEcrs] = await Promise.all([
    locksCol?.model && uniqueLockParts.length > 0
      ? locksCol.model.findAll({
          where: { part_sap_code: uniqueLockParts, status: 'locked' },
          ...txOpts,
        })
      : Promise.resolve([]),
    partsCol?.model && uniqueParts.length > 0
      ? partsCol.model.findAll({ where: { sap_code: uniqueParts }, ...txOpts })
      : Promise.resolve([]),
    certsCol?.model && uniqueParts.length > 0
      ? certsCol.model.findAll({ where: { material: uniqueParts }, ...txOpts })
      : Promise.resolve([]),
    ecrsCol?.model && uniqueEcrs.length > 0
      ? ecrsCol.model.findAll({ where: { ecr_no: uniqueEcrs }, ...txOpts })
      : Promise.resolve([]),
  ]);

  for (const raw of rawLocks) {
    const mapped = mapExGuardLockRecord(raw);
    const list = locksByPart.get(mapped.part_sap_code);
    if (list) list.push(mapped);
    else locksByPart.set(mapped.part_sap_code, [mapped]);
  }
  for (const raw of rawParts) {
    const plain = toPlain(raw);
    const code = normalizeOptionalString(plain.sap_code, 80);
    if (code) partsBySap.set(code, plain);
  }
  for (const raw of rawCerts) {
    const plain = toPlain(raw);
    if (String(plain.status ?? 'valid').toLowerCase() === 'expired') continue;
    const mat = normalizeOptionalString(plain.material, 80);
    if (!mat) continue;
    const list = activeCertsByMaterial.get(mat);
    if (list) list.push(plain);
    else activeCertsByMaterial.set(mat, [plain]);
  }
  for (const raw of rawEcrs) {
    const plain = toPlain(raw);
    const no = normalizeOptionalString(plain.ecr_no, 80);
    if (no) ecrsByNo.set(no, plain);
  }

  return {
    locksByPart,
    partsBySap,
    activeCertsByMaterial,
    ecrsByNo,
    ancestorsBySap: input.ancestorsBySap ?? new Map<string, string[]>(),
  };
}

/**
 * Pure single-source-of-truth Ex-proof guard evaluator over prefetched data (P0-1, P0-3, P1-2).
 */
export function evaluateExGuardFromPrefetch(
  params: EvaluateExGuardParams,
  bundle: ExGuardPrefetchBundle,
): ExGuardEvaluationResult {
  const parentSapCode = normalizeOptionalString(params.parentSapCode, 80);
  const primarySapCode = params.primarySapCode.trim();
  const substituteSapCode = normalizeOptionalString(params.substituteSapCode, 80);
  const approvalEcrNo = normalizeOptionalString(params.approvalEcrNo, 80);

  const parentAncestors =
    params.scope === 'local_row' && parentSapCode
      ? (bundle.ancestorsBySap.get(parentSapCode) ?? [])
      : [];
  const effectiveParentChain = parentSapCode ? [parentSapCode, ...parentAncestors] : [];
  const parentChainSet = new Set(effectiveParentChain);

  const partAncestors =
    params.scope === 'global_part'
      ? (bundle.ancestorsBySap.get(primarySapCode) ?? [])
      : [];

  // 1. Explicit locks in rd_plm_ex_guard_locks (matching global locks, direct parent, OR upward ancestors!)
  const allLockedForPart = bundle.locksByPart.get(primarySapCode) ?? [];
  const matchedLocks = allLockedForPart.filter((lock) => {
    if (params.scope === 'global_part') return true;
    return lock.parent_sap_code === null || parentChainSet.has(lock.parent_sap_code);
  });

  const ecrContext: EcrVerificationContext = {
    primarySapCode,
    substituteSapCode,
    parentSapCode,
    parentAncestors: params.scope === 'local_row' ? parentAncestors : partAncestors,
  };
  const ecrRow = approvalEcrNo ? bundle.ecrsByNo.get(approvalEcrNo) : null;

  if (matchedLocks.length > 0) {
    const primaryLock = matchedLocks[0]!;
    const allowWithEcr = matchedLocks.every((l) => l.allow_substitute_with_ecr);
    const certNo = matchedLocks.find((l) => l.cert_no)?.cert_no ?? null;
    const guardType: ExGuardType = primaryLock.guard_type;
    const matchedLockIds = matchedLocks.map((l) => l.id);

    if (!allowWithEcr) {
      const ancestorNote =
        params.scope === 'local_row' &&
        primaryLock.parent_sap_code &&
        primaryLock.parent_sap_code !== parentSapCode
          ? `（经多级 BOM 向上追溯命中防爆整机 ${primaryLock.parent_sap_code} 禁替锁）`
          : '';
      const globalNote =
        params.scope === 'global_part' && primaryLock.parent_sap_code
          ? `（料号 ${primarySapCode} 在防爆整机 ${primaryLock.parent_sap_code} 已配置禁替锁，禁止全局替代；请改用非防爆机型的行级局部替代）`
          : '';
      return {
        blocked: true,
        triggered: true,
        source: 'explicit_lock',
        guard_type: guardType,
        cert_no: certNo,
        allow_substitute_with_ecr: false,
        approved_ecr_no: null,
        reason: primaryLock.reason
          ? `命中防爆/安规禁替硬锁：${primaryLock.reason}${ancestorNote}${globalNote}`
          : `料号 ${primarySapCode} 已配置绝对禁替锁（不支持 ECR 特批），禁止建立替代关系${ancestorNote}${globalNote}`,
        matched_lock_ids: matchedLockIds,
      };
    }

    const ecrCheck = evaluateApprovedEcrRecord(ecrRow, approvalEcrNo, ecrContext);
    if (!ecrCheck.valid) {
      return {
        blocked: true,
        triggered: true,
        source: 'explicit_lock',
        guard_type: guardType,
        cert_no: certNo,
        allow_substitute_with_ecr: true,
        approved_ecr_no: null,
        reason: `命中防爆/安规禁替锁（需已批准 ECR 特批放行）：${ecrCheck.reason}`,
        matched_lock_ids: matchedLockIds,
      };
    }

    return {
      blocked: false,
      triggered: true,
      source: 'explicit_lock',
      guard_type: guardType,
      cert_no: certNo,
      allow_substitute_with_ecr: true,
      approved_ecr_no: approvalEcrNo,
      reason: `已凭核验通过的变更单 ${approvalEcrNo} 特批放行`,
      matched_lock_ids: matchedLockIds,
    };
  }

  // 2. Auto-fallback: check Ex compliance signals & active Ex certs across primary + parent + ALL upward ancestors (P0-1 & P0-3)
  let autoSource: 'part_compliance' | 'compliance_cert' | 'none' = 'none';
  let autoCertNo: string | null = null;
  let autoReason: string | null = null;

  const primarySignal = hasExComplianceSignal(bundle.partsBySap.get(primarySapCode));
  const primaryExCert = (bundle.activeCertsByMaterial.get(primarySapCode) ?? []).find(
    isActiveExComplianceCert,
  );

  const ancestorsToInspect =
    params.scope === 'local_row' ? effectiveParentChain : partAncestors;

  let hitAncestorSignal: { code: string; signals: string[] } | null = null;
  let hitAncestorExCert: { code: string; certNo: string | null } | null = null;

  for (const ancCode of ancestorsToInspect) {
    if (!hitAncestorSignal) {
      const sig = hasExComplianceSignal(bundle.partsBySap.get(ancCode));
      if (sig.matched) hitAncestorSignal = { code: ancCode, signals: sig.signals };
    }
    if (!hitAncestorExCert) {
      const cert = (bundle.activeCertsByMaterial.get(ancCode) ?? []).find(isActiveExComplianceCert);
      if (cert) {
        hitAncestorExCert = {
          code: ancCode,
          certNo: normalizeOptionalString(cert.cert_no, 120),
        };
      }
    }
    if (hitAncestorSignal && hitAncestorExCert) break;
  }

  if (primarySignal.matched || hitAncestorSignal) {
    autoSource = 'part_compliance';
    const parts: string[] = [];
    if (primarySignal.matched) {
      parts.push(`主料 ${primarySapCode}(${primarySignal.signals.join('/')})`);
    }
    if (hitAncestorSignal) {
      const roleLabel =
        params.scope === 'global_part'
          ? `上游防爆整机 ${hitAncestorSignal.code}`
          : hitAncestorSignal.code === parentSapCode
            ? `父整机 ${hitAncestorSignal.code}`
            : `多级上游防爆整机 ${hitAncestorSignal.code}`;
      parts.push(`${roleLabel}(${hitAncestorSignal.signals.join('/')})`);
    }
    autoReason = `自动触发防爆隔离护栏（${parts.join('；')}），禁止未经已批准 ECR 直接替代`;
  } else if (primaryExCert) {
    autoSource = 'compliance_cert';
    autoCertNo = normalizeOptionalString(primaryExCert.cert_no, 120);
    autoReason = `主料 ${primarySapCode} 关联有效防爆认证证书 ${autoCertNo ?? ''}，禁止未经已批准 ECR 直接替代`;
  } else if (hitAncestorExCert) {
    // P0-3: Any active Ex cert on parent or upward ancestor unconditionally triggers Ex guard
    autoSource = 'compliance_cert';
    autoCertNo = hitAncestorExCert.certNo;
    const label =
      hitAncestorExCert.code === parentSapCode
        ? `父整机 ${hitAncestorExCert.code}`
        : `上游防爆整机 ${hitAncestorExCert.code}`;
    autoReason = `${label} 持有效防爆认证证书 ${autoCertNo ?? ''}，禁止未经已批准 ECR 直接替代`;
  }

  if (autoSource === 'none') {
    return {
      blocked: false,
      triggered: false,
      source: 'none',
      guard_type: null,
      cert_no: null,
      allow_substitute_with_ecr: true,
      approved_ecr_no: null,
      reason: null,
      matched_lock_ids: [],
    };
  }

  const ecrCheck = evaluateApprovedEcrRecord(ecrRow, approvalEcrNo, ecrContext);
  if (!ecrCheck.valid) {
    return {
      blocked: true,
      triggered: true,
      source: autoSource,
      guard_type: 'ex_proof_cdf',
      cert_no: autoCertNo,
      allow_substitute_with_ecr: true,
      approved_ecr_no: null,
      reason: `${autoReason}（${ecrCheck.reason}）`,
      matched_lock_ids: [],
    };
  }

  return {
    blocked: false,
    triggered: true,
    source: autoSource,
    guard_type: 'ex_proof_cdf',
    cert_no: autoCertNo,
    allow_substitute_with_ecr: true,
    approved_ecr_no: approvalEcrNo,
    reason: `已凭核验通过的变更单 ${approvalEcrNo} 特批放行`,
    matched_lock_ids: [],
  };
}

/**
 * Full DB-backed Ex-proof guard evaluation with cycle-safe multi-level upward BOM traversal
 * and batched indexed reads (P0-1, P0-3, P1-2).
 */
export async function evaluateExGuard(
  db: Database,
  params: EvaluateExGuardParams,
  options: { transaction?: unknown } = {},
): Promise<ExGuardEvaluationResult> {
  const tx = options.transaction;
  const parentSapCode = normalizeOptionalString(params.parentSapCode, 80);
  const primarySapCode = params.primarySapCode.trim();
  const approvalEcrNo = normalizeOptionalString(params.approvalEcrNo, 80);

  const ancestorSeeds =
    params.scope === 'local_row' && parentSapCode ? [parentSapCode] : [primarySapCode];
  const ancestorsBySap = await findBomAncestorsMap(db, ancestorSeeds, { transaction: tx });
  const discoveredAncestors = ancestorSeeds.flatMap((s) => ancestorsBySap.get(s) ?? []);

  const bundle = await prefetchExGuardBundle(
    db,
    {
      partCodes: [primarySapCode, ...(parentSapCode ? [parentSapCode] : []), ...discoveredAncestors],
      lockPartCodes: [primarySapCode],
      ecrNos: approvalEcrNo ? [approvalEcrNo] : [],
      ancestorsBySap,
    },
    tx,
  );

  return evaluateExGuardFromPrefetch(params, bundle);
}
