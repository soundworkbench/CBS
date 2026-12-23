import { defineCollection, type CollectionFieldOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service.js';

/**
 * Wave 2 Track A — Part Master Enrichment additive schema definitions and
 * idempotent PostgreSQL DDL.
 *
 * Strictly additive: all 17 new columns on `rd_plm_parts` are nullable or carry
 * safe non-destructive defaults so existing rows remain untouched.
 */

export const RD_PLM_PARTS_SAP_EXT_FIELDS: readonly CollectionFieldOptions[] = [
  {
    type: 'string',
    name: 'product_old_id',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '旧料号 (SAP)', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'material_shelf',
    allowNull: true,
    interface: 'input',
    uiSchema: {
      type: 'string',
      title: '货架码',
      'x-component': 'Input',
    },
  },
  {
    type: 'string',
    name: 'custom_attr1',
    allowNull: true,
    interface: 'input',
    uiSchema: {
      type: 'string',
      title: '扩展自定义属性',
      'x-component': 'Input',
    },
  },
  {
    type: 'string',
    name: 'low_level_code',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: 'BOM 低层码', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'procurement_type',
    allowNull: true,
    interface: 'select',
    uiSchema: {
      type: 'string',
      title: '采购类型 (E/F/X)',
      'x-component': 'Select',
      enum: [
        { value: 'E', label: '自制生产 (E)', color: 'blue' },
        { value: 'F', label: '外部采购 (F)', color: 'green' },
        { value: 'X', label: '自制/外购均可 (X)', color: 'purple' },
      ],
    },
  },
  {
    type: 'boolean',
    name: 'sap_deletion_flag',
    allowNull: false,
    defaultValue: false,
    interface: 'checkbox',
    uiSchema: { type: 'boolean', title: 'SAP 删除冻结标记', 'x-component': 'Checkbox' },
  },
  {
    type: 'string',
    name: 'serial_profile',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '序列号管理配置', 'x-component': 'Input' },
  },
  {
    type: 'boolean',
    name: 'batch_managed',
    allowNull: false,
    defaultValue: false,
    interface: 'checkbox',
    uiSchema: { type: 'boolean', title: '批次管理标记', 'x-component': 'Checkbox' },
  },
  {
    type: 'text',
    name: 'purchase_text',
    allowNull: true,
    interface: 'textarea',
    uiSchema: { type: 'string', title: 'SAP 采购长文本', 'x-component': 'Input.TextArea' },
  },
];

export const RD_PLM_PARTS_ENG_EXT_FIELDS: readonly CollectionFieldOptions[] = [
  {
    type: 'string',
    name: 'eng_category',
    allowNull: true,
    interface: 'select',
    uiSchema: {
      type: 'string',
      title: 'PLM 工程分类',
      'x-component': 'Select',
      enum: [
        { value: '整机', label: '整机', color: 'blue' },
        { value: '结构件', label: '结构件', color: 'geekblue' },
        { value: 'PCBA', label: 'PCBA', color: 'purple' },
        { value: '电子元器件', label: '电子元器件', color: 'cyan' },
        { value: '传感器模组', label: '传感器模组', color: 'green' },
        { value: '线缆包材', label: '线缆包材', color: 'orange' },
        { value: '软件固件', label: '软件固件', color: 'default' },
      ],
    },
  },
  {
    type: 'string',
    name: 'mfr_brand',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '原厂品牌 (MFR)', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'mpn',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '原厂型号 (MPN)', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'package_spec',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '封装 / 表面工艺', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'preferred_grade',
    allowNull: true,
    interface: 'select',
    uiSchema: {
      type: 'string',
      title: '物料优选等级',
      'x-component': 'Select',
      enum: [
        { value: '优选', label: '优选', color: 'green' },
        { value: 'CBB', label: 'CBB', color: 'blue' },
        { value: '慎用', label: '慎用', color: 'warning' },
        { value: '停产禁选', label: '停产禁选', color: 'error' },
      ],
    },
  },
  {
    type: 'jsonb',
    name: 'compliance_tags_json',
    allowNull: false,
    defaultValue: [],
    interface: 'json',
    uiSchema: { type: 'array', title: '合规与特性标签', 'x-component': 'Input.JSON' },
  },
  {
    type: 'string',
    name: 'datasheet_file_id',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '受控电子仓规格书 ID', 'x-component': 'Input' },
  },
  {
    type: 'integer',
    name: 'eng_lock_version',
    allowNull: false,
    defaultValue: 1,
    interface: 'integer',
    uiSchema: { type: 'number', title: '工程主数据乐观锁版本', 'x-component': 'InputNumber' },
  },
];

export const RD_PLM_PARTS_EXT_FIELDS: readonly CollectionFieldOptions[] = [
  ...RD_PLM_PARTS_SAP_EXT_FIELDS,
  ...RD_PLM_PARTS_ENG_EXT_FIELDS,
];

export const RD_PLM_PARTS_EXT_INDEXES = [
  { fields: ['product_old_id'] },
  { fields: ['material_shelf'] },
  { fields: ['sap_deletion_flag'] },
  { fields: ['eng_category'] },
  { fields: ['preferred_grade'] },
  { fields: ['mpn'] },
] as const;

export const rdPlmPartAuditLogsCollection = defineCollection({
  name: 'rd_plm_part_audit_logs',
  title: 'PLM 物料工程属性修改审计日志',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_plm_part_audit_sap_changed', fields: ['sap_code', 'changed_at'] },
    { name: 'idx_rd_plm_part_audit_source', fields: ['source'] },
    { name: 'idx_rd_plm_part_audit_actor_user_id', fields: ['actor_user_id'] },
    { name: 'idx_rd_plm_part_audit_batch', fields: ['batch_id'] },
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
      name: 'source',
      allowNull: false,
      defaultValue: 'manual',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '变更来源',
        'x-component': 'Select',
        enum: [
          { value: 'manual', label: '手动编辑', color: 'blue' },
          { value: 'excel_import', label: '批量导入', color: 'purple' },
          { value: 'cbb_tag', label: 'CBB 打标', color: 'green' },
        ],
      },
    },
    {
      type: 'string',
      name: 'actor_user_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '操作人用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'actor_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '操作人角色/名称', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'before_json',
      allowNull: false,
      defaultValue: {},
      interface: 'json',
      uiSchema: { type: 'object', title: '修改前快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'after_json',
      allowNull: false,
      defaultValue: {},
      interface: 'json',
      uiSchema: { type: 'object', title: '修改后快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'diff_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '字段级差异明细', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'changed_fields_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '变更字段清单', 'x-component': 'Input.JSON' },
    },
    {
      type: 'integer',
      name: 'lock_version_before',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '变更前版本锁', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'lock_version_after',
      allowNull: false,
      defaultValue: 2,
      interface: 'integer',
      uiSchema: { type: 'number', title: '变更后版本锁', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'batch_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '批量导入批次号', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'reason',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '修改原因', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'date',
      name: 'changed_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '修改时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const PART_MASTER_COLLECTIONS = [rdPlmPartAuditLogsCollection] as const;

export const PART_MASTER_COLLECTION_NAMES: readonly string[] = PART_MASTER_COLLECTIONS.map(
  (c) => c.name,
);

/**
 * Idempotent PostgreSQL additive column, table, and index DDL for Part Master Enrichment.
 * All columns are nullable or specify safe non-destructive defaults for zero-downtime rollout
 * across existing `rd_plm_parts` rows.
 */
export const PART_MASTER_ADDITIVE_MIGRATION_SQL: readonly string[] = [
  // Single atomic metadata-only ALTER TABLE for all 17 additive columns (PG 11+ attmissingval, zero table rewrite)
  `ALTER TABLE IF EXISTS rd_plm_parts
  ADD COLUMN IF NOT EXISTS product_old_id VARCHAR(120),
  ADD COLUMN IF NOT EXISTS material_shelf VARCHAR(120),
  ADD COLUMN IF NOT EXISTS custom_attr1 VARCHAR(255),
  ADD COLUMN IF NOT EXISTS low_level_code VARCHAR(32),
  ADD COLUMN IF NOT EXISTS procurement_type VARCHAR(16),
  ADD COLUMN IF NOT EXISTS sap_deletion_flag BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS serial_profile VARCHAR(64),
  ADD COLUMN IF NOT EXISTS batch_managed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS purchase_text TEXT,
  ADD COLUMN IF NOT EXISTS eng_category VARCHAR(64),
  ADD COLUMN IF NOT EXISTS mfr_brand VARCHAR(120),
  ADD COLUMN IF NOT EXISTS mpn VARCHAR(120),
  ADD COLUMN IF NOT EXISTS package_spec VARCHAR(160),
  ADD COLUMN IF NOT EXISTS preferred_grade VARCHAR(32),
  ADD COLUMN IF NOT EXISTS compliance_tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS datasheet_file_id VARCHAR(120),
  ADD COLUMN IF NOT EXISTS eng_lock_version INTEGER NOT NULL DEFAULT 1`,
  // ---- Audit Table: rd_plm_part_audit_logs ----
  `CREATE TABLE IF NOT EXISTS rd_plm_part_audit_logs (
  "id" BIGSERIAL PRIMARY KEY,
  "sap_code" VARCHAR(80) NOT NULL,
  "source" VARCHAR(32) NOT NULL DEFAULT 'manual',
  "actor_user_id" VARCHAR(120),
  "actor_name" VARCHAR(160) NOT NULL,
  "before_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "after_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "diff_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "changed_fields_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "lock_version_before" INTEGER NOT NULL DEFAULT 1,
  "lock_version_after" INTEGER NOT NULL DEFAULT 2,
  "batch_id" VARCHAR(120),
  "reason" TEXT,
  "changed_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  // ---- Idempotent Indexes ----
  "DO $$ BEGIN IF to_regclass('rd_plm_parts') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS idx_rd_plm_parts_product_old_id ON rd_plm_parts (product_old_id); END IF; END $$",
  "DO $$ BEGIN IF to_regclass('rd_plm_parts') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS idx_rd_plm_parts_material_shelf ON rd_plm_parts (material_shelf); END IF; END $$",
  "DO $$ BEGIN IF to_regclass('rd_plm_parts') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS idx_rd_plm_parts_sap_deletion_flag ON rd_plm_parts (sap_deletion_flag); END IF; END $$",
  "DO $$ BEGIN IF to_regclass('rd_plm_parts') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS idx_rd_plm_parts_eng_category ON rd_plm_parts (eng_category); END IF; END $$",
  "DO $$ BEGIN IF to_regclass('rd_plm_parts') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS idx_rd_plm_parts_preferred_grade ON rd_plm_parts (preferred_grade); END IF; END $$",
  "DO $$ BEGIN IF to_regclass('rd_plm_parts') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS idx_rd_plm_parts_mpn ON rd_plm_parts (mpn); END IF; END $$",
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_part_audit_sap_changed ON rd_plm_part_audit_logs (sap_code, changed_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_part_audit_source ON rd_plm_part_audit_logs (source)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_part_audit_actor_user_id ON rd_plm_part_audit_logs (actor_user_id)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_part_audit_batch ON rd_plm_part_audit_logs (batch_id)',
];

type MutableCollectionLike = {
  setField?: (name: string, options: CollectionFieldOptions) => unknown;
  hasField?: (name: string) => boolean;
  def?: { fields?: CollectionFieldOptions[]; indexes?: Array<{ fields: string[] }> };
};

/**
 * Registers `rd_plm_part_audit_logs` and idempotently appends the 17 additive
 * extension fields onto `rd_plm_parts` at runtime.
 */
export function registerPartMasterCollections(db: Database): void {
  for (const def of PART_MASTER_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }

  const partsCol = db.getCollection('rd_plm_parts') as MutableCollectionLike | undefined;
  if (!partsCol) return;

  for (const rawField of RD_PLM_PARTS_EXT_FIELDS) {
    const rawUi = rawField.uiSchema as Record<string, unknown> | undefined;
    const rawEnum =
      rawUi && Array.isArray(rawUi.enum)
        ? (rawUi.enum as ReadonlyArray<{ value: string; label: string; color?: string }>).map(
            (opt) => ({
              value: opt.value,
              label: opt.label,
              ...(opt.color ? { color: opt.color } : {}),
            }),
          )
        : undefined;
    const uiSchema: CollectionFieldOptions['uiSchema'] = rawUi
      ? {
          ...rawUi,
          ...(rawEnum ? { enum: rawEnum } : {}),
        }
      : undefined;
    const field: CollectionFieldOptions = {
      ...rawField,
      uiSchema,
    };

    const alreadyExists =
      (typeof partsCol.hasField === 'function' && partsCol.hasField(field.name)) ||
      (Array.isArray(partsCol.def?.fields) &&
        partsCol.def.fields.some((f) => f.name === field.name));

    if (!alreadyExists) {
      if (typeof partsCol.setField === 'function') {
        partsCol.setField(field.name, field);
      }
      if (
        Array.isArray(partsCol.def?.fields) &&
        !partsCol.def.fields.some((f) => f.name === field.name)
      ) {
        partsCol.def.fields.push(field);
      }
    }
  }
}

export async function applyPartMasterAdditiveSchemaMigration(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<number> {
  if (!isPostgresDb(db)) return 0;
  if (!db.sequelize || typeof db.sequelize.query !== 'function') return 0;
  let executed = 0;
  for (const sql of PART_MASTER_ADDITIVE_MIGRATION_SQL) {
    try {
      await db.sequelize.query(sql);
      executed += 1;
    } catch (err) {
      logger?.warn?.(
        `[@soundworkbench/plugin-plm] Part Master additive migration skipped (${sql.slice(0, 80)}): ${err instanceof Error ? err.message : String(err)}`,
      );
      throw err;
    }
  }
  return executed;
}
