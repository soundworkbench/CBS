import type { CollectionOptions, Database } from '@nocobase/database';
import { ensureTimestampDefaults } from '../timestamps';
import { QMS_AUDIT_EVENT_TYPES } from '../../shared/roles';
import {
  buildQmsCoreDdlStatements,
  QMS_CORE_COLLECTIONS,
  QMS_CORE_CONSTRAINT_NAMES,
  QMS_CORE_INDEX_NAMES,
} from '../collections';

export {
  buildQmsCoreDdlStatements,
  QMS_CORE_COLLECTIONS,
  QMS_CORE_CONSTRAINT_NAMES,
  QMS_CORE_INDEX_NAMES,
};

export const MAX_PG_IDENTIFIER_BYTES = 55;

export const QMS_AUDIT_INDEX_NAMES = [
  'idx_qms_audit_evt_at',
  'idx_qms_audit_actor',
  'idx_qms_audit_entity',
  'idx_qms_audit_created_at',
] as const;

export const QMS_AUDIT_CONSTRAINT_NAMES = [
  'chk_qms_audit_evt',
] as const;

export const QMS_AUDIT_TRIGGER_NAMES = [
  'fn_qms_audit_immutable',
  'trg_qms_audit_immutable',
] as const;

export const QMS_RESTRICTED_REST_COLLECTIONS = [
  'qms_audit_logs',
  'qms_ncr',
  'qms_mrb_reviews',
  'qms_capa',
  'qms_scar',
  'qms_training_docs',
  'qms_training_subscriptions',
  'qms_training_tasks',
  'qms_plm_sync_cursors',
  'qms_sip_templates',
  'qms_inspections',
  'qms_ecn_first_lot_tracks',
  'qms_decision_proofs',
  'qms_rma_cases',
  'qms_rma_sync_events',
  'qms_supplier_scorecards',
  'qms_supplier_freezes',
  'qms_controlled_docs',
  'qms_audits',
  'qms_audit_findings',
] as const;

export const qmsAuditLogsCollection: CollectionOptions = {
  name: 'qms_audit_logs',
  title: '质量工作台不可变审计日志',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { name: 'idx_qms_audit_evt_at', fields: ['event_type', 'created_at'] },
    { name: 'idx_qms_audit_actor', fields: ['actor_user_id'] },
    { name: 'idx_qms_audit_entity', fields: ['entity_type', 'entity_id'] },
    { name: 'idx_qms_audit_created_at', fields: ['created_at'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'event_type',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '审计事件类型',
        'x-component': 'Select',
        enum: [
          { value: 'access_checked', label: '权限核验' },
          { value: 'blueprint_viewed', label: '蓝图访问' },
          { value: 'role_changed', label: '角色变更' },
          { value: 'ncr_recorded', label: '不合格品留痕' },
          { value: 'capa_recorded', label: '纠正预防留痕' },
          { value: 'scar_recorded', label: '供应改善留痕' },
          { value: 'training_recorded', label: '培训签收留痕' },
          { value: 'sensitive_action', label: '敏感操作' },
        ],
      },
    },
    {
      type: 'bigInt',
      name: 'actor_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '操作人 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'actor_role_label',
      allowNull: false,
      defaultValue: '质量工作台成员',
      interface: 'input',
      uiSchema: { type: 'string', title: '操作人业务角色', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'entity_type',
      allowNull: false,
      defaultValue: 'workbench',
      interface: 'input',
      uiSchema: { type: 'string', title: '对象类型', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'entity_id',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '对象标识', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'before_json',
      allowNull: true,
      interface: 'json',
      uiSchema: { type: 'object', title: '变更前快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'after_json',
      allowNull: true,
      interface: 'json',
      uiSchema: { type: 'object', title: '变更后快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'text',
      name: 'reason',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '操作缘由', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '留痕时间', 'x-component': 'DatePicker' },
    },
  ],
};

export const QMS_COLLECTIONS: readonly CollectionOptions[] = [
  qmsAuditLogsCollection,
  ...QMS_CORE_COLLECTIONS,
];

const eventEnumSql = QMS_AUDIT_EVENT_TYPES.map((evt) => `'${evt}'`).join(', ');

/**
 * 100% idempotent PostgreSQL DDL for append-only `qms_audit_logs`.
 * Every index, constraint, function, and trigger identifier is strictly <= 55 bytes.
 */
export const QMS_AUDIT_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "qms_audit_logs" (
  "id" BIGSERIAL PRIMARY KEY,
  "event_type" VARCHAR(32) NOT NULL
    CONSTRAINT "chk_qms_audit_evt"
    CHECK ("event_type" IN (${eventEnumSql})),
  "actor_user_id" BIGINT,
  "actor_role_label" VARCHAR(120) NOT NULL DEFAULT '质量工作台成员',
  "entity_type" VARCHAR(64) NOT NULL DEFAULT 'workbench',
  "entity_id" VARCHAR(200) NOT NULL DEFAULT '',
  "before_json" JSONB,
  "after_json" JSONB,
  "reason" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_audit_evt_at" ON "qms_audit_logs" ("event_type", "created_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_audit_actor" ON "qms_audit_logs" ("actor_user_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_audit_entity" ON "qms_audit_logs" ("entity_type", "entity_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_audit_created_at" ON "qms_audit_logs" ("created_at")`,
  `CREATE OR REPLACE FUNCTION "fn_qms_audit_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'qms_audit_logs is append-only; UPDATE and DELETE are forbidden (op=%)', TG_OP
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql`,
  `DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema()
      AND c.relname = 'qms_audit_logs'
      AND t.tgname = 'trg_qms_audit_immutable'
      AND NOT t.tgisinternal
  ) THEN
    CREATE TRIGGER "trg_qms_audit_immutable"
      BEFORE UPDATE OR DELETE ON "qms_audit_logs"
      FOR EACH ROW EXECUTE FUNCTION "fn_qms_audit_immutable"();
  END IF;
END $$`,
];

export function buildQmsAuditDdlStatements(): string[] {
  return [...QMS_AUDIT_DDL_STATEMENTS];
}

export function buildAllQmsDdlStatements(): string[] {
  return [...QMS_AUDIT_DDL_STATEMENTS, ...buildQmsCoreDdlStatements()];
}

export function isPostgresDatabase(db: Database): boolean {
  const dialect =
    (typeof db?.sequelize?.getDialect === 'function' ? db.sequelize.getDialect() : undefined)
    ?? (db as { options?: { dialect?: string } })?.options?.dialect;
  return dialect === 'postgres';
}

export function registerQmsCollections(db: Database): void {
  for (const def of QMS_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureQmsTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDatabase(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildAllQmsDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  statements.push(...await ensureTimestampDefaults(db));
  logger?.info?.(
    `[@soundworkbench/plugin-qms] QMS tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
