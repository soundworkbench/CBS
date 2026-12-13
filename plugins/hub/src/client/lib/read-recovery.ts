import { isRequestCancellation } from '@soundworkbench/workbench-kit';
import { captureRead } from './page-identity.js';
import { HubReadError } from './api.js';

const DELAYS = [1000, 2000, 4000];
export type ReadPhase = 'loading' | 'waiting' | 'ready' | 'failed' | 'forbidden' | 'canceled';

function transient(error: unknown) {
  if (error instanceof HubReadError) return [502, 503, 504].includes(error.status);
  if (!error || typeof error !== 'object') return false;
  const { name, code, message } = error as { name?: string; code?: string; message?: string };
  if (name === 'AbortError' || name === 'CanceledError' || code === 'ERR_CANCELED') return false;
  if (name === 'TimeoutError' || name === 'NetworkError') return true;
  if (code === 'ECONNABORTED') return /timeout|timed out/i.test(message ?? '');
  if (code) return ['ERR_NETWORK', 'ETIMEDOUT'].includes(code);
  // Native fetch has no network error code. Never treat arbitrary TypeErrors as transport failures.
  return name === 'TypeError' && /^(failed to fetch|fetch failed|load failed|networkerror|network error)/i.test(message ?? '');
}

export type ReadBudget = {
  attempts?: number;
  retryAt?: number;
  startedAt?: number;
  expedited?: boolean;
  terminal?: 'forbidden' | 'failed';
};

// One scheduler per resource, sharing only the budget across remounts. Only the initialisation
// GETs use this scheduler. The API adapter itself never replays a request.
export function createRead<T>(
  load: (refresh: boolean, signal: AbortSignal) => Promise<T>,
  success: (value: T, initial: boolean, ownsResult: () => boolean) => void,
  update: (phase: ReadPhase) => void,
  unauthorized: (accessMode?: string) => void,
  active: () => boolean,
  budget: ReadBudget = {},
) {
  let phase: ReadPhase = 'loading';
  let lastSuccess = 0;
  let current: AbortController | undefined;
  let manualRefresh = false;
  let timer: number | undefined;
  let advance: (() => void) | undefined;

  function setPhase(next: ReadPhase) {
    phase = next;
    update(next);
  }

  function cancelDelay() {
    window.clearTimeout(timer);
    timer = undefined;
    advance = undefined;
  }

  function cancel() {
    cancelDelay();
    current?.abort();
    current = undefined;
  }

  function start(reason: 'initial' | 'background' | 'retry' | 'refresh') {
    if (!active() || phase === 'forbidden') return;
    if (reason === 'background' && (phase !== 'ready' || Date.now() - lastSuccess < 120_000)) return;
    if (reason === 'retry' && phase !== 'failed' && phase !== 'canceled') return;
    if (reason === 'initial' && budget.terminal) {
      setPhase(budget.terminal);
      return;
    }
    if (reason !== 'initial') {
      budget.attempts = 0;
      budget.expedited = false;
      budget.retryAt = undefined;
      budget.terminal = undefined;
    }
    cancel();
    const controller = new AbortController();
    current = controller;
    const checks = [captureRead()];
    const ownsResult = () => checks.every(check => check());
    const valid = () => current === controller && !controller.signal.aborted && active() && ownsResult();
    const refresh = reason === 'refresh';
    manualRefresh = refresh;

    function waitUntil(due: number) {
      budget.retryAt = due;
      timer = window.setTimeout(attempt, Math.max(0, due - Date.now()));
      advance = () => {
        if (budget.expedited || ((budget.attempts ?? 0) > 1 && Date.now() - (budget.startedAt ?? 0) < 100)) return;
        budget.expedited = true;
        void attempt();
      };
      setPhase('waiting');
    }

    async function attempt() {
      if (!valid()) return;
      cancelDelay();
      budget.retryAt = undefined;
      const previous = budget.attempts ?? 0;
      if (previous > DELAYS.length) {
        budget.terminal = 'failed';
        setPhase('failed');
        return;
      }
      if (previous > 0) {
        // Recheck every earlier attempt before binding the next one.
        checks.push(captureRead());
        if (!valid()) return;
      }
      // Count dispatch, not completion: a remount may cancel a request in flight.
      budget.attempts = previous + 1;
      budget.startedAt = Date.now();
      setPhase('loading');
      let value: T;
      try {
        value = await load(refresh, controller.signal);
      } catch (error) {
        if (!valid()) return;
        if (isRequestCancellation(error)) {
          budget.attempts = previous;
          current = undefined;
          setPhase(lastSuccess ? 'ready' : 'canceled');
        } else if (error instanceof HubReadError && error.status === 401) {
          unauthorized(error.accessMode);
        } else if (error instanceof HubReadError && error.status === 403) {
          budget.terminal = 'forbidden';
          setPhase('forbidden');
        } else if (!refresh && previous < DELAYS.length && transient(error)) {
          waitUntil(Date.now() + DELAYS[previous]);
        } else {
          budget.terminal = 'failed';
          setPhase('failed');
        }
        return;
      }
      if (!valid()) return;
      budget.attempts = 0;
      budget.expedited = false;
      lastSuccess = Date.now();
      current = undefined;
      setPhase('ready');
      success(value, reason === 'initial', ownsResult);
    }
    if (budget.retryAt != null && budget.retryAt > Date.now()) waitUntil(budget.retryAt);
    else void attempt();
  }

  // Keep settled data and scheduled backoff across Hub pages. A pending
  // request belongs to the previous page and still counts against its budget.
  function changePage() {
    if (!current || phase !== 'loading' || !active()) return;
    cancel();
    if (manualRefresh) setPhase(lastSuccess ? 'ready' : 'canceled');
    else start('initial');
  }

  return { start, cancel, changePage, online: () => advance?.() };
}
