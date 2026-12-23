import type { Database } from '@nocobase/database';
import type { BomSubstituteRecord, SubstituteScope } from '../../shared/bom-substitute/index';
import { BomSubstituteServiceError, buildTxOpts } from './errors';
import { normalizeOptionalString, toPlain } from './schemas';

export const MAX_WHERE_USED_ANCESTOR_DEPTH = 6;
const MAX_ANCESTOR_NODES = 200;

export function validateEffectiveRange(
  from: string | null | undefined,
  to: string | null | undefined,
): void {
  if (!from || !to) return;
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
    throw new BomSubstituteServiceError('INVALID_EFFECTIVE_RANGE', 400, '生效日期格式无效');
  }
  if (toMs < fromMs) {
    throw new BomSubstituteServiceError(
      'INVALID_EFFECTIVE_RANGE',
      400,
      '生效截止日期不得早于生效起始日期',
    );
  }
}

export function hasPathInSubstituteGraph(
  edges: ReadonlyArray<{ primary_sap_code: string; substitute_sap_code: string }>,
  startNode: string,
  targetNode: string,
): boolean {
  const adj = new Map<string, string[]>();
  for (const edge of edges) {
    const list = adj.get(edge.primary_sap_code);
    if (list) list.push(edge.substitute_sap_code);
    else adj.set(edge.primary_sap_code, [edge.substitute_sap_code]);
  }
  const visited = new Set<string>([startNode]);
  const queue: string[] = [startNode];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of adj.get(current) ?? []) {
      if (next === targetNode) return true;
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

export function filterDomainEdgesForCycleCheck(
  allRows: BomSubstituteRecord[],
  scope: SubstituteScope,
  parentSapCode: string | null,
  excludeId?: number,
): BomSubstituteRecord[] {
  return allRows.filter((row) => {
    if (row.status === 'retired') return false;
    if (excludeId !== undefined && row.id === excludeId) return false;
    if (scope === 'global_part') return true;
    return row.scope === 'global_part' || row.parent_sap_code === parentSapCode;
  });
}

/**
 * Cycle-safe multi-level upward Where-Used BFS across SAP single-level BOM rows (`rd_plm_bom_rows`),
 * using indexed `child_material` and `sap_code` `IN` lookups (never full-table scan) up to maxDepth=6.
 */
export async function findBomAncestorsMap(
  db: Database,
  seedCodes: readonly string[],
  options: { maxDepth?: number; transaction?: unknown } = {},
): Promise<Map<string, string[]>> {
  const maxDepth = Math.min(Math.max(options.maxDepth ?? MAX_WHERE_USED_ANCESTOR_DEPTH, 1), 10);
  const txOpts = buildTxOpts(options.transaction);
  const result = new Map<string, string[]>();
  const uniqueSeeds = Array.from(new Set(seedCodes.map((s) => s.trim()).filter(Boolean)));
  for (const s of uniqueSeeds) result.set(s, []);
  if (uniqueSeeds.length === 0) return result;

  const bomCol = db.getCollection('rd_plm_bom_rows');
  if (!bomCol?.model) return result;

  const parentsByChild = new Map<string, Set<string>>();
  const queriedChildren = new Set<string>();
  let frontier = [...uniqueSeeds];

  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const batch = frontier.filter((c) => !queriedChildren.has(c));
    if (batch.length === 0) break;
    for (const c of batch) queriedChildren.add(c);

    const [byChildMat, bySapCode] = await Promise.all([
      bomCol.model.findAll({ where: { child_material: batch }, ...txOpts }),
      bomCol.model.findAll({ where: { sap_code: batch }, ...txOpts }),
    ]);

    const nextFrontier = new Set<string>();
    for (const raw of [...byChildMat, ...bySapCode]) {
      const plain = toPlain(raw);
      const childKeys = [
        normalizeOptionalString(plain.child_material, 80),
        normalizeOptionalString(plain.sap_code, 80),
      ].filter((v): v is string => v !== null);
      const parentKeys = [
        normalizeOptionalString(plain.parent_material, 80),
        normalizeOptionalString(plain.product_id, 80),
      ].filter((v): v is string => v !== null);

      for (const child of childKeys) {
        if (!queriedChildren.has(child)) continue;
        let pSet = parentsByChild.get(child);
        if (!pSet) {
          pSet = new Set<string>();
          parentsByChild.set(child, pSet);
        }
        for (const parent of parentKeys) {
          if (parent === child) continue;
          pSet.add(parent);
          if (!queriedChildren.has(parent)) {
            nextFrontier.add(parent);
          }
        }
      }
    }
    frontier = Array.from(nextFrontier).slice(0, MAX_ANCESTOR_NODES);
  }

  for (const seed of uniqueSeeds) {
    const visited = new Set<string>([seed]);
    const ancestors: string[] = [];
    let levelNodes = [seed];
    for (
      let d = 0;
      d < maxDepth && levelNodes.length > 0 && ancestors.length < MAX_ANCESTOR_NODES;
      d++
    ) {
      const nextLevel: string[] = [];
      for (const node of levelNodes) {
        for (const parent of parentsByChild.get(node) ?? []) {
          if (visited.has(parent)) continue;
          visited.add(parent);
          ancestors.push(parent);
          nextLevel.push(parent);
          if (ancestors.length >= MAX_ANCESTOR_NODES) break;
        }
        if (ancestors.length >= MAX_ANCESTOR_NODES) break;
      }
      levelNodes = nextLevel;
    }
    result.set(seed, ancestors);
  }

  return result;
}

export async function findBomAncestors(
  db: Database,
  sapCode: string,
  options: { maxDepth?: number; transaction?: unknown } = {},
): Promise<string[]> {
  const map = await findBomAncestorsMap(db, [sapCode], options);
  return map.get(sapCode.trim()) ?? [];
}
