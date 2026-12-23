import React, { useEffect } from 'react';
import { Plugin } from '@nocobase/client';
import { Button, EmptyState, PageHeader, WorkbenchPage } from '@soundworkbench/workbench-kit/patterns';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import { CRM_BLUEPRINT_ALIAS, CRM_BLUEPRINT_PATH, CRM_PAGES, CRM_WORKBENCH_REGISTRATION } from '../shared/shell-domain';
import styles from '@crm/style';
import { AccountsPage } from './AccountsPage';
import { LeadsPage } from './LeadsPage';

export { CRM_WORKBENCH_REGISTRATION };

function BlueprintRedirect({ redirect }: { redirect: () => void }) {
  useEffect(redirect, [redirect]);
  return <a href={CRM_BLUEPRINT_PATH}>查看系统蓝图</a>;
}

export default class CrmClient extends Plugin {
  private unregister?: () => void;

  async load() {
    const { router } = this.app;
    const openBlueprint = (replace: boolean) => {
      if (router.router?.navigate) {
        router.router.navigate(CRM_BLUEPRINT_PATH, { replace });
      } else if (replace) window.location.replace(CRM_BLUEPRINT_PATH);
      else window.location.assign(CRM_BLUEPRINT_PATH);
    };
    const redirect = () => openBlueprint(true);
    router.add('crm-blueprint', {
      path: CRM_BLUEPRINT_ALIAS,
      Component: () => <BlueprintRedirect redirect={redirect} />,
    });
    for (const page of CRM_PAGES) {
      router.add('crm-' + page.key, {
        path: page.path,
        Component: () => (
          <div className="sw-crm-root">
            <style>{styles}</style>
            {page.key === 'leads' ? (
              <LeadsPage onOpenBlueprint={() => openBlueprint(false)} />
            ) : page.key === 'accounts' ? (
              <AccountsPage onOpenBlueprint={() => openBlueprint(false)} />
            ) : (
              <WorkbenchPage>
                <PageHeader
                  title={page.label}
                  description={page.description}
                  actions={<Button variant="outline" onClick={() => openBlueprint(false)}>系统蓝图</Button>}
                />
                <EmptyState title={page.label + '尚未开放'} description="可在系统蓝图中查看功能计划和验收条件。" />
              </WorkbenchPage>
            )}
          </div>
        ),
      });
    }
    this.unregister?.();
    this.unregister = workbenchRegistry.register(CRM_WORKBENCH_REGISTRATION);
  }

  async afterDisable() {
    this.unregister?.();
    this.unregister = undefined;
  }
}
