import { getCategoryRegistry } from '../plm/category-registry';
import type { Database } from '@nocobase/database';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { runPgSelect } from '../sap-plm-service';
import { activeBom } from '../plm-optimization/inventory';
import { code, fail, readPart, type Actor } from '../plm-media/common';
import { normalizeMpn } from '../part-selector/projection';
import { evaluate, extractLookupCandidate, NON_CLEANSABLE_PRODUCT_TYPES, ruleProposal } from './candidates';
import { insertDraft, partHash } from './specs';
import { invalidatePartFacets } from '../plm/parts-facet-cache';
import type { Catalog } from './lookup';
import { CatalogRateLimit } from '../plm-media/https';

export { NON_CLEANSABLE_PRODUCT_TYPES };

const offset = z.number().int().nonnegative().safe().default(0);
const parseInput = z.object({
  scope: z.enum(['all_cleansable','t1_cbb_electronic','active_bom_electronic','all_electronic','sap_codes']),
  sap_codes: z.array(code).min(1).max(5000).optional(),
  product_types: z.array(z.string().trim().min(1).max(32)).min(1).max(32).optional(),
  mode: z.enum(['dry_run','apply']).default('dry_run'),
  refresh_rule_drafts: z.boolean().default(false),
  offset, limit: z.number().int().min(1).max(500).default(100),
}).strict().refine(input => (input.scope === 'sap_codes') === !!input.sap_codes);
const enrichInput = z.object({ offset, limit: z.number().int().min(1).max(30).default(15) }).strict();
const available = "NOT p.sap_deletion_flag AND COALESCE(p.lifecycle,'') NOT LIKE '已停用%'";
const partFields = 'p.sap_code,p.name,p.spec,p.product_type,p.lifecycle,p.eng_lock_version,p.sap_deletion_flag';

export async function partSpecsBatchParse(db: Database, actor: Actor, body: unknown) {
  const input = parseInput.parse(body);
  const apply = input.mode === 'apply';
  let filter: string;
  let bind: unknown[];
  if (input.sap_codes) {
    filter = 'p.sap_code=ANY($3::text[])';
    bind = [input.limit, input.offset, input.sap_codes];
  } else if (input.scope === 'all_cleansable') {
    const excluded = [...NON_CLEANSABLE_PRODUCT_TYPES];
    const ptUpper = input.product_types?.map(t => t.trim().toUpperCase());
    filter = `${available} AND UPPER(COALESCE(p.product_type,'')) <> ALL($3::text[])` +
      (ptUpper?.length ? ` AND UPPER(COALESCE(p.product_type,'')) = ANY($4::text[])` : '');
    bind = [input.limit, input.offset, excluded, ...(ptUpper?.length ? [ptUpper] : [])];
  } else {
    const minimum = input.scope === 't1_cbb_electronic' ? 2 : input.scope === 'active_bom_electronic' ? 1 : 0;
    filter = "p.product_type='9005'" +
      (minimum ? ` AND p.sap_code IN (SELECT component FROM (${activeBom}) b
        GROUP BY component HAVING count(DISTINCT bom_key) >= $3)` : '');
    bind = [input.limit, input.offset, ...(minimum ? [minimum] : [])];
  }

  const registry = await getCategoryRegistry(db);
  const out = await db.sequelize.transaction(async (tx: unknown) => {
    const rows = await runPgSelect(db, `SELECT ${partFields} FROM rd_plm_parts p
      WHERE ${filter} ORDER BY p.sap_code LIMIT $1 OFFSET $2 ${apply ? 'FOR UPDATE' : ''}`, bind, tx);
    // Read revisions after taking the same ordered part locks as the approval path.
    const existing = await runPgSelect(db, `SELECT sap_code,max(revision) AS revision,
      bool_or(cleansing_status='approved' AND superseded_at IS NULL) AS approved,
      bool_or(superseded_at IS NULL) AS current
      FROM rd_plm_part_specs WHERE sap_code=ANY($1::text[]) GROUP BY sap_code`, [rows.map(r => r.sap_code)], tx);
    const bySap = new Map(existing.map(s => [s.sap_code,s]));
    const refreshCodes = apply && input.refresh_rule_drafts
      ? existing.filter(s => s.current && !s.approved).map(s => s.sap_code) : [];
    const drafts = refreshCodes.length ? await runPgSelect(db, `SELECT sap_code,revision,
      taxonomy_standard,category_path,manufacturer,mpn,package_case,mounting_type,operating_temp,
      rohs_status,lifecycle_status,datasheet_url,catalog_photo_url,parameters_json,spec_normalized,
      cleansing_source,provider_part_id,cleansing_confidence,conflicts_json
      FROM rd_plm_part_specs WHERE sap_code=ANY($1::text[]) AND superseded_at IS NULL
        AND cleansing_status='pending_review' AND cleansing_source='rule' FOR UPDATE`, [refreshCodes], tx) : [];
    const refreshable = new Map(drafts.map(d => [d.sap_code,d]));
    const counts = new Map<string,number>();
    let matched = 0, written = 0, skippedApproved = 0;
    const samples = [];
    for (const part of rows) {
      const prior = bySap.get(part.sap_code);
      if (prior?.approved) { skippedApproved++; continue; }
      if (part.sap_deletion_flag || part.lifecycle?.startsWith('已停用')) continue;
      const candidate = extractLookupCandidate(part.name,part.spec,registry);
      const rule = ruleProposal(candidate,part.product_type);
      if (!rule) continue;
      const proposal = evaluate(rule,candidate,part.name);
      matched++;
      if (rule.mpn) counts.set(rule.mpn,(counts.get(rule.mpn) ?? 0) + 1);
      if (samples.length < 10) samples.push({
        sap_code: part.sap_code, category: rule.category_path, manufacturer: rule.manufacturer, mpn: rule.mpn,
        package: rule.package_case, parameters: rule.parameters_json, existingDraft: !!prior?.current,
      });
      if (!apply) continue;
      if (prior?.current) {
        const draft = refreshable.get(part.sap_code);
        if (!draft || draft.revision !== prior.revision) continue;
        // Metadata-only enrichment leaves the rule as owner of the engineering values.
        if (draft.mpn === proposal.mpn) {
          proposal.datasheet_url = draft.datasheet_url;
          proposal.lifecycle_status = draft.lifecycle_status;
        }
        if (Object.entries(proposal).every(([key, value]) => isDeepStrictEqual(draft[key], value))) continue;
      }
      await insertDraft(db,tx,actor,part,prior?.revision ?? 0,proposal,'pending_review');
      written++;
    }
    return { scanned: rows.length, matched, written, skippedApproved, samples,
      duplicateMpnGroups: [...counts.values()].filter(n => n > 1).length };
  });
  if (out.written > 0) invalidatePartFacets(db);
  return out;
}

let running = false;
let nextRequest = 0;
const missingImage = `NOT EXISTS (SELECT 1 FROM rd_plm_part_images i WHERE i.sap_code=s.sap_code
  AND i.deleted_at IS NULL AND i.is_primary)`;
const noApproval = `NOT EXISTS (SELECT 1 FROM rd_plm_part_specs a WHERE a.sap_code=s.sap_code
  AND a.cleansing_status='approved')`;

export async function partSpecsBatchEnrichExternal(db: Database, actor: Actor, body: unknown, catalog: Catalog) {
  const input = enrichInput.parse(body);
  if (running) fail(409,'BATCH_BUSY','已有批次正在补图与富化');
  running = true;
  const result = { scanned: 0, matched: 0, written: 0, images: 0, failed: 0,
    status: 'complete', warnings: [] as { sap_code: string; lifecycle: string }[] };
  try {
    const registry = await getCategoryRegistry(db);
    const provider = catalog.providers.find(p => p.name === 'digikey_v4' && p.configured);
    if (!provider) return { ...result, status: 'unconfigured' };
    // A cached miss must not keep later, unqueried MPNs out of every batch.
    const rows = await runPgSelect(db,`SELECT ${partFields},s.id,s.revision,s.lock_version,s.input_hash,s.mpn,
      s.cleansing_source,s.parameters_json,s.datasheet_url,s.lifecycle_status,${missingImage} AS needs_image
      FROM rd_plm_part_specs s JOIN rd_plm_parts p ON p.sap_code=s.sap_code
      LEFT JOIN rd_plm_catalog_cache cache ON cache.provider='digikey_v4'
        AND cache.normalized_query_key=$3 || upper(trim(s.mpn)) AND cache.expires_at>now()
      WHERE s.superseded_at IS NULL AND s.cleansing_status IN ('pending_review','external_draft','conflict')
        AND s.cleansing_source IN ('rule','digikey_v4') AND s.mpn<>'' AND p.product_type='9005'
        AND ${available} AND ${noApproval}
        AND (s.cleansing_source='rule' OR s.parameters_json='[]'::jsonb OR ${missingImage})
      ORDER BY cache.expires_at NULLS FIRST,s.cleansing_source='rule' DESC,s.sap_code LIMIT $1 OFFSET $2`,
    [input.limit,input.offset,(provider.scope ?? '') + '/']);
    for (const row of rows) {
      result.scanned++;
      const candidate = extractLookupCandidate(row.name,row.spec,registry);
      if (!candidate.mpn || candidate.mechanical || candidate.mpn !== normalizeMpn(row.mpn)
        || partHash(row) !== row.input_hash) continue;
      const wait = nextRequest - Date.now();
      if (wait > 0) await new Promise(resolve => setTimeout(resolve,wait));
      nextRequest = Date.now() + 1000;
      let items;
      try {
        items = await catalog.cached(provider,candidate.mpn);
      } catch (error) {
        result.failed++;
        result.status = error instanceof CatalogRateLimit ? 'rate_limited' : 'unavailable';
        break;
      }
      const exact = items.filter(item => normalizeMpn(item.mpn) === candidate.mpn);
      if (exact.length !== 1) continue;
      const proposal = evaluate(exact[0],candidate,row.name);
      if (proposal.conflicts_json.includes('制造商需确认')) continue;
      const local = ruleProposal(candidate,row.product_type);
      proposal.category_path ||= local?.category_path ?? '';
      proposal.package_case ||= local?.package_case ?? '';
      proposal.manufacturer ||= local?.manufacturer ?? '';
      result.matched++;
      const lifecycle = proposal.lifecycle_status;
      if (['NRND','Obsolete','LastTimeBuy'].includes(lifecycle)) result.warnings.push({ sap_code: row.sap_code,lifecycle });
      let draftId = row.id;
      const newParameters = proposal.parameters_json.length && (row.cleansing_source === 'rule' || !row.parameters_json.length);
      const newMetadata = (!row.datasheet_url && proposal.datasheet_url)
        || (row.lifecycle_status === 'Unknown' && lifecycle !== 'Unknown');
      if (newParameters || newMetadata) {
        const saved = await db.sequelize.transaction(async (tx: unknown) => {
          const part = await readPart(db,row.sap_code,tx);
          const [current] = await runPgSelect(db,`SELECT s.* FROM rd_plm_part_specs s WHERE s.id=$1
            AND s.lock_version=$2 AND s.superseded_at IS NULL AND ${noApproval} FOR UPDATE`,[row.id,row.lock_version],tx);
          if (!current || partHash(part) !== row.input_hash) return;
          if (!newParameters) {
            // Metadata alone never changes the origin or confidence of engineering values.
            return insertDraft(db,tx,actor,part,row.revision,{
              ...current, datasheet_url: current.datasheet_url || proposal.datasheet_url,
              lifecycle_status: lifecycle === 'Unknown' ? current.lifecycle_status : lifecycle,
            } as typeof proposal,current.cleansing_status);
          }
          proposal.datasheet_url ??= current.datasheet_url;
          if (lifecycle === 'Unknown') proposal.lifecycle_status = current.lifecycle_status;
          return insertDraft(db,tx,actor,part,row.revision,proposal,proposal.conflicts_json.length ? 'conflict' : 'external_draft');
        });
        if (!saved) continue;
        draftId = saved.id;
        result.written++;
      }
      const photo = proposal.catalog_photo_url;
      if (row.needs_image && photo && new URL(photo).hostname.endsWith('.digikey.com') &&
          proposal.conflicts_json.every(issue => issue === '缺少结构化参数')) {
        try {
          const status = await catalog.cacheImage(actor,row.sap_code,photo,async (part,tx) => {
            const [valid] = await runPgSelect(db,`SELECT 1 FROM rd_plm_part_specs s WHERE s.id=$1
              AND s.superseded_at IS NULL AND ${noApproval} AND ${missingImage}`,[draftId],tx);
            return !!valid && partHash(part) === row.input_hash;
          });
          if (status === 'created') result.images++;
        } catch (error) {
          result.failed++;
          if (error instanceof CatalogRateLimit || (error instanceof Error && error.name === 'AbortError')) {
            result.status = error instanceof CatalogRateLimit ? 'rate_limited' : 'unavailable';
            break;
          }
        }
      }
    }
    return result;
  } finally { running = false; }
}
