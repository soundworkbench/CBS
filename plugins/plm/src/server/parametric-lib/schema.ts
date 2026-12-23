import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * Wave 4 Lane N — PLM Classification Parametric Library Schema (Windchill PartsLink × InvenTree).
 * All PostgreSQL index names are strictly <= 60 bytes and 100% idempotent.
 */

export const rdPlmCategoriesCollection = defineCollection({
  name: 'rd_plm_categories',
  title: 'PLM 物料分类',
  createdAt: true,
  updatedAt: true,
  indexes: [{ name: 'uq_rd_plm_category_code', fields: ['code'], unique: true }],
  fields: [
    {
      name: 'code', type: 'string', allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '分类编码', 'x-component': 'Input' },
    },
    {
      name: 'parent_code', type: 'string',
      interface: 'input',
      uiSchema: { type: 'string', title: '父分类编码', 'x-component': 'Input' },
    },
    {
      name: 'name', type: 'string', allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '分类名称', 'x-component': 'Input' },
    },
    {
      name: 'node_kind', type: 'string', allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '节点类型', 'x-component': 'Input' },
    },
    {
      name: 'sap_product_types_json', type: 'jsonb', allowNull: false, defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: 'SAP 物料类型', 'x-component': 'Input.JSON' },
    },
    {
      name: 'is_mechanical', type: 'boolean', allowNull: false, defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '机械件', 'x-component': 'Checkbox' },
    },
    {
      name: 'parse_rules_json', type: 'jsonb', allowNull: false, defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '关键词解析规则', 'x-component': 'Input.JSON' },
    },
    {
      name: 'sort_order', type: 'integer', allowNull: false, defaultValue: 10,
      interface: 'integer',
      uiSchema: { type: 'number', title: '排序权重', 'x-component': 'InputNumber' },
    },
    {
      name: 'is_enabled', type: 'boolean', allowNull: false, defaultValue: true,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '启用', 'x-component': 'Checkbox' },
    },
    {
      name: 'lock_version', type: 'integer', allowNull: false, defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' },
    },
    {
      name: 'updated_by_name', type: 'string', allowNull: false, defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '维护角色', 'x-component': 'Input' },
    },
    {
      name: 'created_at', type: 'date',
      interface: 'datetime',
      uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' },
    },
    {
      name: 'updated_at', type: 'date',
      interface: 'datetime',
      uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const rdPlmParamTemplatesCollection = defineCollection({
  name: 'rd_plm_param_templates',
  title: 'PLM 分类参数模板字典',
  createdAt: true,
  updatedAt: true,
  indexes: [
    {
      name: 'uq_rd_param_tpl_cat_key',
      fields: ['category_code', 'param_key'],
      unique: true,
    },
    {
      name: 'idx_rd_param_tpl_group',
      fields: ['parent_group', 'category_code'],
    },
    {
      name: 'idx_rd_param_tpl_cat_sort',
      fields: ['category_code', 'sort_order'],
    },
  ],
  fields: [
    {
      name: 'is_enabled', type: 'boolean', allowNull: false, defaultValue: true,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '启用', 'x-component': 'Checkbox' },
    },
    {
      name: 'external_aliases_json', type: 'jsonb', allowNull: false, defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '外部参数别名', 'x-component': 'Input.JSON' },
    },
    {
      type: 'string',
      name: 'category_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '分类编码', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'category_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '分类名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'parent_group',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '所属分类', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'param_key',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '参数键名', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'param_label',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '参数中文名', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'data_type',
      allowNull: false,
      defaultValue: 'text',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '数据类型',
        'x-component': 'Select',
        enum: [
          { value: 'number_si', label: 'SI 数值', color: 'blue' },
          { value: 'enum', label: '枚举选项', color: 'green' },
          { value: 'text', label: '文本', color: 'default' },
          { value: 'boolean', label: '布尔', color: 'orange' },
        ],
      },
    },
    {
      type: 'string',
      name: 'base_unit',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: 'SI 基础单位', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'display_units_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '展示单位列表', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'enum_options_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '枚举候选值', 'x-component': 'Input.JSON' },
    },
    {
      type: 'boolean',
      name: 'is_required',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '是否必填', 'x-component': 'Checkbox' },
    },
    {
      type: 'integer',
      name: 'sort_order',
      allowNull: false,
      defaultValue: 10,
      interface: 'integer',
      uiSchema: { type: 'number', title: '排序权重', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'lock_version',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'updated_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const rdPlmPartParamsCollection = defineCollection({
  name: 'rd_plm_part_params',
  title: 'PLM 物料结构化参数库',
  createdAt: true,
  updatedAt: true,
  indexes: [
    {
      name: 'uq_rd_part_param_code_key',
      fields: ['sap_code', 'param_key'],
      unique: true,
    },
    {
      name: 'idx_rd_part_param_cat_num',
      fields: ['category_code', 'param_key', 'numeric_base_value'],
    },
    {
      name: 'idx_rd_part_param_cat_val',
      fields: ['category_code', 'param_key', 'raw_display_value'],
    },
    {
      name: 'idx_rd_part_param_sap',
      fields: ['sap_code'],
    },
    {
      name: 'idx_rd_part_param_source',
      fields: ['source'],
    },
  ],
  fields: [
    {
      type: 'string',
      name: 'sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: 'SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'category_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '分类编码', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'param_key',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '参数键名', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'raw_display_value',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '展示规格值', 'x-component': 'Input' },
    },
    {
      type: 'double',
      name: 'numeric_base_value',
      allowNull: true,
      interface: 'number',
      uiSchema: { type: 'number', title: 'SI 基础数值', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'unit',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '单位', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'source',
      allowNull: false,
      defaultValue: 'manual',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '参数来源',
        'x-component': 'Select',
        enum: [
          { value: 'auto_parsed', label: '规则自动解析', color: 'blue' },
          { value: 'manual', label: '工程师手工录入', color: 'green' },
          { value: 'external_catalog', label: '外部器件库拉参', color: 'purple' },
        ],
      },
    },
    {
      type: 'double',
      name: 'confidence',
      allowNull: false,
      defaultValue: 1.0,
      interface: 'number',
      uiSchema: { type: 'number', title: '解析置信度', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'lock_version',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'updated_by_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '维护角色', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'updated_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const PARAMETRIC_LIB_COLLECTIONS: readonly CollectionOptions[] = [
  rdPlmParamTemplatesCollection,
  rdPlmPartParamsCollection,
  rdPlmCategoriesCollection,
];

export const PARAMETRIC_LIB_COLLECTION_NAMES = [
  'rd_plm_param_templates',
  'rd_plm_part_params',
  'rd_plm_categories',
] as const;

/**
 * Security Redline: all parametric library tables are restricted from direct `loggedIn`
 * native REST mutations so all reads/writes pass through validated, CAS/RBAC-guarded
 * `plmWorkbench:parametric*` actions.
 */
export const PARAMETRIC_LIB_RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_plm_param_templates',
  'rd_plm_part_params',
  'rd_plm_categories',
] as const;

export const RESTRICTED_REST_COLLECTION_NAMES =
  PARAMETRIC_LIB_RESTRICTED_REST_COLLECTION_NAMES;

export const PARAMETRIC_LIB_INDEX_NAMES = [
  'uq_rd_plm_category_code',
  'uq_rd_param_tpl_cat_key',
  'idx_rd_param_tpl_group',
  'idx_rd_param_tpl_cat_sort',
  'uq_rd_part_param_code_key',
  'idx_rd_part_param_cat_num',
  'idx_rd_part_param_cat_val',
  'idx_rd_part_param_sap',
  'idx_rd_part_param_source',
] as const;

export const PARAMETRIC_LIB_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_plm_categories" (
    id BIGSERIAL PRIMARY KEY, code VARCHAR(64) NOT NULL, parent_code VARCHAR(64),
    name VARCHAR(120) NOT NULL, node_kind VARCHAR(32) NOT NULL
      CHECK (node_kind IN ('sap_group','subgroup','leaf_category','fallback_unclassified')),
    sap_product_types_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_mechanical BOOLEAN NOT NULL DEFAULT FALSE, parse_rules_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    sort_order INTEGER NOT NULL DEFAULT 10, is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    lock_version INTEGER NOT NULL DEFAULT 1, updated_by_name VARCHAR(160) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "createdAt" TIMESTAMPTZ DEFAULT NOW(), "updatedAt" TIMESTAMPTZ DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_plm_category_code" ON rd_plm_categories (code)`,
  `CREATE TABLE IF NOT EXISTS "rd_plm_param_templates" (
  "id" BIGSERIAL PRIMARY KEY,
  "category_code" VARCHAR(64) NOT NULL,
  "category_name" VARCHAR(120) NOT NULL,
  "parent_group" VARCHAR(64) NOT NULL DEFAULT 'passive',
  "param_key" VARCHAR(64) NOT NULL,
  "param_label" VARCHAR(120) NOT NULL,
  "data_type" VARCHAR(24) NOT NULL DEFAULT 'text',
  "base_unit" VARCHAR(32) NOT NULL DEFAULT '',
  "display_units_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "enum_options_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "is_required" BOOLEAN NOT NULL DEFAULT FALSE,
  "sort_order" INTEGER NOT NULL DEFAULT 10,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'rd_plm_param_templates'
        AND column_name = 'parent_group' AND (character_maximum_length IS NULL OR character_maximum_length >= 64))
    THEN
      ALTER TABLE rd_plm_param_templates ALTER COLUMN parent_group TYPE VARCHAR(64);
    END IF;
  END $$`,
  `ALTER TABLE IF EXISTS rd_plm_param_templates ADD COLUMN IF NOT EXISTS is_enabled BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE IF EXISTS rd_plm_param_templates ADD COLUMN IF NOT EXISTS external_aliases_json JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_param_tpl_cat_key" ON "rd_plm_param_templates" ("category_code", "param_key")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_param_tpl_group" ON "rd_plm_param_templates" ("parent_group", "category_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_param_tpl_cat_sort" ON "rd_plm_param_templates" ("category_code", "sort_order")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_part_params" (
  "id" BIGSERIAL PRIMARY KEY,
  "sap_code" VARCHAR(80) NOT NULL,
  "category_code" VARCHAR(64) NOT NULL,
  "param_key" VARCHAR(64) NOT NULL,
  "raw_display_value" VARCHAR(255) NOT NULL DEFAULT '',
  "numeric_base_value" DOUBLE PRECISION,
  "unit" VARCHAR(32) NOT NULL DEFAULT '',
  "source" VARCHAR(32) NOT NULL DEFAULT 'manual',
  "confidence" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "updated_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_part_param_code_key" ON "rd_plm_part_params" ("sap_code", "param_key")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_part_param_cat_num" ON "rd_plm_part_params" ("category_code", "param_key", "numeric_base_value")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_part_param_cat_val" ON "rd_plm_part_params" ("category_code", "param_key", "raw_display_value")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_part_param_sap" ON "rd_plm_part_params" ("sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_part_param_source" ON "rd_plm_part_params" ("source")`,
];

export function registerParametricLibCollections(db: Database): void {
  for (const def of PARAMETRIC_LIB_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureParametricLibTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }

  const statements = [...PARAMETRIC_LIB_DDL_STATEMENTS];
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Parametric Lib tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
