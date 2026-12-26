import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

// Private state only. Project and work item fields remain in their native collections.
export const STANDUP_DDL_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS rd_standup_line_settings (
    line_code VARCHAR(64) PRIMARY KEY,
    week_start VARCHAR(10),
    focus_items_json JSONB NOT NULL DEFAULT '[]'::jsonb
      CHECK (jsonb_typeof(focus_items_json) = 'array' AND jsonb_array_length(focus_items_json) <= 3
        AND NOT jsonb_path_exists(focus_items_json, '$[*] ? (@.type() != "string" || @ like_regex ".{81}" flag "s")')),
    pinned_project_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    excluded_project_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_by_user_id VARCHAR(64),
    updated_by_name VARCHAR(120),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    lock_version INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS rd_standup_item_marks (
    id BIGSERIAL PRIMARY KEY,
    entity_type VARCHAR(24) NOT NULL CHECK (entity_type IN ('task','issue','risk','requirement','review')),
    entity_id VARCHAR(80) NOT NULL,
    project_id VARCHAR(80) NOT NULL,
    is_must_talk BOOLEAN NOT NULL DEFAULT FALSE,
    passed_day VARCHAR(10),
    updated_by_user_id VARCHAR(64),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  'CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_standup_mark_entity ON rd_standup_item_marks(entity_type, entity_id)',
  'CREATE INDEX IF NOT EXISTS idx_rd_standup_mark_proj ON rd_standup_item_marks(project_id)',
  'CREATE INDEX IF NOT EXISTS idx_rd_standup_mark_must ON rd_standup_item_marks(is_must_talk) WHERE is_must_talk = TRUE',
] as const;

export async function ensureStandupSchema(db: Database) {
  if (!isPostgresDb(db)) return;
  for (const sql of STANDUP_DDL_STATEMENTS) await db.sequelize.query(sql);
}
