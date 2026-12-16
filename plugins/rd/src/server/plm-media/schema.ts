import type { Database } from '@nocobase/database';

// Private SQL tables. Deliberately no public resource or generic CRUD grant.
export const MEDIA_DDL = [
  `CREATE TABLE IF NOT EXISTS rd_plm_part_images (
    id bigserial PRIMARY KEY, sap_code varchar(80) NOT NULL,
    image_role text NOT NULL CHECK (image_role IN ('primary','gallery','diagram')),
    is_primary boolean NOT NULL DEFAULT false, sort_order integer NOT NULL DEFAULT 0,
    alt_text varchar(200) NOT NULL DEFAULT '', storage_key text NOT NULL,
    sha256 char(64) NOT NULL, mime_type text NOT NULL CHECK (mime_type IN ('image/png','image/jpeg','image/webp','image/avif')),
    byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
    width_px integer, height_px integer,
    source text NOT NULL CHECK (source IN ('manual','vault_drawing','catalog_cached')),
    source_file_id text, source_version text, source_sha256 char(64), renderer_version text,
    actor_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
    lock_version integer NOT NULL DEFAULT 1 CHECK (lock_version > 0),
    CHECK (source <> 'vault_drawing' OR (source_file_id IS NOT NULL AND source_version IS NOT NULL AND source_sha256 IS NOT NULL))
  )`,
  'CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_part_image_primary ON rd_plm_part_images(sap_code) WHERE is_primary AND deleted_at IS NULL',
  'CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_part_image_sha ON rd_plm_part_images(sap_code,sha256) WHERE deleted_at IS NULL',
  'CREATE INDEX IF NOT EXISTS ix_rd_part_gallery ON rd_plm_part_images(sap_code,sort_order,id) WHERE deleted_at IS NULL',
];

export async function ensurePartMedia(db: Database) {
  for (const sql of MEDIA_DDL) await db.sequelize.query(sql);
}
