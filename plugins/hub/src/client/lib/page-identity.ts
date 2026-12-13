// Public display contract only. Authorization still belongs to the server.
type Check = () => boolean;
type Identity = {
  capture(): Check | null;
  subscribe(listener: () => void): () => void;
};
type Listener = () => void;

function provider(): Identity | null | undefined {
  try {
    const registry = typeof window === 'undefined' ? undefined : window.__SW_WORKBENCH_SHELL__;
    if (!registry || !('identityV1' in registry)) return undefined;
    return (registry.identityV1 as Identity | undefined) ?? null;
  } catch {
    return null;
  }
}

function valid(check: Check | null) {
  try { return check?.() === true; } catch { return false; }
}

function capture(source: Identity) {
  try { return source.capture(); } catch { return null; }
}

// A single subscription fences the workspace and concurrent shell adapters.
// Keep only the check across remounts, so the same visit keeps its retry limits.
const observers = new Set<Listener>();
let source: Identity | null | undefined;
let unsubscribe: (() => void) | undefined;
let owner: Check | null = null;
let generation = 0;
function publish() {
  for (const notify of [...observers]) notify();
}

function retire() {
  if (!owner) return;
  owner = null;
  // A check can fail while React is reading a snapshot.
  void Promise.resolve().then(publish);
}

export function pageIdentity(): number | null {
  const live = provider();
  if (live === undefined) return 0;
  if (!unsubscribe) return null;
  if (!live || source !== live || !valid(owner)) {
    retire();
    return null;
  }
  return generation;
}

function sync() {
  if (!unsubscribe || !source) return;
  if (!valid(owner)) {
    const next = capture(source);
    owner = valid(next) ? next : null;
    if (owner) generation++;
  }
  publish();
}

export function subscribeIdentity(notify: Listener) {
  observers.add(notify);
  if (observers.size === 1) {
    const next = provider();
    if (source !== next) owner = null;
    source = next;
    try {
      // Install first, then sample. A synchronous event during subscribe
      // must not allow a request between the two steps.
      const remove = source?.subscribe(sync);
      if (typeof remove === 'function') {
        unsubscribe = remove;
        sync();
      }
    } catch {
      retire();
    }
  }
  return () => {
    observers.delete(notify);
    if (observers.size) return;
    const remove = unsubscribe;
    unsubscribe = undefined;
    try { remove?.(); } catch { retire(); }
  };
}

// Capture once per read. Never validate an old result with a new capture.
export function captureRead(): Check {
  const stamp = pageIdentity();
  if (stamp === 0) return () => pageIdentity() === 0;
  if (stamp == null || !source) return () => false;
  const check = capture(source);
  return () => {
    if (stamp !== pageIdentity()) return false;
    if (valid(check)) return true;
    retire();
    return false;
  };
}
