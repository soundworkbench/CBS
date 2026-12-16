import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  ALLOWED_PRODUCT_IMAGE_MIMES,
  MAX_PRODUCT_IMAGE_BYTES,
  PRODUCT_IMAGE_ROLES,
  type AllowedProductImageMime,
  type ProductImageRole,
  type RdProductImageRecord,
} from '../../shared/product-workbench/index';
import {
  LocalVaultStorageAdapter,
  createVaultStorageAdapter,
  type VaultStorageAdapter,
} from '../vault-storage-adapter';
import {
  assertCasUpdated,
  assertNoPii,
  ProductWorkbenchError,
  requireModel,
  runInTx,
  toIso,
  toNullableInt,
  toNullableString,
  toPlainRow,
  txOpts,
  type ProductWorkbenchActor,
} from './errors';

const ALLOWED_MIME_SET: ReadonlySet<string> = new Set(ALLOWED_PRODUCT_IMAGE_MIMES);
const MIME_TO_EXT: Readonly<Record<AllowedProductImageMime, string>> = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
});

const MAX_BATCH_IMPORT_ITEMS = 25;
const MAX_BATCH_IMPORT_TOTAL_BYTES = 25 * 1024 * 1024;
const FORBIDDEN_URL_FIELDS = ['external_url', 'externalUrl', 'image_url', 'imageUrl', 'url', 'src'] as const;
const MARKUP_SNIFF_RE = /^\s*(?:<\?xml|<!doctype|<html|<svg|<script)/i;
const EXTERNAL_URL_VALUE_RE = /^\s*https?:\/\//i;

const SafePositiveIdSchema = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

const ProductImageUploadSchema = z
  .object({
    product_code: z.string().trim().min(1, '产品编码 product_code 不能为空').max(128),
    product_id: SafePositiveIdSchema.nullable().optional(),
    mime_type: z.string().trim().min(1, '图片 MIME 类型不能为空').max(64),
    content_base64: z.string().trim().min(1, '图片内容 content_base64 不能为空'),
    image_role: z.enum(PRODUCT_IMAGE_ROLES).default('primary'),
    is_primary: z.boolean().optional(),
    alt_text: z.string().trim().max(200).default(''),
    width_px: z.coerce.number().int().min(1).max(20000).nullable().optional(),
    height_px: z.coerce.number().int().min(1).max(20000).nullable().optional(),
    sort_order: z.coerce.number().int().min(0).max(10000).default(0),
  })
  .strict();

const ProductImageSetPrimarySchema = z.object({
  id: SafePositiveIdSchema,
  expected_lock_version: z.coerce.number().int().min(1).optional(),
});

const ProductImageDeleteSchema = z.object({
  id: SafePositiveIdSchema,
  expected_lock_version: z.coerce.number().int().min(1).optional(),
});

export function createProductImageStorageAdapter(
  env: Record<string, string | undefined> = process.env,
): VaultStorageAdapter {
  const configuredDriver = (env.RD_PRODUCT_IMAGES_DRIVER ?? env.RD_PLM_VAULT_DRIVER ?? 'local')
    .trim()
    .toLowerCase();
  if (configuredDriver === 's3') {
    return createVaultStorageAdapter(env);
  }
  const configuredDir = (env.RD_PRODUCT_IMAGES_DIR ?? '').trim();
  const rootDir = configuredDir
    ? path.resolve(configuredDir)
    : path.resolve(process.cwd(), 'storage/uploads/swb-product-images');
  return new LocalVaultStorageAdapter({
    ...env,
    RD_PLM_VAULT_DIR: rootDir,
  });
}

/**
 * Inspects file magic bytes for the 4 strictly permitted raster image formats.
 * Returns the verified MIME type or `null` for SVG, HTML, scripts, or spoofed payloads.
 */
export function detectProductImageMagicMime(bytes: Buffer): AllowedProductImageMime | null {
  if (!bytes || bytes.length < 3) return null;

  // Hard-reject text/markup headers (SVG, XML, HTML, scripts)
  const headText = bytes.subarray(0, Math.min(bytes.length, 64)).toString('utf8');
  if (MARKUP_SNIFF_RE.test(headText)) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }

  // AVIF: ....ftyp + avi[fs] brand in ISO BMFF ftyp box
  if (bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp') {
    const ftypWindow = bytes.toString('ascii', 8, Math.min(bytes.length, 64));
    if (/avi[fs]/.test(ftypWindow)) {
      return 'image/avif';
    }
  }

  return null;
}

export function assertValidProductImagePayload(
  declaredMimeRaw: string,
  contentBase64Raw: string,
): { buffer: Buffer; mimeType: AllowedProductImageMime; sha256: string } {
  const declaredMime = declaredMimeRaw.split(';')[0]!.trim().toLowerCase();
  if (!ALLOWED_MIME_SET.has(declaredMime)) {
    throw new ProductWorkbenchError(
      'IMAGE_MIME_UNSUPPORTED',
      400,
      `不支持的图片类型「${declaredMime || 'unknown'}」，仅允许 PNG / JPEG / WebP / AVIF（严禁 SVG/HTML/脚本）`,
    );
  }

  if (EXTERNAL_URL_VALUE_RE.test(contentBase64Raw)) {
    throw new ProductWorkbenchError(
      'EXTERNAL_URL_FORBIDDEN',
      400,
      '禁止使用外部图片 URL，请上传受控图片文件',
    );
  }

  let base64Body = contentBase64Raw.trim();
  const dataUriMatch = /^data:([^;,]+);base64,/i.exec(base64Body);
  if (dataUriMatch) {
    const dataUriMime = dataUriMatch[1]!.trim().toLowerCase();
    if (!ALLOWED_MIME_SET.has(dataUriMime) || dataUriMime !== declaredMime) {
      throw new ProductWorkbenchError(
        'IMAGE_MIME_UNSUPPORTED',
        400,
        `Data URI 类型「${dataUriMime}」与声明 MIME「${declaredMime}」不一致或不在白名单内`,
      );
    }
    base64Body = base64Body.slice(dataUriMatch[0].length);
  }

  const normalizedB64 = base64Body.replace(/\s+/g, '');
  if (!normalizedB64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalizedB64) || normalizedB64.length % 4 !== 0) {
    throw new ProductWorkbenchError('INVALID_IMAGE_ENCODING', 400, '图片 Base64 编码格式无效');
  }

  // Fast upper-bound pre-check before full decode allocation
  const estimatedBytes = Math.floor((normalizedB64.length * 3) / 4);
  if (estimatedBytes > MAX_PRODUCT_IMAGE_BYTES + 3) {
    throw new ProductWorkbenchError(
      'IMAGE_TOO_LARGE',
      400,
      `图片体积超过 ${Math.round(MAX_PRODUCT_IMAGE_BYTES / (1024 * 1024))} MiB 上限`,
    );
  }

  const buffer = Buffer.from(normalizedB64, 'base64');
  if (buffer.byteLength === 0) {
    throw new ProductWorkbenchError('EMPTY_IMAGE', 400, '图片文件内容为空');
  }
  if (buffer.byteLength > MAX_PRODUCT_IMAGE_BYTES) {
    throw new ProductWorkbenchError(
      'IMAGE_TOO_LARGE',
      400,
      `图片体积 ${buffer.byteLength} 字节超过 ${MAX_PRODUCT_IMAGE_BYTES} 字节（5 MiB）硬上限`,
    );
  }

  const detectedMime = detectProductImageMagicMime(buffer);
  if (!detectedMime || detectedMime !== declaredMime) {
    throw new ProductWorkbenchError(
      'IMAGE_MAGIC_MISMATCH',
      400,
      `图片文件头魔数校验失败：声明为 ${declaredMime}，实际检测为 ${detectedMime ?? '非法/伪造格式'}`,
    );
  }

  const sha256 = createHash('sha256').update(buffer).digest('hex');
  return {
    buffer,
    mimeType: detectedMime,
    sha256,
  };
}

function assertNoForbiddenExternalUrlKeys(raw: unknown): void {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const obj = raw as Record<string, unknown>;
  for (const key of FORBIDDEN_URL_FIELDS) {
    if (obj[key] !== undefined && obj[key] !== null && String(obj[key]).trim() !== '') {
      throw new ProductWorkbenchError(
        'EXTERNAL_URL_FORBIDDEN',
        400,
        `检测到禁止的外部链接字段「${key}」：产品图片严禁使用外链，必须通过受控上传入库`,
      );
    }
  }
}

export function mapProductImageRow(row: unknown): RdProductImageRecord {
  const p = toPlainRow(row);
  return {
    id: Number(p.id),
    product_code: String(p.product_code ?? ''),
    product_id: toNullableInt(p.product_id),
    image_role: (p.image_role ?? 'primary') as ProductImageRole,
    is_primary: Boolean(p.is_primary),
    sha256: String(p.sha256 ?? ''),
    mime_type: String(p.mime_type ?? 'image/png') as AllowedProductImageMime,
    byte_size: Number(p.byte_size ?? 0),
    width_px: toNullableInt(p.width_px),
    height_px: toNullableInt(p.height_px),
    alt_text: String(p.alt_text ?? ''),
    sort_order: Number(p.sort_order ?? 0),
    uploaded_by_user_id: String(p.uploaded_by_user_id ?? ''),
    uploaded_by_role: String(p.uploaded_by_role ?? ''),
    lock_version: Number(p.lock_version ?? 1),
    created_at: toIso(p.created_at ?? p.createdAt),
    updated_at: toIso(p.updated_at ?? p.updatedAt),
  };
}

function isActiveImageRow(row: Record<string, any>): boolean {
  return row.deleted_at === null || row.deleted_at === undefined;
}

export async function loadPrimaryImageMap(
  db: Database,
): Promise<Map<string, { id: number; mime_type: AllowedProductImageMime; sha256: string }>> {
  const map = new Map<string, { id: number; mime_type: AllowedProductImageMime; sha256: string }>();
  const col = db.getCollection('rd_product_images');
  if (!col?.model || typeof col.model.findAll !== 'function') return map;
  try {
    const rows = await col.model.findAll({ order: [['id', 'ASC']], raw: true });
    const active = (Array.isArray(rows) ? rows : []).map(toPlainRow).filter(isActiveImageRow);
    // Primary images win first; otherwise earliest active image acts as thumbnail fallback
    for (const row of active) {
      const code = toNullableString(row.product_code);
      const id = toNullableInt(row.id);
      if (!code || !id) continue;
      if (row.is_primary || !map.has(code)) {
        map.set(code, {
          id,
          mime_type: String(row.mime_type ?? 'image/png') as AllowedProductImageMime,
          sha256: String(row.sha256 ?? ''),
        });
      }
    }
  } catch {
    // Gracefully degrade if table not yet created in minimal unit DB
  }
  return map;
}

export async function listProductImages(
  db: Database,
  productCode: string,
): Promise<{ items: RdProductImageRecord[]; total: number }> {
  const code = productCode.trim();
  if (!code) {
    throw new ProductWorkbenchError('INVALID_INPUT', 400, '产品编码 product_code 不能为空');
  }
  const col = db.getCollection('rd_product_images');
  if (!col?.model || typeof col.model.findAll !== 'function') {
    return { items: [], total: 0 };
  }
  const rows = await col.model.findAll({ where: { product_code: code }, order: [['id', 'ASC']] });
  const items = (Array.isArray(rows) ? rows : [])
    .map(toPlainRow)
    .filter(isActiveImageRow)
    .sort((a, b) => Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)) || Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || Number(a.id) - Number(b.id))
    .map(mapProductImageRow);
  return { items, total: items.length };
}

export async function uploadProductImage(
  db: Database,
  rawInput: unknown,
  actor: ProductWorkbenchActor,
  env: Record<string, string | undefined> = process.env,
): Promise<RdProductImageRecord> {
  assertNoForbiddenExternalUrlKeys(rawInput);

  const parsed = ProductImageUploadSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '产品图片上传参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii({ product_code: input.product_code, alt_text: input.alt_text }, '产品图片');

  const { buffer, mimeType, sha256 } = assertValidProductImagePayload(
    input.mime_type,
    input.content_base64,
  );
  const ext = MIME_TO_EXT[mimeType];
  const storageKey = `product-images/${sha256.slice(0, 2)}/${sha256}.${ext}`;

  const storage = createProductImageStorageAdapter(env);
  if (!(await storage.exists(storageKey))) {
    await storage.putObject(storageKey, buffer);
  }

  const imgModel = requireModel(db, 'rd_product_images');
  const prodCol = db.getCollection('rd_products');

  return runInTx(db, async (tx) => {
    let resolvedProductId = input.product_id ?? null;
    if (resolvedProductId === null && prodCol?.model?.findOne) {
      const matchedProd = await prodCol.model.findOne({
        where: { product_code: input.product_code },
        ...txOpts(tx),
      });
      if (matchedProd) {
        resolvedProductId = toNullableInt(toPlainRow(matchedProd).id);
      }
    }

    const existingRows = await imgModel.findAll({
      where: { product_code: input.product_code },
      ...txOpts(tx),
    });
    const activeExisting = (Array.isArray(existingRows) ? existingRows : [])
      .map(toPlainRow)
      .filter(isActiveImageRow);

    const shouldBePrimary =
      input.is_primary === true ||
      (input.is_primary === undefined && (input.image_role === 'primary' || activeExisting.length === 0));

    const now = new Date();
    if (shouldBePrimary) {
      for (const prev of activeExisting) {
        if (prev.is_primary) {
          await imgModel.update(
            { is_primary: false, updated_at: now },
            { where: { id: prev.id }, ...txOpts(tx) },
          );
        }
      }
    }

    const created = await imgModel.create(
      {
        product_code: input.product_code,
        product_id: resolvedProductId,
        image_role: shouldBePrimary ? 'primary' : input.image_role,
        is_primary: shouldBePrimary,
        storage_key: storageKey,
        sha256,
        mime_type: mimeType,
        byte_size: buffer.byteLength,
        width_px: input.width_px ?? null,
        height_px: input.height_px ?? null,
        alt_text: input.alt_text,
        sort_order: input.sort_order,
        uploaded_by_user_id: actor.userId,
        uploaded_by_role: actor.roleLabel,
        lock_version: 1,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      },
      txOpts(tx),
    );
    return mapProductImageRow(created);
  });
}

export interface ServedProductImage {
  buffer: Buffer;
  mimeType: AllowedProductImageMime;
  sha256: string;
  headers: Record<string, string>;
}

export async function serveProductImage(
  db: Database,
  lookup: { id?: number; product_code?: string },
  env: Record<string, string | undefined> = process.env,
): Promise<ServedProductImage> {
  const imgModel = requireModel(db, 'rd_product_images');
  let targetRow: Record<string, any> | null = null;

  if (lookup.id !== undefined && Number.isSafeInteger(lookup.id) && lookup.id > 0) {
    const found = await imgModel.findOne({ where: { id: lookup.id } });
    if (found) {
      const plain = toPlainRow(found);
      if (isActiveImageRow(plain)) targetRow = plain;
    }
  } else if (lookup.product_code && lookup.product_code.trim()) {
    const rows = await imgModel.findAll({
      where: { product_code: lookup.product_code.trim() },
      order: [['id', 'ASC']],
    });
    const active = (Array.isArray(rows) ? rows : []).map(toPlainRow).filter(isActiveImageRow);
    targetRow = active.find((r) => Boolean(r.is_primary)) ?? active[0] ?? null;
  } else {
    throw new ProductWorkbenchError('INVALID_INPUT', 400, '请提供有效的图片 id 或 product_code');
  }

  if (!targetRow) {
    throw new ProductWorkbenchError('PRODUCT_IMAGE_NOT_FOUND', 404, '未找到对应的产品受控图片');
  }

  const mimeType = String(targetRow.mime_type ?? '').trim().toLowerCase();
  if (!ALLOWED_MIME_SET.has(mimeType)) {
    throw new ProductWorkbenchError('IMAGE_MIME_UNSUPPORTED', 400, '存储记录包含非受控图片 MIME');
  }

  const storageKey = toNullableString(targetRow.storage_key);
  if (!storageKey) {
    throw new ProductWorkbenchError('PRODUCT_IMAGE_BLOB_MISSING', 404, '受控图片实体存储键缺失');
  }

  const storage = createProductImageStorageAdapter(env);
  let buffer: Buffer;
  try {
    buffer = await storage.getObject(storageKey);
  } catch {
    throw new ProductWorkbenchError('PRODUCT_IMAGE_BLOB_MISSING', 404, '受控图片实体文件缺失');
  }

  // Re-verify magic bytes on serve (defense in depth)
  const detected = detectProductImageMagicMime(buffer);
  if (!detected || detected !== mimeType) {
    throw new ProductWorkbenchError('IMAGE_MAGIC_MISMATCH', 400, '受控图片文件完整性校验失败');
  }

  const sha256 = String(targetRow.sha256 ?? createHash('sha256').update(buffer).digest('hex'));
  return {
    buffer,
    mimeType: detected,
    sha256,
    headers: {
      'Content-Type': detected,
      'Content-Length': String(buffer.byteLength),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      ETag: `"${sha256}"`,
    },
  };
}

export async function setPrimaryProductImage(
  db: Database,
  rawInput: unknown,
  _actor: ProductWorkbenchActor,
): Promise<RdProductImageRecord> {
  const parsed = ProductImageSetPrimarySchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError('INVALID_INPUT', 400, '设为主图参数校验失败');
  }
  const input = parsed.data;
  const imgModel = requireModel(db, 'rd_product_images');

  return runInTx(db, async (tx) => {
    const existingRow = await imgModel.findOne({ where: { id: input.id }, ...txOpts(tx) });
    if (!existingRow) {
      throw new ProductWorkbenchError('PRODUCT_IMAGE_NOT_FOUND', 404, `未找到图片 #${input.id}`);
    }
    const existing = toPlainRow(existingRow);
    if (!isActiveImageRow(existing)) {
      throw new ProductWorkbenchError('PRODUCT_IMAGE_NOT_FOUND', 404, `图片 #${input.id} 已被移除`);
    }
    const currentVer = Number(existing.lock_version ?? 1);
    if (input.expected_lock_version !== undefined && input.expected_lock_version !== currentVer) {
      throw new ProductWorkbenchError('OPTIMISTIC_LOCK_CONFLICT', 409, '图片记录乐观锁冲突');
    }

    const siblings = await imgModel.findAll({
      where: { product_code: existing.product_code },
      ...txOpts(tx),
    });
    const now = new Date();
    for (const s of Array.isArray(siblings) ? siblings : []) {
      const plain = toPlainRow(s);
      if (Number(plain.id) !== input.id && plain.is_primary && isActiveImageRow(plain)) {
        await imgModel.update(
          { is_primary: false, updated_at: now },
          { where: { id: plain.id }, ...txOpts(tx) },
        );
      }
    }

    const updateRes = await imgModel.update(
      {
        is_primary: true,
        image_role: 'primary',
        lock_version: currentVer + 1,
        updated_at: now,
      },
      { where: { id: input.id, lock_version: currentVer }, ...txOpts(tx) },
    );
    assertCasUpdated(updateRes, `产品图片 #${input.id}`, currentVer);
    const updated = await imgModel.findOne({ where: { id: input.id }, ...txOpts(tx) });
    return mapProductImageRow(updated);
  });
}

/**
 * Soft-deletes ONLY the product image attachment metadata record (`deleted_at = NOW()`).
 * NEVER deletes or mutates the parent `rd_products` record!
 */
export async function deleteProductImage(
  db: Database,
  rawInput: unknown,
  _actor: ProductWorkbenchActor,
  env: Record<string, string | undefined> = process.env,
): Promise<{ deleted: true; id: number; product_code: string; promotedImageId: number | null }> {
  const parsed = ProductImageDeleteSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError('INVALID_INPUT', 400, '删除图片附件参数校验失败');
  }
  const input = parsed.data;
  const imgModel = requireModel(db, 'rd_product_images');

  const result = await runInTx(db, async (tx) => {
    const existingRow = await imgModel.findOne({ where: { id: input.id }, ...txOpts(tx) });
    if (!existingRow) {
      throw new ProductWorkbenchError('PRODUCT_IMAGE_NOT_FOUND', 404, `未找到图片 #${input.id}`);
    }
    const existing = toPlainRow(existingRow);
    if (!isActiveImageRow(existing)) {
      throw new ProductWorkbenchError('PRODUCT_IMAGE_NOT_FOUND', 404, `图片 #${input.id} 已被删除`);
    }
    const currentVer = Number(existing.lock_version ?? 1);
    if (input.expected_lock_version !== undefined && input.expected_lock_version !== currentVer) {
      throw new ProductWorkbenchError('OPTIMISTIC_LOCK_CONFLICT', 409, '图片记录乐观锁冲突');
    }

    const now = new Date();
    const updateRes = await imgModel.update(
      {
        is_primary: false,
        deleted_at: now,
        lock_version: currentVer + 1,
        updated_at: now,
      },
      { where: { id: input.id, lock_version: currentVer }, ...txOpts(tx) },
    );
    assertCasUpdated(updateRes, `产品图片 #${input.id}`, currentVer);

    let promotedImageId: number | null = null;
    if (existing.is_primary) {
      const siblings = await imgModel.findAll({
        where: { product_code: existing.product_code },
        ...txOpts(tx),
      });
      const nextCandidate = (Array.isArray(siblings) ? siblings : [])
        .map(toPlainRow)
        .filter((r) => isActiveImageRow(r) && Number(r.id) !== input.id)
        .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || Number(a.id) - Number(b.id))[0];
      if (nextCandidate) {
        await imgModel.update(
          { is_primary: true, updated_at: now },
          { where: { id: nextCandidate.id }, ...txOpts(tx) },
        );
        promotedImageId = Number(nextCandidate.id);
      }
    }

    // Check remaining active references to the same content-addressed sha256
    const allWithSha = await imgModel.findAll({
      where: { sha256: existing.sha256 },
      ...txOpts(tx),
    });
    const remainingRefs = (Array.isArray(allWithSha) ? allWithSha : [])
      .map(toPlainRow)
      .filter((r) => isActiveImageRow(r) && Number(r.id) !== input.id).length;

    return {
      productCode: String(existing.product_code ?? ''),
      storageKey: toNullableString(existing.storage_key),
      shouldDeleteBlob: remainingRefs === 0,
      promotedImageId,
    };
  });

  if (result.shouldDeleteBlob && result.storageKey) {
    try {
      const storage = createProductImageStorageAdapter(env);
      await storage.deleteObject(result.storageKey);
    } catch {
      // Non-fatal orphan cleanup failure after committed metadata soft-delete
    }
  }

  return {
    deleted: true,
    id: input.id,
    product_code: result.productCode,
    promotedImageId: result.promotedImageId,
  };
}

export interface ProductImageBatchImportItemResult {
  index: number;
  product_code: string;
  status: 'created' | 'skipped_duplicate' | 'rejected';
  imageId?: number;
  sha256?: string;
  errorCode?: string;
  message?: string;
}

export async function batchImportProductImages(
  db: Database,
  rawInput: unknown,
  actor: ProductWorkbenchActor,
  env: Record<string, string | undefined> = process.env,
): Promise<{
  total: number;
  createdCount: number;
  skippedDuplicateCount: number;
  rejectedCount: number;
  results: ProductImageBatchImportItemResult[];
}> {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new ProductWorkbenchError('INVALID_INPUT', 400, '批量导入请求体必须为 JSON 对象');
  }
  const itemsRaw = (rawInput as { items?: unknown }).items;
  if (!Array.isArray(itemsRaw) || itemsRaw.length === 0) {
    throw new ProductWorkbenchError('INVALID_INPUT', 400, '批量导入 items 不能为空数组');
  }
  if (itemsRaw.length > MAX_BATCH_IMPORT_ITEMS) {
    throw new ProductWorkbenchError(
      'BATCH_LIMIT_EXCEEDED',
      400,
      `单次批量导入最多允许 ${MAX_BATCH_IMPORT_ITEMS} 张图片`,
    );
  }

  const imgModel = requireModel(db, 'rd_product_images');
  const results: ProductImageBatchImportItemResult[] = [];
  let createdCount = 0;
  let skippedDuplicateCount = 0;
  let rejectedCount = 0;
  let totalBytes = 0;

  for (let i = 0; i < itemsRaw.length; i++) {
    const rawItem = itemsRaw[i];
    const fallbackCode =
      rawItem && typeof rawItem === 'object' && typeof (rawItem as any).product_code === 'string'
        ? String((rawItem as any).product_code).trim()
        : '';

    try {
      assertNoForbiddenExternalUrlKeys(rawItem);
      const parsed = ProductImageUploadSchema.safeParse(rawItem);
      if (!parsed.success) {
        throw new ProductWorkbenchError(
          'INVALID_INPUT',
          400,
          parsed.error.issues[0]?.message ?? '图片项参数校验失败',
        );
      }
      const item = parsed.data;
      assertNoPii({ product_code: item.product_code, alt_text: item.alt_text }, '批量产品图片');
      const validated = assertValidProductImagePayload(item.mime_type, item.content_base64);

      totalBytes += validated.buffer.byteLength;
      if (totalBytes > MAX_BATCH_IMPORT_TOTAL_BYTES) {
        throw new ProductWorkbenchError(
          'BATCH_SIZE_EXCEEDED',
          400,
          '单次批量导入总字节数超过 25 MiB 上限',
        );
      }

      // Idempotent dedup by (product_code, sha256)
      const existingRows = await imgModel.findAll({
        where: { product_code: item.product_code, sha256: validated.sha256 },
      });
      const existingActive = (Array.isArray(existingRows) ? existingRows : [])
        .map(toPlainRow)
        .find(isActiveImageRow);
      if (existingActive) {
        skippedDuplicateCount += 1;
        results.push({
          index: i,
          product_code: item.product_code,
          status: 'skipped_duplicate',
          imageId: Number(existingActive.id),
          sha256: validated.sha256,
        });
        continue;
      }

      const uploaded = await uploadProductImage(db, item, actor, env);
      createdCount += 1;
      results.push({
        index: i,
        product_code: item.product_code,
        status: 'created',
        imageId: uploaded.id,
        sha256: uploaded.sha256,
      });
    } catch (err) {
      rejectedCount += 1;
      const code = err instanceof ProductWorkbenchError ? err.code : 'IMPORT_ITEM_FAILED';
      const message = err instanceof Error ? err.message : '导入项校验失败';
      results.push({
        index: i,
        product_code: fallbackCode,
        status: 'rejected',
        errorCode: code,
        message,
      });
    }
  }

  return {
    total: itemsRaw.length,
    createdCount,
    skippedDuplicateCount,
    rejectedCount,
    results,
  };
}
