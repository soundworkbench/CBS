import type {
  SapBomItemAction,
  SapComplianceLockEvidence,
  SapComplianceSnapshot,
  SapDryRunBomDiffItem,
  SapDryRunDiff,
  SapDryRunFieldDiff,
  SapValidationErrorItem,
  SapWritebackOperationType,
} from '../../shared/wave4-readiness/index';
import { containsPiiOrPrivatePath, redactPiiInText } from './errors';
import { sanitizeSapPayload } from './sap-writeback-validator';

const SAFE_CODE_RE = /^[A-Za-z0-9._-]{1,80}$/;
const SAFE_UNIT_RE = /^[A-Za-z0-9\u4e00-\u9fa5/_-]{1,16}$/;
const SAFE_RISK_FLAG_RE = /^[A-Z0-9_]{1,64}(?::[A-Za-z0-9._-]{1,64})?$/;
const SAFE_CERT_NO_RE = /^[A-Za-z0-9._\-\u4e00-\u9fa5]{1,80}$/;
const SAFE_ERROR_FIELD_RE = /^[A-Za-z0-9._[\]-]{1,120}$/;
const SAFE_ERROR_CODE_RE = /^[A-Z0-9_]{1,64}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLANT_RE = /^[A-Za-z0-9_-]{2,20}$/;
const REV_RE = /^[A-Z0-9][A-Za-z0-9._-]{0,15}$/;
const ECN_NO_RE = /^ECN-[A-Za-z0-9._-]{1,60}$/i;
const MATERIAL_TYPES = new Set(['FERT', 'HALB', 'HAWA', 'ROH']);
const ECR_STATUSES = new Set(['draft', 'evaluating', 'approved', 'rejected', 'converted']);
const KNOWN_LIFECYCLES = new Set(['WIP', '变更中', '已发布', '已停用', '已停用/冻结', '已作废', 'obsolete', 'frozen']);

const ALLOWED_DIFF_FIELDS = new Set([
  'name',
  'product_type',
  'product_group',
  'base_unit',
  'rev',
  'ecn_no',
  'effective_date',
  'affected_parts_count',
  'substitutions',
]);
const ALLOWED_CHANGE_TYPES = new Set(['add', 'modify', 'unchanged', 'blocked']);
const ALLOWED_BOM_ACTIONS = new Set(['add', 'update', 'delete', 'replace']);

/**
 * Validates an ASCII business identifier/code while ALWAYS rejecting any PII pattern
 * (e.g. 11-digit CN mobile numbers, Feishu `ou_`/`on_` IDs, private IPv4s, emails, paths).
 */
function safeBusinessCode(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s || containsPiiOrPrivatePath(s)) return '';
  return SAFE_CODE_RE.test(s) ? s : '';
}

function safeUnitCode(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s || containsPiiOrPrivatePath(s)) return '';
  return SAFE_UNIT_RE.test(s) ? s : '';
}

function safeIsoTimestamp(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const s = raw.trim().slice(0, 40);
  if (!s || Number.isNaN(Date.parse(s))) return '';
  return s;
}

function safeLifecycleLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || containsPiiOrPrivatePath(s)) return null;
  return KNOWN_LIFECYCLES.has(s) ? s : null;
}

/**
 * Field-aware business-type projection for `localPlmValue` / `proposedSapValue`.
 * - Rejects all objects/arrays (unknown nested shapes -> `null`).
 * - Rejects PII patterns (mobile, Feishu `ou_`/`on_`, email, private paths/IPs).
 * - Suppresses unvalidated free-text `name` on malformed legacy records.
 */
function projectSafeDiffValue(
  field: string,
  raw: unknown,
  isLegacyPayload: boolean,
): string | number | boolean | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object') return null;

  if (field === 'affected_parts_count') {
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : null;
  }
  if (field === 'product_type') {
    const s = String(raw).trim();
    return MATERIAL_TYPES.has(s) ? s : null;
  }
  if (field === 'effective_date') {
    const s = String(raw).trim();
    if (!s || containsPiiOrPrivatePath(s)) return null;
    if (ISO_DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))) return s;
    return safeIsoTimestamp(s) || null;
  }
  if (field === 'rev') {
    const s = safeBusinessCode(raw);
    return REV_RE.test(s) ? s : null;
  }
  if (field === 'ecn_no') {
    const s = safeBusinessCode(raw);
    return ECN_NO_RE.test(s) ? s : null;
  }
  if (field === 'base_unit') {
    return safeUnitCode(raw) || null;
  }
  if (field === 'product_group') {
    const s = safeBusinessCode(raw);
    return s ? s.slice(0, 32) : null;
  }
  if (field === 'substitutions') {
    if (typeof raw !== 'string') return null;
    const safePairs = raw
      .split(';')
      .map((seg) => seg.trim())
      .map((seg) => {
        const parts = seg.split('->').map((p) => p.trim());
        const from = safeBusinessCode(parts[0]);
        const to = parts[1] === '(缺失)' ? '(缺失)' : safeBusinessCode(parts[1]);
        return from && to ? `${from} -> ${to}` : '';
      })
      .filter(Boolean);
    return safePairs.length > 0 ? safePairs.join('; ') : null;
  }
  if (field === 'name') {
    if (isLegacyPayload || typeof raw !== 'string') return null;
    const s = raw.trim();
    if (!s || containsPiiOrPrivatePath(s)) return null;
    return s.slice(0, 160);
  }
  return null;
}

/**
 * Strictly projects a persisted `SapComplianceSnapshot` for HTTP response display.
 * Strips any unknown/nested keys and rejects PII patterns in every identifier field.
 */
export function projectSafeComplianceSnapshot(raw: unknown): SapComplianceSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;

  const checkedPartCodes = Array.isArray(s.checkedPartCodes)
    ? s.checkedPartCodes.map(safeBusinessCode).filter(Boolean).slice(0, 200)
    : [];

  const partSnapshots = Array.isArray(s.partSnapshots)
    ? s.partSnapshots
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object' && !Array.isArray(p)))
        .map((p) => ({
          sapCode: safeBusinessCode(p.sapCode),
          lifecycle: safeLifecycleLabel(p.lifecycle),
          sapDeletionFlag: Boolean(p.sapDeletionFlag),
        }))
        .filter((p) => Boolean(p.sapCode))
        .slice(0, 200)
    : [];

  const matchedLocks: SapComplianceLockEvidence[] = Array.isArray(s.matchedLocks)
    ? s.matchedLocks
        .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object' && !Array.isArray(l)))
        .map((l) => {
          const parsedId = typeof l.id === 'number' && Number.isInteger(l.id) && l.id > 0 ? l.id : null;
          const parsedVer =
            typeof l.lockVersion === 'number' && Number.isInteger(l.lockVersion) && l.lockVersion > 0
              ? l.lockVersion
              : 1;
          const parentCode = safeBusinessCode(l.parentSapCode);
          return {
            id: parsedId,
            partSapCode: safeBusinessCode(l.partSapCode),
            parentSapCode: parentCode || null,
            allowSubstituteWithEcr: Boolean(l.allowSubstituteWithEcr),
            lockVersion: parsedVer,
          };
        })
        .filter((l) => Boolean(l.partSapCode))
        .slice(0, 200)
    : [];

  const activeCertNos = Array.isArray(s.activeCertNos)
    ? s.activeCertNos
        .map((c) => String(c ?? '').trim())
        .filter((c) => Boolean(c) && !containsPiiOrPrivatePath(c) && SAFE_CERT_NO_RE.test(c))
        .slice(0, 200)
    : [];

  const verifiedEcrs = Array.isArray(s.verifiedEcrs)
    ? s.verifiedEcrs
        .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object' && !Array.isArray(e)))
        .map((e) => {
          const st = String(e.status ?? '').trim().toLowerCase();
          return {
            ecrNo: safeBusinessCode(e.ecrNo),
            status: ECR_STATUSES.has(st) ? st : '',
            safetyImpactFlag: Boolean(e.safetyImpactFlag),
          };
        })
        .filter((e) => Boolean(e.ecrNo) && Boolean(e.status))
        .slice(0, 100)
    : [];

  return {
    snapshotVersion: 1,
    evaluatedAt: safeIsoTimestamp(s.evaluatedAt),
    checkedPartCodes,
    partSnapshots,
    matchedLocks,
    activeCertNos,
    verifiedEcrs,
  };
}

/**
 * Strict read-boundary projection for `payload_json`.
 * Returns `{ payload, isLegacyFallback }`. Malformed/legacy rows fall back ONLY to
 * per-field validated, non-PII structured codes (never raw free text, phones, or `ou_`/`on_`).
 */
export function projectStrictAuditablePayload(
  operationType: SapWritebackOperationType,
  rawPayload: unknown,
): { payload: Record<string, unknown>; isLegacyFallback: boolean } {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return { payload: {}, isLegacyFallback: true };
  }
  try {
    return {
      payload: sanitizeSapPayload(operationType, rawPayload as Record<string, unknown>),
      isLegacyFallback: false,
    };
  } catch {
    const obj = rawPayload as Record<string, unknown>;
    const projected: Record<string, unknown> = {};
    if (typeof obj.product_type === 'string' && MATERIAL_TYPES.has(obj.product_type.trim())) {
      projected.product_type = obj.product_type.trim();
    }
    if (typeof obj.effective_date === 'string') {
      const d = obj.effective_date.trim();
      if (ISO_DATE_RE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))) {
        projected.effective_date = d;
      }
    }
    if (typeof obj.plant === 'string') {
      const p = safeBusinessCode(obj.plant);
      if (p && PLANT_RE.test(p)) projected.plant = p;
    }
    if (typeof obj.rev === 'string') {
      const r = safeBusinessCode(obj.rev);
      if (r && REV_RE.test(r)) projected.rev = r;
    }
    if (typeof obj.ecn_no === 'string') {
      const e = safeBusinessCode(obj.ecn_no);
      if (e && ECN_NO_RE.test(e)) projected.ecn_no = e;
    }
    if (typeof obj.product_group === 'string') {
      const v = safeBusinessCode(obj.product_group);
      if (v && v.length <= 32) projected.product_group = v;
    }
    for (const k of ['base_unit', 'unit'] as const) {
      if (typeof obj[k] === 'string') {
        const v = safeUnitCode(obj[k]);
        if (v) projected[k] = v;
      }
    }
    return { payload: projected, isLegacyFallback: true };
  }
}

export function projectSafeValidationErrors(raw: unknown): SapValidationErrorItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
    .map((item) => {
      const rawField = String(item.field ?? '').trim();
      const rawCode = String(item.code ?? '').trim();
      return {
        field: SAFE_ERROR_FIELD_RE.test(rawField) && !containsPiiOrPrivatePath(rawField) ? rawField : 'unknown',
        code: SAFE_ERROR_CODE_RE.test(rawCode) ? rawCode : 'VALIDATION_ERROR',
        severity: item.severity === 'warning' ? ('warning' as const) : ('error' as const),
        message: redactPiiInText(item.message).trim().slice(0, 300),
      };
    })
    .slice(0, 200);
}

export function projectSafeDryRunDiff(
  raw: unknown,
  targetSapCode: string,
  operationType: SapWritebackOperationType,
  isLegacyPayload = false,
): SapDryRunDiff {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const fieldDiffs: SapDryRunFieldDiff[] = Array.isArray(src.fieldDiffs)
    ? src.fieldDiffs
        .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object' && !Array.isArray(d)))
        .map((d) => {
          const field = String(d.field ?? '').trim();
          const changeType = String(d.changeType ?? 'unchanged').trim();
          return {
            field,
            localPlmValue: projectSafeDiffValue(field, d.localPlmValue, isLegacyPayload),
            proposedSapValue: projectSafeDiffValue(field, d.proposedSapValue, isLegacyPayload),
            changeType: (ALLOWED_CHANGE_TYPES.has(changeType) ? changeType : 'unchanged') as SapDryRunFieldDiff['changeType'],
          };
        })
        .filter((d) => ALLOWED_DIFF_FIELDS.has(d.field))
        .slice(0, 100)
    : [];

  const bomDiffs: SapDryRunBomDiffItem[] = Array.isArray(src.bomDiffs)
    ? src.bomDiffs
        .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object' && !Array.isArray(b)))
        .map((b) => {
          const rawAction = String(b.action ?? 'update').trim();
          const subCode = safeBusinessCode(b.substituteSapCode);
          return {
            childSapCode: safeBusinessCode(b.childSapCode),
            substituteSapCode: subCode || null,
            plant: safeBusinessCode(b.plant),
            itemNo: safeBusinessCode(b.itemNo),
            action: (ALLOWED_BOM_ACTIONS.has(rawAction) ? rawAction : 'update') as SapBomItemAction,
            localQty: typeof b.localQty === 'number' && Number.isFinite(b.localQty) ? b.localQty : null,
            proposedQty: typeof b.proposedQty === 'number' && Number.isFinite(b.proposedQty) ? b.proposedQty : null,
            unit: safeUnitCode(b.unit),
            riskFlags: Array.isArray(b.riskFlags)
              ? b.riskFlags
                  .map((f) => String(f ?? '').trim())
                  .filter((f) => Boolean(f) && !containsPiiOrPrivatePath(f) && SAFE_RISK_FLAG_RE.test(f))
                  .slice(0, 20)
              : [],
          };
        })
        .filter((b) => Boolean(b.childSapCode))
        .slice(0, 200)
    : [];

  const complianceSnapshot = projectSafeComplianceSnapshot(src.complianceSnapshot);
  const approvalComplianceSnapshot =
    src.approvalComplianceSnapshot !== undefined
      ? projectSafeComplianceSnapshot(src.approvalComplianceSnapshot)
      : undefined;
  const executionComplianceSnapshot =
    src.executionComplianceSnapshot !== undefined
      ? projectSafeComplianceSnapshot(src.executionComplianceSnapshot)
      : undefined;

  return {
    mode: 'READ_ONLY_DRYRUN',
    sapLiveWriteEnabled: false,
    sapOutboundHttpCalls: 0,
    targetSapCode: safeBusinessCode(src.targetSapCode) || safeBusinessCode(targetSapCode),
    operationType,
    partExistsInLocalPlm: Boolean(src.partExistsInLocalPlm),
    localPartLifecycle: safeLifecycleLabel(src.localPartLifecycle),
    fieldDiffs,
    bomDiffs,
    ...(complianceSnapshot ? { complianceSnapshot } : {}),
    ...(approvalComplianceSnapshot !== undefined ? { approvalComplianceSnapshot } : {}),
    ...(executionComplianceSnapshot !== undefined ? { executionComplianceSnapshot } : {}),
    summary: isLegacyPayload
      ? '历史预演记录（已按只读合规策略投影）'
      : redactPiiInText(src.summary).trim().slice(0, 400),
    simulatedAt: safeIsoTimestamp(src.simulatedAt),
  };
}
