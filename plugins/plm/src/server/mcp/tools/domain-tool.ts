import type { ProductWorkbenchActor } from '../../product-workbench/errors';
import type { Database } from '@nocobase/database';
import type { NotificationApp } from '../../ipd-ops/work-item-notices';
import { z } from 'zod/v4';
import { appendMcpAuditLog } from '../key-service';
import { McpServiceError, type McpAuthenticatedContext } from '../types';
import type { McpToolDefinition } from './index';

export const text = z.string().trim().min(1).max(200);
export const id = z.int().positive();
export const paging = {
  page: id.max(100000).default(1),
  pageSize: id.max(100).default(50),
};

export function pageOf<T>(items: T[], page: number, pageSize: number) {
  return { total: items.length, page, pageSize, items: items.slice((page - 1) * pageSize, page * pageSize) };
}

type Metadata = Pick<McpToolDefinition, 'name' | 'description' | 'targetEntity' | 'allowedRoles' | 'policyAction'>;

function validate<T>(schema: z.ZodType<T>, args: unknown) {
  const parsed = schema.safeParse(args);
  if (!parsed.success) throw new McpServiceError('INVALID_INPUT', 400, '工具参数不符合输入约束');
  return parsed.data;
}

function inputSchema(schema: z.ZodType) {
  return z.toJSONSchema(schema, { io: 'input', target: 'draft-7' });
}

export function readTool<T>(
  meta: Metadata, schema: z.ZodType<T>,
  run: (db: Database, args: T, auth: McpAuthenticatedContext) => Promise<unknown>,
): McpToolDefinition {
  return {
    ...meta, actionKind: 'read', accessTier: 'read', inputSchema: inputSchema(schema),
    async execute(db, args, auth) {
      const data = await run(db, validate(schema, args), auth);
      return { data, targetEntity: meta.targetEntity, targetId: '' };
    },
  };
}

// Keep the project-scoped model in the call chain. These services do not
// accept an outer transaction, so bind their model calls on this request only.
export function bindModel(db: Database, table: string, transaction: unknown): Database {
  return new Proxy(db, {
    get(target, key) {
      if (key !== 'getCollection') return Reflect.get(target, key);
      return (name: string) => {
        const collection = target.getCollection(name);
        if (name !== table || !collection?.model) return collection;
        const model = new Proxy(collection.model, {
          get(source, method) {
            if (method === 'findOne' || method === 'findAll') {
              return (opts = {}) => source[method]({ ...opts, transaction });
            }
            if (method === 'create' || method === 'update') {
              return (values: Record<string, unknown>, opts = {}) => source[method](values, { ...opts, transaction });
            }
            return Reflect.get(source, method);
          },
        });
        return new Proxy(collection, { get: (obj, prop) => prop === 'model' ? model : Reflect.get(obj, prop) });
      };
    },
  });
}

export function writeTool<T>(
  meta: Metadata & Required<Pick<McpToolDefinition, 'invalidateNamespaces'>>,
  schema: z.ZodType<T>,
  run: (db: Database, args: T, auth: McpAuthenticatedContext, tx: unknown, app?: NotificationApp) =>
    Promise<{ data: unknown; targetId: string; onCommit?: () => Promise<unknown> | void; onRollback?: () => Promise<unknown> | void }>,
): McpToolDefinition {
  return {
    ...meta, actionKind: 'write', accessTier: 'write', inputSchema: inputSchema(schema),
    async execute(db, args, auth, signal, app) {
      const input = validate(schema, args);
      return auditedWrite(db, meta.name, meta.targetEntity, auth, signal, tx => run(db, input, auth, tx, app));
    },
  };
}

export async function auditedWrite<T>(
  db: Database, name: string, targetEntity: string, auth: McpAuthenticatedContext, signal: AbortSignal,
  run: (tx: unknown) => Promise<{ data: T; targetId: string; onCommit?: () => Promise<unknown> | void; onRollback?: () => Promise<unknown> | void }>,
) {
  const start = Date.now();
  let onCommit: (() => Promise<unknown> | void) | undefined;
  let onRollback: (() => Promise<unknown> | void) | undefined;
  try {
    const out = await db.sequelize.transaction(async (tx: unknown) => {
      const { onCommit: commitHook, onRollback: rollbackHook, ...result } = await run(tx);
      onCommit = commitHook;
      onRollback = rollbackHook;
      signal.throwIfAborted();
      await appendMcpAuditLog(db, {
        keyId: auth.keyId, userId: auth.userId, actionKind: 'write', toolName: name,
        targetEntity, targetId: result.targetId, status: 'ok',
        deniedReason: '', durationMs: Date.now() - start,
      }, start, tx);
      signal.throwIfAborted();
      return { ...result, targetEntity, auditRecorded: true };
    });
    await onCommit?.();
    return out;
  } catch (err) {
    await onRollback?.();
    throw err;
  }
}

export function buildProductActor(auth: McpAuthenticatedContext): ProductWorkbenchActor {
  return {
    userId: auth.userId,
    roles: [...auth.roles],
    rolesVerifiedFromDb: true,
    canViewBusinessFinancials: auth.canViewFinancials,
    roleLabel: auth.roles[0] ?? 'rd_member',
  };
}
