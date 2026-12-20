import { inspectionCollections, inspectionIndexNames, inspectionConstraintNames, inspectionDdl } from './inspection';
import type { CollectionOptions } from '@nocobase/database';
import {
  QMS_CAPA_MODES,
  QMS_CAPA_STATUSES,
  QMS_ECN_STATUSES,
  QMS_MRB_DECISIONS,
  QMS_NCR_SOURCE_STAGES,
  QMS_NCR_STATUSES,
  QMS_SCAR_STATUSES,
  QMS_TRAINING_DOC_SOURCES,
  QMS_TRAINING_TASK_STATUSES,
} from '../../shared/types';

export const QMS_CORE_INDEX_NAMES = [
  ...inspectionIndexNames,
  'uq_qms_plm_cursor_key',
  'uq_qms_ncr_code',
  'idx_qms_ncr_status',
  'idx_qms_ncr_part',
  'idx_qms_ncr_ex_open',
  'idx_qms_ncr_created',
  'idx_qms_mrb_ncr_at',
  'uq_qms_capa_code',
  'uq_qms_capa_plm_issue',
  'idx_qms_capa_status',
  'idx_qms_capa_ecn',
  'idx_qms_capa_ncr',
  'uq_qms_capa_src_ncr',
  'idx_qms_capa_created',
  'uq_qms_scar_code',
  'idx_qms_scar_status',
  'idx_qms_scar_due',
  'idx_qms_scar_ncr',
  'uq_qms_scar_active_ncr',
  'idx_qms_scar_created',
  'uq_qms_tdoc_code_ver',
  'idx_qms_tdoc_src_at',
  'idx_qms_tdoc_created',
  'uq_qms_tsub_pat_grp',
  'idx_qms_tsub_active',
  'uq_qms_ttask_doc_usr',
  'idx_qms_ttask_usr_st',
  'idx_qms_ttask_doc_st',
  'idx_qms_ttask_due',
] as const;

export const QMS_CORE_CONSTRAINT_NAMES = [
  ...inspectionConstraintNames,
  'chk_qms_ncr_stage',
  'chk_qms_ncr_status',
  'chk_qms_ncr_qty',
  'fk_qms_mrb_ncr',
  'chk_qms_mrb_dec',
  'fk_qms_capa_ncr',
  'chk_qms_capa_mode',
  'chk_qms_capa_stage',
  'chk_qms_capa_ecn_st',
  'chk_qms_capa_status',
  'fk_qms_scar_ncr',
  'chk_qms_scar_status',
  'chk_qms_scar_rej',
  'chk_qms_scar_lots',
  'chk_qms_tdoc_src',
  'fk_qms_ttask_doc',
  'chk_qms_ttask_st',
] as const;

export const qmsNcrCollection: CollectionOptions = {
  name: 'qms_ncr',
  title: '不合格品处置单 (NCR)',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_qms_ncr_code', fields: ['ncr_code'], unique: true },
    { name: 'idx_qms_ncr_status', fields: ['status', 'created_at'] },
    { name: 'idx_qms_ncr_part', fields: ['part_code'] },
    { name: 'idx_qms_ncr_ex_open', fields: ['is_explosion_proof', 'status'] },
    { name: 'idx_qms_ncr_created', fields: ['created_at'] },
  ],
  fields: [
    { type: 'string', name: 'ncr_code', allowNull: false, unique: true },
    { type: 'string', name: 'title', allowNull: false },
    { type: 'string', name: 'source_stage', allowNull: false, defaultValue: 'iqc' },
    { type: 'string', name: 'part_code', allowNull: false },
    { type: 'string', name: 'part_name', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'where_used_summary', allowNull: false, defaultValue: '' },
    { type: 'string', name: 'lot_no', allowNull: false, defaultValue: '' },
    { type: 'integer', name: 'defect_qty', allowNull: false, defaultValue: 1 },
    { type: 'boolean', name: 'plm_ex_locked', allowNull: false, defaultValue: false },
    { type: 'boolean', name: 'is_explosion_proof', allowNull: false, defaultValue: false },
    { type: 'string', name: 'quarantine_location', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'description', allowNull: false, defaultValue: '' },
    { type: 'string', name: 'status', allowNull: false, defaultValue: 'open' },
    { type: 'bigInt', name: 'linked_capa_id', allowNull: true },
    { type: 'string', name: 'linked_capa_code', allowNull: true },
    { type: 'bigInt', name: 'owner_user_id', allowNull: true },
    { type: 'string', name: 'owner_name', allowNull: false, defaultValue: '' },
    { type: 'bigInt', name: 'created_by_user_id', allowNull: true },
    { type: 'text', name: 'void_reason', allowNull: false, defaultValue: '' },
    { type: 'integer', name: 'row_version', allowNull: false, defaultValue: 1 },
    { type: 'date', name: 'created_at', allowNull: false },
    { type: 'date', name: 'updated_at', allowNull: false },
  ],
};

export const qmsMrbReviewsCollection: CollectionOptions = {
  name: 'qms_mrb_reviews',
  title: 'MRB 评审记录',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { name: 'idx_qms_mrb_ncr_at', fields: ['ncr_id', 'reviewed_at'] },
  ],
  fields: [
    { type: 'bigInt', name: 'ncr_id', allowNull: false },
    { type: 'string', name: 'decision', allowNull: false },
    { type: 'boolean', name: 'ex_dual_signed', allowNull: false, defaultValue: false },
    { type: 'text', name: 'dual_sign_reason', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'summary', allowNull: false, defaultValue: '' },
    { type: 'bigInt', name: 'reviewer_user_id', allowNull: true },
    { type: 'string', name: 'reviewer_role_label', allowNull: false, defaultValue: '质量工作台成员' },
    { type: 'string', name: 'reviewer_name', allowNull: false, defaultValue: '' },
    { type: 'date', name: 'reviewed_at', allowNull: false },
    { type: 'date', name: 'created_at', allowNull: false },
  ],
};

export const qmsCapaCollection: CollectionOptions = {
  name: 'qms_capa',
  title: '纠正预防措施 (8D/CAPA)',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_qms_capa_code', fields: ['capa_code'], unique: true },
    { name: 'idx_qms_capa_status', fields: ['status', 'created_at'] },
    { name: 'idx_qms_capa_ecn', fields: ['requires_ecn', 'linked_ecn_status'] },
    { name: 'idx_qms_capa_ncr', fields: ['source_ncr_id'] },
    { name: 'idx_qms_capa_created', fields: ['created_at'] },
  ],
  fields: [
    { type: 'string', name: 'serial_no', allowNull: false, defaultValue: '' },
    { type: 'boolean', name: 'ex_proof', allowNull: false, defaultValue: false },
    { type: 'string', name: 'linked_plm_issue_code', allowNull: true },
    { type: 'string', name: 'capa_code', allowNull: false, unique: true },
    { type: 'string', name: 'title', allowNull: false },
    { type: 'string', name: 'mode', allowNull: false, defaultValue: 'standard_8d' },
    { type: 'integer', name: 'current_stage', allowNull: false, defaultValue: 1 },
    { type: 'bigInt', name: 'source_ncr_id', allowNull: true },
    { type: 'string', name: 'source_ncr_code', allowNull: false, defaultValue: '' },
    { type: 'string', name: 'part_code', allowNull: false, defaultValue: '' },
    { type: 'string', name: 'lot_no', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'occurrence_cause', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'escape_cause', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'permanent_actions', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'effectiveness_note', allowNull: false, defaultValue: '' },
    { type: 'boolean', name: 'requires_ecn', allowNull: false, defaultValue: false },
    { type: 'string', name: 'linked_ecr_no', allowNull: false, defaultValue: '' },
    { type: 'string', name: 'linked_ecn_code', allowNull: false, defaultValue: '' },
    { type: 'string', name: 'linked_ecn_status', allowNull: false, defaultValue: 'none' },
    { type: 'string', name: 'status', allowNull: false, defaultValue: 'open' },
    { type: 'bigInt', name: 'owner_user_id', allowNull: true },
    { type: 'string', name: 'owner_name', allowNull: false, defaultValue: '' },
    { type: 'integer', name: 'row_version', allowNull: false, defaultValue: 1 },
    { type: 'date', name: 'closed_at', allowNull: true },
    { type: 'date', name: 'created_at', allowNull: false },
    { type: 'date', name: 'updated_at', allowNull: false },
  ],
};

export const qmsScarCollection: CollectionOptions = {
  name: 'qms_scar',
  title: '供应改善单 (SCAR)',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_qms_scar_code', fields: ['scar_code'], unique: true },
    { name: 'idx_qms_scar_status', fields: ['status', 'created_at'] },
    { name: 'idx_qms_scar_due', fields: ['due_at', 'status'] },
    { name: 'idx_qms_scar_ncr', fields: ['source_ncr_id'] },
    { name: 'idx_qms_scar_created', fields: ['created_at'] },
  ],
  fields: [
    { type: 'string', name: 'scar_code', allowNull: false, unique: true },
    { type: 'string', name: 'title', allowNull: false, defaultValue: '' },
    { type: 'string', name: 'supplier_name', allowNull: false },
    { type: 'string', name: 'supplier_code', allowNull: false, defaultValue: '' },
    { type: 'bigInt', name: 'source_ncr_id', allowNull: true },
    { type: 'string', name: 'source_ncr_code', allowNull: false, defaultValue: '' },
    { type: 'string', name: 'part_code', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'problem_description', allowNull: false, defaultValue: '' },
    { type: 'date', name: 'due_at', allowNull: true },
    { type: 'string', name: 'status', allowNull: false, defaultValue: 'draft' },
    { type: 'text', name: 'containment_action', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'root_cause', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'corrective_action', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'preventive_action', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'sqe_review_note', allowNull: false, defaultValue: '' },
    { type: 'integer', name: 'reject_count', allowNull: false, defaultValue: 0 },
    { type: 'integer', name: 'consecutive_pass_lots', allowNull: false, defaultValue: 0 },
    { type: 'text', name: 'recorded_lots_json', allowNull: false, defaultValue: '[]' },
    { type: 'string', name: 'reply_token_hash', allowNull: true },
    { type: 'date', name: 'token_expires_at', allowNull: true },
    { type: 'text', name: 'cancel_reason', allowNull: false, defaultValue: '' },
    { type: 'bigInt', name: 'created_by_user_id', allowNull: true },
    { type: 'string', name: 'created_by_name', allowNull: false, defaultValue: '' },
    { type: 'bigInt', name: 'owner_user_id', allowNull: true },
    { type: 'string', name: 'owner_name', allowNull: false, defaultValue: '' },
    { type: 'integer', name: 'row_version', allowNull: false, defaultValue: 1 },
    { type: 'date', name: 'issued_at', allowNull: true },
    { type: 'date', name: 'replied_at', allowNull: true },
    { type: 'date', name: 'closed_at', allowNull: true },
    { type: 'date', name: 'created_at', allowNull: false },
    { type: 'date', name: 'updated_at', allowNull: false },
  ],
};

export const qmsTrainingDocsCollection: CollectionOptions = {
  name: 'qms_training_docs',
  title: '受控培训文档',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_qms_tdoc_code_ver', fields: ['doc_code', 'doc_version'], unique: true },
    { name: 'idx_qms_tdoc_src_at', fields: ['source', 'published_at'] },
    { name: 'idx_qms_tdoc_created', fields: ['created_at'] },
  ],
  fields: [
    { type: 'string', name: 'doc_code', allowNull: false },
    { type: 'string', name: 'doc_name', allowNull: false },
    { type: 'string', name: 'doc_version', allowNull: false },
    { type: 'string', name: 'source', allowNull: false, defaultValue: 'qms_sop' },
    { type: 'date', name: 'effective_at', allowNull: false },
    { type: 'text', name: 'change_summary', allowNull: false, defaultValue: '' },
    { type: 'bigInt', name: 'published_by_user_id', allowNull: true },
    { type: 'string', name: 'published_by_name', allowNull: false, defaultValue: '' },
    { type: 'date', name: 'published_at', allowNull: false },
    { type: 'integer', name: 'row_version', allowNull: false, defaultValue: 1 },
    { type: 'date', name: 'created_at', allowNull: false },
    { type: 'date', name: 'updated_at', allowNull: false },
  ],
};

export const qmsTrainingSubscriptionsCollection: CollectionOptions = {
  name: 'qms_training_subscriptions',
  title: '培训订阅矩阵',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_qms_tsub_pat_grp', fields: ['doc_pattern', 'target_group'], unique: true },
    { name: 'idx_qms_tsub_active', fields: ['is_active', 'updated_at'] },
  ],
  fields: [
    { type: 'string', name: 'doc_pattern', allowNull: false },
    { type: 'string', name: 'target_group', allowNull: false },
    { type: 'text', name: 'assignee_user_ids_json', allowNull: false, defaultValue: '[]' },
    { type: 'boolean', name: 'is_active', allowNull: false, defaultValue: true },
    { type: 'bigInt', name: 'updated_by_user_id', allowNull: true },
    { type: 'string', name: 'updated_by_name', allowNull: false, defaultValue: '' },
    { type: 'integer', name: 'row_version', allowNull: false, defaultValue: 1 },
    { type: 'date', name: 'created_at', allowNull: false },
    { type: 'date', name: 'updated_at', allowNull: false },
  ],
};

export const qmsTrainingTasksCollection: CollectionOptions = {
  name: 'qms_training_tasks',
  title: '培训签收任务',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_qms_ttask_doc_usr', fields: ['doc_id', 'assignee_user_id'], unique: true },
    { name: 'idx_qms_ttask_usr_st', fields: ['assignee_user_id', 'status'] },
    { name: 'idx_qms_ttask_doc_st', fields: ['doc_id', 'status'] },
    { name: 'idx_qms_ttask_due', fields: ['due_at', 'status'] },
  ],
  fields: [
    { type: 'bigInt', name: 'doc_id', allowNull: false },
    { type: 'string', name: 'doc_code', allowNull: false },
    { type: 'string', name: 'doc_name', allowNull: false, defaultValue: '' },
    { type: 'string', name: 'doc_version', allowNull: false },
    { type: 'string', name: 'assignee_user_id', allowNull: false },
    { type: 'string', name: 'status', allowNull: false, defaultValue: 'pending' },
    { type: 'date', name: 'due_at', allowNull: true },
    { type: 'date', name: 'signed_at', allowNull: true },
    { type: 'bigInt', name: 'signed_by_user_id', allowNull: true },
    { type: 'string', name: 'signed_by_name', allowNull: false, defaultValue: '' },
    { type: 'text', name: 'ack_note', allowNull: false, defaultValue: '' },
    { type: 'integer', name: 'row_version', allowNull: false, defaultValue: 1 },
    { type: 'date', name: 'created_at', allowNull: false },
    { type: 'date', name: 'updated_at', allowNull: false },
  ],
};

export const qmsPlmSyncCursorsCollection: CollectionOptions = {
  name: 'qms_plm_sync_cursors',
  title: 'PLM 图档同步游标',
  createdAt: false,
  updatedAt: false,
  indexes: [{ name: 'uq_qms_plm_cursor_key', fields: ['cursor_key'], unique: true }],
  fields: [
    { type: 'string', name: 'cursor_key', allowNull: false },
    { type: 'text', name: 'last_cursor', allowNull: true },
    { type: 'date', name: 'synced_at', allowNull: true },
    { type: 'integer', name: 'row_version', allowNull: false, defaultValue: 1 },
  ],
};

export const QMS_CORE_COLLECTIONS: readonly CollectionOptions[] = [
  qmsNcrCollection,
  qmsMrbReviewsCollection,
  qmsCapaCollection,
  qmsScarCollection,
  qmsTrainingDocsCollection,
  qmsTrainingSubscriptionsCollection,
  qmsTrainingTasksCollection,
  qmsPlmSyncCursorsCollection,
  ...inspectionCollections,
];

const ncrStageSql = QMS_NCR_SOURCE_STAGES.map((v) => `'${v}'`).join(', ');
const ncrStatusSql = QMS_NCR_STATUSES.map((v) => `'${v}'`).join(', ');
const mrbDecisionSql = QMS_MRB_DECISIONS.map((v) => `'${v}'`).join(', ');
const capaModeSql = QMS_CAPA_MODES.map((v) => `'${v}'`).join(', ');
const capaStatusSql = QMS_CAPA_STATUSES.map((v) => `'${v}'`).join(', ');
const ecnStatusSql = QMS_ECN_STATUSES.map((v) => `'${v}'`).join(', ');
const scarStatusSql = QMS_SCAR_STATUSES.map((v) => `'${v}'`).join(', ');
const trainingSourceSql = QMS_TRAINING_DOC_SOURCES.map((v) => `'${v}'`).join(', ');
const trainingTaskStatusSql = QMS_TRAINING_TASK_STATUSES.map((v) => `'${v}'`).join(', ');

/**
 * 100% idempotent PostgreSQL DDL for `qms_ncr`, `qms_mrb_reviews`, and `qms_capa`.
 * Every index and constraint identifier is strictly <= 55 bytes.
 */
export const QMS_CORE_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "qms_ncr" (
  "id" BIGSERIAL PRIMARY KEY,
  "ncr_code" VARCHAR(64) NOT NULL,
  "title" VARCHAR(200) NOT NULL,
  "source_stage" VARCHAR(16) NOT NULL DEFAULT 'iqc'
    CONSTRAINT "chk_qms_ncr_stage"
    CHECK ("source_stage" IN (${ncrStageSql})),
  "part_code" VARCHAR(100) NOT NULL,
  "part_name" VARCHAR(200) NOT NULL DEFAULT '',
  "where_used_summary" TEXT NOT NULL DEFAULT '',
  "lot_no" VARCHAR(100) NOT NULL DEFAULT '',
  "defect_qty" INTEGER NOT NULL DEFAULT 1
    CONSTRAINT "chk_qms_ncr_qty"
    CHECK ("defect_qty" >= 1),
  "is_explosion_proof" BOOLEAN NOT NULL DEFAULT FALSE,
  "quarantine_location" VARCHAR(160) NOT NULL DEFAULT '',
  "description" TEXT NOT NULL DEFAULT '',
  "status" VARCHAR(24) NOT NULL DEFAULT 'open'
    CONSTRAINT "chk_qms_ncr_status"
    CHECK ("status" IN (${ncrStatusSql})),
  "linked_capa_id" BIGINT,
  "linked_capa_code" VARCHAR(64),
  "owner_user_id" BIGINT,
  "owner_name" VARCHAR(120) NOT NULL DEFAULT '',
  "created_by_user_id" BIGINT,
  "void_reason" TEXT NOT NULL DEFAULT '',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "qms_ncr" ADD COLUMN IF NOT EXISTS "plm_ex_locked" BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE "qms_ncr" ADD COLUMN IF NOT EXISTS "row_version" INTEGER NOT NULL DEFAULT 1`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_qms_ncr_code" ON "qms_ncr" ("ncr_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_ncr_status" ON "qms_ncr" ("status", "created_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_ncr_part" ON "qms_ncr" ("part_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_ncr_ex_open" ON "qms_ncr" ("is_explosion_proof", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_ncr_created" ON "qms_ncr" ("created_at")`,

  `CREATE TABLE IF NOT EXISTS "qms_mrb_reviews" (
  "id" BIGSERIAL PRIMARY KEY,
  "ncr_id" BIGINT NOT NULL
    CONSTRAINT "fk_qms_mrb_ncr"
    REFERENCES "qms_ncr" ("id") ON DELETE RESTRICT,
  "decision" VARCHAR(24) NOT NULL
    CONSTRAINT "chk_qms_mrb_dec"
    CHECK ("decision" IN (${mrbDecisionSql})),
  "ex_dual_signed" BOOLEAN NOT NULL DEFAULT FALSE,
  "dual_sign_reason" TEXT NOT NULL DEFAULT '',
  "summary" TEXT NOT NULL DEFAULT '',
  "reviewer_user_id" BIGINT,
  "reviewer_role_label" VARCHAR(120) NOT NULL DEFAULT '质量工作台成员',
  "reviewer_name" VARCHAR(120) NOT NULL DEFAULT '',
  "reviewed_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_mrb_ncr_at" ON "qms_mrb_reviews" ("ncr_id", "reviewed_at")`,

  `CREATE TABLE IF NOT EXISTS "qms_capa" (
  "id" BIGSERIAL PRIMARY KEY,
  "capa_code" VARCHAR(64) NOT NULL,
  "title" VARCHAR(200) NOT NULL,
  "mode" VARCHAR(24) NOT NULL DEFAULT 'standard_8d'
    CONSTRAINT "chk_qms_capa_mode"
    CHECK ("mode" IN (${capaModeSql})),
  "current_stage" INTEGER NOT NULL DEFAULT 1
    CONSTRAINT "chk_qms_capa_stage"
    CHECK ("current_stage" >= 1 AND "current_stage" <= 8),
  "source_ncr_id" BIGINT
    CONSTRAINT "fk_qms_capa_ncr"
    REFERENCES "qms_ncr" ("id") ON DELETE SET NULL,
  "source_ncr_code" VARCHAR(64) NOT NULL DEFAULT '',
  "part_code" VARCHAR(100) NOT NULL DEFAULT '',
  "lot_no" VARCHAR(100) NOT NULL DEFAULT '',
  "occurrence_cause" TEXT NOT NULL DEFAULT '',
  "escape_cause" TEXT NOT NULL DEFAULT '',
  "permanent_actions" TEXT NOT NULL DEFAULT '',
  "effectiveness_note" TEXT NOT NULL DEFAULT '',
  "requires_ecn" BOOLEAN NOT NULL DEFAULT FALSE,
  "linked_ecn_code" VARCHAR(80) NOT NULL DEFAULT '',
  "linked_ecn_status" VARCHAR(24) NOT NULL DEFAULT 'none'
    CONSTRAINT "chk_qms_capa_ecn_st"
    CHECK ("linked_ecn_status" IN (${ecnStatusSql})),
  "status" VARCHAR(24) NOT NULL DEFAULT 'open'
    CONSTRAINT "chk_qms_capa_status"
    CHECK ("status" IN (${capaStatusSql})),
  "owner_user_id" BIGINT,
  "owner_name" VARCHAR(120) NOT NULL DEFAULT '',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "closed_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "qms_capa" ADD COLUMN IF NOT EXISTS "linked_ecr_no" VARCHAR(100) NOT NULL DEFAULT ''`,
  `ALTER TABLE "qms_capa" ADD COLUMN IF NOT EXISTS "row_version" INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE qms_capa ADD COLUMN IF NOT EXISTS serial_no VARCHAR(100) NOT NULL DEFAULT ''`,
  `ALTER TABLE qms_capa ADD COLUMN IF NOT EXISTS ex_proof BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE qms_capa ADD COLUMN IF NOT EXISTS linked_plm_issue_code VARCHAR(80)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_qms_capa_plm_issue" ON qms_capa (linked_plm_issue_code)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_qms_capa_code" ON "qms_capa" ("capa_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_capa_status" ON "qms_capa" ("status", "created_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_capa_ecn" ON "qms_capa" ("requires_ecn", "linked_ecn_status")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_capa_ncr" ON "qms_capa" ("source_ncr_id")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_qms_capa_src_ncr" ON "qms_capa" ("source_ncr_id") WHERE "source_ncr_id" IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_capa_created" ON "qms_capa" ("created_at")`,

  `CREATE TABLE IF NOT EXISTS "qms_scar" (
  "id" BIGSERIAL PRIMARY KEY,
  "scar_code" VARCHAR(64) NOT NULL,
  "title" VARCHAR(200) NOT NULL DEFAULT '',
  "supplier_name" VARCHAR(160) NOT NULL,
  "supplier_code" VARCHAR(80) NOT NULL DEFAULT '',
  "source_ncr_id" BIGINT
    CONSTRAINT "fk_qms_scar_ncr"
    REFERENCES "qms_ncr" ("id") ON DELETE SET NULL,
  "source_ncr_code" VARCHAR(64) NOT NULL DEFAULT '',
  "part_code" VARCHAR(100) NOT NULL DEFAULT '',
  "problem_description" TEXT NOT NULL DEFAULT '',
  "due_at" TIMESTAMPTZ,
  "status" VARCHAR(24) NOT NULL DEFAULT 'draft'
    CONSTRAINT "chk_qms_scar_status"
    CHECK ("status" IN (${scarStatusSql})),
  "containment_action" TEXT NOT NULL DEFAULT '',
  "root_cause" TEXT NOT NULL DEFAULT '',
  "corrective_action" TEXT NOT NULL DEFAULT '',
  "preventive_action" TEXT NOT NULL DEFAULT '',
  "sqe_review_note" TEXT NOT NULL DEFAULT '',
  "reject_count" INTEGER NOT NULL DEFAULT 0
    CONSTRAINT "chk_qms_scar_rej"
    CHECK ("reject_count" >= 0),
  "consecutive_pass_lots" INTEGER NOT NULL DEFAULT 0
    CONSTRAINT "chk_qms_scar_lots"
    CHECK ("consecutive_pass_lots" >= 0),
  "recorded_lots_json" TEXT NOT NULL DEFAULT '[]',
  "reply_token_hash" VARCHAR(128),
  "token_expires_at" TIMESTAMPTZ,
  "cancel_reason" TEXT NOT NULL DEFAULT '',
  "created_by_user_id" BIGINT,
  "created_by_name" VARCHAR(120) NOT NULL DEFAULT '',
  "owner_user_id" BIGINT,
  "owner_name" VARCHAR(120) NOT NULL DEFAULT '',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "issued_at" TIMESTAMPTZ,
  "replied_at" TIMESTAMPTZ,
  "closed_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "qms_scar" ADD COLUMN IF NOT EXISTS "row_version" INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE "qms_scar" ADD COLUMN IF NOT EXISTS "recorded_lots_json" TEXT NOT NULL DEFAULT '[]'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_qms_scar_code" ON "qms_scar" ("scar_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_scar_status" ON "qms_scar" ("status", "created_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_scar_due" ON "qms_scar" ("due_at", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_scar_ncr" ON "qms_scar" ("source_ncr_id")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_qms_scar_active_ncr" ON "qms_scar" ("source_ncr_id") WHERE "source_ncr_id" IS NOT NULL AND "status" <> 'cancelled'`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_scar_created" ON "qms_scar" ("created_at")`,

  `CREATE TABLE IF NOT EXISTS "qms_plm_sync_cursors" (
  "id" BIGSERIAL PRIMARY KEY,
  "cursor_key" VARCHAR(64) NOT NULL,
  "last_cursor" TEXT,
  "synced_at" TIMESTAMPTZ,
  "row_version" INTEGER NOT NULL DEFAULT 1
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_qms_plm_cursor_key" ON "qms_plm_sync_cursors" ("cursor_key")`,
  `CREATE TABLE IF NOT EXISTS "qms_training_docs" (
  "id" BIGSERIAL PRIMARY KEY,
  "doc_code" VARCHAR(80) NOT NULL,
  "doc_name" VARCHAR(200) NOT NULL,
  "doc_version" VARCHAR(40) NOT NULL,
  "source" VARCHAR(24) NOT NULL DEFAULT 'qms_sop'
    CONSTRAINT "chk_qms_tdoc_src"
    CHECK ("source" IN (${trainingSourceSql})),
  "effective_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "change_summary" TEXT NOT NULL DEFAULT '',
  "published_by_user_id" BIGINT,
  "published_by_name" VARCHAR(120) NOT NULL DEFAULT '',
  "published_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "qms_training_docs" ADD COLUMN IF NOT EXISTS "row_version" INTEGER NOT NULL DEFAULT 1`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_qms_tdoc_code_ver" ON "qms_training_docs" ("doc_code", "doc_version")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_tdoc_src_at" ON "qms_training_docs" ("source", "published_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_tdoc_created" ON "qms_training_docs" ("created_at")`,

  `CREATE TABLE IF NOT EXISTS "qms_training_subscriptions" (
  "id" BIGSERIAL PRIMARY KEY,
  "doc_pattern" VARCHAR(120) NOT NULL,
  "target_group" VARCHAR(120) NOT NULL,
  "assignee_user_ids_json" TEXT NOT NULL DEFAULT '[]',
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "updated_by_user_id" BIGINT,
  "updated_by_name" VARCHAR(120) NOT NULL DEFAULT '',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "qms_training_subscriptions" ADD COLUMN IF NOT EXISTS "row_version" INTEGER NOT NULL DEFAULT 1`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_qms_tsub_pat_grp" ON "qms_training_subscriptions" ("doc_pattern", "target_group")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_tsub_active" ON "qms_training_subscriptions" ("is_active", "updated_at")`,

  `CREATE TABLE IF NOT EXISTS "qms_training_tasks" (
  "id" BIGSERIAL PRIMARY KEY,
  "doc_id" BIGINT NOT NULL
    CONSTRAINT "fk_qms_ttask_doc"
    REFERENCES "qms_training_docs" ("id") ON DELETE RESTRICT,
  "doc_code" VARCHAR(80) NOT NULL,
  "doc_name" VARCHAR(200) NOT NULL DEFAULT '',
  "doc_version" VARCHAR(40) NOT NULL,
  "assignee_user_id" VARCHAR(64) NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'pending'
    CONSTRAINT "chk_qms_ttask_st"
    CHECK ("status" IN (${trainingTaskStatusSql})),
  "due_at" TIMESTAMPTZ,
  "signed_at" TIMESTAMPTZ,
  "signed_by_user_id" BIGINT,
  "signed_by_name" VARCHAR(120) NOT NULL DEFAULT '',
  "ack_note" TEXT NOT NULL DEFAULT '',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "qms_training_tasks" ADD COLUMN IF NOT EXISTS "row_version" INTEGER NOT NULL DEFAULT 1`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_qms_ttask_doc_usr" ON "qms_training_tasks" ("doc_id", "assignee_user_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_ttask_usr_st" ON "qms_training_tasks" ("assignee_user_id", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_ttask_doc_st" ON "qms_training_tasks" ("doc_id", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_qms_ttask_due" ON "qms_training_tasks" ("due_at", "status")`,
  ...inspectionDdl,
];

export function buildQmsCoreDdlStatements(): string[] {
  return [...QMS_CORE_DDL_STATEMENTS];
}
