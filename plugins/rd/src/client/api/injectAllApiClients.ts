import type { APIClientLike } from '@nocobase/client';
import { setWorkbenchApiClient } from './workbenchApi';
export const WAVE4_INJECTED_CLIENT_MODULES = [
  'doc-rma-pilot',
  'intel-intake',
  'wave4-readiness',
  'commercial-loop',
  'drawing-diff',
  'ai-prereview',
  'ecn-impact',
  'bom-rollup',
  'parametric-lib',
  'capacity-baseline',
  'dfmea-lab',
  'cbb-trl-score',
] as const;

type Setter = (client: APIClientLike | null) => void;
const transports = new Set<Setter>();
let current: APIClientLike | null = null;

// A panel first loaded after a user switch must receive the current host client.
export function registerTransport(set: Setter): void {
  transports.add(set);
  set(current);
}

export function injectAllWorkbenchApiClients(apiClient: APIClientLike | null): void {
  current = apiClient;
  setWorkbenchApiClient(apiClient);
  for (const set of transports) set(apiClient);
}
