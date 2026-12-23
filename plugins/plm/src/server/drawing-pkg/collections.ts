import { defineCollection, type CollectionFieldOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * Declarative collection definitions for PLM Structural Drawing Packages
 * (`rd_plm_drawing_packages`, `rd_plm_package_signoffs`) plus the 8 lightweight
 * additive extension fields for `rd_plm_files`.
 *
 * Kept self-contained under `src/server/drawing-pkg/` for zero-conflict merge
 * with concurrent plugin PRs.
 */

export const rdPlmDrawingPackagesCollection = defineCollection({
  name: 'rd_plm_drawing_packages',
  title: 'PLM 结构图纸受控发布包',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { fields: ['package_code'], unique: true },
    { fields: ['product_code', 'status'] },
    { fields: ['stage_stamp'] },
    { fields: ['owner_user_id'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'package_code',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '图纸包编号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'product_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '产品型号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'product_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '产品名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'package_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '发布包名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'discipline',
      allowNull: true,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '图档专业',
        'x-component': 'Select',
        enum: [
          { value: 'structural', label: '结构图档' },
          { value: 'hardware', label: '硬件图档' },
        ],
      },
    },
    {
      type: 'string',
      name: 'version',
      allowNull: false,
      defaultValue: 'V0.1',
      interface: 'input',
      uiSchema: { type: 'string', title: '包版本号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'stage_stamp',
      allowNull: false,
      defaultValue: 'trial',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '受控红章类型',
        'x-component': 'Select',
        enum: [
          { value: 'sample', label: '样机受控 (SAMPLE)', color: 'orange' },
          { value: 'trial', label: '试产受控 (TRIAL)', color: 'blue' },
          { value: 'formal', label: '量产受控 (FORMAL)', color: 'red' },
        ],
      },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'draft',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '签发状态',
        'x-component': 'Select',
        enum: [
          { value: 'draft', label: '草稿', color: 'default' },
          { value: 'in_signoff', label: '会签中', color: 'processing' },
          { value: 'approved', label: '已批准', color: 'cyan' },
          { value: 'released', label: '已签发', color: 'success' },
          { value: 'superseded', label: '已替代', color: 'warning' },
        ],
      },
    },
    {
      type: 'jsonb',
      name: 'craft_folders_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '工艺子目录清单', 'x-component': 'Input.JSON' },
    },
    {
      type: 'integer',
      name: 'file_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '文件数量', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'owner_user_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '负责人用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'owner_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '负责人角色/名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'created_by_user_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '创建人用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'submitted_by_user_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '当前轮次提交人用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'integer',
      name: 'signoff_round',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '会签轮次', 'x-component': 'InputNumber' },
    },
    {
      type: 'boolean',
      name: 'sign_before_download',
      allowNull: false,
      defaultValue: true,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '会签前锁定下载', 'x-component': 'Checkbox' },
    },
    {
      type: 'integer',
      name: 'lock_version',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '乐观锁版本号', 'x-component': 'InputNumber' },
    },
    {
      type: 'jsonb',
      name: 'stamped_digests_json',
      defaultValue: {},
      interface: 'json',
      uiSchema: { type: 'object', title: '服务端受控盖章摘要台账', 'x-component': 'Input.JSON' },
    },
    {
      type: 'text',
      name: 'note',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '发包说明', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'date',
      name: 'released_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '签发盖章时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const rdPlmPackageSignoffsCollection = defineCollection({
  name: 'rd_plm_package_signoffs',
  title: 'PLM 图纸发布包电子会签记录',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { fields: ['package_id', 'round', 'signer_user_id'] },
    { fields: ['package_id', 'decision'] },
    { fields: ['signer_user_id', 'decision'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'package_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '关联图纸包编号', 'x-component': 'Input' },
    },
    {
      type: 'integer',
      name: 'round',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '会签轮次', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'signer_role',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '会签角色/部门', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'signer_user_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '会签人用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'signer_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '会签人名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'decision',
      allowNull: false,
      defaultValue: 'pending',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '会签结论',
        'x-component': 'Select',
        enum: [
          { value: 'pending', label: '待会签', color: 'default' },
          { value: 'approved', label: '已批准', color: 'success' },
          { value: 'rejected', label: '已退回', color: 'error' },
        ],
      },
    },
    {
      type: 'text',
      name: 'comment',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '会签意见', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'date',
      name: 'signed_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '会签时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'string',
      name: 'scope_keyword',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '条件路由关键字', 'x-component': 'Input' },
    },
  ],
});

/**
 * Exact 8 additive extension field definitions to append onto `rd_plm_files`
 * without breaking existing vault behavior.
 */
export const RD_PLM_FILES_DRAWING_EXT_FIELDS = [
  {
    type: 'string',
    name: 'drawing_package_id',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '关联图纸发布包 ID', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'craft_subfolder',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '工艺子目录', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'drawing_no',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '图纸图号', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'cad_format',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: 'CAD/文件格式', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'stamp_level',
    allowNull: false,
    defaultValue: 'none',
    interface: 'select',
    uiSchema: {
      type: 'string',
      title: '受控盖章级别',
      'x-component': 'Select',
      enum: [
        { value: 'none', label: '未盖章', color: 'default' },
        { value: 'sample', label: '样机受控', color: 'orange' },
        { value: 'trial', label: '试产受控', color: 'blue' },
        { value: 'formal', label: '量产受控', color: 'red' },
      ],
    },
  },
  {
    type: 'string',
    name: 'stamped_storage_path',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '受控红章 PDF 存储路径', 'x-component': 'Input' },
  },
  {
    type: 'boolean',
    name: 'signoff_locked',
    allowNull: false,
    defaultValue: false,
    interface: 'checkbox',
    uiSchema: { type: 'boolean', title: '会签下载锁', 'x-component': 'Checkbox' },
  },
  {
    type: 'string',
    name: 'legacy_source_id',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '历史文件 ID', 'x-component': 'Input' },
  },
] as const;

export const RD_PLM_FILES_DRAWING_EXT_INDEXES = [
  { fields: ['drawing_package_id', 'craft_subfolder'] },
  { fields: ['drawing_no'] },
  { fields: ['legacy_source_id'] },
] as const;

export const DRAWING_PKG_COLLECTIONS = [
  rdPlmDrawingPackagesCollection,
  rdPlmPackageSignoffsCollection,
] as const;

export const DRAWING_PKG_COLLECTION_NAMES: readonly string[] = DRAWING_PKG_COLLECTIONS.map(
  (c) => c.name,
);

/**
 * Idempotent PostgreSQL additive column & index DDL for the 8 structural drawing package
 * extension fields on `rd_plm_files`. Guarded by `isPostgresDb(db)`.
 */
export const DRAWING_PKG_ADDITIVE_MIGRATION_SQL: readonly string[] = [
  `ALTER TABLE IF EXISTS rd_plm_drawing_packages ADD COLUMN IF NOT EXISTS discipline VARCHAR(32)`,
  `ALTER TABLE IF EXISTS rd_plm_files ADD COLUMN IF NOT EXISTS drawing_package_id VARCHAR(120)`,
  `ALTER TABLE IF EXISTS rd_plm_files ADD COLUMN IF NOT EXISTS craft_subfolder VARCHAR(120)`,
  `ALTER TABLE IF EXISTS rd_plm_files ADD COLUMN IF NOT EXISTS drawing_no VARCHAR(120)`,
  `ALTER TABLE IF EXISTS rd_plm_files ADD COLUMN IF NOT EXISTS cad_format VARCHAR(40)`,
  `ALTER TABLE IF EXISTS rd_plm_files ADD COLUMN IF NOT EXISTS stamp_level VARCHAR(32) NOT NULL DEFAULT 'none'`,
  `ALTER TABLE IF EXISTS rd_plm_files ADD COLUMN IF NOT EXISTS stamped_storage_path VARCHAR(512)`,
  `ALTER TABLE IF EXISTS rd_plm_files ADD COLUMN IF NOT EXISTS signoff_locked BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE IF EXISTS rd_plm_files ALTER COLUMN signoff_locked SET DEFAULT FALSE`,
  `DO $$ BEGIN IF to_regclass('rd_plm_files') IS NOT NULL THEN UPDATE rd_plm_files SET signoff_locked = FALSE WHERE (drawing_package_id IS NULL OR drawing_package_id = '') AND signoff_locked = TRUE; END IF; END $$`,
  `ALTER TABLE IF EXISTS rd_plm_files ADD COLUMN IF NOT EXISTS legacy_source_id VARCHAR(255)`,
  `DO $$ BEGIN IF to_regclass('rd_plm_files') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'rd_plm_files' AND column_name = 'legacy_source_id' AND character_maximum_length IS NOT NULL AND character_maximum_length < 255) THEN ALTER TABLE rd_plm_files ALTER COLUMN legacy_source_id TYPE VARCHAR(255); END IF; END $$`,
  `DO $$ BEGIN IF to_regclass('rd_plm_files') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS idx_rd_plm_files_drawing_pkg_craft ON rd_plm_files (drawing_package_id, craft_subfolder); END IF; END $$`,
  `DO $$ BEGIN IF to_regclass('rd_plm_files') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS idx_rd_plm_files_drawing_no ON rd_plm_files (drawing_no); END IF; END $$`,
  `DO $$ BEGIN IF to_regclass('rd_plm_files') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS idx_rd_plm_files_legacy_source_id ON rd_plm_files (legacy_source_id); END IF; END $$`,
];

type MutableCollectionLike = {
  setField?: (name: string, options: CollectionFieldOptions) => unknown;
  hasField?: (name: string) => boolean;
  def?: { fields?: CollectionFieldOptions[]; indexes?: Array<{ fields: string[] }> };
};

/**
 * Mounts the 2 structural drawing package collections AND registers the 8 additive
 * fields onto existing `rd_plm_files` at runtime (preserving standalone declarative
 * schema alignment with `nocobase-scripts`).
 */
export function registerDrawingPkgCollections(db: Database): void {
  for (const def of DRAWING_PKG_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }

  const filesCol = db.getCollection('rd_plm_files') as MutableCollectionLike | undefined;
  if (!filesCol) return;

  for (const rawField of RD_PLM_FILES_DRAWING_EXT_FIELDS) {
    const rawUi = rawField.uiSchema as Record<string, unknown> | undefined;
    const rawEnum =
      rawUi && Array.isArray(rawUi.enum)
        ? (rawUi.enum as ReadonlyArray<{ value: string; label: string; color?: string }>).map(
            (opt) => ({ value: opt.value, label: opt.label, ...(opt.color ? { color: opt.color } : {}) }),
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
      (typeof filesCol.hasField === 'function' && filesCol.hasField(field.name)) ||
      (Array.isArray(filesCol.def?.fields) &&
        filesCol.def.fields.some((f) => f.name === field.name));

    if (!alreadyExists) {
      if (typeof filesCol.setField === 'function') {
        filesCol.setField(field.name, field);
      }
      if (
        Array.isArray(filesCol.def?.fields) &&
        !filesCol.def.fields.some((f) => f.name === field.name)
      ) {
        filesCol.def.fields.push(field);
      }
    }
  }
}

export async function applyDrawingPkgAdditiveSchemaMigration(db: Database): Promise<number> {
  if (!isPostgresDb(db)) return 0;
  if (!db.sequelize || typeof db.sequelize.query !== 'function') return 0;
  let executed = 0;
  for (const sql of DRAWING_PKG_ADDITIVE_MIGRATION_SQL) {
    await db.sequelize.query(sql);
    executed += 1;
  }
  return executed;
}
