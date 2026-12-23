import type { Database } from '@nocobase/database';
import { CATEGORY_CODE_REGEX, PARAM_DATA_TYPES, type ParamDataType, type ParamTemplateRecord } from '../../shared/parametric-lib';
import { invalidatePartFacets } from './parts-facet-cache';
import { projectScope } from '../project-scope';
import { CATEGORY_SEEDS, PARAM_TEMPLATE_SEEDS } from '../parametric-lib/catalog-seed';
import type { Category } from '../parametric-lib/category-defaults';
import { ParametricLibError, toIsoString, toPlain } from '../parametric-lib/errors';

function parseJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x)).filter((s) => s.length > 0);
  }
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((x) => String(x)).filter((s) => s.length > 0);
    } catch {
      return [];
    }
  }
  return [];
}

export function mapParamTemplateRow(raw: unknown): ParamTemplateRecord {
  const p = toPlain(raw);
  const typeRaw = String(p.data_type ?? 'text');
  const dataType: ParamDataType = (PARAM_DATA_TYPES as readonly string[]).includes(typeRaw)
    ? (typeRaw as ParamDataType)
    : 'text';
  return {
    id: Number(p.id ?? 0),
    category_code: String(p.category_code ?? ''),
    category_name: String(p.category_name ?? ''),
    parent_group: String(p.parent_group ?? ''),
    external_aliases_json: parseJsonStringArray(p.external_aliases_json),
    is_enabled: p.is_enabled !== false,
    param_key: String(p.param_key ?? ''),
    param_label: String(p.param_label ?? ''),
    data_type: dataType,
    base_unit: String(p.base_unit ?? ''),
    display_units_json: parseJsonStringArray(p.display_units_json),
    enum_options_json: parseJsonStringArray(p.enum_options_json),
    is_required: Boolean(p.is_required),
    sort_order: Number(p.sort_order ?? 10),
    lock_version: Number(p.lock_version ?? 1),
    created_at: toIsoString(p.created_at ?? p.createdAt),
    updated_at: toIsoString(p.updated_at ?? p.updatedAt),
  };
}

export const reservedCodes = new Set(['all', 'preferred_cbb', 'unclassified', 'constructor', 'prototype']);

// A flat alternation of bounded atoms has constant work at each input position.
// Cap the product of the possible repeat counts, including optional atoms.
export function compileParsePattern(pattern: string): RegExp {
  const invalid = () => new ParametricLibError('INVALID_PATTERN', 400, '仅支持长度不超过 160 的安全关键字正则');
  if (typeof pattern !== 'string' || !pattern.trim() || pattern.length > 160) throw invalid();
  const atom = /(?:\\[dDsSwWbB.+*?^$()[\]{}|\\/-]|\[(?:\\[dDsSwW\]\\-]|[^\]\\])+\]|[^\\()[\]{}?*+|])(\?|\{(\d{1,2})(?:,(\d{1,2}))?\})?/uy;
  let paths = 1;
  for (let pos = 0; pos < pattern.length;) {
    if (pattern[pos] === '|') {
      paths = 1;
      pos++;
      continue;
    }
    atom.lastIndex = pos;
    const match = atom.exec(pattern);
    if (!match) throw invalid();
    pos = atom.lastIndex;
    if (!match[1]) continue;
    const min = Number(match[2] ?? 0);
    const max = Number(match[3] ?? match[2] ?? 1);
    paths *= max - min + 1;
    if (max > 32 || min > max || paths > 64) throw invalid();
  }
  try {
    const compiled = new RegExp(pattern, 'iu');
    if (!compiled.test('')) return compiled;
  } catch { /* reject invalid character classes and ranges */ }
  throw invalid();
}

export function buildCategoryRegistry(categories: Category[], templateRows: readonly unknown[]) {
  const nodes = new Map<string, Category>();
  const leaves = new Map<string, Category>();
  const rules: { code: string; regex: RegExp; priority: number }[] = [];
  const ordered = [...categories].sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code));
  function visit(parent: string | null, depth: number) {
    if (depth > 4) return;
    for (const row of ordered) {
      if ((row.parent_code ?? null) !== parent || row.is_enabled === false || nodes.has(row.code)
        || !CATEGORY_CODE_REGEX.test(row.code) || reservedCodes.has(row.code)) continue;
      nodes.set(row.code, row);
      if (row.node_kind === 'leaf_category') {
        leaves.set(row.code, row);
        for (const rule of row.parse_rules_json ?? []) {
          const { pattern, priority = 0 } = typeof rule === 'string' ? { pattern: rule } : rule;
          rules.push({ code: row.code, regex: compileParsePattern(pattern), priority });
        }
      } else if (row.node_kind !== 'fallback_unclassified') visit(row.code, depth + 1);
    }
  }
  visit(null, 1);
  rules.sort((a, b) => a.priority - b.priority);
  const templates: ParamTemplateRecord[] = [];
  const byCategory = new Map<string, ParamTemplateRecord[]>();
  const disabled = new Set<string>();
  for (const t of templateRows.map(mapParamTemplateRow).sort((a, b) => a.sort_order - b.sort_order)) {
    const leaf = leaves.get(t.category_code);
    if (!leaf) continue;
    if (!t.is_enabled) {
      disabled.add(t.category_code + ':' + t.param_key);
      continue;
    }
    t.category_name = leaf.name;
    t.parent_group = leaf.parent_code!;
    templates.push(t);
    const group = byCategory.get(leaf.code) ?? [];
    group.push(t);
    byCategory.set(leaf.code, group);
  }
  return { nodes, leaves, rules, templates, byCategory, disabled };
}

export type CategoryRegistry = ReturnType<typeof buildCategoryRegistry>;
export const defaultRegistry = buildCategoryRegistry(CATEGORY_SEEDS, PARAM_TEMPLATE_SEEDS);
const cache = new WeakMap<Database, { expires: number; result: Promise<CategoryRegistry> }>();

export function invalidateCategoryRegistry(db: Database) {
  cache.delete(projectScope(db)?.source ?? db);
}

async function loadRegistry(db: Database) {
  const categories = db.getCollection('rd_plm_categories')?.model;
  const templates = db.getCollection('rd_plm_param_templates')?.model;
  if (!categories || !templates) throw new ParametricLibError('COLLECTION_MISSING', 500, '物料分类与参数模板尚未注册');
  const [rows, fields] = await Promise.all([categories.findAll({}), templates.findAll({})]);
  return buildCategoryRegistry(rows.map(row => toPlain(row) as Category), fields);
}

export function getCategoryRegistry(db: Database): Promise<CategoryRegistry> {
  const source = projectScope(db)?.source ?? db;
  const prior = cache.get(source);
  if (prior && prior.expires > Date.now()) return prior.result;
  if (prior) invalidatePartFacets(source);
  const result = loadRegistry(source);
  cache.set(source, { expires: Date.now() + 60_000, result });
  void result.catch(() => {
    if (cache.get(source)?.result === result) cache.delete(source);
  });
  return result;
}
