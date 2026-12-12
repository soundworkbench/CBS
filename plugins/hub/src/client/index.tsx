import React from 'react';
import { blockGroup, rootClasses } from './presentation.js';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';
import { Plugin, useCurrentUserContext, type ClientApplication } from '@nocobase/client';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry.js';
import { pageIdentity, subscribeIdentity } from './lib/page-identity.js';
import { App } from './App.js';
import { LoginScreen } from './components/AuthScreens.js';
import { documentActivation, observeDocument, subscribeDocument, enterHub, exitHubVisit, checkHubPath, isCurrentVisit, visitForLogin, type HubVisit } from './lib/hub-visit.js';
import { currentProfile, isSignedOut, sessionEpoch, setHubApiClient, subscribeSession } from './lib/nocobase-api.js';
import { canonicalHubLocation } from './lib/router.js';
import { cancelShellReads, clientHubRegistration } from './lib/shell-adapters.js';
import { HUB_BASE_PATH, HUB_LEGACY_PATHS, registerHub } from '../shared/shell-registration.js';
import type { WorkspaceMode } from '../shared/types.js';
import { HUB_CSS } from './styles/scoped.js';

const useRouteEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

// The host can change accounts without changing the route. Remount all Hub
// state (including drafts) at the identity boundary, never key by credentials.
const useHostUser = useCurrentUserContext ?? (() => undefined);
function HubSession(props: NonNullable<ComponentProps<typeof App>>) {
  const activation = useSyncExternalStore(subscribeDocument, documentActivation, () => 0);
  const stamp = useSyncExternalStore(subscribeIdentity, pageIdentity, () => 0);
  if (activation == null) return null;
  if (stamp == null) return <div role="status">正在验证登录状态...</div>;
  return <ConfirmedSession key={activation + '/' + stamp} {...props} identityStamp={stamp} />;
}

function ConfirmedSession(props: NonNullable<ComponentProps<typeof App>>) {
  const context = useHostUser();
  const user = context?.data?.data;
  const login = useSyncExternalStore(subscribeSession, sessionEpoch, sessionEpoch);
  const live = useSyncExternalStore(subscribeSession, currentProfile, () => undefined);
  const first = useRef<{ login: number; id: string | number }>();
  const firstId = first.current?.login === login ? first.current.id : undefined;
  const embedded = useRef<HubVisit>();
  const visit = props.hostRoute ? visitForLogin(login) : embedded.current?.epoch === login ? embedded.current : undefined;
  const loading = context?.loading === true;
  const id = user?.id ?? (loading ? visit?.userId : undefined);
  const conflict = live === null || (live != null && id != null && String(live) !== String(id));
  const waiting = loading && id == null && !isSignedOut() && !visit?.admitted &&
    (visit?.waitUntil == null || Date.now() < visit.waitUntil);
  const loggedOut = !waiting && (user === null || (firstId != null && id == null) || isSignedOut());
  const [, wake] = useState(0);
  // Only the first explicit loading state can delay this visit. A host
  // profile refresh must not replace App or interrupt its pending reads.
  useRouteEffect(() => {
    if (loggedOut) {
      if (props.hostRoute) exitHubVisit();
      embedded.current = undefined;
      return;
    }
    if (conflict) return;
    if (id != null && firstId == null) first.current = { login, id };
    const entry = props.hostRoute ? enterHub(true, login, id) : (visit ?? enterHub(false, login, id));
    if (!props.hostRoute) embedded.current = entry;
    if (!waiting) {
      entry.userId = id;
      entry.admitted = true;
      return;
    }

    // The absolute deadline survives shell replacement. Only this mount
    // owns the timer, including when pagehide happens before App mounts.
    const deadline = entry.waitUntil ??= Date.now() + 2000;
    const timer = window.setTimeout(() => {
      if (sessionEpoch() !== login || (props.hostRoute && !isCurrentVisit(entry))) return;
      // Commit admission at the deadline, even inside a batched host update.
      flushSync(() => wake((n) => n + 1));
    }, Math.max(0, deadline - Date.now()));
    const leave = () => {
      window.clearTimeout(timer);
      if (props.hostRoute) exitHubVisit();
      else embedded.current = undefined;
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', leave);
      if (props.hostRoute) checkHubPath();
    };
  }, [props.hostRoute, login, id, firstId, loggedOut, conflict, waiting, visit]);
  if (waiting) return <div role="status">正在验证登录状态...</div>;
  if (loggedOut) return <LoginScreen />;
  if (conflict) return <div role="status">登录信息已变化，请等待账号资料同步。若未恢复，请刷新页面。</div>;
  // Resolving the first ID must not tear down an in-flight request or logout.
  const account = firstId == null || id === firstId ? undefined : id;
  return <App key={JSON.stringify([account, login])} {...props} hostUserId={id} />;
}

function surface(mode: WorkspaceMode) {
  return (
    <div className={rootClasses.embedded}>
      <style>{HUB_CSS}</style>
      <HubSession embeddedMode={mode} />
    </div>
  );
}

export function HubWorkbenchBlock() { return surface('run'); }
export function HubOverviewBlock() { return surface('run'); }
export function HubBuildBlock() { return surface('build'); }

const blocks = [
  { name: 'HubWorkbenchBlock', title: '经营工作台' },
  { name: 'HubOverviewBlock', title: '经营总览' },
  { name: 'HubBuildBlock', title: '建设总览' },
] as const;

function hubLocation(router: ClientApplication['router']) {
  const { pathname, search, hash } = router.router?.state?.location ?? window.location;
  return pathname + search + hash;
}

function addHubRoutes(router: ClientApplication['router'], client: ClientApplication['apiClient']) {
  const navigate = (path: string, replace = false) => {
    if (router.router) {
      void router.router.navigate(path, { replace });
    } else {
      window.history[replace ? 'replaceState' : 'pushState'](window.history.state, '', path);
      window.dispatchEvent(new Event('popstate'));
    }
  };

  // React Router PUSH/REPLACE commits do not emit popstate. Read the same
  // committed location as the host, including query-only and fragment changes.
  const locationSnapshot = () => hubLocation(router);
  const subscribe = (notify: () => void) => {
    const unsubscribe = router.router?.subscribe?.(notify);
    window.addEventListener('popstate', notify);
    window.addEventListener('hashchange', notify);
    return () => {
      unsubscribe?.();
      window.removeEventListener('popstate', notify);
      window.removeEventListener('hashchange', notify);
    };
  };

  function HubRoute() {
    const location = useSyncExternalStore(subscribe, locationSnapshot, () => HUB_BASE_PATH);
    const root = useRef<HTMLDivElement>(null);
    const [inShell, setInShell] = useState(false);
    const [inInsetShell, setInInsetShell] = useState(false);
    useLayoutEffect(() => {
      const insideShell = Boolean(root.current?.closest('.sw-shell-root .sw-content, .sw-shell-inset'));
      setInShell(insideShell);
      setInInsetShell(Boolean(root.current?.closest('.sw-shell-inset')));
      const { pathname, search, hash } = window.location;
      const target = canonicalHubLocation({ pathname, search, hash });
      if (target !== pathname + search + hash) navigate(target, true);
      if (insideShell || window.location.pathname !== pathname) return;
      const previousTitle = document.title;
      const title = '经营工作台';
      document.title = title;
      return () => {
        if (window.location.pathname === pathname && document.title === title) document.title = previousTitle;
      };
    }, []);
    if (!/^\/hub(?:[/?#]|$)/.test(location)) return null;
    return <div ref={root} className={inInsetShell ? rootClasses.inset : inShell ? rootClasses.shell : rootClasses.root}>
      <style>{HUB_CSS}</style>
      <HubSession hostRoute shellClient={inShell ? client : undefined} hostLocation={location} inShell={inShell} inInsetShell={inInsetShell} navigateHost={navigate} />
    </div>;
  }

  function LegacyHubRoute() {
    useLayoutEffect(() => {
      const target = canonicalHubLocation(window.location);
      if (router.router) navigate(target, true);
      else window.location.replace(target);
    }, []);
    return null;
  }

  for (const path of [HUB_BASE_PATH, HUB_BASE_PATH + '/*']) {
    router.add(`hub-workbench:${path}`, { path, Component: HubRoute });
  }
  for (const path of [...HUB_LEGACY_PATHS.map((base) => base + '/*'), '/center/:centerId/:moduleId?', '/ledger']) {
    router.add(`hub-workbench:${path}`, { path, Component: LegacyHubRoute });
  }
}

export default class PluginHubWorkbenchClient extends Plugin {
  private unregisterWorkbench?: () => void;

  private stopObserving?: () => void;
  private unsubscribeRoute?: () => void;

  async load() {
    this.stopObserving?.();
    this.stopObserving = observeDocument();
    setHubApiClient(this.app.apiClient, this.app.eventBus, () => {
      const user = this.app.flowEngine?.context?.user;
      return user === null ? null : user?.id;
    });
    this.unsubscribeRoute?.();
    const router = this.app.router.router;
    let previous = typeof window === 'undefined' || !window.location ? '' : hubLocation(this.app.router);
    const changed = () => {
      const next = hubLocation(this.app.router);
      if (next !== previous) cancelShellReads();
      previous = next;
      if (!/^\/hub(?:[/?#]|$)/.test(next)) exitHubVisit();
      else checkHubPath();
    };
    if (router?.subscribe) this.unsubscribeRoute = router.subscribe(changed);
    else if (typeof window !== 'undefined' && window.location) {
      window.addEventListener('popstate', changed);
      this.unsubscribeRoute = () => window.removeEventListener('popstate', changed);
    }
    this.unregisterWorkbench?.();
    this.unregisterWorkbench = registerHub(workbenchRegistry, clientHubRegistration(this.app.apiClient));
    this.app.addComponents({ HubWorkbenchBlock, HubOverviewBlock, HubBuildBlock });
    addHubRoutes(this.app.router, this.app.apiClient);
    const manager = this.app.schemaInitializerManager ?? this.schemaInitializerManager;
    const items = blocks.map(({ name, title }) => ({
      name, title, Component: 'BlockItem',
      schema: { type: 'void', 'x-decorator': 'CardItem', 'x-component': name },
    }));
    const initializer = manager?.get?.('page:addBlock');
    if (initializer?.add) {
      initializer.add(blockGroup, { type: 'itemGroup', title: '经营工作台', children: items });
    } else {
      for (const item of items) manager?.addItem?.('page:addBlock', `${blockGroup}.${item.name}`, item);
    }
  }

  async afterDisable() {
    this.stopObserving?.();
    this.unsubscribeRoute?.();
    cancelShellReads();
    exitHubVisit();
    setHubApiClient(undefined);
    this.unregisterWorkbench?.();
    this.unregisterWorkbench = undefined;
  }
}
