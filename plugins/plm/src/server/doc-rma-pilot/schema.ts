import { pilotShortageStatements } from './shortage-schema';
import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * Controlled R&D Document Templates & Atomic Numbering,
 * RMA/Customer Complaint Quality Feedback Loop, and EVT/DVT/PVT Pilot Batch Tracking.
 * All PostgreSQL index names are strictly <= 60 bytes and 100% idempotent.
 */

export const rdDocTemplatesCollection = defineCollection({
  name: 'rd_doc_templates',
  title: '受控研发文档模板库',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_doc_tpl_code', fields: ['template_code'], unique: true },
    { name: 'idx_rd_doc_tpl_cat_status', fields: ['doc_category', 'status'] },
    { name: 'idx_rd_doc_tpl_prefix', fields: ['prefix'] },
    { name: 'idx_rd_doc_tpl_stage', fields: ['stage_code'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'template_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '模板编号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'doc_category',
      allowNull: false,
      defaultValue: 'spec',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '文档分类',
        'x-component': 'Select',
        enum: [
          { value: 'spec', label: '产品规格书' },
          { value: 'design', label: '详细设计文档' },
          { value: 'test_plan', label: '验证测试计划' },
          { value: 'test_report', label: '测试验证报告' },
          { value: 'sop', label: '产线/校准 SOP' },
          { value: 'fmea', label: 'DFMEA 风险分析' },
          { value: 'manual', label: '产品用户手册' },
        ],
      },
    },
    {
      type: 'string',
      name: 'name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '模板名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'prefix',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '编号前缀', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'stage_code',
      allowNull: false,
      defaultValue: 'PDCP',
      interface: 'input',
      uiSchema: { type: 'string', title: '适用 IPD 阶段', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'template_outline_md',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '标准章节大纲 (Markdown)', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'version',
      allowNull: false,
      defaultValue: 'V1.0',
      interface: 'input',
      uiSchema: { type: 'string', title: '模板版本', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'active',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '模板状态',
        'x-component': 'Select',
        enum: [
          { value: 'active', label: '生效受控' },
          { value: 'deprecated', label: '已废止' },
        ],
      },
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
      name: 'created_by_name',
      allowNull: false,
      defaultValue: '研发构建工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '维护角色', 'x-component': 'Input' },
    },
    { type: 'date', name: 'created_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' } },
    { type: 'date', name: 'updated_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' } },
  ],
});

export const rdDocNumberSequencesCollection = defineCollection({
  name: 'rd_doc_number_sequences',
  title: '受控文档自动编号原子序列',
  createdAt: false,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_doc_seq_prefix_yr', fields: ['prefix', 'year_num'], unique: true },
  ],
  fields: [
    {
      type: 'string',
      name: 'prefix',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '编号前缀', 'x-component': 'Input' },
    },
    {
      type: 'integer',
      name: 'year_num',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '年份', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'last_seq',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '当前最大序号', 'x-component': 'InputNumber' },
    },
    { type: 'date', name: 'updated_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' } },
  ],
});

export const rdRmaFeedbacksCollection = defineCollection({
  name: 'rd_rma_feedbacks',
  title: '客诉与售后退货 RMA 质量回流研发台账',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_rma_code', fields: ['rma_code'], unique: true },
    { name: 'idx_rd_rma_prod_sap', fields: ['product_sap_code'] },
    { name: 'idx_rd_rma_status_sev', fields: ['status', 'severity'] },
    { name: 'idx_rd_rma_root_cause', fields: ['root_cause_category'] },
    { name: 'idx_rd_rma_linked_issue', fields: ['linked_issue_id'] },
    { name: 'idx_rd_rma_linked_ecr', fields: ['linked_ecr_id'] },
    { name: 'idx_rd_rma_batch_code', fields: ['batch_code'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'rma_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: 'RMA 编号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'product_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '整机 SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'product_model',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '产品型号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'serial_no',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '机身序列号 (SN)', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'batch_code',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '生产/试制批次号', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'failure_symptom',
      allowNull: false,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '故障现象（严禁含客户个人电话/邮箱）', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'root_cause_category',
      allowNull: false,
      defaultValue: 'hardware',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '根因分类',
        'x-component': 'Select',
        enum: [
          { value: 'design', label: '结构/方案设计' },
          { value: 'hardware', label: '硬件电路' },
          { value: 'firmware', label: '嵌入式固件' },
          { value: 'process', label: '产线工艺' },
          { value: 'supplier', label: '来料/供应商' },
          { value: 'usage', label: '现场使用环境' },
        ],
      },
    },
    {
      type: 'string',
      name: 'severity',
      allowNull: false,
      defaultValue: 'major',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '严重等级',
        'x-component': 'Select',
        enum: [
          { value: 'minor', label: '轻微' },
          { value: 'major', label: '严重' },
          { value: 'critical', label: '致命' },
          { value: 'safety', label: '安规/防爆安全' },
        ],
      },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'open',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '处理状态',
        'x-component': 'Select',
        enum: [
          { value: 'open', label: '待受理' },
          { value: 'analyzing', label: '根因分析中' },
          { value: 'action_assigned', label: '已派发整改' },
          { value: 'verified', label: '整改已验证' },
          { value: 'closed', label: '已闭环' },
        ],
      },
    },
    { type: 'bigInt', name: 'linked_issue_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '关联研发问题 ID', 'x-component': 'InputNumber' } },
    { type: 'bigInt', name: 'linked_ecr_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '关联 ECR ID', 'x-component': 'InputNumber' } },
    { type: 'date', name: 'reported_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '客诉上报时间', 'x-component': 'DatePicker' } },
    {
      type: 'string',
      name: 'owner_name',
      allowNull: false,
      defaultValue: '质量工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '跟进责任角色', 'x-component': 'Input' },
    },
    { type: 'integer', name: 'lock_version', allowNull: false, defaultValue: 1, interface: 'integer', uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' } },
    {
      type: 'string',
      name: 'created_by_name',
      allowNull: false,
      defaultValue: '质量工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '提交角色（零 PII）', 'x-component': 'Input' },
    },
    { type: 'date', name: 'created_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' } },
    { type: 'date', name: 'updated_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' } },
  ],
});

export const rdPilotBatchesCollection = defineCollection({
  name: 'rd_pilot_batches',
  title: 'EVT/DVT/PVT 样机试制批次质量追踪',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_pilot_batch_code', fields: ['batch_code'], unique: true },
    { name: 'idx_rd_pilot_proj_phase', fields: ['project_id', 'phase'] },
    { name: 'idx_rd_pilot_prod_sap', fields: ['product_sap_code'] },
    { name: 'idx_rd_pilot_status', fields: ['status'] },
    { name: 'idx_rd_pilot_voided_at', fields: ['voided_at'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'batch_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '试制批次号', 'x-component': 'Input' },
    },
    { type: 'date', name: 'voided_at', allowNull: true, interface: 'datetime', uiSchema: { title: '作废时间' } },
    { type: 'string', name: 'void_reason', allowNull: false, defaultValue: '', interface: 'input', uiSchema: { title: '作废原因' } },
    { type: 'string', name: 'voided_by_user_id', allowNull: true, interface: 'input', uiSchema: { title: '作废人标识' } },
    { type: 'string', name: 'voided_by_name', allowNull: false, defaultValue: '', interface: 'input', uiSchema: { title: '作废人' } },
    { type: 'bigInt', name: 'project_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '关联项目 ID', 'x-component': 'InputNumber' } },
    {
      type: 'string',
      name: 'product_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '产品 SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'phase',
      allowNull: false,
      defaultValue: 'EVT',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '试制阶段',
        'x-component': 'Select',
        enum: [
          { value: 'EVT', label: 'EVT 工程样机' },
          { value: 'DVT', label: 'DVT 设计验证' },
          { value: 'PVT', label: 'PVT 生产验证' },
          { value: 'MP_PILOT', label: 'MP 小批试产' },
        ],
      },
    },
    { type: 'integer', name: 'planned_qty', allowNull: false, defaultValue: 10, interface: 'integer', uiSchema: { type: 'number', title: '计划投产数', 'x-component': 'InputNumber' } },
    { type: 'integer', name: 'built_qty', allowNull: false, defaultValue: 0, interface: 'integer', uiSchema: { type: 'number', title: '实际装机数', 'x-component': 'InputNumber' } },
    { type: 'integer', name: 'passed_qty', allowNull: false, defaultValue: 0, interface: 'integer', uiSchema: { type: 'number', title: '一次通过数', 'x-component': 'InputNumber' } },
    { type: 'double', name: 'first_pass_yield', allowNull: false, defaultValue: 0, interface: 'number', uiSchema: { type: 'number', title: '直通率 (FPY)', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'hw_rev', allowNull: false, defaultValue: '', interface: 'input', uiSchema: { type: 'string', title: '硬件版本', 'x-component': 'Input' } },
    { type: 'string', name: 'fw_version', allowNull: false, defaultValue: '', interface: 'input', uiSchema: { type: 'string', title: '固件版本', 'x-component': 'Input' } },
    { type: 'string', name: 'image_version', allowNull: false, defaultValue: '', interface: 'input', uiSchema: { type: 'string', title: '镜像版本', 'x-component': 'Input' } },
    { type: 'string', name: 'mech_rev', allowNull: false, defaultValue: '', interface: 'input', uiSchema: { type: 'string', title: '结构版本', 'x-component': 'Input' } },
    { type: 'string', name: 'production_order_code', allowNull: false, defaultValue: '', interface: 'input', uiSchema: { type: 'string', title: '生产订单编码', 'x-component': 'Input' } },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'planned',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '批次状态',
        'x-component': 'Select',
        enum: [
          { value: 'planned', label: '计划中' },
          { value: 'building', label: '试制装机中' },
          { value: 'testing', label: '整机测试中' },
          { value: 'passed', label: '试制通过' },
          { value: 'hold', label: '暂停挂起' },
        ],
      },
    },
    { type: 'text', name: 'summary_notes', allowNull: false, defaultValue: '', interface: 'textarea', uiSchema: { type: 'string', title: '试制总结与良率备注', 'x-component': 'Input.TextArea' } },
    {
      type: 'string',
      name: 'owner_name',
      allowNull: false,
      defaultValue: '试产负责人',
      interface: 'input',
      uiSchema: { type: 'string', title: '试产负责角色', 'x-component': 'Input' },
    },
    { type: 'integer', name: 'lock_version', allowNull: false, defaultValue: 1, interface: 'integer', uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' } },
    {
      type: 'string',
      name: 'created_by_name',
      allowNull: false,
      defaultValue: '试产负责人',
      interface: 'input',
      uiSchema: { type: 'string', title: '创建角色', 'x-component': 'Input' },
    },
    { type: 'date', name: 'created_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' } },
    { type: 'date', name: 'updated_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' } },
  ],
});

export const DOC_RMA_PILOT_COLLECTIONS: readonly CollectionOptions[] = [
  rdDocTemplatesCollection,
  rdDocNumberSequencesCollection,
  rdRmaFeedbacksCollection,
  rdPilotBatchesCollection,
];

export const DOC_RMA_PILOT_COLLECTION_NAMES = [
  'rd_doc_templates',
  'rd_doc_number_sequences',
  'rd_rma_feedbacks',
  'rd_pilot_batches',
] as const;

/**
 * Security Redline: internal atomic numbering sequence & RMA feedback tables MUST be excluded
 * from `loggedIn` native REST `list`/`get` and accessed strictly via audited `plmWorkbench:*` actions.
 */
export const DOC_RMA_PILOT_RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_doc_number_sequences',
  'rd_rma_feedbacks',
] as const;

export const RESTRICTED_REST_COLLECTION_NAMES = DOC_RMA_PILOT_RESTRICTED_REST_COLLECTION_NAMES;

export const DOC_RMA_PILOT_INDEX_NAMES = [
  'uq_rd_doc_tpl_code',
  'idx_rd_doc_tpl_cat_status',
  'idx_rd_doc_tpl_prefix',
  'idx_rd_doc_tpl_stage',
  'uq_rd_doc_seq_prefix_yr',
  'uq_rd_rma_code',
  'idx_rd_rma_prod_sap',
  'idx_rd_rma_status_sev',
  'idx_rd_rma_root_cause',
  'idx_rd_rma_linked_issue',
  'idx_rd_rma_linked_ecr',
  'idx_rd_rma_batch_code',
  'uq_rd_pilot_batch_code',
  'idx_rd_pilot_proj_phase',
  'idx_rd_pilot_prod_sap',
  'idx_rd_pilot_status',
  'idx_rd_pilot_voided_at',
  'idx_rd_pilot_batch_runs_batch_id',
  'idx_rd_pilot_shortages_batch',
] as const;

export const DOC_RMA_PILOT_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_doc_templates" (
  "id" BIGSERIAL PRIMARY KEY,
  "template_code" VARCHAR(80) NOT NULL,
  "doc_category" VARCHAR(32) NOT NULL DEFAULT 'spec',
  "name" VARCHAR(180) NOT NULL,
  "prefix" VARCHAR(32) NOT NULL,
  "stage_code" VARCHAR(32) NOT NULL DEFAULT 'PDCP',
  "template_outline_md" TEXT NOT NULL DEFAULT '',
  "version" VARCHAR(32) NOT NULL DEFAULT 'V1.0',
  "status" VARCHAR(24) NOT NULL DEFAULT 'active',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_name" VARCHAR(120) NOT NULL DEFAULT '研发构建工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_doc_tpl_code" ON "rd_doc_templates" ("template_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_doc_tpl_cat_status" ON "rd_doc_templates" ("doc_category", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_doc_tpl_prefix" ON "rd_doc_templates" ("prefix")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_doc_tpl_stage" ON "rd_doc_templates" ("stage_code")`,

  `CREATE TABLE IF NOT EXISTS "rd_doc_number_sequences" (
  "id" BIGSERIAL PRIMARY KEY,
  "prefix" VARCHAR(32) NOT NULL,
  "year_num" INTEGER NOT NULL,
  "last_seq" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_doc_seq_prefix_yr" ON "rd_doc_number_sequences" ("prefix", "year_num")`,

  `CREATE TABLE IF NOT EXISTS "rd_rma_feedbacks" (
  "id" BIGSERIAL PRIMARY KEY,
  "rma_code" VARCHAR(80) NOT NULL,
  "product_sap_code" VARCHAR(80) NOT NULL,
  "product_model" VARCHAR(120) NOT NULL,
  "serial_no" VARCHAR(120) NOT NULL DEFAULT '',
  "batch_code" VARCHAR(80) NOT NULL DEFAULT '',
  "failure_symptom" TEXT NOT NULL,
  "root_cause_category" VARCHAR(32) NOT NULL DEFAULT 'hardware',
  "severity" VARCHAR(24) NOT NULL DEFAULT 'major',
  "status" VARCHAR(32) NOT NULL DEFAULT 'open',
  "linked_issue_id" BIGINT,
  "linked_ecr_id" BIGINT,
  "reported_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "owner_name" VARCHAR(120) NOT NULL DEFAULT '质量工程师',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_name" VARCHAR(120) NOT NULL DEFAULT '质量工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_rma_code" ON "rd_rma_feedbacks" ("rma_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_rma_prod_sap" ON "rd_rma_feedbacks" ("product_sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_rma_status_sev" ON "rd_rma_feedbacks" ("status", "severity")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_rma_root_cause" ON "rd_rma_feedbacks" ("root_cause_category")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_rma_linked_issue" ON "rd_rma_feedbacks" ("linked_issue_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_rma_linked_ecr" ON "rd_rma_feedbacks" ("linked_ecr_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_rma_batch_code" ON "rd_rma_feedbacks" ("batch_code")`,

  `CREATE TABLE IF NOT EXISTS "rd_pilot_batches" (
  "id" BIGSERIAL PRIMARY KEY,
  "batch_code" VARCHAR(80) NOT NULL,
  "project_id" BIGINT,
  "product_sap_code" VARCHAR(80) NOT NULL,
  "phase" VARCHAR(24) NOT NULL DEFAULT 'EVT',
  "planned_qty" INTEGER NOT NULL DEFAULT 10,
  "built_qty" INTEGER NOT NULL DEFAULT 0,
  "passed_qty" INTEGER NOT NULL DEFAULT 0,
  "first_pass_yield" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "hw_rev" VARCHAR(64) NOT NULL DEFAULT '',
  "fw_version" VARCHAR(64) NOT NULL DEFAULT '',
  "image_version" VARCHAR(64) NOT NULL DEFAULT '',
  "mech_rev" VARCHAR(64) NOT NULL DEFAULT '',
  "production_order_code" VARCHAR(80) NOT NULL DEFAULT '',
  "status" VARCHAR(24) NOT NULL DEFAULT 'planned',
  "summary_notes" TEXT NOT NULL DEFAULT '',
  "owner_name" VARCHAR(120) NOT NULL DEFAULT '试产负责人',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_name" VARCHAR(120) NOT NULL DEFAULT '试产负责人',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT "chk_rd_pilot_qty_bounds" CHECK ("planned_qty" >= 1 AND "built_qty" >= 0 AND "passed_qty" >= 0 AND "passed_qty" <= "built_qty" AND "built_qty" <= "planned_qty" * 2),
  CONSTRAINT "chk_rd_pilot_yield_pct" CHECK ("first_pass_yield" >= 0 AND "first_pass_yield" <= 100)
)`,
  ...pilotShortageStatements,
  `CREATE TABLE IF NOT EXISTS "rd_pilot_batch_runs" (
  "id" BIGSERIAL PRIMARY KEY,
  "pilot_batch_id" BIGINT NOT NULL REFERENCES "rd_pilot_batches" ("id") ON DELETE CASCADE,
  "run_seq" INTEGER NOT NULL CHECK ("run_seq" > 0),
  "run_date" VARCHAR(32) NOT NULL,
  "built_qty" INTEGER NOT NULL DEFAULT 0 CHECK ("built_qty" >= 0),
  "passed_qty" INTEGER NOT NULL DEFAULT 0 CHECK ("passed_qty" BETWEEN 0 AND "built_qty"),
  "run_fpy" NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK ("run_fpy" BETWEEN 0 AND 100),
  "notes" TEXT NOT NULL DEFAULT '',
  "created_by_name" VARCHAR(120) NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "idx_rd_pilot_batch_runs_batch_id" ON "rd_pilot_batch_runs" ("pilot_batch_id", "run_seq")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_pilot_batch_code" ON "rd_pilot_batches" ("batch_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_pilot_proj_phase" ON "rd_pilot_batches" ("project_id", "phase")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_pilot_prod_sap" ON "rd_pilot_batches" ("product_sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_pilot_status" ON "rd_pilot_batches" ("status")`,
  `ALTER TABLE "rd_pilot_batches" ADD COLUMN IF NOT EXISTS "voided_at" TIMESTAMPTZ NULL`,
  `ALTER TABLE "rd_pilot_batches" ADD COLUMN IF NOT EXISTS "void_reason" VARCHAR(500) NOT NULL DEFAULT ''`,
  `ALTER TABLE "rd_pilot_batches" ADD COLUMN IF NOT EXISTS "voided_by_user_id" VARCHAR(64) NULL`,
  `ALTER TABLE "rd_pilot_batches" ADD COLUMN IF NOT EXISTS "voided_by_name" VARCHAR(120) NOT NULL DEFAULT ''`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_pilot_voided_at" ON "rd_pilot_batches" ("voided_at")`,
  `ALTER TABLE "rd_pilot_batches" ADD COLUMN IF NOT EXISTS "image_version" VARCHAR(64) NOT NULL DEFAULT ''`,
  `ALTER TABLE "rd_pilot_batches" ADD COLUMN IF NOT EXISTS "mech_rev" VARCHAR(64) NOT NULL DEFAULT ''`,
  `ALTER TABLE "rd_pilot_batches" ADD COLUMN IF NOT EXISTS "production_order_code" VARCHAR(80) NOT NULL DEFAULT ''`,
  `DO $$ DECLARE s oid := to_regclass(format('%I.%I', current_schema(), 'rd_rma_feedbacks')); t oid := COALESCE(to_regclass(format('%I.%I', current_schema(), 'rd_ipd_issues')), to_regclass('"rd_ipd_issues"')); BEGIN IF s IS NOT NULL AND t IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = s AND conname = 'fk_rd_rma_linked_issue') THEN EXECUTE format('ALTER TABLE %s ADD CONSTRAINT "fk_rd_rma_linked_issue" FOREIGN KEY ("linked_issue_id") REFERENCES %s ("id") ON DELETE RESTRICT', s::regclass, t::regclass); END IF; END $$;`,
  `DO $$ DECLARE s oid := to_regclass(format('%I.%I', current_schema(), 'rd_rma_feedbacks')); t oid := COALESCE(to_regclass(format('%I.%I', current_schema(), 'rd_plm_ecrs')), to_regclass('"rd_plm_ecrs"')); BEGIN IF s IS NOT NULL AND t IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = s AND conname = 'fk_rd_rma_linked_ecr') THEN EXECUTE format('ALTER TABLE %s ADD CONSTRAINT "fk_rd_rma_linked_ecr" FOREIGN KEY ("linked_ecr_id") REFERENCES %s ("id") ON DELETE RESTRICT', s::regclass, t::regclass); END IF; END $$;`,
  `DO $$ DECLARE s oid := to_regclass(format('%I.%I', current_schema(), 'rd_pilot_batches')); t oid := COALESCE(to_regclass(format('%I.%I', current_schema(), 'rd_projects')), to_regclass('"rd_projects"')); BEGIN IF s IS NOT NULL AND t IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = s AND conname = 'fk_rd_pilot_project_id') THEN EXECUTE format('ALTER TABLE %s ADD CONSTRAINT "fk_rd_pilot_project_id" FOREIGN KEY ("project_id") REFERENCES %s ("id") ON DELETE SET NULL', s::regclass, t::regclass); END IF; END $$;`,
  `DO $$ DECLARE s oid := to_regclass(format('%I.%I', current_schema(), 'rd_pilot_batches')); BEGIN IF s IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = s AND conname = 'chk_rd_pilot_qty_bounds') THEN EXECUTE format('ALTER TABLE %s ADD CONSTRAINT "chk_rd_pilot_qty_bounds" CHECK ("planned_qty" >= 1 AND "built_qty" >= 0 AND "passed_qty" >= 0 AND "passed_qty" <= "built_qty" AND "built_qty" <= "planned_qty" * 2)', s::regclass); END IF; END $$;`,
  `DO $$ DECLARE s oid := to_regclass(format('%I.%I', current_schema(), 'rd_pilot_batches')); BEGIN IF s IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = s AND conname = 'chk_rd_pilot_yield_pct') THEN EXECUTE format('ALTER TABLE %s ADD CONSTRAINT "chk_rd_pilot_yield_pct" CHECK ("first_pass_yield" >= 0 AND "first_pass_yield" <= 100)', s::regclass); END IF; END $$;`,
];

export function registerDocRmaPilotCollections(db: Database): void {
  for (const def of DOC_RMA_PILOT_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureDocRmaPilotTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }

  const statements = [...DOC_RMA_PILOT_DDL_STATEMENTS];
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Doc/RMA/Pilot tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
