import { createPlatformConfigRegistry } from './platform-config';
import { isDesignSystemViewer } from './design-system';
import { createWorkbenchRegistry, type WorkbenchRegistry } from './registry';
import type { BlueprintWorkbenchSpec } from '@soundworkbench/workbench-kit/blueprint';
import { createBlueprintRegistry } from './blueprint';

const key = Symbol.for('soundworkbench.shell.registries');
const mcpKey = Symbol.for('soundworkbench.shell.mcpRegistries');
const blueprintKey = Symbol.for('soundworkbench.shell.blueprintRegistries');
const runtime = globalThis as typeof globalThis & {
  [key]?: WeakMap<object, WorkbenchRegistry>;
  [mcpKey]?: WeakMap<object, McpRegistry>;
  [blueprintKey]?: WeakMap<object, BlueprintRegistry>;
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

export interface BlueprintSummary {
  id: string;
  name: string;
  version: string | null;
  moduleCount: number;
  leafCount: number;
  verifiedCount: number;
  needsEvidenceCount: number;
  contractsCount: number;
  tabCompliantModules: number;
  architectureBlocksCount: number;
}

export type RegisteredBlueprint = BlueprintWorkbenchSpec & { version?: string };
export interface BlueprintRegistry {
  register(spec: RegisteredBlueprint): () => void;
  listSummaries(): BlueprintSummary[];
  get(id: string): RegisteredBlueprint | null;
}

export function serverBlueprintRegistry({ resourceManager }: { resourceManager: object }): BlueprintRegistry {
  const registries = runtime[blueprintKey] ??= new WeakMap();
  let registry = registries.get(resourceManager);
  if (!registry) {
    registry = createBlueprintRegistry();
    registries.set(resourceManager, registry);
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
      return actor.roles.length > 0 && !isDesignSystemViewer(actor.roles) && tool.canAccess?.(actor) === true;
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

// Keep the public contract in the existing server-registry declaration entry.
export interface AttachmentScope {
  domain: string;
  entityType: string;
  entityId: string;
}
export type ThumbnailFormat = 'png' | 'jpeg' | 'webp';
export type ThumbnailStatus = 'pending' | 'ready' | 'unsupported' | 'failed';
export interface AttachmentMetadata extends AttachmentScope {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  thumbnailStatus: ThumbnailStatus;
  encryptedFlag: boolean;
  visibility: 'private' | 'domain';
  uploadedBy: string;
  createdAt: string;
}
export interface AttachmentUpload extends AttachmentScope {
  filename: string;
  mimeType: string;
  contentBase64: string;
  sha256?: string;
  encryptedFlag?: boolean;
  visibility?: AttachmentMetadata['visibility'];
}
export interface AttachmentActor {
  userId: string;
  roles: readonly string[];
}
export interface AttachmentPolicy {
  canAccess(ctx: AttachmentActor & {
    action: 'list' | 'register' | 'get' | 'thumbnail' | 'delete';
    source: 'session' | 'mcp';
    transaction?: object;
  }, record: Readonly<AttachmentScope & Partial<AttachmentMetadata>>): boolean | Promise<boolean>;
  // MCP discovery and calls require explicit domain opt-in in addition to record access.
  canListViaMcp?(actor: AttachmentActor): boolean;
}
export type ThumbnailRenderer = (content: Uint8Array, options: {
  width: number; format: ThumbnailFormat;
}) => Promise<Uint8Array>;
export interface AttachmentStorage {
  read(key: string): Promise<Uint8Array | undefined>;
  /** Atomically publish a complete object without replacing an existing one. */
  putIfAbsent(key: string, content: Uint8Array): Promise<boolean>;
  remove(key: string): Promise<void>;
}
export interface ShellSessionContext {
  state?: {
    currentUser?: { id?: unknown };
    currentRole?: unknown;
    currentRoles?: unknown;
    isApiKey?: boolean;
    authTokenRole?: unknown;
  };
}
export type AttachmentContext = ShellSessionContext;
export interface AttachmentService {
  register(ctx: AttachmentContext, upload: AttachmentUpload): Promise<AttachmentMetadata>;
  list(ctx: AttachmentContext, query: AttachmentScope & { limit?: number; offset?: number }):
    Promise<{ items: AttachmentMetadata[]; hasMore: boolean }>;
  get(ctx: AttachmentContext, query: { id: string }): Promise<{ record: AttachmentMetadata; content: Uint8Array }>;
  thumbnail(ctx: AttachmentContext, query: { id: string; width?: number; format?: ThumbnailFormat }):
    Promise<{ status: ThumbnailStatus; format: ThumbnailFormat; content?: Uint8Array }>;
  delete(ctx: AttachmentContext, query: { id: string }): Promise<{ id: string }>;
}
interface AttachmentBindings {
  domains: Map<string, AttachmentPolicy>;
  renderers: Map<string, ThumbnailRenderer>;
  storage?: AttachmentStorage;
  service?: AttachmentService;
}
const attachmentKey = Symbol.for('soundworkbench.shell.attachments');
const attachmentRuntime = globalThis as typeof globalThis & { [attachmentKey]?: WeakMap<object, AttachmentBindings> };
export function attachmentBindings({ resourceManager }: { resourceManager: object }): AttachmentBindings {
  const apps = attachmentRuntime[attachmentKey] ??= new WeakMap();
  let bindings = apps.get(resourceManager);
  if (!bindings) {
    bindings = { domains: new Map(), renderers: new Map() };
    apps.set(resourceManager, bindings);
  }
  return bindings;
}

function addBinding<T>(map: Map<string, T>, name: string, value: T) {
  if (map.has(name)) throw new Error('Duplicate service registration');
  map.set(name, value);
  return () => { if (map.get(name) === value) map.delete(name); };
}

export function serverAttachments(app: { resourceManager: object }) {
  const bindings = attachmentBindings(app);
  function service() {
    if (!bindings.service) throw new Error('Attachment service unavailable');
    return bindings.service;
  }
  const calls: AttachmentService = {
    register: (ctx, upload) => service().register(ctx, upload),
    list: (ctx, input) => service().list(ctx, input),
    get: (ctx, input) => service().get(ctx, input),
    thumbnail: (ctx, input) => service().thumbnail(ctx, input),
    delete: (ctx, input) => service().delete(ctx, input),
  };
  return {
    ...calls,
    registerDomain(domain: string, policy: AttachmentPolicy) {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(domain) || typeof policy.canAccess !== 'function') {
        throw new Error('Invalid attachment domain');
      }
      return addBinding(bindings.domains, domain, policy);
    },
    registerRenderer(mimeType: string, renderer: ThumbnailRenderer) {
      return addBinding(bindings.renderers, mimeType, renderer);
    },
    useStorage(storage: AttachmentStorage) {
      if (bindings.storage) throw new Error('Attachment storage already configured');
      bindings.storage = storage;
    },
  };
}

// Shared by independently bundled host plugins through the existing declaration entry.
export interface NotificationInput {
  domain: string;
  objectId: string;
  eventType: 'approval_request' | 'reminder' | 'mention' | 'status_change';
  channel?: string;
  dedupeKey: string;
  recipientUserId: string | number;
  title: string;
  summary?: string;
  actionUrl?: string;
  payload?: Record<string, unknown>;
}
export interface DeliveryReceipt {
  id: string;
  status: 'queued' | 'sent' | 'failed' | 'suppressed';
  retryCount: number;
}
export type NotificationMessage = Omit<NotificationInput, 'recipientUserId'> & {
  id: string;
  recipientUserId: string;
  effectiveRecipientUserId: string;
  channel: string;
};
export type NotificationAdapter = (message: Readonly<NotificationMessage>) => Promise<void | 'sent' | 'suppressed'>;
export interface UserChannelIdentity {
  userId: string;
  channel: 'feishu';
  externalIdType: 'open_id' | 'union_id';
  externalId: string;
  source: string;
}
export type ApprovalDecision = 'approve' | 'reject';
export interface NotificationPolicy {
  canRemind?(actor: { userId: string; roles: readonly string[] }, request: Readonly<NotificationInput>,
    effectiveRecipientUserId: string, transaction: object): boolean | Promise<boolean>;
  // The domain must authorize the business object and update it in this transaction.
  decide?(actor: { userId: string; roles: readonly string[] }, message: Readonly<NotificationMessage>,
    decision: ApprovalDecision, transaction: object): Promise<boolean>;
}
interface NotificationService {
  upsertUserChannelIdentity(input: Omit<UserChannelIdentity, 'userId'> & { userId: string | number }): Promise<void>;
  resolveUserChannelIdentity(userId: string | number, channel?: 'feishu'): Promise<UserChannelIdentity | null>;
  resolveEffectiveApprover(userId: string | number, domain: string, atTime?: Date | string | number): Promise<string>;
  send(message: NotificationInput): Promise<DeliveryReceipt>;
  dispatchDue(limit?: number): Promise<DeliveryReceipt[]>;
  handleApproval(ctx: ShellSessionContext, input: { id: string; decision: ApprovalDecision }): Promise<void>;
}
interface NotificationBindings {
  channels: Map<string, NotificationAdapter>;
  policies: Map<string, NotificationPolicy>;
  service?: NotificationService;
}
const notificationKey = Symbol.for('soundworkbench.shell.notifications');
const notificationRuntime = globalThis as typeof globalThis & { [notificationKey]?: WeakMap<object, NotificationBindings> };
export function notificationBindings({ resourceManager }: { resourceManager: object }): NotificationBindings {
  const apps = notificationRuntime[notificationKey] ??= new WeakMap();
  let bindings = apps.get(resourceManager);
  if (!bindings) {
    bindings = { channels: new Map(), policies: new Map() };
    apps.set(resourceManager, bindings);
  }
  return bindings;
}

export function serverNotifications(app: { resourceManager: object }) {
  const bindings = notificationBindings(app);
  function service() {
    if (!bindings.service) throw new Error('Notification service unavailable');
    return bindings.service;
  }
  const calls: NotificationService = {
    upsertUserChannelIdentity: input => service().upsertUserChannelIdentity(input),
    resolveUserChannelIdentity: (...args) => service().resolveUserChannelIdentity(...args),
    resolveEffectiveApprover: (...args) => service().resolveEffectiveApprover(...args),
    send: message => service().send(message),
    dispatchDue: limit => service().dispatchDue(limit),
    handleApproval: (ctx, input) => service().handleApproval(ctx, input),
  };
  return {
    ...calls,
    registerChannelAdapter(channel: string, adapter: NotificationAdapter) {
      if (!/^[a-z][a-z0-9_-]{0,63}$/.test(channel) || channel === 'inbox' || typeof adapter !== 'function') {
        throw new Error('Invalid notification adapter');
      }
      return addBinding(bindings.channels, channel, adapter);
    },
    registerDomain(domain: string, policy: NotificationPolicy) {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(domain)) throw new Error('Invalid notification domain');
      return addBinding(bindings.policies, domain, policy);
    },
  };
}

export function resolveEffectiveApprover(app: { resourceManager: object }, userId: string | number,
  domain: string, atTime?: Date | string | number) {
  return serverNotifications(app).resolveEffectiveApprover(userId, domain, atTime);
}

// Keep the published types in this declaration entry for independently bundled plugins.
export interface GuardActor {
  userId: string;
  roles: readonly string[];
}
export interface GuardResource {
  domain: string;
  resourceType: string;
  resourceId: string | number;
}
export interface GuardRequest extends GuardResource {
  actionType: 'download' | 'export' | 'preview' | 'batch_read';
  /** Supply the policy and status from trusted domain records, never from request parameters. */
  requireSignedOff?: boolean;
  signOffStatus?: string | null;
}
export interface GuardOptions {
  exemptRoles?: readonly string[];
  exportLimit?: number;
  windowMs?: number;
}
export interface WatermarkPayload {
  text: string;
  watermark_digest: string;
}
export type GuardPolicyHook = (actor: Readonly<GuardActor>, request: Readonly<GuardRequest>) => boolean | Promise<boolean>;
export interface SecurityGuardService {
  buildWatermarkPayload(actor: GuardActor, resource: GuardResource, now?: Date): WatermarkPayload;
  /** Denials reject with status and reason_code after the audit entry commits. */
  evaluateResourceAccess(ctx: ShellSessionContext, request: GuardRequest): Promise<{
    decision: 'allow'; watermark: WatermarkPayload;
  }>;
}
interface GuardBindings {
  policies: Map<string, GuardPolicyHook>;
  options: Map<string, GuardOptions>;
  service?: SecurityGuardService;
}
const guardKey = Symbol.for('soundworkbench.shell.securityGuard');
const guardRuntime = globalThis as typeof globalThis & { [guardKey]?: WeakMap<object, GuardBindings> };
export function securityGuardBindings({ resourceManager }: { resourceManager: object }): GuardBindings {
  const apps = guardRuntime[guardKey] ??= new WeakMap();
  let bindings = apps.get(resourceManager);
  if (!bindings) {
    bindings = { policies: new Map(), options: new Map() };
    apps.set(resourceManager, bindings);
  }
  return bindings;
}

export function serverSecurityGuard(app: { resourceManager: object }) {
  const bindings = securityGuardBindings(app);
  function service() {
    if (!bindings.service) throw new Error('Security guard unavailable');
    return bindings.service;
  }
  function checkDomain(domain: string) {
    if (typeof domain !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(domain)) throw new Error('Invalid guard domain');
  }
  const calls: SecurityGuardService = {
    buildWatermarkPayload: (...args) => service().buildWatermarkPayload(...args),
    evaluateResourceAccess: (...args) => service().evaluateResourceAccess(...args),
  };
  return {
    ...calls,
    registerPolicyHook(domain: string, hook: GuardPolicyHook) {
      checkDomain(domain);
      if (typeof hook !== 'function') throw new Error('Invalid guard hook');
      return addBinding(bindings.policies, domain, hook);
    },
    configureDomain(domain: string, options: GuardOptions) {
      checkDomain(domain);
      const { exportLimit = 10, windowMs = 60_000, exemptRoles = [] } = options;
      if (!Number.isSafeInteger(exportLimit) || exportLimit < 1 ||
          !Number.isSafeInteger(windowMs) || windowMs < 1 || windowMs > 86_400_000 ||
          !Array.isArray(exemptRoles) || exemptRoles.some(role => typeof role !== 'string' || !role.trim())) {
        throw new Error('Invalid guard options');
      }
      return addBinding(bindings.options, domain, Object.freeze({
        exportLimit, windowMs, exemptRoles: Object.freeze([...exemptRoles]),
      }));
    },
  };
}

// The Sequelize instance is shared by host plugins and isolated per database.
export interface PlatformConfigDefinition {
  namespace: string;
  module: string;
  title: string;
  defaultValue: unknown;
  validate(value: unknown): boolean;
  editableRoles: readonly string[];
  readRoles: readonly string[];
}
export interface PlatformConfigRegistry {
  register(definition: PlatformConfigDefinition): () => void;
  get(namespace: string, module: string): Readonly<PlatformConfigDefinition> | undefined;
  list(namespace?: string): Readonly<PlatformConfigDefinition>[];
}
const configKey = Symbol.for('soundworkbench.shell.platformConfigs');
const configRuntime = globalThis as typeof globalThis & { [configKey]?: WeakMap<object, PlatformConfigRegistry> };
export function platformConfigRegistry(db: { sequelize: object }): PlatformConfigRegistry {
  const registries = configRuntime[configKey] ??= new WeakMap();
  let registry = registries.get(db.sequelize);
  if (!registry) {
    registry = createPlatformConfigRegistry();
    registries.set(db.sequelize, registry);
  }
  return registry;
}
