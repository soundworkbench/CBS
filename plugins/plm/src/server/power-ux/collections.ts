import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const rdSavedViewsCollection = defineCollection({
  name: 'rd_saved_views',
  title: '研发工作台个人筛选视图',
  createdAt: true,
  updatedAt: true,
  indexes: [
    {
      name: 'uq_rd_saved_views_owner_scope_name',
      fields: ['owner_user_id', 'scope', 'name'],
      unique: true,
    },
    {
      name: 'idx_rd_saved_views_owner_scope',
      fields: ['owner_user_id', 'scope'],
    },
    {
      name: 'idx_rd_saved_views_owner_default',
      fields: ['owner_user_id', 'scope', 'is_default'],
    },
    {
      name: 'idx_rd_saved_views_owner_pinned',
      fields: ['owner_user_id', 'scope', 'is_pinned'],
    },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'owner_user_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '所属用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'scope',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '视图作用域',
        'x-component': 'Select',
        enum: [
          { value: 'tasks', label: '研发任务', color: 'blue' },
          { value: 'issues', label: '问题与缺陷', color: 'orange' },
          { value: 'projects', label: '研发项目', color: 'geekblue' },
          { value: 'plm_parts', label: '物料主数据', color: 'green' },
          { value: 'ebom', label: 'EBOM 结构', color: 'purple' },
        ],
      },
    },
    {
      type: 'string',
      name: 'name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '视图名称', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'filters_json',
      allowNull: false,
      defaultValue: {},
      interface: 'json',
      uiSchema: { type: 'object', title: '筛选条件 JSON', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'sort_json',
      allowNull: true,
      interface: 'json',
      uiSchema: { type: 'object', title: '排序配置 JSON', 'x-component': 'Input.JSON' },
    },
    {
      type: 'boolean',
      name: 'is_pinned',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '是否置顶', 'x-component': 'Checkbox' },
    },
    {
      type: 'boolean',
      name: 'is_default',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '是否默认视图', 'x-component': 'Checkbox' },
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

export const POWER_UX_COLLECTIONS: readonly CollectionOptions[] = [
  rdSavedViewsCollection,
];

export const POWER_UX_COLLECTION_NAMES = ['rd_saved_views'] as const;

/**
 * Security Redline: `rd_saved_views` MUST be added to `RESTRICTED_REST_COLLECTION_NAMES`
 * (NEVER granted `loggedIn` native REST `list`/`get`), enforcing per-user owner isolation
 * exclusively via `plmWorkbench:savedViewsList/Upsert/Delete`.
 */
export const POWER_UX_RESTRICTED_REST_COLLECTION_NAMES = ['rd_saved_views'] as const;
export const POWER_UX_READONLY_REST_COLLECTION_NAMES: readonly string[] = [] as const;
export const RESTRICTED_REST_COLLECTION_NAMES = POWER_UX_RESTRICTED_REST_COLLECTION_NAMES;

/**
 * Deterministic, 100% idempotent PostgreSQL DDL for Power UX tables.
 * Every index name is strictly <= 60 bytes (PostgreSQL NAMELEN - 1 safe).
 */
export const POWER_UX_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_saved_views" (
  "id" BIGSERIAL PRIMARY KEY,
  "owner_user_id" BIGINT NOT NULL,
  "scope" VARCHAR(32) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "filters_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "sort_json" JSONB,
  "is_pinned" BOOLEAN NOT NULL DEFAULT FALSE,
  "is_default" BOOLEAN NOT NULL DEFAULT FALSE,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_saved_views_owner_scope_name" ON "rd_saved_views" ("owner_user_id", "scope", "name")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_saved_views_owner_scope_def" ON "rd_saved_views" ("owner_user_id", "scope") WHERE "is_default" = TRUE`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_saved_views_owner_scope" ON "rd_saved_views" ("owner_user_id", "scope")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_saved_views_owner_default" ON "rd_saved_views" ("owner_user_id", "scope", "is_default")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_saved_views_owner_pinned" ON "rd_saved_views" ("owner_user_id", "scope", "is_pinned")`,
];

export function buildPowerUxDdlStatements(): string[] {
  return [...POWER_UX_DDL_STATEMENTS];
}

export function registerPowerUxCollections(db: Database): void {
  for (const def of POWER_UX_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensurePowerUxTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }

  const statements = buildPowerUxDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Power UX schema ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
