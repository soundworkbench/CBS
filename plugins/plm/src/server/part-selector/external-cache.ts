import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import type { ExternalPart, ExternalPartRef, PartProvider, PartProviderStatus } from '../../shared/part-selector';
import { PartSelectorError, selectRows, type Row } from './db';
import { catalogDescription, catalogEnum, catalogId, catalogLeadTime, catalogManufacturer, catalogPackage, externalParameters, LIFECYCLES, nonnegativeInteger, normalizeMpn, object, objects, publicDatasheetUrl, publicPrices } from './projection';
import { createExternalProviders, type ExternalProviderOptions } from './external-providers';
import { allowedPersistenceProviders } from './persistence-policy';

export const EXTERNAL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface ExternalPartCache {
  search(provider: PartProvider, termKey: string, now: number): Promise<ExternalPart[]>;
  save(provider: PartProvider, termKey: string, parts: ExternalPart[], fetchedAt: number): Promise<void>;
  get(ref: ExternalPartRef, now: number): Promise<ExternalPart | null>;
}

function cachedPart(provider: PartProvider, row: Row): ExternalPart[] {
  const mpn = normalizeMpn(row.mpn);
  const externalPartNo = catalogId(row.external_part_no);
  if (!mpn || !externalPartNo) return [];
  return [{
    source: 'external', provider, externalPartNo, mpn,
    manufacturer: catalogManufacturer(row.manufacturer),
    packageCode: catalogPackage(row.package_code),
    lifecycle: catalogEnum(row.lifecycle_status, LIFECYCLES),
    description: catalogDescription(row.description_text),
    parameters: externalParameters(Object.entries(object(row.parametric_json))),
    publicTierPrices: storedPublicPrices(provider, row.public_tier_prices_json),
    stockQty: nonnegativeInteger(row.stock_qty),
    leadTime: catalogLeadTime(row.lead_time_text),
    datasheetUrl: publicDatasheetUrl(row.datasheet_url),
  }];
}

export function storedPublicPrices(provider: PartProvider, value: unknown) {
  return publicPrices(provider, objects(value).filter((tier) => tier.provider === provider).map((tier) => ({
    quantity: tier.quantity, unitPrice: tier.unitPrice, currency: tier.currency,
  })));
}

export const DELETE_EXPIRED_PART_CACHE = 'DELETE FROM rd_plm_ext_part_cache WHERE expires_at <= NOW()';

const CACHE_FIELDS = `external_part_no, manufacturer, mpn, package_code, lifecycle_status, description_text,
  parametric_json, public_tier_prices_json, stock_qty, lead_time_text, datasheet_url`;

export function postgresExternalPartCache(
  db: Database, allow: readonly PartProvider[] = allowedPersistenceProviders(),
): ExternalPartCache {
  const cleanup = () => db.sequelize.query(DELETE_EXPIRED_PART_CACHE);
  return {
    async search(provider, termKey, now) {
      if (!allow.includes(provider)) return [];
      await cleanup();
      const rows = await selectRows(db, `
        SELECT ${CACHE_FIELDS}
        FROM rd_plm_ext_part_cache
        WHERE provider = $provider AND expires_at > $now::timestamptz
          AND search_terms_json ? $termKey AND (search_terms_json ->> $termKey)::bigint > $epoch::bigint
        ORDER BY external_part_no LIMIT 24`, { provider, termKey, now: new Date(now).toISOString(), epoch: now });
      return rows.flatMap((row) => cachedPart(provider, row));
    },
    async save(provider, termKey, parts, fetchedAt) {
      if (!allow.includes(provider)) return;
      await cleanup();
      if (!parts.length) return;
      const expires = fetchedAt + EXTERNAL_CACHE_TTL_MS;
      const payload = [...new Map(parts.map((part) => [part.externalPartNo, part])).values()].map((part) => ({
        external_part_no: part.externalPartNo, manufacturer: part.manufacturer, mpn: part.mpn,
        package_code: part.packageCode, lifecycle_status: part.lifecycle, description_text: part.description,
        parametric_json: Object.fromEntries(part.parameters.map(({ key, value }) => [key, value])),
        public_tier_prices_json: part.publicTierPrices, stock_qty: part.stockQty,
        lead_time_text: part.leadTime, datasheet_url: part.datasheetUrl,
      }));
      await db.sequelize.query(`
        INSERT INTO rd_plm_ext_part_cache AS cache (provider, ${CACHE_FIELDS}, fetched_at, expires_at, search_terms_json)
        SELECT $provider, ${CACHE_FIELDS}, $fetched::timestamptz, $expires::timestamptz,
          jsonb_build_object($termKey::text, $epoch::bigint)
        FROM jsonb_to_recordset($payload::jsonb) AS rows (
          external_part_no text, manufacturer text, mpn text, package_code text, lifecycle_status text,
          description_text text, parametric_json jsonb, public_tier_prices_json jsonb, stock_qty integer,
          lead_time_text text, datasheet_url text
        )
        ORDER BY external_part_no
        ON CONFLICT (provider, external_part_no) DO UPDATE SET
          manufacturer = EXCLUDED.manufacturer, mpn = EXCLUDED.mpn, package_code = EXCLUDED.package_code,
          lifecycle_status = EXCLUDED.lifecycle_status, description_text = EXCLUDED.description_text,
          parametric_json = EXCLUDED.parametric_json, public_tier_prices_json = EXCLUDED.public_tier_prices_json,
          stock_qty = EXCLUDED.stock_qty, lead_time_text = EXCLUDED.lead_time_text, datasheet_url = EXCLUDED.datasheet_url,
          fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at, lock_version = cache.lock_version + 1,
          search_terms_json = COALESCE((
            SELECT jsonb_object_agg(key, value) FROM (
              SELECT key, value FROM jsonb_each(cache.search_terms_json - $termKey::text)
              WHERE value::bigint > $now::bigint ORDER BY value DESC LIMIT 63
            ) active
          ), '{}'::jsonb) || EXCLUDED.search_terms_json
        WHERE cache.fetched_at <= EXCLUDED.fetched_at`, {
        bind: {
          provider, termKey, payload: JSON.stringify(payload), epoch: expires, now: fetchedAt,
          fetched: new Date(fetchedAt).toISOString(), expires: new Date(expires).toISOString(),
        },
      });
    },
    async get(ref, now) {
      if (!allow.includes(ref.provider)) return null;
      await cleanup();
      const rows = await selectRows(db, `
        SELECT ${CACHE_FIELDS} FROM rd_plm_ext_part_cache
        WHERE provider = $provider AND external_part_no = $externalPartNo AND expires_at > $now::timestamptz`,
      { ...ref, now: new Date(now).toISOString() });
      return rows.flatMap((row) => cachedPart(ref.provider, row))[0] ?? null;
    },
  };
}

export function createExternalPartCatalog(cache: ExternalPartCache, options: ExternalProviderOptions = {}) {
  const providers = createExternalProviders(options);
  const allow = allowedPersistenceProviders(options.env);
  const now = options.now ?? Date.now;
  type Result = { state: PartProviderStatus; parts: ExternalPart[] };
  const pending = new Map<string, Promise<Result>>();

  async function search(keyword: string): Promise<{ providers: PartProviderStatus[]; external: ExternalPart[] }> {
    const termKey = createHash('sha256').update(keyword.toLowerCase()).digest('hex');
    const results = await Promise.all(providers.map(async (adapter): Promise<Result> => {
      const { provider } = adapter;
      if (!adapter.configured) return {
        state: { provider, status: 'unconfigured', message: '待配置官方 API 凭据' }, parts: [],
      };
      if (!keyword) return { state: { provider, status: 'idle', message: '输入型号或参数后查询' }, parts: [] };
      const key = `${provider}:${termKey}`;
      const existing = pending.get(key);
      if (existing) return existing;

      const request = (async (): Promise<Result> => {
        try {
          const canCache = allow.includes(provider);
          if (canCache) {
            const hits = await cache.search(provider, termKey, now()).catch(() => []);
            if (hits.length) return { state: { provider, status: 'cached' }, parts: hits };
          }
          const parts = await adapter.search(keyword);
          if (canCache) await cache.save(provider, termKey, parts, now()).catch(() => undefined);
          return { state: { provider, status: 'live' }, parts };
        } catch {
          return { state: { provider, status: 'unavailable', message: '外部接口暂不可用' }, parts: [] };
        }
      })().finally(() => pending.delete(key));
      pending.set(key, request);
      return request;
    }));
    return { providers: results.map(({ state }) => state), external: results.flatMap(({ parts }) => parts) };
  }

  async function resolve(ref: ExternalPartRef): Promise<ExternalPart> {
    if (allow.includes(ref.provider)) {
      const cached = await cache.get(ref, now()).catch(() => null);
      if (cached) return cached;
    }
    const adapter = providers.find(({ provider }) => provider === ref.provider);
    if (adapter?.configured) {
      const parts = await adapter.search(ref.externalPartNo).catch(() => {
        throw new PartSelectorError(503, 'EXTERNAL_PART_UNAVAILABLE', '供应商暂无法核验器件，请稍后重试');
      });
      const match = parts.find((part) => part.externalPartNo.toUpperCase() === ref.externalPartNo.toUpperCase());
      if (match) return match;
    }
    throw new PartSelectorError(409, 'EXTERNAL_PART_STALE', '供应商未返回该器件，请重新检索');
  }

  return { search, resolve };
}
