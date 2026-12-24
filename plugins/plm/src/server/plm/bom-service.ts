import type { Database } from '@nocobase/database';
import type {
  PlmBom,
  PlmBomDiffSummary,
  PlmBomEnrichedRow,
  PlmBomInlineSubstitute,
  PlmBomOptionItem,
  PlmBomResponse,
  PlmBomRow,
  PlmBomSearchFilter,
  PlmBomSearchResponse,
  PlmPart,
} from '../../shared/plm/index';
import {
  evaluateExGuardFromPrefetch,
  findBomAncestorsMap,
  prefetchExGuardBundle,
} from '../bom-substitute/ex-guard-evaluator';
import { getOrgConfig } from '../org-config';
import { projectPage } from '../part-catalog/projection';
import { sanitizeEngineeringText } from '../part-selector/projection';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import {
  buildBomDiffSummary,
  DEFAULT_EXPLOSION_DEPTH,
  enrichBomRows,
  loadPartsBySapCodes,
  loadSeedBomsMap,
  MAX_EXPLOSION_DEPTH,
  MAX_EXPLOSION_ROWS,
  PlmServiceError,
  resolveBomKey,
  toIso,
  toPlain,
} from './common';

const ACTIVE_SAP_BOM_STATUSES = new Set(['active', 'released', '1', '01', '']);

function sapHeaderPriorityTuple(h: Record<string, any>): [number, number, number] {
  const isFERT = String(h.product_type ?? '').trim().toUpperCase() === 'FERT' ? 0 : 1;
  const statusLower = String(h.bom_version_status ?? '').trim().toLowerCase();
  const isActive = ACTIVE_SAP_BOM_STATUSES.has(statusLower) ? 0 : 1;
  const itemCount = Number(h.item_count ?? 0);
  return [isFERT, isActive, itemCount];
}

export function compareSapBomHeadersByPreference(
  a: Record<string, any>,
  b: Record<string, any>,
): number {
  const [aFERT, aAct, aCnt] = sapHeaderPriorityTuple(a);
  const [bFERT, bAct, bCnt] = sapHeaderPriorityTuple(b);
  if (aFERT !== bFERT) return aFERT - bFERT;
  if (aAct !== bAct) return aAct - bAct;
  if (aCnt !== bCnt) return bCnt - aCnt;
  const m = String(a.material ?? '').localeCompare(String(b.material ?? ''));
  if (m !== 0) return m;
  const p = String(a.plant ?? '').localeCompare(String(b.plant ?? ''));
  if (p !== 0) return p;
  return String(a.bom_no ?? '').localeCompare(String(b.bom_no ?? ''));
}

export async function queryTopSapLiveBomHeaders(
  db: Database,
  limit = 12,
  transaction?: unknown,
): Promise<Record<string, any>[]> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
  if (isPostgresDb(db)) {
    return runPgSelect(
      db,
      `SELECT * FROM rd_plm_bom_headers
       WHERE COALESCE(data_source, 'sap_live') = 'sap_live'
       ORDER BY
         CASE WHEN UPPER(COALESCE(product_type, '')) = 'FERT' THEN 0 ELSE 1 END ASC,
         CASE WHEN LOWER(COALESCE(bom_version_status, '')) IN ('active', 'released', '1', '01', '') THEN 0 ELSE 1 END ASC,
         COALESCE(item_count, 0) DESC,
         material ASC,
         plant ASC,
         bom_no ASC
       LIMIT $1`,
      [safeLimit],
      transaction,
    );
  }

  const headerCol = db.getCollection('rd_plm_bom_headers');
  if (!headerCol) return [];
  const rawHeaders = await headerCol.model.findAll(transaction ? { transaction } : {});
  return rawHeaders
    .map(toPlain)
    .filter((h) => (h.data_source ?? 'sap_live') === 'sap_live')
    .sort(compareSapBomHeadersByPreference)
    .slice(0, safeLimit);
}

export async function resolveDefaultSapBomHeader(
  db: Database,
  transaction?: unknown,
): Promise<Record<string, any> | null> {
  const top = await queryTopSapLiveBomHeaders(db, 1, transaction);
  return top[0] ?? null;
}

// ==================== Scalable BOM Search (Real SAP S/4HANA Headers) ====================

export async function searchBoms(
  db: Database,
  filter: PlmBomSearchFilter = {},
): Promise<PlmBomSearchResponse> {
  const page = Math.min(100000, Math.max(1, Math.floor(Number(filter.page) || 1)));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(filter.pageSize) || 30)));
  const q = (filter.q ?? '').trim();
  const qLower = q.toLowerCase();
  const plant = (filter.plant ?? '').trim();
  const productType = (filter.productType ?? '').trim().toUpperCase();
  const dataSource = filter.dataSource && filter.dataSource !== 'all' ? filter.dataSource : undefined;

  const globalOffset = (page - 1) * pageSize;

  // 1. Real SAP Live BOM headers (paged)
  let sapTotal = 0;
  let sapPageItems: PlmBomOptionItem[] = [];

  if (!dataSource || dataSource === 'sap_live') {
    const orderByPreference = !q && !productType;
    if (isPostgresDb(db)) {
      const clauses: string[] = [`COALESCE(data_source, 'sap_live') = 'sap_live'`];
      const params: unknown[] = [];
      if (q) {
        params.push(`%${q}%`);
        const idx = params.length;
        clauses.push(
          `(material ILIKE $${idx} OR COALESCE(material_name, '') ILIKE $${idx} OR COALESCE(bom_no, '') ILIKE $${idx} OR COALESCE(plant, '') ILIKE $${idx} OR bom_key ILIKE $${idx})`,
        );
      }
      if (plant) {
        params.push(plant);
        clauses.push(`plant = $${params.length}`);
      }
      if (productType && productType !== 'ALL') {
        params.push(productType);
        clauses.push(`UPPER(COALESCE(product_type, '')) = $${params.length}`);
      }
      const whereSql = `WHERE ${clauses.join(' AND ')}`;

      const orderSql = orderByPreference
        ? `ORDER BY
             CASE WHEN UPPER(COALESCE(product_type, '')) = 'FERT' THEN 0 ELSE 1 END ASC,
             CASE WHEN LOWER(COALESCE(bom_version_status, '')) IN ('active', 'released', '1', '01', '') THEN 0 ELSE 1 END ASC,
             COALESCE(item_count, 0) DESC,
             material ASC, plant ASC, bom_no ASC`
        : `ORDER BY material ASC, plant ASC, bom_no ASC`;

      const [countRows, headerRows] = await Promise.all([
        runPgSelect<{ total: number }>(
          db,
          `SELECT COUNT(*)::int AS total FROM rd_plm_bom_headers ${whereSql}`,
          params,
        ),
        runPgSelect(
          db,
          `SELECT * FROM rd_plm_bom_headers ${whereSql}
           ${orderSql}
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, pageSize, globalOffset],
        ),
      ]);
      sapTotal = Number(countRows[0]?.total ?? 0);
      sapPageItems = globalOffset < sapTotal ? headerRows.map(mapBomHeaderToOption) : [];
    } else {
      const headerCol = db.getCollection('rd_plm_bom_headers');
      const rawHeaders = headerCol ? await headerCol.model.findAll() : [];
      const matchedHeaders = rawHeaders
        .map(toPlain)
        .filter((h) => {
          if ((h.data_source ?? 'sap_live') !== 'sap_live') return false;
          if (plant && String(h.plant ?? '') !== plant) return false;
          if (productType && productType !== 'ALL') {
            if (String(h.product_type ?? '').toUpperCase() !== productType) return false;
          }
          if (qLower) {
            const hit =
              String(h.material ?? '').toLowerCase().includes(qLower) ||
              String(h.material_name ?? '').toLowerCase().includes(qLower) ||
              String(h.bom_no ?? '').toLowerCase().includes(qLower) ||
              String(h.plant ?? '').toLowerCase().includes(qLower) ||
              String(h.bom_key ?? '').toLowerCase().includes(qLower);
            if (!hit) return false;
          }
          return true;
        })
        .sort((a, b) => {
          if (orderByPreference) return compareSapBomHeadersByPreference(a, b);
          const m = String(a.material ?? '').localeCompare(String(b.material ?? ''));
          if (m !== 0) return m;
          const p = String(a.plant ?? '').localeCompare(String(b.plant ?? ''));
          if (p !== 0) return p;
          return String(a.bom_no ?? '').localeCompare(String(b.bom_no ?? ''));
        });

      sapTotal = matchedHeaders.length;
      if (globalOffset < sapTotal) {
        sapPageItems = matchedHeaders
          .slice(globalOffset, globalOffset + pageSize)
          .map(mapBomHeaderToOption);
      }
    }

    if (dataSource === 'sap_live' || sapTotal > 0) {
      return {
        total: sapTotal,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(sapTotal / pageSize)),
        items: sapPageItems,
      };
    }
  }

  // 2. Fallback to any seed BOMs ONLY when explicitly requested (dataSource='seed') or literally zero sap_live BOMs exist
  const seedOptions: PlmBomOptionItem[] = [];
  if (dataSource === 'seed' || (!dataSource && sapTotal === 0)) {
    const seedBoms = await loadSeedBomsMap(db);
    for (const bom of Object.values(seedBoms)) {
      const rootSap = bom.rows.find((r) => r.lvl === 0)?.sap ?? bom.id;
      const option: PlmBomOptionItem = {
        id: bom.id,
        material: rootSap,
        name: bom.productName,
        productType: 'FERT',
        baseRev: bom.baseRev,
        draftRev: bom.draftRev,
        sapStatus: bom.sapStatus,
        itemCount: bom.rows.length,
        dataSource: 'seed',
        feishuProjId: bom.feishuProjId || undefined,
      };
      if (plant) continue;
      if (productType && productType !== 'ALL' && option.productType !== productType) continue;
      if (qLower) {
        const hit =
          option.id.toLowerCase().includes(qLower) ||
          option.material.toLowerCase().includes(qLower) ||
          option.name.toLowerCase().includes(qLower);
        if (!hit) continue;
      }
      seedOptions.push(option);
    }
  }

  const total = seedOptions.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = seedOptions.slice(globalOffset, globalOffset + pageSize);

  return {
    total,
    page,
    pageSize,
    totalPages,
    items,
  };
}

function mapBomHeaderToOption(h: Record<string, any>): PlmBomOptionItem {
  const bomNo = String(h.bom_no ?? '01');
  const status = String(h.bom_version_status ?? 'Active');
  return {
    id: String(h.bom_key),
    bomKey: String(h.bom_key),
    material: String(h.material),
    name: String(h.material_name || h.material),
    productType: h.product_type ? String(h.product_type) : undefined,
    plant: h.plant ? String(h.plant) : undefined,
    bomUsage: h.bom_usage ? String(h.bom_usage) : undefined,
    bomNo,
    bomVersionStatus: status,
    baseRev: bomNo,
    draftRev: status,
    sapStatus: `SAP S/4HANA · 工厂 ${h.plant ?? '-'} · 用途 ${h.bom_usage ?? '-'}`,
    itemCount: Number(h.item_count ?? 0),
    dataSource: 'sap_live',
  };
}

// ==================== Multi-Level Recursive SAP EBOM Explosion ====================

export interface GetBomOptions {
  plant?: string;
  bomKey?: string;
  maxDepth?: number;
  transaction?: unknown;
}

export interface SapBomEdge {
  bomKey: string;
  parentMaterial: string;
  childMaterial: string;
  itemNo?: string;
  seq: number;
  qty: number;
  unit: string;
  plant?: string;
  note?: string;
  refDes?: string;
}

async function resolveSapBomHeader(
  db: Database,
  productId: string,
  options: GetBomOptions,
): Promise<Record<string, any> | null> {
  const cleanBomKey = (options.bomKey ?? '').trim();
  const cleanProductId = productId.trim();
  const cleanPlant = (options.plant ?? '').trim();
  const transaction = options.transaction;
  const matchesScope = (header: Record<string, any>) =>
    (!cleanPlant || String(header.plant ?? '') === cleanPlant)
      && (!cleanProductId || cleanProductId === '__default__'
        || cleanProductId === String(header.material) || cleanProductId === String(header.bom_key));

  if (isPostgresDb(db)) {
    if (cleanBomKey) {
      const rows = await runPgSelect(
        db,
        'SELECT * FROM rd_plm_bom_headers WHERE bom_key = $1 LIMIT 1',
        [cleanBomKey],
        transaction,
      );
      const exact = rows[0];
      return exact && matchesScope(exact) ? exact : null;
    }
    if (cleanProductId) {
      const byKey = await runPgSelect(
        db,
        'SELECT * FROM rd_plm_bom_headers WHERE bom_key = $1 LIMIT 1',
        [cleanProductId],
        transaction,
      );
      if (byKey[0]) return matchesScope(byKey[0]) ? byKey[0] : null;

      if (cleanPlant) {
        const byMatPlant = await runPgSelect(
          db,
          'SELECT * FROM rd_plm_bom_headers WHERE material = $1 AND plant = $2 ORDER BY bom_no ASC LIMIT 1',
          [cleanProductId, cleanPlant],
          transaction,
        );
        return byMatPlant[0] ?? null;
      }

      const byMat = await runPgSelect(
        db,
        'SELECT * FROM rd_plm_bom_headers WHERE material = $1 ORDER BY plant ASC, bom_no ASC LIMIT 1',
        [cleanProductId],
        transaction,
      );
      if (byMat[0]) return byMat[0];
    }
    return null;
  }

  const headerCol = db.getCollection('rd_plm_bom_headers');
  if (!headerCol) return null;
  const allHeaders = (await headerCol.model.findAll(transaction ? { transaction } : {})).map(toPlain);

  if (cleanBomKey) {
    return allHeaders.find((h) => String(h.bom_key) === cleanBomKey && matchesScope(h)) ?? null;
  }
  if (cleanProductId) {
    const byKey = allHeaders.find((h) => String(h.bom_key) === cleanProductId);
    if (byKey) return matchesScope(byKey) ? byKey : null;

    const byMat = allHeaders
      .filter(
        (h) =>
          String(h.material) === cleanProductId &&
          (!cleanPlant || String(h.plant ?? '') === cleanPlant),
      )
      .sort((a, b) => {
        const p = String(a.plant ?? '').localeCompare(String(b.plant ?? ''));
        if (p !== 0) return p;
        return String(a.bom_no ?? '').localeCompare(String(b.bom_no ?? ''));
      });
    if (byMat[0]) return byMat[0];
  }
  return null;
}

async function fetchBomHeadersForMaterials(
  db: Database,
  materials: string[],
  plant: string,
  transaction?: unknown,
): Promise<Map<string, { bomKey: string; plant: string }>> {
  const unique = Array.from(new Set(materials.filter(Boolean)));
  const result = new Map<string, { bomKey: string; plant: string }>();
  if (unique.length === 0) return result;

  let headers: Record<string, any>[] = [];
  if (isPostgresDb(db)) {
    headers = await runPgSelect(
      db,
      `SELECT bom_key, material, plant, bom_no
       FROM rd_plm_bom_headers
       WHERE material = ANY($1::text[]) ${plant ? 'AND plant = $2' : ''}
       ORDER BY material ASC, plant ASC, bom_no ASC`,
      plant ? [unique, plant] : [unique],
      transaction,
    );
  } else {
    const headerCol = db.getCollection('rd_plm_bom_headers');
    if (headerCol) {
      const wanted = new Set(unique);
      headers = (await headerCol.model.findAll(transaction ? { transaction } : {}))
        .map(toPlain)
        .filter((h) => wanted.has(String(h.material)));
    }
  }

  const byMat = new Map<string, Record<string, any>[]>();
  for (const h of headers) {
    if (plant && String(h.plant ?? '') !== plant) continue;
    const mat = String(h.material);
    const arr = byMat.get(mat) ?? [];
    arr.push(h);
    byMat.set(mat, arr);
  }

  for (const [mat, list] of byMat.entries()) {
    list.sort((a, b) => {
      const p = String(a.plant ?? '').localeCompare(String(b.plant ?? ''));
      if (p !== 0) return p;
      return String(a.bom_no ?? '').localeCompare(String(b.bom_no ?? ''));
    });
    if (list[0]?.bom_key) {
      result.set(mat, { bomKey: String(list[0].bom_key), plant: String(list[0].plant ?? '') });
    }
  }
  return result;
}

async function fetchSapBomEdgesByBomKeys(
  db: Database,
  bomKeys: string[],
  transaction?: unknown,
): Promise<SapBomEdge[]> {
  const unique = Array.from(new Set(bomKeys.filter(Boolean)));
  if (unique.length === 0) return [];

  let rows: Record<string, any>[] = [];
  if (isPostgresDb(db)) {
    rows = await runPgSelect(
      db,
      `SELECT bom_key, parent_material, child_material, item_no, seq, qty, unit, plant, note, ref_des
       FROM rd_plm_bom_rows
       WHERE data_source = 'sap_live' AND bom_key = ANY($1::text[])
       ORDER BY bom_key ASC, seq ASC, id ASC`,
      [unique],
      transaction,
    );
  } else {
    const wanted = new Set(unique);
    const all = await db.getCollection('rd_plm_bom_rows')!.model.findAll({
      order: [
        ['seq', 'ASC'],
        ['id', 'ASC'],
      ],
      ...(transaction ? { transaction } : {}),
    });
    rows = all
      .map(toPlain)
      .filter((r) => r.data_source === 'sap_live' && wanted.has(String(r.bom_key ?? '')));
  }

  return rows.map((r) => ({
    bomKey: String(r.bom_key),
    parentMaterial: String(r.parent_material || r.product_id),
    childMaterial: String(r.child_material || r.sap_code),
    itemNo: r.item_no ? String(r.item_no) : undefined,
    seq: Number(r.seq ?? 0),
    qty: Number(r.qty ?? 1),
    unit: String(r.unit ?? 'EA'),
    plant: r.plant ? String(r.plant) : undefined,
    note: r.note ? String(r.note) : undefined,
    refDes: String(r.ref_des ?? '').trim() || undefined,
  }));
}

// ==================== Engineering Enrichment (Display Only) ====================

async function projectBomParts(db: Database, partsMap: Map<string, PlmPart>): Promise<void> {
  const parts = Array.from(partsMap.values());
  try {
    await projectPage(db, parts);
    // BOM readers only need the approved spec and its status, never the draft under review.
    for (const part of parts) delete part.specDraft;
  } catch {
    // Spec tables are optional: keep the base part fields when they are unavailable.
  }
}

type PartIdentity = Pick<PlmPart, 'mpn' | 'mfrBrand'>;

const isBlank = (value?: string) => !value?.trim();

/** One batched read of the current approved specs; text that may carry personal data is dropped. */
async function fetchApprovedIdentities(
  db: Database,
  sapCodes: string[],
): Promise<Map<string, PartIdentity>> {
  const unique = Array.from(new Set(sapCodes.filter(Boolean)));
  if (unique.length === 0) return new Map();
  try {
    const rows = await runPgSelect(
      db,
      `SELECT sap_code, mpn, manufacturer
       FROM rd_plm_part_specs
       WHERE sap_code = ANY($1::text[]) AND superseded_at IS NULL AND cleansing_status = 'approved'`,
      [unique],
    );
    return new Map(
      rows.map((r) => [
        String(r.sap_code),
        {
          mpn: sanitizeEngineeringText(r.mpn) || undefined,
          mfrBrand: sanitizeEngineeringText(r.manufacturer) || undefined,
        },
      ]),
    );
  } catch {
    // The spec table is optional: fall back to the part fields alone.
    return new Map();
  }
}

/** Part master values win; only blank ones are filled from the approved spec. */
function resolveIdentity(part?: PartIdentity, approved?: PartIdentity): PartIdentity {
  return {
    mpn: isBlank(part?.mpn) ? approved?.mpn ?? part?.mpn : part?.mpn,
    mfrBrand: isBlank(part?.mfrBrand) ? approved?.mfrBrand ?? part?.mfrBrand : part?.mfrBrand,
  };
}

async function fillApprovedIdentities(db: Database, partsMap: Map<string, PlmPart>): Promise<void> {
  const incomplete = Array.from(partsMap).filter(([, p]) => isBlank(p.mpn) || isBlank(p.mfrBrand));
  const approved = await fetchApprovedIdentities(db, incomplete.map(([sap]) => sap));
  for (const [sap, part] of incomplete) {
    const identity = approved.get(sap);
    if (identity) partsMap.set(sap, { ...part, ...resolveIdentity(part, identity) });
  }
}

function isInEffectiveWindow(raw: Record<string, any>, nowMs: number): boolean {
  const from = raw.effective_from ? new Date(raw.effective_from).getTime() : Number.NaN;
  const to = raw.effective_to ? new Date(raw.effective_to).getTime() : Number.NaN;
  return !(nowMs < from) && !(nowMs > to);
}

async function fetchLiveSubstituteRows(
  db: Database,
  primarySaps: string[],
  parentSaps: string[],
): Promise<Record<string, any>[]> {
  let rows: Record<string, any>[];
  if (isPostgresDb(db)) {
    rows = await runPgSelect(
      db,
      `SELECT id, scope, parent_sap_code, primary_sap_code, substitute_sap_code, priority,
              status, approval_ecr_no, reason, effective_from, effective_to
       FROM rd_plm_bom_substitutes
       WHERE status <> 'retired' AND primary_sap_code = ANY($1::text[])
         AND (scope = 'global_part' OR (scope = 'local_row' AND parent_sap_code = ANY($2::text[])))
       ORDER BY priority ASC, id ASC`,
      [primarySaps, parentSaps],
    );
  } else {
    const col = db.getCollection('rd_plm_bom_substitutes');
    if (!col) return [];
    const wanted = new Set(primarySaps);
    rows = (await col.model.findAll())
      .map(toPlain)
      .filter((r) => r.status !== 'retired' && wanted.has(String(r.primary_sap_code)));
  }
  const nowMs = Date.now();
  return rows.filter((r) => r.substitute_sap_code && isInEffectiveWindow(r, nowMs));
}

async function attachBomSubstitutes(
  db: Database,
  rows: PlmBomEnrichedRow[],
  partsMap: Map<string, PlmPart>,
): Promise<void> {
  try {
    const children = rows.filter((r) => r.parentSap);
    if (children.length === 0) return;
    const raws = await fetchLiveSubstituteRows(
      db,
      Array.from(new Set(children.map((r) => r.sap))),
      Array.from(new Set(children.map((r) => r.parentSap!))),
    );
    if (raws.length === 0) return;

    const rawsByPrimary = new Map<string, Record<string, any>[]>();
    for (const raw of raws) {
      const primary = String(raw.primary_sap_code);
      const list = rawsByPrimary.get(primary) ?? [];
      list.push(raw);
      rawsByPrimary.set(primary, list);
    }

    // Reuse the substitute module's guard, so a locked part is never advertised as replaceable.
    const guardedParents = Array.from(
      new Set(children.filter((r) => rawsByPrimary.has(r.sap)).map((r) => r.parentSap!)),
    );
    const ancestorsBySap = await findBomAncestorsMap(db, guardedParents);
    const primaries = Array.from(rawsByPrimary.keys());
    const subParts = new Map(partsMap);
    const missingSubs = raws
      .map((r) => String(r.substitute_sap_code))
      .filter((sap) => !subParts.has(sap));
    const [bundle, loadedSubs, approvedSubs] = await Promise.all([
      prefetchExGuardBundle(db, {
        partCodes: [...primaries, ...guardedParents, ...Array.from(ancestorsBySap.values()).flat()],
        lockPartCodes: primaries,
        ecrNos: raws.map((r) => String(r.approval_ecr_no ?? '')).filter(Boolean),
        ancestorsBySap,
      }),
      loadPartsBySapCodes(db, missingSubs),
      fetchApprovedIdentities(db, missingSubs),
    ]);
    for (const [sap, part] of loadedSubs) subParts.set(sap, part);

    const resolved = new Map<string, PlmBomInlineSubstitute[]>();
    for (const row of children) {
      const candidates = rawsByPrimary.get(row.sap);
      if (!candidates) continue;
      const key = JSON.stringify([row.parentSap, row.sap]);
      let items = resolved.get(key);
      if (!items) {
        const ranked = candidates
          .filter(
            (r) =>
              r.scope === 'global_part' ||
              (r.scope === 'local_row' && r.parent_sap_code === row.parentSap),
          )
          .map((r) => {
            const substituteSap = String(r.substitute_sap_code);
            const part = subParts.get(substituteSap);
            const blocked =
              r.status === 'ex_blocked' ||
              evaluateExGuardFromPrefetch(
                {
                  scope: 'local_row',
                  parentSapCode: row.parentSap,
                  primarySapCode: row.sap,
                  substituteSapCode: substituteSap,
                  approvalEcrNo: r.approval_ecr_no,
                },
                bundle,
              ).blocked;
            return {
              id: Number(r.id),
              scope: r.scope as PlmBomInlineSubstitute['scope'],
              rankLabel: blocked ? '防爆禁替' : '备选替代',
              priority: Number(r.priority ?? 10),
              substituteSap,
              substituteName: part?.name,
              ...resolveIdentity(part, approvedSubs.get(substituteSap)),
              preferredGrade: part?.preferredGrade,
              status: blocked ? 'ex_blocked' : String(r.status ?? 'active'),
              // Returns '' when the text may carry personal data or purchase price wording.
              note: sanitizeEngineeringText(r.reason) || undefined,
            };
          })
          .sort(
            (a, b) =>
              Number(a.status === 'ex_blocked') - Number(b.status === 'ex_blocked') ||
              Number(a.scope !== 'local_row') - Number(b.scope !== 'local_row') ||
              a.priority - b.priority ||
              a.id - b.id,
          );
        // A suspended relation stays visible but must not be the recommended one.
        const preferred = ranked.find((s) => s.status === 'active');
        if (preferred) preferred.rankLabel = '优先替代';
        items = ranked;
        resolved.set(key, items);
      }
      if (items.length > 0) row.substitutes = items;
    }
  } catch {
    // Substitute or guard tables unavailable: show no substitutes rather than unchecked ones.
  }
}

/** Reads outside any caller transaction: a failed optional read must not abort it. */
async function buildEngineeringBomSummary(
  db: Database,
  bom: PlmBom,
  partsMap: Map<string, PlmPart>,
): Promise<PlmBomDiffSummary> {
  await projectBomParts(db, partsMap);
  await fillApprovedIdentities(db, partsMap);
  const summary = buildBomDiffSummary(bom, partsMap);
  await attachBomSubstitutes(db, summary.rows, partsMap);
  return summary;
}

async function explodeSapLiveBom(
  db: Database,
  rootHeader: Record<string, any>,
  maxDepth: number,
  transaction?: unknown,
): Promise<PlmBomResponse> {
  const safeMaxDepth = Math.min(MAX_EXPLOSION_DEPTH, Math.max(1, Math.floor(maxDepth)));
  const rootMaterial = String(rootHeader.material);
  const rootBomKey = String(rootHeader.bom_key);
  const rootPlant = String(rootHeader.plant ?? '');

  // A material may occur in several branches of an unscoped root. Keep each
  // branch bound to its parent plant, even when only a lower header specifies it.
  const parentKey = (material: string, plant: string) => JSON.stringify([material, plant]);
  const childrenByBom = new Map<string, SapBomEdge[]>();
  const rootKey = parentKey(rootMaterial, rootPlant);
  const bomByParent = new Map([[rootKey, rootBomKey]]);
  let batch = new Map([[rootBomKey, rootPlant]]);
  let totalEdgesFetched = 0;
  for (let depth = 1; depth <= safeMaxDepth && batch.size && totalEdgesFetched < 10000; depth++) {
    const edges = await fetchSapBomEdgesByBomKeys(db, [...batch.keys()], transaction);
    totalEdgesFetched += edges.length;
    const frontier = new Map<string, Set<string>>();
    for (const edge of edges) {
      const headerPlant = batch.get(edge.bomKey);
      if (headerPlant === undefined || (headerPlant && edge.plant && edge.plant !== headerPlant)) continue;
      edge.plant ||= headerPlant || undefined;
      const children = childrenByBom.get(edge.bomKey) ?? [];
      children.push(edge);
      childrenByBom.set(edge.bomKey, children);

      const plant = edge.plant ?? '';
      if (depth === safeMaxDepth || bomByParent.has(parentKey(edge.childMaterial, plant))) continue;
      const materials = frontier.get(plant) ?? new Set<string>();
      materials.add(edge.childMaterial);
      frontier.set(plant, materials);
    }
    batch = new Map();
    for (const [plant, materials] of frontier) {
      const headers = await fetchBomHeadersForMaterials(db, [...materials], plant, transaction);
      for (const [material, header] of headers) {
        const key = parentKey(material, plant);
        bomByParent.set(key, header.bomKey);
        if (!childrenByBom.has(header.bomKey)) batch.set(header.bomKey, header.plant);
      }
    }
  }
  const rootEdges = childrenByBom.get(rootBomKey) ?? [];

  // Cycle-safe DFS tree expansion with row cap
  const rows: PlmBomRow[] = [];
  let truncated = false;
  let maxDepthReached = 0;

  rows.push({
    lvl: 0,
    sap: rootMaterial,
    qty: Number(rootHeader.base_qty ?? 1),
    unit: String(rootHeader.base_unit || 'EA'),
    diff: 'same',
    bomKey: rootBomKey,
    plant: rootPlant || undefined,
    dataSource: 'sap_live',
  });

  const ancestors = new Set<string>([rootMaterial]);

  const dfs = (key: string, currentLvl: number): void => {
    const edges = childrenByBom.get(bomByParent.get(key) ?? '');
    if (!edges || edges.length === 0) return;
    const nextLvl = currentLvl + 1;
    if (nextLvl > safeMaxDepth) return;

    for (const edge of edges) {
      if (rows.length >= MAX_EXPLOSION_ROWS) {
        truncated = true;
        return;
      }
      if (nextLvl > maxDepthReached) maxDepthReached = nextLvl;

      const isCycle = ancestors.has(edge.childMaterial);
      const note = isCycle
        ? `${edge.note ? `${edge.note} · ` : ''}[循环引用已截断]`
        : edge.note;

      rows.push({
        lvl: nextLvl,
        sap: edge.childMaterial,
        qty: edge.qty,
        unit: edge.unit,
        diff: 'same',
        note,
        itemNo: edge.itemNo,
        bomKey: edge.bomKey,
        plant: edge.plant,
        parentMaterial: edge.parentMaterial,
        refDes: edge.refDes,
        dataSource: 'sap_live',
      });

      if (!isCycle && nextLvl < safeMaxDepth) {
        ancestors.add(edge.childMaterial);
        dfs(parentKey(edge.childMaterial, edge.plant ?? ''), nextLvl);
        ancestors.delete(edge.childMaterial);
        if (truncated) return;
      }
    }
  };

  dfs(rootKey, 0);

  // Batch-load part metadata for all materials in the expanded tree
  const allSaps = rows.map((r) => r.sap);
  const partsMap = await loadPartsBySapCodes(db, allSaps, transaction);
  const rootPart = partsMap.get(rootMaterial);

  const bom: PlmBom = {
    id: rootBomKey,
    productName: String(rootHeader.material_name || rootPart?.name || rootMaterial),
    baseRev: String(rootHeader.bom_no || '01'),
    draftRev: String(rootHeader.bom_version_status || 'Active'),
    feishuProjId: '',
    sapStatus: `SAP S/4HANA · 工厂 ${rootPlant || '-'} · 用途 ${rootHeader.bom_usage ?? '-'}`,
    bomKey: rootBomKey,
    material: rootMaterial,
    productType: rootHeader.product_type
      ? String(rootHeader.product_type)
      : rootPart?.productType,
    plant: rootPlant || undefined,
    bomUsage: rootHeader.bom_usage ? String(rootHeader.bom_usage) : undefined,
    bomNo: rootHeader.bom_no ? String(rootHeader.bom_no) : undefined,
    bomVersionStatus: rootHeader.bom_version_status
      ? String(rootHeader.bom_version_status)
      : undefined,
    baseUnit: String(rootHeader.base_unit || rootPart?.baseUnit || 'EA'),
    baseQty: Number(rootHeader.base_qty ?? 1),
    itemCount: Number(rootHeader.item_count ?? rootEdges.length),
    dataSource: 'sap_live',
    rows,
    updatedAt: toIso(rootHeader.synced_at ?? rootHeader.updatedAt ?? new Date()),
  };

  const diffSummary = await buildEngineeringBomSummary(db, bom, partsMap);
  return {
    bom,
    rows: diffSummary.rows,
    diffSummary,
    productTypeLabels: { ...getOrgConfig().sapMaterialTypeLabels },
    truncated,
    maxDepthReached,
  };
}

export async function getBom(
  db: Database,
  productId: string,
  options: GetBomOptions = {},
): Promise<PlmBomResponse> {
  const cleanId = (productId ?? '').trim();
  const maxDepth = options.maxDepth ?? DEFAULT_EXPLOSION_DEPTH;
  const transaction = options.transaction;
  const hasBomScope = Boolean(options.bomKey?.trim() || options.plant?.trim());
  const isDefaultLookup = (!cleanId || cleanId === '__default__') && !hasBomScope;

  // 1. Default lookup (omitted or '__default__'): prefer real SAP S/4HANA finished goods (`FERT` active richest BOM)
  if (isDefaultLookup) {
    const defaultSapHeader = await resolveDefaultSapBomHeader(db, transaction);
    if (defaultSapHeader) {
      return explodeSapLiveBom(db, defaultSapHeader, maxDepth, transaction);
    }
    const seedBoms = await loadSeedBomsMap(db, transaction);
    const firstSeed = Object.values(seedBoms)[0];
    if (firstSeed) {
      const partsMap = await loadPartsBySapCodes(
        db,
        firstSeed.rows.map((r) => r.sap),
        transaction,
      );
      const diffSummary = await buildEngineeringBomSummary(db, firstSeed, partsMap);
      const maxDepthReached = firstSeed.rows.reduce((m, r) => Math.max(m, r.lvl), 0);
      return {
        bom: firstSeed,
        rows: diffSummary.rows,
        diffSummary,
        productTypeLabels: { ...getOrgConfig().sapMaterialTypeLabels },
        truncated: false,
        maxDepthReached,
      };
    }
    throw new PlmServiceError(
      'BOM_NOT_FOUND',
      404,
      '当前尚未同步 SAP BOM 数据，请先同步 SAP 主数据或导入 CAD BOM',
    );
  }

  // 2. Resolve real SAP S/4HANA BOM header first so sap_live always takes priority
  const sapHeader = await resolveSapBomHeader(db, cleanId, options);
  if (sapHeader) {
    return explodeSapLiveBom(db, sapHeader, maxDepth, transaction);
  }

  // 3. Fallback to any locally inserted non-SAP BOM rows when no sap_live header matched
  if (!hasBomScope) {
    const seedBoms = await loadSeedBomsMap(db, transaction);
    const seedKey = resolveBomKey(seedBoms, cleanId);
    if (seedKey && seedBoms[seedKey]) {
      const bom = seedBoms[seedKey]!;
      const partsMap = await loadPartsBySapCodes(
        db,
        bom.rows.map((r) => r.sap),
        transaction,
      );
      const diffSummary = await buildEngineeringBomSummary(db, bom, partsMap);
      const maxDepthReached = bom.rows.reduce((m, r) => Math.max(m, r.lvl), 0);
      return {
        bom,
        rows: diffSummary.rows,
        diffSummary,
        productTypeLabels: { ...getOrgConfig().sapMaterialTypeLabels },
        truncated: false,
        maxDepthReached,
      };
    }
  }

  throw new PlmServiceError('BOM_NOT_FOUND', 404, `未找到产品 EBOM：${options.bomKey || cleanId}`);
}

export async function computeBomDiff(
  db: Database,
  productId: string,
  options: GetBomOptions = {},
): Promise<PlmBomDiffSummary> {
  const res = await getBom(db, productId, options);
  return res.diffSummary;
}
