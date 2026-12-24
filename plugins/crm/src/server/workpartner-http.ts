import type { IncomingMessage } from 'node:http';
import { CrmDenied } from './access';
import { LeadError, strictInput } from './lead-input';
import { safeErrorSummary } from './monitor-errors';
import type { PartnerAuthProvider, PartnerIdentity } from './workpartner-auth';
import { draftCard } from './workpartner-card';
import { BRIDGE_TOOLS } from './workpartner-mcp';
import type { PartnerService, PartnerSubject } from './workpartner-service';

export const TOOLS_PATH = '/api/plugin/work-partner/v1/tools';
export const CALL_PATH = TOOLS_PATH + '/call';
const BODY_LIMIT = 256 * 1024;

export interface BridgeContext {
  path: string;
  method: string;
  req: IncomingMessage;
  status: number;
  body?: unknown;
  set(name: string, value: string): void;
}

async function readBody(req: IncomingMessage) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer | string>) {
    const bytes = Buffer.from(part as Buffer);
    size += bytes.length;
    if (size > BODY_LIMIT) {
      req.resume();
      throw new LeadError(413, 'PAYLOAD_TOO_LARGE');
    }
    parts.push(bytes);
  }
  return Buffer.concat(parts);
}

function parseCall(body: Buffer) {
  let raw: unknown;
  try {
    raw = JSON.parse(body.toString('utf8'));
  } catch {
    throw new LeadError(400, 'INVALID_JSON');
  }
  const { tool, arguments: args = {} } = strictInput(raw, ['tool', 'arguments']);
  if (typeof tool !== 'string') throw new LeadError(400, 'INVALID_ARGUMENTS');
  return { tool, args };
}

export function createPartnerBridge(service: PartnerService, auth: PartnerAuthProvider, memberOf: (unionId: string) => Promise<string | null>) {
  async function call(subject: PartnerSubject, { unionId }: PartnerIdentity, { tool, args }: ReturnType<typeof parseCall>) {
    switch (tool) {
      case 'crm_resolve_and_draft_followup': {
        const draft = await service.prepare(subject, args);
        return 'draft_id' in draft ? { ...draft, card_payload: draftCard(draft, unionId) } : draft;
      }
      case 'crm_commit_followup': return service.commit(subject, args);
      case 'crm_undo_followup': return service.undo(subject, args);
      default: throw new CrmDenied('TOOL_NOT_ALLOWED');
    }
  }

  async function handle(ctx: BridgeContext) {
    if (ctx.method !== (ctx.path === TOOLS_PATH ? 'GET' : 'POST')) throw new LeadError(405, 'METHOD_NOT_ALLOWED');
    // The service logs its own refusals. Everything before it is logged here.
    let member = '0';
    let subject: PartnerSubject;
    let identity: PartnerIdentity;
    let request: ReturnType<typeof parseCall> | undefined;
    try {
      const body = await readBody(ctx.req);
      const url = ctx.req.url ?? '';
      const query = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
      identity = await auth.authenticate({ method: ctx.method, path: ctx.path, query, headers: ctx.req.headers, body });
      const found = await memberOf(identity.unionId);
      if (!found) throw new CrmDenied('IDENTITY_NOT_MAPPED');
      member = found;
      subject = { userId: member, clientId: identity.clientId, requestKey: identity.requestId };
      if (ctx.path === CALL_PATH) {
        request = parseCall(body);
        const { tool } = request;
        if (!BRIDGE_TOOLS.some(item => item.name === tool)) throw new CrmDenied('TOOL_NOT_ALLOWED');
      }
    } catch (error) {
      await service.reportFailure(member, 'bridge', error);
      throw error;
    }
    return request ? { tool: request.tool, result: await call(subject, identity, request) } : { tools: await service.listTools(subject, BRIDGE_TOOLS) };
  }

  return async (ctx: BridgeContext, next: () => Promise<unknown>) => {
    if (ctx.path !== TOOLS_PATH && ctx.path !== CALL_PATH) return next();
    ctx.set('Cache-Control', 'no-store');
    try {
      const body = await handle(ctx);
      ctx.status = 200;
      ctx.body = body;
    } catch (error) {
      const known = error instanceof CrmDenied || error instanceof LeadError;
      if (!known) console.warn('[crm] work partner request failed:', safeErrorSummary(error));
      ctx.status = known ? error.status : 500;
      ctx.body = { error: { code: known ? error.code : 'INTERNAL_ERROR' } };
    }
  };
}
