import { Plugin } from '@nocobase/server';
import { serverBlueprintRegistry, serverWorkbenchRegistry } from '../../../workbench-shell/src/shared/server-registry.js';
import { directory } from '../shared/directory.js';
import { registerHub } from '../shared/shell-registration.js';
import { createActions, hubAccessStatus } from './actions.js';
import { HUB_BLUEPRINT_SPEC } from './blueprint.js';
import { createHubSettings, registerModuleStages } from './hub-settings.js';
import catalog from './catalog.json';
import stages from './stages.json';

export default class PluginHubWorkbench extends Plugin {
  private unregister?: () => void;
  async load() {
    const settings = createHubSettings(this.db);
    const actions = createActions(catalog, stages, settings);
    const only = Object.keys(actions);
    this.app.resourcer.define({ name: 'hubWorkbench', only, actions });
    this.app.acl.allow('hubWorkbench', only, async ctx => await hubAccessStatus(ctx.state, settings) === 200);
    this.unregister?.();
    const removeHub = registerHub(serverWorkbenchRegistry(this.app));
    const removeBlueprint = serverBlueprintRegistry(this.app).register(HUB_BLUEPRINT_SPEC);
    const moduleIds = new Set(directory(catalog).map(item => item.id));
    const removeStages = this.db?.sequelize ? registerModuleStages(this.db, stages, moduleIds) : undefined;
    this.unregister = () => {
      removeStages?.();
      removeBlueprint();
      removeHub();
    };
  }
  async afterDisable() {
    this.unregister?.();
    this.unregister = undefined;
  }
}
