import { defineCollection, type CollectionFieldOptions, type Database } from '@nocobase/database';

export const REQUESTS = 'rd_plan_change_requests';

function field(name: string, title: string, type = 'string', allowNull = false): CollectionFieldOptions {
  const widget = type === 'date' ? 'datetime' : type === 'boolean' ? 'checkbox' :
    type === 'jsonb' ? 'json' : type === 'string' ? 'input' : type === 'text' ? 'textarea' : 'integer';
  return { name, type, allowNull, interface: widget, uiSchema: { title } };
}

export const planChangeCollection = defineCollection({
  name: REQUESTS, title: '项目计划变更申请', createdAt: false, updatedAt: false,
  fields: [
    { ...field('request_no', '申请单号'), unique: true }, field('project_id', '项目编号'),
    field('project_grade', '项目级别'), field('status', '申请状态'),
    field('is_post_dev_review', '研发评审后', 'boolean'), field('is_special_approval', '特批', 'boolean'),
    field('reason', '变更原因', 'text'), field('versions_json', '排期版本', 'jsonb'),
    field('impact_json', '影响评估', 'jsonb'), field('checklist_json', '检查清单', 'jsonb'),
    field('approval_steps_json', '审批记录', 'jsonb'), field('rule_version', '规则版本', 'integer'),
    field('rule_snapshot_json', '规则快照', 'jsonb'), field('base_project_lock_version', '项目版本', 'integer'),
    field('applicant_user_id', '申请人标识'), field('submitted_at', '提交时间', 'date', true),
    field('decided_at', '结案时间', 'date', true), field('last_reminded_at', '上次催办', 'date', true),
    { ...field('lock_version', '锁版本', 'integer'), defaultValue: 1 },
    field('created_at', '创建时间', 'date'), field('updated_at', '更新时间', 'date'),
  ],
});

export const planChangeDDL = [
  `CREATE TABLE IF NOT EXISTS "rd_plan_change_requests" (
    id BIGSERIAL PRIMARY KEY, request_no VARCHAR(64) NOT NULL UNIQUE, project_id VARCHAR(120) NOT NULL,
    project_grade VARCHAR(32) NOT NULL, status VARCHAR(16) NOT NULL DEFAULT 'draft'
      CHECK (status IN ('draft','pending','approved','rejected','withdrawn')),
    is_post_dev_review BOOLEAN NOT NULL DEFAULT FALSE, is_special_approval BOOLEAN NOT NULL DEFAULT FALSE,
    reason TEXT NOT NULL, versions_json JSONB NOT NULL, impact_json JSONB NOT NULL,
    checklist_json JSONB NOT NULL, approval_steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    rule_version INTEGER NOT NULL, rule_snapshot_json JSONB NOT NULL, base_project_lock_version INTEGER NOT NULL,
    applicant_user_id VARCHAR(64) NOT NULL, submitted_at TIMESTAMPTZ, decided_at TIMESTAMPTZ,
    last_reminded_at TIMESTAMPTZ, lock_version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  'CREATE INDEX IF NOT EXISTS idx_rd_plan_change_project ON rd_plan_change_requests (project_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plan_change_submitted ON rd_plan_change_requests (status, submitted_at)',
  "CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_plan_change_pending ON rd_plan_change_requests (project_id) WHERE status='pending'",
  'ALTER TABLE rd_plan_change_requests ALTER COLUMN created_at SET DEFAULT NOW(), ALTER COLUMN updated_at SET DEFAULT NOW()',
];

export async function ensurePlanChangeTables(db: Database) {
  for (const sql of planChangeDDL) await db.sequelize.query(sql);
}
