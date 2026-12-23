import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * Wave 3 Lane F — Embedded Firmware Release Archive & HW-FW Software BOM Schema.
 * All PostgreSQL index names are strictly <= 60 bytes and 100% idempotent.
 */

export const rdPlmFirmwareReleasesCollection = defineCollection({
  name: 'rd_plm_firmware_releases',
  title: '嵌入式固件受控归档库',
  createdAt: true,
  updatedAt: true,
  indexes: [
    {
      name: 'uq_rd_fw_code_version',
      fields: ['firmware_code', 'version'],
      unique: true,
    },
    {
      name: 'idx_rd_fw_rel_kind_state',
      fields: ['firmware_kind', 'lifecycle_state'],
    },
    {
      name: 'idx_rd_fw_rel_target_mcu',
      fields: ['target_mcu'],
    },
    {
      name: 'idx_rd_fw_rel_sha256',
      fields: ['sha256'],
    },
    {
      name: 'idx_rd_fw_rel_vault_file',
      fields: ['vault_file_id'],
    },
  ],
  fields: [
    {
      type: 'string',
      name: 'firmware_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '固件编码', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'version',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '固件版本 (SemVer)', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'target_mcu',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '目标处理器 / MCU / FPGA', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'firmware_kind',
      allowNull: false,
      defaultValue: 'mcu',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '固件类型',
        'x-component': 'Select',
        enum: [
          { value: 'mcu', label: 'MCU 固件', color: 'blue' },
          { value: 'dsp', label: 'DSP 固件', color: 'purple' },
          { value: 'fpga', label: 'FPGA 比特流', color: 'cyan' },
          { value: 'linux_os', label: 'Linux 系统镜像', color: 'geekblue' },
          { value: 'app_pkg', label: '应用程序包', color: 'green' },
          { value: 'bootloader', label: 'Bootloader', color: 'orange' },
        ],
      },
    },
    {
      type: 'string',
      name: 'file_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '镜像文件名', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'file_size_bytes',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '镜像大小 (Bytes)', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'sha256',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: 'SHA-256 校验摘要', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'vault_file_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '受控电子仓文件 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'lifecycle_state',
      allowNull: false,
      defaultValue: 'draft',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '受控状态',
        'x-component': 'Select',
        enum: [
          { value: 'draft', label: '草稿', color: 'default' },
          { value: 'testing', label: '测试验证中', color: 'blue' },
          { value: 'released', label: '已发布受控', color: 'green' },
          { value: 'obsolete', label: '已废止', color: 'red' },
        ],
      },
    },
    {
      type: 'text',
      name: 'release_notes',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '版本变更说明', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'released_by_name',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '发布审批角色', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'released_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '受控发布时间', 'x-component': 'DatePicker' },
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
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '归档创建人', 'x-component': 'Input' },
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

export const rdPlmHwFwCompatCollection = defineCollection({
  name: 'rd_plm_hw_fw_compat',
  title: '硬件板卡与固件版本配套矩阵 (Software BOM)',
  createdAt: true,
  updatedAt: true,
  indexes: [
    {
      name: 'uq_rd_hw_fw_compat_tuple',
      fields: ['product_sap_code', 'hw_board_sap_code', 'hw_rev', 'firmware_release_id'],
      unique: true,
    },
    {
      name: 'idx_rd_hw_fw_product_sap',
      fields: ['product_sap_code'],
    },
    {
      name: 'idx_rd_hw_fw_board_rev',
      fields: ['hw_board_sap_code', 'hw_rev'],
    },
    {
      name: 'idx_rd_hw_fw_fw_rel_id',
      fields: ['firmware_release_id'],
    },
    {
      name: 'idx_rd_hw_fw_status',
      fields: ['compat_status'],
    },
  ],
  fields: [
    {
      type: 'string',
      name: 'product_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '整机 FERT 料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'hw_board_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: 'PCBA 板卡 HALB 料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'hw_rev',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '硬件版本 (Rev)', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'firmware_release_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '固件归档 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'firmware_kind',
      allowNull: false,
      defaultValue: 'mcu',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '固件类型',
        'x-component': 'Select',
        enum: [
          { value: 'mcu', label: 'MCU 固件', color: 'blue' },
          { value: 'dsp', label: 'DSP 固件', color: 'purple' },
          { value: 'fpga', label: 'FPGA 比特流', color: 'cyan' },
          { value: 'linux_os', label: 'Linux 系统镜像', color: 'geekblue' },
          { value: 'app_pkg', label: '应用程序包', color: 'green' },
          { value: 'bootloader', label: 'Bootloader', color: 'orange' },
        ],
      },
    },
    {
      type: 'string',
      name: 'compat_status',
      allowNull: false,
      defaultValue: 'verified',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '配套兼容状态',
        'x-component': 'Select',
        enum: [
          { value: 'default_ship', label: '出厂默认', color: 'green' },
          { value: 'verified', label: '已验证兼容', color: 'blue' },
          { value: 'blocked_incompatible', label: '禁止不兼容', color: 'red' },
        ],
      },
    },
    {
      type: 'string',
      name: 'min_bootloader_ver',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '最低 Bootloader 版本', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'test_report_ref',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '兼容验证报告编号', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'notes',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '产线烧录与升级说明', 'x-component': 'Input.TextArea' },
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
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '维护人', 'x-component': 'Input' },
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

export const rdPlmFirmwareAuditsCollection = defineCollection({
  name: 'rd_plm_firmware_audits',
  title: '固件生命周期与软硬配套变更审计',
  createdAt: true,
  updatedAt: false,
  indexes: [
    {
      name: 'idx_rd_fw_audit_fw_id',
      fields: ['firmware_release_id'],
    },
    {
      name: 'idx_rd_fw_audit_compat_id',
      fields: ['compat_id'],
    },
    {
      name: 'idx_rd_fw_audit_created',
      fields: ['created_at'],
    },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'firmware_release_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联固件 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'bigInt',
      name: 'compat_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联配套 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'action',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '审计动作', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'actor_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '操作人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'actor_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '操作人角色/名称', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'detail_json',
      allowNull: false,
      defaultValue: {},
      interface: 'json',
      uiSchema: { type: 'object', title: '变更详情快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '记录时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const FIRMWARE_BOM_COLLECTIONS: readonly CollectionOptions[] = [
  rdPlmFirmwareReleasesCollection,
  rdPlmHwFwCompatCollection,
  rdPlmFirmwareAuditsCollection,
];

export const FIRMWARE_BOM_COLLECTION_NAMES = [
  'rd_plm_firmware_releases',
  'rd_plm_hw_fw_compat',
  'rd_plm_firmware_audits',
] as const;

export const FIRMWARE_BOM_INDEX_NAMES = [
  'uq_rd_fw_code_version',
  'idx_rd_fw_rel_kind_state',
  'idx_rd_fw_rel_target_mcu',
  'idx_rd_fw_rel_sha256',
  'idx_rd_fw_rel_vault_file',
  'uq_rd_hw_fw_compat_tuple',
  'uq_rd_hw_fw_default_ship',
  'idx_rd_hw_fw_product_sap',
  'idx_rd_hw_fw_board_rev',
  'idx_rd_hw_fw_fw_rel_id',
  'idx_rd_hw_fw_status',
  'idx_rd_fw_audit_fw_id',
  'idx_rd_fw_audit_compat_id',
  'idx_rd_fw_audit_created',
] as const;

export const FIRMWARE_BOM_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_plm_firmware_releases" (
  "id" BIGSERIAL PRIMARY KEY,
  "firmware_code" VARCHAR(120) NOT NULL,
  "version" VARCHAR(64) NOT NULL,
  "target_mcu" VARCHAR(120) NOT NULL,
  "firmware_kind" VARCHAR(32) NOT NULL DEFAULT 'mcu',
  "file_name" VARCHAR(255) NOT NULL,
  "file_size_bytes" BIGINT NOT NULL DEFAULT 0,
  "sha256" VARCHAR(64) NOT NULL,
  "vault_file_id" BIGINT,
  "lifecycle_state" VARCHAR(32) NOT NULL DEFAULT 'draft',
  "release_notes" TEXT NOT NULL DEFAULT '',
  "released_by_name" VARCHAR(160),
  "released_at" TIMESTAMPTZ,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_fw_code_version" ON "rd_plm_firmware_releases" ("firmware_code", "version")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_fw_rel_kind_state" ON "rd_plm_firmware_releases" ("firmware_kind", "lifecycle_state")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_fw_rel_target_mcu" ON "rd_plm_firmware_releases" ("target_mcu")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_fw_rel_sha256" ON "rd_plm_firmware_releases" ("sha256")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_fw_rel_vault_file" ON "rd_plm_firmware_releases" ("vault_file_id")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_hw_fw_compat" (
  "id" BIGSERIAL PRIMARY KEY,
  "product_sap_code" VARCHAR(80) NOT NULL,
  "hw_board_sap_code" VARCHAR(80) NOT NULL,
  "hw_rev" VARCHAR(64) NOT NULL,
  "firmware_release_id" BIGINT NOT NULL,
  "firmware_kind" VARCHAR(32) NOT NULL DEFAULT 'mcu',
  "compat_status" VARCHAR(32) NOT NULL DEFAULT 'verified',
  "min_bootloader_ver" VARCHAR(64),
  "test_report_ref" VARCHAR(160),
  "notes" TEXT NOT NULL DEFAULT '',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE IF EXISTS "rd_plm_hw_fw_compat" ADD COLUMN IF NOT EXISTS "firmware_kind" VARCHAR(32) NOT NULL DEFAULT 'mcu'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_hw_fw_compat_tuple" ON "rd_plm_hw_fw_compat" ("product_sap_code", "hw_board_sap_code", "hw_rev", "firmware_release_id")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_hw_fw_default_ship" ON "rd_plm_hw_fw_compat" ("product_sap_code", "hw_board_sap_code", "hw_rev", "firmware_kind") WHERE "compat_status" = 'default_ship'`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_hw_fw_product_sap" ON "rd_plm_hw_fw_compat" ("product_sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_hw_fw_board_rev" ON "rd_plm_hw_fw_compat" ("hw_board_sap_code", "hw_rev")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_hw_fw_fw_rel_id" ON "rd_plm_hw_fw_compat" ("firmware_release_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_hw_fw_status" ON "rd_plm_hw_fw_compat" ("compat_status")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_firmware_audits" (
  "id" BIGSERIAL PRIMARY KEY,
  "firmware_release_id" BIGINT,
  "compat_id" BIGINT,
  "action" VARCHAR(64) NOT NULL,
  "actor_user_id" BIGINT,
  "actor_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "detail_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_fw_audit_fw_id" ON "rd_plm_firmware_audits" ("firmware_release_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_fw_audit_compat_id" ON "rd_plm_firmware_audits" ("compat_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_fw_audit_created" ON "rd_plm_firmware_audits" ("created_at")`,
];

export function registerFirmwareBomCollections(db: Database): void {
  for (const def of FIRMWARE_BOM_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureFirmwareBomTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }

  const statements = [...FIRMWARE_BOM_DDL_STATEMENTS];
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Firmware BOM tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
