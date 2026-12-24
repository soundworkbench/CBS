import { entityLinksDdl, rdIpdEntityLinksCollection } from './entity-link-schema';
import { softDeleteFields, softDeleteDdl } from './soft-delete-schema';
import { complaintDdl } from './complaint-schema';
import { workItemTrackingFields } from '../meegle-writeback/schema';
import type { CollectionOptions, Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const rdIpdRequirementsCollection: CollectionOptions = {
  name: 'rd_ipd_requirements',
  title: 'IPD 研发需求分层台账',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_ipd_req_code', fields: ['req_code'], unique: true },
    { name: 'uq_rd_ipd_req_src_ext', fields: ['source_system', 'external_work_item_id'], unique: true },
    { name: 'idx_rd_ipd_req_proj_st', fields: ['project_id', 'status'] },
    { name: 'idx_rd_ipd_req_parent', fields: ['parent_req_id'] },
    { name: 'idx_rd_ipd_req_layer_prio', fields: ['req_layer', 'priority'] },
  ],
  fields: [
    ...workItemTrackingFields(),
    { name: 'requester_user_id', type: 'string', allowNull: true,
      interface: 'input', uiSchema: { title: '提出人账号', type: 'string', readOnly: true } },
    { name: 'return_reason', type: 'text', allowNull: true,
      interface: 'textarea', uiSchema: { title: '退回原因', type: 'string', readOnly: true } },
    { name: 'target_version', type: 'string', defaultValue: '', allowNull: false,
      interface: 'input', uiSchema: { title: '目标版本', type: 'string', readOnly: true } },
    {
      type: 'string',
      name: 'req_code',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '需求编号', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'parent_req_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '父需求 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'project_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '关联项目 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'title',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '需求标题', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'description',
      allowNull: true,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '需求描述', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'req_layer',
      allowNull: false,
      defaultValue: 'product',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '需求层级',
        'x-component': 'Select',
        enum: [
          { value: 'customer', label: '客户需求' },
          { value: 'product', label: '产品需求' },
          { value: 'system', label: '系统需求' },
        ],
      },
    },
    {
      type: 'string',
      name: 'source',
      allowNull: false,
      defaultValue: '内部优化',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '需求来源',
        'x-component': 'Select',
        enum: [
          { value: '客户需求', label: '客户需求' },
          { value: '市场规划', label: '市场规划' },
          { value: '合规标准', label: '合规标准' },
          { value: '内部优化', label: '内部优化' },
          { value: '洞察转化', label: '洞察转化' },
          { value: '复盘纠偏', label: '复盘纠偏' },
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
          { value: 'P0', label: 'P0 紧急' },
          { value: 'P1', label: 'P1 高优' },
          { value: 'P2', label: 'P2 常规' },
        ],
      },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: '待评审',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '需求状态',
        'x-component': 'Select',
        enum: [
          { value: '待评审', label: '待评审' },
          { value: '已规划', label: '已规划' },
          { value: '开发中', label: '开发中' },
          { value: '已验证', label: '已验证' },
          { value: 'pending_requester_acceptance', label: '待提出人验收' },
          { value: '已发布', label: '已发布' },
        ],
      },
    },
    {
      type: 'string',
      name: 'owner_name',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '需求责任人', 'x-component': 'Input' },
    },
    {
      type: 'integer',
      name: 'linked_task_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联任务数', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'source_system',
      allowNull: false,
      defaultValue: 'native',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '来源系统',
        'x-component': 'Select',
        enum: [
          { value: 'native', label: '工作台原生' },
          { value: 'meegle', label: '飞书项目只读' },
        ],
      },
    },
    {
      type: 'string',
      name: 'external_work_item_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '外部工作项 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'external_item_type',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '外部工作项类型编码', 'x-component': 'Input' },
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
      name: 'synced_at',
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
};

export const rdIpdRisksCollection: CollectionOptions = {
  name: 'rd_ipd_risks',
  title: 'IPD 项目风险台账',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_ipd_risk_code', fields: ['risk_code'], unique: true },
    { name: 'uq_rd_ipd_risk_src_ext', fields: ['source_system', 'external_work_item_id'], unique: true },
    { name: 'idx_rd_ipd_risk_proj_st', fields: ['project_id', 'status'] },
    { name: 'idx_rd_ipd_risk_lvl_st', fields: ['risk_level', 'status'] },
  ],
  fields: [
    ...softDeleteFields(),
    { name: 'history_json', type: 'jsonb', allowNull: true, interface: 'json', uiSchema: { title: '变更历史', readOnly: true } },
    ...workItemTrackingFields(),
    { name: 'owner_role', type: 'string', allowNull: true, interface: 'input', uiSchema: { title: '责任角色' } },
    { name: 'verification_node', type: 'string', allowNull: true, interface: 'input', uiSchema: { title: '验证节点' } },
    { name: 'probability', type: 'string', allowNull: true, interface: 'input', uiSchema: { title: '发生概率' } },
    { name: 'impact', type: 'string', allowNull: true, interface: 'input', uiSchema: { title: '影响程度' } },
    { name: 'linked_task_id', type: 'bigInt', allowNull: true, interface: 'integer', uiSchema: { title: '处置任务', readOnly: true } },
    { name: 'linked_task_code', type: 'string', allowNull: true, interface: 'input', uiSchema: { title: '处置任务编号', readOnly: true } },
    {
      type: 'string',
      name: 'risk_code',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '风险编号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'project_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '关联项目 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'title',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '风险标题', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'description',
      allowNull: true,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '风险描述', 'x-component': 'Input.TextArea' },
    },
    { type: 'string', name: 'risk_type', allowNull: true, interface: 'input', uiSchema: { title: '风险类型' } },
    {
      type: 'string',
      name: 'risk_level',
      allowNull: false,
      defaultValue: 'medium',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '风险等级',
        'x-component': 'Select',
        enum: [
          { value: 'high', label: '高风险' },
          { value: 'medium', label: '中风险' },
          { value: 'low', label: '低风险' },
        ],
      },
    },
    {
      type: 'text',
      name: 'mitigation_plan',
      allowNull: true,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '缓解预案', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'owner_name',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '责任人', 'x-component': 'Input' },
    },
    { type: 'string', name: 'owner_department_name', allowNull: true, interface: 'input',
      uiSchema: { type: 'string', title: '责任人部门', readOnly: true } },
    {
      type: 'string',
      name: 'owner_user_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '责任人用户 ID', readOnly: true },
    },
    {
      type: 'string',
      name: 'due_date',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '计划闭环日期', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'monitoring',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '风险状态',
        'x-component': 'Select',
        enum: [
          { value: 'monitoring', label: '监控中' },
          { value: 'mitigating', label: '缓解中' },
          { value: 'triggered', label: '已触发' },
          { value: 'closed', label: '已关闭' },
        ],
      },
    },
    {
      type: 'string',
      name: 'source_system',
      allowNull: false,
      defaultValue: 'native',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '来源系统',
        'x-component': 'Select',
        enum: [
          { value: 'native', label: '工作台原生' },
          { value: 'meegle', label: '飞书项目只读' },
        ],
      },
    },
    {
      type: 'string',
      name: 'external_work_item_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '外部工作项 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'external_item_type',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '外部工作项类型编码', 'x-component': 'Input' },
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
      name: 'synced_at',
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
};

export const IPD_OPS_WAVE2A_COLLECTIONS = [
  rdIpdRequirementsCollection,
  rdIpdRisksCollection,
  rdIpdEntityLinksCollection,
] as const;

export const IPD_OPS_WAVE2A_COLLECTION_NAMES = IPD_OPS_WAVE2A_COLLECTIONS.map((col: any) =>
  String(col.name),
);

export const IPD_OPS_RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_ipd_issues',
  'rd_ipd_timesheets',
  'rd_ipd_requirements',
  'rd_ipd_risks',
  'rd_ipd_entity_links',
] as const;

/**
 * 100% idempotent PostgreSQL DDL for Wave 2A IPD-8 collections & additive nullable columns.
 * Safely upgrades existing live PG16 tables with zero downtime and zero destructive alters.
 */
export const workItemHistoryGuards = [
  `CREATE OR REPLACE FUNCTION rd_work_item_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     IF jsonb_typeof(NEW.history_json) IS DISTINCT FROM 'array' OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(OLD.history_json) WITH ORDINALITY AS entry(value, pos)
       WHERE NEW.history_json -> (entry.pos::int - 1) IS DISTINCT FROM entry.value
     ) THEN RAISE EXCEPTION 'immutable work item history'; END IF;
     RETURN NEW;
   END $$`,
  ...['rd_ipd_tasks', 'rd_ipd_risks', 'rd_ipd_issues'].map(table =>
    `DO $$ BEGIN IF to_regclass('${table}') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_trigger WHERE tgname='rd_history_append' AND tgrelid=to_regclass('${table}')
     ) THEN CREATE TRIGGER rd_history_append BEFORE UPDATE OF history_json ON ${table}
       FOR EACH ROW WHEN (OLD.history_json IS DISTINCT FROM NEW.history_json)
       EXECUTE FUNCTION rd_work_item_append_only();
     END IF; END $$`),
];

export const IPD_OPS_WAVE2A_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_ipd_requirements" (
  "id" BIGSERIAL PRIMARY KEY,
  "req_code" VARCHAR(64) NOT NULL,
  "parent_req_id" BIGINT,
  "project_id" VARCHAR(128),
  "title" VARCHAR(255) NOT NULL,
  "description" TEXT DEFAULT '',
  "req_layer" VARCHAR(32) NOT NULL DEFAULT 'product',
  "source" VARCHAR(64) NOT NULL DEFAULT '内部优化',
  "priority" VARCHAR(16) NOT NULL DEFAULT 'P1',
  "status" VARCHAR(32) NOT NULL DEFAULT '待评审',
  "owner_name" VARCHAR(128) NOT NULL DEFAULT '',
  "linked_task_count" INTEGER NOT NULL DEFAULT 0,
  "source_system" VARCHAR(32) NOT NULL DEFAULT 'native',
  "external_work_item_id" VARCHAR(128),
  "external_item_type" VARCHAR(32),
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "synced_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE IF EXISTS rd_ipd_requirements
    ADD COLUMN IF NOT EXISTS requester_user_id VARCHAR(128),
    ADD COLUMN IF NOT EXISTS return_reason TEXT`,
  `CREATE TABLE IF NOT EXISTS rd_requirement_acceptance_audit (
    id BIGSERIAL PRIMARY KEY, requirement_id BIGINT NOT NULL, lock_version INTEGER NOT NULL,
    actor_user_id VARCHAR(128) NOT NULL, admin_override BOOLEAN NOT NULL,
    action VARCHAR(16) NOT NULL, previous_status VARCHAR(32) NOT NULL, next_status VARCHAR(32) NOT NULL,
    reason TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(requirement_id, lock_version))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_ipd_req_code" ON "rd_ipd_requirements" ("req_code")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_ipd_req_src_ext" ON "rd_ipd_requirements" ("source_system", "external_work_item_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ipd_req_proj_st" ON "rd_ipd_requirements" ("project_id", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ipd_req_parent" ON "rd_ipd_requirements" ("parent_req_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ipd_req_layer_prio" ON "rd_ipd_requirements" ("req_layer", "priority")`,

  `CREATE TABLE IF NOT EXISTS "rd_ipd_risks" (
  "id" BIGSERIAL PRIMARY KEY,
  "risk_code" VARCHAR(64) NOT NULL,
  "project_id" VARCHAR(128),
  "title" VARCHAR(255) NOT NULL,
  "description" TEXT DEFAULT '',
  "risk_level" VARCHAR(32) NOT NULL DEFAULT 'medium',
  "mitigation_plan" TEXT DEFAULT '',
  "owner_name" VARCHAR(128) NOT NULL DEFAULT '',
  "due_date" VARCHAR(32),
  "status" VARCHAR(32) NOT NULL DEFAULT 'monitoring',
  "source_system" VARCHAR(32) NOT NULL DEFAULT 'native',
  "external_work_item_id" VARCHAR(128),
  "external_item_type" VARCHAR(32),
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "synced_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE IF EXISTS "rd_ipd_risks" ADD COLUMN IF NOT EXISTS "probability" VARCHAR(16) CHECK (probability IN ('low','medium','high'))`,
  `ALTER TABLE IF EXISTS "rd_ipd_risks" ADD COLUMN IF NOT EXISTS "impact" VARCHAR(16) CHECK (impact IN ('low','medium','high'))`,
  `ALTER TABLE IF EXISTS "rd_ipd_risks" ADD COLUMN IF NOT EXISTS "linked_task_id" BIGINT`,
  `ALTER TABLE IF EXISTS "rd_ipd_risks" ADD COLUMN IF NOT EXISTS "linked_task_code" VARCHAR(64)`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "source_risk_id" BIGINT`,
  `DO $$ BEGIN IF to_regclass('rd_ipd_tasks') IS NOT NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_task_source_risk ON rd_ipd_tasks (source_risk_id);
  END IF; END $$`,
  `ALTER TABLE IF EXISTS "rd_ipd_risks" ADD COLUMN IF NOT EXISTS "owner_role" VARCHAR(80)`,
  `ALTER TABLE IF EXISTS "rd_ipd_risks" ADD COLUMN IF NOT EXISTS "verification_node" VARCHAR(120)`,
  `ALTER TABLE IF EXISTS "rd_ipd_risks" ADD COLUMN IF NOT EXISTS "risk_type" VARCHAR(32)`,
  `ALTER TABLE IF EXISTS "rd_ipd_risks" ADD COLUMN IF NOT EXISTS "owner_user_id" VARCHAR(64)`,
  `ALTER TABLE IF EXISTS "rd_ipd_risks" ADD COLUMN IF NOT EXISTS "owner_department_name" VARCHAR(80)`,
  `ALTER TABLE IF EXISTS "rd_ipd_issues" ADD COLUMN IF NOT EXISTS "owner_department_name" VARCHAR(80)`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "assignee_department_name" VARCHAR(80)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_ipd_risk_code" ON "rd_ipd_risks" ("risk_code")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_ipd_risk_src_ext" ON "rd_ipd_risks" ("source_system", "external_work_item_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ipd_risk_proj_st" ON "rd_ipd_risks" ("project_id", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ipd_risk_lvl_st" ON "rd_ipd_risks" ("risk_level", "status")`,

  ...softDeleteDdl,
  ...['rd_ipd_tasks', 'rd_ipd_risks'].map(table =>
    `ALTER TABLE IF EXISTS "${table}" ADD COLUMN IF NOT EXISTS history_json JSONB`),
  `ALTER TABLE IF EXISTS rd_ipd_issues
    ADD COLUMN IF NOT EXISTS due_date VARCHAR(10),
    ADD COLUMN IF NOT EXISTS doc_links JSONB,
    ADD COLUMN IF NOT EXISTS attachment_ids JSONB,
    ADD COLUMN IF NOT EXISTS due_reminders JSONB`,
  ...entityLinksDdl,
  // Additive nullable columns on rd_ipd_tasks
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "description" TEXT`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "progress" TEXT`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "estimated_hours" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "logged_hours" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "assignee_user_id" VARCHAR(64)`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "requirement_id" VARCHAR(64)`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "source_system" VARCHAR(32) NOT NULL DEFAULT 'native'`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "external_work_item_id" VARCHAR(128)`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "external_parent_work_item_id" VARCHAR(128)`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "external_item_type" VARCHAR(32)`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "synced_at" TIMESTAMPTZ`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "local_edited_fields" JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "local_edited_at" TIMESTAMPTZ`,
  `ALTER TABLE IF EXISTS "rd_ipd_tasks" ADD COLUMN IF NOT EXISTS "local_edited_by" VARCHAR(128)`,
  `DO $$ BEGIN IF to_regclass('rd_ipd_tasks') IS NOT NULL THEN CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_ipd_task_src_ext" ON "rd_ipd_tasks" ("source_system", "external_work_item_id"); END IF; END $$`,
  `DO $$ BEGIN IF to_regclass('rd_ipd_tasks') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS "idx_rd_ipd_task_ext_par" ON "rd_ipd_tasks" ("source_system", "external_parent_work_item_id"); END IF; END $$`,
  `DO $$ BEGIN IF to_regclass('rd_ipd_tasks') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS "idx_rd_ipd_task_assignee" ON "rd_ipd_tasks" ("assignee_user_id"); END IF; END $$`,
  `DO $$ BEGIN IF to_regclass('rd_ipd_tasks') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS "idx_rd_ipd_task_req_id" ON "rd_ipd_tasks" ("requirement_id"); END IF; END $$`,

  ...complaintDdl,
  ...workItemHistoryGuards,
  // Additive nullable columns on rd_ipd_issues
  `ALTER TABLE IF EXISTS "rd_ipd_issues" ADD COLUMN IF NOT EXISTS "source_system" VARCHAR(32) NOT NULL DEFAULT 'native'`,
  `ALTER TABLE IF EXISTS "rd_ipd_issues" ADD COLUMN IF NOT EXISTS "external_work_item_id" VARCHAR(128)`,
  `ALTER TABLE IF EXISTS "rd_ipd_issues" ADD COLUMN IF NOT EXISTS "external_item_type" VARCHAR(32)`,
  `ALTER TABLE IF EXISTS "rd_ipd_issues" ADD COLUMN IF NOT EXISTS "synced_at" TIMESTAMPTZ`,
  `DO $$ BEGIN IF to_regclass('rd_ipd_issues') IS NOT NULL THEN CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_ipd_iss_src_ext" ON "rd_ipd_issues" ("source_system", "external_work_item_id"); END IF; END $$`,
  `DO $$ BEGIN IF to_regclass('rd_ipd_issues') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS "idx_rd_ipd_iss_ext_type" ON "rd_ipd_issues" ("external_item_type"); END IF; END $$`,

  // Additive nullable columns on rd_ipd_timesheets
  `ALTER TABLE IF EXISTS "rd_ipd_timesheets" ADD COLUMN IF NOT EXISTS "task_id" BIGINT`,
  `ALTER TABLE IF EXISTS "rd_ipd_timesheets" ADD COLUMN IF NOT EXISTS "task_code" VARCHAR(64)`,
  `DO $$ BEGIN IF to_regclass('rd_ipd_timesheets') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS "idx_rd_ipd_ts_task_id" ON "rd_ipd_timesheets" ("task_id"); END IF; END $$`,
];

export async function ensureIpdOpsWave2aSchema(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = [...IPD_OPS_WAVE2A_DDL_STATEMENTS];
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] IPD Wave 2A schema ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
