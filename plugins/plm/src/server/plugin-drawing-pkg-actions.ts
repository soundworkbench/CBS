import {
  checkPreviewRequest,
  probeLocalEncryptedPreview,
  sendTerminalEncryptedPreview,
  servePreview,
} from './preview/response';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  getActorFromContext,
  getQueryString,
  getRequestBody,
  requireWorkbenchWriteAccess,
  resolveEffectiveRoleNames,
  sendError,
} from './auth-helpers';
import {
  attachDrawingFile,
  authorizePackageFileDownload,
  createDrawingPackage,
  decidePackageSignoff,
  DrawingPkgError,
  getDrawingPackageDetail,
  listDrawingPackages,
  organizeCraftFolders,
  releaseDrawingPackage,
  submitPackageForSignoff,
  verifyReadOnlyLock,
  type DrawingPkgActor,
  type DrawingPkgStorageIO,
} from './drawing-pkg/index';
import { mustForceAttachment, SAFE_EXTENSION_MIME } from './plm/vault-common';
import {
  handleActionError,
  parseOptionalBoolean,
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from './plugin-action-helpers';
import { createVaultStorageAdapter, type VaultStorageAdapter } from './vault-storage-adapter';
import { buildDocReleasedPayload, type PlmDocReleasedEventPayload } from './qms-bridge';
import { toPlain } from './plm/common';

export const DRAWING_PKG_ACTION_NAMES = [
  'drawingPkgList',
  'drawingPkgDetail',
  'drawingPkgCreate',
  'drawingPkgAttachFile',
  'drawingPkgOrganizeFolders',
  'drawingPkgSubmitSignoff',
  'drawingPkgDecideSignoff',
  'drawingPkgRelease',
  'drawingPkgDownload',
] as const;

async function resolveDrawingPkgActor(
  ctx: ActionContext,
  db: Database,
): Promise<DrawingPkgActor> {
  const base = getActorFromContext(ctx);
  const roles = await resolveEffectiveRoleNames(ctx, db);
  return {
    ...base,
    roles,
  };
}

function inferDownloadMimeType(fileName: string, storagePath: string): string {
  const target = (storagePath || fileName).trim().toLowerCase();
  const ext = path.extname(target);
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.step' || ext === '.stp') return 'application/step';
  if (ext === '.dxf') return 'application/dxf';
  if (ext === '.dwg') return 'application/acad';
  if (ext && SAFE_EXTENSION_MIME[ext]) return SAFE_EXTENSION_MIME[ext];
  return 'application/octet-stream';
}

function setResponseHeader(ctx: ActionContext, name: string, value: string): void {
  if (typeof ctx.set === 'function') {
    ctx.set(name, value);
  } else {
    ctx.responseHeaders = ctx.responseHeaders ?? {};
    ctx.responseHeaders[name] = value;
  }
}

export interface CreateDrawingPkgActionsOptions {
  storageAdapter?: VaultStorageAdapter;
  onDocReleased?: (payload: PlmDocReleasedEventPayload) => Promise<void> | void;
}

export function createDrawingPkgActions(
  db: Database,
  options: CreateDrawingPkgActionsOptions = {},
): Record<string, ResourcerActionHandler> {
  const getStorage = () => options.storageAdapter ?? createVaultStorageAdapter();

  const buildStorageIO = (storage: VaultStorageAdapter): DrawingPkgStorageIO => ({
    async readSourcePdf(file) {
      if (!file.storage_key) return null;
      const present = await storage.exists(file.storage_key);
      if (!present) return null;
      return storage.getObject(file.storage_key);
    },
    async writeStampedPdf(_file, stampedBytes, suggestedStoragePath) {
      await storage.putObject(suggestedStoragePath, Buffer.from(stampedBytes));
      await storage.lockReadOnly(suggestedStoragePath);
      return suggestedStoragePath;
    },
    async lockNonPdfSource(file) {
      if (!file.storage_key) return false;
      const present = await storage.exists(file.storage_key);
      if (!present) return false;
      const locked = await storage.lockReadOnly(file.storage_key);
      verifyReadOnlyLock(storage, file.storage_key, locked);
      return true;
    },
  });

  return {
    drawingPkgList: async (ctx, next) => {
      try {
        sendJson(
          ctx,
          await listDrawingPackages(db, {
            product_code: getQueryString(ctx, 'product_code') ?? getQueryString(ctx, 'productCode'),
            status: getQueryString(ctx, 'status'),
            stage_stamp: getQueryString(ctx, 'stage_stamp') ?? getQueryString(ctx, 'stageStamp'),
            discipline: getQueryString(ctx, 'discipline'),
            purpose: getQueryString(ctx, 'purpose'),
            craft_folder: getQueryString(ctx, 'craft_folder') ?? getQueryString(ctx, 'craftFolder'),
            q: getQueryString(ctx, 'q'),
            limit: parseOptionalInt(getQueryString(ctx, 'limit')),
            offset: parseOptionalInt(getQueryString(ctx, 'offset')),
          }),
        );
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    drawingPkgDetail: async (ctx, next) => {
      try {
        const packageCode = String(
          getQueryString(ctx, 'package_code') ??
            getQueryString(ctx, 'packageCode') ??
            ctx.action?.params?.filterByTk ??
            '',
        ).trim();
        if (!packageCode) {
          sendError(ctx, 400, 'INVALID_INPUT', '缺少必填查询参数 package_code');
          await next();
          return;
        }
        const actor = await resolveDrawingPkgActor(ctx, db);
        sendJson(ctx, await getDrawingPackageDetail(db, packageCode, actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    drawingPkgCreate: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '创建结构图纸发布包');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const actor: DrawingPkgActor = { ...auth.actor, roles: auth.roles };
        const created = await createDrawingPackage(db, body as any, actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    drawingPkgAttachFile: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '挂接图纸文件');
        if (!auth.ok) {
          await next();
          return;
        }
        const rawBody = getRequestBody(ctx);
        const packageCode = String(
          getQueryString(ctx, 'package_code') ??
            getQueryString(ctx, 'packageCode') ??
            rawBody.package_code ??
            '',
        ).trim();
        if (!packageCode) {
          sendError(ctx, 400, 'INVALID_INPUT', '缺少必填参数 package_code');
          await next();
          return;
        }
        const { package_code: _ignored, ...filePayload } = rawBody;
        const actor: DrawingPkgActor = { ...auth.actor, roles: auth.roles };
        const attached = await attachDrawingFile(
          db,
          packageCode,
          filePayload as any,
          actor,
          getStorage(),
        );
        sendJson(ctx, attached, 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    drawingPkgOrganizeFolders: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '整理图纸包工艺目录');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const actor: DrawingPkgActor = { ...auth.actor, roles: auth.roles };
        sendJson(ctx, await organizeCraftFolders(db, body as any, actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    drawingPkgSubmitSignoff: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '提交图纸包会签');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const actor: DrawingPkgActor = { ...auth.actor, roles: auth.roles };
        sendJson(ctx, await submitPackageForSignoff(db, body as any, actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    drawingPkgDecideSignoff: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '审批图纸包会签');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const actor: DrawingPkgActor = { ...auth.actor, roles: auth.roles };
        sendJson(ctx, await decidePackageSignoff(db, body as any, actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    drawingPkgRelease: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '签发并盖章发布图纸包');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const packageCode = String(
          body.package_code ??
            getQueryString(ctx, 'package_code') ??
            ctx.action?.params?.filterByTk ??
            '',
        ).trim();
        if (!packageCode) {
          sendError(ctx, 400, 'INVALID_INPUT', '缺少必填参数 package_code');
          await next();
          return;
        }
        const actor: DrawingPkgActor = { ...auth.actor, roles: auth.roles };
        const storage = getStorage();
        const result = await releaseDrawingPackage(
          db,
          packageCode,
          actor,
          buildStorageIO(storage),
          {
            stampedDate: typeof body.stamped_date === 'string' ? body.stamped_date : undefined,
            expectedLockVersion:
              typeof body.expected_lock_version === 'number'
                ? body.expected_lock_version
                : undefined,
          },
        );
        if (options.onDocReleased) {
          const fileCol = db.getCollection('rd_plm_files');
          const pkgFiles = fileCol?.model
            ? await fileCol.model.findAll({
                where: { drawing_package_id: result.package.package_code },
              })
            : [];
          const releasedAt = result.package.released_at ?? new Date().toISOString();
          for (const rawFile of pkgFiles) {
            const plain = toPlain(rawFile);
            if (String(plain.lifecycle ?? '') !== '已发布') continue;
            await options.onDocReleased(
              buildDocReleasedPayload(
                {
                  fileId: String(plain.file_id ?? ''),
                  docMasterId: plain.doc_master_id
                    ? String(plain.doc_master_id)
                    : `DOC-${String(plain.file_id ?? '')}`,
                  sapCode: String(plain.sap_code ?? result.package.product_code ?? ''),
                  fileName: String(plain.file_name ?? ''),
                  fileCategory: (String(plain.file_category ?? 'cad_2d') || 'cad_2d') as any,
                  version: String(plain.version ?? 'A.1'),
                  majorRev: String(plain.major_rev ?? 'A'),
                  minorIter: Number(plain.minor_iter ?? 1),
                  sha256: String(plain.sha256 ?? ''),
                  ecnNo: plain.ecn_no ? String(plain.ecn_no) : null,
                },
                {
                  releasedAt,
                  releasedBy: auth.actor.name,
                  drawingPackageCode: result.package.package_code,
                  source: 'drawing_pkg_release',
                },
              ),
            );
          }
        }
        sendJson(ctx, result);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    drawingPkgDownload: async (ctx, next) => {
      try {
        const packageCode = String(
          getQueryString(ctx, 'package_code') ?? getQueryString(ctx, 'packageCode') ?? '',
        ).trim();
        const fileId = String(
          getQueryString(ctx, 'file_id') ?? getQueryString(ctx, 'fileId') ?? '',
        ).trim();
        if (!packageCode || !fileId) {
          sendError(ctx, 400, 'INVALID_INPUT', '缺少必填查询参数 package_code 或 file_id');
          await next();
          return;
        }
        const inline = parseOptionalBoolean(getQueryString(ctx, 'inline')) === true;
        const actor = await resolveDrawingPkgActor(ctx, db);
        const preview = getQueryString(ctx, 'preview');
        if (preview !== undefined) checkPreviewRequest(ctx, actor.roles ?? [], preview);
        const authz = await authorizePackageFileDownload(db, packageCode, fileId, actor);

        const storage = getStorage();
        const mimeType = inferDownloadMimeType(authz.file.file_name, authz.preferredStoragePath);
        const baseName = path.basename(authz.file.file_name || `${fileId}.pdf`);
        const effectiveInline = inline && !mustForceAttachment(baseName);
        const disposition = `${effectiveInline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(baseName)}`;

        const resolveRead =
          typeof storage.resolveReadPath === 'function'
            ? storage.resolveReadPath.bind(storage)
            : typeof storage.resolveLocalPath === 'function'
              ? storage.resolveLocalPath.bind(storage)
              : null;
        let buffer: Buffer;
        if (resolveRead) {
          const localPath = resolveRead(authz.preferredStoragePath);
          if (!existsSync(localPath)) {
            throw new DrawingPkgError(
              'VAULT_BLOB_MISSING',
              404,
              `受控图纸实体缺失（${authz.preferredStoragePath}）`,
            );
          }
          if (preview === 'file' && !getQueryString(ctx, 'member')) {
            const probed = await probeLocalEncryptedPreview(localPath);
            if (probed.encrypted) {
              sendTerminalEncryptedPreview(ctx, probed.sizeBytes);
              await next();
              return;
            }
          }
          buffer = readFileSync(localPath);
        } else {
          buffer = await storage.getObject(authz.preferredStoragePath);
        }

        // On-read SHA-256 integrity verification (consistent with generic vault download)
        const isServingStamped = Boolean(
          authz.file.stamped_storage_path &&
            authz.preferredStoragePath === authz.file.stamped_storage_path,
        );
        const expectedSha256 = (
          isServingStamped ? (authz.file.stamped_sha256 ?? '') : (authz.file.sha256 ?? '')
        )
          .trim()
          .toLowerCase();
        const actualSha256 = createHash('sha256').update(buffer).digest('hex');
        if (preview !== undefined && actualSha256 !== expectedSha256) {
          throw new DrawingPkgError('VAULT_INTEGRITY_MISMATCH', 409, '图档完整性校验失败');
        }
        if (preview !== undefined) {
          await servePreview(ctx, preview, baseName, buffer);
          await next();
          return;
        }
        if (expectedSha256 && actualSha256 !== expectedSha256) {
          throw new DrawingPkgError(
            'VAULT_INTEGRITY_MISMATCH',
            500,
            '受控文件完整性校验失败（SHA-256 不一致），已阻断下载',
            {
              package_code: authz.package.package_code,
              file_id: authz.file.file_id,
              expectedSha256,
              actualSha256,
            },
          );
        }

        ctx.withoutDataWrapping = true;
        setResponseHeader(ctx, 'Content-Type', mimeType);
        setResponseHeader(ctx, 'Content-Disposition', disposition);
        setResponseHeader(ctx, 'X-Content-Type-Options', 'nosniff');
        setResponseHeader(ctx, 'Content-Security-Policy', 'sandbox');
        setResponseHeader(ctx, 'Cache-Control', 'private, no-store');
        setResponseHeader(ctx, 'X-Drawing-Package', authz.package.package_code);
        setResponseHeader(ctx, 'X-Stamp-Level', authz.file.stamp_level);
        setResponseHeader(ctx, 'X-PLM-File-SHA256', actualSha256);
        setResponseHeader(ctx, 'Content-Length', String(buffer.byteLength));
        ctx.status = 200;
        ctx.body = buffer;
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },
  };
}
