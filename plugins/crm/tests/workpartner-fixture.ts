import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { createUnionResolver } from '../src/server/account-people';
import { canonicalRequest, createHmacProvider, createNonceStore, sign } from '../src/server/workpartner-auth';
import { CALL_PATH, createPartnerBridge, TOOLS_PATH, type BridgeContext } from '../src/server/workpartner-http';
import { createPartnerService, type PartnerSubject } from '../src/server/workpartner-service';
import { dealFixture, type Row } from './deal-fixture';

export const SYNTHETIC_KEY = '0f'.repeat(32);
export const CLIENT = 'synthetic-client';
export const union = (id: number) => ['on', 'member-' + id].join('_');

export interface Signed {
  method?: string;
  path?: string;
  query?: string;
  body?: string;
  user?: number;
  nonce?: string;
  at?: Date;
  headers?: Record<string, string | undefined>;
}

export async function partnerFixture() {
  const f = await dealFixture();
  await f.pg.exec('CREATE TABLE sw_user_channel_identities (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, channel TEXT NOT NULL, ' +
    'external_id_type TEXT NOT NULL, external_id TEXT NOT NULL)');
  const env: Record<string, string | undefined> = {};
  const now = () => f.state.clock;
  const service = createPartnerService(f.db, f.read, { now });
  const nonces = createNonceStore(f.db);
  const unionOf = async (id: string) => union(Number(id));
  const bridge = createPartnerBridge(service, createHmacProvider(nonces, { env: () => env, now }), createUnionResolver(f.db, unionOf));

  return {
    ...f, env, service, nonces, bridge,
    as: (id: number, extra: Partial<PartnerSubject> = {}): PartnerSubject => ({ userId: String(id), clientId: 'mcp', ...extra }),

    async start() {
      await f.reset();
      // The schema bootstrap, which some tests repeat, files the roles.
      f.state.tables.roles = [];
      await f.pg.exec('TRUNCATE crm_wp_hmac_nonces, crm_wp_followup_drafts, sw_user_channel_identities, crm_pool_records');
      for (let id = 1; id <= 11; id++) {
        await f.pg.query('INSERT INTO sw_user_channel_identities VALUES ($1, $1, $2, $3, $4)', [String(id), 'feishu', 'union_id', union(id)]);
      }
      Object.assign(env, { CBS_WP_CRM_HMAC_SECRET: SYNTHETIC_KEY, CBS_WP_CRM_HMAC_CLIENT_ID: CLIENT, CBS_WP_CRM_HMAC_MAX_SKEW_SECONDS: undefined });
    },

    async send({ method = 'GET', path = TOOLS_PATH, query = '', body = '', user = 4, nonce = randomUUID(), at = f.state.clock, headers = {} }: Signed = {}) {
      const timestamp = String(Math.floor(at.getTime() / 1_000));
      const canonical = canonicalRequest({ method, path, query, body: Buffer.from(body) }, { clientId: CLIENT, timestamp, nonce, unionId: union(user) });
      const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), {
        url: path + (query ? '?' + query : ''),
        headers: {
          'x-partner-client-id': CLIENT, 'x-partner-timestamp': timestamp, 'x-partner-nonce': nonce, 'x-user-union-id': union(user),
          'x-partner-signature': 'v1=' + sign(SYNTHETIC_KEY, canonical), ...headers,
        },
      });
      const ctx = { path, method, req, status: 404, body: undefined, set() {} } as unknown as BridgeContext;
      let passed = false;
      await bridge(ctx, async () => { passed = true; });
      return { status: ctx.status, body: ctx.body as Row & { error?: { code: string }; result?: Row }, passed };
    },

    call(tool: string, args: unknown, extra: Signed = {}) {
      return this.send({ method: 'POST', path: CALL_PATH, body: JSON.stringify({ tool, arguments: args }), ...extra });
    },

    log: () => f.rows("SELECT * FROM sw_governance_audit_logs WHERE action LIKE 'crm.workpartner.%' ORDER BY id"),
    follow: async (accountId: string) => (await f.rows('SELECT last_follow_at FROM crm_accounts WHERE id = ' + accountId))[0].last_follow_at as Date | null,
  };
}

export type PartnerFixture = Awaited<ReturnType<typeof partnerFixture>>;
