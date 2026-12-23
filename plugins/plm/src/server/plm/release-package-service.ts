import { auditVault } from './vault-access';
import type { Database } from '@nocobase/database';
import { degrees, PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import type {
  PlmReleasePackage,
  PlmReleasePackageAuditEntry,
  PlmReleasePackagesListResponse,
  PlmReleasePkgDownloadResponse,
  PlmVaultFile,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import { getOrgConfig } from '../org-config';
import {
  parseJsonArray,
  PlmServiceError,
  toIso,
  toPlain,
  unwrapStateMachineResult,
} from './common';
import { evaluateReleasePackageFiles } from './state-machines';
import {
  mapReleasePackageRow,
  mapVaultFileRow,
  ReleasePkgCreateInputSchema,
  ReleasePkgFileDownloadQuerySchema,
  SAFE_EXTENSION_MIME,
  sanitizeVaultFileName,
  SUPPORTED_3D_EXTENSIONS,
} from './vault-common';
import { readAndVerifyVaultBlob } from './vault-version-service';

// ==================== Dynamic Server-Side PDF Pixel Watermarking (pdf-lib) ====================

export interface PdfWatermarkOptions {
  pkgNo: string;
  supplierName: string;
  watermarkText: string;
  sha256: string;
  dateStr: string;
  file?: PlmVaultFile;
  isSeedSynthetic?: boolean;
}

function toWinAnsiSafe(text: string): string {
  return text.replace(/[^\x20-\x7E]/g, '_');
}

export async function stampSupplierWatermarkPdf(
  sourceBuffer: Buffer,
  options: PdfWatermarkOptions,
): Promise<Buffer> {
  // P2-2: Wrap entire pdf-lib pipeline so corrupted PDFs failing at any stage return 422 INVALID_PDF_BINARY
  try {
    let pdfDoc: PDFDocument;
    if (options.isSeedSynthetic) {
      pdfDoc = await PDFDocument.create();
      const page = pdfDoc.addPage([595.28, 841.89]); // A4
      const bodyFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const titleFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      page.drawText('SoundWorkbench PLM CONTROLLED DOCUMENT (SEED PREVIEW)', {
        x: 50,
        y: 760,
        size: 16,
        font: titleFont,
        color: rgb(0.12, 0.16, 0.24),
      });
      const metaLines = [
        `File ID: ${toWinAnsiSafe(options.file?.fileId ?? 'N/A')}`,
        `File Name: ${toWinAnsiSafe(options.file?.fileName ?? 'document.pdf')}`,
        `SAP Code: ${toWinAnsiSafe(options.file?.sapCode ?? 'N/A')}`,
        `Version: ${toWinAnsiSafe(options.file?.version ?? 'N/A')}`,
        `Release Package: ${toWinAnsiSafe(options.pkgNo)}`,
        `SHA-256: ${toWinAnsiSafe(options.sha256)}`,
        `Issued Date: ${toWinAnsiSafe(options.dateStr)}`,
      ];
      metaLines.forEach((line, idx) => {
        page.drawText(line, {
          x: 50,
          y: 720 - idx * 22,
          size: 11,
          font: bodyFont,
          color: rgb(0.25, 0.3, 0.38),
        });
      });
    } else {
      pdfDoc = await PDFDocument.load(sourceBuffer, { ignoreEncryption: true });
    }

    // Embed full metadata (preserves CJK supplierName & watermarkText cleanly without bundling huge CJK font files)
    pdfDoc.setProducer('SoundWorkbench PLM Controlled Vault');
    pdfDoc.setCreator('SoundWorkbench PLM');
    pdfDoc.setSubject(`Supplier Release Package ${options.pkgNo} | ${options.supplierName}`);
    pdfDoc.setKeywords([
      options.pkgNo,
      options.supplierName,
      options.watermarkText,
      `sha256:${options.sha256}`,
    ]);

    const watermarkFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const shaPrefix = toWinAnsiSafe((options.sha256 || '000000000000').slice(0, 12));
    const stampText = toWinAnsiSafe(
      `SOUNDWORKBENCH CONTROLLED | ${options.pkgNo} | ${options.dateStr} | ${shaPrefix} | FOR SUPPLIER USE ONLY`,
    );

    const pages = pdfDoc.getPages();
    for (const page of pages) {
      const { width, height } = page.getSize();
      const fontSize = Math.max(9, Math.min(13, width / 48));
      const cols = 2;
      const rows = 3;
      const xStep = width / cols;
      const yStep = height / rows;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          page.drawText(stampText, {
            x: 24 + c * xStep * 0.85,
            y: 60 + r * yStep,
            size: fontSize,
            font: watermarkFont,
            color: rgb(0.76, 0.14, 0.16),
            opacity: 0.18,
            rotate: degrees(30),
          });
        }
      }

      // Crisp bottom footer stamp
      page.drawText(stampText, {
        x: 24,
        y: 14,
        size: 8,
        font: watermarkFont,
        color: rgb(0.45, 0.12, 0.14),
        opacity: 0.5,
      });
    }

    const outBytes = await pdfDoc.save();
    return Buffer.from(outBytes);
  } catch (err) {
    if (err instanceof PlmServiceError) throw err;
    throw new PlmServiceError(
      'INVALID_PDF_BINARY',
      422,
      `受控 PDF 文件解析或加盖水印失败：${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

// ==================== Watermarked Supplier Release Packages ====================

export interface ListReleasePkgsFilter {
  status?: string;
  supplierName?: string;
  q?: string;
}

export async function listReleasePackages(
  db: Database,
  filter: ListReleasePkgsFilter = {},
  nowMs = Date.now(),
): Promise<PlmReleasePackagesListResponse> {
  const status = (filter.status ?? '').trim();
  const supplierName = (filter.supplierName ?? '').trim().toLowerCase();
  const q = (filter.q ?? '').trim().toLowerCase();

  const col = db.getCollection('rd_plm_release_packages');
  const rows = col ? await col.model.findAll({ order: [['id', 'DESC']] }) : [];
  const mapped = rows
    .map((r) => mapReleasePackageRow(toPlain(r), nowMs))
    .filter((pkg) => {
      if (status && status !== 'ALL' && pkg.status !== status) return false;
      if (supplierName && !pkg.supplierName.toLowerCase().includes(supplierName)) return false;
      if (q) {
        const hit =
          pkg.pkgNo.toLowerCase().includes(q) ||
          pkg.supplierName.toLowerCase().includes(q) ||
          pkg.watermarkText.toLowerCase().includes(q) ||
          pkg.sapCodes.some((s) => s.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });

  return { total: mapped.length, items: mapped };
}

export async function createReleasePackage(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmReleasePackage> {
  const parsed = ReleasePkgCreateInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_RELEASE_PKG_INPUT', 400, '创建外发受控包参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }

  const data = parsed.data;
  const uniqueFileIds = Array.from(new Set(data.fileIds));
  const filesModel = db.getCollection('rd_plm_files')!.model;
  const pkgModel = db.getCollection('rd_plm_release_packages')!.model;

  const matchedFiles: PlmVaultFile[] = [];
  const missingIds: string[] = [];
  for (const fid of uniqueFileIds) {
    const r = await filesModel.findOne({ where: { file_id: fid } });
    if (!r) missingIds.push(fid);
    else matchedFiles.push(mapVaultFileRow(toPlain(r)));
  }

  if (missingIds.length > 0) {
    throw new PlmServiceError(
      'VAULT_FILE_NOT_FOUND',
      404,
      `包含不存在的电子仓图档：${missingIds.join(', ')}`,
      { missingIds },
    );
  }

  // STRICT GUARD: ONLY '已发布' files may ever be packaged for external supplier release!
  unwrapStateMachineResult(evaluateReleasePackageFiles(matchedFiles, 'create'));

  const today = new Date(nowMs).toISOString().slice(0, 10);
  const year = today.slice(0, 4);
  const existingPkgs = await pkgModel.findAll();
  let maxSeq = 0;
  for (const r of existingPkgs) {
    const m = /^PKG-\d{4}-(\d+)$/.exec(String(toPlain(r).pkg_no ?? ''));
    if (m?.[1]) {
      const n = Number.parseInt(m[1], 10);
      if (n > maxSeq) maxSeq = n;
    }
  }
  const pkgNo = `PKG-${year}-${String(maxSeq + 1).padStart(3, '0')}`;
  const expiresDays = data.expiresDays ?? 14;
  const maxDownloads = data.maxDownloads ?? 5;
  const expiresAt = new Date(nowMs + expiresDays * 24 * 60 * 60 * 1000);
  const watermarkSuffix = getOrgConfig().brandWatermarkSuffix;
  const watermarkText = `${data.supplierName} · ${today} · ${watermarkSuffix}`;
  const sapCodes = Array.from(new Set(matchedFiles.map((f) => f.sapCode)));

  return db.sequelize.transaction(async (transaction: any) => {
    await auditVault(db, 'plmReleasePkgCreate', true, transaction);
    const created = await pkgModel.create({
      pkg_no: pkgNo,
      supplier_name: data.supplierName,
      sap_codes_json: sapCodes,
      file_ids_json: uniqueFileIds,
      watermark_text: watermarkText,
      expires_at: expiresAt,
      download_count: 0,
      max_downloads: maxDownloads,
      status: 'active',
      created_by: actor.name,
      created_by_user_id: actor.userId,
      created_at: new Date(nowMs),
      audit_log_json: [],
    }, { transaction });
    return mapReleasePackageRow(toPlain(created), nowMs);
  });
}

export async function downloadReleasePackage(
  db: Database,
  pkgNo: string,
  actor: WorkbenchActor,
  clientIp = 'unknown',
  nowMs = Date.now(),
): Promise<PlmReleasePkgDownloadResponse> {
  const cleanPkgNo = pkgNo.trim();
  if (!cleanPkgNo) {
    throw new PlmServiceError('INVALID_PKG_NO', 400, '缺少受控包编号 pkgNo');
  }

  let shouldMarkExpiredOutsideTx = false;
  try {
    return await db.sequelize.transaction(async (transaction: any) => {
      const pkgModel = db.getCollection('rd_plm_release_packages')!.model;
      const filesModel = db.getCollection('rd_plm_files')!.model;

      const lockedRow = await pkgModel.findOne({
        where: { pkg_no: cleanPkgNo },
        transaction,
        lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
      });
      if (!lockedRow) {
        throw new PlmServiceError('RELEASE_PKG_NOT_FOUND', 404, `未找到外发受控包：${cleanPkgNo}`);
      }

      const plain = toPlain(lockedRow);
      const expiresAtIso = toIso(plain.expires_at ?? new Date(nowMs));
      const currentStatus = String(plain.status ?? 'active');

      if (currentStatus === 'revoked') {
        throw new PlmServiceError(
          'RELEASE_PKG_REVOKED',
          410,
          `外发受控包 ${cleanPkgNo} 已被人工撤销，禁止下载`,
        );
      }

      const expMs = Date.parse(expiresAtIso);
      if (currentStatus === 'expired' || (Number.isFinite(expMs) && nowMs >= expMs)) {
        if (currentStatus !== 'expired') {
          shouldMarkExpiredOutsideTx = true;
        }
        throw new PlmServiceError(
          'RELEASE_PKG_EXPIRED',
          410,
          `外发受控包 ${cleanPkgNo} 已超过有效期（${expiresAtIso.slice(0, 10)}），请重新发起受控外发`,
        );
      }

    const currentCount = Number(plain.download_count ?? 0);
    const maxDownloads = Number(plain.max_downloads ?? 5);
    if (currentCount >= maxDownloads) {
      throw new PlmServiceError(
        'RELEASE_PKG_LIMIT_REACHED',
        429,
        `外发受控包 ${cleanPkgNo} 已达最大下载次数上限（${currentCount}/${maxDownloads}）`,
        { downloadCount: currentCount, maxDownloads },
      );
    }

    // P1-4: Re-verify EVERY included file is STILL '已发布' BEFORE incrementing downloadCount!
    const fileIds = parseJsonArray<string>(plain.file_ids_json).map(String);
    const files: PlmReleasePkgDownloadResponse['files'] = [];
    const invalidFiles: Array<{ fileId: string; fileName: string; lifecycle: string }> = [];
    for (const fid of fileIds) {
      const fRow = await filesModel.findOne({ where: { file_id: fid }, transaction });
      if (!fRow) {
        invalidFiles.push({ fileId: fid, fileName: fid, lifecycle: 'missing' });
        continue;
      }
      const f = mapVaultFileRow(toPlain(fRow));
      if (f.lifecycle !== '已发布') {
        invalidFiles.push({ fileId: f.fileId, fileName: f.fileName, lifecycle: f.lifecycle });
        continue;
      }
      files.push({
        fileId: f.fileId,
        sapCode: f.sapCode,
        fileName: f.fileName,
        fileCategory: f.fileCategory,
        version: f.version,
        sizeBytes: f.sizeBytes,
        sha256: f.sha256,
        downloadUrl: `/api/plmWorkbench:plmReleasePkgFileDownload?pkgNo=${encodeURIComponent(cleanPkgNo)}&fileId=${encodeURIComponent(f.fileId)}`,
      });
    }

    if (invalidFiles.length > 0) {
      throw new PlmServiceError(
        'PACKAGE_CONTAINS_OBSOLETE_FILE',
        422,
        `外发受控包 ${cleanPkgNo} 包含已作废或非「已发布」态图档，下载已自动阻断：${invalidFiles.map((x) => `${x.fileName}(${x.lifecycle})`).join('、')}`,
        { invalidFiles },
      );
    }

    const auditLog = parseJsonArray<PlmReleasePackageAuditEntry>(plain.audit_log_json);
    auditLog.push({
      downloadedAt: new Date(nowMs).toISOString(),
      byUser: actor.name,
      byUserId: actor.userId,
      ip: clientIp || 'unknown',
    });

    const nextCount = currentCount + 1;
    await auditVault(db, 'plmReleasePkgDownload', true, transaction);
    await pkgModel.update(
      {
        download_count: nextCount,
        audit_log_json: auditLog,
      },
      { where: { pkg_no: cleanPkgNo }, transaction },
    );

    const updatedPkg = mapReleasePackageRow(
      {
        ...plain,
        download_count: nextCount,
        audit_log_json: auditLog,
      },
      nowMs,
    );

    return {
      ok: true as const,
      pkg: updatedPkg,
      watermarkText: updatedPkg.watermarkText,
      files,
    };
  });
  } catch (err) {
    // P2-4: Persist 'expired' status outside the rolled-back transaction
    if (shouldMarkExpiredOutsideTx) {
      try {
        const pkgModel = db.getCollection('rd_plm_release_packages')!.model;
        await pkgModel.update(
          { status: 'expired' },
          { where: { pkg_no: cleanPkgNo, status: 'active' } },
        );
      } catch {
        // non-fatal status sync
      }
    }
    throw err;
  }
}

export interface ReleasePkgFileDownloadPayload {
  pkg: PlmReleasePackage;
  file: PlmVaultFile;
  buffer: Buffer;
  watermarked: boolean;
  contentType: string;
  contentDisposition: string;
  headers: Record<string, string>;
}

export async function downloadReleasePackageFile(
  db: Database,
  pkgNoRaw: string,
  fileIdRaw: string,
  actor: WorkbenchActor,
  clientIp = 'unknown',
  nowMs = Date.now(),
  env: Record<string, string | undefined> = process.env,
): Promise<ReleasePkgFileDownloadPayload> {
  const parsed = ReleasePkgFileDownloadQuerySchema.safeParse({
    pkgNo: pkgNoRaw,
    fileId: fileIdRaw,
  });
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_RELEASE_PKG_FILE_QUERY', 400, '缺少有效的 pkgNo 或 fileId 参数', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }

  const { pkgNo: cleanPkgNo, fileId: cleanFileId } = parsed.data;

  let shouldMarkExpiredOutsideTx = false;
  try {
    return await db.sequelize.transaction(async (transaction: any) => {
      const pkgModel = db.getCollection('rd_plm_release_packages')!.model;
      const filesModel = db.getCollection('rd_plm_files')!.model;

      const lockedRow = await pkgModel.findOne({
        where: { pkg_no: cleanPkgNo },
        transaction,
        lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
      });
      if (!lockedRow) {
        throw new PlmServiceError('RELEASE_PKG_NOT_FOUND', 404, `未找到外发受控包：${cleanPkgNo}`);
      }

      const plain = toPlain(lockedRow);
      const expiresAtIso = toIso(plain.expires_at ?? new Date(nowMs));
      const currentStatus = String(plain.status ?? 'active');

      if (currentStatus === 'revoked') {
        throw new PlmServiceError(
          'RELEASE_PKG_REVOKED',
          410,
          `外发受控包 ${cleanPkgNo} 已被人工撤销，禁止下载`,
        );
      }

      const expMs = Date.parse(expiresAtIso);
      if (currentStatus === 'expired' || (Number.isFinite(expMs) && nowMs >= expMs)) {
        if (currentStatus !== 'expired') {
          shouldMarkExpiredOutsideTx = true;
        }
        throw new PlmServiceError(
          'RELEASE_PKG_EXPIRED',
          410,
          `外发受控包 ${cleanPkgNo} 已超过有效期（${expiresAtIso.slice(0, 10)}），请重新发起受控外发`,
        );
      }

    const currentCount = Number(plain.download_count ?? 0);
    const maxDownloads = Number(plain.max_downloads ?? 5);
    if (currentCount >= maxDownloads) {
      throw new PlmServiceError(
        'RELEASE_PKG_LIMIT_REACHED',
        429,
        `外发受控包 ${cleanPkgNo} 已达最大下载次数上限（${currentCount}/${maxDownloads}）`,
        { downloadCount: currentCount, maxDownloads },
      );
    }

    const fileIds = parseJsonArray<string>(plain.file_ids_json).map(String);
    if (!fileIds.includes(cleanFileId)) {
      throw new PlmServiceError(
        'FILE_NOT_IN_RELEASE_PKG',
        404,
        `文件 ${cleanFileId} 不属于外发受控包 ${cleanPkgNo}`,
      );
    }

    // Re-verify ALL included files in the package are STILL '已发布'
    let targetPlain: Record<string, any> | null = null;
    let targetFile: PlmVaultFile | null = null;
    const invalidFiles: Array<{ fileId: string; fileName: string; lifecycle: string }> = [];

    for (const fid of fileIds) {
      const fRow = await filesModel.findOne({ where: { file_id: fid }, transaction });
      if (!fRow) {
        invalidFiles.push({ fileId: fid, fileName: fid, lifecycle: 'missing' });
        continue;
      }
      const fPlain = toPlain(fRow);
      const f = mapVaultFileRow(fPlain);
      if (f.lifecycle !== '已发布') {
        invalidFiles.push({ fileId: f.fileId, fileName: f.fileName, lifecycle: f.lifecycle });
        continue;
      }
      if (fid === cleanFileId) {
        targetPlain = fPlain;
        targetFile = f;
      }
    }

    if (invalidFiles.length > 0) {
      throw new PlmServiceError(
        'PACKAGE_CONTAINS_OBSOLETE_FILE',
        422,
        `外发受控包 ${cleanPkgNo} 包含已作废或非「已发布」态图档，下载已自动阻断：${invalidFiles.map((x) => `${x.fileName}(${x.lifecycle})`).join('、')}`,
        { invalidFiles },
      );
    }

    if (!targetPlain || !targetFile) {
      throw new PlmServiceError('VAULT_FILE_NOT_FOUND', 404, `未找到受控电子仓文件：${cleanFileId}`);
    }

    const { safeName, ext } = sanitizeVaultFileName(targetFile.fileName);

    // Read & verify on-read SHA-256 integrity BEFORE incrementing download counter
    const { buffer: rawBuffer, effectiveSha256, isSeedSynthetic } = await readAndVerifyVaultBlob(
      targetPlain,
      targetFile,
      env,
    );

    const today = new Date(nowMs).toISOString().slice(0, 10);
    let finalBuffer = rawBuffer;
    let watermarked = false;

    if (ext === '.pdf') {
      finalBuffer = await stampSupplierWatermarkPdf(rawBuffer, {
        pkgNo: cleanPkgNo,
        supplierName: String(plain.supplier_name ?? ''),
        watermarkText: String(plain.watermark_text ?? ''),
        sha256: effectiveSha256,
        dateStr: today,
        file: targetFile,
        isSeedSynthetic,
      });
      watermarked = true;
    }

    const auditLog = parseJsonArray<PlmReleasePackageAuditEntry>(plain.audit_log_json);
    auditLog.push({
      downloadedAt: new Date(nowMs).toISOString(),
      byUser: actor.name,
      byUserId: actor.userId,
      ip: clientIp || 'unknown',
      fileId: targetFile.fileId,
    });

    const nextCount = currentCount + 1;
    await auditVault(db, 'plmReleasePkgFileDownload', true, transaction);
    await pkgModel.update(
      {
        download_count: nextCount,
        audit_log_json: auditLog,
      },
      { where: { pkg_no: cleanPkgNo }, transaction },
    );

    const updatedPkg = mapReleasePackageRow(
      {
        ...plain,
        download_count: nextCount,
        audit_log_json: auditLog,
      },
      nowMs,
    );

    const contentType = SUPPORTED_3D_EXTENSIONS.has(ext)
      ? 'application/octet-stream'
      : (SAFE_EXTENSION_MIME[ext] ?? 'application/octet-stream');
    const downloadName = watermarked
      ? `${safeName.replace(/\.pdf$/i, '')}_${cleanPkgNo}_WM.pdf`
      : safeName;
    const asciiFallback = downloadName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
    const contentDisposition = `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`;

    return {
      pkg: updatedPkg,
      file: { ...targetFile, sizeBytes: finalBuffer.length, sha256: effectiveSha256 },
      buffer: finalBuffer,
      watermarked,
      contentType,
      contentDisposition,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': contentDisposition,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'sandbox',
        'Cache-Control': 'private, no-store',
        'X-PLM-File-SHA256': effectiveSha256,
        'X-PLM-Watermarked': watermarked ? 'true' : 'false',
        'X-PLM-Package-No': cleanPkgNo,
      },
    };
  });
  } catch (err) {
    // P2-4: Persist 'expired' status outside the rolled-back transaction
    if (shouldMarkExpiredOutsideTx) {
      try {
        const pkgModel = db.getCollection('rd_plm_release_packages')!.model;
        await pkgModel.update(
          { status: 'expired' },
          { where: { pkg_no: cleanPkgNo, status: 'active' } },
        );
      } catch {
        // non-fatal status sync
      }
    }
    throw err;
  }
}

export async function revokeReleasePackage(
  db: Database,
  pkgNo: string,
  nowMs = Date.now(),
): Promise<PlmReleasePackage> {
  const cleanPkgNo = pkgNo.trim();
  if (!cleanPkgNo) {
    throw new PlmServiceError('INVALID_PKG_NO', 400, '缺少受控包编号 pkgNo');
  }
  const pkgModel = db.getCollection('rd_plm_release_packages')!.model;
  const row = await pkgModel.findOne({ where: { pkg_no: cleanPkgNo } });
  if (!row) {
    throw new PlmServiceError('RELEASE_PKG_NOT_FOUND', 404, `未找到外发受控包：${cleanPkgNo}`);
  }
  const plain = toPlain(row);
  await db.sequelize.transaction(async (transaction: any) => {
    await pkgModel.update({ status: 'revoked' }, { where: { pkg_no: cleanPkgNo }, transaction });
    await auditVault(db, 'plmReleasePkgRevoke', true, transaction);
  });
  return mapReleasePackageRow({ ...plain, status: 'revoked' }, nowMs);
}
