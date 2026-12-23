import type { Database } from '@nocobase/database';
import { MAX_BOM_ROLLUP_DEPTH } from '../../shared/bom-rollup/index';
import { getModelOptional } from './cost-target-repository';
import { buildTxOpts } from './errors';
import { normalizeOptionalString, parseValidNonNegativeNumber, toPlain } from './schemas';

export interface NormalizedBomHeader {
  bomKey: string;
  material: string;
  plant: string;
  bomNo: string;
  baseQty: number;
}

export interface BomHeaderSelection {
  preferredByMaterial: Map<string, NormalizedBomHeader>;
  headerByBomKey: Map<string, NormalizedBomHeader>;
  selectedRootHeader: NormalizedBomHeader | null;
}

export interface NormalizedBomEdge {
  bomRowId: number | null;
  parentMaterial: string;
  childMaterial: string;
  qty: number;
  unit: string;
  bomKey: string | null;
  plant: string;
  seq: number;
}

export interface LeafOccurrence {
  sapCode: string;
  bomRowId: number | null;
  parentMaterial: string;
  ancestorChain: string[];
  level: number;
  qtyPerUnit: number;
  unit: string;
}

export interface LeafAccumulator {
  sapCode: string;
  unit: string;
  minLevel: number;
  maxLevel: number;
  occurrences: number;
  /** Maintained in full IEEE-754 double precision until output boundary. */
  totalQtyPerUnit: number;
  occurrenceList: LeafOccurrence[];
}

export interface SubAssemblyAccumulator {
  sapCode: string;
  level: number;
  qtyPerUnit: number;
  leafQtyBySap: Map<string, number>;
}

export interface BomExplosionResult {
  totalBomLines: number;
  maxDepthReached: number;
  depthTruncated: boolean;
  cycleDetected: boolean;
  cyclePaths: string[];
  allDiscoveredCodes: string[];
  assemblyCodes: string[];
  leaves: Map<string, LeafAccumulator>;
  subAssemblies: SubAssemblyAccumulator[];
}

/**
 * Batch-loads reachable `rd_plm_bom_rows` and `rd_plm_bom_headers` up to `maxDepth` (<= 8)
 * using level-batched `IN` queries — strictly zero N+1 per-node queries.
 */
export async function batchLoadBomGraphData(
  db: Database,
  productSapCode: string,
  maxDepth: number,
  transaction?: unknown,
): Promise<{ rawBomRows: unknown[]; rawHeaders: unknown[] }> {
  const bomModel = getModelOptional(db, 'rd_plm_bom_rows');
  const headerModel = getModelOptional(db, 'rd_plm_bom_headers');
  const txOpts = buildTxOpts(transaction);

  if (!bomModel) {
    const rootHeaders = headerModel
      ? await headerModel.findAll({ where: { material: [productSapCode] }, ...txOpts })
      : [];
    return { rawBomRows: [], rawHeaders: rootHeaders };
  }

  const collectedRows: unknown[] = [];
  const seenRowKeys = new Set<string>();
  const queriedParents = new Set<string>([productSapCode]);

  const addRows = (rows: unknown[]): string[] => {
    const nextCodes: string[] = [];
    for (const raw of rows) {
      const p = toPlain(raw);
      const dedupKey =
        p.id !== undefined && p.id !== null
          ? `id:${p.id}`
          : `${p.parent_material ?? ''}|${p.child_material ?? ''}|${p.product_id ?? ''}|${p.sap_code ?? ''}|${p.seq ?? ''}`;
      if (seenRowKeys.has(dedupKey)) continue;
      seenRowKeys.add(dedupKey);
      collectedRows.push(p);

      const child =
        normalizeOptionalString(p.child_material, 80) ?? normalizeOptionalString(p.sap_code, 80);
      if (child && !queriedParents.has(child)) {
        nextCodes.push(child);
      }
    }
    return nextCodes;
  };

  const [byParent, byProductId] = await Promise.all([
    bomModel.findAll({ where: { parent_material: [productSapCode] }, ...txOpts }),
    bomModel.findAll({ where: { product_id: productSapCode }, ...txOpts }),
  ]);

  let frontier = Array.from(new Set([...addRows(byParent), ...addRows(byProductId)]));

  const fetchLimit = maxDepth + 1;
  for (let depth = 2; depth <= fetchLimit && frontier.length > 0; depth++) {
    const batch = frontier.filter((code) => !queriedParents.has(code));
    if (batch.length === 0) break;
    for (const code of batch) queriedParents.add(code);

    const levelRows = await bomModel.findAll({
      where: { parent_material: batch },
      ...txOpts,
    });
    frontier = Array.from(new Set(addRows(levelRows)));
  }

  const rawHeaders = headerModel
    ? await headerModel.findAll({
        where: { material: Array.from(queriedParents) },
        ...txOpts,
      })
    : [];

  return { rawBomRows: collectedRows, rawHeaders };
}

/**
 * Selects preferred SAP BOM headers matching EBOM (`bom-service.ts`) priority:
 * explicit `bom_key` -> `preferredPlant` match -> `plant ASC` -> `bom_no ASC` -> `bom_key ASC`.
 */
export function selectPreferredBomHeaders(
  rawHeaders: readonly unknown[],
  rootMaterial: string,
  requestedBomKey?: string,
  requestedPlant?: string,
): BomHeaderSelection {
  const headerByBomKey = new Map<string, NormalizedBomHeader>();
  const byMaterial = new Map<string, NormalizedBomHeader[]>();

  for (const raw of rawHeaders) {
    const p = toPlain(raw);
    const bomKey = normalizeOptionalString(p.bom_key, 120);
    const material = normalizeOptionalString(p.material, 80);
    if (!bomKey || !material) continue;
    const rawBaseQty = parseValidNonNegativeNumber(p.base_qty);
    const baseQty = rawBaseQty !== null && rawBaseQty > 0 ? rawBaseQty : 1;
    const header: NormalizedBomHeader = {
      bomKey,
      material,
      plant: normalizeOptionalString(p.plant, 40) ?? '',
      bomNo: normalizeOptionalString(p.bom_no, 40) ?? '',
      baseQty,
    };
    headerByBomKey.set(bomKey, header);
    const list = byMaterial.get(material) ?? [];
    list.push(header);
    byMaterial.set(material, list);
  }

  const sortHeaders = (list: NormalizedBomHeader[], prefPlant: string): NormalizedBomHeader[] =>
    [...list].sort((a, b) => {
      const aMatch = prefPlant && a.plant === prefPlant ? 0 : 1;
      const bMatch = prefPlant && b.plant === prefPlant ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      const pCmp = a.plant.localeCompare(b.plant);
      if (pCmp !== 0) return pCmp;
      const noCmp = a.bomNo.localeCompare(b.bomNo);
      if (noCmp !== 0) return noCmp;
      return a.bomKey.localeCompare(b.bomKey);
    });

  let selectedRootHeader: NormalizedBomHeader | null = null;
  const rootCandidates = byMaterial.get(rootMaterial) ?? [];
  if (requestedBomKey) {
    const exact = headerByBomKey.get(requestedBomKey);
    if (exact && exact.material === rootMaterial) {
      selectedRootHeader = exact;
    }
  }
  if (!selectedRootHeader && rootCandidates.length > 0) {
    selectedRootHeader = sortHeaders(rootCandidates, requestedPlant ?? '')[0] ?? null;
  }

  // Root BOM header strictly determines child sub-assembly plant (never let conflicting requestedPlant split root vs child!)
  const effectivePlant = selectedRootHeader?.plant || requestedPlant || '';
  const preferredByMaterial = new Map<string, NormalizedBomHeader>();
  for (const [mat, list] of byMaterial.entries()) {
    if (mat === rootMaterial && selectedRootHeader) {
      preferredByMaterial.set(mat, selectedRootHeader);
    } else {
      const chosen = sortHeaders(list, effectivePlant)[0];
      if (chosen) preferredByMaterial.set(mat, chosen);
    }
  }

  return { preferredByMaterial, headerByBomKey, selectedRootHeader };
}

/**
 * Normalizes raw `rd_plm_bom_rows` into parent->child edges, honoring `rd_plm_bom_headers`
 * preferred `bom_key` / `plant` selection and normalizing each edge qty by header `base_qty`.
 */
export function buildEdgesByParent(
  rawRows: readonly unknown[],
  productSapCode: string,
  headerSelection?: BomHeaderSelection,
  requestedBomKey?: string,
  requestedPlant?: string,
): Map<string, NormalizedBomEdge[]> {
  const plainRows = rawRows
    .map(toPlain)
    .filter((r) => String(r.diff_type ?? 'same').trim().toLowerCase() !== 'del');

  const directEdges: NormalizedBomEdge[] = [];
  const seedRows: Record<string, any>[] = [];

  for (const r of plainRows) {
    const parentMat = normalizeOptionalString(r.parent_material, 80);
    const childMat = normalizeOptionalString(r.child_material, 80);
    const rowId = typeof r.id === 'number' && Number.isSafeInteger(r.id) ? r.id : null;
    if (parentMat && childMat) {
      const qty = Number(r.qty ?? 1);
      directEdges.push({
        bomRowId: rowId,
        parentMaterial: parentMat,
        childMaterial: childMat,
        qty,
        unit: normalizeOptionalString(r.unit, 32) ?? '件',
        bomKey: normalizeOptionalString(r.bom_key, 120),
        plant: normalizeOptionalString(r.plant, 40) ?? '',
        seq: Number(r.seq ?? 0),
      });
    } else if (normalizeOptionalString(r.product_id, 80) === productSapCode) {
      seedRows.push(r);
    }
  }

  if (seedRows.length > 0) {
    seedRows.sort(
      (a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0) || Number(a.id ?? 0) - Number(b.id ?? 0),
    );
    const stack: string[] = [productSapCode];
    for (const r of seedRows) {
      const sapCode = normalizeOptionalString(r.sap_code, 80);
      if (!sapCode) continue;
      const lvl = Math.max(0, Math.floor(Number(r.lvl ?? 1)));
      if (lvl === 0) {
        stack[0] = sapCode;
        continue;
      }
      const parentMaterial = stack[lvl - 1] ?? productSapCode;
      stack[lvl] = sapCode;
      stack.length = lvl + 1;
      const qty = Number(r.qty ?? 1);
      const rowId = typeof r.id === 'number' && Number.isSafeInteger(r.id) ? r.id : null;
      directEdges.push({
        bomRowId: rowId,
        parentMaterial,
        childMaterial: sapCode,
        qty,
        unit: normalizeOptionalString(r.unit, 32) ?? '件',
        bomKey: normalizeOptionalString(r.bom_key, 120),
        plant: normalizeOptionalString(r.plant, 40) ?? '',
        seq: Number(r.seq ?? 0),
      });
    }
  }

  const grouped = new Map<string, NormalizedBomEdge[]>();
  for (const edge of directEdges) {
    // By-products and credits reduce the net quantity at every level.
    if (!Number.isFinite(edge.qty) || edge.qty === 0) continue;
    const arr = grouped.get(edge.parentMaterial) ?? [];
    arr.push(edge);
    grouped.set(edge.parentMaterial, arr);
  }

  const preferredPlant = headerSelection?.selectedRootHeader?.plant || requestedPlant || '';
  const normalized = new Map<string, NormalizedBomEdge[]>();

  for (const [parent, edges] of grouped.entries()) {
    const preferredHeader = headerSelection?.preferredByMaterial.get(parent);
    const distinctKeys = Array.from(
      new Set(edges.map((e) => e.bomKey).filter((k): k is string => Boolean(k))),
    );

    let chosenKey: string | null = null;
    let strictHeaderPin = false;
    if (parent === productSapCode && requestedBomKey) {
      // Explicit root bom_key strictly pins edge selection; never fall back to another version's rows!
      chosenKey = requestedBomKey;
      strictHeaderPin = true;
    } else if (preferredHeader) {
      // Selected SAP BOM header strictly pins edge selection; empty header must NOT steal sibling bom_key rows!
      chosenKey = preferredHeader.bomKey;
      strictHeaderPin = true;
    } else if (distinctKeys.length > 1) {
      const keyMeta = distinctKeys.map((k) => {
        const sample = edges.find((e) => e.bomKey === k);
        return { key: k, plant: sample?.plant ?? '' };
      });
      keyMeta.sort((a, b) => {
        const aMatch = preferredPlant && a.plant === preferredPlant ? 0 : 1;
        const bMatch = preferredPlant && b.plant === preferredPlant ? 0 : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
        const pCmp = a.plant.localeCompare(b.plant);
        if (pCmp !== 0) return pCmp;
        return a.key.localeCompare(b.key);
      });
      chosenKey = keyMeta[0]?.key ?? null;
    } else if (distinctKeys.length === 1) {
      chosenKey = distinctKeys[0]!;
    }

    let selected = chosenKey
      ? strictHeaderPin
        ? edges.filter((e) => e.bomKey === chosenKey)
        : edges.filter((e) => e.bomKey === chosenKey || e.bomKey === null)
      : edges;

    const activeHeader =
      (chosenKey ? headerSelection?.headerByBomKey.get(chosenKey) : undefined) ?? preferredHeader;
    const baseQty = activeHeader && activeHeader.baseQty > 0 ? activeHeader.baseQty : 1;
    if (baseQty !== 1) {
      selected = selected.map((e) => ({ ...e, qty: e.qty / baseQty }));
    }

    selected.sort((a, b) => a.seq - b.seq || (a.bomRowId ?? 0) - (b.bomRowId ?? 0));
    if (selected.length > 0) {
      normalized.set(parent, selected);
    }
  }

  return normalized;
}

/**
 * Cycle-safe multi-level BOM explosion (up to 8 levels) preserving full double precision
 * through all intermediate multiplications & sums, and capturing per-occurrence row IDs & ancestor chains.
 */
export function explodeBomGraph(
  productSapCode: string,
  edgesByParent: ReadonlyMap<string, NormalizedBomEdge[]>,
  maxDepth = MAX_BOM_ROLLUP_DEPTH,
): BomExplosionResult {
  const safeMaxDepth = Math.min(MAX_BOM_ROLLUP_DEPTH, Math.max(1, Math.floor(maxDepth)));
  const leaves = new Map<string, LeafAccumulator>();
  const subAssemblyMap = new Map<string, SubAssemblyAccumulator>();
  const allDiscoveredCodes = new Set<string>([productSapCode]);
  const assemblyCodes = new Set<string>([productSapCode]);
  const cyclePaths: string[] = [];
  let cycleDetected = false;
  let depthTruncated = false;
  let totalBomLines = 0;
  let maxDepthReached = 0;

  function recordLeaf(occ: LeafOccurrence): void {
    const existing = leaves.get(occ.sapCode);
    if (existing) {
      existing.totalQtyPerUnit += occ.qtyPerUnit;
      existing.occurrences += 1;
      existing.occurrenceList.push(occ);
      if (occ.level < existing.minLevel) existing.minLevel = occ.level;
      if (occ.level > existing.maxLevel) existing.maxLevel = occ.level;
    } else {
      leaves.set(occ.sapCode, {
        sapCode: occ.sapCode,
        unit: occ.unit,
        minLevel: occ.level,
        maxLevel: occ.level,
        occurrences: 1,
        totalQtyPerUnit: occ.qtyPerUnit,
        occurrenceList: [occ],
      });
    }
  }

  function dfs(
    parentCode: string,
    parentQty: number,
    currentLevel: number,
    path: string[],
    pathSet: Set<string>,
    topSubAssembly: SubAssemblyAccumulator | null,
  ): void {
    const children = edgesByParent.get(parentCode);
    if (!children || children.length === 0) return;

    const nextLevel = currentLevel + 1;
    if (nextLevel > safeMaxDepth) {
      depthTruncated = true;
      return;
    }

    for (const edge of children) {
      totalBomLines += 1;
      const childCode = edge.childMaterial;
      allDiscoveredCodes.add(childCode);

      if (pathSet.has(childCode)) {
        cycleDetected = true;
        if (cyclePaths.length < 20) {
          cyclePaths.push([...path, childCode].join(' → '));
        }
        continue;
      }

      if (nextLevel > maxDepthReached) {
        maxDepthReached = nextLevel;
      }

      const accQty = parentQty * edge.qty;
      const grandChildren = edgesByParent.get(childCode);
      const hasChildren = Boolean(grandChildren && grandChildren.length > 0);
      if (hasChildren && nextLevel >= safeMaxDepth) {
        depthTruncated = true;
      }
      const hasExplodableChildren = hasChildren && nextLevel < safeMaxDepth;

      if (hasExplodableChildren) {
        assemblyCodes.add(childCode);
        let activeTopSub = topSubAssembly;
        if (nextLevel === 1) {
          let existingSub = subAssemblyMap.get(childCode);
          if (!existingSub) {
            existingSub = {
              sapCode: childCode,
              level: 1,
              qtyPerUnit: accQty,
              leafQtyBySap: new Map<string, number>(),
            };
            subAssemblyMap.set(childCode, existingSub);
          } else {
            existingSub.qtyPerUnit += accQty;
          }
          activeTopSub = existingSub;
        }

        pathSet.add(childCode);
        path.push(childCode);
        dfs(childCode, accQty, nextLevel, path, pathSet, activeTopSub);
        path.pop();
        pathSet.delete(childCode);
      } else {
        recordLeaf({
          sapCode: childCode,
          bomRowId: edge.bomRowId,
          parentMaterial: parentCode,
          ancestorChain: [...path],
          level: nextLevel,
          qtyPerUnit: accQty,
          unit: edge.unit,
        });
        if (topSubAssembly) {
          const prev = topSubAssembly.leafQtyBySap.get(childCode) ?? 0;
          topSubAssembly.leafQtyBySap.set(childCode, prev + accQty);
        }
      }
    }
  }

  dfs(productSapCode, 1, 0, [productSapCode], new Set([productSapCode]), null);

  return {
    totalBomLines,
    maxDepthReached,
    depthTruncated,
    cycleDetected,
    cyclePaths,
    allDiscoveredCodes: Array.from(allDiscoveredCodes),
    assemblyCodes: Array.from(assemblyCodes),
    leaves,
    subAssemblies: Array.from(subAssemblyMap.values()),
  };
}
