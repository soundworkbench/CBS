import type { Database } from '@nocobase/database';
import {
  DecideSignoffInputSchema,
  type DecideSignoffInput,
  type DownloadAuthorizationResult,
  type DrawingPackage,
  type DrawingPackageFile,
  type DrawingPackageStatus,
  type PackageSignoff,
  type ReleaseDrawingPackageResponse,
  type ServerStampReceipt,
  type StampedFileSummary,
  SubmitSignoffInputSchema,
  type SubmitSignoffInput,
} from '../../shared/drawing-pkg/index.js';
import {
  assertCanManagePackage,
  assertDownloadAllowed,
  type AssertDownloadOptions,
  assertSafeRelativeStoragePath,
  buildCanonicalStampedStoragePath,
  buildLockQueryOptions,
  type DrawingPkgActor,
  DrawingPkgError,
  filterCurrentRoundSignoffs,
  isPdfDrawing,
  mapDrawingFileRow,
  mapPackageRow,
  mapSignoffRow,
  requireActorUserId,
  requireCollection,
  toPlainRow,
  withDbTransaction,
} from './drawing-package-helpers.js';
import { sha256Hex, stampDrawingPdf } from './pdf-red-stamp.js';

export interface DrawingPkgStorageIO {
  readSourcePdf?: (file: DrawingPackageFile) => Promise<Uint8Array | Buffer | null>;
  writeStampedPdf?: (
    file: DrawingPackageFile,
    stampedBytes: Uint8Array,
    suggestedStoragePath: string,
  ) => Promise<string>;
  lockNonPdfSource?: (file: DrawingPackageFile) => Promise<boolean>;
}

export interface ReleasePackageOptions {
  stampedDate?: string;
  expectedLockVersion?: number;
}

export function assertConditionalUpdateSucceeded(
  updateResult: unknown,
  packageCode: string,
  expectedLock: number,
): void {
  const affected = Array.isArray(updateResult)
    ? Number(updateResult[0] ?? 0)
    : Number(updateResult ?? 0);
  if (affected <= 0) {
    throw new DrawingPkgError(
      'LOCK_VERSION_CONFLICT',
      409,
      `图纸包 ${packageCode} 状态已并发变更（期望 lock_version=${expectedLock}），请刷新后重试`,
    );
  }
}

export async function submitPackageForSignoff(
  db: Database,
  rawInput: SubmitSignoffInput,
  actor: DrawingPkgActor,
): Promise<{ package: DrawingPackage; signoffs: PackageSignoff[] }> {
  const parsed = SubmitSignoffInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DrawingPkgError(
      'INVALID_INPUT',
      400,
      `提交会签参数核验失败：${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }
  const actorUid = requireActorUserId(actor);
  const pkgCol = requireCollection(db, 'rd_plm_drawing_packages');
  const signoffCol = requireCollection(db, 'rd_plm_package_signoffs');

  return withDbTransaction(db, async (tx) => {
    const pkgRow = await pkgCol.model.findOne({
      where: { package_code: parsed.data.package_code },
      ...buildLockQueryOptions(tx),
    });
    if (!pkgRow) {
      throw new DrawingPkgError(
        'PACKAGE_NOT_FOUND',
        404,
        `未找到结构图纸发布包：${parsed.data.package_code}`,
      );
    }
    const pkg = mapPackageRow(toPlainRow(pkgRow));

    // Only package creator/owner or explicit doc-control/admin may submit
    assertCanManagePackage(pkg, actor, actorUid, '提交图纸包会签');

    if (pkg.status !== 'draft') {
      throw new DrawingPkgError(
        'INVALID_PACKAGE_TRANSITION',
        409,
        `仅草稿状态的图纸包可发起会签（当前状态：${pkg.status}）`,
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

    // Strict SoD at submit time: neither submitter, creator, nor owner may be listed as a signer
    const prohibitedSigners = new Set(
      [actorUid, pkg.created_by_user_id, pkg.owner_user_id].filter(Boolean),
    );
    const conflictSigner = parsed.data.signers.find((s) =>
      prohibitedSigners.has(s.signer_user_id.trim()),
    );
    if (conflictSigner) {
      throw new DrawingPkgError(
        'SOD_SIGNER_CONFLICT',
        400,
        `职责分离核验未通过：会签名单不可包含发包创建人、负责人或提交人（冲突用户：${conflictSigner.signer_user_id}）`,
        { package_code: pkg.package_code, conflict_user_id: conflictSigner.signer_user_id },
      );
    }

    // Preserve prior rounds by incrementing signoff_round (never destroy history)
    const nextRound = pkg.signoff_round + 1;
    const res = await pkgCol.model.update(
      {
        status: 'in_signoff',
        submitted_by_user_id: actorUid,
        signoff_round: nextRound,
        lock_version: pkg.lock_version + 1,
      },
      {
        where: { package_code: pkg.package_code, lock_version: pkg.lock_version, status: 'draft' },
        ...(tx ? { transaction: tx } : {}),
      },
    );
    assertConditionalUpdateSucceeded(res, pkg.package_code, pkg.lock_version);

    const createdSignoffs: PackageSignoff[] = [];
    for (const signer of parsed.data.signers) {
      const row = await signoffCol.model.create(
        {
          package_id: pkg.package_code,
          round: nextRound,
          signer_role: signer.signer_role,
          signer_user_id: signer.signer_user_id,
          signer_name: signer.signer_name,
          decision: 'pending',
          comment: null,
          signed_at: null,
          scope_keyword: signer.scope_keyword ?? null,
        },
        tx ? { transaction: tx } : undefined,
      );
      createdSignoffs.push(mapSignoffRow(toPlainRow(row)));
    }

    const updatedRow = await pkgCol.model.findOne({
      where: { package_code: pkg.package_code },
      ...(tx ? { transaction: tx } : {}),
    });
    return {
      package: mapPackageRow(toPlainRow(updatedRow)),
      signoffs: createdSignoffs,
    };
  });
}

export async function decidePackageSignoff(
  db: Database,
  rawInput: DecideSignoffInput,
  actor: DrawingPkgActor,
): Promise<{ package: DrawingPackage; signoff: PackageSignoff; signoffs: PackageSignoff[] }> {
  const parsed = DecideSignoffInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DrawingPkgError(
      'INVALID_INPUT',
      400,
      `会签决策参数核验失败：${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }
  const actorUid = requireActorUserId(actor);
  const pkgCol = requireCollection(db, 'rd_plm_drawing_packages');
  const signoffCol = requireCollection(db, 'rd_plm_package_signoffs');

  return withDbTransaction(db, async (tx) => {
    const pkgRow = await pkgCol.model.findOne({
      where: { package_code: parsed.data.package_code },
      ...buildLockQueryOptions(tx),
    });
    if (!pkgRow) {
      throw new DrawingPkgError(
        'PACKAGE_NOT_FOUND',
        404,
        `未找到结构图纸发布包：${parsed.data.package_code}`,
      );
    }
    const pkg = mapPackageRow(toPlainRow(pkgRow));

    if (pkg.status !== 'in_signoff') {
      throw new DrawingPkgError(
        'PACKAGE_NOT_IN_SIGNOFF',
        409,
        `图纸包当前不在会签中（当前状态：${pkg.status}）`,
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

    // Strict Separation of Duties (SoD): creator, owner, AND submitter cannot decide
    if (
      (pkg.created_by_user_id && actorUid === pkg.created_by_user_id) ||
      (pkg.owner_user_id && actorUid === pkg.owner_user_id) ||
      (pkg.submitted_by_user_id && actorUid === pkg.submitted_by_user_id)
    ) {
      throw new DrawingPkgError(
        'SOD_SELF_APPROVAL_FORBIDDEN',
        403,
        `职责分离核验未通过：图纸包 ${pkg.package_code} 创建人、负责人或提交人（${actorUid}）禁止审批本包会签`,
        {
          package_code: pkg.package_code,
          actor_user_id: actorUid,
          created_by_user_id: pkg.created_by_user_id,
          submitted_by_user_id: pkg.submitted_by_user_id,
        },
      );
    }

    const roundRows = await signoffCol.model.findAll({
      where: { package_id: pkg.package_code },
      order: [['id', 'ASC']],
      ...(tx ? { transaction: tx } : {}),
    });
    const currentRoundSignoffs = filterCurrentRoundSignoffs(
      roundRows.map((r: unknown) => mapSignoffRow(toPlainRow(r))),
      pkg.signoff_round,
    );

    const target = currentRoundSignoffs.find((s) =>
      parsed.data.signoff_id !== undefined
        ? s.id === parsed.data.signoff_id
        : s.signer_user_id === actorUid,
    );
    if (!target) {
      throw new DrawingPkgError(
        'SIGNOFF_RECORD_NOT_FOUND',
        404,
        `未找到当前用户（${actorUid}）在图纸包 ${pkg.package_code} 当前轮次的会签记录`,
      );
    }
    if (target.signer_user_id !== actorUid) {
      throw new DrawingPkgError(
        'SIGNER_MISMATCH',
        403,
        `无权代签他人会签节点：期望会签人 ${target.signer_user_id}，当前用户 ${actorUid}`,
      );
    }
    if (target.decision !== 'pending') {
      throw new DrawingPkgError(
        'SIGNOFF_ALREADY_DECIDED',
        409,
        `该会签节点已完成决策（${target.decision}），禁止重复修改`,
      );
    }

    const now = new Date();
    const whereTarget =
      target.id !== undefined
        ? { id: target.id, decision: 'pending' }
        : {
            package_id: pkg.package_code,
            round: target.round,
            signer_user_id: actorUid,
            decision: 'pending',
          };

    const signoffUpdate = await signoffCol.model.update(
      { decision: parsed.data.decision, comment: parsed.data.comment ?? null, signed_at: now },
      { where: whereTarget, ...(tx ? { transaction: tx } : {}) },
    );
    assertConditionalUpdateSucceeded(signoffUpdate, pkg.package_code, pkg.lock_version);

    const refreshedRows = await signoffCol.model.findAll({
      where: { package_id: pkg.package_code },
      order: [['id', 'ASC']],
      ...(tx ? { transaction: tx } : {}),
    });
    const refreshedCurrent = filterCurrentRoundSignoffs(
      refreshedRows.map((r: unknown) => mapSignoffRow(toPlainRow(r))),
      pkg.signoff_round,
    );
    const updatedSignoff =
      refreshedCurrent.find((s) =>
        target.id !== undefined ? s.id === target.id : s.signer_user_id === actorUid,
      ) ?? {
        ...target,
        decision: parsed.data.decision,
        comment: parsed.data.comment ?? null,
        signed_at: now.toISOString(),
      };

    let nextStatus: DrawingPackageStatus = pkg.status;
    if (parsed.data.decision === 'rejected') {
      nextStatus = 'draft';
    } else if (
      refreshedCurrent.length > 0 &&
      refreshedCurrent.every((s) => s.decision === 'approved')
    ) {
      nextStatus = 'approved';
    }

    const pkgUpdate = await pkgCol.model.update(
      { status: nextStatus, lock_version: pkg.lock_version + 1 },
      {
        where: {
          package_code: pkg.package_code,
          lock_version: pkg.lock_version,
          status: 'in_signoff',
        },
        ...(tx ? { transaction: tx } : {}),
      },
    );
    assertConditionalUpdateSucceeded(pkgUpdate, pkg.package_code, pkg.lock_version);

    if (nextStatus === 'approved') {
      const fileCol = db.getCollection('rd_plm_files');
      if (fileCol) {
        await fileCol.model.update(
          { signoff_locked: false },
          { where: { drawing_package_id: pkg.package_code }, ...(tx ? { transaction: tx } : {}) },
        );
      }
    }

    const finalPkgRow = await pkgCol.model.findOne({
      where: { package_code: pkg.package_code },
      ...(tx ? { transaction: tx } : {}),
    });
    return {
      package: mapPackageRow(toPlainRow(finalPkgRow)),
      signoff: updatedSignoff,
      signoffs: refreshedCurrent,
    };
  });
}

export async function releaseDrawingPackage(
  db: Database,
  packageCode: string,
  actor: DrawingPkgActor,
  storageIO: DrawingPkgStorageIO = {},
  optionsOrDate?: string | ReleasePackageOptions,
): Promise<ReleaseDrawingPackageResponse> {
  const actorUid = requireActorUserId(actor);
  const opts: ReleasePackageOptions =
    typeof optionsOrDate === 'string' ? { stampedDate: optionsOrDate } : (optionsOrDate ?? {});

  const pkgCol = requireCollection(db, 'rd_plm_drawing_packages');
  const signoffCol = requireCollection(db, 'rd_plm_package_signoffs');
  const fileCol = db.getCollection('rd_plm_files');

  const snapshotRow = await pkgCol.model.findOne({ where: { package_code: packageCode } });
  if (!snapshotRow) {
    throw new DrawingPkgError('PACKAGE_NOT_FOUND', 404, `未找到结构图纸发布包：${packageCode}`);
  }
  const snapshotPkg = mapPackageRow(toPlainRow(snapshotRow));
  assertCanManagePackage(snapshotPkg, actor, actorUid, '签发受控图纸包');

  if (snapshotPkg.status !== 'approved') {
    throw new DrawingPkgError(
      'PACKAGE_NOT_APPROVED',
      409,
      `仅全部会签批准（approved）后的图纸包可执行受控签发与盖章（当前状态：${snapshotPkg.status}）`,
    );
  }
  if (
    opts.expectedLockVersion !== undefined &&
    opts.expectedLockVersion !== snapshotPkg.lock_version
  ) {
    throw new DrawingPkgError(
      'LOCK_VERSION_CONFLICT',
      409,
      `图纸包版本冲突：期望 lock_version=${opts.expectedLockVersion}，实际为 ${snapshotPkg.lock_version}`,
    );
  }

  const allSignoffRows = await signoffCol.model.findAll({
    where: { package_id: snapshotPkg.package_code },
    order: [['id', 'ASC']],
  });
  const currentSignoffs = filterCurrentRoundSignoffs(
    allSignoffRows.map((r: unknown) => mapSignoffRow(toPlainRow(r))),
    snapshotPkg.signoff_round,
  );
  if (currentSignoffs.length === 0 || !currentSignoffs.every((s) => s.decision === 'approved')) {
    throw new DrawingPkgError(
      'SIGNOFF_INCOMPLETE',
      409,
      `图纸包 ${snapshotPkg.package_code} 当前轮次会签尚未全员批准，禁止签发盖章`,
    );
  }

  const fileRows = fileCol
    ? await fileCol.model.findAll({
        where: { drawing_package_id: snapshotPkg.package_code },
        order: [['id', 'ASC']],
      })
    : [];
  const files = fileRows.map((r: unknown) =>
    mapDrawingFileRow(toPlainRow(r), snapshotPkg.stamped_digests),
  );

  // Stage 1: Stamp all PDFs strictly from real source buffers (NEVER fabricate a fake PDF!)
  const stampedSummaries: StampedFileSummary[] = [];
  const nextDigests: Record<string, ServerStampReceipt> = {
    ...(snapshotPkg.stamped_digests ?? {}),
  };

  for (const file of files) {
    if (!isPdfDrawing(file)) {
      if (storageIO.lockNonPdfSource && file.storage_key) {
        await storageIO.lockNonPdfSource(file);
      }
      continue;
    }

    if (!storageIO.readSourcePdf) {
      throw new DrawingPkgError(
        'SOURCE_PDF_MISSING',
        422,
        `缺少真实源 PDF 读取器，拒绝为图档 ${file.file_id}（${file.file_name}）生成伪造样张`,
      );
    }
    const sourceBytes = await storageIO.readSourcePdf(file);
    if (!sourceBytes || sourceBytes.byteLength === 0) {
      throw new DrawingPkgError(
        'SOURCE_PDF_MISSING',
        422,
        `未读取到图档 ${file.file_id}（${file.file_name}）的真实源 PDF 内容，已终止签发`,
      );
    }

    const rawBytes =
      sourceBytes instanceof Uint8Array ? sourceBytes : new Uint8Array(sourceBytes);
    const sourceSha = sha256Hex(rawBytes);

    // Server-side idempotency receipt check (never trusts untrusted PDF keywords)
    const existingReceipt = nextDigests[file.file_id];
    if (
      existingReceipt &&
      existingReceipt.stage_stamp === snapshotPkg.stage_stamp &&
      existingReceipt.source_sha256 === sourceSha &&
      existingReceipt.stamped_storage_path
    ) {
      stampedSummaries.push({
        file_id: file.file_id,
        file_name: file.file_name,
        stamp_level: snapshotPkg.stage_stamp,
        stamped_storage_path: existingReceipt.stamped_storage_path,
        source_sha256: existingReceipt.source_sha256,
        stamped_sha256: existingReceipt.stamped_sha256,
        sha256: existingReceipt.stamped_sha256,
        page_count: existingReceipt.page_count,
        already_stamped: true,
      });
      continue;
    }

    const stamped = await stampDrawingPdf(rawBytes, {
      stageStamp: snapshotPkg.stage_stamp,
      packageCode: snapshotPkg.package_code,
      version: snapshotPkg.version,
      productCode: snapshotPkg.product_code,
      stampedDate: opts.stampedDate,
    });

    const canonicalStampedPath = buildCanonicalStampedStoragePath(
      snapshotPkg.package_code,
      file.file_id,
      snapshotPkg.stage_stamp,
    );
    const persistedPath = assertSafeRelativeStoragePath(
      storageIO.writeStampedPdf
        ? await storageIO.writeStampedPdf(file, stamped.bytes, canonicalStampedPath)
        : canonicalStampedPath,
    );

    nextDigests[file.file_id] = {
      file_id: file.file_id,
      stage_stamp: snapshotPkg.stage_stamp,
      source_sha256: stamped.sourceSha256,
      stamped_sha256: stamped.sha256,
      stamped_storage_path: persistedPath,
      page_count: stamped.pageCount,
      stamped_at: new Date().toISOString(),
    };

    stampedSummaries.push({
      file_id: file.file_id,
      file_name: file.file_name,
      stamp_level: snapshotPkg.stage_stamp,
      stamped_storage_path: persistedPath,
      source_sha256: stamped.sourceSha256,
      stamped_sha256: stamped.sha256,
      sha256: stamped.sha256,
      page_count: stamped.pageCount,
      already_stamped: false,
    });
  }

  // Stage 2: Atomic DB persistence with conditional lock_version
  const releasedPackage = await withDbTransaction(db, async (tx) => {
    const lockedRow = await pkgCol.model.findOne({
      where: { package_code: snapshotPkg.package_code },
      ...buildLockQueryOptions(tx),
    });
    if (!lockedRow) {
      throw new DrawingPkgError('PACKAGE_NOT_FOUND', 404, `未找到结构图纸发布包：${packageCode}`);
    }
    const lockedPkg = mapPackageRow(toPlainRow(lockedRow));
    if (lockedPkg.status !== 'approved' || lockedPkg.lock_version !== snapshotPkg.lock_version) {
      throw new DrawingPkgError(
        'LOCK_VERSION_CONFLICT',
        409,
        `图纸包 ${packageCode} 在盖章期间已发生并发变更，请重新签发`,
      );
    }

    if (fileCol) {
      for (const file of files) {
        const receipt = nextDigests[file.file_id];
        await fileCol.model.update(
          receipt
            ? {
                stamp_level: snapshotPkg.stage_stamp,
                stamped_storage_path: receipt.stamped_storage_path,
                signoff_locked: false,
                lifecycle: '已发布',
              }
            : { signoff_locked: false, lifecycle: '已发布' },
          { where: { file_id: file.file_id }, ...(tx ? { transaction: tx } : {}) },
        );
      }
    }

    const res = await pkgCol.model.update(
      {
        status: 'released',
        released_at: new Date(),
        stamped_digests_json: nextDigests,
        lock_version: lockedPkg.lock_version + 1,
      },
      {
        where: {
          package_code: lockedPkg.package_code,
          lock_version: lockedPkg.lock_version,
          status: 'approved',
        },
        ...(tx ? { transaction: tx } : {}),
      },
    );
    assertConditionalUpdateSucceeded(res, lockedPkg.package_code, lockedPkg.lock_version);

    const finalRow = await pkgCol.model.findOne({
      where: { package_code: lockedPkg.package_code },
      ...(tx ? { transaction: tx } : {}),
    });
    return mapPackageRow(toPlainRow(finalRow));
  });

  return {
    package: releasedPackage,
    stamped_files: stampedSummaries,
  };
}

export async function authorizePackageFileDownload(
  db: Database,
  packageCode: string,
  fileId: string,
  actor: DrawingPkgActor,
  options: AssertDownloadOptions = {},
): Promise<{
  authorization: DownloadAuthorizationResult;
  package: DrawingPackage;
  file: DrawingPackageFile;
  preferredStoragePath: string;
}> {
  const pkgCol = requireCollection(db, 'rd_plm_drawing_packages');
  const pkgRow = await pkgCol.model.findOne({ where: { package_code: packageCode } });
  if (!pkgRow) {
    throw new DrawingPkgError('PACKAGE_NOT_FOUND', 404, `未找到结构图纸发布包：${packageCode}`);
  }
  const pkg = mapPackageRow(toPlainRow(pkgRow));

  const signoffCol = db.getCollection('rd_plm_package_signoffs');
  const signoffRows = signoffCol
    ? await signoffCol.model.findAll({ where: { package_id: pkg.package_code }, order: [['id', 'ASC']] })
    : [];
  const currentSignoffs = filterCurrentRoundSignoffs(
    signoffRows.map((r: unknown) => mapSignoffRow(toPlainRow(r))),
    pkg.signoff_round,
  );

  const authorization = assertDownloadAllowed(pkg, currentSignoffs, actor, options);

  const fileCol = requireCollection(db, 'rd_plm_files');
  const fileRow = await fileCol.model.findOne({
    where: { drawing_package_id: pkg.package_code, file_id: fileId },
  });
  if (!fileRow) {
    throw new DrawingPkgError(
      'DRAWING_FILE_NOT_FOUND',
      404,
      `图纸包 ${packageCode} 中未找到图档：${fileId}`,
    );
  }
  const file = mapDrawingFileRow(toPlainRow(fileRow), pkg.stamped_digests);
  const preferredStoragePath = assertSafeRelativeStoragePath(
    file.stamped_storage_path || file.storage_key,
  );
  return { authorization, package: pkg, file, preferredStoragePath };
}
