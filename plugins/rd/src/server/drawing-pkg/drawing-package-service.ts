import { createHash, randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { Database } from '@nocobase/database';
import type { PlmVaultFileCategory } from '../../shared/plm/index.js';
import { ALLOWED_VAULT_EXTENSIONS, SAFE_EXTENSION_MIME } from '../plm/vault-common.js';
import type { VaultStorageAdapter } from '../vault-storage-adapter';
import {
  AttachDrawingFileInputSchema,
  type AttachDrawingFileInput,
  CreateDrawingPackageInputSchema,
  type CreateDrawingPackageInput,
  DEFAULT_CRAFT_FOLDERS,
  type DrawingPackage,
  type DrawingPackageDetailResponse,
  type DrawingPackageFile,
  type DrawingPackagesListResponse,
  inferStageStampFromVersion,
  OrganizeCraftFoldersInputSchema,
  type OrganizeCraftFoldersInput,
} from '../../shared/drawing-pkg/index.js';
import {
  assertCanManagePackage,
  assertDownloadAllowed,
  type AssertDownloadOptions,
  buildCanonicalSourceStorageKey,
  buildCraftTree,
  buildLockQueryOptions,
  dedupeFolders,
  type DrawingPkgActor,
  DrawingPkgError,
  filterCurrentRoundSignoffs,
  inferCadFormat,
  mapDrawingFileRow,
  mapPackageRow,
  mapSignoffRow,
  redactLockedFilePaths,
  requireActorUserId,
  requireCollection,
  toPlainRow,
  withDbTransaction,
} from './drawing-package-helpers.js';
import {
  assertConditionalUpdateSucceeded,
  authorizePackageFileDownload,
  decidePackageSignoff,
  type DrawingPkgStorageIO,
  releaseDrawingPackage,
  type ReleasePackageOptions,
  submitPackageForSignoff,
} from './drawing-package-workflow.js';

export {
  assertDownloadAllowed,
  authorizePackageFileDownload,
  decidePackageSignoff,
  DrawingPkgError,
  releaseDrawingPackage,
  submitPackageForSignoff,
  type AssertDownloadOptions,
  type DrawingPkgActor,
  type DrawingPkgStorageIO,
  type ReleasePackageOptions,
};

export interface ListDrawingPackagesFilter {
  product_code?: string;
  status?: string;
  stage_stamp?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export async function listDrawingPackages(
  db: Database,
  filter: ListDrawingPackagesFilter = {},
): Promise<DrawingPackagesListResponse> {
  const pkgCol = db.getCollection('rd_plm_drawing_packages');
  const limit = Math.min(200, Math.max(1, Number(filter.limit ?? 50)));
  const offset = Math.max(0, Number(filter.offset ?? 0));

  const rows = pkgCol ? await pkgCol.model.findAll({ order: [['id', 'DESC']] }) : [];
  const all = rows.map((r: unknown) => mapPackageRow(toPlainRow(r)));

  const productFilter = (filter.product_code ?? '').trim().toLowerCase();
  const statusFilter = (filter.status ?? '').trim();
  const stampFilter = (filter.stage_stamp ?? '').trim();
  const query = (filter.q ?? '').trim().toLowerCase();

  const matched = all.filter((pkg) => {
    if (productFilter && productFilter !== 'all' && pkg.product_code.toLowerCase() !== productFilter) {
      return false;
    }
    if (statusFilter && statusFilter !== 'ALL' && pkg.status !== statusFilter) {
      return false;
    }
    if (stampFilter && stampFilter !== 'ALL' && pkg.stage_stamp !== stampFilter) {
      return false;
    }
    if (query) {
      const hit =
        pkg.package_code.toLowerCase().includes(query) ||
        pkg.product_code.toLowerCase().includes(query) ||
        pkg.product_name.toLowerCase().includes(query) ||
        pkg.package_name.toLowerCase().includes(query) ||
        pkg.owner_name.toLowerCase().includes(query) ||
        pkg.craft_folders.some((f) => f.toLowerCase().includes(query));
      if (!hit) return false;
    }
    return true;
  });

  const counters = {
    total: all.length,
    draft: all.filter((p) => p.status === 'draft').length,
    in_signoff: all.filter((p) => p.status === 'in_signoff').length,
    approved: all.filter((p) => p.status === 'approved').length,
    released: all.filter((p) => p.status === 'released').length,
    superseded: all.filter((p) => p.status === 'superseded').length,
    locked_count: all.filter(
      (p) => p.sign_before_download && p.status !== 'approved' && p.status !== 'released',
    ).length,
  };

  return {
    items: matched.slice(offset, offset + limit),
    total: matched.length,
    limit,
    offset,
    counters,
  };
}

export async function getDrawingPackageDetail(
  db: Database,
  packageCode: string,
  actor: DrawingPkgActor = { userId: null, name: '研发工程师' },
): Promise<DrawingPackageDetailResponse> {
  const pkgCol = requireCollection(db, 'rd_plm_drawing_packages');
  const pkgRow = await pkgCol.model.findOne({ where: { package_code: packageCode } });
  if (!pkgRow) {
    throw new DrawingPkgError('PACKAGE_NOT_FOUND', 404, `未找到结构图纸发布包：${packageCode}`);
  }
  const pkg = mapPackageRow(toPlainRow(pkgRow));

  const signoffCol = db.getCollection('rd_plm_package_signoffs');
  const signoffRows = signoffCol
    ? await signoffCol.model.findAll({
        where: { package_id: pkg.package_code },
        order: [
          ['round', 'ASC'],
          ['id', 'ASC'],
        ],
      })
    : [];
  const allSignoffs = signoffRows.map((r: unknown) => mapSignoffRow(toPlainRow(r)));
  const currentSignoffs = filterCurrentRoundSignoffs(allSignoffs, pkg.signoff_round);

  const fileCol = db.getCollection('rd_plm_files');
  const fileRows = fileCol
    ? await fileCol.model.findAll({
        where: { drawing_package_id: pkg.package_code },
        order: [['id', 'ASC']],
      })
    : [];
  const rawFiles = fileRows.map((r: unknown) =>
    mapDrawingFileRow(toPlainRow(r), pkg.stamped_digests),
  );

  let downloadAllowed = false;
  let downloadReason = 'SIGNOFF_REQUIRED_BEFORE_DOWNLOAD';
  try {
    const authz = assertDownloadAllowed(pkg, currentSignoffs, actor);
    downloadAllowed = authz.allowed;
    downloadReason = authz.reason;
  } catch (err) {
    if (err instanceof DrawingPkgError) {
      downloadAllowed = false;
      downloadReason = err.code;
    } else {
      throw err;
    }
  }

  // Redact internal vault paths whenever caller is not authorized to download
  const files = downloadAllowed ? rawFiles : rawFiles.map(redactLockedFilePaths);

  return {
    package: pkg,
    signoffs: currentSignoffs,
    signoff_history: allSignoffs,
    files,
    craft_tree: buildCraftTree(pkg.craft_folders, files),
    download_allowed: downloadAllowed,
    download_reason: downloadReason,
  };
}

export async function createDrawingPackage(
  db: Database,
  rawInput: CreateDrawingPackageInput,
  actor: DrawingPkgActor,
): Promise<DrawingPackage> {
  const parsed = CreateDrawingPackageInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DrawingPkgError(
      'INVALID_INPUT',
      400,
      `图纸包参数核验失败：${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }
  const input = parsed.data;
  const actorUid = requireActorUserId(actor);
  const pkgCol = requireCollection(db, 'rd_plm_drawing_packages');

  return withDbTransaction(db, async (tx) => {
    const existing = await pkgCol.model.findOne({
      where: { package_code: input.package_code },
      ...buildLockQueryOptions(tx),
    });
    if (existing) {
      throw new DrawingPkgError(
        'DUPLICATE_PACKAGE_CODE',
        409,
        `图纸发布包编号已存在：${input.package_code}`,
      );
    }

    const craftFolders = dedupeFolders(input.craft_folders ?? DEFAULT_CRAFT_FOLDERS);
    const stageStamp = input.stage_stamp ?? inferStageStampFromVersion(input.version);

    const created = await pkgCol.model.create(
      {
        package_code: input.package_code,
        product_code: input.product_code,
        product_name: input.product_name,
        package_name: input.package_name,
        version: input.version,
        stage_stamp: stageStamp,
        status: 'draft',
        craft_folders_json: craftFolders,
        file_count: 0,
        owner_user_id: actorUid,
        owner_name: actor.name,
        created_by_user_id: actorUid,
        submitted_by_user_id: null,
        signoff_round: 0,
        sign_before_download: input.sign_before_download,
        lock_version: 1,
        stamped_digests_json: {},
        note: input.note ?? null,
        released_at: null,
      },
      tx ? { transaction: tx } : undefined,
    );

    return mapPackageRow(toPlainRow(created));
  });
}

export async function organizeCraftFolders(
  db: Database,
  rawInput: OrganizeCraftFoldersInput,
  actor: DrawingPkgActor,
): Promise<DrawingPackage> {
  const parsed = OrganizeCraftFoldersInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DrawingPkgError(
      'INVALID_INPUT',
      400,
      `工艺目录参数核验失败：${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }
  const actorUid = requireActorUserId(actor);
  const pkgCol = requireCollection(db, 'rd_plm_drawing_packages');

  return withDbTransaction(db, async (tx) => {
    const existingRow = await pkgCol.model.findOne({
      where: { package_code: parsed.data.package_code },
      ...buildLockQueryOptions(tx),
    });
    if (!existingRow) {
      throw new DrawingPkgError(
        'PACKAGE_NOT_FOUND',
        404,
        `未找到结构图纸发布包：${parsed.data.package_code}`,
      );
    }
    const pkg = mapPackageRow(toPlainRow(existingRow));
    assertCanManagePackage(pkg, actor, actorUid, '调整工艺子目录');

    if (pkg.status !== 'draft') {
      throw new DrawingPkgError(
        'PACKAGE_NOT_DRAFT',
        409,
        `仅草稿状态的图纸包可调整工艺子目录（当前状态：${pkg.status}）`,
      );
    }
    if (parsed.data.expected_lock_version !== pkg.lock_version) {
      throw new DrawingPkgError(
        'LOCK_VERSION_CONFLICT',
        409,
        `图纸包版本冲突：期望 lock_version=${parsed.data.expected_lock_version}，实际为 ${pkg.lock_version}`,
      );
    }

    const nextFolders = dedupeFolders(parsed.data.craft_folders);
    const res = await pkgCol.model.update(
      { craft_folders_json: nextFolders, lock_version: pkg.lock_version + 1 },
      {
        where: { package_code: pkg.package_code, lock_version: pkg.lock_version, status: 'draft' },
        ...(tx ? { transaction: tx } : {}),
      },
    );
    assertConditionalUpdateSucceeded(res, pkg.package_code, pkg.lock_version);

    const updated = await pkgCol.model.findOne({
      where: { package_code: pkg.package_code },
      ...(tx ? { transaction: tx } : {}),
    });
    return mapPackageRow(toPlainRow(updated));
  });
}

export const MAX_DRAWING_UPLOAD_BYTES = 50 * 1024 * 1024;

export interface DrawingFileClassification {
  file_category: PlmVaultFileCategory;
  cad_format: string;
  mime_type: string;
  cad_tool: string;
  discipline: 'structural' | 'hardware';
}

const ECAD_SCH_EXTS = new Set(['.dsn', '.schdoc']);
const ECAD_PCB_EXTS = new Set(['.brd', '.pcb', '.pcbdoc']);
const ECAD_GERBER_EXTS = new Set([
  '.gerber',
  '.gbr',
  '.pho',
  '.rep',
  '.drl',
  '.lst',
  '.gtl',
  '.gbl',
]);
const ARCHIVE_EXTS = new Set(['.rar', '.7z', '.zip', '.cry']);
const STRUCTURAL_3D_EXTS = new Set(['.step', '.stp']);
const STRUCTURAL_NATIVE_EXTS = new Set([
  '.sldprt',
  '.sldasm',
  '.prt',
  '.iges',
  '.igs',
  '.brep',
  '.stl',
  '.obj',
  '.dxf',
  '.dwg',
]);

const SCH_HINT_RE = /原理图|schematic|(?:^|[^a-z])sch(?:[^a-z]|$)/i;
const PCB_HINT_RE = /版图|layout|(?:^|[^a-z])pcb(?:[^a-z]|$)/i;
const GERBER_HINT_RE = /gerber|光绘|制板文件/i;
const ASSEMBLY_HINT_RE = /装配与坐标|坐标|位号|贴片|钢网|(?:^|[^a-z])(?:cpl|pnp|smt)(?:[^a-z]|$)|pick.?and.?place/i;
const FAB_SPEC_HINT_RE = /制板要求|制板说明|工艺要求|阻抗|叠层|stackup|fab.?spec/i;
const BOM_HINT_RE = /物料清单|(?:^|[^a-z])bom(?:[^a-z]|$)/i;

export function inferDrawingFileClassification(
  fileName: string,
  options: { explicitCadFormat?: string | null; craftSubfolder?: string | null } = {},
): DrawingFileClassification {
  const trimmedName = fileName.trim();
  const ext = path.extname(trimmedName).toLowerCase();
  const cadFormat = inferCadFormat(trimmedName, options.explicitCadFormat);
  const mimeType = SAFE_EXTENSION_MIME[ext] ?? 'application/octet-stream';
  const subfolder = (options.craftSubfolder ?? '').trim();
  const hintText = `${trimmedName} ${subfolder}`;

  let cadTool = 'CAD';
  if (ext === '.dsn' || ext === '.brd' || ext === '.pho' || ext === '.drl' || ext === '.rep' || ext === '.lst') {
    cadTool = 'Cadence';
  } else if (ext === '.schdoc' || ext === '.pcbdoc' || ext === '.pcb' || ext === '.gtl' || ext === '.gbl' || ext === '.gerber' || ext === '.gbr') {
    cadTool = 'Altium';
  } else if (STRUCTURAL_3D_EXTS.has(ext) || ext === '.sldprt' || ext === '.sldasm') {
    cadTool = 'SolidWorks';
  } else if (ext === '.prt') {
    cadTool = 'Creo';
  } else if (ext === '.dxf' || ext === '.dwg') {
    cadTool = 'AutoCAD';
  } else if (
    ARCHIVE_EXTS.has(ext) ||
    ext === '.docx' ||
    ext === '.pptx' ||
    ext === '.xlsx' ||
    ext === '.xls' ||
    ext === '.csv' ||
    ext === '.txt' ||
    ext === '.log'
  ) {
    cadTool = '通用文档';
  }

  // 1. Deterministic hardware ECAD extensions
  if (ECAD_SCH_EXTS.has(ext)) {
    return {
      file_category: 'ecad_sch',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'hardware',
    };
  }
  if (ECAD_PCB_EXTS.has(ext)) {
    return {
      file_category: 'ecad_pcb',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'hardware',
    };
  }
  if (ECAD_GERBER_EXTS.has(ext)) {
    return {
      file_category: 'ecad_gerber',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'hardware',
    };
  }

  // 2. Structural 3D / CAD extensions (100% backward compatible with existing structural drawings)
  if (STRUCTURAL_3D_EXTS.has(ext) || cadFormat === 'step') {
    return {
      file_category: 'step_3d',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'structural',
    };
  }
  if (STRUCTURAL_NATIVE_EXTS.has(ext)) {
    return {
      file_category: 'native_cad',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'structural',
    };
  }

  // 3. Hardware purpose inference by filename & subfolder (assembly / fab spec / gerber / sch / pcb)
  if (ASSEMBLY_HINT_RE.test(hintText)) {
    return {
      file_category: 'ecad_assembly',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'hardware',
    };
  }
  if (FAB_SPEC_HINT_RE.test(hintText)) {
    return {
      file_category: 'ecad_fab_spec',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'hardware',
    };
  }
  if (GERBER_HINT_RE.test(hintText)) {
    return {
      file_category: 'ecad_gerber',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'hardware',
    };
  }
  if (SCH_HINT_RE.test(hintText)) {
    return {
      file_category: 'ecad_sch',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'hardware',
    };
  }
  if (PCB_HINT_RE.test(hintText)) {
    return {
      file_category: 'ecad_pcb',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'hardware',
    };
  }

  // 4. Archives & encrypted packages (.rar / .7z / .cry / .zip)
  if (ARCHIVE_EXTS.has(ext)) {
    return {
      file_category: 'ecad_archive',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'hardware',
    };
  }

  // 5. Spreadsheets & BOM sheets
  if ((ext === '.xlsx' || ext === '.xls' || ext === '.csv') && BOM_HINT_RE.test(hintText)) {
    return {
      file_category: 'bom_sheet',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'structural',
    };
  }

  // 6. Standard 2D PDF drawings (100% backward compatible with existing structural drawings)
  if (cadFormat === 'pdf' || ext === '.pdf') {
    return {
      file_category: 'pdf_2d',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'structural',
    };
  }

  // 7. Office / text / image general documents
  if (
    ext === '.docx' ||
    ext === '.pptx' ||
    ext === '.xlsx' ||
    ext === '.xls' ||
    ext === '.csv' ||
    ext === '.txt' ||
    ext === '.log' ||
    ext === '.png' ||
    ext === '.jpg' ||
    ext === '.jpeg' ||
    ext === '.svg'
  ) {
    return {
      file_category: 'doc_other',
      cad_format: cadFormat,
      mime_type: mimeType,
      cad_tool: cadTool,
      discipline: 'structural',
    };
  }

  return {
    file_category: 'native_cad',
    cad_format: cadFormat,
    mime_type: mimeType,
    cad_tool: cadTool,
    discipline: 'structural',
  };
}

export function verifyReadOnlyLock(
  storage: VaultStorageAdapter,
  storageKey: string,
  lockResult: boolean,
): void {
  if (!lockResult) {
    throw new DrawingPkgError(
      'VAULT_LOCK_VERIFICATION_FAILED',
      500,
      `受控非 PDF 源文件只读锁盘（0444）失败：${storageKey}`,
      { storageKey },
    );
  }
  if (typeof storage.resolveLocalPath === 'function' && process.platform !== 'win32') {
    const localPath = storage.resolveLocalPath(storageKey);
    const mode = statSync(localPath).mode & 0o777;
    if ((mode & 0o222) !== 0) {
      throw new DrawingPkgError(
        'VAULT_LOCK_VERIFICATION_FAILED',
        500,
        `受控非 PDF 源文件只读锁盘核查未通过（期望 0444，实际 0${mode.toString(8)}）：${storageKey}`,
        { storageKey, mode },
      );
    }
  }
}

function decodeDrawingBase64Payload(rawBase64: string, cadFormat: string): Buffer {
  const cleaned = rawBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned) {
    throw new DrawingPkgError('INVALID_FILE_CONTENT', 400, '上传的图档内容为空');
  }
  const estBytes = Math.floor((cleaned.length * 3) / 4);
  if (estBytes > MAX_DRAWING_UPLOAD_BYTES + 1024) {
    throw new DrawingPkgError(
      'FILE_TOO_LARGE',
      413,
      `图档文件大小超出 50MB 单文件上限`,
      { maxBytes: MAX_DRAWING_UPLOAD_BYTES },
    );
  }
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length === 0) {
    throw new DrawingPkgError('INVALID_FILE_CONTENT', 400, '图档 Base64 解码结果为空');
  }
  if (buf.length > MAX_DRAWING_UPLOAD_BYTES) {
    throw new DrawingPkgError(
      'FILE_TOO_LARGE',
      413,
      `图档文件大小 ${buf.length} 字节，超出 50MB 单文件上限`,
      { maxBytes: MAX_DRAWING_UPLOAD_BYTES, actualBytes: buf.length },
    );
  }
  if (cadFormat === 'pdf' && buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new DrawingPkgError(
      'INVALID_PDF_CONTENT',
      400,
      'PDF 图档文件头校验失败（缺少 %PDF- 魔数），禁止挂接伪造 PDF',
    );
  }
  return buf;
}

export async function attachDrawingFile(
  db: Database,
  packageCode: string,
  rawInput: AttachDrawingFileInput,
  actor: DrawingPkgActor,
  storage?: VaultStorageAdapter,
): Promise<DrawingPackageFile> {
  const parsed = AttachDrawingFileInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DrawingPkgError(
      'INVALID_INPUT',
      400,
      `图档附件参数核验失败：${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }
  const actorUid = requireActorUserId(actor);
  const pkgCol = requireCollection(db, 'rd_plm_drawing_packages');
  const fileCol = requireCollection(db, 'rd_plm_files');

  const input = parsed.data;
  const fileExt = path.extname(input.file_name.trim()).toLowerCase();
  if (!fileExt || !ALLOWED_VAULT_EXTENSIONS.has(fileExt)) {
    throw new DrawingPkgError(
      'INVALID_FILE_EXTENSION',
      400,
      `不支持的图档文件扩展名：${fileExt || '(无扩展名)'}`,
      { allowedExtensions: Array.from(ALLOWED_VAULT_EXTENSIONS) },
    );
  }
  const classification = inferDrawingFileClassification(input.file_name, {
    explicitCadFormat: input.cad_format,
    craftSubfolder: input.craft_subfolder,
  });
  const cadFormat = classification.cad_format;
  let decodedBuffer: Buffer | null = null;
  let effectiveSizeBytes = input.size_bytes;
  let effectiveSha256 = input.sha256;

  if (typeof input.content_base64 === 'string' && input.content_base64.trim().length > 0) {
    decodedBuffer = decodeDrawingBase64Payload(input.content_base64, cadFormat);
    effectiveSizeBytes = decodedBuffer.length;
    effectiveSha256 = createHash('sha256').update(decodedBuffer).digest('hex');
  }

  return withDbTransaction(db, async (tx) => {
    const pkgRow = await pkgCol.model.findOne({
      where: { package_code: packageCode },
      ...buildLockQueryOptions(tx),
    });
    if (!pkgRow) {
      throw new DrawingPkgError('PACKAGE_NOT_FOUND', 404, `未找到结构图纸发布包：${packageCode}`);
    }
    const pkg = mapPackageRow(toPlainRow(pkgRow));
    assertCanManagePackage(pkg, actor, actorUid, '追加结构图档');

    if (pkg.status !== 'draft') {
      throw new DrawingPkgError(
        'PACKAGE_NOT_DRAFT',
        409,
        `图纸包离开草稿状态后禁止追加文件（当前状态：${pkg.status}）`,
      );
    }
    if (
      parsed.data.expected_lock_version !== undefined &&
      parsed.data.expected_lock_version !== pkg.lock_version
    ) {
      throw new DrawingPkgError(
        'LOCK_VERSION_CONFLICT',
        409,
        `图纸包版本冲突：期望 lock_version=${parsed.data.expected_lock_version}，实际为 ${pkg.lock_version}`,
      );
    }

    const fileId = input.file_id ?? `DRW-${randomUUID().slice(0, 12).toUpperCase()}`;
    const canonicalStorageKey = buildCanonicalSourceStorageKey(
      pkg.package_code,
      fileId,
      input.file_name,
    );

    const existingFile = await fileCol.model.findOne({
      where: { file_id: fileId },
      ...(tx ? { transaction: tx } : {}),
    });
    if (existingFile) {
      throw new DrawingPkgError('DUPLICATE_FILE_ID', 409, `图档 ID 已存在：${fileId}`);
    }

    // P1-2: Persist real binary bytes to vault storage so downstream pdf-lib stamping never hits 422 SOURCE_PDF_MISSING
    // For non-PDF source files, enforce immediate 0444 read-only disk lock + verification.
    if (decodedBuffer) {
      if (!storage) {
        throw new DrawingPkgError(
          'VAULT_STORAGE_UNAVAILABLE',
          500,
          '受控电子仓存储适配器未就绪，无法落盘图档文件',
        );
      }
      await storage.putObject(canonicalStorageKey, decodedBuffer);
      if (cadFormat !== 'pdf') {
        const locked = await storage.lockReadOnly(canonicalStorageKey);
        verifyReadOnlyLock(storage, canonicalStorageKey, locked);
      }
    }

    const created = await fileCol.model.create(
      {
        file_id: fileId,
        sap_code: input.sap_code ?? pkg.product_code,
        file_name: input.file_name,
        file_category: classification.file_category,
        cad_tool: classification.cad_tool,
        mime_type: classification.mime_type,
        version: input.version,
        size_bytes: effectiveSizeBytes,
        sha256: effectiveSha256,
        storage_key: canonicalStorageKey,
        lifecycle: 'WIP',
        uploaded_by: actor.name,
        uploaded_by_user_id: actorUid,
        uploaded_at: new Date(),
        drawing_package_id: pkg.package_code,
        craft_subfolder: input.craft_subfolder,
        drawing_no: input.drawing_no ?? null,
        cad_format: cadFormat,
        stamp_level: 'none',
        stamped_storage_path: null,
        signoff_locked: pkg.sign_before_download,
        legacy_source_id: input.legacy_source_id ?? null,
      },
      tx ? { transaction: tx } : undefined,
    );

    const nextFolders = dedupeFolders([...pkg.craft_folders, input.craft_subfolder]);
    const res = await pkgCol.model.update(
      {
        craft_folders_json: nextFolders,
        file_count: pkg.file_count + 1,
        lock_version: pkg.lock_version + 1,
      },
      {
        where: { package_code: pkg.package_code, lock_version: pkg.lock_version, status: 'draft' },
        ...(tx ? { transaction: tx } : {}),
      },
    );
    assertConditionalUpdateSucceeded(res, pkg.package_code, pkg.lock_version);

    return mapDrawingFileRow(toPlainRow(created), pkg.stamped_digests);
  });
}
