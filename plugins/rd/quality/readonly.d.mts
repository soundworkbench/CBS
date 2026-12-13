export function decideLiveRequest(method: string, url: URL, origin: string): 'allow' | 'block' | 'suppress';
export function validateLiveToken(value: unknown, now?: number): void;
export function restrictLive(context: { route: Function; routeWebSocket: Function }, origin: string,
  issues: { kind: string }[], suppressed: Set<string>, hooks: { checkSession: Function; onFatal: Function; signal?: AbortSignal }): Promise<() => Promise<unknown>>;
