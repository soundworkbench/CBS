import { pageIdentity } from './page-identity.js';
import { matchesProfile, sessionEpoch } from './nocobase-api.js';
import type { ReadBudget } from './read-recovery.js';

// React can replace the bare Hub route with a shell-wrapped route during the
// same visit. Carry only the admission and retry state, never responses or timers.
export interface HubVisit {
  epoch: number;
  identity: number | null;
  userId?: string | number;
  profile?: string | number;
  retired?: boolean;
  observers?: Set<() => void>;
  waitUntil?: number;
  admitted?: boolean;
  session: ReadBudget;
  summary: ReadBudget;
  build: ReadBudget;
  unauthorized?: { accessMode?: string };
}

let current: HubVisit | undefined;

export function isHubPath() {
  return /^\/hub(?:\/|$)/.test(window.location.pathname);
}

export function exitHubVisit() {
  current = undefined;
}

export function checkHubPath() {
  if (!isHubPath()) exitHubVisit();
}

export function visitForLogin(epoch: number) {
  return current?.epoch === epoch && current.identity === pageIdentity() ? current : undefined;
}

export function enterHub(hostRoute: boolean, epoch: number, userId?: string | number): HubVisit {
  // The host can supply the first user ID after the route has already read
  // session. Bind the provisional budget once, only inside the same login.
  const identity = pageIdentity();
  if (hostRoute && current?.epoch === epoch && current.identity === identity && (current.userId == null || current.userId === userId)) {
    current.userId = userId;
    return current;
  }
  const visit = { identity, epoch, userId, session: {}, summary: {}, build: {} };
  if (hostRoute) current = visit;
  return visit;
}

export function isCurrentVisit(visit: HubVisit) {
  return visit === current && isHubPath() && visit.identity != null && visit.identity === pageIdentity();
}

// Bind a read to the displayed visit even when the login has already
// advanced silently. Reads outside Hub have no workspace to retire.
export function displayedVisit() {
  return current && isCurrentVisit(current) ? current : undefined;
}

// A mismatch observed by one reader invalidates the whole visit. Latch it
// immediately, then notify outside React's snapshot/render call stack.
export function ownsVisit(visit: HubVisit, user: string | number | null | undefined = visit.profile ?? visit.userId) {
  if (visit.retired) return false;
  if (user !== null && visit.epoch === sessionEpoch() && matchesProfile(user)) return true;
  visit.retired = true;
  void Promise.resolve().then(() => visit.observers?.forEach(notify => notify()));
  return false;
}

// The document can outlive a route, its waiting screen and the entire shell.
// An ordinary focus/online/profile change never ends the pagehide interval.
let suspended = false;
let activation = 0;
const listeners = new Set<() => void>();

export function documentActivation() {
  return suspended ? null : activation;
}

export function subscribeDocument(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function observeDocument() {
  if (typeof window === 'undefined' || !window.addEventListener) return;
  const hide = () => {
    suspended = true;
    exitHubVisit();
    listeners.forEach(notify => notify());
  };
  const show = () => {
    if (!suspended) return;
    suspended = false;
    activation++;
    listeners.forEach(notify => notify());
  };
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  return () => {
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', show);
  };
}
