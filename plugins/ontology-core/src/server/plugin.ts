import { statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Plugin } from '@nocobase/server';
import { activeRoleScope, recoverStaleRoleHeader, type RoleRequest } from '../../../workbench-shell/src/server/roles';
import { serverBlueprintRegistry, serverMcpRegistry, serverWorkbenchRegistry } from '../../../workbench-shell/src/shared/server-registry';
import { loadRuntimeConfig } from '../../../workbench-shell/src/server/runtime-config';
import { platformRegistration } from '../shell-registration';
import { searchEntities } from '../search';
import organization from '../../../../org/default/organization.json';
import { ActionError, READ_ROLES, requireRole, resolveActor, ROLE, type Actor } from './authorization';
import { PLATFORM_BLUEPRINT_SPEC } from './blueprint';
import { ONTOLOGY_COLLECTIONS } from './collections';
import { readConfig } from './config';
import { KnowledgeService } from './knowledge';
import { createMcp, createOntologyMcpProvider } from './mcp';
import { MetricQueryRegistry, MetricService } from './metrics';
import { PolicyGateRegistry } from './policy-gate';
import { RdReadonlyBridge } from './rd-readonly-bridge';
import { previewReconciliation } from './reconciliation';
import { OntologyService } from './service';
import { isNativeOntologyResource, NativeStore } from './store';
import { mutations, type Mutation } from './validation';

export const RESOURCE = 'ontologyWorkbench';
interface Context extends RoleRequest {
  action?: { resourceName?: string; actionName?: string; params?: { values?: unknown } };
  request: { method: string; body?: unknown };
  origin?: string;
  status?: number;
  body: unknown;
  withoutDataWrapping?: boolean;
  set(name: string, value: string): void;
  throw(status: number, message: string): never;
}
type Handler = (ctx: Context, next: () => Promise<unknown>) => Promise<unknown>;
export interface HostApp {
  resourceManager: {
    use(handler: Handler, options: { tag: string; before?: 'setCurrentRole'; after?: 'auth' }): void;
    define(definition: { name: string; actions: Record<string, Handler> }): void;
  };
  acl: { allow(resource: string, actions: string[], role: 'loggedIn'): void };
}

export async function blockNativeOntologyActions(ctx: Context, next: () => Promise<unknown>) {
  if (isNativeOntologyResource(ctx.action?.resourceName)) {
    ctx.throw(403, 'Use the scoped ontology workbench actions');
  }
  return next();
}

export class PluginOntologyCoreServer extends Plugin {
  readonly policyGate = new PolicyGateRegistry();
  readonly metricQueries = new MetricQueryRegistry();
  private onDisableWorkbench?: () => void;
  private onDisableMcp?: () => void;
  private onDisableBlueprint?: () => void;

  private unregister() {
    this.onDisableBlueprint?.();
    this.onDisableBlueprint = undefined;
    this.onDisableMcp?.();
    this.onDisableMcp = undefined;
    this.onDisableWorkbench?.();
    this.onDisableWorkbench = undefined;
  }

  async disable() { this.unregister(); }
  async afterDisable() { this.unregister(); }
  async remove() { this.unregister(); }

  private async readGrants(userId: string | number) {
    return await this.db.getRepository('rolesUsers')?.find({
      filter: { userId }, fields: ['roleName', 'default'], raw: true,
    }) ?? [];
  }

  private async actor(ctx: Context): Promise<Actor> {
    const userId = ctx.state?.currentUser?.id;
    if ((typeof userId !== 'number' && typeof userId !== 'string') || !String(userId).trim()) return { id: '', roles: [] };
    const grants = await this.readGrants(userId);
    const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
    return resolveActor(userId, activeRole, activeRoles, grants.map((row) => row.roleName), isApiKey);
  }

  private async loadMetricsRegistryAdapter(explicitPath?: string) {
    let resolved: string | undefined;
    if (explicitPath) {
      resolved = path.resolve(explicitPath);
      if (!/\.(?:m?js)$/i.test(resolved)) {
        throw new Error(`Invalid ONTOLOGY_METRICS_REGISTRY_PATH: expected a .mjs or .js file (${resolved})`);
      }
      const stat = statSync(resolved, { throwIfNoEntry: false });
      if (!stat || !stat.isFile()) {
        throw new Error(`Invalid ONTOLOGY_METRICS_REGISTRY_PATH: file not found (${resolved})`);
      }
    } else if (process.env.WORKBENCH_ORG_CONFIG_DIR) {
      const candidate = path.resolve(process.env.WORKBENCH_ORG_CONFIG_DIR, '../../metrics/runtime-adapter.mjs');
      const stat = statSync(candidate, { throwIfNoEntry: false });
      if (stat?.isFile()) resolved = candidate;
    }
    if (!resolved) return;
    try {
      const mod = await import(pathToFileURL(resolved).href);
      const register = typeof mod?.registerOntologyMetrics === 'function'
        ? mod.registerOntologyMetrics
        : typeof mod?.default?.registerOntologyMetrics === 'function'
          ? mod.default.registerOntologyMetrics
          : undefined;
      if (register) {
        await register(this.metricQueries, { sequelize: this.db.sequelize });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[ontology-core] Failed to load metrics registry adapter (${resolved}): ${message}`);
    }
  }

  async load() {
    this.unregister();
    const config = readConfig();
    const store = new NativeStore(this.db);
    const locale = process.env.WORKBENCH_ORG_CONFIG_DIR ? loadRuntimeConfig().locale : organization.locale;
    for (const definition of ONTOLOGY_COLLECTIONS) {
      const collection = this.db.collection(definition);
      store.protect(definition.name, collection.model);
    }
    const service = new OntologyService(store, config.ONTOLOGY_ACTION_REQUIRE_CONFIRMATION, undefined, this.policyGate);
    await this.loadMetricsRegistryAdapter(config.ONTOLOGY_METRICS_REGISTRY_PATH);
    const metrics = new MetricService(store, this.metricQueries);
    const knowledge = new KnowledgeService(store, metrics);
    const rpc = createMcp(service, knowledge, metrics);
    const mcp: Handler = async (ctx, next) => {
      ctx.set('Cache-Control', 'no-store');
      ctx.withoutDataWrapping = true;
      if (ctx.request.method !== 'POST') {
        ctx.set('Allow', 'POST');
        ctx.throw(405, 'Use POST for MCP');
      }
      if (ctx.headers?.origin && ctx.headers.origin !== ctx.origin) ctx.throw(403, 'Origin unavailable');
      try {
        const result = await rpc(await this.actor(ctx), ctx.request.body ?? ctx.action?.params?.values);
        ctx.body = result;
        if (result === null) ctx.status = 202;
      } catch (error) {
        if (error instanceof ActionError) ctx.throw(error.status, error.message);
        throw error;
      }
      return next();
    };
    const bridge = new RdReadonlyBridge(this.db.sequelize, config.ONTOLOGY_READONLY_RD_SCHEMA);
    const action = <T>(
      fn: (actor: Actor, values: unknown) => T | Promise<T>,
      response: (data: T) => unknown = data => ({ data }),
    ): Handler => async (ctx, next) => {
      if (ctx.request.method !== 'POST') ctx.throw(405, 'Use POST for workbench actions');
      ctx.set('Cache-Control', 'no-store');
      try {
        ctx.withoutDataWrapping = true;
        const actor = await this.actor(ctx);
        requireRole(actor, ...READ_ROLES);
        ctx.body = response(await fn(actor, ctx.action?.params?.values ?? {}));
      } catch (error) {
        if (error instanceof ActionError) ctx.throw(error.status, error.message);
        throw error;
      }
      return next();
    };
    const actions = {
      mcp,
      setNodeLock: action((actor, input) => service.setNodeLock(actor, input)),
      listLockedNodes: action((actor, input) => service.listLockedNodes(actor, input)),
      previewDraftImpact: action((actor, input) => knowledge.previewDraftImpact(actor, input)),
      searchKnowledge: action((actor, input) => knowledge.searchKnowledge(actor, input)),
      proposeDraft: action((actor, input) => knowledge.proposeDraft(actor, input)),
      listDrafts: action((actor, input) => knowledge.listDrafts(actor, input)),
      reviewDraft: action((actor, input) => knowledge.reviewDraft(actor, input)),
      submitFeedback: action((actor, input) => knowledge.submitFeedback(actor, input)),
      listKnowledgeHealth: action((actor, input) => knowledge.listKnowledgeHealth(actor, input)),
      listMetrics: action((actor, input) => metrics.listMetrics(actor, input)),
      upsertMetricView: action((actor, input) => metrics.upsertMetricView(actor, input)),
      queryMetric: action((actor, input) => metrics.queryMetric(actor, input)),
      session: action(actor => ({ actor, confirmationRequired: config.ONTOLOGY_ACTION_REQUIRE_CONFIRMATION })),
      listConflicts: action((actor, input) => service.listConflicts(actor, input)),
      listCrosswalk: action((actor, input) => service.listCrosswalk(actor, input)),
      listEntities: action((actor, input) => service.listEntities(actor, input)),
      getEntity360: action((actor, input) => service.getEntity360(actor, input)),
      listRelations: action((actor, input) => service.listRelations(actor, input)),
      listSyncRuns: action((actor, input) => service.listSyncRuns(actor, input)),
      listAudit: action((actor, input) => service.listAudit(actor, input)),
      ingestBatch: action((actor, input) => service.ingestBatch(actor, input)),
      issueConfirmation: action((actor, input) => service.issue(actor, input)),
      getRdEvidence: action(
        (actor, input) => bridge.lookup(input, actor),
        data => ({ data, meta: { truncated: data.truncated } }),
      ),
      previewReconciliation: action((actor, input) => {
        requireRole(actor, ROLE.admin, ROLE.steward, ROLE.integration);
        return previewReconciliation(config, input);
      }),
      ...Object.fromEntries((Object.keys(mutations) as Mutation[]).map((name) =>
        [name, action((actor, input) => service.execute(name, actor, input))])),
    };
    this.app.resourceManager.use(blockNativeOntologyActions, { tag: 'ontology-native-protection' });
    this.app.resourceManager.use(async (ctx, next) => {
      if (ctx.action?.resourceName === RESOURCE) await recoverStaleRoleHeader(ctx, (id) => this.readGrants(id));
      return next();
    }, { tag: 'ontology-role-recovery', before: 'setCurrentRole', after: 'auth' });
    this.app.resourceManager.define({ name: RESOURCE, actions });
    this.app.acl.allow(RESOURCE, Object.keys(actions), 'loggedIn');

    this.onDisableWorkbench = serverWorkbenchRegistry(this.app).register({
      ...platformRegistration(locale),
      async searchAdapter(query, _signal, context) {
        const actor = { id: context?.userId ?? '', roles: [...(context?.roles ?? [])] };
        requireRole(actor, ...READ_ROLES);
        return searchEntities(query, locale.toLowerCase().startsWith('zh'), input => service.listEntities(actor, input));
      },
    });
    try {
      this.onDisableMcp = serverMcpRegistry(this.app).register(createOntologyMcpProvider(service, knowledge, metrics));
      this.onDisableBlueprint = serverBlueprintRegistry(this.app).register(PLATFORM_BLUEPRINT_SPEC);
    } catch (error) {
      this.unregister();
      throw error;
    }
  }
}

export default PluginOntologyCoreServer;
