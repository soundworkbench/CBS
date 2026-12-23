import type { Database } from '@nocobase/database';
import {
  SoundWorkbench_SAP_MATERIAL_TYPES,
  SAP_BOM_ITEM_ACTIONS,
  SapCreateMaterialPayloadSchema,
  SapReleaseEcnPayloadSchema,
  SapUpdateBomPayloadSchema,
  type SapBomItemAction,
  type SapComplianceLockEvidence,
  type SapComplianceSnapshot,
  type SapDryRunBomDiffItem,
  type SapDryRunDiff,
  type SapDryRunFieldDiff,
  type SapValidationErrorItem,
  type SapWritebackOperationType,
} from '../../shared/wave4-readiness/index';
import { assertPayloadTreeZeroPii, Wave4ReadinessError } from './errors';
import {
  collectReferencedSapCodesAndEcrs,
  evaluateExSubstitutionGuard,
  loadLocalPlmContext,
  parseStringList,
  type LocalPlmContext,
} from './sap-plm-context-loader';

/**
 * HARD SECURITY REDLINE:
 * Pure local PLM compliance precheck & dry-run diff engine.
 * NEVER imports or invokes fetch/http/https/axios and NEVER touches live SAP S/4HANA.
 */
export const SAP_LIVE_WRITE_ENABLED = false as const;

const SoundWorkbench_MATERIAL_TYPE_SET = new Set<string>(SoundWorkbench_SAP_MATERIAL_TYPES);
const SAP_CODE_FORMAT_RE = /^(FERT|HALB|HAWA|ROH)[A-Za-z0-9._-]{2,76}$/;
const PLANT_CODE_RE = /^[A-Za-z0-9_-]{2,20}$/;
const ITEM_NO_RE = /^[A-Za-z0-9._-]{1,32}$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const BOM_ACTION_SET = new Set<string>(SAP_BOM_ITEM_ACTIONS);
const FROZEN_LIFECYCLES = new Set(['已停用', '已停用/冻结', 'obsolete', 'frozen', '已作废']);

function isValidIsoDate(raw: string): boolean {
  const m = ISO_DATE_RE.exec(raw);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

/**
 * Shared part frozen/deletion status check aligned with `substitute-service.ts`:
 * checks `sap_deletion_flag`, `is_marked_for_deletion`, `preferred_grade === '停产禁选'`,
 * AND frozen `lifecycle` states.
 */
export function isPartFrozenOrDeleted(part: Record<string, any> | undefined): boolean {
  if (!part) return false;
  if (Boolean(part.sap_deletion_flag) || Boolean(part.is_marked_for_deletion)) return true;
  if (String(part.preferred_grade ?? '').trim() === '停产禁选') return true;
  const val = String(part.lifecycle ?? '').trim();
  if (!val) return false;
  return (
    FROZEN_LIFECYCLES.has(val) ||
    FROZEN_LIFECYCLES.has(val.toLowerCase()) ||
    val.includes('冻结') ||
    val.includes('停用')
  );
}

/**
 * Strictly validates, trims, and strips payload_json to the operation's whitelisted schema
 * and enforces recursive zero-PII / zero-private-path hygiene before persistence.
 */
export function sanitizeSapPayload(
  operationType: SapWritebackOperationType,
  rawPayload: Record<string, unknown>,
): Record<string, unknown> {
  const schema =
    operationType === 'create_material'
      ? SapCreateMaterialPayloadSchema
      : operationType === 'update_bom'
        ? SapUpdateBomPayloadSchema
        : SapReleaseEcnPayloadSchema;
  const parsed = schema.safeParse(rawPayload);
  if (!parsed.success) {
    throw new Wave4ReadinessError(
      'INVALID_PAYLOAD_SCHEMA',
      400,
      `操作类型 ${operationType} 的载荷结构不合法（仅允许白名单字段且须符合类型约束）`,
      { issues: parsed.error.issues },
    );
  }
  assertPayloadTreeZeroPii(parsed.data, 'payload_json');
  return parsed.data as Record<string, unknown>;
}

interface EvidenceCollector {
  matchedLocks: SapComplianceLockEvidence[];
  verifiedEcrs: Array<{ ecrNo: string; status: string; safetyImpactFlag: boolean }>;
}

function validateCreateMaterial(
  targetSapCode: string,
  payload: Record<string, unknown>,
  localPart: Record<string, any> | undefined,
  errors: SapValidationErrorItem[],
  fieldDiffs: SapDryRunFieldDiff[],
): void {
  const productType = String(payload.product_type ?? '').trim();
  const name = String(payload.name ?? '').trim();
  const baseUnit = String(payload.base_unit ?? payload.unit ?? '').trim();
  const productGroup = String(payload.product_group ?? '').trim();
  const plants = parseStringList(payload.plants ?? payload.plants_json);

  if (!SoundWorkbench_MATERIAL_TYPE_SET.has(productType)) {
    errors.push({
      field: 'payload_json.product_type',
      code: 'INVALID_MATERIAL_TYPE',
      severity: 'error',
      message: '物料类型必须符合示例 SAP 编码规范（FERT 整机 / HALB 自制半成品 / HAWA 外购组件 / ROH 原料器件）',
    });
  }
  const codeMatch = SAP_CODE_FORMAT_RE.exec(targetSapCode);
  if (!codeMatch) {
    errors.push({
      field: 'target_sap_code',
      code: 'INVALID_SAP_CODE_PREFIX',
      severity: 'error',
      message: '目标 SAP 料号必须符合示例编码格式且以 FERT / HALB / HAWA / ROH 开头',
    });
  } else if (productType && SoundWorkbench_MATERIAL_TYPE_SET.has(productType) && codeMatch[1] !== productType) {
    errors.push({
      field: 'payload_json.product_type',
      code: 'MATERIAL_TYPE_PREFIX_MISMATCH',
      severity: 'error',
      message: `料号前缀 ${codeMatch[1]} 与物料类型 ${productType} 不一致`,
    });
  }
  if (!name) errors.push({ field: 'payload_json.name', code: 'REQUIRED_FIELD_MISSING', severity: 'error', message: '物料名称（name）为必填项' });
  if (!baseUnit) errors.push({ field: 'payload_json.base_unit', code: 'REQUIRED_FIELD_MISSING', severity: 'error', message: '基本计量单位（base_unit / unit）为必填项' });
  if (!productGroup) errors.push({ field: 'payload_json.product_group', code: 'REQUIRED_FIELD_MISSING', severity: 'error', message: 'SAP 物料组（product_group）为必填项' });
  if (plants.length === 0 || plants.some((p) => !PLANT_CODE_RE.test(p))) {
    errors.push({ field: 'payload_json.plants', code: 'INVALID_PLANT_CODE', severity: 'error', message: '所属工厂代码清单（plants）不可为空且须为合法工厂编码' });
  }
  if (localPart && isPartFrozenOrDeleted(localPart)) {
    errors.push({
      field: 'target_sap_code',
      code: 'FROZEN_PART_BLOCKED',
      severity: 'error',
      message: `料号 ${targetSapCode} 已冻结停用或标记 SAP 删除（sap_deletion_flag/lifecycle），禁止重新建料`,
    });
  }

  const compareFields: Array<[string, unknown, unknown]> = [
    ['name', localPart?.name ?? null, name || null],
    ['product_type', localPart?.product_type ?? null, productType || null],
    ['product_group', localPart?.product_group ?? null, productGroup || null],
    ['base_unit', localPart?.base_unit ?? localPart?.unit ?? null, baseUnit || null],
    ['rev', localPart?.rev ?? null, String(payload.rev ?? 'A.1')],
  ];
  for (const [field, localVal, proposedVal] of compareFields) {
    fieldDiffs.push({
      field,
      localPlmValue: localVal,
      proposedSapValue: proposedVal,
      changeType: localVal === null ? 'add' : String(localVal) === String(proposedVal ?? '') ? 'unchanged' : 'modify',
    });
  }
}

function validateUpdateBom(
  targetSapCode: string,
  payload: Record<string, unknown>,
  localPart: Record<string, any> | undefined,
  ctx: LocalPlmContext,
  errors: SapValidationErrorItem[],
  bomDiffs: SapDryRunBomDiffItem[],
  evidence: EvidenceCollector,
): void {
  const headerPlant = String(payload.plant ?? '').trim();
  const items = Array.isArray(payload.items) ? (payload.items as Record<string, unknown>[]) : [];
  const headerEcrNo = String(payload.ex_approval_ecr_no ?? '').trim();
  const parentAncestors = ctx.ancestorsBySap.get(targetSapCode) ?? [];

  if (!SAP_CODE_FORMAT_RE.test(targetSapCode)) {
    errors.push({ field: 'target_sap_code', code: 'INVALID_SAP_CODE_PREFIX', severity: 'error', message: '父件料号必须符合示例 FERT/HALB/HAWA/ROH 编码规范' });
  }
  if (!headerPlant || !PLANT_CODE_RE.test(headerPlant)) {
    errors.push({ field: 'payload_json.plant', code: 'INVALID_PLANT_CODE', severity: 'error', message: 'BOM 同步工厂代码（plant）为必填合法工厂编码' });
  }
  if (items.length === 0) {
    errors.push({ field: 'payload_json.items', code: 'REQUIRED_FIELD_MISSING', severity: 'error', message: 'BOM 变更明细行（items）不可为空' });
  }
  if (!localPart && !ctx.unavailableSources.includes('rd_plm_parts')) {
    errors.push({ field: 'target_sap_code', code: 'PARENT_PART_NOT_FOUND', severity: 'error', message: `父件料号 ${targetSapCode} 在本地 PLM 主数据中不存在` });
  } else if (localPart && isPartFrozenOrDeleted(localPart)) {
    errors.push({ field: 'target_sap_code', code: 'FROZEN_PARENT_BOM_BLOCKED', severity: 'error', message: `父件料号 ${targetSapCode} 已冻结停用或标记删除，禁止发起 BOM 变更预演` });
  }

  const parentBomRows = ctx.bomRowsByParent.get(targetSapCode) ?? [];
  const seenItemKeys = new Set<string>();

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const childCode = String(item.child_sap_code ?? '').trim();
    const rowPlant = String(item.plant ?? headerPlant).trim();
    const itemNo = String(item.item_no ?? '').trim();
    const rawAction = String(item.action ?? '').trim();
    const qty = typeof item.qty === 'number' ? item.qty : Number(item.qty);
    const unit = String(item.unit ?? '件').trim() || '件';
    const substituteCode = String(item.substitute_sap_code ?? '').trim();
    const itemEcrNo = String(item.ex_approval_ecr_no ?? headerEcrNo).trim();
    const riskFlags: string[] = [];

    if (!BOM_ACTION_SET.has(rawAction)) {
      errors.push({ field: `payload_json.items[${i}].action`, code: 'INVALID_BOM_ACTION', severity: 'error', message: `第 ${i + 1} 行操作类型「${rawAction}」无效，仅允许 add / update / delete / replace` });
      continue;
    }
    const action = rawAction as SapBomItemAction;
    if (!PLANT_CODE_RE.test(rowPlant)) {
      errors.push({ field: `payload_json.items[${i}].plant`, code: 'INVALID_PLANT_CODE', severity: 'error', message: `第 ${i + 1} 行工厂代码「${rowPlant}」格式无效` });
    }
    if (itemNo && !ITEM_NO_RE.test(itemNo)) {
      errors.push({ field: `payload_json.items[${i}].item_no`, code: 'INVALID_ITEM_NO', severity: 'error', message: `第 ${i + 1} 行 BOM 行号「${itemNo}」格式无效` });
    }
    if (!SAP_CODE_FORMAT_RE.test(childCode)) {
      errors.push({ field: `payload_json.items[${i}].child_sap_code`, code: 'INVALID_SAP_CODE_PREFIX', severity: 'error', message: `第 ${i + 1} 行子件料号「${childCode}」不符合示例 FERT/HALB/HAWA/ROH 编码规范` });
      continue;
    }
    const dedupeKey = `${rowPlant}::${itemNo}::${childCode}`;
    if (seenItemKeys.has(dedupeKey)) {
      errors.push({ field: `payload_json.items[${i}]`, code: 'DUPLICATE_BOM_ITEM', severity: 'error', message: `同批次 BOM 明细重复出现工厂 ${rowPlant} / 行号 ${itemNo || '*'} / 子件 ${childCode}` });
    }
    seenItemKeys.add(dedupeKey);

    if (substituteCode && !SAP_CODE_FORMAT_RE.test(substituteCode)) {
      errors.push({ field: `payload_json.items[${i}].substitute_sap_code`, code: 'INVALID_SAP_CODE_PREFIX', severity: 'error', message: `替代料号「${substituteCode}」不符合示例编码规范` });
    }
    if (action !== 'delete' && (!Number.isFinite(qty) || qty <= 0)) {
      errors.push({ field: `payload_json.items[${i}].qty`, code: 'INVALID_BOM_QTY', severity: 'error', message: `子件 ${childCode} 用量必须大于 0` });
    }

    // Resolve unique controlled BOM row (NEVER blindly pick first row when ambiguous!)
    const matchingRows = parentBomRows.filter((r) => {
      const rChild = String(r.child_material ?? r.sap_code ?? '').trim();
      if (rChild !== childCode) return false;
      const rPlant = String(r.plant ?? '').trim();
      const rItemNo = String(r.item_no ?? '').trim();
      const plantMatches = rPlant === rowPlant || (rPlant === '' && !itemNo);
      if (!plantMatches) return false;
      return itemNo ? rItemNo === itemNo : true;
    });
    const uniqueExistingRow = matchingRows.length === 1 ? matchingRows[0] : undefined;

    if (!ctx.unavailableSources.includes('rd_plm_bom_rows')) {
      if (action === 'add' && matchingRows.length > 0) {
        errors.push({ field: `payload_json.items[${i}]`, code: 'BOM_ROW_ALREADY_EXISTS', severity: 'error', message: `工厂 ${rowPlant} 下已存在子件 ${childCode}（行号 ${itemNo || '未指定'}）的受控 BOM 行，不可重复新增` });
      }
      if ((action === 'update' || action === 'delete' || action === 'replace') && matchingRows.length === 0) {
        riskFlags.push('BOM_ROW_NOT_FOUND');
        errors.push({ field: `payload_json.items[${i}]`, code: 'BOM_ROW_NOT_FOUND', severity: 'error', message: `工厂 ${rowPlant} 下不存在子件 ${childCode}（行号 ${itemNo || '未指定'}）的受控 BOM 行，无法执行 ${action}` });
      }
      if ((action === 'update' || action === 'delete' || action === 'replace') && matchingRows.length > 1) {
        riskFlags.push('AMBIGUOUS_BOM_ROW');
        errors.push({ field: `payload_json.items[${i}].item_no`, code: 'AMBIGUOUS_BOM_ROW', severity: 'error', message: `工厂 ${rowPlant} 下子件 ${childCode} 匹配到 ${matchingRows.length} 条受控 BOM 行，必须指定唯一行号 item_no` });
      }
    }

    const childPart = ctx.partsBySap.get(childCode);
    const subPart = substituteCode ? ctx.partsBySap.get(substituteCode) : undefined;
    if (!childPart && action !== 'delete' && !ctx.unavailableSources.includes('rd_plm_parts')) {
      errors.push({ field: `payload_json.items[${i}].child_sap_code`, code: 'PART_NOT_FOUND', severity: 'error', message: `子件料号 ${childCode} 在本地 PLM 主数据中不存在` });
    }
    if (action === 'delete' && childPart && isPartFrozenOrDeleted(childPart)) {
      riskFlags.push('FROZEN_DELETE_BLOCKED');
      errors.push({ field: `payload_json.items[${i}]`, code: 'FROZEN_PART_DELETE_BLOCKED', severity: 'error', message: `禁止直接删除已冻结停用/删除标记料号 ${childCode} 的受控 BOM 记录` });
    } else if (action !== 'delete' && childPart && isPartFrozenOrDeleted(childPart)) {
      riskFlags.push('FROZEN_PART_REF');
      errors.push({ field: `payload_json.items[${i}]`, code: 'FROZEN_PART_REF_BLOCKED', severity: 'error', message: `子件料号 ${childCode} 已冻结停用或标记 SAP 删除，不可挂接至有效 BOM` });
    }
    if (substituteCode) {
      if (!subPart && !ctx.unavailableSources.includes('rd_plm_parts')) {
        errors.push({ field: `payload_json.items[${i}].substitute_sap_code`, code: 'SUBSTITUTE_PART_NOT_FOUND', severity: 'error', message: `替代料号 ${substituteCode} 在本地 PLM 主数据中不存在` });
      } else if (subPart && isPartFrozenOrDeleted(subPart)) {
        errors.push({ field: `payload_json.items[${i}].substitute_sap_code`, code: 'FROZEN_PART_REF_BLOCKED', severity: 'error', message: `替代料号 ${substituteCode} 已冻结停用或标记 SAP 删除，禁止作为替代件` });
      }
    }

    const isSubstitution = Boolean(substituteCode) || action === 'replace' || item.is_substitute === true;
    if (isSubstitution && !substituteCode) {
      riskFlags.push('SUBSTITUTE_SAP_CODE_REQUIRED');
      errors.push({
        field: `payload_json.items[${i}].substitute_sap_code`,
        code: 'SUBSTITUTE_SAP_CODE_REQUIRED',
        severity: 'error',
        message: `第 ${i + 1} 行替代操作（replace / is_substitute）必须提供实际替代料号 substitute_sap_code`,
      });
    } else if (substituteCode && substituteCode === childCode) {
      errors.push({
        field: `payload_json.items[${i}].substitute_sap_code`,
        code: 'SELF_SUBSTITUTION_FORBIDDEN',
        severity: 'error',
        message: `替代料号 ${substituteCode} 不可与原物料 ${childCode} 相同`,
      });
    }
    if (isSubstitution) {
      const exVerdict = evaluateExSubstitutionGuard({
        scope: 'local_row',
        primarySapCode: childCode,
        substituteSapCode: substituteCode || undefined,
        parentSapCode: targetSapCode,
        parentAncestors,
        parentExplicitExFlag: payload.is_ex_proof === true,
        ecrNo: itemEcrNo,
        ctx,
      });
      evidence.matchedLocks.push(...exVerdict.matchedLocks);
      if (exVerdict.verifiedEcr) evidence.verifiedEcrs.push(exVerdict.verifiedEcr);
      if (exVerdict.blocked && exVerdict.code) {
        riskFlags.push(exVerdict.code);
        errors.push({ field: `payload_json.items[${i}]`, code: exVerdict.code, severity: 'error', message: `防爆禁替阻断（${childCode}）：${exVerdict.reason}` });
      } else if (exVerdict.verifiedEcr) {
        riskFlags.push(`EX_ECR_VERIFIED:${exVerdict.verifiedEcr.ecrNo}`);
      }
    }

    bomDiffs.push({
      childSapCode: childCode,
      substituteSapCode: substituteCode || null,
      plant: rowPlant,
      itemNo,
      action,
      localQty: uniqueExistingRow ? Number(uniqueExistingRow.qty ?? 0) : null,
      proposedQty: action === 'delete' ? 0 : Number.isFinite(qty) ? qty : null,
      unit,
      riskFlags,
    });
  }
}

function validateReleaseEcn(
  targetSapCode: string,
  payload: Record<string, unknown>,
  localPart: Record<string, any> | undefined,
  ctx: LocalPlmContext,
  errors: SapValidationErrorItem[],
  fieldDiffs: SapDryRunFieldDiff[],
  evidence: EvidenceCollector,
): void {
  const ecnNo = String(payload.ecn_no ?? '').trim();
  const effectiveDate = String(payload.effective_date ?? '').trim();
  const changeSummary = String(payload.change_summary ?? '').trim();
  const affectedParts = Array.isArray(payload.affected_parts)
    ? (payload.affected_parts as Record<string, unknown>[])
    : [];
  const headerEcrNo = String(payload.ex_approval_ecr_no ?? '').trim();

  if (!SAP_CODE_FORMAT_RE.test(targetSapCode)) {
    errors.push({ field: 'target_sap_code', code: 'INVALID_SAP_CODE_PREFIX', severity: 'error', message: '目标料号必须符合示例 FERT/HALB/HAWA/ROH 编码规范' });
  } else if (!localPart && !ctx.unavailableSources.includes('rd_plm_parts')) {
    errors.push({ field: 'target_sap_code', code: 'TARGET_PART_NOT_FOUND', severity: 'error', message: `ECN 目标料号 ${targetSapCode} 在本地 PLM 主数据中不存在` });
  } else if (localPart && isPartFrozenOrDeleted(localPart)) {
    errors.push({ field: 'target_sap_code', code: 'FROZEN_TARGET_PART_BLOCKED', severity: 'error', message: `ECN 目标料号 ${targetSapCode} 已冻结停用或标记删除，禁止直接发布 ECN` });
  }

  if (!ecnNo) errors.push({ field: 'payload_json.ecn_no', code: 'REQUIRED_FIELD_MISSING', severity: 'error', message: 'ECN 编号（ecn_no）为必填项' });
  if (!isValidIsoDate(effectiveDate)) {
    errors.push({ field: 'payload_json.effective_date', code: 'INVALID_EFFECTIVE_DATE', severity: 'error', message: '生效日期（effective_date）必须为合法 YYYY-MM-DD 日期' });
  }
  if (!changeSummary) errors.push({ field: 'payload_json.change_summary', code: 'REQUIRED_FIELD_MISSING', severity: 'error', message: '变更摘要（change_summary）为必填项' });
  if (affectedParts.length === 0) errors.push({ field: 'payload_json.affected_parts', code: 'REQUIRED_FIELD_MISSING', severity: 'error', message: '受影响料号清单（affected_parts）不可为空' });

  const seenAffected = new Set<string>();
  for (let i = 0; i < affectedParts.length; i++) {
    const entry = affectedParts[i]!;
    const code = String(entry.sap_code ?? '').trim();
    const entryAction = String(entry.action ?? '').trim();
    const subCode = String(entry.substitute_sap_code ?? '').trim();

    if (!SAP_CODE_FORMAT_RE.test(code)) {
      errors.push({ field: `payload_json.affected_parts[${i}].sap_code`, code: 'INVALID_SAP_CODE_PREFIX', severity: 'error', message: `第 ${i + 1} 项受影响料号「${code}」不符合示例 FERT/HALB/HAWA/ROH 编码规范` });
      continue;
    }
    if (!BOM_ACTION_SET.has(entryAction)) {
      errors.push({ field: `payload_json.affected_parts[${i}].action`, code: 'INVALID_ECN_ACTION', severity: 'error', message: `第 ${i + 1} 项变更动作「${entryAction}」无效` });
      continue;
    }
    const dedupeKey = `${code}::${entryAction}`;
    if (seenAffected.has(dedupeKey)) {
      errors.push({ field: `payload_json.affected_parts[${i}]`, code: 'DUPLICATE_ECN_PART', severity: 'error', message: `受影响料号 ${code}（${entryAction}）重复出现` });
    }
    seenAffected.add(dedupeKey);

    if (subCode && !SAP_CODE_FORMAT_RE.test(subCode)) {
      errors.push({ field: `payload_json.affected_parts[${i}].substitute_sap_code`, code: 'INVALID_SAP_CODE_PREFIX', severity: 'error', message: `替代料号「${subCode}」不符合示例编码规范` });
    }
    const part = ctx.partsBySap.get(code);
    const subPart = subCode ? ctx.partsBySap.get(subCode) : undefined;
    if (!part && entryAction !== 'add' && !ctx.unavailableSources.includes('rd_plm_parts')) {
      errors.push({ field: `payload_json.affected_parts[${i}].sap_code`, code: 'PART_NOT_FOUND', severity: 'error', message: `受影响料号 ${code} 在本地 PLM 中不存在` });
    }
    if (part && isPartFrozenOrDeleted(part)) {
      const errCode = entryAction === 'delete' ? 'FROZEN_PART_DELETE_BLOCKED' : 'FROZEN_PART_REF_BLOCKED';
      errors.push({ field: `payload_json.affected_parts[${i}]`, code: errCode, severity: 'error', message: `ECN 禁止对已冻结停用/删除标记料号 ${code} 执行 ${entryAction}` });
    }
    if (subCode) {
      if (!subPart && !ctx.unavailableSources.includes('rd_plm_parts')) {
        errors.push({ field: `payload_json.affected_parts[${i}].substitute_sap_code`, code: 'SUBSTITUTE_PART_NOT_FOUND', severity: 'error', message: `ECN 替代料号 ${subCode} 在本地 PLM 中不存在` });
      } else if (subPart && isPartFrozenOrDeleted(subPart)) {
        errors.push({ field: `payload_json.affected_parts[${i}].substitute_sap_code`, code: 'FROZEN_PART_REF_BLOCKED', severity: 'error', message: `ECN 替代料号 ${subCode} 已冻结停用或标记删除，禁止替代` });
      }
    }

    if (entryAction === 'replace' && !subCode) {
      errors.push({
        field: `payload_json.affected_parts[${i}].substitute_sap_code`,
        code: 'SUBSTITUTE_SAP_CODE_REQUIRED',
        severity: 'error',
        message: `ECN 第 ${i + 1} 项替代变更（replace）必须提供实际替代料号 substitute_sap_code`,
      });
    } else if (subCode && subCode === code) {
      errors.push({
        field: `payload_json.affected_parts[${i}].substitute_sap_code`,
        code: 'SELF_SUBSTITUTION_FORBIDDEN',
        severity: 'error',
        message: `ECN 替代料号 ${subCode} 不可与原物料 ${code} 相同`,
      });
    }

    if (subCode || entryAction === 'replace') {
      const exVerdict = evaluateExSubstitutionGuard({
        scope: 'global_part',
        primarySapCode: code,
        substituteSapCode: subCode || undefined,
        parentSapCode: targetSapCode,
        parentAncestors: ctx.ancestorsBySap.get(code) ?? [],
        ecrNo: headerEcrNo,
        ctx,
      });
      evidence.matchedLocks.push(...exVerdict.matchedLocks);
      if (exVerdict.verifiedEcr) evidence.verifiedEcrs.push(exVerdict.verifiedEcr);
      if (exVerdict.blocked && exVerdict.code) {
        errors.push({ field: `payload_json.affected_parts[${i}]`, code: exVerdict.code, severity: 'error', message: `防爆受控 ECN 替代阻断（${code}）：${exVerdict.reason}` });
      }
    }
  }

  const substitutions = affectedParts
    .filter((entry) => String(entry.action ?? '').trim() === 'replace' || Boolean(String(entry.substitute_sap_code ?? '').trim()))
    .map((entry) => `${String(entry.sap_code ?? '').trim()} -> ${String(entry.substitute_sap_code ?? '').trim() || '(缺失)'}`);

  fieldDiffs.push(
    { field: 'ecn_no', localPlmValue: null, proposedSapValue: ecnNo || null, changeType: 'add' },
    { field: 'effective_date', localPlmValue: localPart?.sap_changed_at ?? null, proposedSapValue: effectiveDate || null, changeType: 'modify' },
    { field: 'affected_parts_count', localPlmValue: null, proposedSapValue: affectedParts.length, changeType: 'add' },
    ...(substitutions.length > 0
      ? [{ field: 'substitutions', localPlmValue: null, proposedSapValue: substitutions.join('; '), changeType: 'modify' as const }]
      : []),
  );
}

export async function evaluateSapWritebackDryRun(
  db: Database,
  operationType: SapWritebackOperationType,
  targetSapCode: string,
  payload: Record<string, unknown>,
  transaction?: unknown,
): Promise<{ errors: SapValidationErrorItem[]; diff: SapDryRunDiff }> {
  const errors: SapValidationErrorItem[] = [];
  const fieldDiffs: SapDryRunFieldDiff[] = [];
  const bomDiffs: SapDryRunBomDiffItem[] = [];
  const evidence: EvidenceCollector = { matchedLocks: [], verifiedEcrs: [] };

  const { sapCodes, ecrNos } = collectReferencedSapCodesAndEcrs(targetSapCode, payload);
  const ctx = await loadLocalPlmContext(db, sapCodes, ecrNos, operationType, transaction);

  if (ctx.unavailableSources.length > 0) {
    errors.push({
      field: 'plm_datasource',
      code: 'PLM_DATASOURCE_UNAVAILABLE',
      severity: 'error',
      message: `关键 PLM 合规数据源不可用（${ctx.unavailableSources.join(', ')}），按 Fail-Closed 策略强制阻断放行`,
    });
  }

  const localPart = ctx.partsBySap.get(targetSapCode);
  if (operationType === 'create_material') {
    validateCreateMaterial(targetSapCode, payload, localPart, errors, fieldDiffs);
  } else if (operationType === 'update_bom') {
    validateUpdateBom(targetSapCode, payload, localPart, ctx, errors, bomDiffs, evidence);
  } else if (operationType === 'release_ecn') {
    validateReleaseEcn(targetSapCode, payload, localPart, ctx, errors, fieldDiffs, evidence);
  }

  const nowIso = new Date().toISOString();
  const checkedPartCodes = Array.from(new Set(sapCodes)).sort();
  const activeCertNos = Array.from(
    new Set(
      Array.from(ctx.activeExCertsByMaterial.values()).flatMap((list) => list.map((c) => c.certNo)),
    ),
  ).sort();
  const complianceSnapshot: SapComplianceSnapshot = {
    snapshotVersion: 1,
    evaluatedAt: nowIso,
    checkedPartCodes,
    partSnapshots: checkedPartCodes.map((code) => {
      const p = ctx.partsBySap.get(code);
      return {
        sapCode: code,
        lifecycle: p ? String(p.lifecycle ?? '') || null : null,
        sapDeletionFlag: Boolean(p?.sap_deletion_flag || p?.is_marked_for_deletion),
      };
    }),
    matchedLocks: evidence.matchedLocks,
    activeCertNos,
    verifiedEcrs: evidence.verifiedEcrs,
  };

  const blockingCount = errors.filter((e) => e.severity === 'error').length;
  return {
    errors,
    diff: {
      mode: 'READ_ONLY_DRYRUN',
      sapLiveWriteEnabled: SAP_LIVE_WRITE_ENABLED,
      sapOutboundHttpCalls: 0,
      targetSapCode,
      operationType,
      partExistsInLocalPlm: Boolean(localPart),
      localPartLifecycle: localPart ? String(localPart.lifecycle ?? '') : null,
      fieldDiffs,
      bomDiffs,
      complianceSnapshot,
      summary:
        blockingCount === 0
          ? `本地只读预检通过（${operationType} / ${targetSapCode}），零 SAP 写请求外发，已就绪进入双签评审。`
          : `本地只读预检发现 ${blockingCount} 项阻断规则冲突，已自动阻断并严禁继续放行。`,
      simulatedAt: nowIso,
    },
  };
}
