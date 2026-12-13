import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { cancellableRead, waitForPool } from '../src/server/search-postgres';
import type { NativeDatabase } from '../src/server/sync/native-storage';

function fixture() {
  const sent = vi.fn();
  const destroy = vi.fn();
  let channel!: Channel;
  class Channel extends EventEmitter {
    stream = { destroy };
    connect() { channel = this; }
    cancel = sent;
  }
  let active = {};
  const client = {
    uuid: 'active', _invalid: false, _getActiveQuery: () => active,
    connection: { stream: { remoteAddress: 'localhost', remotePort: 5432 }, constructor: Channel },
    cancel(this: { connection: Channel }) {
      this.connection.connect();
      this.connection.on('connect', () => this.connection.cancel());
    },
  };
  const tx = { id: 'active', connection: client, LOCK: { UPDATE: 'UPDATE' } };
  const controller = new AbortController();
  let release!: () => void;
  const read = () => new Promise<void>((resolve) => { release = resolve; });
  const finished = vi.fn();
  const work = cancellableRead(tx, controller.signal, read).then(finished);
  return { client, controller, sent, destroy, finished, work, release, connect: () => channel.emit('connect'),
    end: () => channel.emit('end'), fail: () => channel.emit('error'), replace: () => { active = {}; } };
}

describe('transaction-scoped PG cancellation', () => {
  it('keeps the lease until both read and cancellation have settled', async () => {
    const f = fixture();
    f.controller.abort();
    f.connect();
    expect(f.sent).toHaveBeenCalledTimes(1);
    f.release();
    await Promise.resolve();
    expect(f.finished).not.toHaveBeenCalled();
    f.end();
    await f.work;
    expect(f.destroy).toHaveBeenCalledOnce();
    expect(f.client._invalid).toBe(false);
  });

  it.each(['query', 'transaction'])('fences a delayed connect after the %s changes', async (which) => {
    const f = fixture();
    f.controller.abort();
    if (which === 'query') f.replace();
    else f.client.uuid = 'other';
    f.connect();
    f.release();
    await f.work;
    expect(f.sent).not.toHaveBeenCalled();
    expect(f.destroy).toHaveBeenCalledOnce();
  });

  it('detaches before connection reuse and ignores a late abort', async () => {
    const f = fixture();
    f.release();
    await f.work;
    f.replace();
    f.controller.abort();
    expect(f.destroy).not.toHaveBeenCalled();
    expect(f.sent).not.toHaveBeenCalled();
  });

  it.each([false, true])('falls back to the statement limit and retires uncertain dispatches, sent=%s', async (sent) => {
    const f = fixture();
    f.controller.abort();
    if (sent) f.connect();
    f.fail();
    await Promise.resolve();
    expect(f.finished).not.toHaveBeenCalled();
    expect(f.client._invalid).toBe(sent);
    f.release();
    await f.work;
    expect(f.destroy).toHaveBeenCalledOnce();
  });

  it('stops while waiting outside a saturated pool', async () => {
    const pool = { size: 2, maxSize: 2, available: 0 };
    const db = { connectionManager: { pool } } as NativeDatabase['sequelize'];
    const controller = new AbortController();
    const pending = waitForPool(db, controller.signal, performance.now() + 1000);
    controller.abort('client_abort');
    await expect(pending).rejects.toBe('client_abort');
    await expect(waitForPool(db, new AbortController().signal, 0)).rejects.toMatchObject({ name: 'TimeoutError' });
  });
});
