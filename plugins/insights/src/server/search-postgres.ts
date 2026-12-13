import type { DbTransaction, NativeDatabase } from './sync/native-storage';

// Only the pinned Sequelize 6 / pg 8 transport is eligible. Keep all backend
// identifiers inside pg's cancel implementation. There is no second DB login.
interface CancelChannel {
  stream: { destroy(): void };
  connect(port: number, host: string): void;
  cancel: (...args: unknown[]) => void;
  once(event: 'error' | 'end', fn: () => void): void;
  on(event: 'connect', fn: () => void): void;
}
interface PgLease {
  uuid?: string;
  _invalid?: boolean;
  _getActiveQuery?(): unknown;
  cancel?(client: PgLease, query: unknown): void;
  connection?: {
    stream: { remoteAddress?: string; remotePort?: number; encrypted?: boolean };
    constructor: new () => CancelChannel;
  };
}

function interrupt(transaction: DbTransaction, client: PgLease): Promise<void> | undefined {
  const wire = client.connection;
  const query = client._getActiveQuery?.();
  const host = wire?.stream.remoteAddress;
  const port = wire?.stream.remotePort;
  if (!query || !host || !port || !wire || wire.stream.encrypted || !client.cancel ||
      !transaction.id || client.uuid !== transaction.id) return;

  // A CancelRequest applies to the backend, not a query ID. Check ownership
  // again on connect and fence rollback/reuse until the server closes the
  // cancellation socket. An ambiguous dispatch retires this physical client.
  const channel = new wire.constructor();
  return new Promise<void>((resolve) => {
    let closed = false;
    let sent = false;
    const finish = (uncertain = false) => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      if (uncertain && sent) client._invalid = true;
      channel.stream.destroy();
      resolve();
    };
    const timer = setTimeout(() => finish(true), 80);
    channel.once('error', () => finish(true));
    channel.once('end', () => finish());
    // Bind pg's own connect callback, so the plugin never handles the packet.
    const transport = {
      connect: channel.connect.bind(channel),
      on(_event: 'connect', send: () => void) {
        channel.on('connect', () => {
          if (closed || client.uuid !== transaction.id || query !== client._getActiveQuery?.()) return finish();
          sent = true;
          try { send(); } catch { finish(true); }
        });
      },
      cancel: channel.cancel.bind(channel),
    };
    try {
      client.cancel!.call({ host, port, connection: transport }, client, query);
    } catch { finish(true); }
  });
}

export async function cancellableRead<T>(transaction: DbTransaction, signal: AbortSignal | undefined, read: () => Promise<T>) {
  const client = transaction.connection as PgLease | undefined;
  if (!signal || !client) return read();
  signal.throwIfAborted();
  let fence: Promise<void> | undefined;
  const abort = () => {
    try { fence = interrupt(transaction, client); } catch { /* statement_timeout remains in force */ }
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await read();
  } finally {
    signal.removeEventListener('abort', abort);
    if (fence) await fence;
  }
}

// Sequelize 6 cannot remove a pending acquire. If the pool is already full,
// wait outside its queue so expired searches never claim a newly freed client.
export async function waitForPool(sequelize: NativeDatabase['sequelize'], signal: AbortSignal, deadline: number, minimumMs = 0) {
  const pool = sequelize.connectionManager?.pool;
  while (pool && pool.available === 0 && pool.size >= pool.maxSize) {
    signal.throwIfAborted();
    const left = deadline - performance.now();
    if (left <= 0 || left < minimumMs) throw new DOMException('deadline', 'TimeoutError');
    await new Promise<void>((resolve) => setTimeout(resolve, 3));
  }
}
