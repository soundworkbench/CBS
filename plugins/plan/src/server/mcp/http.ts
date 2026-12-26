import { directPlanningReferences } from '../ontology';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, isJSONRPCErrorResponse, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import type { IncomingMessage } from 'node:http';
import type { Database } from '../database';
import { authenticate, finish, reserve, type Identity } from './access';
import { McpFault } from './errors';
import { isPlanningMember } from './membership';
import { invokeTool, toolDefinitions } from './tools';

export const mcpPath = '/api/data/mcp';
const MAX_BODY = 1024 * 1024;
const readTools = toolDefinitions.filter(tool => tool.annotations.readOnlyHint);
const tools = new Set(readTools.map(({ name }) => name));
const methods = new Set(['initialize', 'notifications/initialized', 'tools/list', 'ping']);
const cache = 'private, no-store';

function failure(fault: McpFault) {
  const headers: Record<string, string> = { 'Cache-Control': cache };
  if (fault.status === 429) headers['Retry-After'] = '60';
  if (fault.status === 405) headers.Allow = 'POST';
  return Response.json({
    jsonrpc: '2.0', error: { code: -32000, message: fault.message, data: { code: fault.code } }, id: null,
  }, { status: fault.status, headers });
}

function operation(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'http:invalid';
  const { method, params } = body as { method?: string; params?: { name?: string } };
  if (method === 'tools/call') return params?.name && tools.has(params.name) ? params.name : 'tool:unknown';
  return method && methods.has(method) ? `rpc:${method}` : 'rpc:unknown';
}

const protocolFault = () => new McpFault('PROTOCOL_ERROR', '请求处理失败', 400);
const auditFault = () => new McpFault('AUDIT_UNAVAILABLE', '审计服务暂不可用', 503);
const exhausted = () => new McpFault('PAYLOAD_TOO_LARGE', '请求过大', 413);
const authFault = () => new McpFault('AUTH_UNAVAILABLE', '认证暂不可用', 503);
const originFault = () => new McpFault('INVALID_ORIGIN', '请求来源未获准入', 403);

function trustedOriginSet(origins: readonly string[]) {
  return new Set(origins.map((origin) => {
    const url = URL.parse(origin);
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.origin !== origin) {
      throw new Error('PLANNING_MCP_ALLOWED_ORIGINS requires serialized HTTP(S) origins');
    }
    return origin;
  }));
}

class AuditedTransport extends WebStandardStreamableHTTPServerTransport {
  rpcErrorCode?: number;

  override async send(message: JSONRPCMessage, options?: Parameters<WebStandardStreamableHTTPServerTransport['send']>[1]) {
    if (isJSONRPCErrorResponse(message)) this.rpcErrorCode = message.error.code;
    await super.send(message, options);
  }
}

async function readJson(request: Request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw exhausted();
  const reader = request.body?.getReader();
  if (!reader) throw protocolFault();
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY) {
        void reader.cancel().catch(() => {});
        throw exhausted();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw protocolFault();
  }
}

export function createMcpHandler(db: Database, {
  member = isPlanningMember,
  references = directPlanningReferences(db.query),
  trustedOrigins = (process.env.PLANNING_MCP_ALLOWED_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter(Boolean),
  enableJsonResponse = true,
} = {}) {
  const allowedOrigins = trustedOriginSet(trustedOrigins);
  return async function handle(request: Request): Promise<Response> {
    const started = Date.now();
    const origin = request.headers.get('origin');
    const invalidOrigin = origin !== null && !allowedOrigins.has(origin);
    let identity: Identity;
    try {
      identity = await authenticate(db, request.headers.get('authorization'));
    } catch (error) {
      if (invalidOrigin) return failure(originFault());
      return failure(error instanceof McpFault ? error : authFault());
    }
    if (invalidOrigin) {
      const fault = originFault();
      try {
        const logId = await reserve(db, identity);
        await finish(db, logId, started, 'http:origin', fault);
      } catch {
        // Neither audit availability nor the credential budget changes the denial.
      }
      return failure(fault);
    }
    try {
      if (identity.unionId.startsWith('guest:') || !await member(identity.unionId)) {
        throw new McpFault('FORBIDDEN', '应用准入已拒绝', 403);
      }
    } catch (error) {
      return failure(error instanceof McpFault ? error : authFault());
    }

    let logId: string;
    try {
      logId = await reserve(db, identity);
    } catch (error) {
      return failure(error instanceof McpFault ? error : auditFault());
    }
    let requestFault: McpFault | undefined;
    let body: unknown;
    if (request.method !== 'POST') requestFault = new McpFault('METHOD_NOT_ALLOWED', '只支持 POST', 405);
    else {
      try {
        body = await readJson(request);
        if (Array.isArray(body)) requestFault = new McpFault('BATCH_NOT_SUPPORTED', '不支持批量 JSON-RPC 请求');
      } catch (error) {
        requestFault = error instanceof McpFault ? error : protocolFault();
      }
    }

    const requestOperation = operation(body);
    if (requestFault) {
      try { await finish(db, logId, started, requestOperation, requestFault); }
      catch { return failure(auditFault()); }
      return failure(requestFault);
    }

    let toolFault: McpFault | undefined;
    const server = new Server(
      { name: 'planning-center', title: '规划工作台', version: '1.0.0' },
      { capabilities: { tools: {} }, instructions: '规划工作台只读接口。用 planning_list_lines 查看规划单元。' },
    );
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: readTools }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      try {
        const result = await invokeTool(db.query, identity, params.name, params.arguments ?? {}, references);
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { result } };
      } catch (error) {
        toolFault = error instanceof McpFault ? error : new McpFault('INTERNAL_ERROR', '调用失败', 503);
        const detail = { error: { code: toolFault.code, message: toolFault.message } };
        return { content: [{ type: 'text', text: JSON.stringify(detail) }], structuredContent: detail, isError: true };
      }
    });

    const transport = new AuditedTransport({ enableJsonResponse });
    let response: Response;
    try {
      await server.connect(transport);
      response = await transport.handleRequest(request, { parsedBody: body });
      const payload = response.body ? await response.arrayBuffer() : null;
      if (transport.rpcErrorCode !== undefined) {
        toolFault = new McpFault(`JSON_RPC_${transport.rpcErrorCode}`, 'JSON-RPC 请求失败');
      } else if (!response.ok) toolFault = protocolFault();
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', cache);
      response = new Response(payload, { status: response.status, headers });
    } catch {
      toolFault = protocolFault();
      response = failure(toolFault);
    } finally {
      await server.close().catch(() => {});
    }
    try { await finish(db, logId, started, requestOperation, toolFault); }
    catch { return failure(auditFault()); }
    return response;
  };
}

interface MiddlewareContext {
  path: string;
  method: string;
  req: IncomingMessage;
  status: number;
  body?: Buffer;
  set(name: string, value: string): void;
}

function requestFrom(ctx: MiddlewareContext): Request {
  const headers = new Headers();
  for (const [key, values] of Object.entries(ctx.req.headers)) {
    for (const value of Array.isArray(values) ? values : values ? [values] : []) headers.append(key, value);
  }
  if (ctx.method !== 'POST') return new Request(new URL(mcpPath, 'http://localhost'), { method: ctx.method, headers });
  const stream = ctx.req.iterator({ destroyOnReturn: false }) as AsyncIterableIterator<Buffer>;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const part = await stream.next();
      if (part.done) controller.close();
      else controller.enqueue(part.value);
    },
    async cancel() { ctx.req.resume(); await stream.return?.(); },
  }, { highWaterMark: 0 });
  const init: RequestInit & { duplex: 'half' } = { method: 'POST', headers, body, duplex: 'half' };
  return new Request(new URL(mcpPath, 'http://localhost'), init);
}

export function planningMcpMiddleware(handle: ReturnType<typeof createMcpHandler>) {
  return async (ctx: MiddlewareContext, next: () => Promise<unknown>) => {
    if (ctx.path !== mcpPath) { await next(); return; }
    const request = requestFrom(ctx);
    const response = await handle(request);
    if (request.body && !request.bodyUsed) void request.body.cancel().catch(() => {});
    response.headers.forEach((value, name) => ctx.set(name, value));
    if (response.body) ctx.body = Buffer.from(await response.arrayBuffer());
    ctx.status = response.status;
  };
}
