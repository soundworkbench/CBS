import { AsyncLocalStorage } from 'node:async_hooks';
import type { DbTransaction } from './native-storage';

interface HookModel {
  prototype: object;
  addHook(event: string, name: string, handler: (...args: unknown[]) => void): void;
}
type Mutation = (this: unknown, ...args: unknown[]) => unknown;

const grant = new AsyncLocalStorage<{ model: object; transaction: DbTransaction; active: boolean }>();
const protectedModels = new WeakSet<HookModel>();

function assertManagedWrite(model: HookModel, options: unknown) {
  const active = grant.getStore();
  const transaction = (options as { transaction?: unknown } | undefined)?.transaction;
  if (!active?.active || active.model !== model || active.transaction !== transaction) {
    throw new Error('Insights mirror writes require a managed sync transaction');
  }
}

export function managedMirrorWrite<T>(model: object, transaction: DbTransaction, write: () => Promise<T>): Promise<T> {
  const access = { model, transaction, active: true };
  return grant.run(access, async () => {
    try {
      return await write();
    } finally {
      access.active = false;
    }
  });
}

export function protectMirrorModel(model: HookModel) {
  if (protectedModels.has(model)) return;

  const relatedOptions = {
    beforeCreate: 1, beforeUpdate: 1, beforeSave: 1, beforeDestroy: 1, beforeUpsert: 1,
    beforeBulkCreate: 1, beforeBulkUpdate: 0, beforeBulkDestroy: 0, beforeRestore: 1, beforeBulkRestore: 0,
  };
  for (const [hook, position] of Object.entries(relatedOptions)) {
    model.addHook(hook, 'insights-managed-mirror-write', (...args) => assertManagedWrite(model, args[position]));
  }

  // Sequelize skips hooks when explicitly disabled and on atomic increments.
  function guardMethods(target: object, methods: Record<string, number>) {
    for (const [name, position] of Object.entries(methods)) {
      const method = (target as Record<string, unknown>)[name];
      if (typeof method !== 'function') continue;
      Object.defineProperty(target, name, {
        configurable: true,
        writable: true,
        async value(this: unknown, ...args: unknown[]) {
          assertManagedWrite(model, args[position]);
          return (method as Mutation).apply(this, args);
        },
      });
    }
  }

  guardMethods(model, {
    create: 1, bulkCreate: 1, update: 1, upsert: 1, destroy: 0, truncate: 0,
    increment: 1, decrement: 1, restore: 0, findOrCreate: 0, findCreateFind: 0,
  });
  guardMethods(model.prototype, { save: 0, update: 1, destroy: 0, increment: 1, decrement: 1, restore: 0 });
  protectedModels.add(model);
}
