import type { Database } from '@nocobase/database';

// Deliberately SQL-only. Registering collections would also create generic resources.
export const PRE_RESEARCH_TABLES = {
  topic: 'rd_pre_research_topics',
  document: 'rd_pre_research_documents',
  review: 'rd_pre_research_reviews',
  patent: 'rd_pre_research_patents',
} as const;

const timestamps = 'created_at TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT NOW()';
const topicLink = 'topic_key TEXT NOT NULL REFERENCES rd_pre_research_topics(topic_key)';

export const PRE_RESEARCH_DDL = [
  `CREATE TABLE IF NOT EXISTS rd_pre_research_topics (
    id BIGSERIAL PRIMARY KEY, topic_key TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
    domain TEXT, trl_stage TEXT, status_badge TEXT, summary TEXT,
    stage_steps_json JSONB, metrics_json JSONB, blind_review_summary TEXT, patent_summary TEXT,
    core_file_count INTEGER NOT NULL DEFAULT 0, core_total_bytes BIGINT NOT NULL DEFAULT 0,
    html_count INTEGER NOT NULL DEFAULT 0, source_ref TEXT, last_synced_at TIMESTAMPTZ, ${timestamps}
  )`,
  `CREATE TABLE IF NOT EXISTS rd_pre_research_documents (
    id BIGSERIAL PRIMARY KEY, doc_key TEXT NOT NULL UNIQUE, ${topicLink},
    category TEXT, title TEXT NOT NULL, file_name TEXT NOT NULL, file_format TEXT,
    file_size_bytes BIGINT, sha256 TEXT, storage_rel_path TEXT, summary TEXT, preview_markdown TEXT,
    is_inline_html BOOLEAN NOT NULL DEFAULT FALSE, version_tag TEXT, status TEXT,
    source_updated_at TIMESTAMPTZ, ${timestamps}
  )`,
  `CREATE TABLE IF NOT EXISTS rd_pre_research_reviews (
    id BIGSERIAL PRIMARY KEY, review_key TEXT NOT NULL UNIQUE, ${topicLink},
    review_title TEXT NOT NULL, seat_summary TEXT, blocked_p0_count INTEGER NOT NULL DEFAULT 0,
    cleared_status TEXT, key_conclusions TEXT, linked_doc_key TEXT, ${timestamps}
  )`,
  `CREATE TABLE IF NOT EXISTS rd_pre_research_patents (
    id BIGSERIAL PRIMARY KEY, patent_key TEXT NOT NULL UNIQUE, ${topicLink},
    code TEXT, title TEXT NOT NULL, fto_summary TEXT, filing_window TEXT, status TEXT,
    linked_doc_key TEXT, ${timestamps}
  )`,
  ...['documents', 'reviews', 'patents'].map(table =>
    `CREATE INDEX IF NOT EXISTS idx_rd_pre_research_${table}_topic ON rd_pre_research_${table}(topic_key)`),
];

export async function ensurePreResearchTables(db: Database) {
  for (const sql of PRE_RESEARCH_DDL) await db.sequelize.query(sql);
}
