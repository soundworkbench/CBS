import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { runPgSelect } from '../sap-plm-service';
import type { VaultStorageAdapter } from '../vault-storage-adapter';
import { audit, cleanText, code, fail, positive, readPart, type Actor } from './common';
import { decodeImage, MAX_BYTES, raster, storage } from './raster';
import { derive, eligible, type VaultRenderer } from './vault';

const upload = z.object({
  sap_code: code, mime_type: z.string().max(64), content_base64: z.string().min(1),
  alt_text: cleanText(200).default(''), sort_order: z.number().int().min(0).max(10000).default(0),
  width_px: positive.max(20000).optional(), height_px: positive.max(20000).optional(),
  image_role: z.enum(['gallery', 'diagram']).default('gallery'),
}).strict();
const batch = z.object({
  items: z.array(upload.extend({ filename: z.string().min(1).max(120) })).min(1).max(25),
}).strict();
const change = z.object({ id: positive, expected_lock_version: positive }).strict();
type Image = {
  id: string; sap_code: string; sha256: string; storage_key: string; mime_type: string;
  image_role: string; is_primary: boolean; alt_text: string; source: string; lock_version: number;
};
type Attachment = {
  sap_code: string; source: 'manual' | 'catalog_cached' | 'vault_drawing'; image_role?: string;
  source_file_id?: string; source_version?: string; source_sha256?: string; renderer_version?: string;
  alt_text?: string; sort_order?: number; width_px?: number; height_px?: number;
};
function summary(row: Image) {
  return { id: Number(row.id), sap_code: row.sap_code, image_role: row.image_role, is_primary: row.is_primary,
    alt_text: row.alt_text, source: row.source, lock_version: row.lock_version };
}
const active = 'SELECT * FROM rd_plm_part_images WHERE deleted_at IS NULL AND ';
async function siblings(db: Database, sap: string, tx?: unknown) {
  return runPgSelect<Image>(db, active + 'sap_code=$1 ORDER BY is_primary DESC,sort_order,id' +
    (tx ? ' FOR UPDATE' : ''), [sap], tx);
}

export class PartImages {
  constructor(private db: Database, private vault?: VaultStorageAdapter, private renderer?: VaultRenderer) {}
  private get store() { return this.vault ??= storage(); }

  async list(actor: Actor, sap: string) {
    await readPart(this.db, sap);
    const items = [];
    for (const row of await siblings(this.db, sap)) {
      if (await eligible(this.db, actor, row)) items.push(summary(row));
    }
    return { items };
  }

  async serve(actor: Actor, lookup: { id?: number; sap_code?: string }) {
    const rows = lookup.id ? await runPgSelect<Image>(this.db, active + 'id=$1', [lookup.id])
      : await siblings(this.db, code.parse(lookup.sap_code));
    for (const row of rows) {
      if (!(await eligible(this.db, actor, row))) continue;
      await readPart(this.db, row.sap_code);
      if (!/^part-images\/[a-f0-9]{2}\/[a-f0-9]{64}\.(png|jpg|webp|avif)$/.test(row.storage_key)) {
        fail(404, 'IMAGE_MISSING', '图片不存在');
      }
      const bytes = await this.store.getObject(row.storage_key).catch(() => fail(404, 'IMAGE_MISSING', '图片不存在'));
      const file = raster(bytes, row.mime_type);
      if (file.key !== row.storage_key || file.sha !== row.sha256) fail(409, 'IMAGE_INTEGRITY', '图片校验失败');
      return { ...file, restricted: row.source === 'vault_drawing' };
    }
    return fail(404, 'IMAGE_MISSING', '未找到可访问图片');
  }

  private async primary(row: Image, value: boolean, tx: unknown, actor: Actor, remove = false) {
    const [updated] = await runPgSelect<Image>(this.db, `UPDATE rd_plm_part_images SET is_primary=$1,
      image_role=CASE WHEN $1 THEN 'primary' WHEN image_role='primary' THEN 'gallery' ELSE image_role END,
      deleted_at=CASE WHEN $2 THEN now() ELSE NULL END, lock_version=lock_version+1
      WHERE id=$3 AND lock_version=$4 AND deleted_at IS NULL RETURNING *`, [value, remove, row.id, row.lock_version], tx);
    if (!updated) fail(409, 'STALE_IMAGE', '图片已变更');
    await audit(this.db, tx, actor, row.sap_code, remove ? 'image.delete' : 'image.primary',
      summary(row), { ...summary(updated), removed: remove });
    return summary(updated);
  }

  async change(actor: Actor, body: unknown, remove = false) {
    const input = change.parse(body);
    return this.db.sequelize.transaction(async (tx: unknown) => {
      const [candidate] = await runPgSelect<Image>(this.db, active + 'id=$1', [input.id], tx);
      if (!candidate) fail(404,'IMAGE_MISSING','图片不存在');
      await readPart(this.db, candidate.sap_code, tx);
      const rows = await siblings(this.db, candidate.sap_code, tx);
      const row = rows.find(i => Number(i.id) === input.id);
      if (!row || row.lock_version !== input.expected_lock_version) fail(409,'STALE_IMAGE','图片已变更');
      if (!await eligible(this.db, actor, row, tx)) fail(403,'SOURCE_RESTRICTED','图档受限');
      if (remove) {
        const deleted = await this.primary(row, false, tx, actor, true);
        if (row.is_primary) {
          for (const next of rows) {
            if (row !== next && await eligible(this.db, actor, next, tx)) {
              await this.primary(next, true, tx, actor);
              break;
            }
          }
        }
        return deleted;
      }
      const prior = rows.find(i => i.is_primary);
      if (row === prior) return summary(row);
      if (prior) await this.primary(prior, false, tx, actor);
      return this.primary(row, true, tx, actor);
    });
  }

  async attach(actor: Actor, item: Attachment, file: ReturnType<typeof raster>,
    stillCurrent?: (part: Record<string, any>, tx: unknown) => Promise<boolean>) {
    // Identical bytes can belong to different parts. Serialize creation and rollback cleanup by key.
    const lockBlob = (tx: unknown) => runPgSelect(this.db,
      'SELECT pg_advisory_xact_lock(hashtext($1))', [file.key], tx);
    let staged = false;
    const attach = async (tx: unknown) => {
      const part = await readPart(this.db, item.sap_code, tx);
      if (stillCurrent && !await stillCurrent(part,tx)) fail(409,'STALE_SOURCE','草稿或主图已变更');
      if (!await eligible(this.db, actor, item, tx)) fail(409, 'STALE_SOURCE', '图档已失效');
      const rows = await siblings(this.db, item.sap_code, tx);
      const duplicate = rows.find(row => row.sha256 === file.sha);
      if (duplicate) {
        if (!await eligible(this.db, actor, duplicate, tx)) fail(409, 'SOURCE_RESTRICTED', '受控图片已失效');
        return { status: 'skipped_duplicate', image: summary(duplicate) };
      }
      const prior = rows.find(row => row.is_primary);
      const primary = !prior || (item.source === 'manual' && prior.source !== 'manual')
        || (prior.source === 'vault_drawing' && !(await eligible(this.db, actor, prior, tx)));
      if (primary && prior) await this.primary(prior, false, tx, actor);
      const [row] = await runPgSelect<Image>(this.db, `INSERT INTO rd_plm_part_images
        (sap_code,image_role,is_primary,sort_order,alt_text,storage_key,sha256,mime_type,byte_size,
         width_px,height_px,source,source_file_id,source_version,source_sha256,renderer_version,actor_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
      [item.sap_code, primary ? 'primary' : item.image_role ?? 'gallery', primary, item.sort_order ?? 0,
        item.alt_text ?? '', file.key, file.sha, file.mime, file.bytes.length, item.width_px ?? null, item.height_px ?? null,
        item.source, item.source_file_id ?? null, item.source_version ?? null, item.source_sha256 ?? null,
        item.renderer_version ?? null, actor.userId], tx);
      await audit(this.db, tx, actor, item.sap_code, 'image.attach', {}, summary(row));
      await lockBlob(tx);
      if (!await this.store.exists(file.key)) {
        staged = true;
        await this.store.putObject(file.key, file.bytes);
      }
      return { status: 'created', image: summary(row) };
    };
    try {
      return await this.db.sequelize.transaction(attach);
    } catch (error) {
      if (staged) {
        await this.db.sequelize.transaction(async (tx: unknown) => {
          await lockBlob(tx);
          const [reference] = await runPgSelect(this.db,
            'SELECT 1 FROM rd_plm_part_images WHERE storage_key=$1 LIMIT 1', [file.key], tx);
          if (!reference) await this.store.deleteObject(file.key);
        });
      }
      throw error;
    }
  }

  upload(actor: Actor, body: unknown) {
    const item = upload.parse(body);
    return this.attach(actor, { ...item, source: 'manual' }, decodeImage(item.content_base64, item.mime_type));
  }

  async batch(actor: Actor, body: unknown) {
    const { items } = batch.parse(body);
    let total = 0;
    for (const item of items) {
      total += Math.floor(item.content_base64.length * 3 / 4) - (item.content_base64.endsWith('==') ? 2 : item.content_base64.endsWith('=') ? 1 : 0);
      if (total > 5 * MAX_BYTES) fail(400, 'BATCH_SIZE', '单批最多 25 MiB');
    }
    const results = [];
    for (const { filename, ...item } of items) {
      try {
        const match = /^(.+)\.(png|jpe?g|webp|avif)$/i.exec(filename);
        if (!match || match[1] !== item.sap_code || 'image/' + match[2].toLowerCase().replace('jpg','jpeg') !== item.mime_type) {
          fail(400, 'FILENAME_MISMATCH', '文件名与料号不符');
        }
        results.push({ filename, ...await this.upload(actor, item) });
      } catch {
        results.push({ filename, status: 'rejected' });
      }
    }
    return { results };
  }

  async deriveFromVault(actor: Actor, body: unknown) {
    const input = z.object({ sap_code: code, file_id: z.string().min(1).max(120) }).strict().parse(body);
    await readPart(this.db, input.sap_code);
    const result = await derive(this.db, actor, input.sap_code, input.file_id, this.renderer);
    if (!result) return { status: 'renderer_unconfigured' };
    return this.attach(actor, { ...input, ...result, source: 'vault_drawing' }, raster(result.bytes, result.mime));
  }
}
