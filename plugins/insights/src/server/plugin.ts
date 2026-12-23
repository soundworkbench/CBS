import { Plugin } from '@nocobase/server';
import { AsyncLocalStorage } from 'node:async_hooks';
import { serverBlueprintRegistry } from '../../../workbench-shell/src/shared/server-registry';
import { INSIGHTS_BLUEPRINT_SPEC } from './blueprint';
import { EMPLOYEE_TABLES, INSIGHTS_COLLECTIONS, READONLY_COLLECTION_NAMES } from './collections';
import { NativeSyncStorage, type NativeDatabase } from './sync/native-storage';
import { InsightsSyncEngine } from './sync/sync-engine';
import { protectMirrorModel } from './sync/write-boundary';
import { createWorkbenchActions, ownerId, WORKBENCH_RESOURCE, type ActionContext, type WorkbenchHandler } from './actions';
import { InsightsData, mirrorItem } from './workbench-data';
import { newsScore } from './reader';
import { createInsightsMcpProvider, serverMcpRegistry } from './mcp';
import { InsightsSyncScheduler } from './sync/scheduler';
import { registerInsightsWorkbench } from './workbench-registration';
import { readInsightsPolicy, type InsightsPolicy } from './roles';
import { registerCurationSettings } from './settings';

interface NativeActionContext {
  state?: ActionContext['state'];
  action?: {
    resourceName?: string;
    associatedName?: string;
    actionName?: string;
    mergeParams?(values: { filter: { user_id: string } }): void;
  };
  throw(status: number, message: string): never;
}

export interface ServerHost {
  resourceManager: {
    define(resource: { name: string; only: string[]; actions: Record<string, WorkbenchHandler> }): void;
    use(middleware: typeof enforceNativeWriteBoundary, options: { tag: string; after?: string; before?: string }): void;
  };
  acl: { allow(resource: string, actions: string[], strategy: 'loggedIn'): void };
}
type TableName = string | { tableName: string; schema: string };
type HostCollection = {
  name: string;
  model: Parameters<typeof protectMirrorModel>[0] & {
    getTableName(): TableName;
    queryInterface: {
      describeTable(table: TableName): Promise<Record<string, { type: string }>>;
      changeColumn(table: TableName, name: string, definition: { type: 'TEXT'; allowNull: false }): Promise<unknown>;
    };
  };
  sync(options: { force: false; alter: { drop: false } }): Promise<void>;
};

export interface PluginDatabase extends NativeDatabase {
  collection(definition: (typeof INSIGHTS_COLLECTIONS)[number]): HostCollection;
  getCollection(name: string): HostCollection;
  on(event: 'afterDefineCollection', listener: (collection: HostCollection) => void): void;
}

export async function enforceNativeWriteBoundary(ctx: NativeActionContext, next: () => Promise<unknown>) {
  const action = ctx.action;
  if (action) {
    const resources = [action.resourceName, action.associatedName].flatMap((name) => name?.split('.') ?? []);
    const owned = resources.some((name) => EMPLOYEE_TABLES.has(name));
    const read = action.actionName === 'get' || action.actionName === 'list';
    if (!read && resources.some((name) => owned || READONLY_COLLECTION_NAMES.has(name))) {
      ctx.throw(403, 'Use a governed workbench action to update this collection');
    }
    if (owned && read) {
      const owner = ownerId(ctx.state);
      if (!owner) ctx.throw(401, 'authentication_required');
      if (resources.length > 1 && !resources.every((name) => name === action.resourceName)) {
        ctx.throw(403, 'Use the standalone Insights collection');
      }
      if (!action.mergeParams) ctx.throw(403, 'owner_scope_unavailable');
      action.mergeParams({ filter: { user_id: owner } });
    }
  }
  return next();
}

export class PluginInsightsWorkbenchServer extends Plugin {
  private unregisterWorkbench?: () => void;
  private unregisterBlueprint?: () => void;
  private unregisterMcp?: () => void;
  private unregisterSettings?: () => void;
  private readonly mcpPolicy = new AsyncLocalStorage<InsightsPolicy>();
  private readonly syncScheduler = new InsightsSyncScheduler(() => this.createSyncEngine());

  async load() {
    this.db.on('afterDefineCollection', (collection) => {
      if (READONLY_COLLECTION_NAMES.has(collection.name)) protectMirrorModel(collection.model);
    });
    for (const definition of INSIGHTS_COLLECTIONS) this.db.collection(definition);
    this.app.resourceManager.use(enforceNativeWriteBoundary, { tag: 'insights-native-write-boundary' });
    // Return 401 before the host ACL turns anonymous requests into a generic 403.
    this.app.resourceManager.use(async (ctx, next) => {
      if (ctx.action?.resourceName === WORKBENCH_RESOURCE && !ownerId(ctx.state)) {
        return ctx.throw(401, 'authentication_required');
      }
      return next();
    }, { tag: 'insights-authentication', after: 'auth', before: 'setCurrentRole' });
    // The shell resolves and lists tools synchronously. Scope its policy to this request only.
    this.app.resourceManager.use(async (ctx, next) => {
      if (!this.unregisterMcp || ctx.action?.resourceName !== 'workbenchShell' ||
          !['mcp', 'mcpCatalog'].includes(ctx.action.actionName ?? '')) return next();
      return this.mcpPolicy.run(await readInsightsPolicy(this.db), next);
    }, { tag: 'insights-mcp-policy', after: 'auth' });
    const actions = createWorkbenchActions(new InsightsData(this.db), this.syncScheduler, this.app.resourceManager, process.env);
    const only = Object.keys(actions);
    this.app.resourceManager.define({ name: WORKBENCH_RESOURCE, only, actions });
    this.app.acl.allow(WORKBENCH_RESOURCE, only, 'loggedIn');
    await this.registerWorkbench();
    this.syncScheduler.start(process.env);
  }

  private async registerWorkbench() {
    if (this.unregisterWorkbench) return;
    const data = new InsightsData(this.db);
    const initialPolicy = await readInsightsPolicy(this.db);
    const provider = createInsightsMcpProvider({ data, project: mirrorItem, score: newsScore }, {
      requestPolicy: () => {
        const current = this.mcpPolicy.getStore();
        return current === undefined ? initialPolicy : current;
      },
      legacyDataPrefix: process.env.INSIGHTS_MCP_LEGACY_PREFIX,
      legacyPublicPrefix: process.env.INSIGHTS_MCP_PUBLIC_LEGACY_PREFIX,
    });
    const unregister = serverMcpRegistry(this.app).register(provider);
    try {
      this.unregisterSettings = registerCurationSettings(this.db);
      this.unregisterWorkbench = registerInsightsWorkbench(this.app.resourceManager, data);
      this.unregisterBlueprint = serverBlueprintRegistry(this.app).register(INSIGHTS_BLUEPRINT_SPEC);
      this.unregisterMcp = unregister;
    } catch (error) {
      unregister();
      this.unregisterSettings?.();
      this.unregisterSettings = undefined;
      this.unregisterWorkbench?.();
      this.unregisterWorkbench = undefined;
      throw error;
    }
  }

  async afterDisable() {
    this.syncScheduler.stop();
    this.unregisterSettings?.();
    this.unregisterSettings = undefined;
    this.unregisterBlueprint?.();
    this.unregisterBlueprint = undefined;
    this.unregisterMcp?.();
    this.unregisterMcp = undefined;
    const unregister = this.unregisterWorkbench;
    this.unregisterWorkbench = undefined;
    unregister?.();
  }

  private async syncCollectionSchemas() {
    for (const { name, fields } of INSIGHTS_COLLECTIONS) {
      const collection = this.db.getCollection(name);
      await collection.sync({ force: false, alter: { drop: false } });
      if (fields.some((field) => field.name === 'source_id')) {
        const { model } = collection;
        const table = model.getTableName();
        const columns = await model.queryInterface.describeTable(table);
        // Earlier installs used varchar for these IDs; preserve the rows and indexes while widening.
        if (/^(?:varchar|character varying)\b/i.test(columns.source_id?.type ?? '')) {
          await model.queryInterface.changeColumn(table, 'source_id', { type: 'TEXT', allowNull: false });
        }
      }
    }
    await new NativeSyncStorage(this.db).backfillCompanyCatalog();
  }

  async install() {
    await this.syncCollectionSchemas();
  }

  async afterEnable() {
    await this.syncCollectionSchemas();
    await this.registerWorkbench();
    this.syncScheduler.start(process.env);
  }

  async upgrade() {
    await this.syncCollectionSchemas();
  }

  createSyncEngine(env: Readonly<Record<string, string | undefined>> = process.env) {
    return new InsightsSyncEngine({ env, storage: new NativeSyncStorage(this.db) });
  }
}
export default PluginInsightsWorkbenchServer;
