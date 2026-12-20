import type { Database } from '@nocobase/database';
import { z } from 'zod/v4';
import { PRE_RESEARCH_TABLES } from '../db/ddl';
import { McpServiceError } from '../mcp/types';
import { runPgSelect } from '../sap-plm-service';
import { storeFile, validatePath } from './storage';

export type Kind = keyof typeof PRE_RESEARCH_TABLES;
const keys = { topic: 'topic_key', document: 'doc_key', review: 'review_key', patent: 'patent_key' };
export const key = z.string().trim().min(1).max(128).regex(/^[\p{L}\p{N}_.:-]+$/u);
const title = z.string().trim().min(1).max(512);
const short = z.string().max(512).optional();
const text = z.string().max(100000).optional();
const count = z.int().nonnegative().max(2147483647).optional();
const date = z.iso.datetime({ offset: true }).optional();
const common = { topic_key: key, expected_updated_at: date };
const link = { ...common, linked_doc_key: key.optional() };

export const records = {
  topic: z.strictObject({
    ...common, title, domain: short, trl_stage: short, status_badge: short, summary: text,
    stage_steps_json: z.array(z.json()).optional(), metrics_json: z.json().optional(),
    blind_review_summary: text, patent_summary: text, core_file_count: count,
    core_total_bytes: z.int().nonnegative().optional(), html_count: count, source_ref: short, last_synced_at: date,
  }),
  document: z.strictObject({
    ...common, doc_key: key, title, category: short, file_name: title.regex(/^[^/\\\x00-\x1f\x7f]+$/),
    file_format: short, file_size_bytes: z.int().nonnegative().optional(),
    sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(), storage_rel_path: title.optional(),
    summary: text, preview_markdown: z.string().max(1000000).optional(),
    is_inline_html: z.boolean().optional(), version_tag: short, status: short, source_updated_at: date,
    base64: z.string().max(32 * 1024 * 1024).optional(),
  }),
  review: z.strictObject({
    ...link, review_key: key, review_title: title, seat_summary: text,
    blocked_p0_count: count, cleared_status: short, key_conclusions: text,
  }),
  patent: z.strictObject({
    ...link, patent_key: key, title, code: short, fto_summary: text, filing_window: short, status: short,
  }),
};

export function invalid(): never {
  throw new McpServiceError('INVALID_INPUT', 400, '预研参数无效');
}

export function projectDocument({ storage_rel_path, ...document }: Record<string, any>) {
  return document;
}

export async function upsertRecord(db: Database, kind: Kind, input: unknown, tx: unknown) {
  const parsed = records[kind].safeParse(input);
  if (!parsed.success) invalid();
  const row: Record<string, any> = { ...parsed.data };
  const table = PRE_RESEARCH_TABLES[kind];
  const column = keys[kind];
  const [before] = await runPgSelect(db, `SELECT * FROM ${table} WHERE ${column} = $1`, [row[column]], tx);
  const conflict = () => new McpServiceError('VERSION_CONFLICT', 409, '记录已变化，请刷新');
  if (row.expected_updated_at && (!before || Date.parse(row.expected_updated_at) !== new Date(before.updated_at).getTime())) {
    throw conflict();
  }
  delete row.expected_updated_at;
  if (kind !== 'topic') {
    const topics = await runPgSelect(db, 'SELECT id FROM rd_pre_research_topics WHERE topic_key = $1', [row.topic_key], tx);
    if (!topics.length || (before && before.topic_key !== row.topic_key)) invalid();
  }
  if (row.linked_doc_key) {
    const docs = await runPgSelect(db, 'SELECT id FROM rd_pre_research_documents WHERE topic_key=$1 AND doc_key=$2',
      [row.topic_key, row.linked_doc_key], tx);
    if (!docs.length) invalid();
  }
  if (kind === 'document') {
    if (row.storage_rel_path) validatePath(row.storage_rel_path);
    if (row.base64 !== undefined) {
      Object.assign(row, await storeFile(row.base64, row.storage_rel_path, row.sha256, before));
      delete row.base64;
    } else if (row.storage_rel_path && !row.sha256) invalid();
  }
  // Only strict schema field names enter SQL. Bind all values, including JSON arrays.
  const fields = Object.keys(row);
  const bind = fields.map(field => field.endsWith('_json') ? JSON.stringify(row[field]) : row[field]);
  const values = fields.map((_, index) => '$' + (index + 1));
  let sql: string;
  if (before) {
    const assignments = fields.map((field, i) => `"${field}"=${values[i]}`);
    sql = `UPDATE ${table} SET ${assignments.join(',')},
      updated_at=GREATEST(NOW(), updated_at + INTERVAL '1 millisecond')
      WHERE id=$${bind.push(before.id)} AND updated_at=$${bind.push(before.updated_at)} RETURNING *`;
  } else {
    sql = `INSERT INTO ${table} (${fields.join(',')}) VALUES (${values.join(',')})
      ON CONFLICT (${column}) DO NOTHING RETURNING *`;
  }
  const [saved] = await runPgSelect(db, sql, bind, tx);
  if (!saved) throw conflict();
  return { data: kind === 'document' ? projectDocument(saved) : saved, targetId: String(saved.id) };
}
