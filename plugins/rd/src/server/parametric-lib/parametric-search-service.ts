import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  CATEGORY_CODE_REGEX,
  PARAM_KEY_REGEX,
  type ParamFilterCriterion,
  type ParamTemplateRecord,
  type ParametricSearchHit,
  type ParametricSearchInput,
  type ParametricSearchResponse,
  type ParamValueSource,
  type PartParamRecord,
} from '../../shared/parametric-lib/index';
import { isPostgresDb } from '../sap-plm-service';
import { ParametricLibError, toPlain } from './errors';
import {
  getPartParamsModel,
  mapPartParamRow,
} from './parametric-service';
import { getCategoryRegistry } from '../plm/category-registry';
import { convertToSiBase } from './si-unit-parser';

const MAX_SEARCH_PAGE_SIZE = 100;

const ParamFilterCriterionSchema = z.object({
  param_key: z.string().trim().regex(PARAM_KEY_REGEX, '筛选参数键名非法'),
  min: z.union([z.number(), z.string().trim().max(64), z.null()]).optional(),
  max: z.union([z.number(), z.string().trim().max(64), z.null()]).optional(),
  unit: z.string().trim().max(32).optional(),
  equals: z.union([z.string().trim().max(255), z.boolean(), z.number(), z.null()]).optional(),
  in_values: z.array(z.string().trim().max(120)).max(30).optional(),
});

const ParametricSearchSchema = z.object({
  category_code: z.string().trim().regex(CATEGORY_CODE_REGEX, '分类编码格式非法'),
  filters: z.array(ParamFilterCriterionSchema).max(20).optional().default([]),
  reuse_grade: z.string().trim().max(64).optional(),
  lifecycle: z.string().trim().max(64).optional(),
  keyword: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_SEARCH_PAGE_SIZE).optional().default(20),
});

interface ResolvedCriterion {
  param_key: string;
  minBase: number | null;
  maxBase: number | null;
  equals: string | null;
  inValues: string[] | null;
}

function resolveFilterCriteria(
  filters: readonly ParamFilterCriterion[],
  tplByKey: Map<string, ParamTemplateRecord>,
): ResolvedCriterion[] {
  const out: ResolvedCriterion[] = [];
  for (const f of filters) {
    if (!PARAM_KEY_REGEX.test(f.param_key)) {
      throw new ParametricLibError('INVALID_FILTER', 400, `非法筛选参数键名: ${f.param_key}`);
    }
    const tpl = tplByKey.get(f.param_key);
    const baseUnit = tpl?.base_unit ?? '';

    let minBase: number | null = null;
    let maxBase: number | null = null;
    if (f.min !== undefined && f.min !== null && String(f.min).trim() !== '') {
      minBase = convertToSiBase(f.min, f.unit, baseUnit);
      if (minBase === null) {
        throw new ParametricLibError('INVALID_FILTER', 400, `筛选下限「${f.min}」无法转换为有效数值`);
      }
    }
    if (f.max !== undefined && f.max !== null && String(f.max).trim() !== '') {
      maxBase = convertToSiBase(f.max, f.unit, baseUnit);
      if (maxBase === null) {
        throw new ParametricLibError('INVALID_FILTER', 400, `筛选上限「${f.max}」无法转换为有效数值`);
      }
    }
    if (minBase !== null && maxBase !== null && minBase > maxBase) {
      throw new ParametricLibError('INVALID_FILTER', 400, `参数「${f.param_key}」筛选下限不能大于上限`);
    }

    const equals =
      f.equals !== undefined && f.equals !== null && String(f.equals).trim() !== ''
        ? String(f.equals).trim()
        : null;
    const inValues =
      Array.isArray(f.in_values) && f.in_values.length > 0
        ? f.in_values.map((v) => v.trim()).filter(Boolean)
        : null;

    if (minBase !== null || maxBase !== null || equals !== null || inValues !== null) {
      out.push({ param_key: f.param_key, minBase, maxBase, equals, inValues });
    }
  }
  return out;
}

async function runPostgresParametricSearch(
  db: Database,
  input: Required<Pick<ParametricSearchInput, 'category_code' | 'page' | 'pageSize'>> &
    ParametricSearchInput,
  templates: ParamTemplateRecord[],
  criteria: ResolvedCriterion[],
): Promise<ParametricSearchResponse> {
  const bind: unknown[] = [input.category_code];
  const whereClauses: string[] = [
    `EXISTS (SELECT 1 FROM "rd_plm_part_params" p0 WHERE p0."sap_code" = parts."sap_code" AND p0."category_code" = $1)`,
  ];

  for (let i = 0; i < criteria.length; i++) {
    const c = criteria[i]!;
    const alias = `pf${i}`;
    bind.push(c.param_key);
    const keyIdx = bind.length;
    const sub: string[] = [
      `${alias}."sap_code" = parts."sap_code"`,
      `${alias}."category_code" = $1`,
      `${alias}."param_key" = $${keyIdx}`,
    ];
    if (c.minBase !== null) {
      bind.push(c.minBase);
      sub.push(`${alias}."numeric_base_value" >= $${bind.length}`);
    }
    if (c.maxBase !== null) {
      bind.push(c.maxBase);
      sub.push(`${alias}."numeric_base_value" <= $${bind.length}`);
    }
    if (c.equals !== null) {
      const asNum = Number(c.equals);
      if (Number.isFinite(asNum)) {
        bind.push(c.equals.toLowerCase(), asNum);
        sub.push(
          `(LOWER(${alias}."raw_display_value") = $${bind.length - 1} OR ${alias}."numeric_base_value" = $${bind.length})`,
        );
      } else {
        bind.push(c.equals.toLowerCase());
        sub.push(`LOWER(${alias}."raw_display_value") = $${bind.length}`);
      }
    }
    if (c.inValues !== null && c.inValues.length > 0) {
      const placeholders: string[] = [];
      for (const v of c.inValues) {
        bind.push(v.toLowerCase());
        placeholders.push(`$${bind.length}`);
      }
      sub.push(`LOWER(${alias}."raw_display_value") IN (${placeholders.join(', ')})`);
    }
    whereClauses.push(`EXISTS (SELECT 1 FROM "rd_plm_part_params" ${alias} WHERE ${sub.join(' AND ')})`);
  }

  if (input.reuse_grade) {
    bind.push(input.reuse_grade);
    whereClauses.push(`parts."reuse_grade" = $${bind.length}`);
  }
  if (input.lifecycle) {
    bind.push(input.lifecycle);
    whereClauses.push(`parts."lifecycle" = $${bind.length}`);
  }
  if (input.keyword) {
    bind.push(`%${input.keyword.replace(/[\\%_]/g, '\\$&')}%`);
    const kwIdx = bind.length;
    whereClauses.push(
      `(parts."sap_code" ILIKE $${kwIdx} ESCAPE '\\' OR parts."name" ILIKE $${kwIdx} ESCAPE '\\' OR COALESCE(parts."spec", '') ILIKE $${kwIdx} ESCAPE '\\')`,
    );
  }

  const whereSql = whereClauses.join(' AND ');
  const countSql = `SELECT COUNT(*)::int AS total FROM "rd_plm_parts" parts WHERE ${whereSql}`;
  const [countRows] = (await db.sequelize.query(countSql, { bind })) as [Array<{ total?: number }>, unknown];
  const total = Number(countRows?.[0]?.total ?? 0);

  const offset = (input.page - 1) * input.pageSize;
  const pageBind = [...bind, input.pageSize, offset];
  const dataSql = `SELECT parts."sap_code", parts."name", parts."rev", parts."spec", parts."reuse_grade", parts."lifecycle"
FROM "rd_plm_parts" parts
WHERE ${whereSql}
ORDER BY parts."sap_code" ASC
LIMIT $${pageBind.length - 1} OFFSET $${pageBind.length}`;
  const [partRows] = (await db.sequelize.query(dataSql, { bind: pageBind })) as [
    Array<Record<string, any>>,
    unknown,
  ];

  const sapCodes = (partRows ?? []).map((r) => String(r.sap_code ?? '')).filter(Boolean);
  const paramMapBySap = new Map<string, ParametricSearchHit['params']>();
  if (sapCodes.length > 0) {
    const ph = sapCodes.map((_, idx) => `$${idx + 2}`).join(', ');
    const paramsSql = `SELECT "sap_code", "param_key", "raw_display_value", "numeric_base_value", "unit", "source"
FROM "rd_plm_part_params"
WHERE "category_code" = $1 AND "sap_code" IN (${ph})`;
    const [pRows] = (await db.sequelize.query(paramsSql, {
      bind: [input.category_code, ...sapCodes],
    })) as [Array<Record<string, any>>, unknown];
    for (const pr of pRows ?? []) {
      const sc = String(pr.sap_code ?? '');
      if (!paramMapBySap.has(sc)) paramMapBySap.set(sc, {});
      paramMapBySap.get(sc)![String(pr.param_key ?? '')] = {
        raw_display_value: String(pr.raw_display_value ?? ''),
        numeric_base_value:
          pr.numeric_base_value !== null && pr.numeric_base_value !== undefined
            ? Number(pr.numeric_base_value)
            : null,
        unit: String(pr.unit ?? ''),
        source: (String(pr.source ?? 'manual') as ParamValueSource) || 'manual',
      };
    }
  }

  const hits: ParametricSearchHit[] = (partRows ?? []).map((p) => {
    const sc = String(p.sap_code ?? '');
    return {
      sap_code: sc,
      name: String(p.name ?? sc),
      rev: String(p.rev ?? 'A.1'),
      spec: String(p.spec ?? ''),
      reuse_grade: String(p.reuse_grade ?? '专用件'),
      lifecycle: String(p.lifecycle ?? 'WIP'),
      category_code: input.category_code,
      params: paramMapBySap.get(sc) ?? {},
    };
  });

  return {
    category_code: input.category_code,
    templates,
    rows: hits,
    total,
    page: input.page,
    pageSize: input.pageSize,
  };
}

export async function searchPartsByParams(
  db: Database,
  rawInput: unknown,
): Promise<ParametricSearchResponse> {
  const parsed = ParametricSearchSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ParametricLibError(
      'VALIDATION_ERROR',
      400,
      parsed.error.issues[0]?.message ?? '参数化搜索条件非法',
      { issues: parsed.error.issues },
    );
  }
  const input: Required<Pick<ParametricSearchInput, 'category_code' | 'page' | 'pageSize'>> &
    ParametricSearchInput = parsed.data;

  const registry = await getCategoryRegistry(db);
  if (!registry.leaves.has(input.category_code)) throw new ParametricLibError('UNKNOWN_CATEGORY', 404, '分类不存在或已停用');
  if (input.filters?.some(f => registry.disabled.has(input.category_code + ':' + f.param_key))) {
    throw new ParametricLibError('DISABLED_PARAMETER', 400, '参数已停用');
  }
  const templates = registry.byCategory.get(input.category_code) ?? [];
  const tplByKey = new Map(templates.map((t) => [t.param_key, t]));
  const criteria = resolveFilterCriteria(input.filters ?? [], tplByKey);

  if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
    return runPostgresParametricSearch(db, input, templates, criteria);
  }

  const paramModel = getPartParamsModel(db);
  const allCatParams = (
    await paramModel.findAll({ where: { category_code: input.category_code } })
  ).map(mapPartParamRow);

  const bySap = new Map<string, Map<string, PartParamRecord>>();
  for (const row of allCatParams) {
    if (!bySap.has(row.sap_code)) bySap.set(row.sap_code, new Map());
    bySap.get(row.sap_code)!.set(row.param_key, row);
  }

  const matchedSapCodes: string[] = [];
  for (const [sapCode, pMap] of bySap.entries()) {
    let ok = true;
    for (const c of criteria) {
      const val = pMap.get(c.param_key);
      if (!val) {
        ok = false;
        break;
      }
      if (c.minBase !== null && (val.numeric_base_value === null || val.numeric_base_value < c.minBase)) {
        ok = false;
        break;
      }
      if (c.maxBase !== null && (val.numeric_base_value === null || val.numeric_base_value > c.maxBase)) {
        ok = false;
        break;
      }
      if (c.equals !== null) {
        const eqNum = Number(c.equals);
        const matchesDisplay = val.raw_display_value.toLowerCase() === c.equals.toLowerCase();
        const matchesNum =
          Number.isFinite(eqNum) &&
          val.numeric_base_value !== null &&
          Math.abs(val.numeric_base_value - eqNum) < 1e-12;
        if (!matchesDisplay && !matchesNum) {
          ok = false;
          break;
        }
      }
      if (c.inValues !== null) {
        const lowerSet = new Set(c.inValues.map((x) => x.toLowerCase()));
        if (!lowerSet.has(val.raw_display_value.toLowerCase())) {
          ok = false;
          break;
        }
      }
    }
    if (ok) matchedSapCodes.push(sapCode);
  }

  const partsCol = db.getCollection('rd_plm_parts');
  const partInfoBySap = new Map<string, Record<string, any>>();
  if (partsCol?.model && matchedSapCodes.length > 0) {
    const partRows = await partsCol.model.findAll({});
    for (const r of partRows) {
      const p = toPlain(r);
      const sc = String(p.sap_code ?? '');
      if (sc) partInfoBySap.set(sc, p);
    }
  }

  const keywordLower = (input.keyword ?? '').trim().toLowerCase();
  const hits: ParametricSearchHit[] = [];
  for (const sapCode of matchedSapCodes.sort()) {
    const part = partInfoBySap.get(sapCode);
    const reuseGrade = String(part?.reuse_grade ?? '');
    const lifecycle = String(part?.lifecycle ?? '');
    const name = String(part?.name ?? sapCode);
    const spec = String(part?.spec ?? '');

    if (input.reuse_grade && reuseGrade !== input.reuse_grade) continue;
    if (input.lifecycle && lifecycle !== input.lifecycle) continue;
    if (
      keywordLower &&
      !sapCode.toLowerCase().includes(keywordLower) &&
      !name.toLowerCase().includes(keywordLower) &&
      !spec.toLowerCase().includes(keywordLower)
    ) {
      continue;
    }

    const pMap = bySap.get(sapCode)!;
    const paramsObj: ParametricSearchHit['params'] = {};
    for (const [k, v] of pMap.entries()) {
      paramsObj[k] = {
        raw_display_value: v.raw_display_value,
        numeric_base_value: v.numeric_base_value,
        unit: v.unit,
        source: v.source,
      };
    }

    hits.push({
      sap_code: sapCode,
      name,
      rev: String(part?.rev ?? 'A.1'),
      spec,
      reuse_grade: reuseGrade || '专用件',
      lifecycle: lifecycle || 'WIP',
      category_code: input.category_code,
      params: paramsObj,
    });
  }

  const total = hits.length;
  const start = (input.page - 1) * input.pageSize;
  return {
    category_code: input.category_code,
    templates,
    rows: hits.slice(start, start + input.pageSize),
    total,
    page: input.page,
    pageSize: input.pageSize,
  };
}
