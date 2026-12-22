import type { Database } from '@nocobase/database';
import { CBB_TRL_MAX_BOM_DEPTH } from '../../shared/cbb-trl-score/index';
import {
  CONTROLLED_SAP_DATA_SOURCE,
  buildFilteredEdgesByParent,
  isControlledSapRow,
  normStr,
  resolveRootBomSelection,
  selectPreferredHeaders,
  toBomEdge,
  type NormalizedHeader,
  type RawBomEdge,
  type RootSelectionContext,
} from './bom-selection-helpers';
import { buildTxOpts, getOptionalModel, toPlainRow } from './errors';

export {
  CONTROLLED_SAP_DATA_SOURCE,
  buildFilteredEdgesByParent,
  isControlledSapRow,
  normStr,
  resolveRootBomSelection,
  selectPreferredHeaders,
  toBomEdge,
  type NormalizedHeader,
  type RawBomEdge,
  type RootSelectionContext,
};

export interface ExplodedPartAcc {
  sapCode: string;
  minLevel: number;
  totalQtyPerUnit: number;
  unit: string;
  isAssembly: boolean;
}

export interface BomExplosionSummary {
  partAccMap: Map<string, ExplodedPartAcc>;
  cycleDetected: boolean;
  cyclePaths: string[];
  depthTruncated: boolean;
  maxDepthReached: number;
  totalBomLines: number;
}

/**
 * Batch-loads controlled `sap_live` BOM rows downward from `productSapCode` up to `maxDepth` (<= 8)
 * using level-batched IN queries (strictly zero N+1).
 */
export async function batchLoadDownwardBom(
  db: Database,
  productSapCode: string,
  maxDepth: number,
  transaction?: unknown,
): Promise<{ rawBomRows: unknown[]; rawHeaders: unknown[]; bomModelAvailable: boolean }> {
  const bomModel = getOptionalModel(db, 'rd_plm_bom_rows');
  const headerModel = getOptionalModel(db, 'rd_plm_bom_headers');
  const txOpts = buildTxOpts(transaction);

  if (!bomModel) {
    const rawHeaders = headerModel
      ? (
          await headerModel.findAll({
            where: { material: [productSapCode], data_source: CONTROLLED_SAP_DATA_SOURCE },
            ...txOpts,
          })
        ).filter(isControlledSapRow)
      : [];
    return { rawBomRows: [], rawHeaders, bomModelAvailable: false };
  }

  const collected: unknown[] = [];
  const seenKeys = new Set<string>();
  const queriedParents = new Set<string>([productSapCode]);

  const absorb = (rows: unknown[]): string[] => {
    const next: string[] = [];
    for (const raw of rows) {
      if (!isControlledSapRow(raw)) continue;
      const p = toPlainRow(raw);
      const key =
        p.id !== undefined && p.id !== null
          ? `id:${p.id}`
          : `${p.parent_material ?? ''}|${p.child_material ?? ''}|${p.product_id ?? ''}|${p.sap_code ?? ''}|${p.bom_key ?? ''}|${p.seq ?? ''}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      collected.push(p);

      const child = normStr(p.child_material, 80) ?? normStr(p.sap_code, 80);
      if (child && !queriedParents.has(child)) {
        next.push(child);
      }
    }
    return next;
  };

  const [byParent, byProductId] = await Promise.all([
    bomModel.findAll({
      where: { parent_material: [productSapCode], data_source: CONTROLLED_SAP_DATA_SOURCE },
      ...txOpts,
    }),
    bomModel.findAll({
      where: { product_id: productSapCode, data_source: CONTROLLED_SAP_DATA_SOURCE },
      ...txOpts,
    }),
  ]);

  let frontier = Array.from(new Set([...absorb(byParent), ...absorb(byProductId)]));

  const fetchLimit = maxDepth + 1;
  for (let level = 2; level <= fetchLimit && frontier.length > 0; level++) {
    const batch = frontier.filter((code) => !queriedParents.has(code));
    if (batch.length === 0) break;
    for (const code of batch) queriedParents.add(code);

    const levelRows = await bomModel.findAll({
      where: { parent_material: batch, data_source: CONTROLLED_SAP_DATA_SOURCE },
      ...txOpts,
    });
    frontier = Array.from(new Set(absorb(levelRows)));
  }

  const rawHeaders = headerModel
    ? (
        await headerModel.findAll({
          where: {
            material: Array.from(queriedParents),
            data_source: CONTROLLED_SAP_DATA_SOURCE,
          },
          ...txOpts,
        })
      ).filter(isControlledSapRow)
    : [];

  return { rawBomRows: collected, rawHeaders, bomModelAvailable: true };
}

/**
 * Batch-loads reverse BOM parent links upward from all unique component codes using the EXACT SAME
 * controlled `sap_live` source, canonical BOM header selection, and effective plant preference as
 * forward explosion — ensuring alternate/non-SAP BOMs NEVER leak into cross-product reuse counts.
 */
export async function batchLoadUpwardControlledEdges(
  db: Database,
  uniquePartCodes: readonly string[],
  rootMaterial: string,
  rootResolvedBomKey: string | null,
  effectivePlant: string | undefined,
  downwardRawRows: readonly unknown[],
  downwardRawHeaders: readonly unknown[],
  transaction?: unknown,
): Promise<{ parentsByChild: Map<string, Set<string>>; allAncestorCodes: Set<string> }> {
  const parentsByChild = new Map<string, Set<string>>();
  const allAncestorCodes = new Set<string>();
  const bomModel = getOptionalModel(db, 'rd_plm_bom_rows');
  const headerModel = getOptionalModel(db, 'rd_plm_bom_headers');
  const txOpts = buildTxOpts(transaction);

  const collectedRows: unknown[] = [];
  const seenRowKeys = new Set<string>();
  const recordRawRows = (rows: readonly unknown[]): RawBomEdge[] => {
    const edges: RawBomEdge[] = [];
    for (const raw of rows) {
      if (!isControlledSapRow(raw)) continue;
      const p = toPlainRow(raw);
      const key =
        p.id !== undefined && p.id !== null
          ? `id:${p.id}`
          : `${p.parent_material ?? ''}|${p.child_material ?? ''}|${p.product_id ?? ''}|${p.sap_code ?? ''}|${p.bom_key ?? ''}|${p.seq ?? ''}`;
      if (!seenRowKeys.has(key)) {
        seenRowKeys.add(key);
        collectedRows.push(p);
      }
      const edge = toBomEdge(p);
      if (edge) {
        edges.push(edge);
        allAncestorCodes.add(edge.parentMaterial);
      }
    }
    return edges;
  };

  recordRawRows(downwardRawRows);

  if (bomModel && uniquePartCodes.length > 0) {
    const queriedChildren = new Set<string>();
    let frontier = Array.from(new Set(uniquePartCodes));

    for (let hop = 1; hop <= CBB_TRL_MAX_BOM_DEPTH && frontier.length > 0; hop++) {
      const batch = frontier.filter((c) => !queriedChildren.has(c));
      if (batch.length === 0) break;
      for (const c of batch) queriedChildren.add(c);

      const [byChildMat, bySapCode] = await Promise.all([
        bomModel.findAll({
          where: { child_material: batch, data_source: CONTROLLED_SAP_DATA_SOURCE },
          ...txOpts,
        }),
        bomModel.findAll({
          where: { sap_code: batch, data_source: CONTROLLED_SAP_DATA_SOURCE },
          ...txOpts,
        }),
      ]);

      const edges = recordRawRows([...byChildMat, ...bySapCode]);
      const nextFrontier = new Set<string>();
      for (const edge of edges) {
        if (!queriedChildren.has(edge.parentMaterial)) {
          nextFrontier.add(edge.parentMaterial);
        }
      }
      frontier = Array.from(nextFrontier);
    }

    const ancestorList = Array.from(allAncestorCodes);
    if (ancestorList.length > 0) {
      const siblingRows = await bomModel.findAll({
        where: { parent_material: ancestorList, data_source: CONTROLLED_SAP_DATA_SOURCE },
        ...txOpts,
      });
      recordRawRows(siblingRows);
    }
  }

  const allHeaders: unknown[] = [...downwardRawHeaders];
  const ancestorList = Array.from(allAncestorCodes);
  if (headerModel && ancestorList.length > 0) {
    const upHeaders = await headerModel.findAll({
      where: { material: ancestorList, data_source: CONTROLLED_SAP_DATA_SOURCE },
      ...txOpts,
    });
    for (const h of upHeaders) {
      if (isControlledSapRow(h)) allHeaders.push(h);
    }
  }

  const preferredHeaders = selectPreferredHeaders(
    allHeaders,
    rootMaterial,
    rootResolvedBomKey ?? undefined,
    effectivePlant,
  );
  const controlledEdgesByParent = buildFilteredEdgesByParent(
    collectedRows,
    preferredHeaders,
    rootMaterial,
    rootResolvedBomKey ?? undefined,
    effectivePlant,
  );

  for (const [parent, edges] of controlledEdgesByParent.entries()) {
    for (const edge of edges) {
      if (edge.childMaterial === parent) continue;
      let set = parentsByChild.get(edge.childMaterial);
      if (!set) {
        set = new Set<string>();
        parentsByChild.set(edge.childMaterial, set);
      }
      set.add(parent);
    }
  }

  return { parentsByChild, allAncestorCodes };
}

/**
 * Cycle-safe multi-level DFS BOM explosion (max 8 levels).
 */
export function explodeBomEdges(
  productSapCode: string,
  childrenOf: (material: string, plant?: string) => RawBomEdge[] | undefined,
  safeMaxDepth: number,
): BomExplosionSummary {
  const partAccMap = new Map<string, ExplodedPartAcc>();
  const cyclePaths: string[] = [];
  let cycleDetected = false;
  let depthTruncated = false;
  let maxDepthReached = 0;
  let totalBomLines = 0;

  function explodeDfs(
    children: RawBomEdge[] | undefined,
    parentQty: number,
    level: number,
    path: string[],
    pathSet: Set<string>,
  ): void {
    if (!children || children.length === 0) return;

    const nextLevel = level + 1;
    if (nextLevel > safeMaxDepth) {
      depthTruncated = true;
      return;
    }

    for (const edge of children) {
      totalBomLines += 1;
      const childCode = edge.childMaterial;

      if (pathSet.has(childCode)) {
        cycleDetected = true;
        if (cyclePaths.length < 20) {
          cyclePaths.push([...path, childCode].join(' -> '));
        }
        continue;
      }

      if (nextLevel > maxDepthReached) {
        maxDepthReached = nextLevel;
      }

      const accQty = parentQty * edge.qty;
      const grandChildren = childrenOf(childCode, edge.plant);
      const hasChildren = Boolean(grandChildren && grandChildren.length > 0);
      if (hasChildren && nextLevel >= safeMaxDepth) {
        depthTruncated = true;
      }

      const existing = partAccMap.get(childCode);
      if (existing) {
        existing.totalQtyPerUnit += accQty;
        if (nextLevel < existing.minLevel) existing.minLevel = nextLevel;
        if (hasChildren) existing.isAssembly = true;
      } else {
        partAccMap.set(childCode, {
          sapCode: childCode,
          minLevel: nextLevel,
          totalQtyPerUnit: accQty,
          unit: edge.unit,
          isAssembly: hasChildren,
        });
      }

      if (hasChildren && nextLevel < safeMaxDepth) {
        pathSet.add(childCode);
        path.push(childCode);
        explodeDfs(grandChildren, accQty, nextLevel, path, pathSet);
        path.pop();
        pathSet.delete(childCode);
      }
    }
  }

  explodeDfs(childrenOf(productSapCode), 1, 0, [productSapCode], new Set([productSapCode]));

  return {
    partAccMap,
    cycleDetected,
    cyclePaths,
    depthTruncated,
    maxDepthReached,
    totalBomLines,
  };
}
