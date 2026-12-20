import type { WorkbenchIdentityV1, WorkbenchViewer, WorkbenchViewerV1 } from '../shared/browser-registry';
import type { ShellBootstrap } from '../shared/registration';
import { menuLinks } from '../shared/validation-lite';

function freezeTree(value: object) {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') freezeTree(child);
  }
  Object.freeze(value);
}

function viewerSnapshot(session: ShellBootstrap, signal: AbortSignal, isCurrent: () => boolean): WorkbenchViewer {
  // Bootstrap has already passed the wire schema. Keep its immutable copy
  // independent of the shell's editable preferences and host user record.
  const bootstrap: ShellBootstrap = JSON.parse(JSON.stringify(session));
  freezeTree(bootstrap);
  const permissions = bootstrap.domains.flatMap(domain => [domain.basePath,
    ...menuLinks(domain.menus).map(item => item.path), ...(domain.settings?.map(item => item.path) ?? [])]);
  return Object.freeze({
    viewerKey: session.viewerKey!, roles: Object.freeze([...(session.roles ?? [])]),
    permissions: Object.freeze([...new Set(permissions)]), bootstrap, signal, isCurrent,
  });
}

export function createDisplayIdentity() {
  type Active = { owner: object; ticket: object; matches(): boolean; refresh(): void;
    controller?: AbortController; viewer?: WorkbenchViewer };
  let root: object | undefined;
  let retire: (() => void) | undefined;
  let active: Active | undefined;
  const listeners = new Set<() => void>();
  let pending: Active | undefined;

  function announce() {
    pending = undefined;
    for (const call of Array.from(listeners)) {
      if (!listeners.has(call)) continue;
      try { call(); } catch { /* Subscribers are independent. */ }
    }
  }
  function valid(ticket: object) {
    const entry = active;
    if (!entry || entry.ticket !== ticket) return false;
    try {
      if (entry.matches()) return active === entry;
    } catch { /* Unreadable storage or host context fails closed. */ }
    // A render-time read must never update React or invoke a subscriber.
    // Retire all handles now, then publish outside the render stack.
    active = undefined;
    pending = entry;
    entry.controller?.abort();
    queueMicrotask(() => {
      if (pending !== entry) return;
      const current = root;
      announce();
      if (current === root && !active) entry.refresh();
    });
    return false;
  }
  const api: WorkbenchIdentityV1 = Object.freeze({
    capture() {
      const ticket = active?.ticket;
      if (!ticket || !valid(ticket)) return null;
      return Object.freeze(() => valid(ticket));
    },
    subscribe(listener: () => void) {
      const call = () => listener();
      listeners.add(call);
      return () => { listeners.delete(call); };
    },
  });
  const viewerV1: WorkbenchViewerV1 = Object.freeze({
    subscribe: api.subscribe,
    getSnapshot() {
      const entry = active;
      return entry?.viewer && valid(entry.ticket) ? entry.viewer : null;
    },
  });
  function invalidate() {
    if (!active && !pending) return;
    const controller = active?.controller;
    active = undefined;
    controller?.abort();
    announce();
  }
  // Only a Provider mount may acquire ownership. Session refreshes and route
  // changes from an older React tree cannot take ownership back.
  return Object.freeze({
    api, viewerV1,
    claim(instance: object, onLoss?: () => void) {
      if (root === instance) return;
      const retired = root ? Array.from(listeners) : [];
      const lost = retire;
      retire = onLoss;
      root = instance;
      invalidate();
      for (const listener of retired) listeners.delete(listener);
      lost?.();
    },
    owns: (instance: object) => root === instance,
    publish(instance: object, owner: object, matches: () => boolean, refresh: () => void, session?: ShellBootstrap) {
      if (instance !== root) return;
      const same = active?.owner === owner;
      if (!same) invalidate();
      if (instance !== root) return;
      const ticket = active?.ticket ?? {};
      const entry: Active = { ...active, owner, ticket, matches, refresh };
      if (!same && session?.viewerKey) {
        entry.controller = new AbortController();
        entry.viewer = viewerSnapshot(session, entry.controller.signal, () => valid(ticket));
      }
      active = entry;
      if (valid(ticket) && !same) announce();
    },
    withdraw(instance: object, owner: object) {
      if (instance === root && (active?.owner === owner || pending?.owner === owner)) invalidate();
    },
    clear(instance: object) {
      if (instance !== root) return;
      invalidate();
      if (instance === root) listeners.clear();
    },
    dispose(instance: object) {
      if (instance !== root) return;
      root = undefined;
      retire = undefined;
      invalidate();
      if (!root) listeners.clear();
    },
  });
}

// AMD can evaluate the same client more than once. Keep the coordinator on
// the registry, separate from the immutable, two-method display API.
const coordinator = Symbol.for('soundworkbench.shell.display-identity.v1');
export function installDisplayIdentity(registry: {
  readonly identityV1?: WorkbenchIdentityV1;
  readonly viewerV1?: WorkbenchViewerV1;
  readonly [coordinator]?: ReturnType<typeof createDisplayIdentity>;
}) {
  const existing = registry[coordinator];
  if (existing) return existing;
  const display = createDisplayIdentity();
  Object.defineProperty(registry, coordinator, { value: display });
  if (!registry.viewerV1) Object.defineProperty(registry, 'viewerV1', { value: display.viewerV1 });
  if (!registry.identityV1) {
    Object.defineProperty(registry, 'identityV1', { value: display.api, enumerable: true });
  }
  return display;
}
