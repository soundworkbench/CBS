import { policyRoles } from '../rbac-policy';
import { randomBytes } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type {
  InsightCategory,
  InsightSeverity,
  InsightStatus,
  PlanningBundleData,
  PlanningSourceStatus,
} from '../../shared/types';
import type {
  InsightsReconcileStatusResponse,
  InsightsReconcileSummary,
  MarketingSkuInput,
  ReconcileIssueChange,
  ReconcileTriggerSource,
} from '../../shared/wave2-ops/index';
import type { InsightActor } from '../insights-service';
import { getPlanningBundle } from '../planning-service';
import {
  assertWave2HasAllowedRole,
  isWave2UniqueConstraintError,
  Wave2OpsError,
} from './errors';

export const RECONCILE_COOLDOWN_MS = 60_000;

const RECONCILED_CATEGORIES = new Set<InsightCategory>([
  'product_tree_gap',
  'sap_bom_gap',
  'cross_line_mismatch',
]);

const RELEVANT_PRODUCT_TYPES = new Set(['FERT', '9002', 'HAWA']);

const ISSUE_STATUS_PRIORITY: Record<InsightStatus, number> = {
  open: 0,
  in_progress: 1,
  verifying: 2,
  closed: 3,
  ignored: 4,
};

const LINE_ALIAS_MAP: Record<string, string> = {
  L1: '信号产品线',
  信号: '信号产品线',
  信号产品线: '信号产品线',
  L2: '光测产品线',
  光测: '光测产品线',
  光测产品线: '光测产品线',
  L3: '噪声产品线',
  噪声: '噪声产品线',
  噪声产品线: '噪声产品线',
  L4: '示例乙产品线',
  数采: '示例乙产品线',
  示例乙产品线: '示例乙产品线',
  L5: '传感产品线',
  传感: '传感产品线',
  传感产品线: '传感产品线',
};

const MarketingSkuSchema = z
  .object({
    modelCode: z.string().trim().min(1, '产品型号不能为空').max(120),
    productName: z.string().trim().max(240).optional(),
    productLine: z.string().trim().max(120).optional(),
    familyName: z.string().trim().max(120).optional(),
    sapCode: z.string().trim().max(80).optional(),
    skuCount: z.number().int().min(0).max(10000).optional(),
    active: z.boolean().optional(),
  })
  .strict();

// P1-1: Reject empty marketingSkus arrays to prevent false mass-resolution
export const InsightsReconcileRequestSchema = z
  .object({
    marketingSkus: z
      .array(MarketingSkuSchema)
      .min(1, 'marketingSkus 不可为空数组；若需执行默认全量扫描请省略该字段')
      .max(5000)
      .optional(),
    forceRefreshPlanning: z.boolean().optional(),
    trigger: z.enum(['manual', 'scheduled']).optional(),
  })
  .strict();

export interface ReconcileActor extends InsightActor {
  roles?: readonly string[];
}

export interface ThreeWayReconcileOptions {
  marketingSkus?: MarketingSkuInput[];
  planningBundle?: PlanningBundleData;
  forceRefreshPlanning?: boolean;
  trigger?: ReconcileTriggerSource;
  actor: ReconcileActor;
  nowMs?: number;
  cooldownMs?: number;
  bypassCooldown?: boolean;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

interface IndexedPart {
  sapCode: string;
  name: string;
  spec: string;
  productType: string;
  hasBom: boolean;
  usedIn: string[];
}

interface IndexedPlanningProduct {
  modelCode: string;
  name: string;
  lineName: string;
  familyCode: string;
  productId: string;
}

interface CandidateSku {
  modelCode: string;
  normModel: string;
  productName: string;
  productLine: string;
  familyName: string;
  sapCode: string;
  skuCount: number;
  fromExplicitMarketing: boolean;
}

interface DetectedGap {
  category: 'product_tree_gap' | 'sap_bom_gap' | 'cross_line_mismatch';
  severity: InsightSeverity;
  modelCode: string;
  normModel: string;
  sapCode: string;
  productLine: string;
  title: string;
  description: string;
  suggestedAction: string;
  assigneeName: string;
}

interface ReconcilerRuntimeState {
  inflight: Promise<InsightsReconcileSummary> | null;
  lastCompletedAtMs: number;
  lastSummary: InsightsReconcileSummary | null;
}

const runtimeState: ReconcilerRuntimeState = {
  inflight: null,
  lastCompletedAtMs: 0,
  lastSummary: null,
};

export function resetInsightsReconcilerStateForTests(): void {
  runtimeState.inflight = null;
  runtimeState.lastCompletedAtMs = 0;
  runtimeState.lastSummary = null;
}

export function getInsightsReconcileStatus(
  nowMs = Date.now(),
  cooldownMs = RECONCILE_COOLDOWN_MS,
): InsightsReconcileStatusResponse {
  const elapsed =
    runtimeState.lastCompletedAtMs > 0 ? nowMs - runtimeState.lastCompletedAtMs : Infinity;
  const remainingMs = elapsed < cooldownMs ? Math.max(0, cooldownMs - elapsed) : 0;
  return {
    inFlight: runtimeState.inflight !== null,
    cooldownMs,
    cooldownRemainingSec: Math.ceil(remainingMs / 1000),
    lastRun: runtimeState.lastSummary ? structuredClone(runtimeState.lastSummary) : null,
  };
}

function toPlain(row: any): Record<string, any> {
  if (!row) return {};
  return typeof row.toJSON === 'function' ? row.toJSON() : row;
}

function normalizeModelCode(raw: string): string {
  return String(raw ?? '').trim().toUpperCase();
}

function normalizeLineName(raw: string | undefined): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  return LINE_ALIAS_MAP[trimmed] ?? LINE_ALIAS_MAP[trimmed.toUpperCase()] ?? trimmed;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeCodeToken(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.slice(0, 36) || 'ITEM';
}

function parseBoolFlag(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const low = val.trim().toLowerCase();
    return low === 'true' || low === '1' || low === 't' || low === 'yes';
  }
  return false;
}

function parseStringArray(raw: unknown): string[] {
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
      return [];
    }
  }
  return [];
}

function inferProductType(rawType: unknown, sapCode: string): string {
  const explicit = String(rawType ?? '').trim();
  if (RELEVANT_PRODUCT_TYPES.has(explicit)) return explicit;
  const prefix = sapCode.slice(0, 4);
  if (RELEVANT_PRODUCT_TYPES.has(prefix)) return prefix;
  return explicit;
}

function extractLeadingModelCode(text: string): string | null {
  const m = /^\s*((?:CRY|IA|NA|TA)\d{2,5}[A-Z0-9-]*)(?=$|[\s（(/_，,])/i.exec(text);
  return m?.[1] ? m[1].toUpperCase() : null;
}

function buildPlanningIndex(bundle: PlanningBundleData): Map<string, IndexedPlanningProduct> {
  const familyToLine = new Map<string, string>();
  for (const line of bundle.lines ?? []) {
    const lineName = normalizeLineName(line.name || line.code);
    for (const fam of line.families ?? []) {
      if (fam.code) {
        familyToLine.set(fam.code.trim(), lineName);
      }
    }
  }

  const seriesToLine = new Map<string, string>();
  for (const ser of bundle.series ?? []) {
    const resolvedLine =
      normalizeLineName(ser.ln) || familyToLine.get(String(ser.fc ?? '').trim()) || '';
    if (ser.id && resolvedLine) {
      seriesToLine.set(ser.id.trim(), resolvedLine);
    }
  }

  const index = new Map<string, IndexedPlanningProduct>();
  for (const prod of bundle.products ?? []) {
    const explicitCode = normalizeModelCode(prod.c ?? '');
    const inferredCode = explicitCode || extractLeadingModelCode(prod.n ?? '') || '';
    if (!inferredCode) continue;

    const lineName =
      familyToLine.get(String(prod.fc ?? '').trim()) ||
      seriesToLine.get(String(prod.sr ?? '').trim()) ||
      '';

    if (!index.has(inferredCode)) {
      index.set(inferredCode, {
        modelCode: prod.c?.trim() || inferredCode,
        name: String(prod.n ?? '').trim() || inferredCode,
        lineName,
        familyCode: String(prod.fc ?? '').trim(),
        productId: String(prod.id ?? '').trim(),
      });
    }
  }
  return index;
}

function matchPartsForModel(
  parts: IndexedPart[],
  normModel: string,
  preferredSapCode: string,
): {
  matchedParts: IndexedPart[];
  hasPart: boolean;
  hasBom: boolean;
  bomCount: number;
  repSapCode: string;
} {
  const normSap = preferredSapCode.trim().toUpperCase();
  const tokenRegex = new RegExp(`(?<![A-Z0-9])${escapeRegExp(normModel)}(?![A-Z0-9])`, 'i');

  const matched = parts.filter((part) => {
    if (normSap && part.sapCode.toUpperCase() === normSap) return true;
    if (tokenRegex.test(part.name)) return true;
    if (tokenRegex.test(part.spec)) return true;
    if (part.usedIn.some((u) => tokenRegex.test(u))) return true;
    return false;
  });

  const typePriority = (pt: string): number => {
    if (pt === 'FERT') return 0;
    if (pt === '9002') return 1;
    if (pt === 'HAWA') return 2;
    return 3;
  };

  matched.sort((a, b) => {
    if (a.hasBom !== b.hasBom) return a.hasBom ? -1 : 1;
    const tpDiff = typePriority(a.productType) - typePriority(b.productType);
    if (tpDiff !== 0) return tpDiff;
    return a.sapCode.localeCompare(b.sapCode);
  });

  const bomCount = matched.filter((p) => p.hasBom).length;
  return {
    matchedParts: matched,
    hasPart: matched.length > 0,
    hasBom: bomCount > 0,
    bomCount,
    repSapCode: matched[0]?.sapCode ?? preferredSapCode.trim(),
  };
}

function buildAutoIssueCode(
  category: DetectedGap['category'],
  normModel: string,
  existingCodes: Set<string>,
  randomSuffix = false,
): string {
  const prefix =
    category === 'product_tree_gap'
      ? 'AUTO-PTREE'
      : category === 'sap_bom_gap'
        ? 'AUTO-BOM'
        : 'AUTO-LINE';
  const base = `${prefix}-${sanitizeCodeToken(normModel)}`;
  if (!randomSuffix && !existingCodes.has(base)) return base;
  if (randomSuffix) {
    const hex = randomBytes(2).toString('hex').toUpperCase();
    return `${base}-${hex}`;
  }
  let suffix = 2;
  while (existingCodes.has(`${base}-${suffix}`)) {
    suffix++;
  }
  return `${base}-${suffix}`;
}

function appendAutoNote(existingNote: string, autoNote: string): string {
  const trimmed = existingNote.trim();
  if (!trimmed) return autoNote;
  if (trimmed.includes(autoNote)) return trimmed;
  return `${trimmed}\n${autoNote}`;
}

async function runInOptionalTransaction<T>(
  db: Database,
  work: (transaction?: any) => Promise<T>,
): Promise<T> {
  const seq = (db as any)?.sequelize;
  if (seq && typeof seq.transaction === 'function') {
    return seq.transaction(async (tx: any) => work(tx));
  }
  return work(undefined);
}

async function executeReconciliation(
  db: Database,
  opts: ThreeWayReconcileOptions,
  verifiedActor: { userId: string; name: string; roles: string[] },
  nowMs: number,
): Promise<InsightsReconcileSummary> {
  const issuesCol = db.getCollection('rd_insights_issues');
  if (!issuesCol) {
    throw new Wave2OpsError('COLLECTION_MISSING', 500, '缺少 rd_insights_issues 数据表定义');
  }
  const partsCol = db.getCollection('rd_plm_parts');
  if (!partsCol) {
    throw new Wave2OpsError('COLLECTION_MISSING', 500, '缺少 rd_plm_parts 数据表定义');
  }

  const trigger: ReconcileTriggerSource = opts.trigger ?? 'manual';
  const actorName = verifiedActor.name || '三源自动对账引擎';
  const actorUserId = verifiedActor.userId;
  const nowDate = new Date(nowMs);
  const reconciledAt = nowDate.toISOString();
  const dateTag = reconciledAt.slice(0, 10);

  // 1. Load relevant rd_plm_parts (FERT / 9002 / HAWA + has_bom)
  const rawPartRows = await partsCol.model.findAll();
  const relevantParts: IndexedPart[] = [];
  for (const row of rawPartRows) {
    const p = toPlain(row);
    const sapCode = String(p.sap_code ?? '').trim();
    if (!sapCode) continue;
    const productType = inferProductType(p.product_type, sapCode);
    if (!RELEVANT_PRODUCT_TYPES.has(productType)) continue;
    relevantParts.push({
      sapCode,
      name: String(p.name ?? '').trim(),
      spec: String(p.spec ?? '').trim(),
      productType,
      hasBom: parseBoolFlag(p.has_bom),
      usedIn: parseStringArray(p.used_in_json),
    });
  }

  // 2. Load live planning product tree (or injected bundle) BEFORE opening DB write transaction
  let planningBundle: PlanningBundleData;
  let planningSource: PlanningSourceStatus | 'injected';
  if (opts.planningBundle) {
    planningBundle = opts.planningBundle;
    planningSource = 'injected';
  } else {
    const resp = await getPlanningBundle({
      forceRefresh: Boolean(opts.forceRefreshPlanning),
      env: opts.env,
      fetchImpl: opts.fetchImpl,
      nowMs,
    });
    planningBundle = resp;
    planningSource = resp.sourceStatus;
  }
  const planningIndex = buildPlanningIndex(planningBundle);

  // 3. Load existing rd_insights_issues and group ALL rows per (category, normModel)
  const rawIssueRows = await issuesCol.model.findAll();
  const existingIssues = rawIssueRows.map(toPlain);
  const existingCodes = new Set(existingIssues.map((r) => String(r.issue_code ?? '')));

  // P1-1: Group ALL rows per (category, normModel) sorted active-first (never shadow an open issue with a closed one)
  const existingGroupsByCatModel = new Map<string, Array<Record<string, any>>>();
  for (const row of existingIssues) {
    const cat = String(row.category ?? '') as InsightCategory;
    const normModel = normalizeModelCode(row.model_code ?? '');
    if (!RECONCILED_CATEGORIES.has(cat) || !normModel) continue;
    const key = `${cat}::${normModel}`;
    const list = existingGroupsByCatModel.get(key) ?? [];
    list.push(row);
    existingGroupsByCatModel.set(key, list);
  }
  for (const group of existingGroupsByCatModel.values()) {
    group.sort((a, b) => {
      const ra = ISSUE_STATUS_PRIORITY[(a.status || 'open') as InsightStatus] ?? 9;
      const rb = ISSUE_STATUS_PRIORITY[(b.status || 'open') as InsightStatus] ?? 9;
      if (ra !== rb) return ra - rb;
      return String(a.issue_code ?? '').localeCompare(String(b.issue_code ?? ''));
    });
  }

  // 4. Build active marketing SKU candidates & track explicitly retired SKUs (active === false)
  const hasExplicitMarketing = Array.isArray(opts.marketingSkus);
  const candidatesByModel = new Map<string, CandidateSku>();
  const retiredModels = new Set<string>();

  if (hasExplicitMarketing) {
    for (const sku of opts.marketingSkus!) {
      const normModel = normalizeModelCode(sku.modelCode);
      if (!normModel) continue;
      if (sku.active === false) {
        if (!candidatesByModel.has(normModel)) {
          retiredModels.add(normModel);
        }
        continue;
      }
      retiredModels.delete(normModel);
      const prev = candidatesByModel.get(normModel);
      if (prev) {
        prev.skuCount += sku.skuCount ?? 1;
        if (!prev.sapCode && sku.sapCode?.trim()) prev.sapCode = sku.sapCode.trim();
        if (!prev.productLine && sku.productLine?.trim()) {
          prev.productLine = normalizeLineName(sku.productLine);
        }
        if (!prev.productName && sku.productName?.trim()) {
          prev.productName = sku.productName.trim();
        }
      } else {
        candidatesByModel.set(normModel, {
          modelCode: sku.modelCode.trim(),
          normModel,
          productName: sku.productName?.trim() || sku.modelCode.trim(),
          productLine: normalizeLineName(sku.productLine),
          familyName: sku.familyName?.trim() || '',
          sapCode: sku.sapCode?.trim() || '',
          skuCount: sku.skuCount ?? 1,
          fromExplicitMarketing: true,
        });
      }
    }
  } else {
    for (const row of existingIssues) {
      const cat = String(row.category ?? '') as InsightCategory;
      if (cat !== 'product_tree_gap' && cat !== 'sap_bom_gap') continue;
      const normModel = normalizeModelCode(row.model_code ?? '');
      if (!normModel || candidatesByModel.has(normModel)) continue;
      candidatesByModel.set(normModel, {
        modelCode: String(row.model_code ?? '').trim(),
        normModel,
        productName: String(row.model_code ?? '').trim(),
        productLine: normalizeLineName(row.product_line),
        familyName: '',
        sapCode: String(row.sap_code ?? '').trim(),
        skuCount: 1,
        fromExplicitMarketing: false,
      });
    }
    for (const part of relevantParts) {
      if (part.productType !== 'FERT' || !part.hasBom) continue;
      const extracted = extractLeadingModelCode(part.name);
      if (!extracted || candidatesByModel.has(extracted)) continue;
      candidatesByModel.set(extracted, {
        modelCode: extracted,
        normModel: extracted,
        productName: part.name,
        productLine: '',
        familyName: '',
        sapCode: part.sapCode,
        skuCount: 1,
        fromExplicitMarketing: false,
      });
    }
  }

  // 5. Run three-way comparison across all candidates
  const detectedGaps = new Map<string, DetectedGap>();

  for (const cand of candidatesByModel.values()) {
    const sapMatch = matchPartsForModel(relevantParts, cand.normModel, cand.sapCode);
    const planMatch = planningIndex.get(cand.normModel) ?? null;

    // Rule 1: P0 in-sale + SAP BOM exists, missing in Planning Product Tree
    if (sapMatch.hasBom && !planMatch) {
      const key = `product_tree_gap::${cand.normModel}`;
      const line = cand.productLine || '待归属';
      detectedGaps.set(key, {
        category: 'product_tree_gap',
        severity: 'P0',
        modelCode: cand.modelCode,
        normModel: cand.normModel,
        sapCode: sapMatch.repSapCode,
        productLine: line,
        title: `产品树缺口：${cand.modelCode}（${cand.productName}）在售且已有 SAP BOM，规划中心缺失`,
        description: `${dateTag} 三源自动对账核验：${cand.modelCode} 处于在售清单且 SAP 已有 ${sapMatch.bomCount} 个带 BOM 物料（代表料号 ${sapMatch.repSapCode}），但规划中心实时产品树尚未收录。`,
        suggestedAction: `在规划中心「${line}${cand.familyName ? ` / ${cand.familyName}` : ''}」下补录正式产品节点 ${cand.modelCode} 并关联 SAP 料号 ${sapMatch.repSapCode}。`,
        assigneeName: '规划负责人',
      });
    }

    // Rule 2: P1 in-sale, missing SAP part or missing SAP BOM
    if (!sapMatch.hasPart || !sapMatch.hasBom) {
      const key = `sap_bom_gap::${cand.normModel}`;
      const line = cand.productLine || planMatch?.lineName || '待归属';
      const missingKind = !sapMatch.hasPart
        ? 'SAP 查无 FERT/9002/HAWA 正式料号'
        : `SAP 已有料号 ${sapMatch.repSapCode} 但缺失正式制造 BOM`;
      detectedGaps.set(key, {
        category: 'sap_bom_gap',
        severity: 'P1',
        modelCode: cand.modelCode,
        normModel: cand.normModel,
        sapCode: sapMatch.repSapCode,
        productLine: line,
        title: `产研脱节：${cand.modelCode}（${cand.productName}）在售但 ${!sapMatch.hasPart ? 'SAP 缺料号' : 'SAP 缺制造 BOM'}`,
        description: `${dateTag} 三源自动对账核验：${cand.modelCode}（${cand.productName}）处于在售状态，但 ${missingKind}。`,
        suggestedAction: !sapMatch.hasPart
          ? `由研发负责人核验 ${cand.modelCode} 是否为自研或外购件，在 SAP 补建正式料号与制造 BOM。`
          : `在 PLM/SAP 中为 ${cand.modelCode}（${sapMatch.repSapCode}）补齐正式制造 EBOM（若属外购 OEM 件则标注免制造 BOM 类别）。`,
        assigneeName: '研发负责人',
      });
    }

    // Rule 3: P2 cross-line ownership mismatch (Planning line vs Marketing line)
    if (
      cand.fromExplicitMarketing &&
      planMatch &&
      planMatch.lineName &&
      cand.productLine &&
      planMatch.lineName !== cand.productLine
    ) {
      const key = `cross_line_mismatch::${cand.normModel}`;
      detectedGaps.set(key, {
        category: 'cross_line_mismatch',
        severity: 'P2',
        modelCode: cand.modelCode,
        normModel: cand.normModel,
        sapCode: sapMatch.repSapCode,
        productLine: planMatch.lineName,
        title: `跨产线归属不一致：${cand.modelCode}（规划：${planMatch.lineName} ↔ 营销：${cand.productLine}）`,
        description: `${dateTag} 三源自动对账核验：${cand.modelCode}（${cand.productName}）在规划产品树归属「${planMatch.lineName}」，而在营销清单归类于「${cand.productLine}」，跨系统统计口径冲突。`,
        suggestedAction: `由规划负责人与营销接口人对齐 ${cand.modelCode} 的唯一归属产线并同步修正。`,
        assigneeName: '规划负责人',
      });
    }
  }

  // 6 & 7. Transactional idempotent sync into rd_insights_issues (P1-1 + P1-2)
  const changes: ReconcileIssueChange[] = [];
  const handledIssueCodes = new Set<string>();
  let added = 0;
  let autoResolvedToVerifying = 0;
  let stillOpen = 0;
  let unchanged = 0;

  await runInOptionalTransaction(db, async (transaction) => {
    const txOpt = transaction ? { transaction } : {};

    // Step 6: Handle all detected gaps
    for (const [key, gap] of detectedGaps.entries()) {
      const group = existingGroupsByCatModel.get(key) ?? [];

      if (group.length === 0) {
        // P1-2: Safe 23505 unique collision handling with concurrent-existence lookup + 6-attempt retry
        let insertedCode: string | null = null;
        let concurrentExisting: Record<string, any> | null = null;

        for (let attempt = 0; attempt < 6; attempt++) {
          const candidateCode = buildAutoIssueCode(
            gap.category,
            gap.normModel,
            existingCodes,
            attempt > 0,
          );
          try {
            await issuesCol.model.create(
              {
                issue_code: candidateCode,
                title: gap.title,
                category: gap.category,
                severity: gap.severity,
                source_system: 'SAP×营销×规划',
                product_line: gap.productLine,
                model_code: gap.modelCode,
                sap_code: gap.sapCode,
                description: gap.description,
                suggested_action: gap.suggestedAction,
                assignee_name: gap.assigneeName,
                status: 'open',
                resolution_note: '',
                due_date: '',
                updated_by: actorName,
                updated_by_user_id: actorUserId,
                created_at: nowDate,
                updated_at: nowDate,
              },
              txOpt,
            );
            existingCodes.add(candidateCode);
            insertedCode = candidateCode;
            break;
          } catch (err) {
            if (!isWave2UniqueConstraintError(err)) throw err;
            existingCodes.add(candidateCode);

            // Check whether a concurrent insert already created the exact same (category, model_code)
            const catRows = await issuesCol.model.findAll({
              where: { category: gap.category },
              ...txOpt,
            });
            const sameModel = catRows
              .map(toPlain)
              .find((r) => normalizeModelCode(r.model_code ?? '') === gap.normModel);
            if (sameModel) {
              concurrentExisting = sameModel;
              break;
            }
          }
        }

        if (insertedCode) {
          handledIssueCodes.add(insertedCode);
          added++;
          changes.push({
            issueCode: insertedCode,
            modelCode: gap.modelCode,
            category: gap.category,
            severity: gap.severity,
            action: 'added',
            nextStatus: 'open',
          });
        } else if (concurrentExisting) {
          const cCode = String(concurrentExisting.issue_code ?? '');
          const cStatus = (concurrentExisting.status || 'open') as InsightStatus;
          handledIssueCodes.add(cCode);
          if (cStatus === 'open' || cStatus === 'in_progress') {
            stillOpen++;
            changes.push({
              issueCode: cCode,
              modelCode: gap.modelCode,
              category: gap.category,
              severity: gap.severity,
              action: 'still_open',
              previousStatus: cStatus,
              nextStatus: cStatus,
            });
          } else {
            unchanged++;
            changes.push({
              issueCode: cCode,
              modelCode: gap.modelCode,
              category: gap.category,
              severity: gap.severity,
              action: 'unchanged',
              previousStatus: cStatus,
              nextStatus: cStatus,
            });
          }
        } else {
          throw new Wave2OpsError(
            'RECONCILE_ISSUE_CODE_CONFLICT',
            409,
            `自动生成问题编号连续冲突（${gap.category} / ${gap.modelCode}），请稍后重试`,
          );
        }
        continue;
      }

      // Mark EVERY existing issue in this (category, normModel) group so open siblings never leak into Step 7
      for (const existing of group) {
        const issueCode = String(existing.issue_code ?? '');
        handledIssueCodes.add(issueCode);
        const currentStatus = (existing.status || 'open') as InsightStatus;

        if (
          currentStatus === 'closed' ||
          currentStatus === 'ignored' ||
          currentStatus === 'verifying'
        ) {
          unchanged++;
          changes.push({
            issueCode,
            modelCode: String(existing.model_code ?? gap.modelCode),
            category: gap.category,
            severity: (existing.severity || gap.severity) as InsightSeverity,
            action: 'unchanged',
            previousStatus: currentStatus,
            nextStatus: currentStatus,
          });
        } else {
          stillOpen++;
          changes.push({
            issueCode,
            modelCode: String(existing.model_code ?? gap.modelCode),
            category: gap.category,
            severity: (existing.severity || gap.severity) as InsightSeverity,
            action: 'still_open',
            previousStatus: currentStatus,
            nextStatus: currentStatus,
          });
        }
      }
    }

    // Step 7: Re-evaluate remaining tracked existing issues ONLY with positive alignment proof
    for (const row of existingIssues) {
      const issueCode = String(row.issue_code ?? '');
      if (handledIssueCodes.has(issueCode)) continue;

      const cat = String(row.category ?? '') as InsightCategory;
      if (!RECONCILED_CATEGORIES.has(cat)) continue;

      const currentStatus = (row.status || 'open') as InsightStatus;
      const modelCode = String(row.model_code ?? '').trim();
      const normModel = normalizeModelCode(modelCode);
      const severity = (row.severity || 'P1') as InsightSeverity;

      // Never touch closed / ignored / verifying history
      if (
        currentStatus === 'closed' ||
        currentStatus === 'ignored' ||
        currentStatus === 'verifying'
      ) {
        unchanged++;
        changes.push({
          issueCode,
          modelCode,
          category: cat,
          severity,
          action: 'unchanged',
          previousStatus: currentStatus,
          nextStatus: currentStatus,
        });
        continue;
      }

      // Belt-and-suspenders: never auto-resolve a model that is still in detectedGaps
      if (normModel && detectedGaps.has(`${cat}::${normModel}`)) {
        stillOpen++;
        changes.push({
          issueCode,
          modelCode,
          category: cat,
          severity,
          action: 'still_open',
          previousStatus: currentStatus,
          nextStatus: currentStatus,
        });
        continue;
      }

      // P1-1: Require positive proof of alignment (or explicit active:false retirement)
      let alignedReason: string | null = null;
      if (normModel) {
        const sapMatch = matchPartsForModel(relevantParts, normModel, String(row.sap_code ?? ''));
        const planMatch = planningIndex.get(normModel) ?? null;

        if (cat === 'product_tree_gap') {
          if (planMatch) {
            alignedReason = `[${dateTag} 自动三源对账] 规划中心实时产品树已收录 ${modelCode}（${planMatch.lineName || '已归属'}），系统自动流转为待核验，请复核销项。`;
          } else if (retiredModels.has(normModel)) {
            alignedReason = `[${dateTag} 自动三源对账] 营销清单已将 ${modelCode} 明确标记为停售/退市，系统自动流转为待核验，请复核销项。`;
          }
        } else if (cat === 'sap_bom_gap') {
          if (sapMatch.hasBom) {
            alignedReason = `[${dateTag} 自动三源对账] SAP 物料主数据已补齐 ${modelCode}（${sapMatch.repSapCode}）及正式 BOM，系统自动流转为待核验，请复核销项。`;
          } else if (retiredModels.has(normModel)) {
            alignedReason = `[${dateTag} 自动三源对账] 营销清单已将 ${modelCode} 明确标记为停售/退市，系统自动流转为待核验，请复核销项。`;
          }
        } else if (cat === 'cross_line_mismatch') {
          if (retiredModels.has(normModel)) {
            alignedReason = `[${dateTag} 自动三源对账] 营销清单已将 ${modelCode} 明确标记为停售/退市，系统自动流转为待核验，请复核销项。`;
          } else if (hasExplicitMarketing) {
            const cand = candidatesByModel.get(normModel);
            if (
              cand &&
              planMatch &&
              planMatch.lineName &&
              cand.productLine &&
              planMatch.lineName === cand.productLine
            ) {
              alignedReason = `[${dateTag} 自动三源对账] 规划与营销产线归属已统一为「${planMatch.lineName}」，系统自动流转为待核验，请复核销项。`;
            }
          }
        }
      }

      if (alignedReason) {
        const nextNote = appendAutoNote(String(row.resolution_note ?? ''), alignedReason);
        // P1-2: Optimistic status-guarded update prevents overwriting concurrent human closed/ignored edits
        const updateRes = await issuesCol.model.update(
          {
            status: 'verifying',
            resolution_note: nextNote,
            updated_by: actorName,
            updated_by_user_id: actorUserId,
            updated_at: nowDate,
          },
          {
            where: { issue_code: issueCode, status: currentStatus },
            ...txOpt,
          },
        );
        const affectedCount = Array.isArray(updateRes) ? Number(updateRes[0] ?? 0) : 0;
        if (affectedCount > 0) {
          autoResolvedToVerifying++;
          changes.push({
            issueCode,
            modelCode,
            category: cat,
            severity,
            action: 'auto_resolved_to_verifying',
            previousStatus: currentStatus,
            nextStatus: 'verifying',
            note: alignedReason,
          });
        } else {
          // Concurrent human status change won -> do NOT claim auto-resolution
          unchanged++;
          changes.push({
            issueCode,
            modelCode,
            category: cat,
            severity,
            action: 'unchanged',
            previousStatus: currentStatus,
            nextStatus: currentStatus,
          });
        }
      } else {
        stillOpen++;
        changes.push({
          issueCode,
          modelCode,
          category: cat,
          severity,
          action: 'still_open',
          previousStatus: currentStatus,
          nextStatus: currentStatus,
        });
      }
    }
  });

  return {
    reconciledAt,
    trigger,
    planningSource,
    scannedParts: relevantParts.length,
    scannedPlanningProducts: planningIndex.size,
    scannedMarketingSkus: candidatesByModel.size,
    added,
    autoResolvedToVerifying,
    stillOpen,
    unchanged,
    changes,
  };
}

/**
 * Repeatable idempotent Three-Way Reconciliation engine (SAP Parts + Live Planning Tree + Marketing SKUs).
 * Enforces service-layer RBAC, in-process single-flight lock, and 60-second anti-flood cooldown.
 */
export async function runThreeWayReconciliation(
  db: Database,
  opts: ThreeWayReconcileOptions,
): Promise<InsightsReconcileSummary> {
  // P0-1: Service-layer auth & RBAC verification (never allow anonymous/unauthorized direct calls)
  const verifiedActor = assertWave2HasAllowedRole(
    {
      userId: opts.actor?.id != null ? String(opts.actor.id) : null,
      name: opts.actor?.name ?? '',
      roles: opts.actor?.roles,
    },
    policyRoles('insights.reconcile'),
    '三源自动对账',
  );

  // Validate request inputs before acquiring single-flight or checking cooldown
  if (opts.marketingSkus !== undefined) {
    const parsed = InsightsReconcileRequestSchema.safeParse({
      marketingSkus: opts.marketingSkus,
      forceRefreshPlanning: opts.forceRefreshPlanning,
      trigger: opts.trigger,
    });
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? '对账请求参数无效';
      throw new Wave2OpsError('INVALID_RECONCILE_INPUT', 400, `三源对账参数校验失败：${msg}`, {
        issues: parsed.error.issues.slice(0, 8),
      });
    }
  }

  // 1. Single-flight deduplication: concurrent authorized callers join the active run
  if (runtimeState.inflight) {
    return runtimeState.inflight;
  }

  const nowMs = opts.nowMs ?? Date.now();
  const cooldownMs = opts.cooldownMs ?? RECONCILE_COOLDOWN_MS;

  // 2. 60s anti-flood cooldown check
  if (!opts.bypassCooldown && runtimeState.lastCompletedAtMs > 0) {
    const elapsed = nowMs - runtimeState.lastCompletedAtMs;
    if (elapsed >= 0 && elapsed < cooldownMs) {
      const remainingSec = Math.max(1, Math.ceil((cooldownMs - elapsed) / 1000));
      throw new Wave2OpsError(
        'RECONCILE_COOLDOWN',
        429,
        `三源对账冷却中，请在 ${remainingSec} 秒后重试`,
        {
          cooldownRemainingSec: remainingSec,
          lastRun: runtimeState.lastSummary,
        },
      );
    }
  }

  const runPromise = (async () => {
    try {
      const summary = await executeReconciliation(db, opts, verifiedActor, nowMs);
      runtimeState.lastCompletedAtMs = nowMs;
      runtimeState.lastSummary = summary;
      return summary;
    } finally {
      runtimeState.inflight = null;
    }
  })();

  runtimeState.inflight = runPromise;
  return runPromise;
}
