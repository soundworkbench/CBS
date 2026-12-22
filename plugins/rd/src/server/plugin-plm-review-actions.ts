import type { Database } from '@nocobase/database';
import { getProjectQuery, getQueryString, getRequestBody, requireWorkbenchWriteAccess } from './auth-helpers';
import { handleActionError, parseOptionalBoolean, type ResourcerActionHandler, sendJson } from './plugin-action-helpers';
import {
  approveAvlQualification,
  convertQualityIssueToEcr,
  createComplianceCert,
  createQualityIssue,
  createRequirement,
  getTrReadiness,
  listComplianceCerts,
  listQualityIssues,
  listRequirements,
  updateComplianceCert,
  updateQualityIssue,
  updateRequirement,
} from './plm-p2p3-service';

export function createPlmReviewActions(db: Database): Record<string, ResourcerActionHandler> {
  return {
    // ---- P3-A: DVT Quality Issues / CAPA + 1-Click Turn into ECR ----
    plmQualityIssues: async (ctx, next) => {
      try {
        sendJson(
          ctx,
          await listQualityIssues(db, {
            severity: getQueryString(ctx, 'severity'),
            status: getQueryString(ctx, 'status'),
            stage: getQueryString(ctx, 'stage'),
            material: getQueryString(ctx, 'material'),
            projectWorkItemId: getProjectQuery(ctx),
            q: getQueryString(ctx, 'q'),
          }),
        );
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmQualityCreate: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '创建质量问题');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const issue = await createQualityIssue(db, body, auth.actor);
        sendJson(ctx, { ok: true, issue }, 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmQualityUpdate: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '更新质量问题');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const issue = await updateQualityIssue(db, body);
        sendJson(ctx, { ok: true, issue });
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmQualityToEcr: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '质量问题转 ECR');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        sendJson(ctx, await convertQualityIssueToEcr(db, body, auth.actor), 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    // ---- P3-B: Compliance Certs + 90-Day Expiry Alert ----
    plmCerts: async (ctx, next) => {
      try {
        sendJson(
          ctx,
          await listComplianceCerts(db, {
            certType: getQueryString(ctx, 'certType'),
            status: getQueryString(ctx, 'status'),
            material: getQueryString(ctx, 'material'),
            safetyCritical: parseOptionalBoolean(getQueryString(ctx, 'safetyCritical')),
            q: getQueryString(ctx, 'q'),
          }),
        );
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmCertCreate: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '创建合规认证');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const cert = await createComplianceCert(db, body);
        sendJson(ctx, { ok: true, cert }, 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmCertUpdate: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '更新合规认证');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const cert = await updateComplianceCert(db, body);
        sendJson(ctx, { ok: true, cert });
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    // ---- P3-C: Requirements Traceability Matrix (RTM) & 2nd-Source AVL Qualification ----
    plmRequirements: async (ctx, next) => {
      try {
        sendJson(
          ctx,
          await listRequirements(db, {
            recordType: getQueryString(ctx, 'recordType'),
            productId: getQueryString(ctx, 'productId'),
            material: getQueryString(ctx, 'material'),
            status: getQueryString(ctx, 'status'),
            testResult: getQueryString(ctx, 'testResult'),
            q: getQueryString(ctx, 'q'),
          }),
        );
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmRequirementCreate: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '创建需求追溯记录');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const record = await createRequirement(db, body, auth.actor);
        sendJson(ctx, { ok: true, record }, 201);
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmRequirementUpdate: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '更新需求追溯记录');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const record = await updateRequirement(db, body);
        sendJson(ctx, { ok: true, record });
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    plmAvlQualApprove: async (ctx, next) => {
      try {
        const auth = await requireWorkbenchWriteAccess(ctx, db, '批准二供 AVL 资格');
        if (!auth.ok) {
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        sendJson(ctx, await approveAvlQualification(db, body, auth.actor));
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },

    // ---- P3-D: TR / DCP Stage Readiness Check ----
    trReadiness: async (ctx, next) => {
      try {
        sendJson(
          ctx,
          await getTrReadiness(db, {
            projectId: getQueryString(ctx, 'projectId'),
            nodeKey: getQueryString(ctx, 'nodeKey'),
            stage: getQueryString(ctx, 'stage'),
            material: getQueryString(ctx, 'material'),
          }),
        );
      } catch (err) {
        handleActionError(ctx, err);
      }
      await next();
    },
  };
}
