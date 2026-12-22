import { Plugin } from '@nocobase/server';
import { serverWorkbenchRegistry } from '../../../workbench-shell/src/shared/server-registry.js';
import { registerHub } from '../shared/shell-registration.js';
import { createActions, hubReadStatus } from './actions.js';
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
    this.unregister = registerHub(serverWorkbenchRegistry(this.app));
  }
  async afterDisable() { this.unregister?.(); }
}
