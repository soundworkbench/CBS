import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { getQueryString, getRequestBody, sendError } from '../auth-helpers';
import { appendMcpAuditLog } from '../mcp/key-service';
import { McpServiceError } from '../mcp/types';
import { sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { assertPreResearchOwner } from './auth';
import { documentMeta, getDocument, listDocuments, overview, topicDetail } from './queries';
import { invalid, upsertRecord, type Kind } from './records';
import { readVerifiedFile } from './storage';

const writes = {
  preResearchUpsertTopic: 'topic', preResearchUpsertDocument: 'document',
  preResearchUpsertReview: 'review', preResearchUpsertPatent: 'patent',
} as const;
export const PRE_RESEARCH_ACTION_NAMES = [
  'preResearchAccess', 'preResearchOverview', 'preResearchTopicDetail', 'preResearchDocuments',
  'preResearchDocumentContent', ...Object.keys(writes),
];

async function content(ctx: ActionContext, db: Database) {
  const mode = getQueryString(ctx, 'mode') ?? 'meta';
  const doc = await getDocument(db, getQueryString(ctx, 'docKey'));
  if (mode === 'meta') return sendJson(ctx, await documentMeta(db, doc), 200);
  if (mode !== 'download' && mode !== 'html') invalid();
  if (mode === 'html' && (doc.is_inline_html !== true || !/\.html$/i.test(doc.file_name))) {
    throw new McpServiceError('FORBIDDEN', 403, '该文档不支持预览');
  }
  const bytes = await readVerifiedFile(doc.storage_rel_path, doc.sha256);
  ctx.withoutDataWrapping = true;
  ctx.set('X-Content-Type-Options', 'nosniff');
  ctx.set('Content-Security-Policy', "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
  ctx.set('Referrer-Policy', 'no-referrer');
  ctx.set('Content-Type', mode === 'html' ? 'text/html; charset=utf-8' : 'application/octet-stream');
  if (mode === 'download') ctx.set('Content-Disposition', "attachment; filename*=UTF-8''" +
    encodeURIComponent(doc.file_name).replace(/'/g, '%27'));
  ctx.status = 200;
  ctx.body = bytes;
}

async function save(ctx: ActionContext, db: Database, name: string, kind: Kind) {
  const input: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(getRequestBody(ctx))) {
    const column = field.replace(/[A-Z]/g, upper => '_' + upper.toLowerCase());
    if (column in input) invalid();
    input[column] = value;
  }
  return db.sequelize.transaction(async tx => {
    const saved = await upsertRecord(db, kind, input, tx);
    await appendMcpAuditLog(db, {
      keyId: 'session', userId: ctx.state.currentUser!.id, toolName: name, actionKind: 'write',
      targetEntity: kind, targetId: saved.targetId, status: 'ok',
    }, Date.now(), tx);
    return saved.data;
  });
}

export function createPreResearchActions(db: Database) {
  const actions: Record<string, ResourcerActionHandler> = {};
  for (const name of PRE_RESEARCH_ACTION_NAMES) {
    actions[name] = async (ctx, next) => {
      ctx.set?.('Cache-Control', 'private, no-store');
      try {
        const method = ctx.request.method.toUpperCase();
        const probe = name === 'preResearchAccess' && method === 'GET';
        const allowed = assertPreResearchOwner(ctx.state?.currentUser, probe);
        const kind = writes[name as keyof typeof writes];
        if (method !== (kind ? 'POST' : 'GET')) throw new McpServiceError('METHOD_NOT_ALLOWED', 405, '请求方法无效');
        const query = (field: string) => getQueryString(ctx, field);
        if (probe) sendJson(ctx, { allowed }, 200);
        else if (kind) sendJson(ctx, await save(ctx, db, name, kind), 200);
        else if (name === 'preResearchOverview') sendJson(ctx, await overview(db), 200);
        else if (name === 'preResearchTopicDetail') sendJson(ctx, await topicDetail(db, query('topicKey')), 200);
        else if (name === 'preResearchDocuments') sendJson(ctx, await listDocuments(db, {
          topicKey: query('topicKey'), category: query('category'), format: query('format'), q: query('q'),
        }), 200);
        else if (name === 'preResearchDocumentContent') await content(ctx, db);
      } catch (error) {
        if (error instanceof McpServiceError) return sendError(ctx, error.status, error.code, error.message);
        return sendError(ctx, 500, 'PRE_RESEARCH_ERROR', '预研操作失败');
      }
      await next();
    };
  }
  return actions;
}
