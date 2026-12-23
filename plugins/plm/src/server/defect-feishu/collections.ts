import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const rdFeishuApprovalCardsCollection = defineCollection({
  name: 'rd_feishu_approval_cards',
  title: '飞书双工交互审批卡片与回写账本',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_feishu_card_token', fields: ['card_token'], unique: true },
    { name: 'idx_rd_feishu_cards_target', fields: ['target_type', 'target_id'] },
    { name: 'idx_rd_feishu_cards_status', fields: ['status', 'created_at'] },
    { name: 'idx_rd_feishu_cards_approver', fields: ['approver_user_id', 'status'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'card_token',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '审批卡片唯一令牌', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'target_type',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '审批业务类型',
        'x-component': 'Select',
        enum: [
          { value: 'ipd_review', label: 'IPD 阶段评审', color: 'blue' },
          { value: 'plm_ecr', label: 'PLM 变更申请 (ECR)', color: 'orange' },
          { value: 'plm_ecn', label: 'PLM 变更单 (ECN)', color: 'purple' },
          { value: 'drawing_signoff', label: '图纸发布包会签', color: 'cyan' },
        ],
      },
    },
    {
      type: 'string',
      name: 'target_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '审批目标编号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'title',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '卡片标题', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'approver_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '指定审批人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'approver_open_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '飞书路由标识', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'pending',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '审批卡片状态',
        'x-component': 'Select',
        enum: [
          { value: 'pending', label: '待审批', color: 'processing' },
          { value: 'approved', label: '已同意', color: 'success' },
          { value: 'rejected', label: '已驳回', color: 'error' },
          { value: 'expired', label: '已过期', color: 'default' },
          { value: 'cancelled', label: '已撤销', color: 'warning' },
        ],
      },
    },
    {
      type: 'text',
      name: 'decision_comment',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '审批结论备注', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'date',
      name: 'decided_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '决策时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'string',
      name: 'decided_by_name',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '决策人角色称谓', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'delivery_mode',
      allowNull: false,
      defaultValue: 'dry_run',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '投递模式',
        'x-component': 'Select',
        enum: [
          { value: 'dry_run', label: '干跑演练', color: 'default' },
          { value: 'allowlist_sent', label: '白名单实发', color: 'blue' },
          { value: 'live_sent', label: '生产实发', color: 'green' },
        ],
      },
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

export const rdDefectBridgeLinksCollection = defineCollection({
  name: 'rd_defect_bridge_links',
  title: 'IPD 问题与 PLM DVT 缺陷双向桥接映射',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_defect_unified_code', fields: ['unified_code'], unique: true },
    { name: 'uq_rd_defect_bridge_ipd', fields: ['ipd_issue_id'], unique: true },
    { name: 'uq_rd_defect_bridge_plm', fields: ['plm_defect_id'], unique: true },
    { name: 'idx_rd_defect_bridge_status', fields: ['source_origin', 'sync_status'] },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'ipd_issue_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: 'IPD 问题记录 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'bigInt',
      name: 'plm_defect_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: 'PLM DVT 缺陷记录 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'unified_code',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '统一缺陷编号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'source_origin',
      allowNull: false,
      defaultValue: 'ipd',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '来源侧',
        'x-component': 'Select',
        enum: [
          { value: 'ipd', label: 'IPD 研发问题', color: 'blue' },
          { value: 'plm_dvt', label: 'PLM DVT 缺陷', color: 'orange' },
        ],
      },
    },
    {
      type: 'string',
      name: 'sync_status',
      allowNull: false,
      defaultValue: 'linked',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '双表同步态',
        'x-component': 'Select',
        enum: [
          { value: 'linked', label: '已关联', color: 'blue' },
          { value: 'synced', label: '双表同步', color: 'success' },
          { value: 'conflict', label: '状态差异', color: 'warning' },
        ],
      },
    },
    {
      type: 'date',
      name: 'last_synced_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '最近同步时间', 'x-component': 'DatePicker' },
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

export const DEFECT_FEISHU_COLLECTIONS: readonly CollectionOptions[] = [
  rdFeishuApprovalCardsCollection,
  rdDefectBridgeLinksCollection,
];

export const DEFECT_FEISHU_COLLECTION_NAMES = [
  'rd_feishu_approval_cards',
  'rd_defect_bridge_links',
] as const;

export const DEFECT_FEISHU_INDEX_NAMES = [
  'uq_rd_feishu_card_token',
  'idx_rd_feishu_cards_target',
  'idx_rd_feishu_cards_status',
  'idx_rd_feishu_cards_approver',
  'uq_rd_defect_unified_code',
  'uq_rd_defect_bridge_ipd',
  'uq_rd_defect_bridge_plm',
  'idx_rd_defect_bridge_status',
] as const;

/**
 * 100% idempotent PostgreSQL DDL for Wave 3 Lane D tables & <=60B indexes.
 * Zero alterations to legacy `rd_ipd_issues` or `rd_plm_quality_issues` rows.
 */
export const DEFECT_FEISHU_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_feishu_approval_cards" (
  "id" BIGSERIAL PRIMARY KEY,
  "card_token" VARCHAR(255) NOT NULL,
  "target_type" VARCHAR(64) NOT NULL,
  "target_id" VARCHAR(255) NOT NULL,
  "title" VARCHAR(255) NOT NULL,
  "approver_user_id" BIGINT,
  "approver_open_id" VARCHAR(255),
  "status" VARCHAR(32) NOT NULL DEFAULT 'pending',
  "decision_comment" TEXT,
  "decided_at" TIMESTAMPTZ,
  "decided_by_name" VARCHAR(255),
  "delivery_mode" VARCHAR(32) NOT NULL DEFAULT 'dry_run',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_feishu_card_token" ON "rd_feishu_approval_cards" ("card_token")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_feishu_cards_target" ON "rd_feishu_approval_cards" ("target_type", "target_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_feishu_cards_status" ON "rd_feishu_approval_cards" ("status", "created_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_feishu_cards_approver" ON "rd_feishu_approval_cards" ("approver_user_id", "status")`,

  `CREATE TABLE IF NOT EXISTS "rd_defect_bridge_links" (
  "id" BIGSERIAL PRIMARY KEY,
  "ipd_issue_id" BIGINT,
  "plm_defect_id" BIGINT,
  "unified_code" VARCHAR(255) NOT NULL,
  "source_origin" VARCHAR(32) NOT NULL DEFAULT 'ipd',
  "sync_status" VARCHAR(32) NOT NULL DEFAULT 'linked',
  "last_synced_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_defect_unified_code" ON "rd_defect_bridge_links" ("unified_code")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_defect_bridge_ipd" ON "rd_defect_bridge_links" ("ipd_issue_id")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_defect_bridge_plm" ON "rd_defect_bridge_links" ("plm_defect_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_defect_bridge_status" ON "rd_defect_bridge_links" ("source_origin", "sync_status")`,
];

export function buildDefectFeishuDdlStatements(): string[] {
  return [...DEFECT_FEISHU_DDL_STATEMENTS];
}

export function registerDefectFeishuCollections(db: Database): void {
  for (const def of DEFECT_FEISHU_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureDefectFeishuTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }

  const statements = buildDefectFeishuDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Defect bridge & Feishu duplex tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
