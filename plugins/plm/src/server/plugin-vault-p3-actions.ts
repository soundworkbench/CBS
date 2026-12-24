import { plmConstraints } from './rbac-policy';
import { VAULT_PRIVILEGED_ROLES } from '../shared/access-control/roles';
import { auditVault } from './plm/vault-access';
import {
  checkPreviewRequest,
  sendTerminalEncryptedPreview,
  servePreview,
} from './preview/response';
import type { Database } from '@nocobase/database';
import {
  getActorFromContext,
  getHeaderValue,
  getQueryString,
  getRequestBody,
  requireWorkbenchWriteAccess,
  resolveEffectiveRoleNames,
  sendError,
} from './auth-helpers';
import {
  convertFileMarkupToIssue,
  createFileMarkup,
  deleteFileMarkup,
  listFileMarkups,
  updateFileMarkup,
} from './plm-markup-service';
import { exportCadBridgeLibrary, getSyncHealth, importCadBom } from './plm-p2p3-service';
import { createPlmReviewActions } from './plugin-plm-review-actions';
import {
  completeVaultChunkedUpload,
  createReleasePackage,
  downloadReleasePackage,
  downloadReleasePackageFile,
  downloadVaultFile,
  getVaultFileHistory,
  initVaultChunkedUpload,
  listReleasePackages,
  listVaultFiles,
  revokeReleasePackage,
  transitionVaultFileLifecycle,
  uploadVaultChunk,
  uploadVaultFile,
} from './plm-vault-service';
import {
  handleActionError,
  parseOptionalBoolean,
  parseOptionalInt,
  type ResourcerActionHandler,
  sendJson,
} from './plugin-action-helpers';
import { buildDocReleasedPayload, type PlmDocReleasedEventPayload } from './qms-bridge';

export interface CreatePlmVaultAndP3ActionsOptions {
  onDocReleased?: (payload: PlmDocReleasedEventPayload) => Promise<void> | void;
}

export function createPlmVaultAndP3Actions(
  db: Database,
  options: CreatePlmVaultAndP3ActionsOptions = {},
): Record<string, ResourcerActionHandler> {
  async function auditDenial(action: Parameters<typeof auditVault>[1]) {
    try {
      await auditVault(db, action, false);
    } catch {
      // Preserve the original denial even when the audit store is unavailable.
      console.warn('Failed to audit denied vault action', action);
    }
  }

  return {
        // ---- P2-F: Real Controlled Electronic Vault & Watermarked Supplier Release Packages ----
        plmVaultFiles: async (ctx, next) => {
          try {
            sendJson(
              ctx,
              await listVaultFiles(db, {
                sapCode: getQueryString(ctx, 'sapCode') ?? getQueryString(ctx, 'part_sap_code'),
                fileCategory:
                  getQueryString(ctx, 'fileCategory') ?? getQueryString(ctx, 'category'),
                lifecycle:
                  getQueryString(ctx, 'lifecycle') ??
                  getQueryString(ctx, 'lifecycleState') ??
                  getQueryString(ctx, 'status'),
                docMasterId: getQueryString(ctx, 'docMasterId') ?? getQueryString(ctx, 'doc_no'),
                latestOnly: parseOptionalBoolean(getQueryString(ctx, 'latestOnly')) === true,
                q: getQueryString(ctx, 'q') ?? getQueryString(ctx, 'search'),
                page: parseOptionalInt(getQueryString(ctx, 'page')),
                pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
              }, await resolveEffectiveRoleNames(ctx, db)),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmVaultHistory: async (ctx, next) => {
          try {
            const docMasterId = String(
              getQueryString(ctx, 'docMasterId') ?? ctx.action?.params?.filterByTk ?? '',
            );
            sendJson(ctx, await getVaultFileHistory(db, docMasterId, await resolveEffectiveRoleNames(ctx, db)));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmVaultUpload: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '受控图档上传', VAULT_PRIVILEGED_ROLES);
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const file = await uploadVaultFile(db, body, auth.actor);
            sendJson(ctx, { ok: true, file }, 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmVaultUploadInit: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '受控图档分片上传初始化', VAULT_PRIVILEGED_ROLES);
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await initVaultChunkedUpload(db, body, { ...auth.actor, roles: auth.roles }), 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmVaultUploadChunk: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '受控图档分片写入', VAULT_PRIVILEGED_ROLES);
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await uploadVaultChunk(body, auth.actor));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmVaultUploadComplete: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '受控图档分片合并落盘', VAULT_PRIVILEGED_ROLES);
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const file = await completeVaultChunkedUpload(db, body, { ...auth.actor, roles: auth.roles });
            sendJson(ctx, { ok: true, file }, 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmVaultDownload: async (ctx, next) => {
          const preview = getQueryString(ctx, 'preview');
          const action = preview === undefined ? 'plmVaultDownload' : 'plmVaultPreview';
          try {
            const fileId = String(
              getQueryString(ctx, 'fileId') ?? ctx.action?.params?.filterByTk ?? '',
            );
            const inline = parseOptionalBoolean(getQueryString(ctx, 'inline')) === true;
            const baseActor = getActorFromContext(ctx);
            const roles = await resolveEffectiveRoleNames(ctx, db);
            const actor = { ...baseActor, roles };
            if (preview !== undefined) checkPreviewRequest(ctx, roles, preview);
            const fastEncryptedPreview = preview === 'file' && !getQueryString(ctx, 'member');
            const dl = await downloadVaultFile(
              db,
              fileId,
              inline,
              process.env,
              actor,
              preview !== undefined,
              fastEncryptedPreview,
            );
            if (dl.encryptedPreview) {
              sendTerminalEncryptedPreview(ctx, dl.encryptedPreview.sizeBytes);
            } else if (preview !== undefined) {
              await servePreview(ctx, preview, dl.file.fileName, dl.buffer);
            } else {
              ctx.withoutDataWrapping = true;
              for (const [headerName, headerVal] of Object.entries(dl.headers)) {
                if (typeof ctx.set === 'function') ctx.set(headerName, headerVal);
                else (ctx.responseHeaders ??= {})[headerName] = headerVal;
              }
              ctx.status = 200;
              ctx.body = dl.buffer;
            }
            await auditVault(db, action, true);
          } catch (err) {
            await auditDenial(action);
            handleActionError(ctx, err);
          }
          await next();
        },

        plmVaultRelease: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '受控图档状态流转', VAULT_PRIVILEGED_ROLES);
            if (!auth.ok) {
              await auditDenial('plmVaultRelease');
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const file = await transitionVaultFileLifecycle(db, body, auth.actor);
            if (file.lifecycle === '已发布' && options.onDocReleased) {
              await options.onDocReleased(
                buildDocReleasedPayload(file, {
                  releasedBy: auth.actor.name,
                  source: 'vault_release',
                }),
              );
            }
            sendJson(ctx, { ok: true, file });
          } catch (err) {
            await auditDenial('plmVaultRelease');
            handleActionError(ctx, err);
          }
          await next();
        },

        plmReleasePkgs: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '外发受控包', VAULT_PRIVILEGED_ROLES);
            if (!auth.ok) {
              await next();
              return;
            }
            sendJson(
              ctx,
              await listReleasePackages(db, {
                status: getQueryString(ctx, 'status'),
                supplierName: getQueryString(ctx, 'supplierName'),
                q: getQueryString(ctx, 'q'),
              }),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmReleasePkgCreate: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '创建外发受控包', VAULT_PRIVILEGED_ROLES);
            if (!auth.ok) {
              await auditDenial('plmReleasePkgCreate');
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const pkg = await createReleasePackage(db, body, auth.actor);
            sendJson(ctx, { ok: true, pkg }, 201);
          } catch (err) {
            await auditDenial('plmReleasePkgCreate');
            handleActionError(ctx, err);
          }
          await next();
        },

        plmReleasePkgDownload: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '外发受控包', VAULT_PRIVILEGED_ROLES);
            if (!auth.ok) {
              await auditDenial('plmReleasePkgDownload');
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const pkgNo = String(
              body.pkgNo ?? getQueryString(ctx, 'pkgNo') ?? ctx.action?.params?.filterByTk ?? '',
            );
            const actor = auth.actor;
            const forwarded = getHeaderValue(ctx, 'x-forwarded-for').split(',')[0]?.trim();
            const clientIp = forwarded || String(ctx.ip ?? ctx.request?.ip ?? 'unknown');
            sendJson(ctx, await downloadReleasePackage(db, pkgNo, actor, clientIp));
          } catch (err) {
            await auditDenial('plmReleasePkgDownload');
            handleActionError(ctx, err);
          }
          await next();
        },

        plmReleasePkgFileDownload: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '外发受控包', VAULT_PRIVILEGED_ROLES);
            if (!auth.ok) {
              await auditDenial('plmReleasePkgFileDownload');
              await next();
              return;
            }
            const pkgNo = String(getQueryString(ctx, 'pkgNo') ?? '');
            const fileId = String(getQueryString(ctx, 'fileId') ?? '');
            const actor = auth.actor;
            const forwarded = getHeaderValue(ctx, 'x-forwarded-for').split(',')[0]?.trim();
            const clientIp = forwarded || String(ctx.ip ?? ctx.request?.ip ?? 'unknown');
            const dl = await downloadReleasePackageFile(
              db,
              pkgNo,
              fileId,
              actor,
              clientIp,
            );
            ctx.withoutDataWrapping = true;
            for (const [headerName, headerVal] of Object.entries(dl.headers)) {
              if (typeof ctx.set === 'function') {
                ctx.set(headerName, headerVal);
              } else {
                ctx.responseHeaders = ctx.responseHeaders ?? {};
                ctx.responseHeaders[headerName] = headerVal;
              }
            }
            ctx.status = 200;
            ctx.body = dl.buffer;
          } catch (err) {
            await auditDenial('plmReleasePkgFileDownload');
            handleActionError(ctx, err);
          }
          await next();
        },

        plmReleasePkgRevoke: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '撤回外发受控包', VAULT_PRIVILEGED_ROLES);
            if (!auth.ok) {
              await auditDenial('plmReleasePkgRevoke');
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const pkgNo = String(
              body.pkgNo ?? getQueryString(ctx, 'pkgNo') ?? ctx.action?.params?.filterByTk ?? '',
            );
            const pkg = await revokeReleasePackage(db, pkgNo);
            sendJson(ctx, { ok: true, pkg });
          } catch (err) {
            await auditDenial('plmReleasePkgRevoke');
            handleActionError(ctx, err);
          }
          await next();
        },

        ...createPlmReviewActions(db),

        // ---- P3-E: CAD Integration Bridge ----
        plmCadBridgeExport: async (ctx, next) => {
          try {
            const formatRaw = (getQueryString(ctx, 'format') ?? 'orcad_cis').trim();
            if (
              formatRaw !== 'orcad_cis' &&
              formatRaw !== 'altium_dblib' &&
              formatRaw !== 'solidworks_props'
            ) {
              sendError(
                ctx,
                400,
                'INVALID_EXPORT_FORMAT',
                'format 必须是 orcad_cis、altium_dblib 或 solidworks_props',
              );
              await next();
              return;
            }
            sendJson(
              ctx,
              await exportCadBridgeLibrary(db, {
                format: formatRaw,
                q: getQueryString(ctx, 'q'),
                limit: parseOptionalInt(getQueryString(ctx, 'limit')),
              }),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmCadBomImport: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '导入 CAD BOM 校对');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await importCadBom(db, body));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        // ---- P2-G: Sync Freshness & Health ----
        plmSyncHealth: async (ctx, next) => {
          try {
            sendJson(ctx, await getSyncHealth(db));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        // ---- 3D CAD Viewer Markup Annotations ----
        plmFileMarkups: async (ctx, next) => {
          try {
            sendJson(
              ctx,
              await listFileMarkups(db, {
                fileId: getQueryString(ctx, 'fileId'),
                sapCode: getQueryString(ctx, 'sapCode'),
                status: getQueryString(ctx, 'status'),
                category: getQueryString(ctx, 'category'),
              }),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmFileMarkupCreate: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '创建 3D 图档批注');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const markup = await createFileMarkup(db, body, auth.actor);
            sendJson(ctx, { ok: true, markup }, 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmFileMarkupUpdate: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '更新 3D 图档批注');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const markup = await updateFileMarkup(db, body, auth.actor);
            sendJson(ctx, { ok: true, markup });
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmFileMarkupToIssue: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '3D 批注转质量问题');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await convertFileMarkupToIssue(db, body, auth.actor), 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmFileMarkupDelete: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '删除 3D 图档批注');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const markupNo = String(
              body.markupNo ??
                getQueryString(ctx, 'markupNo') ??
                ctx.action?.params?.filterByTk ??
                '',
            );
            const isAdmin = auth.roles.some(role => plmConstraints.host.has(role));
            sendJson(ctx, await deleteFileMarkup(db, { markupNo }, auth.actor, isAdmin));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

  };
}
