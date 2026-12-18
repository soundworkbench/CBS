import { z } from 'zod';
import { shellPath, shellPendingSummarySchema, workbenchDomainSchema, type ShellBootstrap } from '../shared/registration';

type Failure = 'unauthorized' | 'forbidden' | 'unavailable' | 'failed';
export type BootstrapResult = { status: 'ready'; session: ShellBootstrap } | { status: Failure };
export type BootstrapState = BootstrapResult | { status: 'loading' };

// Several individually bounded adapters contribute to one aggregate.
export const pendingAggregateSchema = shellPendingSummarySchema.extend({
  items: z.array(shellPendingSummarySchema.shape.items.element),
});

const bootstrap = z.object({
  viewerKey: z.string().trim().min(1),
  roles: z.array(z.string().trim().min(1)).optional(),
  domains: z.array(workbenchDomainSchema),
  defaultLandingPath: shellPath,
  roleLandingPath: shellPath.optional(),
  preferences: z.object({
    favorites: z.array(shellPath).max(32), defaultHome: shellPath.nullable(),
    theme: z.enum(['system', 'light', 'dark']),
  }),
  pending: pendingAggregateSchema,
}).refine(({ domains, defaultLandingPath }) =>
  domains.length ? domains.some(domain => domain.basePath === defaultLandingPath) : defaultLandingPath === '/');

export function parseBootstrap(value: unknown): ShellBootstrap {
  return bootstrap.parse(value);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function classify(error: unknown): Failure {
  // Rejections can be proxies or contain throwing accessors, even on nested fields.
  try {
    if (!record(error)) return 'failed';
    const { name, code, message, config, request, response, status, cause, isAxiosError } = error;
    const method = record(config) ? config.method : undefined;
    const http = record(response) ? response.status ?? status : status;
    if (error.__CANCEL__ === true || name === 'AbortError' || name === 'CanceledError' || name === 'CancelledError' ||
        code === 'ERR_CANCELED' || code === 'ABORT_ERR' ||
        (typeof message === 'string' && /^(request aborted|aborted|cancelled|canceled)$/i.test(message))) return 'failed';
    if (error instanceof SyntaxError || name === 'SyntaxError' || name === 'ZodError' ||
        cause instanceof SyntaxError) return 'failed';
    if (typeof method === 'string' && method.toLowerCase() !== 'get') return 'failed';
    if (http === 401) return 'unauthorized';
    if (http === 403) return 'forbidden';
    if (config != null && (!record(config) || ('method' in config && typeof method !== 'string'))) return 'failed';
    if (http === 502 || http === 503 || http === 504) return 'unavailable';
    if (response != null || http != null) return 'failed';

    // DOMException.TimeoutError has a numeric legacy code (23).
    if (name === 'TimeoutError' || code === 'ECONNABORTED' || code === 'ETIMEDOUT') return 'unavailable';
    if (code != null) {
      return typeof code === 'string' && ['ERR_NETWORK', 'ECONNRESET', 'ECONNREFUSED',
        'ENETUNREACH', 'EHOSTUNREACH', 'EAI_AGAIN'].includes(code) ? 'unavailable' : 'failed';
    }
    if (typeof message !== 'string') return 'failed';
    if (isAxiosError === true && (message === 'Network Error' || /^timeout of \d+ms exceeded$/.test(message))) {
      if ((typeof XMLHttpRequest !== 'undefined' && request instanceof XMLHttpRequest && request.status === 0) ||
          (typeof Request !== 'undefined' && request instanceof Request && request.method === 'GET')) return 'unavailable';
    }
    if (error instanceof TypeError &&
        /^(Failed to fetch|NetworkError when attempting to fetch resource\.|Load failed|fetch failed|Network request failed)$/i.test(message)) {
      return 'unavailable';
    }
  } catch {
    return 'failed';
  }
  return 'failed';
}

// Only the read-only bootstrap owns this budget. Neither online nor an alias
// change creates a fresh budget. A late response cannot settle a timed-out attempt.
export function recoverBootstrap(
  read: (signal: AbortSignal) => Promise<unknown>,
  signal: AbortSignal,
  accept: (result: BootstrapResult) => void,
) {
  const delays = [1000, 2000, 4000];
  let retry = 0;
  let active: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting = false;
  function cancel() {
    waiting = false;
    clearTimeout(timer);
    active?.abort();
    active = undefined;
    if (typeof window !== 'undefined') window.removeEventListener('online', online);
    signal.removeEventListener('abort', cancel);
  }
  function finish(result: BootstrapResult) {
    cancel();
    if (!signal.aborted) accept(result);
  }
  function online() {
    if (waiting) attempt();
  }
  function attempt() {
    if (signal.aborted || active) return;
    clearTimeout(timer);
    waiting = false;
    const controller = active = new AbortController();
    const failed = (status: Failure) => {
      if (active !== controller || signal.aborted) return;
      active = undefined;
      clearTimeout(timer);
      controller.abort();
      const delay = delays[retry++];
      if (status !== 'unavailable' || delay === undefined) return finish({ status });
      waiting = true;
      timer = setTimeout(attempt, delay);
    };
    timer = setTimeout(() => failed('unavailable'), 5000);
    try {
      read(controller.signal).then(value => {
        if (active !== controller || signal.aborted) return;
        let session: ShellBootstrap;
        try { session = bootstrap.parse(value); } catch { return failed('failed'); }
        finish({ status: 'ready', session });
      }, error => {
        if (active === controller) failed(classify(error));
      });
    } catch {
      failed('failed');
    }
  }
  if (signal.aborted) return;
  signal.addEventListener('abort', cancel);
  if (typeof window !== 'undefined') window.addEventListener('online', online);
  attempt();
}
