import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';
import type {
  IpdAutoCheckRule,
  IpdDeliverableArtifactKind,
} from '../../shared/ipd/index';
import { IpdServiceError, parseJsonArray, parseJsonObject, toPlainRow } from './ipd-error';

const AUTO_RULE_LABELS: Record<IpdAutoCheckRule, string> = {
  ebom_frozen: 'PLM EBOM 阶段基线已冻结',
  markups_closed: '3D 受控图档评审批注已全部闭环',
  dvt_critical_zero: 'PLM S0 致命 / S1 严重质量缺陷清零',
  vault_released: 'PLM 受控电子仓/外发包已发布生效',
};

const STAGE_RANK: Record<string, number> = {
  EVT: 1,
  DVT: 2,
  PVT: 3,
  MP: 4,
};

/**
 * Artifact kinds that represent controlled PLM entities and strictly require
 * a verified project `planning_product_code` ownership link (fail-closed).
 */
export const PLM_CONTROLLED_ARTIFACT_KINDS: ReadonlySet<IpdDeliverableArtifactKind> = new Set([
  'ebom_baseline',
  'vault_file_3d',
  'dvt_report',
  'release_package',
  'compliance_cert',
  'quality_gate',
]);

export interface AutoRuleEvalResult {
  rule: IpdAutoCheckRule;
  label: string;
  passed: boolean;
  code?: string;
  detail: string;
  refIds: string[];
}

export interface PlmContextHints {
  projectId: string;
  planningProductCode: string | null;
  boundBaselineNos: Set<string>;
  boundFileIds: Set<string>;
  boundPackageNos: Set<string>;
  boundMaterials: Set<string>;
}

export function getGateStageTag(node: Record<string, unknown>): string | null {
  const rawMeta = parseJsonObject<Record<string, unknown>>(node.raw_json);
  const stage = String(rawMeta?.preReviewStage ?? '').trim().toUpperCase();
  if (stage in STAGE_RANK) return stage;
  return null;
}

export function isStageTagCompatible(
  baselineStageTag: unknown,
  requiredStageTag: string | null,
): boolean {
  if (!requiredStageTag) return true;
  const requiredRank = STAGE_RANK[requiredStageTag.toUpperCase()];
  if (!requiredRank) return true;
  const actualRank = STAGE_RANK[String(baselineStageTag ?? '').trim().toUpperCase()] ?? 0;
  return actualRank >= requiredRank;
}

export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesProductToken(text: string, code: string): boolean {
  const cleanText = text.trim();
  const cleanCode = code.trim();
  if (!cleanText || !cleanCode) return false;
  if (cleanText.toUpperCase() === cleanCode.toUpperCase()) return true;
  if (cleanCode.length < 3) return false;
  const re = new RegExp(`(?:^|[^A-Za-z0-9])${escapeRegExp(cleanCode)}(?:[^A-Za-z0-9]|$)`, 'i');
  return re.test(cleanText);
}

function escapePgLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function extractPgRows(res: unknown): Array<Record<string, any>> {
  if (!Array.isArray(res)) return [];
  const first = res[0];
  return Array.isArray(first) ? (first as Array<Record<string, any>>) : (res as Array<Record<string, any>>);
}

/**
 * Resolves all eligible SAP material codes & product identifiers belonging to a project's
 * `planning_product_code` (bridging Planning Center model codes like `GRID18` to real 10-digit
 * SAP material codes like `5011001735` via `rd_plm_parts` and `rd_plm_bom_baselines`).
 *
 * P2-NEW-1: Uses parameterized PostgreSQL pre-filtering when running on Postgres so
 * Large `rd_plm_parts` tables are never full-scanned into Node memory.
 */
export async function resolveProjectEligibleMaterialCodes(
  db: Database,
  planningCode: string | null | undefined,
  txOpts: Record<string, unknown> = {},
): Promise<Set<string>> {
  const codes = new Set<string>();
  const clean = typeof planningCode === 'string' ? planningCode.trim() : '';
  if (!clean) return codes;
  codes.add(clean);

  const usePgSql = isPostgresDb(db) && Boolean(db.sequelize && typeof db.sequelize.query === 'function');
  const likePattern = `%${escapePgLike(clean)}%`;

  const partsCol = db.getCollection('rd_plm_parts');
  if (partsCol) {
    let partRows: Array<Record<string, any>>;
    if (usePgSql) {
      const res = await db.sequelize.query(
        `SELECT sap_code, name, used_in_json
         FROM rd_plm_parts
         WHERE UPPER(sap_code) = UPPER($1)
            OR name ILIKE $2 ESCAPE '\\'
            OR CAST(COALESCE(used_in_json, '[]'::jsonb) AS TEXT) ILIKE $2 ESCAPE '\\'
         LIMIT 200`,
        {
          bind: [clean, likePattern],
          ...(txOpts.transaction ? { transaction: txOpts.transaction } : {}),
        },
      );
      partRows = extractPgRows(res);
    } else {
      partRows = (await partsCol.model.findAll({ ...txOpts })).map(toPlainRow);
    }

    for (const p of partRows) {
      const sap = String(p.sap_code ?? '').trim();
      if (!sap) continue;
      if (sap.toUpperCase() === clean.toUpperCase()) {
        codes.add(sap);
        continue;
      }
      const partName = String(p.name ?? '');
      const usedIn = parseJsonArray<string>(p.used_in_json);
      if (
        matchesProductToken(partName, clean) ||
        usedIn.some((u) => matchesProductToken(String(u ?? ''), clean))
      ) {
        codes.add(sap);
      }
    }
  }

  const baselinesCol = db.getCollection('rd_plm_bom_baselines');
  if (baselinesCol) {
    let baseRows: Array<Record<string, any>>;
    if (usePgSql) {
      const res = await db.sequelize.query(
        `SELECT product_id, material
         FROM rd_plm_bom_baselines
         WHERE UPPER(COALESCE(product_id, '')) = UPPER($1)
            OR COALESCE(product_id, '') ILIKE $2 ESCAPE '\\'
            OR material = $1
         LIMIT 100`,
        {
          bind: [clean, likePattern],
          ...(txOpts.transaction ? { transaction: txOpts.transaction } : {}),
        },
      );
      baseRows = extractPgRows(res);
    } else {
      baseRows = (await baselinesCol.model.findAll({ ...txOpts })).map(toPlainRow);
    }

    for (const b of baseRows) {
      const pid = String(b.product_id ?? '').trim();
      const mat = String(b.material ?? '').trim();
      if (pid && mat && matchesProductToken(pid, clean)) {
        codes.add(mat);
      }
    }
  }

  return codes;
}

async function collectPlmHints(
  db: Database,
  project: Record<string, unknown>,
  txOpts: Record<string, unknown> = {},
): Promise<PlmContextHints> {
  const projectId = String(project.work_item_id ?? '');
  const planningProductCode =
    typeof project.planning_product_code === 'string' && project.planning_product_code.trim()
      ? project.planning_product_code.trim()
      : null;

  const hints: PlmContextHints = {
    projectId,
    planningProductCode,
    boundBaselineNos: new Set<string>(),
    boundFileIds: new Set<string>(),
    boundPackageNos: new Set<string>(),
    boundMaterials: new Set<string>(),
  };

  // Defense in depth: without a planning_product_code, no PLM ownership can be established
  if (!planningProductCode) {
    return hints;
  }

  const eligibleCodes = await resolveProjectEligibleMaterialCodes(db, planningProductCode, txOpts);
  for (const code of eligibleCodes) {
    hints.boundMaterials.add(code);
  }

  const delivCol = db.getCollection('rd_node_deliverables');
  if (delivCol) {
    const delivs = await delivCol.model.findAll({
      where: { project_work_item_id: projectId },
      ...txOpts,
    });
    for (const row of delivs) {
      const d = toPlainRow(row);
      const refId = String(d.artifact_ref_id ?? '').trim();
      if (!refId) continue;
      if (d.artifact_kind === 'ebom_baseline') hints.boundBaselineNos.add(refId);
      if (d.artifact_kind === 'vault_file_3d') hints.boundFileIds.add(refId);
      if (d.artifact_kind === 'release_package') hints.boundPackageNos.add(refId);
    }
  }

  // Resolve real sap_code links from bound rd_plm_files only when matching project's eligible codes
  const filesCol = db.getCollection('rd_plm_files');
  if (filesCol && hints.boundFileIds.size > 0) {
    for (const fileId of hints.boundFileIds) {
      const fRow = await filesCol.model.findOne({ where: { file_id: fileId }, ...txOpts });
      if (fRow) {
        const sap = String(toPlainRow(fRow).sap_code ?? '').trim();
        if (sap && eligibleCodes.has(sap)) {
          hints.boundMaterials.add(sap);
        }
      }
    }
  }

  return hints;
}

/**
 * Validates that a PLM artifact exists, belongs strictly to this project's `planning_product_code`,
 * matches lifecycle/active status, has not expired, and satisfies stage compatibility.
 * Strictly fails closed when `planning_product_code` is missing for any PLM-controlled artifact kind.
 */
export async function validateArtifactEligibility(
  db: Database,
  project: Record<string, unknown>,
  node: Record<string, unknown>,
  artifactKind: IpdDeliverableArtifactKind,
  artifactRefId: string,
  txOpts: Record<string, unknown> = {},
  nowMs = Date.now(),
): Promise<{ verifiedMaterial?: string }> {
  const planningCode =
    typeof project.planning_product_code === 'string' && project.planning_product_code.trim()
      ? project.planning_product_code.trim()
      : null;
  const requiredStageTag = getGateStageTag(node);

  // [P1-R1] Never skip ownership verification: PLM artifact kinds require non-empty planning_product_code
  if (PLM_CONTROLLED_ARTIFACT_KINDS.has(artifactKind) && !planningCode) {
    throw new IpdServiceError(
      'ARTIFACT_NOT_ELIGIBLE',
      409,
      `项目未配置规划产品编码（planning_product_code），禁止挂接 PLM 受控产物 ${artifactRefId}（Fail-Closed）`,
      { artifactKind, artifactRefId, reason: 'PLM_LINK_MISSING' },
    );
  }

  const eligibleCodes = PLM_CONTROLLED_ARTIFACT_KINDS.has(artifactKind)
    ? await resolveProjectEligibleMaterialCodes(db, planningCode, txOpts)
    : new Set<string>();

  if (artifactKind === 'ebom_baseline') {
    const col = db.getCollection('rd_plm_bom_baselines');
    if (!col) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        'PLM EBOM 基线集合未注册，无法核验基线真实性',
        { artifactKind, artifactRefId },
      );
    }
    const row = await col.model.findOne({ where: { baseline_no: artifactRefId }, ...txOpts });
    if (!row) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `PLM 冻结基线 ${artifactRefId} 不存在，禁止挂接无效交付件`,
        { artifactKind, artifactRefId },
      );
    }
    const plain = toPlainRow(row);
    const mat = String(plain.material ?? '').trim();
    const pid = String(plain.product_id ?? '').trim();
    const matched =
      eligibleCodes.has(mat) || (pid && planningCode ? matchesProductToken(pid, planningCode) : false);
    if (!matched) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `EBOM 基线 ${artifactRefId} 归属料号 ${mat || '未知'}，与本项目产品编码 ${planningCode} 不匹配`,
        { artifactKind, artifactRefId, baselineMaterial: mat, planningProductCode: planningCode },
      );
    }
    if (!isStageTagCompatible(plain.stage_tag, requiredStageTag)) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `EBOM 基线 ${artifactRefId} 阶段标签为 ${String(plain.stage_tag ?? '')}，不满足当前 ${requiredStageTag} 阶段评审要求`,
        { artifactKind, artifactRefId, stageTag: plain.stage_tag, requiredStageTag },
      );
    }
    return { verifiedMaterial: mat };
  }

  if (artifactKind === 'vault_file_3d' || artifactKind === 'dvt_report') {
    const col = db.getCollection('rd_plm_files');
    if (!col) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        'PLM 受控电子仓集合未注册，无法核验受控文件真实性',
        { artifactKind, artifactRefId },
      );
    }
    const row = await col.model.findOne({ where: { file_id: artifactRefId }, ...txOpts });
    if (!row) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `PLM 电子仓受控文件 ${artifactRefId} 不存在，禁止挂接`,
        { artifactKind, artifactRefId },
      );
    }
    const plain = toPlainRow(row);
    const lifecycle = String(plain.lifecycle ?? '');
    if (lifecycle === '已作废') {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `电子仓受控文件 ${artifactRefId} 已作废，禁止挂接为有效交付件`,
        { artifactKind, artifactRefId, lifecycle },
      );
    }
    if (requiredStageTag === 'MP' && lifecycle !== '已发布') {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `MP 发布评审仅允许挂接「已发布」受控态文件，当前 ${artifactRefId} 为「${lifecycle}」`,
        { artifactKind, artifactRefId, lifecycle },
      );
    }
    const sap = String(plain.sap_code ?? '').trim();
    if (!eligibleCodes.has(sap)) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `电子仓受控文件 ${artifactRefId} 归属料号 ${sap || '未知'}，与本项目产品编码 ${planningCode} 不匹配`,
        { artifactKind, artifactRefId, fileSapCode: sap, planningProductCode: planningCode },
      );
    }
    return { verifiedMaterial: sap };
  }

  if (artifactKind === 'release_package') {
    const col = db.getCollection('rd_plm_release_packages');
    if (!col) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        'PLM 受控外发包集合未注册，无法核验外发包真实性',
        { artifactKind, artifactRefId },
      );
    }
    const row = await col.model.findOne({ where: { pkg_no: artifactRefId }, ...txOpts });
    if (!row) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `PLM 受控外发包 ${artifactRefId} 不存在，禁止挂接`,
        { artifactKind, artifactRefId },
      );
    }
    const plain = toPlainRow(row);
    if (String(plain.status ?? '') !== 'active') {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `受控外发包 ${artifactRefId} 当前状态为「${String(plain.status ?? '')}」，非生效状态`,
        { artifactKind, artifactRefId, status: plain.status },
      );
    }
    if (plain.expires_at) {
      const expMs = Date.parse(String(plain.expires_at));
      if (Number.isFinite(expMs) && expMs <= nowMs) {
        throw new IpdServiceError(
          'ARTIFACT_NOT_ELIGIBLE',
          409,
          `受控外发包 ${artifactRefId} 已到期失效，禁止挂接`,
          { artifactKind, artifactRefId, expiresAt: plain.expires_at },
        );
      }
    }
    const maxDl = Number(plain.max_downloads ?? 5);
    const dlCount = Number(plain.download_count ?? 0);
    if (dlCount >= maxDl) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `受控外发包 ${artifactRefId} 已达最大下载次数上限（${dlCount}/${maxDl}）`,
        { artifactKind, artifactRefId, downloadCount: dlCount, maxDownloads: maxDl },
      );
    }
    const sapCodes = parseJsonArray<string>(plain.sap_codes_json).map((s) => String(s).trim());
    const matchedCode = sapCodes.find((s) => eligibleCodes.has(s));
    if (!matchedCode) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `受控外发包 ${artifactRefId} 未包含本项目产品编码 ${planningCode}`,
        { artifactKind, artifactRefId, sapCodes, planningProductCode: planningCode },
      );
    }
    return { verifiedMaterial: matchedCode };
  }

  if (artifactKind === 'compliance_cert') {
    const col = db.getCollection('rd_plm_compliance_certs');
    if (!col) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        'PLM 合规认证集合未注册，无法核验证书真实性',
        { artifactKind, artifactRefId },
      );
    }
    const row = await col.model.findOne({ where: { cert_no: artifactRefId }, ...txOpts });
    if (!row) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `合规证书 ${artifactRefId} 不存在，禁止挂接`,
        { artifactKind, artifactRefId },
      );
    }
    const plain = toPlainRow(row);
    if (String(plain.status ?? '') === 'expired') {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `合规证书 ${artifactRefId} 已过期，禁止挂接`,
        { artifactKind, artifactRefId },
      );
    }
    const mat = String(plain.material ?? '').trim();
    if (!eligibleCodes.has(mat)) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        `合规证书 ${artifactRefId} 归属料号 ${mat || '未知'}，与本项目产品编码 ${planningCode} 不匹配`,
        { artifactKind, artifactRefId, certMaterial: mat, planningProductCode: planningCode },
      );
    }
    return { verifiedMaterial: mat };
  }

  if (artifactKind === 'quality_gate') {
    const col = db.getCollection('rd_plm_quality_issues');
    if (!col) {
      throw new IpdServiceError(
        'ARTIFACT_NOT_ELIGIBLE',
        409,
        'PLM 质量缺陷集合未注册，无法核验质量关口交付件',
        { artifactKind, artifactRefId },
      );
    }
    return { verifiedMaterial: planningCode! };
  }

  return {};
}

/**
 * Live same-DB PLM auto-rule verifier using ONLY real schema columns (Fail-Closed).
 * Strictly requires a verified project `planning_product_code` material link for every rule.
 */
export async function evaluateSingleAutoPlmRule(
  db: Database,
  project: Record<string, unknown>,
  node: Record<string, unknown>,
  rule: IpdAutoCheckRule,
  txOpts: Record<string, unknown> = {},
  nowMs = Date.now(),
): Promise<AutoRuleEvalResult> {
  const hints = await collectPlmHints(db, project, txOpts);
  const label = AUTO_RULE_LABELS[rule];
  const requiredStageTag = getGateStageTag(node);

  if (rule === 'ebom_frozen') {
    const col = db.getCollection('rd_plm_bom_baselines');
    if (!col) {
      return {
        rule,
        label,
        passed: false,
        code: 'PLM_COLLECTION_MISSING',
        detail: 'PLM EBOM 基线集合未注册，按 Fail-Closed 策略拦截',
        refIds: [],
      };
    }
    if (!hints.planningProductCode || hints.boundMaterials.size === 0) {
      return {
        rule,
        label,
        passed: false,
        code: 'PLM_LINK_MISSING',
        detail: '项目未关联规划产品编码（planning_product_code），无法确认 EBOM 已冻结',
        refIds: [],
      };
    }

    const candidates: Array<Record<string, unknown>> = [];
    const seenNos = new Set<string>();
    for (const bno of hints.boundBaselineNos) {
      const row = await col.model.findOne({ where: { baseline_no: bno }, ...txOpts });
      if (row) {
        const p = toPlainRow(row);
        const key = String(p.baseline_no ?? '');
        if (String(p.material ?? '').trim() === hints.planningProductCode && !seenNos.has(key)) {
          seenNos.add(key);
          candidates.push(p);
        }
      }
    }
    for (const mat of hints.boundMaterials) {
      const rows = await col.model.findAll({ where: { material: mat }, ...txOpts });
      for (const row of rows) {
        const p = toPlainRow(row);
        const key = String(p.baseline_no ?? '');
        if (!seenNos.has(key)) {
          seenNos.add(key);
          candidates.push(p);
        }
      }
    }

    const compatible = candidates.filter((b) => isStageTagCompatible(b.stage_tag, requiredStageTag));
    if (compatible.length === 0) {
      const detail =
        candidates.length > 0 && requiredStageTag
          ? `已找到 ${candidates.length} 份基线，但阶段标签均低于当前 ${requiredStageTag} 要求`
          : '同库未检测到关联该项目的已冻结 EBOM 基线，请先在 PLM 冻结当前阶段基线';
      return { rule, label, passed: false, detail, refIds: [] };
    }
    const refIds = compatible.map((b) => String(b.baseline_no ?? b.id ?? ''));
    return {
      rule,
      label,
      passed: true,
      detail: `已检测到 ${compatible.length} 份满足阶段要求的冻结 EBOM 基线（${refIds.slice(0, 3).join('、')}）`,
      refIds,
    };
  }

  if (rule === 'markups_closed') {
    const markupCol = db.getCollection('rd_plm_file_markups');
    if (!markupCol) {
      return {
        rule,
        label,
        passed: false,
        code: 'PLM_COLLECTION_MISSING',
        detail: 'PLM 3D 批注集合未注册，按 Fail-Closed 策略拦截',
        refIds: [],
      };
    }
    if (!hints.planningProductCode || (hints.boundFileIds.size === 0 && hints.boundMaterials.size === 0)) {
      return {
        rule,
        label,
        passed: false,
        code: 'PLM_LINK_MISSING',
        detail: '项目未关联产品 SAP 料号（planning_product_code），无法核验 3D 评审批注闭环（Fail-Closed）',
        refIds: [],
      };
    }

    const matched: Array<Record<string, unknown>> = [];
    const seenNos = new Set<string>();
    for (const fileId of hints.boundFileIds) {
      const rows = await markupCol.model.findAll({ where: { file_id: fileId }, ...txOpts });
      for (const r of rows) {
        const p = toPlainRow(r);
        const key = String(p.markup_no ?? p.id ?? '');
        if (!seenNos.has(key)) {
          seenNos.add(key);
          matched.push(p);
        }
      }
    }
    for (const sapCode of hints.boundMaterials) {
      const rows = await markupCol.model.findAll({ where: { sap_code: sapCode }, ...txOpts });
      for (const r of rows) {
        const p = toPlainRow(r);
        const key = String(p.markup_no ?? p.id ?? '');
        if (!seenNos.has(key)) {
          seenNos.add(key);
          matched.push(p);
        }
      }
    }

    const openMarkups = matched.filter((m) => String(m.status ?? 'open') !== 'resolved');
    if (openMarkups.length > 0) {
      const refIds = openMarkups.map((m) => String(m.markup_no ?? m.id ?? ''));
      return {
        rule,
        label,
        passed: false,
        detail: `存在 ${openMarkups.length} 条未闭环的 3D 图档评审批注（${refIds.slice(0, 3).join('、')}）`,
        refIds,
      };
    }
    return {
      rule,
      label,
      passed: true,
      detail:
        matched.length > 0
          ? `关联 ${matched.length} 条 3D 图档批注已全部闭环`
          : '已关联受控图档/料号且无未闭环 3D 批注',
      refIds: [],
    };
  }

  if (rule === 'dvt_critical_zero') {
    const issueCol = db.getCollection('rd_plm_quality_issues');
    if (!issueCol) {
      return {
        rule,
        label,
        passed: false,
        code: 'PLM_COLLECTION_MISSING',
        detail: 'PLM 质量缺陷集合未注册，按 Fail-Closed 策略拦截',
        refIds: [],
      };
    }
    // [P1-R1] Strictly require verified planning_product_code material link (no hasQualityDeliverable escape!)
    if (!hints.planningProductCode || hints.boundMaterials.size === 0) {
      return {
        rule,
        label,
        passed: false,
        code: 'PLM_LINK_MISSING',
        detail: '项目未关联规划产品编码（planning_product_code），无法核验致命/严重缺陷清零（Fail-Closed）',
        refIds: [],
      };
    }

    const matched: Array<Record<string, unknown>> = [];
    const seenNos = new Set<string>();
    const byProject = await issueCol.model.findAll({
      where: { project_work_item_id: hints.projectId },
      ...txOpts,
    });
    for (const r of byProject) {
      const p = toPlainRow(r);
      const key = String(p.issue_no ?? p.id ?? '');
      if (!seenNos.has(key)) {
        seenNos.add(key);
        matched.push(p);
      }
    }
    for (const mat of hints.boundMaterials) {
      const rows = await issueCol.model.findAll({ where: { material: mat }, ...txOpts });
      for (const r of rows) {
        const p = toPlainRow(r);
        const key = String(p.issue_no ?? p.id ?? '');
        if (!seenNos.has(key)) {
          seenNos.add(key);
          matched.push(p);
        }
      }
    }

    const openCritical = matched.filter((i) => {
      const status = String(i.status ?? 'open');
      const severity = String(i.severity ?? '');
      return status !== 'closed' && (severity === 'S0致命' || severity === 'S1严重');
    });
    if (openCritical.length > 0) {
      const refIds = openCritical.map((i) => String(i.issue_no ?? i.id ?? ''));
      return {
        rule,
        label,
        passed: false,
        detail: `仍有 ${openCritical.length} 项 S0 致命 / S1 严重质量缺陷未闭环（${refIds.slice(0, 3).join('、')}）`,
        refIds,
      };
    }
    return {
      rule,
      label,
      passed: true,
      detail:
        matched.length > 0
          ? `关联 ${matched.length} 项质量缺陷均无 S0/S1 遗留`
          : '无未闭环 S0 致命 / S1 严重质量缺陷',
      refIds: [],
    };
  }

  // rule === 'vault_released'
  const pkgCol = db.getCollection('rd_plm_release_packages');
  if (!pkgCol) {
    return {
      rule,
      label,
      passed: false,
      code: 'PLM_COLLECTION_MISSING',
      detail: 'PLM 受控外发包集合未注册，按 Fail-Closed 策略拦截',
      refIds: [],
    };
  }
  if (!hints.planningProductCode || hints.boundMaterials.size === 0) {
    return {
      rule,
      label,
      passed: false,
      code: 'PLM_LINK_MISSING',
      detail: '项目未关联规划产品编码（planning_product_code），无法核验外发包就绪（Fail-Closed）',
      refIds: [],
    };
  }

  const activeRows = (
    await pkgCol.model.findAll({ where: { status: 'active' }, ...txOpts })
  ).map(toPlainRow);

  const eligiblePkgs = activeRows.filter((p) => {
    const pkgNo = String(p.pkg_no ?? '').trim();
    const sapCodes = parseJsonArray<string>(p.sap_codes_json);
    const fileIds = parseJsonArray<string>(p.file_ids_json);
    const belongsToProduct = sapCodes.includes(hints.planningProductCode!);
    if (!belongsToProduct) return false;
    const linked =
      (pkgNo && hints.boundPackageNos.has(pkgNo)) ||
      sapCodes.some((s) => hints.boundMaterials.has(s)) ||
      fileIds.some((f) => hints.boundFileIds.has(f));
    if (!linked) return false;
    if (p.expires_at) {
      const expMs = Date.parse(String(p.expires_at));
      if (Number.isFinite(expMs) && expMs <= nowMs) return false;
    }
    const maxDl = Number(p.max_downloads ?? 5);
    const dlCount = Number(p.download_count ?? 0);
    return dlCount < maxDl;
  });

  if (eligiblePkgs.length === 0) {
    return {
      rule,
      label,
      passed: false,
      detail: '同库未检测到有效未过期且未超配额的「生效可下载」PLM 受控外发包',
      refIds: [],
    };
  }
  const refIds = eligiblePkgs.map((p) => String(p.pkg_no ?? p.id ?? ''));
  return {
    rule,
    label,
    passed: true,
    detail: `已就绪 ${eligiblePkgs.length} 份有效受控外发包（${refIds.slice(0, 3).join('、')}）`,
    refIds,
  };
}
