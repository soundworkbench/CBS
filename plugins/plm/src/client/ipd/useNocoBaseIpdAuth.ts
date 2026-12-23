/**
 * NocoBase host auth hook for Native IPD Engine components.
 * Resolves `useAPIClient()` automatically inside NocoBase UMD/AMD/CJS bundles
 * (via external `require('@nocobase/client')` or `globalThis.NocoBaseClient`)
 * while remaining safe in standalone / Vitest JSDOM environments where the peer
 * dependency is not installed in `node_modules`.
 */

import { useEffect } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { setIpdApiClient } from './ipdEngineApi.js';

type UseApiClientHook = () => APIClientLike | null;

function resolveHostUseApiClient(): UseApiClientHook | null {
  try {
    if (typeof require === 'function') {
      const mod = require('@nocobase/client') as { useAPIClient?: UseApiClientHook };
      if (typeof mod?.useAPIClient === 'function') {
        return mod.useAPIClient;
      }
    }
  } catch {
    // Peer dependency absent in standalone / Vitest environment
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  if (typeof nbGlobal?.useAPIClient === 'function') {
    return nbGlobal.useAPIClient;
  }
  return null;
}

/**
 * Automatically syncs the surrounding NocoBase `APIClient` (or an explicit override)
 * into `setIpdApiClient()` so all `/api/plmWorkbench:ipd*` calls inherit NocoBase's
 * auth interceptors, `X-Authenticator`, `X-Timezone`, and `baseURL`.
 */
export function useNocoBaseIpdAuth(
  explicitApiClient?: APIClientLike | null,
): APIClientLike | null {
  let contextClient: APIClientLike | null = null;
  const hostHook = resolveHostUseApiClient();
  if (hostHook) {
    try {
      contextClient = hostHook();
    } catch {
      contextClient = null;
    }
  }

  const resolvedClient = explicitApiClient ?? contextClient;

  useEffect(() => {
    if (resolvedClient) {
      setIpdApiClient(resolvedClient);
    }
  }, [resolvedClient]);

  return resolvedClient;
}
