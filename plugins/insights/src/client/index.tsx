import React from 'react';
import { Skeleton, Toaster, WorkbenchPageHeader, WorkbenchPageShell } from '@soundworkbench/workbench-kit';
import { currentViewer } from './viewer';
import { Plugin } from '@nocobase/client';
import { createWorkbenchRegistry, type WorkbenchRegistry } from '../shared/workbench-registry';
import { disposeReads, getRuntime, InsightsRuntime, prefetchInsights, useLocation, useReadSession, type ApiClient } from './api';
import { DataAccess } from './data-access';
import { ActionLink } from './components';
import { Segments } from './catalog-ui';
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
const previewLinks = [...WorkbenchRegistration.menus, ...WorkbenchRegistration.settings ?? []];

export function InsightsWorkbenchView() {
  const runtime = React.useContext(InsightsRuntime);
  const session = useReadSession(runtime?.api);
  const viewer = currentViewer();
  if (runtime && viewer === null) return <div role="status" aria-label="正在读取工作台"><Skeleton /></div>;
  return <InsightsPage key={session} />;
}

function InsightsPage() {
  const { path, suffix, params, navigate } = useLocation();
  const root = React.useRef<HTMLElement>(null);
  const standalone = !React.useContext(InsightsRuntime) &&
    (typeof window === 'undefined' || (!window.__SW_WORKBENCH_SHELL__ && !document.querySelector('.sw-shell-root')));
  const route = routes.find((entry) => entry.path === path.replace(/\/$/, '')) ?? routes[0];
  const kind = route.key === 'company-directory' || route.key === 'exhibitions' ? 'companies' : route.key;
  const companyPage = kind === 'companies';
  const exhibitions = route.key === 'exhibitions' || (companyPage && params.get('tab') === 'exhibitions');
  React.useEffect(() => {
    if (route.key === 'company-directory') navigate('/insights/companies' + suffix, { replace: true });
  }, [route.key, suffix, navigate]);
  React.useEffect(() => {
    // The shell matches leaf URLs exactly and has no menu alias field.
    if (route.key !== 'exhibitions') return;
    const nav = root.current?.closest('.sw-shell-root')?.querySelector('.sw-sidebar-nav');
    const link = nav?.querySelector('a[href="/insights/companies"]');
    if (!link || nav?.querySelector('[aria-current]')) return;
    link.setAttribute('aria-current', 'location');
    link.setAttribute('data-active', 'true');
    return () => {
      if (link.getAttribute('aria-current') !== 'location') return;
      link.removeAttribute('aria-current');
      link.setAttribute('data-active', 'false');
    };
  }, [route.key]);
  const query = new URLSearchParams(params);
  if (companyPage) query.delete('tab');
  const key = (companyPage ? 'companies' : kind) + ':' + query.toString();
  let actions: React.ReactNode;
  if (kind === 'overview') {
    actions = <nav className="sw-page-actions" aria-label="我的台账">
      <ActionLink href="/insights/news?tab=following">我的关注</ActionLink>
      <ActionLink href="/insights?ledger=triage">我的研判</ActionLink>
      <ActionLink href="/insights?ledger=conversions">我的本体转化</ActionLink>
    </nav>;
  } else if (companyPage) {
    actions = <Segments label="公司与展会" value={exhibitions ? 'exhibitions' : 'companies'}
      options={[{ code: 'companies', label: '对标企业' }, { code: 'exhibitions', label: '展会' }]}
      onChange={(value) => navigate('/insights/' + value)} />;
  } else if (kind === 'news' && params.get('sourceId')) {
    actions = <ActionLink href="/insights/news">返回全部资讯</ActionLink>;
  }
  return (
    <section ref={root} className="cry-ins-root" aria-label={route.label}>
      <style>{scopedCss}</style>
      {standalone && <nav className="cry-ins-preview" aria-label="洞察预览">
        {previewLinks.map(({ key, path, label }) =>
          <a key={key} href={path} aria-current={key === kind ? 'page' : undefined}>{label}</a>)}
      </nav>}
      <WorkbenchPageShell>
        <WorkbenchPageHeader title={route.label} actions={actions} />
        {kind === 'products' && <Products key={key} params={params} />}
        {kind === 'markets' && <Markets key={key} params={params} />}
        {kind === 'news' && <News key={key} params={params} />}
        {kind === 'digests' && <Digests key={key} params={params} />}
        {companyPage && <Companies key={key} params={params} exhibitions={exhibitions} />}
        {kind === 'tenders' && <Tenders key={key} params={params} />}
        {kind === 'overview' && <Dashboard ledger={params.get('ledger')} />}
        {kind === 'sync' && <SyncSettings />}
        {kind === 'access' && <DataAccess />}
        {kind === 'follows' && <FollowManager />}
      </WorkbenchPageShell>
      <Toaster dir="ltr" />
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
      const value = React.useMemo(() => getRuntime(api, current), [api, current]);
      return <InsightsRuntime.Provider value={value}><InsightsWorkbenchView /></InsightsRuntime.Provider>;
    }
    this.app.addComponents({ InsightsWorkbenchView: ConnectedInsights });
    for (const { key, path } of routes) {
      this.app.router.add(`insights:${key}`, { path, Component: ConnectedInsights });
    }
    if (typeof window !== 'undefined') {
      const browser = window;
      const registry = browser.__SW_WORKBENCH_SHELL__ ??= createWorkbenchRegistry();
      if (!registry.getSnapshot().some(({ id }) => id === WorkbenchRegistration.id)) {
        const prefetch = (path: string) => prefetchInsights(app.apiClient, path);
        const unregister = registry.register(registry.supportsPrefetch && app.apiClient
          ? { ...WorkbenchRegistration, prefetch } : WorkbenchRegistration);
        const pageHide = (event: PageTransitionEvent) => {
          if (!event.persisted) this.clearWorkbenchRegistration();
        };
        this.unregisterWorkbench = () => {
          browser.removeEventListener('pagehide', pageHide);
          if (app.apiClient) disposeReads(app.apiClient);
          unregister();
        };
        browser.addEventListener('pagehide', pageHide);
      }
    }
  }
}

export default PluginInsightsWorkbenchClient;
