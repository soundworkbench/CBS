import type { Database } from '@nocobase/database';
import type {
  PlmWhereUsedBomRef,
  PlmWhereUsedEcnRef,
  PlmWhereUsedResult,
  PlmWhereUsedSapParent,
  PlmWhereUsedTopLevelProduct,
} from '../../shared/plm/index';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import {
  DEFAULT_WHERE_USED_DEPTH,
  enrichBomRows,
  loadAllEcns,
  loadPartsBySapCodes,
  loadSeedBomsMap,
  MAX_WHERE_USED_DEPTH,
  MAX_WHERE_USED_EDGES,
  PlmServiceError,
  toPlain,
} from './common';
import type { SapBomEdge } from './bom-service';

// ==================== Multi-Level Where-Used Reverse Lookup ====================

export interface GetWhereUsedOptions {
  maxDepth?: number;
}

async function fetchSapParentEdgesForChildren(
  db: Database,
  children: string[],
): Promise<SapBomEdge[]> {
  const unique = Array.from(new Set(children.filter(Boolean)));
  if (unique.length === 0) return [];

  let rows: Record<string, any>[] = [];
  if (isPostgresDb(db)) {
    rows = await runPgSelect(
      db,
      `SELECT bom_key, parent_material, child_material, item_no, seq, qty, unit, plant, note
       FROM rd_plm_bom_rows
       WHERE data_source = 'sap_live' AND child_material = ANY($1::text[])
       ORDER BY parent_material ASC, bom_key ASC`,
      [unique],
    );
  } else {
    const wanted = new Set(unique);
    const all = await db.getCollection('rd_plm_bom_rows')!.model.findAll();
    rows = all
      .map(toPlain)
      .filter((r) => r.data_source === 'sap_live' && wanted.has(String(r.child_material ?? '')));
  }

  return rows.map((r) => ({
    bomKey: String(r.bom_key || `${r.parent_material}::${r.plant ?? ''}::1::01`),
    parentMaterial: String(r.parent_material || r.product_id),
    childMaterial: String(r.child_material || r.sap_code),
    itemNo: r.item_no ? String(r.item_no) : undefined,
    seq: Number(r.seq ?? 0),
    qty: Number(r.qty ?? 1),
    unit: String(r.unit ?? 'EA'),
    plant: r.plant ? String(r.plant) : undefined,
    note: r.note ? String(r.note) : undefined,
  }));
}

async function findMaterialsThatHaveParents(
  db: Database,
  materials: string[],
): Promise<Set<string>> {
  const unique = Array.from(new Set(materials.filter(Boolean)));
  const hasParent = new Set<string>();
  if (unique.length === 0) return hasParent;

  if (isPostgresDb(db)) {
    const rows = await runPgSelect<{ child_material: string }>(
      db,
      `SELECT DISTINCT child_material
       FROM rd_plm_bom_rows
       WHERE data_source = 'sap_live' AND child_material = ANY($1::text[])`,
      [unique],
    );
    for (const r of rows) {
      if (r.child_material) hasParent.add(String(r.child_material));
    }
  } else {
    const wanted = new Set(unique);
    const all = await db.getCollection('rd_plm_bom_rows')!.model.findAll();
    for (const r of all) {
      const plain = toPlain(r);
      if (plain.data_source === 'sap_live' && wanted.has(String(plain.child_material ?? ''))) {
        hasParent.add(String(plain.child_material));
      }
    }
  }
  return hasParent;
}

export async function getWhereUsed(
  db: Database,
  sap: string,
  options: GetWhereUsedOptions = {},
): Promise<PlmWhereUsedResult> {
  const cleanSap = sap.trim();
  const safeMaxDepth = Math.min(
    MAX_WHERE_USED_DEPTH,
    Math.max(1, Math.floor(options.maxDepth ?? DEFAULT_WHERE_USED_DEPTH)),
  );

  const targetPartsMap = await loadPartsBySapCodes(db, [cleanSap]);
  const part = targetPartsMap.get(cleanSap);
  if (!part) {
    throw new PlmServiceError('PART_NOT_FOUND', 404, `未找到 SAP 料号：${cleanSap}`);
  }

  // 1. Curated seed BOM refs + ECN refs
  const [seedBoms, ecns] = await Promise.all([loadSeedBomsMap(db), loadAllEcns(db)]);
  const matchingSeedBoms = Object.values(seedBoms).filter((bom) =>
    bom.rows.some((r) => r.sap === cleanSap),
  );
  const seedSapsNeeded = new Set<string>();
  for (const bom of matchingSeedBoms) {
    for (const r of bom.rows) seedSapsNeeded.add(r.sap);
  }
  const seedPartsMap =
    seedSapsNeeded.size > 0
      ? await loadPartsBySapCodes(db, Array.from(seedSapsNeeded))
      : targetPartsMap;

  const bomRefs: PlmWhereUsedBomRef[] = [];
  for (const bom of matchingSeedBoms) {
    const enriched = enrichBomRows(bom.rows, seedPartsMap);
    for (const row of enriched) {
      if (row.sap === cleanSap) {
        const parentPart = row.parentSap ? seedPartsMap.get(row.parentSap) : null;
        bomRefs.push({
          productId: bom.id,
          productName: bom.productName,
          feishuProjId: bom.feishuProjId,
          lvl: row.lvl,
          qty: row.qty,
          unit: row.unit,
          parentSap: row.parentSap,
          parentName: parentPart?.name ?? null,
          diff: row.diff,
        });
      }
    }
  }

  const ecnRefs: PlmWhereUsedEcnRef[] = [];
  for (const ecn of ecns) {
    for (const change of ecn.changes) {
      if (change.sap === cleanSap) {
        ecnRefs.push({
          id: ecn.id,
          title: ecn.title,
          status: ecn.status,
          op: change.op,
          desc: change.desc,
          date: ecn.date,
        });
      }
    }
  }

  // 2. Multi-level cycle-safe SAP Where-Used upward BFS
  interface RawSapParentHit {
    level: number;
    parentMaterial: string;
    bomKey: string;
    plant?: string;
    qty: number;
    unit: string;
  }

  const rawHits: RawSapParentHit[] = [];
  const visitedNodes = new Set<string>([cleanSap]);
  const seenEdgeKey = new Set<string>();
  let frontier: string[] = [cleanSap];

  for (let level = 1; level <= safeMaxDepth && frontier.length > 0; level++) {
    if (rawHits.length >= MAX_WHERE_USED_EDGES) break;
    const edges = await fetchSapParentEdgesForChildren(db, frontier);
    const nextFrontierSet = new Set<string>();

    for (const edge of edges) {
      if (rawHits.length >= MAX_WHERE_USED_EDGES) break;
      // Skip cyclic back-edges pointing to a node already visited at an earlier level (or the target itself)
      if (visitedNodes.has(edge.parentMaterial)) continue;
      const dedupeKey = `${edge.parentMaterial}::${edge.bomKey}`;
      if (seenEdgeKey.has(dedupeKey)) continue;
      seenEdgeKey.add(dedupeKey);

      rawHits.push({
        level,
        parentMaterial: edge.parentMaterial,
        bomKey: edge.bomKey,
        plant: edge.plant,
        qty: edge.qty,
        unit: edge.unit,
      });

      nextFrontierSet.add(edge.parentMaterial);
    }
    for (const mat of nextFrontierSet) {
      visitedNodes.add(mat);
    }
    frontier = Array.from(nextFrontierSet);
  }

  const discoveredParents = Array.from(new Set(rawHits.map((h) => h.parentMaterial)));
  const [parentPartsMap, parentsWithOwnParent] = await Promise.all([
    loadPartsBySapCodes(db, discoveredParents),
    findMaterialsThatHaveParents(db, discoveredParents),
  ]);

  const sapParents: PlmWhereUsedSapParent[] = rawHits
    .map((hit) => {
      const p = parentPartsMap.get(hit.parentMaterial);
      const isTopLevel = !parentsWithOwnParent.has(hit.parentMaterial);
      return {
        level: hit.level,
        parentMaterial: hit.parentMaterial,
        parentName: p?.name ?? hit.parentMaterial,
        productType: p?.productType,
        plant: hit.plant || p?.plants?.[0],
        bomKey: hit.bomKey,
        qty: hit.qty,
        unit: hit.unit,
        isTopLevel,
      };
    })
    .sort((a, b) => {
      if (a.level !== b.level) return a.level - b.level;
      if (a.isTopLevel !== b.isTopLevel) return a.isTopLevel ? -1 : 1;
      return a.parentMaterial.localeCompare(b.parentMaterial);
    });

  const topLevelMap = new Map<string, PlmWhereUsedTopLevelProduct>();
  for (const sp of sapParents) {
    if (sp.isTopLevel || sp.productType === 'FERT') {
      if (!topLevelMap.has(sp.parentMaterial)) {
        topLevelMap.set(sp.parentMaterial, {
          material: sp.parentMaterial,
          name: sp.parentName,
          productType: sp.productType,
          plant: sp.plant,
        });
      }
    }
  }
  const topLevelProducts = Array.from(topLevelMap.values());

  // Combine canonical usedInProducts (preserving backwards compatibility)
  const usedInProducts: string[] = [];
  const addCanonicalProduct = (name: string): void => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const existingIdx = usedInProducts.findIndex(
      (existing) =>
        existing === trimmed || existing.startsWith(trimmed) || trimmed.startsWith(existing),
    );
    if (existingIdx >= 0) {
      if (trimmed.length > (usedInProducts[existingIdx]?.length ?? 0)) {
        usedInProducts[existingIdx] = trimmed;
      }
    } else {
      usedInProducts.push(trimmed);
    }
  };
  for (const ref of bomRefs) addCanonicalProduct(ref.productName);
  for (const prod of part.usedIn) addCanonicalProduct(prod);
  for (const top of topLevelProducts) addCanonicalProduct(`${top.material} ${top.name}`.trim());

  return {
    sap: part.sap,
    partName: part.name,
    rev: part.rev,
    reuse: part.reuse,
    usedInProducts,
    bomRefs,
    ecnRefs,
    totalImpactedProducts: usedInProducts.length,
    sapParents,
    topLevelProducts,
  };
}
