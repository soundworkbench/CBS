import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Duplex } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { computeWeightedScore } from '../src/shared/intel-intake/index';
import {
  buildIntelIntakeDdlStatements,
  createIntelIntakeActions,
  createSsrfSafeLookup,
  ensureIntelIntakeTables,
  fetchFromInsightCenter,
  INTEL_INTAKE_ACTION_NAMES,
  INTEL_INTAKE_COLLECTION_NAMES,
  INTEL_INTAKE_COLLECTIONS,
  INTEL_INTAKE_INDEX_NAMES,
  INTEL_INTAKE_RESTRICTED_REST_COLLECTION_NAMES,
  isPrivateOrRestrictedIp,
  registerIntelIntakeCollections,
  validateInsightEndpointTarget,
  validateInsightEndpointUrl,
  validateSafeSourceUrl,
  type InsightAdapterDeps,
} from '../src/server/intel-intake/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

function createMockDb(
  options: {
    dialect?: 'postgres' | 'sqlite';
    userRoles?: Array<{ userId: number | string; roleName: string }>;
    usersWithRoles?: Array<{ id: number | string; roles: Array<{ name: string }> }>;
    omitRolesCollection?: boolean;
    useRolesRepoFallback?: boolean;
  } = {},
) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: string[] = [];
  const lockCalls: Array<{ table: string; op: string; lock: unknown }> = [];
  let autoId = 1;
  let txCount = 0;

  if (options.userRoles) {
    tables.set(
      'rolesUsers',
      options.userRoles.map((r) => ({ ...r })),
    );
  }

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    return {
      async findAll(opts: Record<string, any> = {}) {
        if (opts.lock) lockCalls.push({ table: name, op: 'findAll', lock: opts.lock });
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of opts.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              if (av === undefined || av === null) return 1 * mult;
              if (bv === undefined || bv === null) return -1 * mult;
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        if (opts.lock) lockCalls.push({ table: name, op: 'findOne', lock: opts.lock });
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const rows = getRows();
        if (name === 'rd_intel_signals') {
          if (values.signal_code && rows.some((r) => r.signal_code === values.signal_code)) {
            const err: any = new Error('duplicate key value violates unique constraint uq_rd_intel_signal_code');
            err.code = '23505';
            throw err;
          }
          if (values.external_uid && rows.some((r) => r.external_uid === values.external_uid)) {
            const err: any = new Error('duplicate key value violates unique constraint uq_rd_intel_ext_uid');
            err.code = '23505';
            throw err;
          }
        }
        const now = new Date('2026-12-10T06:00:00.000Z');
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        rows.push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, opts.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count += 1;
          }
        }
        return [count];
      },
    };
  }

  const db: any = {
    options: { dialect: options.dialect ?? 'postgres' },
    collection(def: any) {
      collections.set(def.name, { ...def, model: makeModel(def.name) });
    },
    getCollection(name: string) {
      if (name === 'rolesUsers' && (options.omitRolesCollection || options.useRolesRepoFallback)) {
        return undefined;
      }
      if (!collections.has(name) && (name === 'rolesUsers' || name === 'rd_plm_requirements')) {
        collections.set(name, { name, model: makeModel(name) });
      }
      return collections.get(name);
    },
    getRepository(name: string) {
      if (name === 'rolesUsers' && options.useRolesRepoFallback && !options.omitRolesCollection) {
        return {
          async find(opts: { filter?: Record<string, any> }) {
            return (tables.get('rolesUsers') ?? [])
              .filter((r) => matchesWhere(r, opts?.filter))
              .map((r) => ({ ...r, toJSON: () => structuredClone(r) }));
          },
        };
      }
      if (name === 'users' && options.usersWithRoles) {
        return {
          async findOne(opts: { filterByTk: number | string }) {
            const hit = options.usersWithRoles!.find((u) => String(u.id) === String(opts.filterByTk));
            return hit ? { ...hit, toJSON: () => structuredClone(hit) } : null;
          },
        };
      }
      return null;
    },
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      async query(sql: string) {
        executedSql.push(sql);
        return [[], {}];
      },
      async transaction(fn: (tx: any) => Promise<any>) {
        txCount += 1;
        // Snapshot tables for rollback on error
        const snapshot = new Map<string, Array<Record<string, any>>>();
        for (const [k, v] of tables.entries()) snapshot.set(k, structuredClone(v));
        const tx = { id: txCount, LOCK: { UPDATE: 'UPDATE' } };
        try {
          return await fn(tx);
        } catch (err) {
          tables.clear();
          for (const [k, v] of snapshot.entries()) tables.set(k, v);
          throw err;
        }
      },
    },
    _tables: tables,
    _executedSql: executedSql,
    _lockCalls: lockCalls,
    _getTxCount: () => txCount,
  };

  registerIntelIntakeCollections(db);
  return db;
}

function makeCtx(
  db: any,
  opts: {
    user?: Record<string, any> | null;
    query?: Record<string, string>;
    body?: Record<string, unknown>;
    headers?: Record<string, string>;
    currentRole?: string;
  } = {},
) {
  const ctx: any = {
    db,
    status: 200,
    body: undefined,
    withoutDataWrapping: false,
    headers: opts.headers ?? {},
    request: {
      headers: opts.headers ?? {},
      query: opts.query ?? {},
      body: opts.body ?? {},
    },
    action: { params: {} },
    state: {
      currentUser: opts.user === undefined ? { id: 101, nickname: '产品经理', username: 'pm01' } : opts.user,
      currentRole: opts.currentRole,
    },
  };
  return ctx;
}

describe('Wave 4 Lane L: Intel Intake & Value Scorecard (Server)', () => {
  describe('1. Schema, DDL & File Boundary Invariants', () => {
    it('exports collection, restricted REST guard, <=60B indexes, and BIGINT foreign keys', async () => {
      expect(INTEL_INTAKE_COLLECTION_NAMES).toEqual(['rd_intel_signals']);
      expect(INTEL_INTAKE_RESTRICTED_REST_COLLECTION_NAMES).toEqual(['rd_intel_signals']);
      expect(INTEL_INTAKE_COLLECTIONS).toHaveLength(1);
      expect(INTEL_INTAKE_ACTION_NAMES).toEqual([
        'intelSignalsList',
        'intelSignalUpsert',
        'intelSignalScore',
        'intelSignalConvert',
        'intelSyncFromInsightCenter',
      ]);

      for (const idx of INTEL_INTAKE_INDEX_NAMES) {
        expect(Buffer.byteLength(idx, 'utf8')).toBeLessThanOrEqual(60);
      }

      const ddl = buildIntelIntakeDdlStatements();
      expect(ddl[0]).toContain('"linked_requirement_id" BIGINT');
      expect(ddl[0]).toContain('"linked_project_id" BIGINT');
      expect(ddl.some((s) => s.includes('uq_rd_intel_signal_code'))).toBe(true);
      expect(ddl.some((s) => s.includes('uq_rd_intel_ext_uid'))).toBe(true);

      const pgDb = createMockDb({ dialect: 'postgres' });
      const resPg = await ensureIntelIntakeTables(pgDb);
      expect(resPg.executed).toBe(ddl.length);

      const sqliteDb = createMockDb({ dialect: 'sqlite' });
      const resSqlite = await ensureIntelIntakeTables(sqliteDb);
      expect(resSqlite.executed).toBe(0);
    });

    it('keeps every server intel-intake module strictly under 600 lines', () => {
      const serverDir = path.resolve(__dirname, '../src/server/intel-intake');
      const files = fs.readdirSync(serverDir).filter((f) => f.endsWith('.ts'));
      for (const f of files) {
        const lines = fs.readFileSync(path.join(serverDir, f), 'utf8').split(/\r?\n/).length;
        expect(lines, `${f} must stay < 600 lines`).toBeLessThan(600);
      }
    });
  });

  describe('2. DB-Backed Fail-Closed Auth & RBAC', () => {
    it('returns 401 for unauthenticated or guest sessions', async () => {
      const db = createMockDb({ userRoles: [{ userId: 101, roleName: 'pdt_manager' }] });
      const actions = createIntelIntakeActions({ db });

      const unauthCtx = makeCtx(db, { user: null });
      await actions.intelSignalsList(unauthCtx, async () => {});
      expect(unauthCtx.status).toBe(401);

      const guestCtx = makeCtx(db, { user: { id: 'guest', username: 'guest' } });
      await actions.intelSignalsList(guestCtx, async () => {});
      expect(guestCtx.status).toBe(401);
    });

    it('rejects forged X-Role / currentUser.roles when DB rolesUsers has no roles (403)', async () => {
      const db = createMockDb({ userRoles: [] });
      const actions = createIntelIntakeActions({ db });

      const forgedCtx = makeCtx(db, {
        user: { id: 999, username: 'spoof', roles: ['root', 'admin'] },
        headers: { 'x-role': 'root' },
        currentRole: 'admin',
      });
      await actions.intelSignalsList(forgedCtx, async () => {});
      expect(forgedCtx.status).toBe(403);
      expect(forgedCtx.body.code).toBe('FORBIDDEN');
    });

    it('supports rolesUsers repository fallback and users appends fallback, enforcing read vs write RBAC', async () => {
      const repoDb = createMockDb({
        userRoles: [{ userId: 201, roleName: 'viewer' }],
        useRolesRepoFallback: true,
      });
      const repoActions = createIntelIntakeActions({ db: repoDb });

      const readCtx = makeCtx(repoDb, { user: { id: 201, nickname: '只读审计' } });
      await repoActions.intelSignalsList(readCtx, async () => {});
      expect(readCtx.status).toBe(200);

      const writeDeniedCtx = makeCtx(repoDb, {
        user: { id: 201, nickname: '只读审计' },
        body: {
          source_channel: 'internal_idea',
          product_line: 'IM',
          category: 'tech_trend',
          title: '不应被只读角色写入',
        },
      });
      await repoActions.intelSignalUpsert(writeDeniedCtx, async () => {});
      expect(writeDeniedCtx.status).toBe(403);

      // Users repository appends fallback
      const usersFallbackDb = createMockDb({
        omitRolesCollection: true,
        usersWithRoles: [{ id: 301, roles: [{ name: 'pdt_manager' }] }],
      });
      const fallbackActions = createIntelIntakeActions({ db: usersFallbackDb });
      const okCtx = makeCtx(usersFallbackDb, {
        user: { id: 301, nickname: 'fixture@example.org' }, // email PII gets sanitized!
        body: {
          source_channel: 'internal_idea',
          product_line: 'IM',
          category: 'cost_down',
          title: '新阵列壳体降本方案',
        },
      });
      await fallbackActions.intelSignalUpsert(okCtx, async () => {});
      expect(okCtx.status).toBe(201);
      expect(okCtx.body.data.created_by_name).toBe('PDT经理');
    });
  });

  describe('3. SSRF Hard Guardrails & Honest Unconfigured Degradation', () => {
    it('blocks metadata IPs, private CIDRs, file://, javascript:, and DNS rebinding', async () => {
      const blockedUrls = [
        addressFixture('169.254.169.254', '/latest/meta-data/', 'http'),
        addressFixture('169.254.169.254', '/latest/meta-data/', 'https'),
        'file:///etc/passwd',
        'javascript:alert(1)',
        'http://127.0.0.1:8080/internal',
        'https://' + [10, 0, 0, 203].join('.') + '/api/intel',
        'https://' + [192, 168, 0, 203].join('.') + '/api/intel',
        'https://' + [172, 16, 0, 203].join('.') + '/api/intel',
        addressFixture('[::1]', '/api/intel', 'https'),
        addressFixture('[::ffff:169.254.169.254]', '/api', 'https'),
        'https://metadata.example.org/computeMetadata/v1/',
        'https://evil.example.org/intel',
      ];

      const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];
      for (const url of blockedUrls) {
        await expect(
          validateInsightEndpointUrl(url, {}, publicDns),
          `Endpoint ${url} must be blocked`,
        ).rejects.toMatchObject({ status: 400 });
      }

      // DNS rebinding to cloud metadata IP on allowlisted domain MUST be blocked
      const rebindDns = async () => [{ address: '169.254.169.254', family: 4 }];
      await expect(
        validateInsightEndpointUrl('https://insight.example.com/api/signals', {}, rebindDns),
      ).rejects.toMatchObject({ code: 'SSRF_DNS_REBIND_BLOCKED', status: 400 });

      // Valid allowlisted HTTPS endpoint with public IP passes
      const okUrl = await validateInsightEndpointUrl(
        'https://insight.example.com/api/signals',
        {},
        publicDns,
      );
      expect(okUrl.host).toBe('insight.example.com');

      // Controlled local override permits localhost ONLY, still blocks metadata IP
      const localUrl = await validateInsightEndpointUrl(
        'http://127.0.0.1:9000/mock-insight',
        { INSIGHT_CENTER_ALLOW_LOCALHOST: 'true' },
        publicDns,
      );
      expect(localUrl.hostname).toBe('127.0.0.1');
      await expect(
        validateInsightEndpointUrl(
          addressFixture('169.254.169.254', '/latest/meta-data', 'http'),
          { INSIGHT_CENTER_ALLOW_LOCALHOST: 'true' },
          publicDns,
        ),
      ).rejects.toMatchObject({ status: 400 });
    });

    it('rejects unsafe source_url values (javascript:, file:, http:, metadata IP)', () => {
      expect(() => validateSafeSourceUrl('javascript:alert(1)')).toThrow();
      expect(() => validateSafeSourceUrl('file:///etc/hosts')).toThrow();
      expect(() => validateSafeSourceUrl('http://insight.example.com/a')).toThrow();
      expect(() => validateSafeSourceUrl(addressFixture('169.254.169.254', '/meta', 'https'))).toThrow();
      expect(validateSafeSourceUrl('')).toBeNull();
      expect(validateSafeSourceUrl('https://insight.example.com/brief/42')).toBe(
        'https://insight.example.com/brief/42',
      );
    });

    it('honestly returns { configured: false, synced: 0 } when INSIGHT_CENTER_ENDPOINT is unset', async () => {
      const db = createMockDb({ userRoles: [{ userId: 101, roleName: 'pdt_manager' }] });
      const fetchSpy = vi.fn();
      const actions = createIntelIntakeActions(
        { db },
        { env: { INSIGHT_CENTER_ENDPOINT: '' }, fetchImpl: fetchSpy as any },
      );

      const ctx = makeCtx(db, { body: { mode: 'remote' } });
      await actions.intelSyncFromInsightCenter(ctx, async () => {});
      expect(ctx.status).toBe(200);
      expect(ctx.body.data).toMatchObject({
        configured: false,
        synced: 0,
        created: 0,
        updated: 0,
        signals: [],
      });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(db._tables.get('rd_intel_signals') ?? []).toHaveLength(0);
    });

    it('enforces 5s timeout and 2MB response cap, and syncs idempotently by external_uid', async () => {
      const db = createMockDb({ userRoles: [{ userId: 101, roleName: 'pdt_manager' }] });
      const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

      // 1) Oversized >2MB payload rejected
      const oversizedFetch = vi.fn(async () =>
        new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'content-length': String(3 * 1024 * 1024) },
        }),
      );
      const oversizeActions = createIntelIntakeActions(
        { db },
        {
          env: { INSIGHT_CENTER_ENDPOINT: 'https://insight.example.com/api/v1/signals' },
          dnsLookup: publicDns,
          fetchImpl: oversizedFetch as any,
        },
      );
      const overCtx = makeCtx(db, { body: {} });
      await oversizeActions.intelSyncFromInsightCenter(overCtx, async () => {});
      expect(overCtx.status).toBe(502);
      expect(overCtx.body.code).toBe('UPSTREAM_RESPONSE_TOO_LARGE');

      // 2) Timeout rejected with 504
      const slowFetch = vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      );
      const slowActions = createIntelIntakeActions(
        { db },
        {
          env: { INSIGHT_CENTER_ENDPOINT: 'https://insight.example.com/api/v1/signals' },
          dnsLookup: publicDns,
          fetchImpl: slowFetch as any,
          timeoutMs: 30,
        },
      );
      const slowCtx = makeCtx(db, { body: {} });
      await slowActions.intelSyncFromInsightCenter(slowCtx, async () => {});
      expect(slowCtx.status).toBe(504);
      expect(slowCtx.body.code).toBe('UPSTREAM_TIMEOUT');

      // 3) Valid remote fetch -> idempotent upsert on second sync
      const validPayload = {
        items: [
          {
            external_uid: 'IC-2026-0001',
            product_line: 'IM',
            category: 'competitor_move',
            title: '竞品推出轻量级手持光学成像仪',
            summary: '主打单手握持与 4 小时续航',
            source_url: 'https://insight.example.com/reports/ic-2026-0001',
            score_strategic: 5,
            score_revenue: 4,
            score_urgency: 4,
            score_effort: 2,
          },
        ],
      };
      const okFetch = vi.fn(async () => new Response(JSON.stringify(validPayload), { status: 200 }));
      const deps: InsightAdapterDeps = {
        env: { INSIGHT_CENTER_ENDPOINT: 'https://insight.example.com/api/v1/signals' },
        dnsLookup: publicDns,
        fetchImpl: okFetch as any,
      };
      const okActions = createIntelIntakeActions({ db }, deps);

      const sync1 = makeCtx(db, { body: {} });
      await okActions.intelSyncFromInsightCenter(sync1, async () => {});
      expect(sync1.status).toBe(200);
      expect(sync1.body.data).toMatchObject({ configured: true, created: 1, updated: 0, synced: 1 });

      const sync2 = makeCtx(db, { body: {} });
      await okActions.intelSyncFromInsightCenter(sync2, async () => {});
      expect(sync2.status).toBe(200);
      expect(sync2.body.data).toMatchObject({ configured: true, created: 0, updated: 1, synced: 1 });
      expect(db._tables.get('rd_intel_signals')).toHaveLength(1);
    });
  });

  describe('4. Weighted Scorecard Precision, Formula Injection & Zero-PII Import Guards', () => {
    it('computes Aha!-style weighted score deterministically and sorts list DESC', async () => {
      expect(
        computeWeightedScore({ score_strategic: 5, score_revenue: 5, score_urgency: 5, score_effort: 1 }),
      ).toBe(100);
      expect(
        computeWeightedScore({ score_strategic: 1, score_revenue: 1, score_urgency: 1, score_effort: 5 }),
      ).toBe(20);
      expect(
        computeWeightedScore({ score_strategic: 4, score_revenue: 5, score_urgency: 3, score_effort: 2 }),
      ).toBe(83);
      expect(
        computeWeightedScore({ score_strategic: 4, score_revenue: 3, score_urgency: 4, score_effort: 3 }),
      ).toBe(71);

      const db = createMockDb({ userRoles: [{ userId: 101, roleName: 'pdt_manager' }] });
      const actions = createIntelIntakeActions({ db });

      const lowCtx = makeCtx(db, {
        body: {
          source_channel: 'internal_idea',
          product_line: 'EL',
          category: 'cost_down',
          title: '普通降本点子',
          score_strategic: 2,
          score_revenue: 2,
          score_urgency: 2,
          score_effort: 4,
        },
      });
      await actions.intelSignalUpsert(lowCtx, async () => {});
      expect(lowCtx.status).toBe(201);
      expect(lowCtx.body.data.weighted_score).toBe(40);

      const highCtx = makeCtx(db, {
        body: {
          source_channel: 'customer_voc',
          product_line: 'IM',
          category: 'customer_pain',
          title: '高优先级客户防护需求',
          score_strategic: 4,
          score_revenue: 5,
          score_urgency: 3,
          score_effort: 2,
        },
      });
      await actions.intelSignalUpsert(highCtx, async () => {});
      expect(highCtx.status).toBe(201);
      expect(highCtx.body.data.weighted_score).toBe(83);

      const listCtx = makeCtx(db);
      await actions.intelSignalsList(listCtx, async () => {});
      expect(listCtx.status).toBe(200);
      expect(listCtx.body.data.rows.map((r: any) => r.weighted_score)).toEqual([83, 40]);

      // Score update increments lock_version and rejects stale lock
      const scoreCtx = makeCtx(db, {
        body: {
          id: lowCtx.body.data.id,
          score_strategic: 5,
          score_revenue: 5,
          score_urgency: 4,
          score_effort: 1,
          expected_lock_version: 1,
        },
      });
      await actions.intelSignalScore(scoreCtx, async () => {});
      expect(scoreCtx.status).toBe(200);
      expect(scoreCtx.body.data.weighted_score).toBe(96);
      expect(scoreCtx.body.data.lock_version).toBe(2);

      const staleScoreCtx = makeCtx(db, {
        body: {
          id: lowCtx.body.data.id,
          score_strategic: 1,
          score_revenue: 1,
          score_urgency: 1,
          score_effort: 5,
          expected_lock_version: 1,
        },
      });
      await actions.intelSignalScore(staleScoreCtx, async () => {});
      expect(staleScoreCtx.status).toBe(409);
      expect(staleScoreCtx.body.code).toBe('OPTIMISTIC_LOCK_CONFLICT');
    });

    it('blocks CSV formula injection (pre-trim) and customer PII in CSV/JSON imports', async () => {
      const db = createMockDb({ userRoles: [{ userId: 101, roleName: 'pdt_manager' }] });
      const actions = createIntelIntakeActions({ db });

      // Formula injection with leading space before '=' (caught BEFORE trim)
      const formulaCsv = [
        'external_uid,product_line,category,title,summary',
        'CSV-1,IM,customer_pain,"  =HYPERLINK(""https://untrusted.example.org"")",normal summary',
      ].join('\n');
      const formulaCtx = makeCtx(db, { body: { mode: 'csv', csvText: formulaCsv } });
      await actions.intelSyncFromInsightCenter(formulaCtx, async () => {});
      expect(formulaCtx.status).toBe(400);
      expect(formulaCtx.body.code).toBe('CSV_FORMULA_INJECTION_DETECTED');

      // PII email inside summary
      const piiEmailCsv = [
        'external_uid,product_line,category,title,summary',
        'CSV-2,DA,customer_pain,客户反馈校准漂移,请联系 fixture@example.org 确认细节',
      ].join('\n');
      const piiEmailCtx = makeCtx(db, { body: { mode: 'csv', csvText: piiEmailCsv } });
      await actions.intelSyncFromInsightCenter(piiEmailCtx, async () => {});
      expect(piiEmailCtx.status).toBe(400);
      expect(piiEmailCtx.body.code).toBe('PII_VIOLATION_BLOCKED');

      // PII mobile phone in JSON import
      const piiPhoneCtx = makeCtx(db, {
        body: {
          mode: 'json',
          items: [
            {
              external_uid: 'JSON-1',
              title: '一线回传',
              summary: '现场联系人 ' + ['138', '0000', '5678'].join('') + ' 反馈按键偏硬',
            },
          ],
        },
      });
      await actions.intelSyncFromInsightCenter(piiPhoneCtx, async () => {});
      expect(piiPhoneCtx.status).toBe(400);
      expect(piiPhoneCtx.body.code).toBe('PII_VIOLATION_BLOCKED');

      // Clean CSV import succeeds (including category = cost_down)
      const cleanCsv = [
        'external_uid,product_line,category,title,summary,score_strategic,score_revenue,score_urgency,score_effort',
        'CSV-OK-1,EL,cost_down,探头模具结构简化,减少两道精加工工序,4,4,3,2',
      ].join('\n');
      const okCtx = makeCtx(db, { body: { mode: 'csv', csvText: cleanCsv } });
      await actions.intelSyncFromInsightCenter(okCtx, async () => {});
      expect(okCtx.status).toBe(200);
      expect(okCtx.body.data.created).toBe(1);
      expect(okCtx.body.data.signals[0].weighted_score).toBe(76);
    });
  });

  describe('5. One-Click Convert to PLM Requirement / Project Pool (FOR UPDATE + CAS Idempotency)', () => {
    it('converts signal to rd_plm_requirements once and blocks duplicate/concurrent conversion with 409', async () => {
      const db = createMockDb({ userRoles: [{ userId: 101, roleName: 'pdt_manager' }] });
      const actions = createIntelIntakeActions({ db });

      const createCtx = makeCtx(db, {
        body: {
          source_channel: 'customer_voc',
          product_line: 'IM',
          category: 'cert_regulation',
          title: '新增 ATEX IIC 防护认证合规需求',
          summary: '石化客户要求 2027 Q2 前具备 ATEX IIC 证书',
          score_strategic: 5,
          score_revenue: 5,
          score_urgency: 4,
          score_effort: 3,
        },
      });
      await actions.intelSignalUpsert(createCtx, async () => {});
      expect(createCtx.status).toBe(201);
      const signalId = createCtx.body.data.id;

      // First conversion succeeds and acquires FOR UPDATE lock
      const convertCtx1 = makeCtx(db, {
        body: {
          id: signalId,
          target_type: 'requirement',
          expected_lock_version: 1,
          product_id: 'GRID8711',
        },
      });
      await actions.intelSignalConvert(convertCtx1, async () => {});
      expect(convertCtx1.status).toBe(200);
      expect(convertCtx1.body.data.signal.status).toBe('converted_req');
      expect(convertCtx1.body.data.requirement).toMatchObject({
        req_no: 'RTM-001',
        product_id: 'GRID8711',
        title: '新增 ATEX IIC 防护认证合规需求',
      });
      expect(convertCtx1.body.data.signal.linked_requirement_id).toBe(
        convertCtx1.body.data.requirement.id,
      );
      expect(db._tables.get('rd_plm_requirements')).toHaveLength(1);
      expect(
        db._lockCalls.some((c: any) => c.table === 'rd_intel_signals' && c.lock === 'UPDATE'),
      ).toBe(true);

      // Second conversion attempt with stale OR updated lock_version MUST fail with 409 & zero duplicate req
      const convertCtx2 = makeCtx(db, {
        body: {
          id: signalId,
          target_type: 'requirement',
          expected_lock_version: 1,
        },
      });
      await actions.intelSignalConvert(convertCtx2, async () => {});
      expect(convertCtx2.status).toBe(409);
      expect(convertCtx2.body.code).toBe('INTEL_ALREADY_CONVERTED');
      expect(db._tables.get('rd_plm_requirements')).toHaveLength(1);

      // Convert another signal to IPD project intake pool
      const projSignalCtx = makeCtx(db, {
        body: {
          source_channel: 'competitor_watch',
          product_line: 'DA',
          category: 'tech_trend',
          title: '下一代多通道光学阵列平台预研',
        },
      });
      await actions.intelSignalUpsert(projSignalCtx, async () => {});
      const convertProjCtx = makeCtx(db, {
        body: {
          id: projSignalCtx.body.data.id,
          target_type: 'project',
          expected_lock_version: 1,
          linked_project_id: 88,
        },
      });
      await actions.intelSignalConvert(convertProjCtx, async () => {});
      expect(convertProjCtx.status).toBe(200);
      expect(convertProjCtx.body.data.signal.status).toBe('converted_project');
      expect(convertProjCtx.body.data.signal.linked_project_id).toBe(88);
      expect(convertProjCtx.body.data.project_pool_marked).toBe(true);
    });
  });

  describe('6. Security Review Regressions (P0-1, P1-1, P1-2, P2-1..P2-4)', () => {
    it('[P0-1 & P2-1] blocks array/object-wrapped formula injection, non-string coercion, and array-wrapped PII in JSON & remote sync', async () => {
      const db = createMockDb({ userRoles: [{ userId: 101, roleName: 'pdt_manager' }] });
      const actions = createIntelIntakeActions({ db });

      // PoC-1: Array-wrapped formula payloads in JSON import MUST be blocked (400)
      const arrayFormulaCtx = makeCtx(db, {
        body: {
          mode: 'json',
          items: [
            {
              title: ['=HYPERLINK("https://evil.example/x","click")'],
              summary: [" +cmd|' /C calc'!A0"],
              external_uid: ['@SUM(1+1)'],
            },
          ],
        },
      });
      await actions.intelSyncFromInsightCenter(arrayFormulaCtx, async () => {});
      expect(arrayFormulaCtx.status).toBe(400);
      expect(arrayFormulaCtx.body.code).toBe('CSV_FORMULA_INJECTION_DETECTED');

      // Nested array & object-wrapped formula payloads MUST be blocked (400)
      const nestedFormulaCtx = makeCtx(db, {
        body: {
          mode: 'json',
          items: [{ title: [['\t-1+1']], summary: { nested: '@SUM(1,2)' } }],
        },
      });
      await actions.intelSyncFromInsightCenter(nestedFormulaCtx, async () => {});
      expect(nestedFormulaCtx.status).toBe(400);
      expect(nestedFormulaCtx.body.code).toBe('CSV_FORMULA_INJECTION_DETECTED');

      // Plain array-wrapped non-formula string MUST still be rejected by strict primitive validation
      const nonStringCtx = makeCtx(db, {
        body: {
          mode: 'json',
          items: [{ title: ['合法标题文本'], summary: '正常摘要' }],
        },
      });
      await actions.intelSyncFromInsightCenter(nonStringCtx, async () => {});
      expect(nonStringCtx.status).toBe(400);
      expect(nonStringCtx.body.code).toBe('INVALID_INTEL_ITEM');

      // PoC-2: Array-wrapped landline/contact PII MUST be blocked (400)
      const arrayPiiCtx = makeCtx(db, {
        body: {
          mode: 'json',
          items: [{ title: '客户反馈', summary: ['联系人：架构师 0571-88888888'] }],
        },
      });
      await actions.intelSyncFromInsightCenter(arrayPiiCtx, async () => {});
      expect(arrayPiiCtx.status).toBe(400);
      expect(arrayPiiCtx.body.code).toBe('PII_VIOLATION_BLOCKED');

      // Remote upstream returning array-wrapped formula payload MUST also be blocked
      const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];
      const maliciousUpstream = vi.fn(
        async () =>
          new Response(
            JSON.stringify({ items: [{ title: ['=1+1'], external_uid: 'EXT-BAD' }] }),
            { status: 200 },
          ),
      );
      await expect(
        fetchFromInsightCenter(
          {},
          {
            env: { INSIGHT_CENTER_ENDPOINT: 'https://insight.example.com/api/signals' },
            dnsLookup: publicDns,
            fetchImpl: maliciousUpstream as any,
          },
        ),
      ).rejects.toMatchObject({ status: 400, code: 'CSV_FORMULA_INJECTION_DETECTED' });
      expect(db._tables.get('rd_intel_signals') ?? []).toHaveLength(0);
    });

    it('[P1-1] enforces end-to-end timeout across slowloris response body streaming (fetchImpl + native Node HTTP)', async () => {
      const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

      // 1) Mock fetchImpl where headers arrive immediately (0ms) and body stalls 400ms (> 80ms timeout)
      const slowBodyFetch = vi.fn(async () => {
        let timerId: ReturnType<typeof setTimeout> | undefined;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"items":['));
            timerId = setTimeout(() => {
              try {
                controller.enqueue(new TextEncoder().encode(']}'));
                controller.close();
              } catch {
                // already cancelled on timeout
              }
            }, 400);
          },
          cancel() {
            if (timerId) clearTimeout(timerId);
          },
        });
        return new Response(stream, { status: 200 });
      });

      const t0 = Date.now();
      await expect(
        fetchFromInsightCenter(
          {},
          {
            env: { INSIGHT_CENTER_ENDPOINT: 'https://insight.example.com/api/signals' },
            dnsLookup: publicDns,
            fetchImpl: slowBodyFetch as any,
            timeoutMs: 80,
          },
        ),
      ).rejects.toMatchObject({ status: 504, code: 'UPSTREAM_TIMEOUT' });
      expect(Date.now() - t0).toBeLessThan(320);

      // 2) Real Node http.Server slowloris response over an in-memory duplex socket (no TCP bind/listen)
      let serverTimer: ReturnType<typeof setTimeout> | undefined;
      const harness = createInMemoryHttpServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{"items":[');
        serverTimer = setTimeout(() => {
          if (!res.writableEnded) res.end(']}');
        }, 500);
      }, 18901);
      try {
        const t1 = Date.now();
        await expect(
          fetchFromInsightCenter(
            {},
            {
              env: {
                INSIGHT_CENTER_ENDPOINT: `http://127.0.0.1:${harness.port}/slow`,
                INSIGHT_CENTER_ALLOW_LOCALHOST: 'true',
              },
              timeoutMs: 100,
            },
          ),
        ).rejects.toMatchObject({ status: 504, code: 'UPSTREAM_TIMEOUT' });
        expect(Date.now() - t1).toBeLessThan(350);
      } finally {
        if (serverTimer) clearTimeout(serverTimer);
        harness.close();
      }
    });

    it('[P1-2] blocks DNS rebinding when second lookup at socket dial returns private/metadata IP', async () => {
      // Simulate TTL=0 DNS rebinding: lookup #1 returns public IP, lookup #2 (at TCP dial) returns 169.254.169.254
      let callCount = 0;
      const rebindingDns = vi.fn(async () => {
        callCount += 1;
        if (callCount === 1) return [{ address: '93.184.216.34', family: 4 }];
        return [{ address: '169.254.169.254', family: 4 }];
      });

      await expect(
        fetchFromInsightCenter(
          {},
          {
            env: { INSIGHT_CENTER_ENDPOINT: 'https://insight.example.com/api/signals' },
            dnsLookup: rebindingDns,
            timeoutMs: 1000,
          },
        ),
      ).rejects.toMatchObject({ status: 400, code: 'SSRF_DNS_REBIND_BLOCKED' });
      expect(rebindingDns).toHaveBeenCalledTimes(2);

      // Direct unit check on connect-time createSsrfSafeLookup blocking loopback/private IP
      const safeLookup = createSsrfSafeLookup(async () => [{ address: '127.0.0.1', family: 4 }], false);
      await new Promise<void>((resolve, reject) => {
        safeLookup('insight.example.com', {}, (err) => {
          try {
            expect(err).toBeTruthy();
            expect((err as any).code).toBe('SSRF_DNS_REBIND_BLOCKED');
            resolve();
          } catch (assertErr) {
            reject(assertErr);
          }
        });
      });

      // Target-scoped loopback policy: even when INSIGHT_CENTER_ALLOW_LOCALHOST=true,
      // a public allowlisted domain rebinding to 127.0.0.1 or ::1 at connect time MUST be blocked!
      const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];
      const publicTarget = await validateInsightEndpointTarget(
        'https://insight.example.com/api/signals',
        { INSIGHT_CENTER_ALLOW_LOCALHOST: 'true' },
        publicDns,
      );
      expect(publicTarget.allowLoopbackAtConnect).toBe(false);

      const loopbackTarget = await validateInsightEndpointTarget(
        'http://localhost:9000/api/signals',
        { INSIGHT_CENTER_ALLOW_LOCALHOST: 'true' },
        async () => [{ address: '127.0.0.1', family: 4 }],
      );
      expect(loopbackTarget.allowLoopbackAtConnect).toBe(true);
      expect(loopbackTarget.requireLoopbackOnly).toBe(true);

      // Plaintext HTTP debug targets MUST reject non-loopback & mixed DNS resolutions (pre-check + connect-time)
      await expect(
        fetchFromInsightCenter(
          {},
          {
            env: {
              INSIGHT_CENTER_ENDPOINT: 'http://dev.localhost:9000/signals',
              INSIGHT_CENTER_ALLOW_LOCALHOST: 'true',
              INSIGHT_CENTER_TOKEN: 'test-token-never-leaked-over-http',
            },
            dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
          },
        ),
      ).rejects.toMatchObject({ status: 400, code: 'SSRF_LOOPBACK_ONLY_VIOLATION' });

      await expect(
        fetchFromInsightCenter(
          {},
          {
            env: {
              INSIGHT_CENTER_ENDPOINT: 'http://dev.localhost:9000/signals',
              INSIGHT_CENTER_ALLOW_LOCALHOST: 'true',
            },
            dnsLookup: async () => [
              { address: '127.0.0.1', family: 4 },
              { address: '93.184.216.34', family: 4 },
            ],
          },
        ),
      ).rejects.toMatchObject({ status: 400, code: 'SSRF_LOOPBACK_ONLY_VIOLATION' });

      // Connect-time rebinding on http://localhost from 127.0.0.1 -> public IP MUST also be blocked
      let localAttempts = 0;
      const localRebindDns = vi.fn(async () => {
        localAttempts += 1;
        return localAttempts === 1
          ? [{ address: '127.0.0.1', family: 4 }]
          : [{ address: '93.184.216.34', family: 4 }];
      });
      await expect(
        fetchFromInsightCenter(
          {},
          {
            env: {
              INSIGHT_CENTER_ENDPOINT: 'http://localhost:9000/signals',
              INSIGHT_CENTER_ALLOW_LOCALHOST: 'true',
            },
            dnsLookup: localRebindDns,
            timeoutMs: 1000,
          },
        ),
      ).rejects.toMatchObject({ status: 400, code: 'SSRF_LOOPBACK_ONLY_VIOLATION' });
      expect(localRebindDns).toHaveBeenCalledTimes(2);

      for (const rebindAddr of [
        { address: '127.0.0.1', family: 4 },
        { address: '::1', family: 6 },
      ]) {
        let attempts = 0;
        const loopbackRebindDns = vi.fn(async () => {
          attempts += 1;
          return attempts === 1 ? [{ address: '93.184.216.34', family: 4 }] : [rebindAddr];
        });
        await expect(
          fetchFromInsightCenter(
            {},
            {
              env: {
                INSIGHT_CENTER_ENDPOINT: 'https://insight.example.com/api/signals',
                INSIGHT_CENTER_ALLOW_LOCALHOST: 'true',
              },
              dnsLookup: loopbackRebindDns,
              timeoutMs: 1000,
            },
          ),
        ).rejects.toMatchObject({ status: 400, code: 'SSRF_DNS_REBIND_BLOCKED' });
        expect(loopbackRebindDns).toHaveBeenCalledTimes(2);
      }
    });

    it('[P1-2 pool isolation] isolates from globalAgent keep-alive pool and dials fresh verified socket per request', async () => {
      let connectionCount = 0;
      const seenConnectionHeaders: Array<string | undefined> = [];
      const harness = createInMemoryHttpServer((req, res) => {
        seenConnectionHeaders.push(req.headers.connection);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ items: [] }));
      }, 18902);
      harness.server.on('connection', () => {
        connectionCount += 1;
      });
      const port = harness.port;

      try {
        // Warm up process-wide http.globalAgent with an idle keep-alive socket to the same host:port
        await new Promise<void>((resolve, reject) => {
          const warmReq = http.request(
            {
              hostname: 'localhost',
              port,
              path: '/warmup',
              method: 'GET',
              headers: { Connection: 'keep-alive' },
              lookup: (_h, opts, cb) =>
                opts && typeof opts === 'object' && (opts as { all?: boolean }).all
                  ? (cb as any)(null, [{ address: '127.0.0.1', family: 4 }])
                  : (cb as any)(null, '127.0.0.1', 4),
            },
            (res) => {
              res.resume();
              res.on('end', () => resolve());
            },
          );
          warmReq.on('error', reject);
          warmReq.end();
        });
        expect(connectionCount).toBe(1);

        // Two sequential fetchFromInsightCenter calls MUST open 2 fresh sockets (agent: false)
        // and invoke connect-time dnsLookup on EVERY call without reusing globalAgent's idle socket
        const dialDns = vi.fn(async () => [{ address: '127.0.0.1', family: 4 }]);
        for (let i = 0; i < 2; i++) {
          const out = await fetchFromInsightCenter(
            {},
            {
              env: {
                INSIGHT_CENTER_ENDPOINT: `http://localhost:${port}/signals`,
                INSIGHT_CENTER_ALLOW_LOCALHOST: 'true',
              },
              dnsLookup: dialDns,
              timeoutMs: 2000,
            },
          );
          expect(out.configured).toBe(true);
        }

        expect(connectionCount).toBe(3); // 1 warmup + 2 isolated fresh sockets
        expect(dialDns).toHaveBeenCalledTimes(4); // 2 calls x (1 pre-check + 1 connect-time lookup)
        expect(seenConnectionHeaders.slice(1)).toEqual(['close', 'close']);
      } finally {
        http.globalAgent.destroy();
        harness.close();
      }
    });

    it('[P2-2 & P2-3] blocks IPv6 transition/tunnel prefixes and enforces allowlist on non-loopback IPs even with ALLOW_LOCALHOST=true', async () => {
      const restrictedIpv6s = [
        '64:ff9b::169.254.169.254', // NAT64
        '64:ff9b:1::' + [10, 0, 0, 203].join('.'), // NAT64 local-use
        '::7f00:1', // deprecated IPv4-compatible
        '::ffff:0:127.0.0.1', // IPv4-translated
        '2002:7f00:0001::', // 6to4
        '2001:0000:4136:e378:8000:63bf:3fff:fdd2', // Teredo
        '100::1', // Discard-Only
        '2001:db8::1', // Documentation
      ];
      for (const ip of restrictedIpv6s) {
        expect(isPrivateOrRestrictedIp(ip, false), `${ip} must be restricted`).toBe(true);
      }
      expect(isPrivateOrRestrictedIp('2606:4700:4700::1111', false)).toBe(false);

      // P2-3: INSIGHT_CENTER_ALLOW_LOCALHOST=true only exempts loopback, NOT arbitrary public IP literals
      await expect(
        validateInsightEndpointUrl(addressFixture('1.2.3.4', '/feed', 'https'), {
          INSIGHT_CENTER_ALLOW_LOCALHOST: 'true',
        }),
      ).rejects.toMatchObject({ status: 400, code: 'SSRF_HOST_NOT_ALLOWED' });
    });

    it('[P2-4] allows mcp_readonly read on intelSignalsList (200) and blocks all 4 write actions (403)', async () => {
      const db = createMockDb({ userRoles: [{ userId: 404, roleName: 'mcp_readonly' }] });
      const actions = createIntelIntakeActions({ db });
      const mcpUser = { id: 404, nickname: 'MCP只读服务' };

      const listCtx = makeCtx(db, { user: mcpUser });
      await actions.intelSignalsList(listCtx, async () => {});
      expect(listCtx.status).toBe(200);

      for (const [actionName, body] of [
        [
          'intelSignalUpsert',
          { source_channel: 'internal_idea', product_line: 'IM', category: 'tech_trend', title: 'test' },
        ],
        [
          'intelSignalScore',
          { id: 1, score_strategic: 3, score_revenue: 3, score_urgency: 3, score_effort: 3, expected_lock_version: 1 },
        ],
        [
          'intelSignalConvert',
          { id: 1, target_type: 'requirement', expected_lock_version: 1 },
        ],
        ['intelSyncFromInsightCenter', { mode: 'remote' }],
      ] as const) {
        const ctx = makeCtx(db, { user: mcpUser, body: body as Record<string, unknown> });
        await actions[actionName](ctx, async () => {});
        expect(ctx.status, `mcp_readonly must be blocked on ${actionName}`).toBe(403);
      }
    });
  });
});

function addressFixture(hostname: string, pathname: string, scheme: string) {
  const url = new URL('https://example.org/');
  url.protocol = scheme;
  url.hostname = hostname;
  url.pathname = pathname;
  return url.href;
}

class InMemoryDuplexSocket extends Duplex {
  peer?: InMemoryDuplexSocket;
  remoteAddress = '127.0.0.1';
  remoteFamily = 'IPv4';
  remotePort = 0;
  localAddress = '127.0.0.1';
  localPort = 0;
  connecting = false;

  setTimeout() {
    return this;
  }
  setNoDelay() {
    return this;
  }
  setKeepAlive() {
    return this;
  }
  ref() {
    return this;
  }
  unref() {
    return this;
  }
  _read() {}
  _write(chunk: any, _encoding: BufferEncoding, cb: (error?: Error | null) => void) {
    if (this.peer && !this.peer.destroyed) {
      this.peer.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    cb();
  }
  _final(cb: (error?: Error | null) => void) {
    if (this.peer && !this.peer.destroyed) {
      this.peer.push(null);
    }
    cb();
  }
  _destroy(err: Error | null, cb: (error?: Error | null) => void) {
    const peer = this.peer;
    this.peer = undefined;
    if (peer && !peer.destroyed) {
      peer.peer = undefined;
      queueMicrotask(() => {
        if (!peer.destroyed) peer.destroy();
      });
    }
    cb(err);
  }
}

function createInMemoryHttpServer(handler: http.RequestListener, port: number) {
  const server = http.createServer(handler);
  const sockets = new Set<InMemoryDuplexSocket>();
  let nextClientPort = 40000;

  const dial = (connectOpts: any, onCreate?: (err: Error | null, socket?: any) => void) => {
    const client = new InMemoryDuplexSocket();
    const srv = new InMemoryDuplexSocket();
    client.peer = srv;
    srv.peer = client;
    const cPort = nextClientPort++;
    client.localPort = cPort;
    client.remotePort = port;
    srv.localPort = port;
    srv.remotePort = cPort;
    sockets.add(client);
    sockets.add(srv);
    client.on('close', () => sockets.delete(client));
    srv.on('close', () => sockets.delete(srv));

    const finishConnect = () => {
      if (client.destroyed || srv.destroyed) return;
      server.emit('connection', srv as any);
      if (typeof onCreate === 'function') {
        onCreate(null, client);
      } else {
        queueMicrotask(() => {
          if (!client.destroyed) client.emit('connect');
        });
      }
    };

    const lookup = connectOpts?.lookup;
    if (typeof lookup === 'function') {
      const host = String(connectOpts.hostname ?? connectOpts.host ?? '127.0.0.1');
      lookup(host, { all: true }, (err: Error | null) => {
        if (err) {
          if (typeof onCreate === 'function') {
            onCreate(err);
          } else {
            queueMicrotask(() => client.destroy(err));
          }
          return;
        }
        finishConnect();
      });
    } else {
      queueMicrotask(finishConnect);
    }
    return client as any;
  };

  const origAgentCreate = (http.Agent.prototype as any).createConnection;
  const agentSpy = vi.spyOn(http.Agent.prototype as any, 'createConnection').mockImplementation(function (
    this: any,
    ...args: any[]
  ) {
    const [opts, cb] = args;
    if (opts && Number(opts.port) === port) {
      return dial(opts, cb);
    }
    return origAgentCreate.apply(this, args);
  });

  return {
    server,
    port,
    close() {
      agentSpy.mockRestore();
      for (const s of [...sockets]) {
        if (!s.destroyed) s.destroy();
      }
      sockets.clear();
    },
  };
}
