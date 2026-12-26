import type { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ServerApplication } from '@nocobase/server';
import type { createQmsActions } from '../../src/server/actions';
import type { PlmBridge } from '../../src/server/plm-bridge';

type Actions = ReturnType<typeof createQmsActions>;
type Params = Record<string, unknown>;
type Name = keyof Actions;
type Resource = 'plmWorkbench' | 'rdWorkbench';
export function createHost(): {
  pg: PGlite;
  plm: PGlite;
  db: Database;
  grants: Record<number, string>;
  parts: { sap_code: string; name: string }[];
  ecns: { ecn_no: string; status: string }[];
  calls: { resource: Resource; action: string; status: number; body: unknown }[];
  actions: Actions;
  invoke(name: Name, params: Params, user?: number, api?: Actions): Promise<{ status: number; body: unknown }>;
  call<T = unknown>(name: Name, params: Params, status?: number, user?: number, api?: Actions): Promise<T>;
  resource(name: Resource | null): ServerApplication;
  bridge(user?: number): PlmBridge;
  start(): Promise<void>;
  close(): Promise<void>;
};
