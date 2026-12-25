import type { Database } from '@nocobase/database';
import type { ActorReader, CrmActor } from '../../access';
import { createAccountStore } from '../../account-store';
import { LeadError } from '../../lead-input';
import { Binds, type Tx } from '../../lead-store';
import { channelAction, channelView, reminders } from './channel';
import {
  allowed, fields, id, integer, log, masked, operations, permissions, reads, scope, statusOf, table, text,
  type Kind, type Permissions, type Store,
} from './common';
import type { Geocoder } from './geography';
import { catalog } from './pricing';
import { itemsOf, quoteAction, quoteView } from './quotes';
import { guardQuoteWrites } from './schema';
import { reconcile, type Delivery, type Workflow } from './workflow';

interface Dependencies extends Delivery {
  workflow: Workflow;
  now?: () => Date;
  geocode?: Geocoder;
}

const rowOperations: Record<string, string[]> = {
  draft: ['preview', 'save', 'submit', 'void'],
  approved: ['revise', 'void', 'export', 'send'],
  pending: ['approve', 'reject'],
};

async function browse(store: Store, access: Permissions, kind: Kind, single: boolean, raw: unknown, now: Date, tx: Tx,
  withItems = true) {
  const args = fields(raw, single ? ['id'] : ['page', 'pageSize']);
  const page = args.page === undefined ? 1 : integer(args.page, 1_000_000);
  const size = args.pageSize === undefined ? 20 : integer(args.pageSize, 100);
  const { viewer, candidates } = access;
  const b = new Binds();
  const source = table(kind) + ' q';
  const where = scope(kind, viewer, b) + (single ? ' AND q.id=' + b.add(id(args.id)) : '');
  const total = single ? 1 : Number((await store.run(`SELECT count(*) AS n FROM ${source} WHERE ${where}`, b.values, tx))[0].n);
  const available = operations[kind].filter(name => candidates.has(name));
  const grants = available.filter(name => !reads.includes(name)).map(name =>
    `(${scope(kind, candidates.get(name)!, b)}) AS can_${name}`);
  const columns = !masked(viewer) ? 'q.*' : kind === 'quote'
    ? 'id,status,expires_at,quote_no,version_no,currency,net_total,gross_total' : 'id,status,expires_at';
  const records = await store.run(`SELECT ${[columns, ...grants].join(',')} FROM ${source} WHERE ${where}
    ORDER BY q.id DESC LIMIT ${b.add(size)} OFFSET ${b.add((page - 1) * size)}`, b.values, tx);
  const rows = records.map(row => {
    const status = statusOf(row, now);
    const actions = (kind === 'channel' && (status !== 'pending' || String(row.owner_id) === viewer.id))
      || (kind === 'quote' && status === 'pending') ? [] : rowOperations[status] ?? [];
    return {
      ...(kind === 'quote' ? quoteView(row, now, viewer) : channelView(row, now, viewer)),
      allowedActions: ['get', ...actions.filter(name => row['can_' + name] === true)],
    };
  });
  if (!single) return { rows, total, allowedActions: available };
  allowed(records.length);
  if (kind === 'channel' || masked(viewer) || !withItems) return rows[0];
  return { ...rows[0], items: await itemsOf(store, viewer, records[0], tx) };
}

export function createQuoteService(db: Database, read: ActorReader, deps: Dependencies) {
  const store = createAccountStore(db);
  const clock = deps.now ?? (() => new Date());

  // A worker receives the original, role-restricted subject and a record key.
  // No saved document or earlier preflight result can authorize delivery.
  async function delivery(action: 'send' | 'export', actor: CrmActor, raw: unknown, preflight: boolean) {
    allowed(!actor.impersonating && !masked(actor));
    const current = await read(actor.id, actor.roles);
    return store.transact(async tx => {
      const member = (await permissions(store, current, 'quote', tx)).require(action);
      return quoteAction(store, member, action, raw, tx, clock, deps.workflow, preflight);
    });
  }

  async function execute(kind: Kind, action: string, actor: CrmActor, raw: unknown) {
    allowed(operations[kind].includes(action));
    if (kind === 'quote' && (action === 'save' || action === 'revise')) {
      // Keep the DDL lock out of the business transaction. Recheck the grant
      // there as well, since it may have changed while waiting on the index.
      await guardQuoteWrites(db, async tx => {
        (await permissions(store, actor, kind, tx)).require(action);
      });
    }
    try {
      if (action === 'send' || action === 'export') return await delivery(action, actor, raw, false);
      return await store.transact(async tx => {
        const access = await permissions(store, actor, kind, tx);
        const member = access.require(action);
        if (reads.includes(action)) return browse(store, access, kind, action === 'get', raw, clock(), tx);
        if (action === 'products') {
          const data = fields(raw, ['line', 'category']);
          const line = data.line === undefined ? null : text(data.line, 80);
          const category = data.category === undefined ? null : text(data.category);
          const rows = (await catalog(store, member, tx)).filter(item =>
            (!line || item.line === line) && (!category || item.category === category));
          return { rows, total: rows.length };
        }
        const result = kind === 'channel' ? await channelAction(store, member, action, raw, tx, clock, deps.geocode)
          : await quoteAction(store, member, action, raw, tx, clock, deps.workflow);
        if (!('id' in result)) return result;
        const record = await browse(store, access, kind, true, { id: result.id }, clock(), tx, false);
        return { ...result, allowedActions: record.allowedActions };
      });
    } catch (error) {
      if (error instanceof LeadError && error.status === 409 && !['BLOCKED', 'STALE', 'DUPLICATE'].includes(error.code)) {
        throw new LeadError(409, 'STALE');
      }
      throw error;
    }
  }

  async function sweep() {
    const now = clock();
    await store.transact(async tx => {
      for (const kind of ['quote', 'channel'] as const) {
        const expired = await store.run(`UPDATE ${table(kind)} SET status='expired'
          ${kind === 'quote' ? ',lock_version=lock_version+1,updated_at=now()' : ''}
          WHERE status IN ('draft','pending','approved') AND expires_at<=$1 RETURNING *`, [now.toISOString()], tx);
        for (const row of expired) await log(store, tx, '0', kind, 'expire', row);
      }
    });
    await reminders(store, read, deps.notify, now);
    const pending = await store.run("SELECT * FROM crm_quotes WHERE status='pending' AND expires_at>$1", [now.toISOString()]);
    for (const row of pending) {
      try { await reconcile(store, read, deps.workflow, deps, row, clock); }
      catch { console.warn('[crm] quote approval could not be applied'); }
    }
  }
  return { execute, sweep,
    preflight: (action: 'send' | 'export', actor: CrmActor, raw: unknown) => delivery(action, actor, raw, true),
  };
}
export type QuoteService = ReturnType<typeof createQuoteService>;
