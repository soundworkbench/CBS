import { Plugin } from '@nocobase/server';
import { serverBlueprintRegistry, serverWorkbenchRegistry } from '../../../workbench-shell/src/shared/server-registry.js';
import { registerHub } from '../shared/shell-registration.js';
import { createActions, hubReadStatus } from './actions.js';
import { HUB_BLUEPRINT_SPEC } from './blueprint.js';
import catalog from './catalog.json';
import stages from './stages.json';

export default class PluginHubWorkbench extends Plugin {
  private unregister?: () => void;
  async load() {
    const actions = createActions(catalog, stages);
    const only = Object.keys(actions);
    this.app.resourcer.define({ name: 'hubWorkbench', only, actions });
    this.app.acl.allow('hubWorkbench', only, ctx => hubReadStatus(ctx.state) === 200);
    this.unregister?.();
    const removeHub = registerHub(serverWorkbenchRegistry(this.app));
    const removeBlueprint = serverBlueprintRegistry(this.app).register(HUB_BLUEPRINT_SPEC);
    this.unregister = () => {
      removeBlueprint();
      removeHub();
    };
  }
  async afterDisable() {
    this.unregister?.();
    this.unregister = undefined;
  }
}
