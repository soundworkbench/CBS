import { CbbTrlScoreError, sanitizePlainText, toPlainRow } from './errors';

export const CONTROLLED_SAP_DATA_SOURCE = 'sap_live' as const;

export interface RawBomEdge {
  bomRowId: number | null;
  parentMaterial: string;
  childMaterial: string;
  qty: number;
  unit: string;
  bomKey: string | null;
  plant: string;
  seq: number;
}

export interface NormalizedHeader {
  bomKey: string;
  material: string;
  plant: string;
  bomNo: string;
  baseQty: number;
}

export interface RootSelectionContext {
  resolvedBomKey: string | null;
  resolvedPlant: string | null;
  effectivePlant: string | undefined;
}

export function normStr(value: unknown, maxLen = 128): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = sanitizePlainText(value).slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : null;
}

export function isControlledSapRow(raw: unknown): boolean {
  const p = toPlainRow(raw);
  return String(p.data_source ?? '').trim() === CONTROLLED_SAP_DATA_SOURCE;
}

function parsePositiveQty(value: unknown, fallback = 1): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function compareHeaders(
  a: NormalizedHeader,
  b: NormalizedHeader,
  preferredPlant?: string,
): number {
  if (preferredPlant) {
    const aHit = a.plant === preferredPlant ? 0 : 1;
    const bHit = b.plant === preferredPlant ? 0 : 1;
    if (aHit !== bHit) return aHit - bHit;
  }
  return (
    a.plant.localeCompare(b.plant) ||
    a.bomNo.localeCompare(b.bomNo) ||
    a.bomKey.localeCompare(b.bomKey)
  );
}

export function toBomEdge(raw: unknown): RawBomEdge | null {
  if (!isControlledSapRow(raw)) return null;
  const p = toPlainRow(raw);
  const parentMaterial = normStr(p.parent_material, 80) ?? normStr(p.product_id, 80);
  const childMaterial = normStr(p.child_material, 80) ?? normStr(p.sap_code, 80);
  // Retain direct self-reference edges (parentMaterial === childMaterial) so DFS flags cycleDetected=true!
  if (!parentMaterial || !childMaterial) {
    return null;
  }
  const bomRowId = Number.isFinite(Number(p.id)) ? Number(p.id) : null;
  return {
    bomRowId,
    parentMaterial,
    childMaterial,
    qty: parsePositiveQty(p.qty, 1),
    unit: normStr(p.unit, 24) ?? '件',
    bomKey: normStr(p.bom_key, 120),
    plant: normStr(p.plant, 32) ?? '',
    seq: Number.isFinite(Number(p.seq)) ? Number(p.seq) : 0,
  };
}

function parseSapHeaders(rawHeaders: readonly unknown[]): NormalizedHeader[] {
  const out: NormalizedHeader[] = [];
  for (const raw of rawHeaders) {
    if (!isControlledSapRow(raw)) continue;
    const p = toPlainRow(raw);
    const material = normStr(p.material, 80);
    const bomKey = normStr(p.bom_key, 120);
    if (!material || !bomKey) continue;
    out.push({
      bomKey,
      material,
      plant: normStr(p.plant, 32) ?? '',
      bomNo: normStr(p.bom_no, 32) ?? '',
      baseQty: parsePositiveQty(p.base_qty, 1),
    });
  }
  return out;
}

/**
 * Validates explicit root `bomKey` / `plant` requests with strict 404 on miss (never silent fallback)
 * and resolves the root BOM's actual plant to serve as the downstream default plant preference.
 */
export function resolveRootBomSelection(
  rootMaterial: string,
  rawHeaders: readonly unknown[],
  rawRows: readonly unknown[],
  requestedBomKey?: string,
  requestedPlant?: string,
): RootSelectionContext {
  const rootHeaders = parseSapHeaders(rawHeaders).filter((h) => h.material === rootMaterial);
  const rootEdges = rawRows
    .map(toBomEdge)
    .filter((e): e is RawBomEdge => e !== null && e.parentMaterial === rootMaterial);

  if (requestedBomKey) {
    const matchedHeader = rootHeaders.find(
      (h) => h.bomKey === requestedBomKey && (!requestedPlant || h.plant === requestedPlant),
    );
    const matchedEdge = rootEdges.find(
      (e) => e.bomKey === requestedBomKey && (!requestedPlant || e.plant === requestedPlant),
    );
    if (!matchedHeader && !matchedEdge) {
      throw new CbbTrlScoreError(
        'BOM_VARIANT_NOT_FOUND',
        404,
        `未找到整机 ${rootMaterial} 对应的受控 SAP BOM 版本（bomKey=${requestedBomKey}${requestedPlant ? `, plant=${requestedPlant}` : ''}）`,
        { productSapCode: rootMaterial, bomKey: requestedBomKey, plant: requestedPlant ?? null },
      );
    }
    const resolvedPlant = matchedHeader?.plant || matchedEdge?.plant || requestedPlant || null;
    return {
      resolvedBomKey: requestedBomKey,
      resolvedPlant,
      effectivePlant: resolvedPlant ?? undefined,
    };
  }

  if (requestedPlant) {
    const matchedHeaders = rootHeaders
      .filter((h) => h.plant === requestedPlant)
      .sort((a, b) => compareHeaders(a, b, requestedPlant));
    const matchedEdges = rootEdges.filter((e) => e.plant === requestedPlant);
    if (matchedHeaders.length === 0 && matchedEdges.length === 0) {
      throw new CbbTrlScoreError(
        'BOM_PLANT_NOT_FOUND',
        404,
        `未找到整机 ${rootMaterial} 在工厂 ${requestedPlant} 下的受控 SAP BOM`,
        { productSapCode: rootMaterial, plant: requestedPlant },
      );
    }
    const edgeBomKeys = Array.from(
      new Set(matchedEdges.map((e) => e.bomKey).filter((k): k is string => Boolean(k))),
    ).sort();
    return {
      resolvedBomKey: matchedHeaders[0]?.bomKey ?? edgeBomKeys[0] ?? null,
      resolvedPlant: requestedPlant,
      effectivePlant: requestedPlant,
    };
  }

  if (rootHeaders.length > 0) {
    const sorted = [...rootHeaders].sort((a, b) => compareHeaders(a, b));
    const chosen = sorted[0];
    return {
      resolvedBomKey: chosen.bomKey,
      resolvedPlant: chosen.plant || null,
      effectivePlant: chosen.plant || undefined,
    };
  }

  const edgeBomKeys = Array.from(
    new Set(rootEdges.map((e) => e.bomKey).filter((k): k is string => Boolean(k))),
  ).sort();
  const chosenKey = edgeBomKeys[0] ?? null;
  const chosenEdge = chosenKey
    ? rootEdges.find((e) => e.bomKey === chosenKey)
    : rootEdges[0];
  const resolvedPlant = chosenEdge?.plant || null;
  return {
    resolvedBomKey: chosenKey,
    resolvedPlant,
    effectivePlant: resolvedPlant ?? undefined,
  };
}

export function selectPreferredHeaders(
  rawHeaders: readonly unknown[],
  rootMaterial: string,
  requestedBomKey?: string,
  effectivePlant?: string,
): Map<string, NormalizedHeader> {
  const byMaterial = new Map<string, NormalizedHeader[]>();
  for (const hdr of parseSapHeaders(rawHeaders)) {
    const arr = byMaterial.get(hdr.material);
    if (arr) arr.push(hdr);
    else byMaterial.set(hdr.material, [hdr]);
  }

  const preferred = new Map<string, NormalizedHeader>();
  for (const [mat, list] of byMaterial.entries()) {
    list.sort((a, b) => compareHeaders(a, b, effectivePlant));
    if (mat === rootMaterial && requestedBomKey) {
      const exact = list.find((h) => h.bomKey === requestedBomKey);
      if (exact) {
        preferred.set(mat, exact);
        continue;
      }
    }
    preferred.set(mat, list[0]);
  }
  return preferred;
}

export function buildFilteredEdgesByParent(
  rawRows: readonly unknown[],
  preferredHeaders: ReadonlyMap<string, NormalizedHeader>,
  rootMaterial: string,
  requestedBomKey?: string,
  effectivePlant?: string,
): Map<string, RawBomEdge[]> {
  const grouped = new Map<string, RawBomEdge[]>();
  for (const raw of rawRows) {
    const edge = toBomEdge(raw);
    if (!edge) continue;
    const list = grouped.get(edge.parentMaterial);
    if (list) list.push(edge);
    else grouped.set(edge.parentMaterial, [edge]);
  }

  const result = new Map<string, RawBomEdge[]>();
  for (const [parent, edges] of grouped.entries()) {
    const preferredHeader = preferredHeaders.get(parent);
    const bomKeys = Array.from(
      new Set(edges.map((e) => e.bomKey).filter((k): k is string => Boolean(k))),
    ).sort();

    let chosenBomKey: string | null = null;
    if (parent === rootMaterial && requestedBomKey) {
      chosenBomKey = requestedBomKey;
    } else if (preferredHeader) {
      chosenBomKey = preferredHeader.bomKey;
    } else if (bomKeys.length > 1) {
      if (effectivePlant) {
        const plantKeys = Array.from(
          new Set(
            edges
              .filter((e) => e.plant === effectivePlant && e.bomKey)
              .map((e) => e.bomKey as string),
          ),
        ).sort();
        chosenBomKey = plantKeys[0] ?? bomKeys[0];
      } else {
        chosenBomKey = bomKeys[0];
      }
    } else if (bomKeys.length === 1) {
      chosenBomKey = bomKeys[0];
    }

    let selected: RawBomEdge[];
    if (chosenBomKey) {
      selected = edges.filter((e) => e.bomKey === chosenBomKey);
    } else if (effectivePlant && edges.some((e) => e.plant === effectivePlant)) {
      selected = edges.filter((e) => e.plant === effectivePlant);
    } else {
      selected = edges;
    }

    const baseQty = preferredHeader && preferredHeader.baseQty > 0 ? preferredHeader.baseQty : 1;
    if (baseQty !== 1) {
      selected = selected.map((e) => ({ ...e, qty: e.qty / baseQty }));
    }

    selected.sort((a, b) => a.seq - b.seq || (a.bomRowId ?? 0) - (b.bomRowId ?? 0));
    if (selected.length > 0) {
      result.set(parent, selected);
    }
  }
  return result;
}
