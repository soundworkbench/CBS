import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * Wave 4 Lane M — SAP Read-Only Writeback Staging & 4-CAD Real-Machine Pilot Schema.
 * Every PostgreSQL index name is strictly <= 60 bytes and 100% idempotent.
 * All user reference columns use BIGINT.
 */

export const rdSapWritebackStagingCollection = defineCollection({
  name: 'rd_sap_writeback_staging',
  title: 'SAP 准写回安全预演与双签审批队列',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_sap_wb_code', fields: ['staging_code'], unique: true },
    { name: 'idx_rd_sap_wb_status', fields: ['status'] },
    { name: 'idx_rd_sap_wb_target_sap', fields: ['target_sap_code'] },
    { name: 'idx_rd_sap_wb_op_type', fields: ['operation_type', 'status'] },
    { name: 'idx_rd_sap_wb_submitter', fields: ['submitted_by_user_id'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'staging_code',
      allowNull: false,
      unique: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '预演单号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'operation_type',
      allowNull: false,
      defaultValue: 'create_material',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '准写回操作类型',
        'x-component': 'Select',
        enum: [
          { value: 'create_material', label: '新建物料主数据预演', color: 'blue' },
          { value: 'update_bom', label: 'EBOM 变更同步预演', color: 'geekblue' },
          { value: 'release_ecn', label: 'ECN 工程变更发布预演', color: 'purple' },
        ],
      },
    },
    {
      type: 'string',
      name: 'target_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '目标 SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'payload_json',
      allowNull: false,
      defaultValue: {},
      interface: 'json',
      uiSchema: { type: 'object', title: '待同步标准 OData 载荷', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'validation_errors_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '字段级合规预检结果', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'dry_run_diff_json',
      allowNull: false,
      defaultValue: {},
      interface: 'json',
      uiSchema: { type: 'object', title: '本地只读预演差异快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'draft',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '预演状态',
        'x-component': 'Select',
        enum: [
          { value: 'draft', label: '草稿', color: 'default' },
          { value: 'validated', label: '预检通过待双签', color: 'blue' },
          { value: 'approved_for_dryrun', label: '已双签待预演', color: 'cyan' },
          { value: 'dryrun_passed', label: '只读预演通过', color: 'green' },
          { value: 'blocked', label: '校验阻断', color: 'red' },
        ],
      },
    },
    {
      type: 'bigInt',
      name: 'submitted_by_user_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '提交人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'submitted_by_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '提交人角色称谓', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'approved_by_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '双签审批人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'approved_by_name',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '双签审批人角色称谓', 'x-component': 'Input' },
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

export const rdCadPilotAgentsCollection = defineCollection({
  name: 'rd_cad_pilot_agents',
  title: '4 大 CAD/ECAD Windows 实机试点注册与心跳台账',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_cad_pilot_code', fields: ['agent_code'], unique: true },
    { name: 'idx_rd_cad_pilot_tool_status', fields: ['cad_tool', 'status'] },
    { name: 'idx_rd_cad_pilot_heartbeat', fields: ['last_heartbeat_at'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'agent_code',
      allowNull: false,
      unique: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '实机代理编码', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'cad_tool',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: 'CAD / ECAD 工具',
        'x-component': 'Select',
        enum: [
          { value: 'solidworks', label: 'SolidWorks', color: 'blue' },
          { value: 'ug_nx', label: 'UG / NX', color: 'geekblue' },
          { value: 'orcad_cis', label: 'OrCAD CIS', color: 'purple' },
          { value: 'altium_dblib', label: 'Altium DbLib', color: 'cyan' },
        ],
      },
    },
    {
      type: 'string',
      name: 'workstation_alias',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '脱敏工位代号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'os_version',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '操作系统版本', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'cad_version',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: 'CAD 软件版本', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'plugin_version',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '桥接插件版本', 'x-component': 'Input' },
    },
    {
      type: 'boolean',
      name: 'db_view_verified',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: 'v_plm_ecad_parts 视图核验通过（权威验收）', 'x-component': 'Checkbox' },
    },
    {
      type: 'boolean',
      name: 'checkin_smoke_passed',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '桌面检入冒烟核验通过（权威验收）', 'x-component': 'Checkbox' },
    },
    {
      type: 'boolean',
      name: 'reported_db_view_ok',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '实机心跳自报视图连通', 'x-component': 'Checkbox' },
    },
    {
      type: 'boolean',
      name: 'reported_checkin_smoke_ok',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '实机心跳自报冒烟通过', 'x-component': 'Checkbox' },
    },
    {
      type: 'bigInt',
      name: 'registered_by_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '登记责任主体用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'registered_by_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '登记责任角色', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'verified_by_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '权威验收人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'verified_by_name',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '权威验收角色', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'registered',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '实机试点状态',
        'x-component': 'Select',
        enum: [
          { value: 'registered', label: '已登记待连机', color: 'default' },
          { value: 'online', label: '在线心跳正常', color: 'blue' },
          { value: 'pilot_verified', label: '实机试点已验收', color: 'green' },
          { value: 'offline', label: '离线待检', color: 'orange' },
        ],
      },
    },
    {
      type: 'date',
      name: 'last_heartbeat_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '最近心跳时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'text',
      name: 'notes',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '实机验收备注', 'x-component': 'Input.TextArea' },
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

export const WAVE4_READINESS_COLLECTIONS: readonly CollectionOptions[] = [
  rdSapWritebackStagingCollection,
  rdCadPilotAgentsCollection,
];

export const WAVE4_READINESS_COLLECTION_NAMES = [
  'rd_sap_writeback_staging',
  'rd_cad_pilot_agents',
] as const;

export const WAVE4_READINESS_INDEX_NAMES = [
  'uq_rd_sap_wb_code',
  'idx_rd_sap_wb_status',
  'idx_rd_sap_wb_target_sap',
  'idx_rd_sap_wb_op_type',
  'idx_rd_sap_wb_submitter',
  'uq_rd_cad_pilot_code',
  'idx_rd_cad_pilot_tool_status',
  'idx_rd_cad_pilot_heartbeat',
] as const;

export const WAVE4_READINESS_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_sap_writeback_staging" (
  "id" BIGSERIAL PRIMARY KEY,
  "staging_code" VARCHAR(120) NOT NULL,
  "operation_type" VARCHAR(32) NOT NULL DEFAULT 'create_material',
  "target_sap_code" VARCHAR(80) NOT NULL,
  "payload_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "validation_errors_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "dry_run_diff_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "status" VARCHAR(32) NOT NULL DEFAULT 'draft',
  "submitted_by_user_id" BIGINT NOT NULL,
  "submitted_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "approved_by_user_id" BIGINT,
  "approved_by_name" VARCHAR(160),
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_sap_wb_code" ON "rd_sap_writeback_staging" ("staging_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sap_wb_status" ON "rd_sap_writeback_staging" ("status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sap_wb_target_sap" ON "rd_sap_writeback_staging" ("target_sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sap_wb_op_type" ON "rd_sap_writeback_staging" ("operation_type", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sap_wb_submitter" ON "rd_sap_writeback_staging" ("submitted_by_user_id")`,

  `CREATE TABLE IF NOT EXISTS "rd_cad_pilot_agents" (
  "id" BIGSERIAL PRIMARY KEY,
  "agent_code" VARCHAR(120) NOT NULL,
  "cad_tool" VARCHAR(32) NOT NULL,
  "workstation_alias" VARCHAR(160) NOT NULL,
  "os_version" VARCHAR(120) NOT NULL DEFAULT '',
  "cad_version" VARCHAR(120) NOT NULL DEFAULT '',
  "plugin_version" VARCHAR(80) NOT NULL DEFAULT '',
  "db_view_verified" BOOLEAN NOT NULL DEFAULT FALSE,
  "checkin_smoke_passed" BOOLEAN NOT NULL DEFAULT FALSE,
  "reported_db_view_ok" BOOLEAN NOT NULL DEFAULT FALSE,
  "reported_checkin_smoke_ok" BOOLEAN NOT NULL DEFAULT FALSE,
  "registered_by_user_id" BIGINT,
  "registered_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "verified_by_user_id" BIGINT,
  "verified_by_name" VARCHAR(160),
  "status" VARCHAR(32) NOT NULL DEFAULT 'registered',
  "last_heartbeat_at" TIMESTAMPTZ,
  "notes" TEXT NOT NULL DEFAULT '',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE IF EXISTS "rd_cad_pilot_agents" ADD COLUMN IF NOT EXISTS "reported_db_view_ok" BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE IF EXISTS "rd_cad_pilot_agents" ADD COLUMN IF NOT EXISTS "reported_checkin_smoke_ok" BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE IF EXISTS "rd_cad_pilot_agents" ADD COLUMN IF NOT EXISTS "registered_by_user_id" BIGINT`,
  `ALTER TABLE IF EXISTS "rd_cad_pilot_agents" ADD COLUMN IF NOT EXISTS "registered_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师'`,
  `ALTER TABLE IF EXISTS "rd_cad_pilot_agents" ADD COLUMN IF NOT EXISTS "verified_by_user_id" BIGINT`,
  `ALTER TABLE IF EXISTS "rd_cad_pilot_agents" ADD COLUMN IF NOT EXISTS "verified_by_name" VARCHAR(160)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_cad_pilot_code" ON "rd_cad_pilot_agents" ("agent_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_cad_pilot_tool_status" ON "rd_cad_pilot_agents" ("cad_tool", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_cad_pilot_heartbeat" ON "rd_cad_pilot_agents" ("last_heartbeat_at")`,
];

export function registerWave4ReadinessCollections(db: Database): void {
  for (const def of WAVE4_READINESS_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureWave4ReadinessTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }

  const statements = [...WAVE4_READINESS_DDL_STATEMENTS];
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Wave 4 Readiness tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
