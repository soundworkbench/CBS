import { createWorkbenchRegistry, type WorkbenchRegistry } from './registry';

const key = Symbol.for('soundworkbench.shell.registries');
const mcpKey = Symbol.for('soundworkbench.shell.mcpRegistries');
const runtime = globalThis as typeof globalThis & {
  [key]?: WeakMap<object, WorkbenchRegistry>;
  [mcpKey]?: WeakMap<object, McpRegistry>;
};

export function serverWorkbenchRegistry(app: { resourceManager: object }): WorkbenchRegistry {
  const registries = runtime[key] ??= new WeakMap();
  // NocoBase wraps the application in a separate proxy for each plugin.
  const keyForApp = app.resourceManager;
  let registry = registries.get(keyForApp);
  if (!registry) {
    registry = createWorkbenchRegistry();
    registries.set(keyForApp, registry);
  }
  return registry;
}

export interface McpToolActor {
  userId: string;
  numericUserId: number | null;
  displayName: string;
  roles: readonly string[];
  keyId: string;
  keyPrefix: string;
  keyName: string;
}

export type McpToolTier = 'read' | 'controlled_write';

export interface McpToolDefinition {
  name: string;
  legacyAliases?: readonly string[];
  title?: string;
  description: string;
  tier: McpToolTier;
  inputSchema: Record<string, unknown>;
  canAccess?: (actor: McpToolActor) => boolean;
  timeoutMs?: number;
  execute: (args: Record<string, unknown>, ctx: { actor: McpToolActor; signal: AbortSignal }) => Promise<unknown>;
}

export interface McpToolProvider {
  domainId: string;
  namespacePrefixes: readonly string[];
  canAccess?: (actor: McpToolActor) => boolean;
  tools: readonly McpToolDefinition[];
}

type RegisteredTool = Readonly<McpToolDefinition & { domainId: string }>;
type Resolution =
  | { status: 'ok'; tool: RegisteredTool }
  | { status: 'denied'; domainId: string; name: string; tier: McpToolTier }
  | { status: 'not_found' };

export interface McpRegistry {
  register(provider: McpToolProvider): () => void;
  countTools(): number;
  listToolsForActor(actor: McpToolActor): RegisteredTool[];
  resolveTool(name: string, actor: McpToolActor): Resolution;
}

const identifier = /^[a-zA-Z0-9_.-]{1,128}$/;

export function createMcpRegistry(): McpRegistry {
  const names = new Map<string, RegisteredTool>();
  const tools = new Set<RegisteredTool>();
  function allowed(tool: RegisteredTool, actor: McpToolActor) {
    try {
      return actor.roles.length > 0 && tool.canAccess?.(actor) === true;
    } catch {
      return false;
    }
  }
  return {
    register({ domainId, namespacePrefixes, canAccess, tools: definitions }) {
      if (!identifier.test(domainId) || !namespacePrefixes.length || !namespacePrefixes.every(p => identifier.test(p))) {
        throw new Error('Invalid MCP namespace');
      }
      // Stage the entire provider so a collision never leaves a partial registration.
      const staged = new Map<string, RegisteredTool>();
      for (const definition of definitions) {
        if (!namespacePrefixes.some(prefix => definition.name.startsWith(prefix)) ||
            !['read', 'controlled_write'].includes(definition.tier) || typeof definition.execute !== 'function') {
          throw new Error('Invalid MCP tool');
        }
        const check = definition.canAccess;
        const tool: RegisteredTool = Object.freeze({
          ...definition, domainId, legacyAliases: Object.freeze([...(definition.legacyAliases ?? [])]),
          canAccess: (actor: McpToolActor) => canAccess?.(actor) === true && (check === undefined || check(actor) === true),
        });
        for (const name of [tool.name, ...tool.legacyAliases!]) {
          if (!identifier.test(name) || names.has(name) || staged.has(name)) {
            throw new Error('Invalid or duplicate MCP tool name');
          }
          staged.set(name, tool);
        }
      }
      for (const [name, tool] of staged) {
        names.set(name, tool);
        tools.add(tool);
      }
      return () => {
        for (const [name, tool] of staged) {
          if (names.get(name) === tool) names.delete(name);
          tools.delete(tool);
        }
      };
    },
    countTools: () => tools.size,
    listToolsForActor: actor => [...tools].filter(tool => allowed(tool, actor)),
    resolveTool(name, actor) {
      const tool = names.get(name);
      if (!tool) return { status: 'not_found' };
      if (!allowed(tool, actor)) return { status: 'denied', domainId: tool.domainId, name: tool.name, tier: tool.tier };
      return { status: 'ok', tool };
    },
  };
}

export function serverMcpRegistry({ resourceManager }: { resourceManager: object }): McpRegistry {
  const registries = runtime[mcpKey] ??= new WeakMap();
  let registry = registries.get(resourceManager);
  if (!registry) {
    registry = createMcpRegistry();
    registries.set(resourceManager, registry);
  }
  return registry;
}
