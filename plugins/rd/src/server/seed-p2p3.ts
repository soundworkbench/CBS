import { createHash } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Database } from '@nocobase/database';
import { DEMO_3D_SAMPLE } from './plm/vault-common';
import type { SeedResult } from './seed';
import { getVaultRootDir, resolveSafeStoragePath } from './vault-storage-adapter';

function isUniqueConstraintError(err: unknown): boolean {
  const e = err as Record<string, any> | null | undefined;
  if (!e || typeof e !== 'object') return false;
  const name = String(e.name ?? '');
  const code = String(e.code ?? e.original?.code ?? e.parent?.code ?? '');
  const msg = String(e.message ?? '');
  return (
    name === 'SequelizeUniqueConstraintError' ||
    code === '23505' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    /unique constraint|duplicate key/i.test(msg)
  );
}

/**
 * Idempotently ensures EXACTLY ONE clearly labeled 3D demo sample file in rd_plm_files
 * so users can experience the in-browser 3D STEP viewer (section, explode, measure, markup)
 * without polluting the vault or BOM tables with fake demo products, drawings, or personal names.
 *
 * Safe across restarts and concurrent multi-worker starts (23505-safe, 0444 + SHA-256 enforced).
 */
export async function seedPlmSample3dVault(
  db: Database,
  result: SeedResult,
  resolveBundledDataPath: (fileName: string) => string,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<void> {
  const vaultCol = db.getCollection('rd_plm_files');
  if (!vaultCol) return;

  const { step, sha256: bundledDigest, sizeBytes: bundledSize } = DEMO_3D_SAMPLE;
  const materializeDemoStep = (expectedDbSha256?: string | null) => {
    const expectedSha = (expectedDbSha256 || bundledDigest).trim().toLowerCase();
    let sizeBytes: number = bundledSize;
    let sha256: string = bundledDigest;
    let storageKey: string = step.legacySeedKey;
    try {
      const vaultRoot = getVaultRootDir(process.env);
      const matPath = resolveSafeStoragePath(vaultRoot, step.materializedKey);
      const stepPath = resolveBundledDataPath(step.bundledFileName);
      const bundledBuf = readFileSync(stepPath);
      const bundledSha = createHash('sha256').update(bundledBuf).digest('hex');
      if (bundledSha !== bundledDigest) {
        logger?.warn?.(
          `[@soundworkbench/plugin-rd] Bundled demo STEP SHA-256 mismatch (expected=${bundledDigest}, actual=${bundledSha}); refusing to materialize.`,
        );
        return { sizeBytes, sha256, storageKey };
      }

      let effectiveBuf: Buffer;
      if (existsSync(matPath)) {
        const diskBuf = readFileSync(matPath);
        const diskSha = createHash('sha256').update(diskBuf).digest('hex');
        if (diskSha === expectedSha) {
          effectiveBuf = diskBuf;
        } else {
          logger?.warn?.(
            `[@soundworkbench/plugin-rd] Materialized demo STEP SHA-256 mismatch on disk (expected=${expectedSha}, actual=${diskSha}); re-materializing verified bundled asset.`,
          );
          try {
            chmodSync(matPath, 0o644);
          } catch {
            // Ignore on filesystems without POSIX mode bits
          }
          writeFileSync(matPath, bundledBuf);
          effectiveBuf = bundledBuf;
        }
      } else {
        writeFileSync(matPath, bundledBuf);
        effectiveBuf = bundledBuf;
      }

      // Enforce physical 0444 read-only immutability on the released 3D demo sample
      try {
        chmodSync(matPath, 0o444);
      } catch {
        // Ignore on filesystems without POSIX mode bits
      }
      sizeBytes = effectiveBuf.length;
      sha256 = createHash('sha256').update(effectiveBuf).digest('hex');
      storageKey = step.materializedKey;
    } catch {
      // Fall back to on-demand materialization during plmVaultDownload
    }
    return { sizeBytes, sha256, storageKey };
  };

  const existing = await vaultCol.model.findOne({
    where: { file_id: step.fileId },
  });
  if (existing) {
    // Ensure materialized disk copy matches verified SHA-256 and stays 0444-locked on restart
    const plainExisting =
      typeof (existing as any).toJSON === 'function' ? (existing as any).toJSON() : existing;
    materializeDemoStep(String((plainExisting as Record<string, any>)?.sha256 ?? ''));
    return;
  }

  const mat = materializeDemoStep();
  try {
    await vaultCol.model.create({
      file_id: step.fileId,
      sap_code: step.sapCode,
      file_name: step.fileName,
      file_category: 'step_3d',
      cad_tool: 'SolidWorks',
      version: 'A.1',
      doc_master_id: DEMO_3D_SAMPLE.docMasterId,
      major_rev: 'A',
      minor_iter: 1,
      is_latest: true,
      superseded_by_file_id: null,
      ecn_no: null,
      mime_type: 'application/octet-stream',
      size_bytes: mat.sizeBytes,
      sha256: mat.sha256,
      storage_key: mat.storageKey,
      lifecycle: '已发布',
      uploaded_by: DEMO_3D_SAMPLE.owner,
      uploaded_by_user_id: null,
      uploaded_at: new Date(),
      note: DEMO_3D_SAMPLE.note,
    });
    result.counts.plmVaultFiles = 1;
    result.seededPlmP2P3 = true;
    logger?.info?.(
      `[@soundworkbench/plugin-rd] Ensured single 3D demo sample in vault (${step.fileId} · ${step.sapCode}).`,
    );
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      logger?.info?.(
        `[@soundworkbench/plugin-rd] 3D demo sample ${step.fileId} already created concurrently, skipping.`,
      );
      return;
    }
    throw err;
  }
}

/** Backwards-compatible alias for bootstrap callers. */
export const seedPlmP2P3Collections = seedPlmSample3dVault;
