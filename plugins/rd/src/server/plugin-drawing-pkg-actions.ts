import { createReadStream, existsSync, statSync } from 'node:fs';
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
  type DrawingPkgActor,
  type DrawingPkgStorageIO,
} from './drawing-pkg/index';
import {
  handleActionError,
  parseOptionalBoolean,
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from './plugin-action-helpers';
import { createVaultStorageAdapter, type VaultStorageAdapter } from './vault-storage-adapter';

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
  const lower = (storagePath || fileName).toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.step') || lower.endsWith('.stp')) return 'application/step';
  if (lower.endsWith('.dxf')) return 'application/dxf';
  if (lower.endsWith('.dwg')) return 'application/acad';
  if (lower.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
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
        const authz = await authorizePackageFileDownload(db, packageCode, fileId, actor);

        const storage = getStorage();
        const mimeType = inferDownloadMimeType(authz.file.file_name, authz.preferredStoragePath);
        const baseName = path.basename(authz.file.file_name || `${fileId}.pdf`);
        const disposition = `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(baseName)}`;

        ctx.withoutDataWrapping = true;
        setResponseHeader(ctx, 'Content-Type', mimeType);
        setResponseHeader(ctx, 'Content-Disposition', disposition);
        setResponseHeader(ctx, 'X-Content-Type-Options', 'nosniff');
        setResponseHeader(ctx, 'Cache-Control', 'private, no-store');
        setResponseHeader(ctx, 'X-Drawing-Package', authz.package.package_code);
        setResponseHeader(ctx, 'X-Stamp-Level', authz.file.stamp_level);

        if (typeof storage.resolveLocalPath === 'function') {
          const localPath = storage.resolveLocalPath(authz.preferredStoragePath);
          if (!existsSync(localPath)) {
            throw new DrawingPkgError(
              'VAULT_BLOB_MISSING',
              404,
              `受控图纸实体缺失（${authz.preferredStoragePath}）`,
            );
          }
          const fileStat = statSync(localPath);
          setResponseHeader(ctx, 'Content-Length', String(fileStat.size));
          ctx.status = 200;
          ctx.body = createReadStream(localPath);
        } else {
          const buffer = await storage.getObject(authz.preferredStoragePath);
          setResponseHeader(ctx, 'Content-Length', String(buffer.byteLength));
          ctx.status = 200;
          ctx.body = buffer;
        }
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },
  };
}
