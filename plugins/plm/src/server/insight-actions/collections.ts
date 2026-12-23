import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const rdInsightSyncWatermarksCollection = defineCollection({
  name: 'rd_insight_sync_watermarks',
  title: '洞察中心只读 Data API 同步游标水位表',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_ins_wm_section', fields: ['section'], unique: true },
    { name: 'idx_rd_ins_wm_status', fields: ['last_status'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'section',
      unique: true,
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '洞察栏目（白名单，硬禁 people）',
        'x-component': 'Select',
        enum: [
          { value: 'news', label: '行业新闻 news' },
          { value: 'tenders', label: '招标信息 tenders' },
          { value: 'products', label: '竞品产品 products' },
          { value: 'companies', label: '企业主体 companies' },
          { value: 'industries', label: '行业景气 industries' },
          { value: 'applications', label: '应用场景 applications' },
          { value: 'exhibitions', label: '展会动态 exhibitions' },
          { value: 'taxonomy', label: '分类字典 taxonomy' },
        ],
      },
    },
    {
      type: 'string',
      name: 'cursor_value',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '同步游标', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'cursor_updated_since',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '游标更新时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'jsonb',
      name: 'pending_signals_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '待处理信号' },
    },
    {
      type: 'string',
      name: 'last_as_of',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '上游数据截止标识', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'last_synced_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '最近同步时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'string',
      name: 'last_status',
      allowNull: false,
      defaultValue: 'idle',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '最近同步状态',
        'x-component': 'Select',
        enum: [
          { value: 'idle', label: '待同步', color: 'default' },
          { value: 'ok', label: '已同步', color: 'success' },
          { value: 'degraded', label: '降级本地模式', color: 'warning' },
          { value: 'error', label: '同步异常', color: 'error' },
        ],
      },
    },
    {
      type: 'integer',
      name: 'fetched_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '最近拉取条数', 'x-component': 'InputNumber' },
    },
    {
      type: 'text',
      name: 'last_error',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '最近异常摘要', 'x-component': 'Input.TextArea' },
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

export const rdInsightRecommendationsCollection = defineCollection({
  name: 'rd_insight_recommendations',
  title: '研发洞察行动建议卡（4 类建议 → 一键转化闭环）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_ins_rec_code', fields: ['rec_code'], unique: true },
    { name: 'uq_rd_ins_rec_dedup', fields: ['dedup_key'], unique: true },
    { name: 'idx_rd_ins_rec_type_stat', fields: ['rec_type', 'status'] },
    { name: 'idx_rd_ins_rec_prio_stat', fields: ['priority', 'status'] },
    { name: 'idx_rd_ins_rec_line_stat', fields: ['product_line', 'status'] },
    { name: 'idx_rd_ins_rec_conv_tgt', fields: ['converted_target_type', 'converted_target_id'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'rec_code',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '建议编号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'dedup_key',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '幂等去重键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'rec_type',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '建议类型',
        'x-component': 'Select',
        enum: [
          { value: 'new_charter', label: '新产品立项建议', color: 'purple' },
          { value: 'product_upgrade', label: '现有产品改进建议', color: 'blue' },
          { value: 'tech_preresearch', label: '技术预研建议', color: 'cyan' },
          { value: 'tender_compliance', label: '招标/认证缺口响应', color: 'orange' },
        ],
      },
    },
    {
      type: 'string',
      name: 'priority',
      allowNull: false,
      defaultValue: 'P1',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '优先级',
        'x-component': 'Select',
        enum: [
          { value: 'P0', label: 'P0 紧急', color: 'error' },
          { value: 'P1', label: 'P1 高优', color: 'warning' },
          { value: 'P2', label: 'P2 常规', color: 'default' },
        ],
      },
    },
    {
      type: 'string',
      name: 'title',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '建议标题', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'rationale',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '触发依据与分析', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'text',
      name: 'recommended_action',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '建议研发行动', 'x-component': 'Input.TextArea' },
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
          { value: 'EL', label: 'EL · 基础验证' },
          { value: 'IM', label: 'IM · 光学成像' },
          { value: 'DA', label: 'DA · 检测分析' },
          { value: 'SHARED', label: 'SHARED · 跨线共用' },
        ],
      },
    },
    {
      type: 'string',
      name: 'target_model_or_sap',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '目标型号或 SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'integer',
      name: 'confidence_score',
      allowNull: false,
      defaultValue: 70,
      interface: 'integer',
      uiSchema: { type: 'number', title: '置信度评分 (0-100)', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'signal_count',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联信号数量', 'x-component': 'InputNumber' },
    },
    {
      type: 'jsonb',
      name: 'evidence_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '真实来源证据清单', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'comparison_json',
      allowNull: true,
      interface: 'json',
      uiSchema: { type: 'object', title: '竞品 vs 基准产品差距摘要', 'x-component': 'Input.JSON' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'open',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '决策状态',
        'x-component': 'Select',
        enum: [
          { value: 'open', label: '待决策', color: 'processing' },
          { value: 'adopted', label: '已采纳闭环', color: 'success' },
          { value: 'snoozed', label: '已暂缓', color: 'warning' },
          { value: 'dismissed', label: '已忽略', color: 'default' },
        ],
      },
    },
    {
      type: 'date',
      name: 'snooze_until',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '暂缓截止时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'text',
      name: 'decision_reason',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '人工决策说明', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'converted_target_type',
      allowNull: true,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '转化目标类型',
        'x-component': 'Select',
        enum: [
          { value: 'business_case', label: '商业论证草稿' },
          { value: 'requirement', label: 'PLM 研发需求' },
          { value: 'ecr', label: '工程变更申请 ECR' },
          { value: 'tech_trl', label: 'TRL 技术预研条目' },
          { value: 'ipd_task', label: 'IPD 合规攻关任务' },
        ],
      },
    },
    {
      type: 'bigInt',
      name: 'converted_target_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '转化目标记录 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'converted_target_code',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '转化目标业务单号', 'x-component': 'Input' },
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
      name: 'decided_by_user_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '决策人用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'decided_by_name',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '决策人角色称谓（零 PII）', 'x-component': 'Input' },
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

export const INSIGHT_ACTIONS_COLLECTIONS: readonly CollectionOptions[] = [
  rdInsightSyncWatermarksCollection,
  rdInsightRecommendationsCollection,
];

export const INSIGHT_ACTIONS_COLLECTION_NAMES = [
  'rd_insight_sync_watermarks',
  'rd_insight_recommendations',
] as const;

export const RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_insight_sync_watermarks',
  'rd_insight_recommendations',
] as const;

export const INSIGHT_ACTIONS_RESTRICTED_REST_COLLECTION_NAMES =
  RESTRICTED_REST_COLLECTION_NAMES;

export const INSIGHT_ACTIONS_INDEX_NAMES = [
  'uq_rd_ins_wm_section',
  'idx_rd_ins_wm_status',
  'uq_rd_ins_rec_code',
  'uq_rd_ins_rec_dedup',
  'idx_rd_ins_rec_type_stat',
  'idx_rd_ins_rec_prio_stat',
  'idx_rd_ins_rec_line_stat',
  'idx_rd_ins_rec_conv_tgt',
] as const;

export const INSIGHT_ACTIONS_CONSTRAINT_NAMES = [
  'chk_rd_ins_wm_section',
  'chk_rd_ins_wm_status',
  'chk_rd_ins_wm_count',
  'chk_rd_ins_rec_type',
  'chk_rd_ins_rec_prio',
  'chk_rd_ins_rec_conf',
  'chk_rd_ins_rec_sigcnt',
  'chk_rd_ins_rec_status',
  'chk_rd_ins_rec_conv',
] as const;

/**
 * 100% idempotent PostgreSQL DDL for `rd_insight_sync_watermarks` and `rd_insight_recommendations`.
 * Every index & constraint identifier is strictly <= 60 bytes, and `chk_rd_ins_wm_section`
 * enforces whitelist-only sections while hard-blocking `people`.
 */
export const INSIGHT_ACTIONS_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_insight_sync_watermarks" (
  "id" BIGSERIAL PRIMARY KEY,
  "section" VARCHAR(32) NOT NULL,
  "cursor_value" VARCHAR(255),
  "last_as_of" VARCHAR(128),
  "last_synced_at" TIMESTAMPTZ,
  "last_status" VARCHAR(24) NOT NULL DEFAULT 'idle',
  "fetched_count" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT "chk_rd_ins_wm_section" CHECK ("section" IN ('news','tenders','products','companies','industries','applications','exhibitions','taxonomy') AND "section" <> 'people'),
  CONSTRAINT "chk_rd_ins_wm_status" CHECK ("last_status" IN ('idle','ok','degraded','error')),
  CONSTRAINT "chk_rd_ins_wm_count" CHECK ("fetched_count" >= 0)
)`,
  `ALTER TABLE "rd_insight_sync_watermarks" ADD COLUMN IF NOT EXISTS "pending_signals_json" JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE "rd_insight_sync_watermarks" ADD COLUMN IF NOT EXISTS "cursor_updated_since" TIMESTAMPTZ`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_ins_wm_section" ON "rd_insight_sync_watermarks" ("section")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ins_wm_status" ON "rd_insight_sync_watermarks" ("last_status")`,

  `CREATE TABLE IF NOT EXISTS "rd_insight_recommendations" (
  "id" BIGSERIAL PRIMARY KEY,
  "rec_code" VARCHAR(64) NOT NULL,
  "dedup_key" VARCHAR(180) NOT NULL,
  "rec_type" VARCHAR(32) NOT NULL,
  "priority" VARCHAR(8) NOT NULL DEFAULT 'P1',
  "title" VARCHAR(255) NOT NULL,
  "rationale" TEXT NOT NULL DEFAULT '',
  "recommended_action" TEXT NOT NULL DEFAULT '',
  "product_line" VARCHAR(32) NOT NULL DEFAULT 'SHARED',
  "target_model_or_sap" VARCHAR(128),
  "confidence_score" INTEGER NOT NULL DEFAULT 70,
  "signal_count" INTEGER NOT NULL DEFAULT 1,
  "evidence_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "comparison_json" JSONB,
  "status" VARCHAR(24) NOT NULL DEFAULT 'open',
  "snooze_until" TIMESTAMPTZ,
  "decision_reason" TEXT,
  "converted_target_type" VARCHAR(32),
  "converted_target_id" BIGINT,
  "converted_target_code" VARCHAR(128),
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "decided_by_user_id" VARCHAR(128),
  "decided_by_name" VARCHAR(120),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT "chk_rd_ins_rec_type" CHECK ("rec_type" IN ('new_charter','product_upgrade','tech_preresearch','tender_compliance')),
  CONSTRAINT "chk_rd_ins_rec_prio" CHECK ("priority" IN ('P0','P1','P2')),
  CONSTRAINT "chk_rd_ins_rec_conf" CHECK ("confidence_score" >= 0 AND "confidence_score" <= 100),
  CONSTRAINT "chk_rd_ins_rec_sigcnt" CHECK ("signal_count" >= 1),
  CONSTRAINT "chk_rd_ins_rec_status" CHECK ("status" IN ('open','adopted','snoozed','dismissed')),
  CONSTRAINT "chk_rd_ins_rec_conv" CHECK ("converted_target_type" IS NULL OR "converted_target_type" IN ('business_case','requirement','ecr','tech_trl','ipd_task'))
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_ins_rec_code" ON "rd_insight_recommendations" ("rec_code")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_ins_rec_dedup" ON "rd_insight_recommendations" ("dedup_key")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ins_rec_type_stat" ON "rd_insight_recommendations" ("rec_type", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ins_rec_prio_stat" ON "rd_insight_recommendations" ("priority", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ins_rec_line_stat" ON "rd_insight_recommendations" ("product_line", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ins_rec_conv_tgt" ON "rd_insight_recommendations" ("converted_target_type", "converted_target_id")`,
];

export function buildInsightActionsDdlStatements(): string[] {
  return [...INSIGHT_ACTIONS_DDL_STATEMENTS];
}

export function registerInsightActionsCollections(db: Database): void {
  for (const def of INSIGHT_ACTIONS_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureInsightActionsTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildInsightActionsDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Insight actions tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
