import React, { useEffect } from 'react';
import { Plugin } from '@nocobase/client';
import css from '@crm/style';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import { blueprintPath, crmRegistration, menus } from '../shared/shell-domain';
import { Workspace } from './Workspace';

export default class PluginCrmClient extends Plugin {
  private unregister?: () => void;

  async load() {
    const { apiClient, router } = this.app;
    const check = async (signal: AbortSignal) => {
      const response = await apiClient.request({ url: 'crmWorkbench:access', method: 'get', signal });
      return response.data?.data?.canAccess === true;
    };
    if (!workbenchRegistry.getSnapshot().some(domain => domain.id === 'crm')) {
      this.unregister = workbenchRegistry.register(crmRegistration);
    }
    for (const item of menus) {
      router.add('crm-' + item.key, {
        path: item.path,
        Component: () => <section className="sw-crm-root p-6">
          <style>{css}</style>
          <Workspace title={item.label} check={check} />
        </section>,
      });
    }
    router.add('crm-blueprint', {
      path: '/crm/blueprint',
      Component() {
        useEffect(() => {
          if (router.router) void router.router.navigate(blueprintPath, { replace: true });
          else window.location.replace(blueprintPath);
        }, []);
        return <a href={blueprintPath}>系统蓝图</a>;
      },
    });
  }

  async afterDisable() {
    this.unregister?.();
    this.unregister = undefined;
  }
}
