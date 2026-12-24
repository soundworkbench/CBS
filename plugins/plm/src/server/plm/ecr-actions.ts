import { canPlmAction } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import { ECR_PROXY_SIGNOFF_ROLES } from '../../shared/access-control/roles';
import type { PlmEcr, PlmEcrReviewNode } from '../../shared/plm/change';
import { checkPolicyGate, type RdPolicyGateRegistry } from '../policy-gate';
import {
  getActorFromContext, getQueryString, getRequestBody, requireWorkbenchWriteAccess, sendError,
} from '../auth-helpers';
import {
  handleActionError, parseOptionalBoolean, parseOptionalInt, type ResourcerActionHandler, sendJson,
} from '../plugin-action-helpers';
import { isPostgresDb } from '../sap-plm-service';
import { PlmServiceError } from './common';
import { linkDirectoryAccount } from './directory-account-link';
import { ownedSignoffNodes, signoffUser } from './signoff-access';
import { remindOnSubmit } from './signoff-reminders';
import { searchOrgDirectory } from './org-directory';
import {
  createEcr, updateEcr, dispatchEcrNotification, importHistoricalEcrs, listEcrs,
  previewEcrNotification, signoffEcrReviewNode, transitionEcr,
} from './ecr-service';

// Resolve directory-only assignments once per page. Never persist viewer-specific hints in review_nodes_json.
async function addSignoffScope(db: Database, items: PlmEcr[], ctx: Parameters<ResourcerActionHandler>[0]) {
  const { userId, name } = getActorFromContext(ctx);
  if (!userId) return;
  const active = items.filter(ecr => ecr.status === 'in_review' && !ecr.isHistoricalImport);
  const pending = active.flatMap(ecr => ecr.reviewNodes ?? []).filter(node => node.status === 'pending');
  if (!pending.length) return;
  await linkDirectoryAccount(ctx, db);
  const owned = new Set<PlmEcrReviewNode>();
  let directoryLinked = false;
  try {
    const { mine, directory } = await ownedSignoffNodes(db, { userId, name, internal: true, memberKey: null }, pending);
    directoryLinked = directory !== null;
    for (const node of mine) owned.add(node);
  } catch (err) {
    if (!(err instanceof PlmServiceError && err.code === 'SIGNOFF_FORBIDDEN')) throw err;
  }
  for (const ecr of active) {
    const nodeIds = (ecr.reviewNodes ?? []).filter(node => owned.has(node)).map(node => node.nodeId);
    // The extra hint only explains an empty list. Signing repeats the ownership check.
    const scope = { userId, nodeIds, ...(isPostgresDb(db) && { directoryLinked }) };
    ecr.signoffScope = scope;
  }
}

export function ecrActions(db: Database, policyGate?: RdPolicyGateRegistry): Record<string, ResourcerActionHandler> {
  return {
    plmEcrs: async (ctx, next) => {
      try {
        const result = await listEcrs(db, {
          status: getQueryString(ctx, 'status'),
          reasonType: getQueryString(ctx, 'reasonType'),
          involvesCertification: parseOptionalBoolean(getQueryString(ctx, 'involvesCertification')),
          notifyStatus: getQueryString(ctx, 'notifyStatus'),
          q: getQueryString(ctx, 'q'),
          page: parseOptionalInt(getQueryString(ctx, 'page')),
          pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
        });
        await addSignoffScope(db, result.items, ctx);
        sendJson(ctx, result);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmEmployeeDirectory: async (ctx, next) => {
      try {
        ctx.set?.('Cache-Control', 'private, no-store');
        sendJson(ctx, await searchOrgDirectory(db, getQueryString(ctx, 'q'), Number(getQueryString(ctx, 'limit') ?? 20)));
      } catch (error) {
        if (error instanceof PlmServiceError) handleActionError(ctx, error);
        else sendError(ctx, 500, 'DIRECTORY_READ_FAILED', '目录查询失败');
      }
      await next();
    },

    plmEcrCreate: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '发起工程变更申请 ECR');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const ecr = await createEcr(db, body, auth.actor);
        remindOnSubmit(db, ecr, ctx.app);
        sendJson(ctx, { ok: true, ecr }, 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmEcrUpdate: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '编辑工程变更申请草稿 ECR');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const isAdminOrPmo = canPlmAction('ecr.manage', auth.roles);
        const ecr = await updateEcr(db, body, auth.actor, { isAdminOrPmo });
        remindOnSubmit(db, ecr, ctx.app);
        sendJson(ctx, { ok: true, ecr });
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmEcrTransition: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '流转工程变更申请 ECR');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const isAdminOrPmo = canPlmAction('ecr.manage', auth.roles);
        if (policyGate?.enabled && !await checkPolicyGate(
          policyGate, ctx, db, 'rd.plm.ecr_transition', String(body.ecrNo ?? '').trim(), body,
        )) return next();
        const result = await transitionEcr(db, body, auth.actor, { isAdminOrPmo });
        if (body.action === 'submit_review') remindOnSubmit(db, result.ecr, ctx.app);
        sendJson(ctx, result);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmEcrNodeSignoff: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '设计变更评审单电子签批');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        await linkDirectoryAccount(ctx, db);
        const isAdmin = auth.roles.some(role => ECR_PROXY_SIGNOFF_ROLES.includes(role));
        sendJson(ctx, await signoffEcrReviewNode(db, body, signoffUser(ctx), { isAdmin, app: ctx.app }), 200);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmEcrNotifyPreview: async (ctx, next) => {
      try {
        const body = getRequestBody(ctx);
        const ecrNo = String(
          getQueryString(ctx, 'ecrNo') ??
            body.ecrNo ??
            ctx.action?.params?.filterByTk ??
            '',
        );
        const departments = Array.isArray(body.departments)
          ? body.departments.map(String)
          : undefined;
        sendJson(ctx, await previewEcrNotification(db, ecrNo, { departments }));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmEcrNotifyDispatch: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '工程变更通告预演与归档');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        sendJson(ctx, await dispatchEcrNotification(db, body, auth.actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmEcrHistoricalImport: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '2026 历史 ECR 幂等归档导入');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        sendJson(ctx, await importHistoricalEcrs(db, body, auth.actor), 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },
  };
}
