import type { MarketDetail, MarketGrid, TechTree } from '../../shared/panels';
import type { Query } from '../database';
import { WorkbenchError } from './errors';
import legacyTechTree from './default-tech-tree.json';

async function compatibilityAsset<T>(query: Query, key: string) {
  const [asset] = await query<{ projection: T }>(
    "SELECT projection FROM planning.plan_assets WHERE kind = 'compatibility' AND legacy_key = $1", [key],
  );
  return asset?.projection ?? null;
}

export async function marketCells<T = MarketGrid>(query: Query, level: 1 | 2) {
  const [asset] = await query<{ projection: T }>(
    "SELECT projection - 'details' AS projection FROM planning.plan_assets WHERE kind = 'compatibility' AND legacy_key = $1",
    [`market-cells-${level}`],
  );
  return asset?.projection ?? null;
}

function marketAssetCell(query: Query, level: 1 | 2, cell: string) {
  return query<{ detail: MarketDetail }>(`SELECT row.value || coalesce(a.projection->'details'->$2, '{}'::jsonb) AS detail
    FROM planning.plan_assets a CROSS JOIN LATERAL jsonb_array_elements(a.projection->'rows') AS row(value)
    WHERE a.kind = 'compatibility' AND a.legacy_key = $1 AND row.value->>'cell_key' = $2`, [`market-cells-${level}`, cell]);
}

export async function marketDetail(query: Query, level: 1 | 2, cell: string): Promise<MarketDetail> {
  const [row] = await marketAssetCell(query, level, cell);
  if (!row) throw new WorkbenchError(404, '市场格不存在');
  const detail = row.detail;
  if (level === 2 && detail.parent_cell_key) {
    const [parent] = await marketAssetCell(query, 1, detail.parent_cell_key);
    return { ...detail, parentCompetitors: parent?.detail.competitors };
  }
  return detail;
}

export async function techTree(query: Query) {
  return await compatibilityAsset<TechTree>(query, 'tech-tree') ?? legacyTechTree as TechTree;
}
