import type { Database } from '@nocobase/database';
import type {
  CbbCategoryKey,
  CbbParentRef,
  CbbPreferredStatus,
  CbbShelfItem,
  CbbShelfResponse,
  CbbShelfSummary,
  PlanningBundleData,
} from '../shared/types';
import { getPlanningBundle } from './planning-service';
import { isPostgresDb, runPgSelect } from './sap-plm-service';

export const CBB_SHELF_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const CBB_SHELF_REFRESH_COOLDOWN_MS = 30 * 1000; // 30 seconds anti-abuse cooldown
const MAX_SAP_CBB_ITEMS = 150;
const MAX_SAMPLE_PARENTS = 8;

interface CbbCacheEntry {
  data: Omit<CbbShelfResponse, 'fromCache'>;
  cachedAtMs: number;
  lastForcedRefreshMs: number;
}

let cbbShelfCache: CbbCacheEntry | null = null;
let inflightCbbShelfFetch: Promise<Omit<CbbShelfResponse, 'fromCache'>> | null = null;

export function invalidateCbbShelfCache(): void {
  cbbShelfCache = null;
  inflightCbbShelfFetch = null;
}

export function resetCbbShelfCacheForTests(): void {
  invalidateCbbShelfCache();
}

function toPlain(row: any): Record<string, any> {
  if (!row) return {};
  return typeof row.toJSON === 'function' ? row.toJSON() : row;
}

function classifyProductType(productType: string): {
  category: CbbCategoryKey;
  categoryLabel: string;
} | null {
  const pt = productType.trim().toUpperCase();
  if (pt === 'HALB') {
    return { category: 'struct_HALB', categoryLabel: '核心结构/声学件 (HALB)' };
  }
  if (pt === 'HAWA' || pt === 'ROH') {
    return { category: 'pcba_semi_HAWA_ROH', categoryLabel: '核心 PCBA / 半成品 (HAWA/ROH)' };
  }
  return null;
}

function inferPreferredStatus(distinctFinishedCount: number): CbbPreferredStatus {
  if (distinctFinishedCount >= 15) return '核心平台件';
  if (distinctFinishedCount >= 5) return '高频复用件';
  return '跨品复用件';
}

interface PgCbbAggRow {
  sap_code: string;
  name: string;
  product_type: string;
  product_group: string | null;
  distinct_finished_count: number | string;
  distinct_bom_count: number | string;
  sample_parents: CbbParentRef[] | string | null;
}

async function computeSapCbbItemsPostgres(db: Database): Promise<CbbShelfItem[]> {
  const sql = `
    WITH sap_edges AS (
      SELECT DISTINCT
        COALESCE(NULLIF(parent_material, ''), product_id) AS parent_mat,
        COALESCE(NULLIF(child_material, ''), sap_code) AS child_mat,
        COALESCE(NULLIF(bom_key, ''), product_id) AS bom_key,
        COALESCE(plant, '') AS plant
      FROM rd_plm_bom_rows
      WHERE data_source = 'sap_live'
        AND COALESCE(NULLIF(child_material, ''), sap_code) IS NOT NULL
        AND COALESCE(NULLIF(parent_material, ''), product_id) IS NOT NULL
    ),
    candidate_parts AS (
      SELECT sap_code, name, product_type, COALESCE(product_group, '') AS product_group
      FROM rd_plm_parts
      WHERE data_source = 'sap_live'
        AND product_type IN ('HALB', 'HAWA', 'ROH')
    ),
    finished_parts AS (
      SELECT sap_code, name
      FROM rd_plm_parts
      WHERE data_source = 'sap_live'
        AND product_type = 'FERT'
    ),
    direct_bom_counts AS (
      SELECT e.child_mat AS sap_code, COUNT(DISTINCT e.bom_key) AS distinct_bom_count
      FROM sap_edges e
      JOIN candidate_parts cp ON cp.sap_code = e.child_mat
      GROUP BY e.child_mat
    ),
    -- Direct (1-level) + 2-level upward traversal from candidate component to FERT finished assemblies
    lvl1_links AS (
      SELECT e.child_mat AS comp_sap, e.parent_mat AS parent_sap, e.plant
      FROM sap_edges e
      JOIN candidate_parts cp ON cp.sap_code = e.child_mat
    ),
    finished_links AS (
      SELECT l1.comp_sap, fp.sap_code AS finished_sap, fp.name AS finished_name, l1.plant
      FROM lvl1_links l1
      JOIN finished_parts fp ON fp.sap_code = l1.parent_sap
      UNION
      SELECT l1.comp_sap, fp.sap_code AS finished_sap, fp.name AS finished_name, COALESCE(NULLIF(e2.plant, ''), l1.plant) AS plant
      FROM lvl1_links l1
      JOIN sap_edges e2 ON e2.child_mat = l1.parent_sap
      JOIN finished_parts fp ON fp.sap_code = e2.parent_mat
    ),
    ranked_parents AS (
      SELECT
        comp_sap,
        finished_sap,
        finished_name,
        MAX(plant) AS plant,
        ROW_NUMBER() OVER (PARTITION BY comp_sap ORDER BY finished_sap ASC) AS rn
      FROM finished_links
      GROUP BY comp_sap, finished_sap, finished_name
    ),
    finished_agg AS (
      SELECT
        comp_sap AS sap_code,
        COUNT(*)::int AS distinct_finished_count,
        COALESCE(
          JSONB_AGG(
            JSONB_BUILD_OBJECT('sapCode', finished_sap, 'name', finished_name, 'plant', plant)
            ORDER BY finished_sap ASC
          ) FILTER (WHERE rn <= ${MAX_SAMPLE_PARENTS}),
          '[]'::jsonb
        ) AS sample_parents
      FROM ranked_parents
      GROUP BY comp_sap
    )
    SELECT
      cp.sap_code,
      cp.name,
      cp.product_type,
      cp.product_group,
      COALESCE(fa.distinct_finished_count, 0) AS distinct_finished_count,
      COALESCE(dbc.distinct_bom_count, 0) AS distinct_bom_count,
      COALESCE(fa.sample_parents, '[]'::jsonb) AS sample_parents
    FROM candidate_parts cp
    JOIN direct_bom_counts dbc ON dbc.sap_code = cp.sap_code
    LEFT JOIN finished_agg fa ON fa.sap_code = cp.sap_code
    WHERE COALESCE(fa.distinct_finished_count, 0) >= 1 OR dbc.distinct_bom_count >= 2
    ORDER BY COALESCE(fa.distinct_finished_count, 0) DESC, dbc.distinct_bom_count DESC, cp.sap_code ASC
    LIMIT ${MAX_SAP_CBB_ITEMS}
  `;

  const rows = await runPgSelect<PgCbbAggRow>(db, sql);
  const items: CbbShelfItem[] = [];

  for (const r of rows) {
    const cls = classifyProductType(String(r.product_type ?? ''));
    if (!cls) continue;
    const distinctFinishedCount = Number(r.distinct_finished_count ?? 0);
    const distinctBomCount = Number(r.distinct_bom_count ?? 0);
    let sampleParents: CbbParentRef[] = [];
    if (Array.isArray(r.sample_parents)) {
      sampleParents = r.sample_parents.slice(0, MAX_SAMPLE_PARENTS);
    } else if (typeof r.sample_parents === 'string') {
      try {
        const parsed = JSON.parse(r.sample_parents);
        if (Array.isArray(parsed)) sampleParents = parsed.slice(0, MAX_SAMPLE_PARENTS);
      } catch {
        sampleParents = [];
      }
    }

    items.push({
      id: `sap:${r.sap_code}`,
      sapCode: r.sap_code,
      name: r.name || r.sap_code,
      productType: r.product_type,
      productGroup: r.product_group || undefined,
      category: cls.category,
      categoryLabel: cls.categoryLabel,
      dataSource: 'SAP BOM 示例穿透',
      distinctFinishedCount,
      distinctBomCount,
      preferredStatus: inferPreferredStatus(distinctFinishedCount),
      sampleParents,
    });
  }

  return items;
}

async function computeSapCbbItemsPortable(db: Database): Promise<CbbShelfItem[]> {
  const partsCol = db.getCollection('rd_plm_parts');
  const rowsCol = db.getCollection('rd_plm_bom_rows');
  if (!partsCol || !rowsCol) return [];

  const [rawParts, rawBomRows] = await Promise.all([
    partsCol.model.findAll({ where: { data_source: 'sap_live' } }),
    rowsCol.model.findAll({ where: { data_source: 'sap_live' } }),
  ]);

  const partMap = new Map<
    string,
    { sapCode: string; name: string; productType: string; productGroup: string }
  >();
  for (const raw of rawParts) {
    const p = toPlain(raw);
    const sap = String(p.sap_code ?? '').trim();
    if (!sap) continue;
    partMap.set(sap, {
      sapCode: sap,
      name: String(p.name ?? sap),
      productType: String(p.product_type ?? '').trim().toUpperCase(),
      productGroup: String(p.product_group ?? '').trim(),
    });
  }

  // Build reverse edges child -> parent edges & child -> distinct bomKeys
  const parentsByChild = new Map<string, Array<{ parentSap: string; plant: string }>>();
  const bomKeysByChild = new Map<string, Set<string>>();

  for (const raw of rawBomRows) {
    const r = toPlain(raw);
    const parentSap = String(r.parent_material || r.product_id || '').trim();
    const childSap = String(r.child_material || r.sap_code || '').trim();
    const bomKey = String(r.bom_key || r.product_id || parentSap).trim();
    const plant = String(r.plant ?? '').trim();
    if (!parentSap || !childSap || parentSap === childSap) continue;

    let pList = parentsByChild.get(childSap);
    if (!pList) {
      pList = [];
      parentsByChild.set(childSap, pList);
    }
    pList.push({ parentSap, plant });

    let bSet = bomKeysByChild.get(childSap);
    if (!bSet) {
      bSet = new Set();
      bomKeysByChild.set(childSap, bSet);
    }
    bSet.add(bomKey);
  }

  const items: CbbShelfItem[] = [];

  for (const [sap, part] of partMap.entries()) {
    const cls = classifyProductType(part.productType);
    if (!cls) continue;

    const directParents = parentsByChild.get(sap);
    if (!directParents || directParents.length === 0) continue;

    const distinctBomCount = bomKeysByChild.get(sap)?.size ?? 0;
    const finishedMap = new Map<string, CbbParentRef>();

    // 1-level and 2-level upward traversal to FERT finished assemblies
    for (const edge1 of directParents) {
      const p1 = partMap.get(edge1.parentSap);
      if (p1?.productType === 'FERT') {
        if (!finishedMap.has(p1.sapCode)) {
          finishedMap.set(p1.sapCode, {
            sapCode: p1.sapCode,
            name: p1.name,
            plant: edge1.plant || undefined,
          });
        }
      }
      const lvl2Parents = parentsByChild.get(edge1.parentSap) ?? [];
      for (const edge2 of lvl2Parents) {
        const p2 = partMap.get(edge2.parentSap);
        if (p2?.productType === 'FERT' && !finishedMap.has(p2.sapCode)) {
          finishedMap.set(p2.sapCode, {
            sapCode: p2.sapCode,
            name: p2.name,
            plant: edge2.plant || edge1.plant || undefined,
          });
        }
      }
    }

    const distinctFinishedCount = finishedMap.size;
    if (distinctFinishedCount === 0 && distinctBomCount < 2) continue;

    const sampleParents = Array.from(finishedMap.values())
      .sort((a, b) => a.sapCode.localeCompare(b.sapCode))
      .slice(0, MAX_SAMPLE_PARENTS);

    items.push({
      id: `sap:${sap}`,
      sapCode: sap,
      name: part.name,
      productType: part.productType,
      productGroup: part.productGroup || undefined,
      category: cls.category,
      categoryLabel: cls.categoryLabel,
      dataSource: 'SAP BOM 示例穿透',
      distinctFinishedCount,
      distinctBomCount,
      preferredStatus: inferPreferredStatus(distinctFinishedCount),
      sampleParents,
    });
  }

  items.sort((a, b) => {
    if (b.distinctFinishedCount !== a.distinctFinishedCount) {
      return b.distinctFinishedCount - a.distinctFinishedCount;
    }
    if (b.distinctBomCount !== a.distinctBomCount) {
      return b.distinctBomCount - a.distinctBomCount;
    }
    return a.sapCode.localeCompare(b.sapCode);
  });

  return items.slice(0, MAX_SAP_CBB_ITEMS);
}

export async function getCbbShelf(
  db: Database,
  opts: {
    forceRefresh?: boolean;
    nowMs?: number;
    planningBundle?: PlanningBundleData | null;
  } = {},
): Promise<CbbShelfResponse> {
  const nowMs = opts.nowMs ?? Date.now();
  const forceRefresh = Boolean(opts.forceRefresh);

  if (cbbShelfCache) {
    const cacheFresh = nowMs - cbbShelfCache.cachedAtMs < CBB_SHELF_CACHE_TTL_MS;
    const inRefreshCooldown =
      forceRefresh && nowMs - cbbShelfCache.lastForcedRefreshMs < CBB_SHELF_REFRESH_COOLDOWN_MS;
    if ((!forceRefresh && cacheFresh) || inRefreshCooldown) {
      return {
        ...cbbShelfCache.data,
        fromCache: true,
      };
    }
  }

  // Single-flight deduplication: concurrent callers on a cold/expired cache share one computation
  if (inflightCbbShelfFetch) {
    const shared = await inflightCbbShelfFetch;
    return {
      ...shared,
      fromCache: true,
    };
  }

  const computePromise = (async (): Promise<Omit<CbbShelfResponse, 'fromCache'>> => {
    const sapItems = isPostgresDb(db)
      ? await computeSapCbbItemsPostgres(db)
      : await computeSapCbbItemsPortable(db);

    // Merge any Planning Center CBB items by CBB-SAP-<sapCode> with strict case-insensitive deduplication
    let planningCbbs: Array<{
      id: string;
      name: string;
      status?: string;
      linkedPlatforms?: string[];
      note?: string;
    }> = [];
    if (opts.planningBundle !== undefined) {
      planningCbbs = opts.planningBundle?.cbbs ?? [];
    } else {
      try {
        const plan = await getPlanningBundle({ forceRefresh: false });
        planningCbbs = plan.cbbs ?? [];
      } catch {
        planningCbbs = [];
      }
    }

    const sapItemByCode = new Map<string, CbbShelfItem>(
      sapItems.map((item) => [item.sapCode.trim().toUpperCase(), item]),
    );
    const seenPlanningKeys = new Set<string>();
    const unmatchedPlanningItems: CbbShelfItem[] = [];
    let matchedPlanningCount = 0;

    for (const c of planningCbbs) {
      if (!c || (!c.id && !c.name)) continue;
      const rawId = String(c.id ?? '').trim();
      const sapMatch = /^CBB-SAP-([A-Za-z0-9_-]+)$/i.exec(rawId);
      const extractedSap = sapMatch?.[1]?.trim() ?? '';
      const dedupKey = (extractedSap || rawId || String(c.name ?? '')).trim().toUpperCase();
      if (!dedupKey || seenPlanningKeys.has(dedupKey)) continue;
      seenPlanningKeys.add(dedupKey);

      const existingSapItem = extractedSap ? sapItemByCode.get(extractedSap.toUpperCase()) : undefined;

      if (existingSapItem) {
        // Unify Planning Center CBB metadata directly onto the live SAP BOM item (zero duplicates!)
        existingSapItem.inPlanningCatalog = true;
        existingSapItem.planningCbbId = rawId;
        existingSapItem.planningStatus = c.status || '现有';
        if (c.linkedPlatforms && c.linkedPlatforms.length > 0) {
          existingSapItem.linkedPlatforms = c.linkedPlatforms;
        }
        if (c.note) {
          existingSapItem.note = c.note;
        }
        existingSapItem.dataSource = 'SAP×规划双源';
        matchedPlanningCount++;
      } else {
        // Standalone Planning Center CBB (or CBB-SAP-<sapCode> not yet in current SAP BOM slice)
        const inferredPt = extractedSap.startsWith('HALB')
          ? 'HALB'
          : extractedSap.startsWith('HAWA')
            ? 'HAWA'
            : extractedSap.startsWith('ROH')
              ? 'ROH'
              : 'CBB';
        const inferredCls = classifyProductType(inferredPt);
        unmatchedPlanningItems.push({
          id: `plan:${rawId || c.name}`,
          sapCode: extractedSap || rawId,
          name: c.name || rawId,
          productType: inferredPt,
          category: inferredCls ? inferredCls.category : 'planning_cbb',
          categoryLabel: inferredCls ? inferredCls.categoryLabel : '规划中心 CBB',
          dataSource: '规划中心 CBB',
          inPlanningCatalog: true,
          planningCbbId: rawId || undefined,
          planningStatus: c.status || '现有',
          linkedPlatforms: c.linkedPlatforms,
          distinctFinishedCount: 0,
          distinctBomCount: 0,
          preferredStatus: '规划资产',
          sampleParents: [],
          note: c.note,
        });
      }
    }

    const items = [...sapItems, ...unmatchedPlanningItems];
    const planningCbbCount = matchedPlanningCount + unmatchedPlanningItems.length;

    const structHalbCount = items.filter((x) => x.category === 'struct_HALB').length;
    const pcbaSemiCount = items.filter((x) => x.category === 'pcba_semi_HAWA_ROH').length;
    const crossProductReusedCount = sapItems.filter((x) => x.distinctFinishedCount >= 2).length;
    const topPlatforms = sapItems
      .filter((x) => x.distinctFinishedCount > 0)
      .slice(0, 5)
      .map((x) => ({
        sapCode: x.sapCode,
        name: x.name,
        distinctFinishedCount: x.distinctFinishedCount,
      }));

    const summary: CbbShelfSummary = {
      totalModules: items.length,
      crossProductReusedCount,
      structHalbCount,
      pcbaSemiCount,
      planningCbbCount,
      topPlatforms,
    };

    const payload: Omit<CbbShelfResponse, 'fromCache'> = {
      items,
      summary,
      cachedAt: new Date(nowMs).toISOString(),
    };

    cbbShelfCache = {
      data: payload,
      cachedAtMs: nowMs,
      lastForcedRefreshMs: forceRefresh ? nowMs : (cbbShelfCache?.lastForcedRefreshMs ?? 0),
    };

    return payload;
  })();

  inflightCbbShelfFetch = computePromise;
  try {
    const payload = await computePromise;
    return {
      ...payload,
      fromCache: false,
    };
  } finally {
    if (inflightCbbShelfFetch === computePromise) {
      inflightCbbShelfFetch = null;
    }
  }
}
