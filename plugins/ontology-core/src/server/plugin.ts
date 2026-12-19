import { Plugin } from '@nocobase/server';
import { activeRoleScope, recoverStaleRoleHeader, type RoleRequest } from '../../../workbench-shell/src/server/roles';
import { serverWorkbenchRegistry } from '../../../workbench-shell/src/shared/server-registry';
import { loadRuntimeConfig } from '../../../workbench-shell/src/server/runtime-config';
import { platformRegistration } from '../shell-registration';
import { searchEntities } from '../search';
import organization from '../../../../org/default/organization.json';
import { ActionError, READ_ROLES, requireRole, resolveActor, ROLE, type Actor } from './authorization';
import { ONTOLOGY_COLLECTIONS } from './collections';
import { readConfig } from './config';
import { KnowledgeService } from './knowledge';
import { OntologyMcp } from './mcp';
import { MetricQueryRegistry, MetricService } from './metrics';
import { PolicyGateRegistry } from './policy-gate';
import { RdReadonlyBridge } from './rd-readonly-bridge';
import { previewReconciliation } from './reconciliation';
import { listEntitiesPage, OntologyService } from './service';
import { isNativeOntologyResource, NativeStore } from './store';
import { mutations, type Mutation } from './validation';

export const RESOURCE = 'ontologyWorkbench';
interface Context extends RoleRequest {
  action?: { resourceName?: string; actionName?: string; params?: { values?: unknown } };
  request: { method: string; body?: unknown; origin?: string };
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

  async afterDisable() {
    this.onDisableWorkbench?.();
  }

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

  async load() {
    const config = readConfig();
    const store = new NativeStore(this.db);
    const locale = process.env.WORKBENCH_ORG_CONFIG_DIR ? loadRuntimeConfig().locale : organization.locale;
    // The shell invokes only registrations visible to this member. Supply search
    // before the standalone web app has lazy-loaded the platform route.
    this.onDisableWorkbench = serverWorkbenchRegistry(this.app).register({
      ...platformRegistration(locale),
      searchAdapter: query => searchEntities(query, locale.toLowerCase().startsWith('zh'), input => listEntitiesPage(store, input)),
    });
    for (const definition of ONTOLOGY_COLLECTIONS) {
      const collection = this.db.collection(definition);
      store.protect(definition.name, collection.model);
    }
    const service = new OntologyService(store, config.ONTOLOGY_ACTION_REQUIRE_CONFIRMATION, undefined, this.policyGate);
    const knowledge = new KnowledgeService(store);
    const metrics = new MetricService(store, this.metricQueries);
    const rpc = new OntologyMcp(service, knowledge, metrics);
    const mcp: Handler = async (ctx, next) => {
      if (ctx.request.method !== 'POST') ctx.throw(405, 'Use POST for MCP');
      ctx.set('Cache-Control', 'no-store');
      ctx.withoutDataWrapping = true;
      try {
        const actor = await this.actor(ctx);
        requireRole(actor, ...READ_ROLES);
        const origin = ctx.headers?.origin;
        if (origin !== undefined && origin !== ctx.request.origin) ctx.throw(403, 'Invalid origin');
        const body = await rpc.handle(actor, ctx.request.body ?? ctx.action?.params?.values);
        if (body === undefined) {
          ctx.body = null;
          ctx.status = 202;
        } else {
          ctx.body = body;
        }
      } catch (error) {
        if (error instanceof ActionError) ctx.throw(error.status, error.message);
        throw error;
      }
      return next();
    };
    const bridge = new RdReadonlyBridge(this.db.sequelize, config.ONTOLOGY_READONLY_RD_SCHEMA);
    const action = (fn: (actor: Actor, values: unknown) => unknown): Handler => async (ctx, next) => {
      if (ctx.request.method !== 'POST') ctx.throw(405, 'Use POST for workbench actions');
      ctx.set('Cache-Control', 'no-store');
      try {
        ctx.withoutDataWrapping = true;
        ctx.body = { data: await fn(await this.actor(ctx), ctx.action?.params?.values ?? {}) };
      } catch (error) {
        if (error instanceof ActionError) ctx.throw(error.status, error.message);
        throw error;
      }
      return next();
    };
    const actions = {
      mcp,
      searchKnowledge: action((actor, input) => knowledge.searchKnowledge(actor, input)),
      listDomains: action((actor, input) => knowledge.listDomains(actor, input)),
      proposeDraft: action((actor, input) => knowledge.proposeDraft(actor, input)),
      listDrafts: action((actor, input) => knowledge.listDrafts(actor, input)),
      reviewDraft: action((actor, input) => knowledge.reviewDraft(actor, input)),
      submitFeedback: action((actor, input) => knowledge.submitFeedback(actor, input)),
      listKnowledgeHealth: action((actor, input) => knowledge.listKnowledgeHealth(actor, input)),
      listMetrics: action((actor, input) => metrics.listMetrics(actor, input)),
      upsertMetricView: action((actor, input) => metrics.upsertMetricView(actor, input)),
      queryMetric: action((actor, input) => metrics.queryMetric(actor, input)),
      session: action((actor) => {
        requireRole(actor, ...READ_ROLES);
        return { actor, confirmationRequired: config.ONTOLOGY_ACTION_REQUIRE_CONFIRMATION };
      }),
      listConflicts: action((actor, input) => service.listConflicts(actor, input)),
      listCrosswalk: action((actor, input) => service.listCrosswalk(actor, input)),
      listEntities: action((actor, input) => service.listEntities(actor, input)),
      getEntity360: action((actor, input) => service.getEntity360(actor, input)),
      listRelations: action((actor, input) => service.listRelations(actor, input)),
      listSyncRuns: action((actor, input) => service.listSyncRuns(actor, input)),
      listAudit: action((actor, input) => service.listAudit(actor, input)),
      ingestBatch: action((actor, input) => service.ingestBatch(actor, input)),
      issueConfirmation: action((actor, input) => service.issue(actor, input)),
      getRdEvidence: action((actor, input) => {
        requireRole(actor, ...READ_ROLES);
        return bridge.lookup(input);
      }),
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
  }
}

export default PluginOntologyCoreServer;
