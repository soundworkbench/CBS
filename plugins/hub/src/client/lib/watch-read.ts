import { captureRead, subscribeIdentity } from './page-identity.js';
import { currentProfile, matchesProfile, sessionEpoch, subscribeSession } from './nocobase-api.js';
import { displayedVisit, documentActivation, isCurrentVisit, ownsVisit } from './hub-visit.js';

// Shell counts may also be requested outside Hub. Only bind to a Hub visit
// when one exists. Aborting alone is insufficient if the transport ignores it.
export function watchRead(controller: AbortController) {
  let ownsPage: (() => boolean) | undefined;
  const unwatch = subscribeIdentity(() => { if (ownsPage && !ownsPage()) controller.abort(); });
  ownsPage = captureRead();
  const activation = documentActivation();
  const visit = displayedVisit();
  const epoch = visit?.epoch ?? sessionEpoch();
  const user = visit?.profile ?? visit?.userId ?? currentProfile();
  const current = () => activation != null && activation === documentActivation() && ownsPage() &&
    (visit ? isCurrentVisit(visit) && ownsVisit(visit, user) :
      sessionEpoch() === epoch && user !== null && matchesProfile(user));
  const check = () => { if (!controller.signal.aborted && !current()) controller.abort(); };
  const unsubscribe = typeof window === 'undefined' ? undefined : subscribeSession(check);
  const cancel = () => controller.abort();
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', cancel);
  }
  function release() {
    unwatch();
    unsubscribe?.();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', cancel);
    }
    controller.signal.removeEventListener('abort', release);
  }
  controller.signal.addEventListener('abort', release);
  check();
  return { check, current, release };
}
