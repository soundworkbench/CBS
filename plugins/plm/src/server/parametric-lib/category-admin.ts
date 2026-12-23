import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { CATEGORY_CODE_REGEX, PARAM_KEY_REGEX, PARAM_DATA_TYPES } from '../../shared/parametric-lib';
import { catalogText } from '../part-selector/projection';
import { audit } from '../plm-media/common';
import { compileParsePattern, invalidateCategoryRegistry, reservedCodes } from '../plm/category-registry';
import { invalidatePartFacets } from '../plm/parts-facet-cache';
import { CATEGORY_SEEDS } from './catalog-seed';
import { nodeKinds, type Category } from './category-defaults';
import {
  assertCasAffectedOne, buildLockTxOpts, buildTxOpts, ParametricLibError, runInTransaction, toPlain,
  type ParametricLibActor,
} from './errors';

export const adminActions = [
  'parametricCategoryList', 'parametricCategoryUpsert', 'parametricTemplateUpsert',
  'parametricParseRuleTest', 'parametricCategoryReorder',
] as const;
export type AdminAction = typeof adminActions[number];

const code = z.string().regex(CATEGORY_CODE_REGEX).refine(v => !reservedCodes.has(v));
const label = z.string().trim().min(1).max(120).regex(/^[^<>\x00-\x1f]+$/).refine(v => catalogText(v, 120) === v);
const order = z.number().int().min(0).max(2147483647);
const version = z.number().int().min(0).max(2147483646);
const cas = { expected_lock_version: version.optional(), lock_version: version.optional() };
const common = { ...cas, sort_order: order.optional(), is_enabled: z.boolean().optional() };
const pattern = z.string().min(1).max(160);
const rules = z.array(z.union([pattern, z.object({ pattern, priority: order.optional() }).strict()])).max(32);
const category = z.object({
  ...common, code, name: label.optional(), node_kind: z.enum(nodeKinds).optional(), parent_code: code.nullable().optional(),
  sap_product_types_json: z.array(z.string().regex(/^[A-Z0-9_]{1,32}$/)).max(64).optional(),
  is_mechanical: z.boolean().optional(), parse_rules_json: rules.optional(),
}).strict();
const template = z.object({
  ...common, category_code: code, param_key: z.string().regex(PARAM_KEY_REGEX),
  param_label: label.optional(), data_type: z.enum(PARAM_DATA_TYPES).optional(),
  base_unit: z.string().trim().max(32).refine(v => catalogText(v, 32) === v).optional(), display_units_json: z.array(label).max(32).optional(),
  enum_options_json: z.array(label).max(256).optional(), external_aliases_json: z.array(label).max(64).optional(),
  is_required: z.boolean().optional(),
}).strict();
const reorder = z.object({ items: z.array(z.object({ ...cas, code, sort_order: order }).strict()).min(1).max(500) }).strict();
const trial = z.object({ text: z.string().max(512), pattern: pattern.optional(), parse_rules_json: rules.optional() }).strict();

function invalid(message: string): never {
  throw new ParametricLibError('INVALID_CONFIG', 400, message);
}

function validateTree(rows: Category[]) {
  const nodes = new Map(rows.map(r => [r.code, r]));
  const types = new Set<string>();
  const fallbacks = new Set<string>();
  for (const row of rows) {
    const root = row.node_kind === 'sap_group';
    const parent = row.parent_code && nodes.get(row.parent_code);
    if (root ? row.parent_code !== null : !parent || !['sap_group','subgroup'].includes(parent.node_kind)) {
      invalid('分类父节点无效');
    }
    const fixed = CATEGORY_SEEDS.find(c => c.code === row.code);
    if (fixed && (fixed.node_kind === 'sap_group' || fixed.node_kind === 'fallback_unclassified')
      && (!row.is_enabled || fixed.parent_code !== row.parent_code ||
        fixed.sap_product_types_json.slice().sort().join() !== row.sap_product_types_json.slice().sort().join())) {
      invalid('不可改变既有 SAP 家族归属和默认节点');
    }
    if (row.node_kind === 'fallback_unclassified') {
      if (parent && !fixed && CATEGORY_SEEDS.some(c => c.code === parent.code)) invalid('不可更改既有 SAP 家族默认节点');
      if (!parent || parent.node_kind !== 'sap_group' || fallbacks.has(parent.code)) invalid('每个大类只能设置一个默认节点');
      fallbacks.add(parent.code);
    }
    for (const type of row.sap_product_types_json) {
      if (!root || types.has(type)) invalid('SAP 类型归属无效或重复');
      types.add(type);
    }
    let cursor: Category | undefined = row;
    for (let depth = 1; cursor; depth++) {
      if (depth > 4) invalid('分类不得循环或超过四层');
      cursor = cursor.parent_code ? nodes.get(cursor.parent_code) : undefined;
    }
    if (row.node_kind !== 'leaf_category' && row.parse_rules_json.length) invalid('仅细类支持解析规则');
    for (const rule of row.parse_rules_json) compileParsePattern(typeof rule === 'string' ? rule : rule.pattern);
  }
}

function checkVersion(previous: Record<string, any> | undefined, input: {
  lock_version?: number; expected_lock_version?: number;
}) {
  const { lock_version, expected_lock_version } = input;
  if (lock_version != null && expected_lock_version != null && lock_version !== expected_lock_version) invalid('版本号不一致');
  if ((expected_lock_version ?? lock_version ?? 0) !== (previous?.lock_version ?? 0)) {
    throw new ParametricLibError('LOCK_VERSION_CONFLICT', 409, '配置版本已变化，请刷新后重试');
  }
}

export async function categoryAdmin(db: Database, actor: ParametricLibActor, action: AdminAction, body: unknown) {
  if (action === 'parametricParseRuleTest') {
    const input = trial.parse(body);
    const tests = input.pattern ? [input.pattern] : input.parse_rules_json;
    if (!tests?.length) invalid('请提供解析规则');
    const compiled = tests.map(rule => compileParsePattern(typeof rule === 'string' ? rule : rule.pattern));
    return { matched: compiled.some(regex => regex.test(input.text)) };
  }
  const categories = db.getCollection('rd_plm_categories')!.model;
  const templates = db.getCollection('rd_plm_param_templates')!.model;
  if (action === 'parametricCategoryList') {
    const opts = { order: [['sort_order','ASC'], ['id','ASC']] };
    return { categories: (await categories.findAll(opts)).map(toPlain), templates: (await templates.findAll(opts)).map(toPlain) };
  }
  const result = await runInTransaction(db, async tx => {
    const lock = buildLockTxOpts(tx);
    const rows = (await categories.findAll({ ...lock, order: [['code','ASC']] })).map(toPlain) as Category[];
    const nodes = new Map(rows.map(row => [row.code, row]));
    async function write(model: typeof categories, key: string, before: Record<string, any> | undefined, data: Record<string, unknown>) {
      const now = new Date();
      const next = { ...data, updated_at: now, lock_version: (before?.lock_version ?? 0) + 1 };
      const opts = buildTxOpts(tx);
      if (before) {
        const updated = await model.update(next, { ...opts, where: { id: before.id, lock_version: before.lock_version } });
        assertCasAffectedOne(updated, key, before.lock_version);
      } else await model.create({ ...next, created_at: now }, opts);
      const after = { ...before, ...next };
      await audit(db, tx, { ...actor, userId: actor.userId! }, 'category:' + key, action, before ?? {}, after);
      return after;
    }
    if (action === 'parametricTemplateUpsert') {
      const input = template.parse(body);
      const { expected_lock_version, lock_version, ...fields } = input;
      const leaf = nodes.get(input.category_code);
      if (leaf?.node_kind !== 'leaf_category') invalid('模板必须属于细类');
      const where = { category_code: leaf.code, param_key: input.param_key };
      const prior = await templates.findOne({ where, ...lock });
      const previous = prior ? toPlain(prior) : undefined;
      checkVersion(previous, input);
      if (!previous && (!fields.param_label || !fields.data_type)) invalid('缺少参数名称或类型');
      return write(templates, leaf.code, previous, {
        ...fields, category_name: leaf.name, parent_group: leaf.parent_code,
      });
    }
    if (action === 'parametricCategoryReorder') {
      const { items } = reorder.parse(body);
      if (new Set(items.map(i => i.code)).size !== items.length) invalid('排序节点重复');
      const updated = [];
      for (const item of items) {
        const row = nodes.get(item.code);
        if (!row) invalid('分类不存在');
        checkVersion(row, item);
        updated.push(await write(categories, row.code, row, { sort_order: item.sort_order, updated_by_name: actor.name }));
      }
      return { categories: updated };
    }
    const input = category.parse(body);
    const { expected_lock_version, lock_version, ...fields } = input;
    const prior = nodes.get(input.code);
    checkVersion(prior, input);
    if (prior && input.node_kind && prior.node_kind !== input.node_kind) invalid('不可更改节点类型');
    const next = prior ? { ...prior, ...fields, updated_by_name: actor.name } : {
      parent_code: null, is_enabled: true, is_mechanical: false, sort_order: 10,
      sap_product_types_json: [], parse_rules_json: [], ...fields, updated_by_name: actor.name,
    };
    if (!next.name || !next.node_kind) invalid('请提供分类名称与节点类型');
    nodes.set(input.code, next as Category);
    validateTree([...nodes.values()]);
    return write(categories, input.code, prior, next);
  });
  invalidateCategoryRegistry(db);
  invalidatePartFacets(db);
  return result;
}
