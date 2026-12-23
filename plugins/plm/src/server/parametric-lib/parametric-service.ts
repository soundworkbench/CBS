import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  CATEGORY_CODE_REGEX,
  PARAM_KEY_REGEX,
  PARAM_VALUE_SOURCES,
  type CategoryTreeResponse,
  type ParamCategoryGroupTree,
  type ParamTemplateRecord,
  type ParamValueSource,
  type PartParamRecord,
  type PartParamsGetResponse,
  type PartParamsSaveInput,
  type PartParamsSaveResponse,
} from '../../shared/parametric-lib/index';
import { getCategoryRegistry } from '../plm/category-registry';
import { invalidatePartFacets } from '../plm/parts-facet-cache';
import {
  assertCasAffectedOne,
  assertParametricAuthenticated,
  buildLockTxOpts,
  buildTxOpts,
  isUniqueConstraintError,
  ParametricLibError,
  runInTransaction,
  sanitizeParametricActorName,
  toIsoString,
  toPlain,
  type ParametricLibActor,
} from './errors';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import { parseSapPartText } from './sap-part-auto-parser';
import { parseSiValue } from './si-unit-parser';

export { searchPartsByParams } from './parametric-search-service';
export {
  __resetBatchAutoParseFlightLockForTests,
  batchAutoParseSapParts,
  MAX_BATCH_PARSE_LIMIT,
} from './parametric-batch-service';

const PartParamUpsertItemSchema = z.object({
  param_key: z.string().trim().regex(PARAM_KEY_REGEX, '参数键名仅允许小写字母、数字和下划线'),
  raw_display_value: z.string().trim().max(255, '参数展示值不能超过 255 字符'),
  unit: z.string().trim().max(32).optional(),
  source: z.enum(PARAM_VALUE_SOURCES).optional(),
  confidence: z.coerce.number().min(0).max(1).optional(),
  expected_lock_version: z.coerce.number().int().positive().optional(),
});

const PartParamsSaveSchema = z.object({
  sap_code: z.string().trim().min(1, 'SAP 料号不能为空').max(80, 'SAP 料号不能超过 80 字符'),
  category_code: z.string().trim().regex(CATEGORY_CODE_REGEX, '分类编码格式非法'),
  params: z.array(PartParamUpsertItemSchema).min(1, '至少需要保存一项参数').max(50),
  replace_category: z.boolean().optional(),
});

export function getPartParamsModel(db: Database) {
  const col = db.getCollection('rd_plm_part_params');
  if (!col?.model) {
    throw new ParametricLibError('COLLECTION_MISSING', 500, '数据表 rd_plm_part_params 尚未注册');
  }
  return col.model;
}

export { mapParamTemplateRow } from '../plm/category-registry';

export function mapPartParamRow(raw: unknown): PartParamRecord {
  const p = toPlain(raw);
  const sourceRaw = String(p.source ?? 'manual');
  const source: ParamValueSource = (PARAM_VALUE_SOURCES as readonly string[]).includes(sourceRaw)
    ? (sourceRaw as ParamValueSource)
    : 'manual';
  const numRaw = p.numeric_base_value;
  const numVal =
    numRaw !== null && numRaw !== undefined && numRaw !== '' && Number.isFinite(Number(numRaw))
      ? Number(numRaw)
      : null;
  return {
    id: Number(p.id ?? 0),
    sap_code: String(p.sap_code ?? ''),
    category_code: String(p.category_code ?? ''),
    param_key: String(p.param_key ?? ''),
    raw_display_value: String(p.raw_display_value ?? ''),
    numeric_base_value: numVal,
    unit: String(p.unit ?? ''),
    source,
    confidence: Number.isFinite(Number(p.confidence)) ? Number(p.confidence) : 1.0,
    lock_version: Number(p.lock_version ?? 1),
    updated_by_name: String(p.updated_by_name ?? '研发工程师'),
    created_at: toIsoString(p.created_at ?? p.createdAt),
    updated_at: toIsoString(p.updated_at ?? p.updatedAt),
  };
}

export async function getParametricCategoryTree(db: Database): Promise<CategoryTreeResponse> {
  const registry = await getCategoryRegistry(db);
  const paramRows = (await getPartParamsModel(db).findAll({})).map(mapPartParamRow);
  const partsByCat = new Map<string, Set<string>>();
  for (const row of paramRows) {
    if (!partsByCat.has(row.category_code)) partsByCat.set(row.category_code, new Set());
    partsByCat.get(row.category_code)!.add(row.sap_code);
  }

  const groups: ParamCategoryGroupTree[] = [];
  for (const parent of registry.nodes.values()) {
    const categories = [...registry.leaves.values()].filter(c => c.parent_code === parent.code).map(c => ({
      category_code: c.code, category_name: c.name, parent_group: parent.code,
      template_count: registry.byCategory.get(c.code)?.length ?? 0,
      part_count: partsByCat.get(c.code)?.size ?? 0,
    }));
    if (categories.length) groups.push({ parent_group: parent.code, group_label: parent.name, categories });
  }
  return { groups, total_categories: registry.leaves.size, total_templates: registry.templates.length };
}

export async function getCategoryTemplates(
  db: Database,
  categoryCode: string,
): Promise<ParamTemplateRecord[]> {
  const code = String(categoryCode ?? '').trim();
  if (!CATEGORY_CODE_REGEX.test(code)) {
    throw new ParametricLibError('INVALID_CATEGORY', 400, '分类编码格式非法');
  }
  return (await getCategoryRegistry(db)).byCategory.get(code) ?? [];
}

async function getDraftHint(db: Database, sapCode: string) {
  if (!isPostgresDb(db)) return {};
  const [draft] = await runPgSelect(db, `SELECT category_path, cleansing_status, spec_normalized
    FROM rd_plm_part_specs
    WHERE sap_code = $1 AND superseded_at IS NULL
      AND cleansing_status IN ('external_draft', 'pending_review', 'conflict')
    LIMIT 1`, [sapCode]);
  if (!draft) return {};

  const path = String(draft.category_path ?? '').trim();
  const summary = String(draft.spec_normalized ?? '').trim().slice(0, 300);
  const registry = await getCategoryRegistry(db);
  const suggested = [...registry.leaves.values()].find(cat => cat.name === path)?.code
    ?? parseSapPartText({ name: path }, registry).category_code
    ?? parseSapPartText({ name: summary }, registry).category_code;
  return {
    draft_spec_status: draft.cleansing_status,
    draft_spec_summary: summary,
    suggested_category_code: suggested ?? undefined,
  };
}

export async function getPartParametricValues(
  db: Database,
  sapCodeRaw: string,
): Promise<PartParamsGetResponse> {
  const sapCode = String(sapCodeRaw ?? '').trim();
  if (!sapCode || sapCode.length > 80) {
    throw new ParametricLibError('INVALID_SAP_CODE', 400, '请提供有效的 SAP 料号');
  }
  const paramModel = getPartParamsModel(db);
  const stored = (await paramModel.findAll({ where: { sap_code: sapCode } })).map(mapPartParamRow);

  let partName: string | null = null;
  let partSpec: string | null = null;
  let reuseGrade: string | null = null;
  let lifecycle: string | null = null;
  const partsCol = db.getCollection('rd_plm_parts');
  if (partsCol?.model) {
    const partRow = await partsCol.model.findOne({ where: { sap_code: sapCode } });
    if (partRow) {
      const plain = toPlain(partRow);
      partName = String(plain.name ?? '') || null;
      partSpec = String(plain.spec ?? '') || null;
      reuseGrade = String(plain.reuse_grade ?? '') || null;
      lifecycle = String(plain.lifecycle ?? '') || null;
    }
  }

  const registry = await getCategoryRegistry(db);
  const votes = new Map<string, number>();
  for (const row of stored) {
    if (registry.leaves.has(row.category_code)) votes.set(row.category_code, (votes.get(row.category_code) ?? 0) + 1);
  }
  const categoryCode = [...votes.keys()].sort((a, b) => votes.get(b)! - votes.get(a)! || (a < b ? -1 : 1))[0] ?? null;
  const templates = categoryCode ? registry.byCategory.get(categoryCode) ?? [] : [];

  return {
    sap_code: sapCode,
    part_name: partName,
    part_spec: partSpec,
    reuse_grade: reuseGrade,
    lifecycle,
    category_code: categoryCode,
    ...(stored.length === 0 ? await getDraftHint(db, sapCode) : {}),
    templates,
    params: stored,
  };
}

export async function savePartParametricValues(
  db: Database,
  rawInput: unknown,
  actor: ParametricLibActor,
): Promise<PartParamsSaveResponse> {
  assertParametricAuthenticated(actor);
  const parsed = PartParamsSaveSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ParametricLibError(
      'VALIDATION_ERROR',
      400,
      parsed.error.issues[0]?.message ?? '物料参数提交校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input: PartParamsSaveInput = parsed.data;
  const registry = await getCategoryRegistry(db);
  const templates = registry.byCategory.get(input.category_code) ?? [];
  if (!registry.leaves.has(input.category_code)) {
    throw new ParametricLibError('UNKNOWN_CATEGORY', 404, `未找到物料分类「${input.category_code}」`);
  }

  const tplByKey = new Map(templates.map((t) => [t.param_key, t]));
  const safeActorName = sanitizeParametricActorName(actor.name, actor.userId, actor.roles);
  const paramModel = getPartParamsModel(db);

  const savedRows = await runInTransaction(db, async (tx) => {
    const existingRows = await paramModel.findAll({
      where: { sap_code: input.sap_code },
      ...buildLockTxOpts(tx),
    });
    const existingByKey = new Map<string, PartParamRecord>();
    for (const r of existingRows) {
      const mapped = mapPartParamRow(r);
      existingByKey.set(mapped.param_key, mapped);
    }

    const now = new Date();
    const out: PartParamRecord[] = [];

    for (const item of input.params) {
      if (registry.disabled.has(input.category_code + ':' + item.param_key)) {
        throw new ParametricLibError('DISABLED_PARAMETER', 400, '参数已停用');
      }
      const tpl = tplByKey.get(item.param_key);
      const baseUnit = tpl?.base_unit || item.unit || '';
      let numericBase: number | null = null;
      let displayVal = item.raw_display_value;
      let resolvedUnit = item.unit ?? baseUnit;

      if (tpl?.data_type === 'number_si' && displayVal) {
        const si = parseSiValue(displayVal, baseUnit);
        if (!si) {
          throw new ParametricLibError(
            'INVALID_SI_VALUE',
            400,
            `参数「${tpl.param_label}」的值「${displayVal}」无法解析为合法的 ${baseUnit || '数值'}`,
          );
        }
        numericBase = si.numeric_base_value;
        resolvedUnit = baseUnit || si.base_unit;
      } else if (tpl?.data_type === 'boolean' && displayVal) {
        const lower = displayVal.toLowerCase();
        displayVal = lower === 'true' || lower === '1' || lower === '是' ? 'true' : 'false';
      }

      const source: ParamValueSource = item.source ?? 'manual';
      const confidence = item.confidence ?? (source === 'manual' ? 1.0 : 0.95);
      const existing = existingByKey.get(item.param_key);

      if (existing) {
        if (item.expected_lock_version === undefined) {
          throw new ParametricLibError(
            'LOCK_VERSION_CONFLICT',
            409,
            `参数「${item.param_key}」已被其他用户先行创建或更新（当前 v${existing.lock_version}），请刷新最新参数后再保存`,
            {
              param_key: item.param_key,
              expected_lock_version: null,
              actual_lock_version: existing.lock_version,
            },
          );
        }
        const expectedLock = item.expected_lock_version;
        if (existing.lock_version !== expectedLock) {
          throw new ParametricLibError(
            'LOCK_VERSION_CONFLICT',
            409,
            `参数「${item.param_key}」已被其他用户修改（当前 v${existing.lock_version}，期望 v${expectedLock}）`,
            {
              param_key: item.param_key,
              expected_lock_version: expectedLock,
              actual_lock_version: existing.lock_version,
            },
          );
        }
        const updateRes = await paramModel.update(
          {
            category_code: input.category_code,
            raw_display_value: displayVal,
            numeric_base_value: numericBase,
            unit: resolvedUnit,
            source,
            confidence,
            lock_version: existing.lock_version + 1,
            updated_by_name: safeActorName,
            updated_at: now,
          },
          {
            where: { id: existing.id, lock_version: expectedLock },
            ...buildTxOpts(tx),
          },
        );
        assertCasAffectedOne(updateRes, `物料参数 ${input.sap_code}/${item.param_key}`, expectedLock);
        out.push({
          ...existing,
          category_code: input.category_code,
          raw_display_value: displayVal,
          numeric_base_value: numericBase,
          unit: resolvedUnit,
          source,
          confidence,
          lock_version: existing.lock_version + 1,
          updated_by_name: safeActorName,
          updated_at: now.toISOString(),
        });
      } else {
        if (item.expected_lock_version !== undefined) {
          throw new ParametricLibError(
            'LOCK_VERSION_CONFLICT',
            409,
            `参数「${item.param_key}」不存在或已被删除，无法按乐观锁版本 v${item.expected_lock_version} 更新`,
            {
              param_key: item.param_key,
              expected_lock_version: item.expected_lock_version,
              actual_lock_version: null,
            },
          );
        }
        try {
          const created = await paramModel.create(
            {
              sap_code: input.sap_code,
              category_code: input.category_code,
              param_key: item.param_key,
              raw_display_value: displayVal,
              numeric_base_value: numericBase,
              unit: resolvedUnit,
              source,
              confidence,
              lock_version: 1,
              updated_by_name: safeActorName,
              created_at: now,
              updated_at: now,
            },
            buildTxOpts(tx),
          );
          out.push(mapPartParamRow(created));
        } catch (err) {
          if (isUniqueConstraintError(err)) {
            throw new ParametricLibError(
              'LOCK_VERSION_CONFLICT',
              409,
              `参数「${item.param_key}」存在并发首次创建冲突，请刷新后重试`,
              { param_key: item.param_key },
            );
          }
          throw err;
        }
      }
    }

    return out;
  });

  invalidatePartFacets(db);
  return {
    sap_code: input.sap_code,
    category_code: input.category_code,
    saved_count: savedRows.length,
    params: savedRows,
  };
}
