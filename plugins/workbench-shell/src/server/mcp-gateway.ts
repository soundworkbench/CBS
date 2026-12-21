import { z } from 'zod';
import type { McpRegistry, McpToolActor, McpToolDefinition, McpToolTier } from '../shared/mcp-registry';
import { appendAudit, createMcpKeys, McpError, startAudit, type McpAudit, type McpDatabase } from './mcp-keys';
import { redactMcpResult } from './mcp-privacy';

const request = z.object({
  jsonrpc: z.literal('2.0'), method: z.string().min(1),
  id: z.union([z.string(), z.number().int().safe()]).optional(), params: z.record(z.unknown()).optional(),
}).strict();
const call = z.object({
  name: z.string().min(1).max(128), arguments: z.record(z.unknown()).default({}), _meta: z.record(z.unknown()).optional(),
}).strict();
const methods = new Set(['initialize', 'notifications/initialized', 'ping', 'tools/list', 'tools/call']);

function limiter(quotas: Record<McpToolTier, number>) {
  const windows = new Map<string, number[]>();
  let sweep = 0;
  return (keyId: string, tier: McpToolTier) => {
    const now = Date.now();
    const start = now - 60_000;
    if (now >= sweep) {
      for (const [id, times] of windows) if (times.at(-1)! <= start) windows.delete(id);
      sweep = now + 60_000;
    }
    const id = keyId + '/' + tier;
    const recent = (windows.get(id) ?? []).filter(time => time > start);
    if (recent.length >= quotas[tier]) throw new McpError(429, 'Rate limit exceeded', -32029);
    recent.push(now);
    windows.set(id, recent);
  };
}

const businessStatuses = new Set([400, 403, 404, 409, 422]);
const businessCode = /^[A-Z][A-Z0-9_]{1,63}$/;

function toolMessage(message: string) {
  const safe = redactMcpResult(message);
  return typeof safe === 'string' ? safe.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim().slice(0, 160) : '';
}

function mapToolBusinessError(error: unknown): McpError {
  if (error instanceof z.ZodError) return new McpError(400, 'Invalid parameters', -32602);
  if (error instanceof Error && 'status' in error && 'code' in error) {
    const { status, code } = error;
    if (typeof status === 'number' && businessStatuses.has(status)) {
      if (error instanceof McpError && Number.isSafeInteger(code)) {
        const machineCode = error.data?.code;
        const data = typeof machineCode === 'string' && businessCode.test(machineCode) ? { code: machineCode } : undefined;
        return new McpError(status, toolMessage(error.message) || 'Tool failed', error.code, data);
      }
      // Independently bundled tools have their own error classes. Copy only the validated code.
      if (typeof code === 'string' && businessCode.test(code)) {
        const message = toolMessage(error.message) || code;
        const reason = message.includes(code) ? message : `${code}: ${message}`;
        return new McpError(status, reason.slice(0, 160), undefined, { code });
      }
    }
  }
  return new McpError(500, 'Tool failed', -32603);
}

async function execute(tool: McpToolDefinition, args: Record<string, unknown>, actor: McpToolActor) {
  const controller = new AbortController();
  const ms = Math.min(50_000, Math.max(1_000, Number.isFinite(tool.timeoutMs) ? tool.timeoutMs! : 15_000));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new McpError(504, 'Tool timeout', -32001));
        controller.abort();
      }, ms);
    });
    const run = Promise.resolve().then(() => tool.execute(args, { actor, signal: controller.signal }));
    run.catch(() => {});
    const output = await Promise.race([deadline, run]);
    const safe = redactMcpResult(output);
    return { content: [{ type: 'text', text: typeof safe === 'string' ? safe : JSON.stringify(safe) }] };
  } catch (error) {
    if (controller.signal.aborted && error instanceof McpError) throw error;
    throw mapToolBusinessError(error);
  } finally {
    clearTimeout(timer);
  }
}

export function catalog(registry: McpRegistry, actor: McpToolActor) {
  const tools = registry.listToolsForActor(actor).map(({ domainId, name, title, description, tier, inputSchema }) =>
    ({ domainId, name, title, description, tier, inputSchema }));
  return { domains: [...new Set(tools.map(tool => tool.domainId))], tools };
}

export function safeError(error: unknown) {
  if (error instanceof McpError) return error;
  if (error instanceof z.ZodError) return new McpError(400, 'Invalid parameters', -32602);
  return new McpError(500, 'Internal error', -32603);
}

export function createMcpGateway(db: McpDatabase, registry: McpRegistry, quotas = { read: 120, controlled_write: 20 }) {
  const keys = createMcpKeys(db);
  const consume = limiter(quotas);

  async function dispatch(rpc: z.infer<typeof request>, actor: McpToolActor, audit: McpAudit) {
    const { method, params, id } = rpc;
    if ((id === undefined) !== (method === 'notifications/initialized')) {
      throw new McpError(400, 'Invalid request', -32600);
    }
    if (method === 'tools/call') {
      const input = call.parse(params);
      const resolution = registry.resolveTool(input.name, actor);
      if (resolution.status === 'not_found') {
        consume(actor.keyId, 'read');
        throw new McpError(404, 'Tool not found', -32602);
      }
      const info = resolution.status === 'ok' ? resolution.tool : resolution;
      audit.domainId = info.domainId;
      audit.toolName = info.name;
      audit.actionKind = info.tier === 'read' ? 'read' : 'write';
      consume(actor.keyId, info.tier);
      if (resolution.status === 'denied') throw new McpError(403, 'Access denied');
      audit.toolExecuted = true;
      return execute(resolution.tool, input.arguments, actor);
    }

    consume(actor.keyId, 'read');
    switch (method) {
      case 'initialize':
        return { protocolVersion: '2025-03-26', capabilities: { tools: {} },
          serverInfo: { name: 'workbench-shell', version: '1.0.0' } };
      case 'notifications/initialized': return;
      case 'ping': return {};
      case 'tools/list':
        return { tools: registry.listToolsForActor(actor).map(({ name, title, description, inputSchema }) =>
          ({ name, title, description, inputSchema })) };
      default: throw new McpError(400, 'Method not found', -32601);
    }
  }

  return async (header: unknown, body: unknown, method = 'POST') => {
    const rpc = method === 'POST' ? request.safeParse(body).data : undefined;
    const envelope = { jsonrpc: '2.0', id: rpc?.id ?? null };
    const transport = method === 'GET' || method === 'DELETE';
    const operation = transport ? method : rpc && methods.has(rpc.method) ? rpc.method : 'mcp';
    const audit = startAudit(operation, 'protocol');
    let result: unknown;
    try {
      if (!transport && method !== 'POST') throw new McpError(405, 'Method not allowed');
      const actor = await keys.authenticate(header, audit);
      if (transport) {
        if (method === 'GET' && request.safeParse(body).success) throw new McpError(405, 'RPC requires POST');
        consume(actor.keyId, 'read');
      } else {
        if (!rpc) throw new McpError(400, 'Invalid request', -32600);
        result = await dispatch(rpc, actor, audit);
      }
    } catch (error) {
      const failure = safeError(error);
      await appendAudit(db, audit, failure);
      return { status: failure.status, body: { ...envelope, error: {
        code: failure.code, message: failure.message, ...(failure.data ? { data: failure.data } : {}),
      } } };
    }
    await appendAudit(db, audit);
    if (method === 'DELETE') return { status: 204, body: null };
    // Stateless transport has no queued server messages. End the SSE stream after a comment.
    if (method === 'GET') return { status: 200, body: ': connected\n\n' };
    return result === undefined ? { status: 202, body: null } : { status: 200, body: { ...envelope, result } };
  };
}
