import React, { useEffect, type ComponentType } from 'react';
import { Plugin } from '@nocobase/client';
import { loadPluginChunk } from '@soundworkbench/workbench-kit/chunk-loader';
import { Button, EmptyState, PageHeader, WorkbenchPage } from '@soundworkbench/workbench-kit/patterns';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import { CRM_BLUEPRINT_ALIAS, CRM_BLUEPRINT_PATH, CRM_PAGES, CRM_WORKBENCH_REGISTRATION } from '../shared/shell-domain';
import styles from '@crm/style';
import { AccountsPage } from './AccountsPage';
import { deferPanel } from './deferPanel';
import { LeadsPage } from './LeadsPage';
import type { DealsPageProps } from './DealsPage';

export { CRM_WORKBENCH_REGISTRATION };

type ChunkModule<P> = { default?: ComponentType<P> } & Record<string, unknown>;

const DeferredDealsPage = deferPanel<DealsPageProps>(async () => {
  const mod = (await loadPluginChunk('deals')) as ChunkModule<DealsPageProps>;
  const Comp = (mod.default ?? mod.DealsPage) as ComponentType<DealsPageProps> | undefined;
  if (!Comp) throw new Error('Missing DealsPage export in chunk: deals');
  return Comp;
});

const DeferredPoolPage = deferPanel<DealsPageProps>(
  () => loadPluginChunk<typeof import('./DealsPage')>('deals').then(m => m.PoolPage),
  '正在加载增量公海…',
);
const DeferredTodayFocusPage = deferPanel<DealsPageProps>(() => loadPluginChunk<typeof import('./DealsPage')>('deals').then(m => m.TodayFocusPage), '正在加载今日聚焦…');
const DeferredQuotesPage = deferPanel<DealsPageProps>(() => loadPluginChunk<typeof import('./DealsPage')>('deals').then(m => m.QuotesWorkspace), '正在加载报价与渠道报备…');

function BlueprintRedirect({ redirect }: { redirect: () => void }) {
  useEffect(redirect, [redirect]);
  return <a href={CRM_BLUEPRINT_PATH}>查看系统蓝图</a>;
}

export default class CrmClient extends Plugin {
  private unregister?: () => void;

  async load() {
    const { router } = this.app;
    const open = (path: string, replace = false) => {
      if (router.router?.navigate) {
        router.router.navigate(path, { replace });
      } else if (replace) window.location.replace(path);
      else window.location.assign(path);
    };
    const openBlueprint = (replace: boolean) => open(CRM_BLUEPRINT_PATH, replace);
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
            {(page.key as string) === 'today' ? <DeferredTodayFocusPage onOpenBlueprint={() => openBlueprint(false)} onOpenAccount={open} /> :
            page.key === 'leads' ? (
              <LeadsPage onOpenBlueprint={() => openBlueprint(false)} onOpenAccount={open} />
            ) : page.key === 'accounts' ? (
              <AccountsPage onOpenBlueprint={() => openBlueprint(false)} />
            ) : page.key === 'deals' ? (
              <DeferredDealsPage onOpenBlueprint={() => openBlueprint(false)} onOpenAccount={open} />
            ) : page.key === 'pool' ? (
              <DeferredPoolPage onOpenBlueprint={() => openBlueprint(false)} onOpenAccount={open} />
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
    // A direct link to one customer. The page reads the ID from the path and opens the full view.
    router.add('crm-account-detail', {
      path: '/crm/accounts/:accountId',
      Component: () => (
        <div className="sw-crm-root">
          <style>{styles}</style>
          <AccountsPage onOpenBlueprint={() => openBlueprint(false)} />
        </div>
      ),
    });
    router.add('crm-quotes', { path: '/crm/quotes', Component: () => <div className="sw-crm-root"><style>{styles}</style><DeferredQuotesPage onOpenBlueprint={() => openBlueprint(false)} onOpenAccount={open} /></div> });
    this.unregister?.();
    this.unregister = workbenchRegistry.register(CRM_WORKBENCH_REGISTRATION);
  }

  async afterDisable() {
    this.unregister?.();
    this.unregister = undefined;
  }
}
