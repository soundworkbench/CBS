import { Plugin } from '@nocobase/server';
import { getAuthCookieName } from '@nocobase/utils';
import { planningCollections } from './collections';
import { hostDatabase } from './database';
import { createMcpHandler, planningMcpMiddleware } from './mcp/http';
import { applyPlanningSchema, migrationOwnerColumn } from './migrations/schema';
import { directPlanningReferences, type PlanningReferences } from './ontology';

import {
  serverBlueprintRegistry,
  serverMcpRegistry,
  serverWorkbenchRegistry,
} from '../../../workbench-shell/src/shared/server-registry';
import { planningRegistration, registerPlanning } from '../shared/workbench';
import { planningBlueprintSpec } from './blueprint';
import { createPlanningMcpProvider } from './mcp/provider';
import { pendingPlanning, searchPlanning } from './workbench/adapters';
import { prepareWorkbenchRoles, type RoleReader } from './workbench/roles';
import { credentialBindings } from './workbench/credentials';
import { registerPlanningSettings } from './workbench/planning-settings';
import { createWorkbenchActions, resources } from './workbench/routes';

const planningResourceNames = new Set(planningCollections.map(({ name }) => name as string));
const privateCollections = new Set(['plan_credentials', 'plan_call_logs']);

export class PluginPlanningWorkbenchServer extends Plugin {
  references!: PlanningReferences;
  private unregisterWorkbench?: () => void;
  private unregisterMcp?: () => void;
  private unregisterBlueprint?: () => void;
  private unregisterConfig?: () => void;

  async afterDisable() {
    this.unregisterConfig?.();
    this.unregisterConfig = undefined;
    this.unregisterMcp?.();
    this.unregisterMcp = undefined;
    this.unregisterBlueprint?.();
    this.unregisterBlueprint = undefined;
    this.unregisterWorkbench?.();
    this.unregisterWorkbench = undefined;
  }

  async beforeLoad() {
    if (this.db.sequelize.getDialect() !== 'postgres') throw new Error('Planning Workbench requires PostgreSQL');
    const storage = hostDatabase(this.db.sequelize);
    const [state] = await storage.query<{ installed: boolean; legacy: boolean }>(`SELECT
      EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'planning' AND table_name = 'planning_lines' AND column_name = $1) AS installed,
      to_regclass('planning.plan_records') IS NOT NULL AS legacy`, [migrationOwnerColumn]);
    if (state.legacy) throw new Error('Planning Workbench requires a separate target database');
    if (!state.installed) await this.install();
  }

  async install() {
    await applyPlanningSchema(hostDatabase(this.db.sequelize));
  }

  async load() {
    for (const collection of planningCollections) this.db.collection(collection);
    this.app.acl.use(async (ctx, next) => {
      const name = ctx.action?.resourceName ?? '';
      if (name.split('.').some((part) => privateCollections.has(part))) ctx.throw(404);
      if (name.split('.').some((part) => planningResourceNames.has(part))) ctx.throw(403);
      await next();
    });

    const db = hostDatabase(this.db.sequelize);
    const schema = this.db.options.schema || 'public';
    this.references = directPlanningReferences(db.query, {
      ontologySchema: process.env.PLANNING_ONTOLOGY_SCHEMA || schema,
      rdSchema: process.env.PLANNING_RD_SCHEMA || schema,
    });
    const audit = this.db.getRepository('plan_line_owner_audit');
    if (!audit) throw new Error('Planning Workbench requires its transition audit collection');
    const readRoles: RoleReader = async (id) => {
      const rows = await this.db.getRepository('rolesUsers')?.find({ filter: { userId: id }, fields: ['roleName'], raw: true });
      return (rows ?? []).map(({ roleName }) => roleName);
    };
    this.app.resourceManager.use(prepareWorkbenchRoles(resources, readRoles, getAuthCookieName), {
      tag: 'planning-workbench-roles', after: 'auth', before: 'setCurrentRole',
    });
    const bindings = credentialBindings(process.env.PLANNING_MCP_IDENTITY_BINDINGS);
    const actions = createWorkbenchActions(db, this.references, readRoles,
      (values, transaction) => audit.create({ values, transaction }), (id) => bindings.get(id));
    for (const name of resources) {
      this.app.resourceManager.define({ name, actions });
      this.app.acl.allow(name, Object.keys(actions), 'loggedIn');
    }
    this.unregisterConfig?.();
    this.unregisterConfig = registerPlanningSettings(this.db);
    this.unregisterWorkbench?.();
    this.unregisterWorkbench = registerPlanning(serverWorkbenchRegistry(this.app), planningRegistration({
      searchAdapter: (input) => searchPlanning(db.query, this.references, input),
      pendingCountAdapter: (actor) => pendingPlanning(db.query, actor),
    }));
    this.unregisterMcp?.();
    this.unregisterMcp = serverMcpRegistry(this.app).register(createPlanningMcpProvider(db, this.references, async (id) => {
      const [user] = await this.db.getRepository('users')?.find({ filter: { id }, fields: ['username'], raw: true }) ?? [];
      return { unionId: bindings.get(id), username: user?.username };
    }));
    this.unregisterBlueprint?.();
    this.unregisterBlueprint = serverBlueprintRegistry(this.app).register(planningBlueprintSpec);
    this.app.use(planningMcpMiddleware(createMcpHandler(db, { references: this.references })), {
      tag: 'planning-mcp',
      before: ['logger', 'bodyParser', 'dataWrapping'],
    });
  }
}

export default PluginPlanningWorkbenchServer;
export { planningCollections };
export { directPlanningReferences, unavailableReferences } from './ontology';
export type { PlanningReferences } from './ontology';
