import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const COLLAB_OPS_INDEX_NAMES = [
  'idx_rd_comments_entity',
  'idx_rd_comments_parent',
  'idx_rd_comments_author',
  'uq_rd_escal_dedupe_key',
  'idx_rd_escal_entity',
  'idx_rd_escal_level_mode',
  'idx_rd_escal_created_at',
] as const;

export const rdCommentsCollection = defineCollection({
  name: 'rd_comments',
  title: '研发全对象统一评论区',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_comments_entity', fields: ['entity_type', 'entity_id', 'created_at'] },
    { name: 'idx_rd_comments_parent', fields: ['parent_comment_id'] },
    { name: 'idx_rd_comments_author', fields: ['author_user_id'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'entity_type',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '关联对象类型',
        'x-component': 'Select',
        enum: [
          { value: 'project', label: '研发项目' },
          { value: 'task', label: '研发任务' },
          { value: 'issue', label: '缺陷/问题' },
          { value: 'review_node', label: '阶段评审节点' },
          { value: 'drawing_pkg', label: '受控图纸包' },
          { value: 'ecr', label: '工程变更申请 (ECR)' },
          { value: 'ecn', label: '工程变更单 (ECN)' },
        ],
      },
    },
    {
      type: 'string',
      name: 'entity_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '关联对象 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'project_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '评审节点所属项目 ID', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'parent_comment_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '回复父评论 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'text',
      name: 'body',
      allowNull: false,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '评论正文（纯文本）', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'jsonb',
      name: 'mentions_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '被 @ 人员清单（零邮箱/手机）', 'x-component': 'Input.JSON' },
    },
    {
      type: 'bigInt',
      name: 'author_user_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '评论人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'author_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '评论人称谓', 'x-component': 'Input' },
    },
    {
      type: 'boolean',
      name: 'is_deleted',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '是否已撤回', 'x-component': 'Checkbox' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'updated_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const rdEscalationLogsCollection = defineCollection({
  name: 'rd_escalation_logs',
  title: '超期催办与飞书通知安全审计台账',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { name: 'uq_rd_escal_dedupe_key', fields: ['dedupe_key'], unique: true },
    { name: 'idx_rd_escal_entity', fields: ['entity_type', 'entity_id'] },
    { name: 'idx_rd_escal_level_mode', fields: ['escalation_level', 'delivery_mode'] },
    { name: 'idx_rd_escal_created_at', fields: ['created_at'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'dedupe_key',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '幂等去重键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'entity_type',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '对象类型', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'entity_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '对象 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'escalation_level',
      allowNull: false,
      defaultValue: 'L1_soon',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '催办升级级别',
        'x-component': 'Select',
        enum: [
          { value: 'L1_soon', label: 'L1 临期提醒', color: 'blue' },
          { value: 'L2_overdue', label: 'L2 逾期催办', color: 'orange' },
          { value: 'L3_manager', label: 'L3 升级主管', color: 'red' },
        ],
      },
    },
    {
      type: 'string',
      name: 'recipient_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '接收角色/称谓', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'recipient_open_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '接收人飞书标识', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'deep_link',
      allowNull: false,
      interface: 'url',
      uiSchema: { type: 'string', title: '工作台直达深链', 'x-component': 'Input.URL' },
    },
    {
      type: 'string',
      name: 'delivery_mode',
      allowNull: false,
      defaultValue: 'dry_run',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '安全投递模式',
        'x-component': 'Select',
        enum: [
          { value: 'dry_run', label: '干跑预演', color: 'default' },
          { value: 'allowlist_sent', label: '白名单直达', color: 'blue' },
          { value: 'blocked_non_allowlist', label: '非白名单阻断', color: 'orange' },
          { value: 'live_sent', label: '全量直达', color: 'green' },
        ],
      },
    },
    {
      type: 'jsonb',
      name: 'payload_json',
      allowNull: false,
      defaultValue: {},
      interface: 'json',
      uiSchema: { type: 'object', title: '飞书卡片预览与审计载荷', 'x-component': 'Input.JSON' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '记录时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const COLLAB_OPS_COLLECTIONS: readonly CollectionOptions[] = [
  rdCommentsCollection,
  rdEscalationLogsCollection,
];

export const COLLAB_OPS_COLLECTION_NAMES = [
  'rd_comments',
  'rd_escalation_logs',
] as const;

/**
 * 100% idempotent PostgreSQL DDL for `rd_comments` and `rd_escalation_logs`.
 * Every index name is strictly <= 60 bytes (max 23 bytes).
 */
export const COLLAB_OPS_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_comments" (
  "id" BIGSERIAL PRIMARY KEY,
  "entity_type" VARCHAR(64) NOT NULL,
  "entity_id" VARCHAR(128) NOT NULL,
  "project_id" VARCHAR(128),
  "parent_comment_id" BIGINT,
  "body" TEXT NOT NULL,
  "mentions_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "author_user_id" BIGINT NOT NULL,
  "author_name" VARCHAR(255) NOT NULL DEFAULT '研发工程师',
  "is_deleted" BOOLEAN NOT NULL DEFAULT FALSE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE IF EXISTS "rd_comments" ADD COLUMN IF NOT EXISTS "project_id" VARCHAR(128)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_comments_entity" ON "rd_comments" ("entity_type", "entity_id", "created_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_comments_parent" ON "rd_comments" ("parent_comment_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_comments_author" ON "rd_comments" ("author_user_id")`,

  `CREATE TABLE IF NOT EXISTS "rd_escalation_logs" (
  "id" BIGSERIAL PRIMARY KEY,
  "dedupe_key" VARCHAR(255) NOT NULL,
  "entity_type" VARCHAR(64) NOT NULL,
  "entity_id" VARCHAR(128) NOT NULL,
  "escalation_level" VARCHAR(32) NOT NULL DEFAULT 'L1_soon',
  "recipient_name" VARCHAR(255) NOT NULL DEFAULT '研发工程师',
  "recipient_open_id" VARCHAR(128),
  "deep_link" TEXT NOT NULL,
  "delivery_mode" VARCHAR(64) NOT NULL DEFAULT 'dry_run',
  "payload_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_escal_dedupe_key" ON "rd_escalation_logs" ("dedupe_key")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_escal_entity" ON "rd_escalation_logs" ("entity_type", "entity_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_escal_level_mode" ON "rd_escalation_logs" ("escalation_level", "delivery_mode")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_escal_created_at" ON "rd_escalation_logs" ("created_at")`,
];

export function buildCollabOpsDdlStatements(): string[] {
  return [...COLLAB_OPS_DDL_STATEMENTS];
}

export function registerCollabOpsCollections(db: Database): void {
  for (const def of COLLAB_OPS_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureCollabOpsTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildCollabOpsDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Collab-Ops tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
