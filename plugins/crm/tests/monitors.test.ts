import { EventEmitter } from 'node:events';
import type { Database } from '@nocobase/database';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActorReader } from '../src/server/access';
import { createDealMonitor } from '../src/server/deal-monitor';
import CrmServer from '../src/server/index';
import { createLeadSlaMonitor } from '../src/server/lead-sla';
import { safeErrorSummary } from '../src/server/monitor-errors';
import { dealFixture, type DealFixture } from './deal-fixture';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const mail = ['demo', 'example.test'].join('@');
const mobile = ['138', '0013', '8000'].join('');
const opaque = ['synthetic', 'value'].join('-');
const LEAD_ROUND = 10 * 60_000;

const databaseError = () => Object.assign(new Error('lookup ' + mobile + ' ' + mail + ' invalid input syntax for type bigint: "' + opaque + '"'), {
  name: 'SequelizeDatabaseError', sql: 'SELECT * FROM crm_leads WHERE phone_normalized = $1', parameters: [mobile, opaque],
  parent: { code: '22P02', parameters: [mobile] }, original: { code: '22P02' },
});

describe('error summary', () => {
  it('keeps name, code and message and drops bind values, contact data and keys', () => {
    const line = safeErrorSummary(databaseError());
    expect(line).toBe('SequelizeDatabaseError [22P02] lookup [已脱敏] [已脱敏] invalid input syntax for type bigint: "[已脱敏]"');
    for (const text of ['token=' + opaque, 'Authorization: Bearer ' + opaque, JSON.stringify({ app_secret: opaque }),
      'postgres://crm:' + opaque + '@db', 'Key (name)=(' + opaque + ')', opaque + '-1-' + 'x'.repeat(20)]) {
      const summary = safeErrorSummary(new Error(text));
      expect(summary).not.toContain(opaque);
      expect(summary).toContain('[已脱敏]');
    }
  });

  it('keeps names of the schema readable, limits the length and accepts anything thrown', () => {
    expect(safeErrorSummary({ name: 'SequelizeDatabaseError', message: 'relation "crm_leads" does not exist', original: { code: '42P01' } }))
      .toBe('SequelizeDatabaseError [42P01] relation "crm_leads" does not exist');
    expect(safeErrorSummary(new Error('ab '.repeat(500)))).toHaveLength('Error '.length + 240);
    expect(safeErrorSummary(new Error('ab '.repeat(78) + mobile))).not.toContain(mobile.slice(0, 5));
    for (const value of [undefined, null, 7, {}]) expect(safeErrorSummary(value)).toBe('Error');
    expect(safeErrorSummary('offline ' + mobile)).toBe('Error offline [已脱敏]');
  });
});

describe('timers', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const settle = () => new Promise(resolve => setTimeout(resolve, 20));

  it('log the reason of a failed round without contact data', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fail = async () => { throw databaseError(); };
    const db = { sequelize: { query: fail } } as unknown as Database;
    const read = fail as unknown as ActorReader;
    const notify = async () => undefined;
    const deals = { blockers: { deliverWaiting: fail }, settings: {} } as unknown as Parameters<typeof createDealMonitor>[2];
    const monitors = [createLeadSlaMonitor(db, read, { notify }), createDealMonitor(db, read, deals, { notify })];
    for (const monitor of monitors) monitor.start();
    vi.advanceTimersByTime(LEAD_ROUND);
    await settle();
    for (const monitor of monitors) monitor.stop();
    const lines = warn.mock.calls.map(call => call.join(' '));
    for (const prefix of ['[crm] lead reminder round failed:', '[crm] deal message round failed:']) {
      expect(lines.some(line => line.startsWith(prefix + ' SequelizeDatabaseError [22P02]'))).toBe(true);
    }
    for (const secret of [mobile, mail, opaque, 'SELECT']) expect(lines.join('\n')).not.toContain(secret);
  });

  describe('of the plugin', () => {
    let f: DealFixture;
    beforeAll(async () => { f = await dealFixture(); }, 30_000);
    afterAll(() => f.pg.close());

    function host(name = 'main') {
      const events = new EventEmitter();
      const plugins: CrmServer[] = [];
      return {
        events,
        // Every load brings another application proxy, resource manager and database, like a reload of the host.
        async load(plugin = new CrmServer()) {
          const queries = vi.fn(f.db.sequelize.query);
          plugin.app = {
            name, on: events.on.bind(events), off: events.off.bind(events), use() {},
            acl: { use() {}, allow() {} }, resourceManager: { use() {}, define() {} },
          } as unknown as CrmServer['app'];
          plugin.db = { ...f.db, sequelize: { ...f.db.sequelize, query: queries as typeof f.db.sequelize.query } };
          await plugin.load();
          plugins.push(plugin);
          queries.mockClear();
          return { plugin, queries };
        },
        async close() { for (const plugin of plugins) await plugin.afterDisable(); },
      };
    }

    it('stop when the same or a new instance loads again', async () => {
      const app = host();
      try {
        const first = await app.load();
        expect(vi.getTimerCount()).toBe(4);
        const again = await app.load(first.plugin);
        expect(vi.getTimerCount()).toBe(4);
        const second = await app.load();
        expect(vi.getTimerCount()).toBe(4);
        expect(app.events.listenerCount('beforeStop')).toBe(1);
        vi.advanceTimersByTime(LEAD_ROUND);
        await settle();
        expect(second.queries).toHaveBeenCalled();
        expect(first.queries).not.toHaveBeenCalled();
        expect(again.queries).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
      expect(vi.getTimerCount()).toBe(0);
    });

    it('stop with the application and return when it starts again', async () => {
      const app = host();
      try {
        const { queries } = await app.load();
        app.events.emit('beforeStop');
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(LEAD_ROUND);
        await settle();
        expect(queries).not.toHaveBeenCalled();
        app.events.emit('afterStart');
        app.events.emit('afterStart');
        expect(vi.getTimerCount()).toBe(4);
      } finally {
        await app.close();
      }
    });

    it('stop on disable, even through an instance that never loaded, and leave other applications alone', async () => {
      const [app, other] = [host(), host('branch')];
      try {
        const { plugin } = await app.load();
        await other.load();
        expect(vi.getTimerCount()).toBe(8);
        const fresh = new CrmServer();
        fresh.app = plugin.app;
        await fresh.afterDisable();
        expect(vi.getTimerCount()).toBe(4);
        app.events.emit('afterStart');
        expect(vi.getTimerCount()).toBe(4);
      } finally {
        await app.close();
        await other.close();
      }
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
