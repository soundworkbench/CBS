import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const rdIntelSignalsCollection = defineCollection({
  name: 'rd_intel_signals',
  title: '上游洞察情报与创意价值评分池',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_intel_signal_code', fields: ['signal_code'], unique: true },
    { name: 'uq_rd_intel_ext_uid', fields: ['external_uid'], unique: true },
    { name: 'idx_rd_intel_score_rank', fields: ['weighted_score', 'id'] },
    { name: 'idx_rd_intel_line_status', fields: ['product_line', 'status'] },
    { name: 'idx_rd_intel_source_cat', fields: ['source_channel', 'category'] },
    { name: 'idx_rd_intel_linked_req', fields: ['linked_requirement_id'] },
    { name: 'idx_rd_intel_linked_proj', fields: ['linked_project_id'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'signal_code',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '情报编号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'external_uid',
      unique: true,
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '上游洞察唯一标识', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'source_channel',
      allowNull: false,
      defaultValue: 'internal_idea',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '来源渠道',
        'x-component': 'Select',
        enum: [
          { value: 'insight_center_mcp', label: '洞察中心同步', color: 'purple' },
          { value: 'competitor_watch', label: '竞品动态监控', color: 'orange' },
          { value: 'customer_voc', label: '客户之声 VOC', color: 'blue' },
          { value: 'sales_field', label: '一线销售反馈', color: 'cyan' },
          { value: 'internal_idea', label: '内部研发创意', color: 'green' },
        ],
      },
    },
    {
      type: 'string',
      name: 'product_line',
      allowNull: false,
      defaultValue: 'SHARED',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '归属产线',
        'x-component': 'Select',
        enum: [
          { value: 'EL', label: 'EL · 基础验证', color: 'blue' },
          { value: 'IM', label: 'IM · 光学成像', color: 'purple' },
          { value: 'DA', label: 'DA · 检测分析', color: 'cyan' },
          { value: 'SHARED', label: 'SHARED · 跨线共用', color: 'default' },
        ],
      },
    },
    {
      type: 'string',
      name: 'category',
      allowNull: false,
      defaultValue: 'customer_pain',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '情报分类',
        'x-component': 'Select',
        enum: [
          { value: 'competitor_move', label: '竞品动向', color: 'orange' },
          { value: 'tech_trend', label: '技术趋势', color: 'purple' },
          { value: 'customer_pain', label: '客户痛点', color: 'red' },
          { value: 'cert_regulation', label: '认证法规', color: 'blue' },
          { value: 'cost_down', label: '降本增效', color: 'green' },
        ],
      },
    },
    {
      type: 'string',
      name: 'title',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '情报/创意标题', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'summary',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '核心洞察摘要', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'source_url',
      allowNull: true,
      interface: 'url',
      uiSchema: { type: 'string', title: '来源链接（HTTPS）', 'x-component': 'Input.URL' },
    },
    {
      type: 'integer',
      name: 'score_strategic',
      allowNull: false,
      defaultValue: 3,
      interface: 'integer',
      uiSchema: { type: 'number', title: '战略契合度 (1-5)', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'score_revenue',
      allowNull: false,
      defaultValue: 3,
      interface: 'integer',
      uiSchema: { type: 'number', title: '商业收益潜力 (1-5)', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'score_urgency',
      allowNull: false,
      defaultValue: 3,
      interface: 'integer',
      uiSchema: { type: 'number', title: '市场紧迫性 (1-5)', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'score_effort',
      allowNull: false,
      defaultValue: 3,
      interface: 'integer',
      uiSchema: { type: 'number', title: '研发投入难度 (1-5)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'weighted_score',
      allowNull: false,
      defaultValue: 60,
      interface: 'number',
      uiSchema: { type: 'number', title: '综合价值评分 (0-100)', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'new',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '流转状态',
        'x-component': 'Select',
        enum: [
          { value: 'new', label: '新录入', color: 'default' },
          { value: 'triaging', label: '初筛评估中', color: 'processing' },
          { value: 'shortlisted', label: '高价值入围', color: 'purple' },
          { value: 'converted_req', label: '已转研发需求', color: 'success' },
          { value: 'converted_project', label: '已转立项池', color: 'cyan' },
          { value: 'parked', label: '暂缓搁置', color: 'warning' },
        ],
      },
    },
    {
      type: 'bigInt',
      name: 'linked_requirement_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联 PLM 需求 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'bigInt',
      name: 'linked_project_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联 IPD 项目 ID', 'x-component': 'InputNumber' },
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
      type: 'string',
      name: 'created_by_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '创建人角色称谓', 'x-component': 'Input' },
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

export const INTEL_INTAKE_COLLECTIONS: readonly CollectionOptions[] = [
  rdIntelSignalsCollection,
];

export const INTEL_INTAKE_COLLECTION_NAMES = ['rd_intel_signals'] as const;

export const INTEL_INTAKE_RESTRICTED_REST_COLLECTION_NAMES = ['rd_intel_signals'] as const;

export const INTEL_INTAKE_INDEX_NAMES = [
  'uq_rd_intel_signal_code',
  'uq_rd_intel_ext_uid',
  'idx_rd_intel_score_rank',
  'idx_rd_intel_line_status',
  'idx_rd_intel_source_cat',
  'idx_rd_intel_linked_req',
  'idx_rd_intel_linked_proj',
] as const;

/**
 * 100% idempotent PostgreSQL DDL for Wave 4 Lane L `rd_intel_signals` table & <=60B indexes.
 */
export const INTEL_INTAKE_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_intel_signals" (
  "id" BIGSERIAL PRIMARY KEY,
  "signal_code" VARCHAR(128) NOT NULL,
  "external_uid" VARCHAR(255),
  "source_channel" VARCHAR(64) NOT NULL DEFAULT 'internal_idea',
  "product_line" VARCHAR(32) NOT NULL DEFAULT 'SHARED',
  "category" VARCHAR(64) NOT NULL DEFAULT 'customer_pain',
  "title" VARCHAR(255) NOT NULL,
  "summary" TEXT NOT NULL DEFAULT '',
  "source_url" VARCHAR(1024),
  "score_strategic" INTEGER NOT NULL DEFAULT 3,
  "score_revenue" INTEGER NOT NULL DEFAULT 3,
  "score_urgency" INTEGER NOT NULL DEFAULT 3,
  "score_effort" INTEGER NOT NULL DEFAULT 3,
  "weighted_score" DOUBLE PRECISION NOT NULL DEFAULT 60,
  "status" VARCHAR(32) NOT NULL DEFAULT 'new',
  "linked_requirement_id" BIGINT,
  "linked_project_id" BIGINT,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_name" VARCHAR(255) NOT NULL DEFAULT '研发工程师',
  "created_at" TIMESTAMPTZ DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_intel_signal_code" ON "rd_intel_signals" ("signal_code")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_intel_ext_uid" ON "rd_intel_signals" ("external_uid")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_intel_score_rank" ON "rd_intel_signals" ("weighted_score" DESC, "id" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_intel_line_status" ON "rd_intel_signals" ("product_line", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_intel_source_cat" ON "rd_intel_signals" ("source_channel", "category")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_intel_linked_req" ON "rd_intel_signals" ("linked_requirement_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_intel_linked_proj" ON "rd_intel_signals" ("linked_project_id")`,
];

export function buildIntelIntakeDdlStatements(): string[] {
  return [...INTEL_INTAKE_DDL_STATEMENTS];
}

export function registerIntelIntakeCollections(db: Database): void {
  for (const def of INTEL_INTAKE_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureIntelIntakeTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }

  const statements = buildIntelIntakeDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Intel intake tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
