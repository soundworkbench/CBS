import { quote, relation } from '../src/server/collections';
import type { Table } from '../src/server/collections';

const custom = {
  planning_lines: {
    omit: ['mcp_index', 'mcp_plan'],
    sql: `SELECT l.line_id, l.record_id, l.product_line_id, l.name, l.aliases, l.covered_product_line_ids,
       l.status, l.position, l.is_active, v.body AS line_values,
       coalesce((SELECT jsonb_agg(to_jsonb(s) || jsonb_build_object('record', to_jsonb(r)) ORDER BY s.position)
         FROM planning.planning_line_sources s LEFT JOIN planning.plan_records r ON r.record_id = s.source_record_id
         WHERE s.line_id = l.line_id), '[]'::jsonb) AS source_records
       FROM planning.planning_lines l LEFT JOIN planning.planning_line_values v USING (line_id)`,
  },
  plan_working_versions: {
    omit: ['workflow_execution_id'],
    sql: `SELECT 'draft'::text AS kind, id AS legacy_id, NULL::text AS record_id, product_line_id,
        union_id, credential_id, NULL::text AS stage, status, resolution_note, body, submitted_at AS created_at
      FROM planning.plan_drafts
      UNION ALL
      SELECT 'snapshot', id, record_id, NULL, NULL, NULL, stage, NULL, NULL, body, created_at
      FROM planning.plan_snapshots`,
  },
  plan_assets: {
    omit: ['attachment_id', 'projection'],
    sql: `SELECT 'document'::text AS kind, doc_key AS legacy_key, title, markdown, updated_by, updated_at,
        NULL::timestamptz AS created_at, NULL::text AS uploaded_by, NULL::text AS table_key,
        NULL::text AS template_scope, NULL::text AS product_line_id, NULL::text AS unit_id,
        NULL::text AS content_type, NULL::integer AS size_bytes, NULL::text AS sha256, NULL::text AS status,
        NULL::text AS processing_note, NULL::text AS transfer_status, NULL::text AS upload_request_id
      FROM planning.plan_documents
      UNION ALL
      SELECT 'attachment', id::text, filename, NULL, NULL, coalesce(processed_at, created_at), created_at,
        union_id, table_key, template_scope, product_line_id, unit_id, content_type,
        octet_length(original_file), encode(sha256(original_file), 'hex'), status,
        processing_note, transfer_status, upload_request_id::text
      FROM planning.plan_uploads`,
  },
  plan_architecture_versions: { omit: ['baseline'] },
  plan_catalog_versions: { omit: ['baseline'] },
} satisfies Partial<Record<Table['name'], { omit: string[]; sql?: string }>>;

export function sourceTable(table: Table) {
  const override: { omit: string[]; sql?: string } | undefined = custom[table.name as keyof typeof custom];
  const columns = Object.keys(table.columns).filter((name) => !override?.omit.includes(name));
  const sql = override?.sql ?? `SELECT ${columns.map(quote).join(', ')} FROM ${relation(table.name)}`;
  return { columns, sql };
}
