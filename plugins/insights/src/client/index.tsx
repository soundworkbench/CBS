import React from 'react';
import { Plugin } from '@nocobase/client';
import { createWorkbenchRegistry, type WorkbenchRegistry } from '../shared/workbench-registry';
import { getRuntime, InsightsRuntime, useLocation, useReadSession, type ApiClient } from './api';
import { DataAccess } from './data-access';
import { Dashboard, SyncSettings } from './views';
import { FollowManager } from './follows';
import { Companies, Tenders } from './catalog-ledgers';
import { News } from './news';
import { Digests } from './digests';
import { Products } from './products';
import { Markets } from './markets';
import { workbenchRoutes } from '../shared/workbench-registration';
import scopedCss from '@insights/style';
import { WorkbenchRegistration } from './workbench-registration';

export { WorkbenchRegistration };

declare global {
  interface Window {
    __SW_WORKBENCH_SHELL__?: WorkbenchRegistry;
  }
}

const routes = workbenchRoutes(WorkbenchRegistration);

export function InsightsWorkbenchView() {
  const headingId = React.useId();
  const { path, params } = useLocation();
  const standalone = !React.useContext(InsightsRuntime) &&
    (typeof window === 'undefined' || (!window.__SW_WORKBENCH_SHELL__ && !document.querySelector('.sw-shell-root')));
  const route = routes.find((entry) => entry.path === path.replace(/\/$/, '')) ?? routes[0];
  const legacyExhibitions = route.key === 'companies' && params.get('tab') === 'exhibitions';
  const menu = legacyExhibitions ? routes.find(({ key }) => key === 'exhibitions')! : route;
  const kind = menu.key;
  const companyPage = kind === 'companies' || kind === 'exhibitions';
  const query = new URLSearchParams(params);
  if (companyPage) query.delete('tab');
  const key = (companyPage ? 'companies' : kind) + ':' + query.toString();
  return (
    <section className="cry-ins-root" aria-labelledby={headingId}>
      <style>{scopedCss}</style>
      {standalone && <nav className="cry-ins-preview" aria-label="洞察预览">
        {routes.map(({ key, path, label }) =>
          <a key={key} href={path} aria-current={key === kind ? 'page' : undefined}>{label}</a>)}
      </nav>}
      <div className="sw-page-shell">
        <header className="sw-page-header">
          <h1 id={headingId}>{menu.label}</h1>
          {kind === 'overview' && <nav className="sw-page-actions" aria-label="我的台账">
            <a href="/insights/news?tab=following">我的关注</a>
            <a href="/insights?ledger=triage">我的研判</a>
            <a href="/insights?ledger=conversions">我的本体转化</a>
          </nav>}
        </header>
        {kind === 'products' && <Products key={key} params={params} />}
        {kind === 'markets' && <Markets key={key} params={params} />}
        {kind === 'news' && <News key={key} params={params} />}
        {kind === 'digests' && <Digests key={key} params={params} />}
        {companyPage && <Companies key={key} params={params} exhibitions={kind === 'exhibitions'} />}
        {kind === 'tenders' && <Tenders key={key} params={params} />}
        {kind === 'overview' && <Dashboard ledger={params.get('ledger')} />}
        {kind === 'sync' && <SyncSettings />}
        {kind === 'access' && <DataAccess />}
        {kind === 'follows' && <FollowManager />}
      </div>
    </section>
  );
}

export interface ClientHost {
  apiClient: ApiClient;
  addComponents(components: Record<string, React.ComponentType>): void;
  router: {
    router?: Parameters<typeof getRuntime>[1];
    add(key: string, route: { path: string; Component: React.ComponentType }): void;
  };
}

export class PluginInsightsWorkbenchClient extends Plugin {
  private unregisterWorkbench?: () => void;

  private clearWorkbenchRegistration() {
    const unregister = this.unregisterWorkbench;
    this.unregisterWorkbench = undefined;
    unregister?.();
  }

  async afterDisable() {
    this.clearWorkbenchRegistration();
  }

  async load() {
    this.clearWorkbenchRegistration();
    const app = this.app;
    function ConnectedInsights() {
      const current = app.router.router;
      const api = app.apiClient;
      const session = useReadSession(api);
      const value = React.useMemo(() => getRuntime(api, current), [api, current]);
      return <InsightsRuntime.Provider value={value}><InsightsWorkbenchView key={session} /></InsightsRuntime.Provider>;
    }
    this.app.addComponents({ InsightsWorkbenchView: ConnectedInsights });
    for (const { key, path } of routes) {
      this.app.router.add(`insights:${key}`, { path, Component: ConnectedInsights });
    }
    if (typeof window !== 'undefined') {
      const browser = window;
      const registry = browser.__SW_WORKBENCH_SHELL__ ??= createWorkbenchRegistry();
      if (!registry.getSnapshot().some(({ id }) => id === WorkbenchRegistration.id)) {
        const unregister = registry.register(WorkbenchRegistration);
        const pageHide = (event: PageTransitionEvent) => {
          if (!event.persisted) this.clearWorkbenchRegistration();
        };
        this.unregisterWorkbench = () => {
          browser.removeEventListener('pagehide', pageHide);
          unregister();
        };
        browser.addEventListener('pagehide', pageHide);
      }
    }
  }
}

export default PluginInsightsWorkbenchClient;
