import { getCategoryRegistry } from '../plm/category-registry';
import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { runPgSelect } from '../sap-plm-service';
import { code, fail, positive, readPart, type Actor } from '../plm-media/common';
import { fetchPhoto, type Http } from '../plm-media/https';
import type { PartImages } from '../plm-media/images';
import { extractLookupCandidate, ruleProposal, evaluate } from './candidates';
import { DigiKeyV4Provider, LcscProvider, MouserProvider, type CatalogProvider } from './providers';
import type { CatalogItem } from './providers/mapping';

const request = z.object({
  sap_code: code, provider: z.enum(['digikey_v4','mouser','lcsc','rule']).optional(),
  cachePhoto: z.boolean().optional(),
}).strict();
export function publicItem<T extends { catalog_photo_url?: unknown }>(item: T) {
  const { catalog_photo_url, ...safe } = item;
  return safe;
}

export class Catalog {
  readonly providers: CatalogProvider[];
  constructor(private db: Database, private images: PartImages, private env: NodeJS.ProcessEnv = process.env,
    private http?: Http, providers?: CatalogProvider[]) {
    this.providers = providers ?? [new DigiKeyV4Provider(env, http), new MouserProvider(env, http), new LcscProvider(env, http)];
  }

  async cached(provider: CatalogProvider, query: string) {
    const key = (provider.scope ?? '') + '/' + query.trim().replace(/\s+/g, ' ').toUpperCase();
    const bind = [provider.name, key];
    // Serialize only identical misses, including across server processes.
    return this.db.sequelize.transaction(async (tx: unknown) => {
      await runPgSelect(this.db, 'SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', bind, tx);
      const [row] = await runPgSelect(this.db, `SELECT payload_json,etag,expires_at>now() AS fresh
        FROM rd_plm_catalog_cache WHERE provider=$1 AND normalized_query_key=$2`, bind, tx);
      if (row?.fresh) return row.payload_json as CatalogItem[];
      const result = await provider.search(query, row?.etag);
      const items: CatalogItem[] = result.unchanged ? row.payload_json : result.items.filter(x => x.mpn);
      await runPgSelect(this.db, `INSERT INTO rd_plm_catalog_cache(provider,normalized_query_key,payload_json,etag,expires_at)
        VALUES ($1,$2,$3::jsonb,$4,now()+interval '24 hours')
        ON CONFLICT(provider,normalized_query_key) DO UPDATE SET payload_json=excluded.payload_json,
        etag=excluded.etag,expires_at=excluded.expires_at`, [...bind, JSON.stringify(items), result.etag ?? null], tx);
      return items;
    }) as Promise<CatalogItem[]>;
  }

  async cacheImage(actor: Actor, sap: string, photo: string, stillCurrent?: Parameters<PartImages['attach']>[3]) {
    if (this.env.PLM_CATALOG_IMAGE_CACHE_ENABLED === 'false') return 'skipped';
    const version = createHash('sha256').update(photo).digest('hex');
    const [recent] = await runPgSelect(this.db, `SELECT id FROM rd_plm_part_images WHERE sap_code=$1
      AND source='catalog_cached' AND source_version=$2 AND deleted_at IS NULL
      AND created_at>now()-interval '24 hours' LIMIT 1`, [sap, version]);
    if (recent) return 'skipped_duplicate';
    const file = await fetchPhoto(photo, this.http);
    return (await this.images.attach(actor, { sap_code: sap, source: 'catalog_cached',
      source_version: version, source_sha256: file.sha }, file, stillCurrent)).status;
  }

  async lookup(actor: Actor, body: unknown) {
    if (!body || typeof body !== 'object' || !('draftIds' in body)) return this.preview(actor, body);
    const { draftIds } = z.object({ draftIds: z.array(positive).min(1).max(50) }).strict().parse(body);
    const rows = await runPgSelect(this.db, `SELECT id,sap_code,lock_version,spec_normalized,cleansing_source,
      proposed_by=$2 AS own FROM rd_plm_part_specs WHERE id=ANY($1::bigint[]) AND superseded_at IS NULL
      AND cleansing_status='external_draft' AND cleansing_confidence>=0.95 AND conflicts_json='[]'::jsonb`, [draftIds, actor.userId]);
    if (rows.length !== draftIds.length) fail(409,'STALE_DRAFT','草稿已变更，请刷新列表');
    return { drafts: rows.map(row => ({ ...row, id: Number(row.id) })) };
  }

  async preview(actor: Actor, body: unknown) {
    const input = request.parse(body);
    const part = await readPart(this.db, input.sap_code);
    const candidate = extractLookupCandidate(part.name,part.spec,await getCategoryRegistry(this.db));
    const [latest] = await runPgSelect(this.db, `SELECT * FROM rd_plm_part_specs
      WHERE sap_code=$1 AND superseded_at IS NULL ORDER BY revision DESC LIMIT 1`, [input.sap_code]);
    const draft = latest?.cleansing_status !== 'approved' ? latest : null;
    const statuses = this.providers.map(p => ({ provider: p.name, providerStatus: p.configured ? 'ready' : 'unconfigured' }));
    const provider = this.providers.find(p => p.name === input.provider);
    const rule = ruleProposal(candidate, part.product_type);
    let providerStatus = provider ? 'unconfigured' : input.provider === 'rule' || this.providers.some(p => p.configured) ? 'ready' : 'unconfigured';
    let items: CatalogItem[] = rule && !provider ? [rule] : [];
    if (provider?.configured) {
      if (!candidate.query || candidate.mechanical) providerStatus = 'no_query';
      else {
        try {
          items = await this.cached(provider, candidate.query);
          providerStatus = items.length ? 'ready' : 'no_match';
        } catch { providerStatus = 'unavailable'; }
      }
    }
    const evaluated = items.map(item => evaluate(item, candidate, part.name));
    const matches = evaluated.filter(item => item.conflicts_json.every(issue => issue === '缺少结构化参数'));
    const exact = matches.length === 1 ? matches[0] : undefined;
    let photoStatus = 'skipped';
    if (exact?.catalog_photo_url && input.cachePhoto !== false && this.env.PLM_CATALOG_IMAGE_CACHE_ENABLED !== 'false') {
      try {
        photoStatus = await this.cacheImage(actor, input.sap_code, exact.catalog_photo_url);
      } catch { photoStatus = 'unavailable'; }
    }
    return {
      providerStatus, statuses, photoStatus, revision: latest?.revision ?? 0, query: candidate.query,
      draft: draft ? { ...publicItem(draft), id: Number(draft.id), own: draft.proposed_by === actor.userId } : null,
      items: evaluated.map(publicItem),
    };
  }

  async proposal(part: Record<string, any>, source: string, id: string) {
    const candidate = extractLookupCandidate(part.name,part.spec,await getCategoryRegistry(this.db));
    const provider = this.providers.find(p => p.name === source);
    const rule = ruleProposal(candidate, part.product_type);
    const items = source === 'rule' ? rule ? [rule] : [] :
      provider?.configured && candidate.query && !candidate.mechanical ? await this.cached(provider, candidate.query) : [];
    const selected = items.filter(item => item.provider_part_id === id);
    if (selected.length !== 1) fail(409, 'STALE_CANDIDATE', '候选规格已失效，请重新查询');
    return evaluate(selected[0], candidate, part.name);
  }
}
