import type { Database } from '@nocobase/database';
import type { PlmPart } from '../../shared/plm';
import { runPgSelect } from '../sap-plm-service';
import { fail } from '../plm-media/common';

export const approvedSearch = `EXISTS (SELECT 1 FROM rd_plm_part_specs s WHERE s.sap_code=rd_plm_parts.sap_code
  AND s.superseded_at IS NULL AND s.cleansing_status='approved' AND s.spec_normalized ILIKE `;

export function statusClause(status: string) {
  const active = 'SELECT 1 FROM rd_plm_part_specs s WHERE s.sap_code=rd_plm_parts.sap_code AND s.superseded_at IS NULL';
  const review = `EXISTS (${active} AND s.cleansing_status IN ('pending_review','external_draft','conflict'))`;
  if (status === 'review') return review;
  if (status === 'approved') return `NOT ${review} AND EXISTS (${active} AND s.cleansing_status='approved')`;
  if (status === 'pending') return `NOT EXISTS (${active} AND s.cleansing_status<>'pending')`;
  if (status === 'external_draft') return `EXISTS (${active} AND s.cleansing_status='external_draft')`;
  if (status === 'pending_review') return `EXISTS (${active} AND s.cleansing_status='pending_review')`;
  if (status === 'conflict') return `EXISTS (${active} AND s.cleansing_status='conflict')`;
  return fail(400,'INVALID_STATUS','清洗状态无效');
}

// Page-sized projection. No source paths, provider URLs or draft contents in shared list caches.
export async function projectPage(db: Database, parts: PlmPart[]) {
  if (!parts.length) return;
  const rows = await runPgSelect(db, `SELECT p.sap_code,a.spec_normalized,d.cleansing_status,
    d.id AS draft_id,d.lock_version,d.cleansing_confidence,
    d.spec_normalized AS draft_spec_normalized,d.cleansing_source AS draft_source,
    COALESCE(jsonb_array_length(d.conflicts_json), 0)::int AS draft_conflicts_count,
    (SELECT i.id || '-' || i.lock_version FROM rd_plm_part_images i
      WHERE i.sap_code=p.sap_code AND i.deleted_at IS NULL ORDER BY i.is_primary DESC,i.sort_order,i.id LIMIT 1) AS image_revision
    FROM rd_plm_parts p LEFT JOIN rd_plm_part_specs a ON a.sap_code=p.sap_code
      AND a.superseded_at IS NULL AND a.cleansing_status='approved'
    LEFT JOIN rd_plm_part_specs d ON d.sap_code=p.sap_code
      AND d.superseded_at IS NULL AND d.cleansing_status<>'approved'
    WHERE p.sap_code=ANY($1::text[])`, [parts.map(p => p.sap)]);
  const byCode = new Map(rows.map(row => [row.sap_code, row]));
  for (const part of parts) {
    const row = byCode.get(part.sap);
    if (!row) continue;
    part.hasImage = !!row.image_revision;
    part.imageRevision = row.image_revision ?? undefined;
    part.specNormalized = row.spec_normalized ?? undefined;
    part.cleansingStatus = row.cleansing_status ?? (row.spec_normalized ? 'approved' : 'pending');
    if (row.draft_id) part.specDraft = {
      id: Number(row.draft_id),
      expected_lock_version: row.lock_version,
      confidence: row.cleansing_confidence,
      specNormalized: row.draft_spec_normalized ?? undefined,
      source: row.draft_source ?? undefined,
      conflictsCount: Number(row.draft_conflicts_count ?? 0),
    };
  }
}
