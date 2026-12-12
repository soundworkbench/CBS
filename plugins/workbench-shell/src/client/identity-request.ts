import type { ClientHost } from './index';

type Client = ClientHost['apiClient'];
type Options = Parameters<Client['request']>[0];

// Bind only the three identity headers in memory. Axios runs this transform
// after SDK middleware and immediately before dispatch to its adapter.
export function identityPost(client: Client, url: 'auth:signOut' | 'auth:syncCookies',
  owns: () => boolean, signal?: AbortSignal): Options {
  const auth = client.auth;
  const value = auth.getToken();
  const source = auth.authenticator || null;
  const role = auth.getRole() || null;
  if (!value || !owns()) throw new Error('Expired identity');
  const authorization = 'Bearer ' + value;
  return {
    url, method: 'post', skipNotify: true, skipAuth: true, signal,
    headers: { Authorization: authorization, ...(source ? { 'X-Authenticator': source } : {}),
      ...(role ? { 'X-Role': role } : {}) },
    transformRequest(body, headers) {
      if (!owns() || signal?.aborted || headers.get('Authorization') !== authorization ||
          (headers.get('X-Authenticator') || null) !== source || (headers.get('X-Role') || null) !== role) {
        throw Object.assign(new Error('Identity request cancelled'), { code: 'ERR_CANCELED', __CANCEL__: true });
      }
      return body;
    },
    // A stale HTTP error must never enter the shared rejection handler.
    validateStatus: () => true,
  };
}

export async function restoreCurrentLogin(client: Client, current: () => number) {
  try {
    const generation = current();
    if (generation) await client.request(identityPost(client, 'auth:syncCookies', () => current() === generation));
  } catch { /* An optional repair may fail. Never replay sign-out. */ }
}
