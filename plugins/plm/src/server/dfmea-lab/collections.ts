import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * DFMEA Risk & Preventive Action Library
 * + Acoustic/EMC/Ex-Proof/IP/Reliability Structured Lab Metrics Schema.
 *
 * Every PostgreSQL index name is strictly <= 60 bytes and all DDL statements are idempotent.
 * All FK/audit ID columns (`project_id`, `linked_task_id`, `vault_file_id`, `*_by_user_id`) are BIGINT.
 */

export const rdPlmDfmeaItemsCollection = defineCollection({
  name: 'rd_plm_dfmea_items',
  title: 'PLM 轻量 DFMEA 失效模式与预防措施库',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_dfmea_code', fields: ['dfmea_code'], unique: true },
    { name: 'idx_rd_dfmea_product_sap', fields: ['product_sap_code'] },
    { name: 'idx_rd_dfmea_project_id', fields: ['project_id'] },
    { name: 'idx_rd_dfmea_subsystem_status', fields: ['subsystem', 'status'] },
    { name: 'idx_rd_dfmea_rpn_init', fields: ['rpn_initial', 'severity_s'] },
    { name: 'idx_rd_dfmea_linked_task', fields: ['linked_task_id'] },
  ],
  fields: [
    { type: 'string', name: 'dfmea_code', allowNull: false, unique: true, interface: 'input', uiSchema: { type: 'string', title: 'DFMEA 编号', 'x-component': 'Input' } },
    { type: 'bigInt', name: 'project_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '关联研发项目 ID', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'product_sap_code', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '产品料号 (SAP)', 'x-component': 'Input' } },
    {
      type: 'string',
      name: 'subsystem',
      allowNull: false,
      defaultValue: 'electronics',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '所属子系统',
        'x-component': 'Select',
        enum: [
          { value: 'acoustic', label: '传感阵列' },
          { value: 'electronics', label: '硬件电子' },
          { value: 'firmware', label: '嵌入式固件' },
          { value: 'mechanical', label: '结构机械' },
          { value: 'ex_safety', label: '防爆本安' },
          { value: 'power', label: '电源管理' },
        ],
      },
    },
    { type: 'text', name: 'function_desc', allowNull: false, interface: 'textarea', uiSchema: { type: 'string', title: '功能要求描述', 'x-component': 'Input.TextArea' } },
    { type: 'text', name: 'failure_mode', allowNull: false, interface: 'textarea', uiSchema: { type: 'string', title: '潜在失效模式', 'x-component': 'Input.TextArea' } },
    { type: 'text', name: 'failure_effect', allowNull: false, interface: 'textarea', uiSchema: { type: 'string', title: '潜在失效后果', 'x-component': 'Input.TextArea' } },
    { type: 'text', name: 'failure_cause', allowNull: false, interface: 'textarea', uiSchema: { type: 'string', title: '潜在失效起因', 'x-component': 'Input.TextArea' } },
    { type: 'integer', name: 'severity_s', allowNull: false, interface: 'integer', uiSchema: { type: 'number', title: '严重度 S (1-10)', 'x-component': 'InputNumber' } },
    { type: 'integer', name: 'occurrence_o', allowNull: false, interface: 'integer', uiSchema: { type: 'number', title: '发生度 O (1-10)', 'x-component': 'InputNumber' } },
    { type: 'integer', name: 'detection_d', allowNull: false, interface: 'integer', uiSchema: { type: 'number', title: '探测度 D (1-10)', 'x-component': 'InputNumber' } },
    { type: 'integer', name: 'rpn_initial', allowNull: false, interface: 'integer', uiSchema: { type: 'number', title: '初始 RPN (S*O*D)', 'x-component': 'InputNumber' } },
    { type: 'text', name: 'recommended_action', allowNull: false, defaultValue: '', interface: 'textarea', uiSchema: { type: 'string', title: '建议预防/探测措施', 'x-component': 'Input.TextArea' } },
    { type: 'string', name: 'owner_name', allowNull: false, defaultValue: '研发工程师', interface: 'input', uiSchema: { type: 'string', title: '措施责任角色', 'x-component': 'Input' } },
    { type: 'integer', name: 'post_s', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '措施后 S (1-10)', 'x-component': 'InputNumber' } },
    { type: 'integer', name: 'post_o', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '措施后 O (1-10)', 'x-component': 'InputNumber' } },
    { type: 'integer', name: 'post_d', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '措施后 D (1-10)', 'x-component': 'InputNumber' } },
    { type: 'integer', name: 'rpn_residual', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '残余 RPN', 'x-component': 'InputNumber' } },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'open',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '闭环状态',
        'x-component': 'Select',
        enum: [
          { value: 'open', label: '待处理' },
          { value: 'action_assigned', label: '已派发措施' },
          { value: 'mitigated', label: '已缓解闭环' },
          { value: 'accepted', label: '风险可接受' },
        ],
      },
    },
    { type: 'bigInt', name: 'linked_task_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '关联研发任务 ID', 'x-component': 'InputNumber' } },
    { type: 'integer', name: 'lock_version', allowNull: false, defaultValue: 1, interface: 'integer', uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' } },
    { type: 'bigInt', name: 'created_by_user_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '创建人用户 ID', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'created_by_name', allowNull: false, defaultValue: '研发工程师', interface: 'input', uiSchema: { type: 'string', title: '创建角色', 'x-component': 'Input' } },
    { type: 'bigInt', name: 'updated_by_user_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '更新人用户 ID', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'updated_by_name', allowNull: false, defaultValue: '研发工程师', interface: 'input', uiSchema: { type: 'string', title: '更新角色', 'x-component': 'Input' } },
    { type: 'date', name: 'created_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' } },
    { type: 'date', name: 'updated_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' } },
  ],
});

export const rdPlmLabTestMetricsCollection = defineCollection({
  name: 'rd_plm_lab_test_metrics',
  title: '测量/EMC/防爆/IP 型式试验结构化指标库',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_lab_metric_code', fields: ['report_code'], unique: true },
    { name: 'idx_rd_lab_product_domain', fields: ['product_sap_code', 'test_domain'] },
    { name: 'idx_rd_lab_project_id', fields: ['project_id'] },
    { name: 'idx_rd_lab_hw_rev', fields: ['product_sap_code', 'hw_rev'] },
    { name: 'idx_rd_lab_result_tested', fields: ['overall_result', 'tested_at'] },
    { name: 'idx_rd_lab_vault_file', fields: ['vault_file_id'] },
  ],
  fields: [
    { type: 'string', name: 'report_code', allowNull: false, unique: true, interface: 'input', uiSchema: { type: 'string', title: '试验报告编号', 'x-component': 'Input' } },
    { type: 'string', name: 'product_sap_code', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '产品料号 (SAP)', 'x-component': 'Input' } },
    { type: 'bigInt', name: 'project_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '关联研发项目 ID', 'x-component': 'InputNumber' } },
    {
      type: 'string',
      name: 'test_domain',
      allowNull: false,
      defaultValue: 'acoustic',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '试验域',
        'x-component': 'Select',
        enum: [
          { value: 'acoustic', label: '测量性能' },
          { value: 'emc', label: 'EMC 电磁兼容' },
          { value: 'ex_proof', label: '防爆认证 (Ex)' },
          { value: 'ip_ingress', label: '防护等级 (IP)' },
          { value: 'reliability_env', label: '环境可靠性' },
        ],
      },
    },
    { type: 'string', name: 'test_standard', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '执行标准', 'x-component': 'Input' } },
    { type: 'string', name: 'hw_rev', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '硬件版本 (HW Rev)', 'x-component': 'Input' } },
    { type: 'string', name: 'fw_version', allowNull: false, defaultValue: '', interface: 'input', uiSchema: { type: 'string', title: '固件版本 (FW)', 'x-component': 'Input' } },
    { type: 'jsonb', name: 'metrics_json', allowNull: false, defaultValue: [], interface: 'json', uiSchema: { type: 'array', title: '结构化关键指标数组', 'x-component': 'Input.JSON' } },
    {
      type: 'string',
      name: 'overall_result',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '综合结论',
        'x-component': 'Select',
        enum: [
          { value: 'pass', label: '通过' },
          { value: 'conditional', label: '条件通过' },
          { value: 'fail', label: '不通过' },
        ],
      },
    },
    { type: 'bigInt', name: 'vault_file_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '受控电子仓报告 ID', 'x-component': 'InputNumber' } },
    { type: 'date', name: 'tested_at', allowNull: false, interface: 'datetime', uiSchema: { type: 'string', title: '试验日期', 'x-component': 'DatePicker' } },
    { type: 'string', name: 'lab_name', allowNull: false, defaultValue: '', interface: 'input', uiSchema: { type: 'string', title: '承检实验室', 'x-component': 'Input' } },
    { type: 'integer', name: 'lock_version', allowNull: false, defaultValue: 1, interface: 'integer', uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' } },
    { type: 'bigInt', name: 'created_by_user_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '录入人用户 ID', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'created_by_name', allowNull: false, defaultValue: '测试负责人', interface: 'input', uiSchema: { type: 'string', title: '录入角色', 'x-component': 'Input' } },
    { type: 'bigInt', name: 'updated_by_user_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '更新人用户 ID', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'updated_by_name', allowNull: false, defaultValue: '测试负责人', interface: 'input', uiSchema: { type: 'string', title: '更新角色', 'x-component': 'Input' } },
    { type: 'date', name: 'created_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' } },
    { type: 'date', name: 'updated_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' } },
  ],
});

export const DFMEA_LAB_COLLECTIONS: readonly CollectionOptions[] = [
  rdPlmDfmeaItemsCollection,
  rdPlmLabTestMetricsCollection,
];

export const DFMEA_LAB_COLLECTION_NAMES = [
  'rd_plm_dfmea_items',
  'rd_plm_lab_test_metrics',
] as const;

export const DFMEA_LAB_RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_plm_dfmea_items',
  'rd_plm_lab_test_metrics',
] as const;

/**
 * Literal contract alias required for centralized Wave 4B REST bypass restriction wiring.
 */
export const RESTRICTED_REST_COLLECTION_NAMES = DFMEA_LAB_RESTRICTED_REST_COLLECTION_NAMES;

export const DFMEA_LAB_INDEX_NAMES = [
  'uq_rd_dfmea_code',
  'idx_rd_dfmea_product_sap',
  'idx_rd_dfmea_project_id',
  'idx_rd_dfmea_subsystem_status',
  'idx_rd_dfmea_rpn_init',
  'idx_rd_dfmea_linked_task',
  'uq_rd_lab_metric_code',
  'idx_rd_lab_product_domain',
  'idx_rd_lab_project_id',
  'idx_rd_lab_hw_rev',
  'idx_rd_lab_result_tested',
  'idx_rd_lab_vault_file',
] as const;

export const DFMEA_LAB_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_plm_dfmea_items" (
  "id" BIGSERIAL PRIMARY KEY,
  "dfmea_code" VARCHAR(120) NOT NULL,
  "project_id" BIGINT,
  "product_sap_code" VARCHAR(80) NOT NULL,
  "subsystem" VARCHAR(32) NOT NULL DEFAULT 'electronics',
  "function_desc" TEXT NOT NULL,
  "failure_mode" TEXT NOT NULL,
  "failure_effect" TEXT NOT NULL,
  "failure_cause" TEXT NOT NULL,
  "severity_s" INTEGER NOT NULL CHECK ("severity_s" BETWEEN 1 AND 10),
  "occurrence_o" INTEGER NOT NULL CHECK ("occurrence_o" BETWEEN 1 AND 10),
  "detection_d" INTEGER NOT NULL CHECK ("detection_d" BETWEEN 1 AND 10),
  "rpn_initial" INTEGER NOT NULL CHECK ("rpn_initial" BETWEEN 1 AND 1000),
  "recommended_action" TEXT NOT NULL DEFAULT '',
  "owner_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "post_s" INTEGER CHECK ("post_s" IS NULL OR "post_s" BETWEEN 1 AND 10),
  "post_o" INTEGER CHECK ("post_o" IS NULL OR "post_o" BETWEEN 1 AND 10),
  "post_d" INTEGER CHECK ("post_d" IS NULL OR "post_d" BETWEEN 1 AND 10),
  "rpn_residual" INTEGER CHECK ("rpn_residual" IS NULL OR "rpn_residual" BETWEEN 1 AND 1000),
  "status" VARCHAR(32) NOT NULL DEFAULT 'open',
  "linked_task_id" BIGINT,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_user_id" BIGINT,
  "created_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "updated_by_user_id" BIGINT,
  "updated_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE IF EXISTS "rd_plm_dfmea_items" ADD COLUMN IF NOT EXISTS "created_by_user_id" BIGINT`,
  `ALTER TABLE IF EXISTS "rd_plm_dfmea_items" ADD COLUMN IF NOT EXISTS "updated_by_user_id" BIGINT`,
  `ALTER TABLE IF EXISTS "rd_plm_dfmea_items" ADD COLUMN IF NOT EXISTS "updated_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_dfmea_code" ON "rd_plm_dfmea_items" ("dfmea_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_dfmea_product_sap" ON "rd_plm_dfmea_items" ("product_sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_dfmea_project_id" ON "rd_plm_dfmea_items" ("project_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_dfmea_subsystem_status" ON "rd_plm_dfmea_items" ("subsystem", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_dfmea_rpn_init" ON "rd_plm_dfmea_items" ("rpn_initial", "severity_s")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_dfmea_linked_task" ON "rd_plm_dfmea_items" ("linked_task_id")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_lab_test_metrics" (
  "id" BIGSERIAL PRIMARY KEY,
  "report_code" VARCHAR(120) NOT NULL,
  "product_sap_code" VARCHAR(80) NOT NULL,
  "project_id" BIGINT,
  "test_domain" VARCHAR(32) NOT NULL DEFAULT 'acoustic',
  "test_standard" VARCHAR(160) NOT NULL,
  "hw_rev" VARCHAR(64) NOT NULL,
  "fw_version" VARCHAR(64) NOT NULL DEFAULT '',
  "metrics_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "overall_result" VARCHAR(24) NOT NULL,
  "vault_file_id" BIGINT,
  "tested_at" TIMESTAMPTZ NOT NULL,
  "lab_name" VARCHAR(160) NOT NULL DEFAULT '',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_user_id" BIGINT,
  "created_by_name" VARCHAR(160) NOT NULL DEFAULT '测试负责人',
  "updated_by_user_id" BIGINT,
  "updated_by_name" VARCHAR(160) NOT NULL DEFAULT '测试负责人',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE IF EXISTS "rd_plm_lab_test_metrics" ADD COLUMN IF NOT EXISTS "created_by_user_id" BIGINT`,
  `ALTER TABLE IF EXISTS "rd_plm_lab_test_metrics" ADD COLUMN IF NOT EXISTS "updated_by_user_id" BIGINT`,
  `ALTER TABLE IF EXISTS "rd_plm_lab_test_metrics" ADD COLUMN IF NOT EXISTS "updated_by_name" VARCHAR(160) NOT NULL DEFAULT '测试负责人'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_lab_metric_code" ON "rd_plm_lab_test_metrics" ("report_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_lab_product_domain" ON "rd_plm_lab_test_metrics" ("product_sap_code", "test_domain")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_lab_project_id" ON "rd_plm_lab_test_metrics" ("project_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_lab_hw_rev" ON "rd_plm_lab_test_metrics" ("product_sap_code", "hw_rev")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_lab_result_tested" ON "rd_plm_lab_test_metrics" ("overall_result", "tested_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_lab_vault_file" ON "rd_plm_lab_test_metrics" ("vault_file_id")`,
];

export function registerDfmeaLabCollections(db: Database): void {
  for (const def of DFMEA_LAB_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureDfmeaLabTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }

  const statements = [...DFMEA_LAB_DDL_STATEMENTS];
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] DFMEA & Lab Metrics tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
