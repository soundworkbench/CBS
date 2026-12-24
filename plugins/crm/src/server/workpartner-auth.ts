import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { LeadError } from './lead-input';
import { createLeadStore } from './lead-store';
import { safeErrorSummary } from './monitor-errors';
import { ensurePartnerKeys } from './schema';

export interface PartnerRequest {
  method: string;
  path: string;
  // As received, without the question mark.
  query: string;
  headers: Record<string, string | string[] | undefined>;
  body: Uint8Array;
}

export interface PartnerIdentity {
  clientId: string;
  unionId: string;
  requestId: string | null;
}

// The bridge only knows this interface, so that an OAuth 2.1 provider can take the place of the signature later.
export interface PartnerAuthProvider {
  readonly scheme: 'hmac' | 'oauth2.1';
  authenticate(request: PartnerRequest): Promise<PartnerIdentity>;
}

type Environment = Record<string, string | undefined>;
const DEFAULT_SKEW_SECONDS = 300;
const MAX_SKEW_SECONDS = 3_600;

// Read for every request. A missing or malformed setting closes the bridge instead of weakening it.
export function readHmacConfig(env: Environment) {
  const secret = env.CBS_WP_CRM_HMAC_SECRET ?? '';
  const clientId = (env.CBS_WP_CRM_HMAC_CLIENT_ID ?? '').trim();
  const skew = (env.CBS_WP_CRM_HMAC_MAX_SKEW_SECONDS ?? '').trim();
  const maxSkewSeconds = skew ? Number(skew) : DEFAULT_SKEW_SECONDS;
  if (!/^[\x21-\x7e]{64}$/.test(secret) || !/^[\x21-\x7e]{1,128}$/.test(clientId) ||
      !Number.isInteger(maxSkewSeconds) || maxSkewSeconds < 1 || maxSkewSeconds > MAX_SKEW_SECONDS) {
    throw new LeadError(503, 'PARTNER_AUTH_UNAVAILABLE');
  }
  return { secret, clientId, maxSkewSeconds };
}

const encode = (value: string) => encodeURIComponent(value)
  .replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export const canonicalQuery = (raw: string) => [...new URLSearchParams(raw)]
  .sort((a, b) => compare(a[0], b[0]) || compare(a[1], b[1]))
  .map(([key, value]) => encode(key) + '=' + encode(value)).join('&');

export const canonicalRequest = ({ method, path, query, body }: Omit<PartnerRequest, 'headers'>,
  { clientId, timestamp, nonce, unionId }: { clientId: string; timestamp: string; nonce: string; unionId: string }) => [
  'v1', method.toUpperCase(), path, canonicalQuery(query), clientId, timestamp, nonce, unionId,
  createHash('sha256').update(body).digest('hex'),
].join('\n');

// The secret counts as text. It looks like hex, but it is never decoded.
export const sign = (secret: string, canonical: string) =>
  createHmac('sha256', Buffer.from(secret, 'utf8')).update(canonical, 'utf8').digest('hex');

const PURGE_INTERVAL_MS = 10 * 60_000;

export function createNonceStore(db: Database) {
  const { run } = createLeadStore(db);
  let timer: ReturnType<typeof setInterval> | undefined;

  const purge = () => run('DELETE FROM crm_wp_hmac_nonces WHERE expires_at < clock_timestamp()');

  return {
    purge,

    // One statement of its own, so a nonce stays used whatever becomes of the request.
    async consume(clientId: string, nonce: string, ttlSeconds: number) {
      await ensurePartnerKeys(db);
      const [row] = await run('INSERT INTO crm_wp_hmac_nonces (client_id, nonce, expires_at) VALUES ($1, $2, ' +
        "clock_timestamp() + $3::integer * interval '1 second') ON CONFLICT (client_id, nonce) DO NOTHING RETURNING nonce",
      [clientId, nonce, ttlSeconds]);
      return !!row;
    },

    start() {
      if (timer) return;
      timer = setInterval(() => {
        void purge().catch(error => console.warn('[crm] nonce cleanup failed:', safeErrorSummary(error)));
      }, PURGE_INTERVAL_MS);
      timer.unref?.();
    },

    stop() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}

export type NonceStore = Pick<ReturnType<typeof createNonceStore>, 'consume'>;

export function createHmacProvider(nonces: NonceStore, { env = () => process.env, now = () => new Date() }: {
  env?: () => Environment; now?: () => Date;
} = {}): PartnerAuthProvider {
  return {
    scheme: 'hmac',
    async authenticate(request) {
      const { secret, clientId, maxSkewSeconds } = readHmacConfig(env());
      const refuse = (code: string) => new LeadError(401, code);
      const header = (name: string) => {
        const value = request.headers[name];
        return typeof value === 'string' ? value.trim() : '';
      };
      const timestamp = header('x-partner-timestamp');
      const nonce = header('x-partner-nonce');
      const unionId = header('x-user-union-id');
      const signature = /^v1=([0-9a-f]{64})$/.exec(header('x-partner-signature'))?.[1];
      if (!signature || header('x-partner-client-id') !== clientId || !/^\d{1,12}$/.test(timestamp) ||
          !/^[A-Za-z0-9_-]{16,128}$/.test(nonce) || !/^[\x21-\x7e]{1,128}$/.test(unionId)) throw refuse('PARTNER_UNAUTHENTICATED');
      if (Math.abs(now().getTime() / 1_000 - Number(timestamp)) > maxSkewSeconds) throw refuse('PARTNER_REQUEST_EXPIRED');
      const expected = sign(secret, canonicalRequest(request, { clientId, timestamp, nonce, unionId }));
      if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature, 'hex'))) throw refuse('PARTNER_SIGNATURE_INVALID');
      if (!await nonces.consume(clientId, nonce, maxSkewSeconds * 2)) throw refuse('PARTNER_REQUEST_REPLAYED');
      const requestId = header('x-request-id');
      return { clientId, unionId, requestId: /^[\x21-\x7e]{1,200}$/.test(requestId) ? requestId : null };
    },
  };
}
