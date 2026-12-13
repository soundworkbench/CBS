import type { Database } from '@nocobase/database';
import { vi } from 'vitest';
import { registerRdShellDomain } from '../../src/server/shell-registration';
import type { RdShellRegistry } from '../../src/shared/shell-domain';

type Registration = Parameters<RdShellRegistry['register']>[0];
const registryKey = Symbol.for('soundworkbench.shell.registries');
const runtime = globalThis as typeof globalThis & { [registryKey]?: WeakMap<object, RdShellRegistry> };
export const shellSearchTransaction = {};

export function adapterFor(
  query: (sql: string, options: Record<string, unknown>) => Promise<unknown>,
  transaction = (callback: (tx: object) => Promise<unknown>) => callback(shellSearchTransaction),
) {
  const manager = {};
  const register = vi.fn((_registration: Registration) => () => {});
  runtime[registryKey] = new WeakMap([[manager, { getSnapshot: () => [], register }]]);
  const db = {
    sequelize: {
      getDialect: () => 'postgres',
      transaction,
      query,
    },
  } as unknown as Database;
  registerRdShellDomain(manager, db);
  return register.mock.calls[0][0].searchAdapter!;
}

export function clearShellRegistry() {
  delete runtime[registryKey];
}
