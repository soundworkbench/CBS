import { ARCHITECTURE_VIEWS, resolveArchitecture, type ArchNode, type ArchOp } from '../../shared/legacy/architecture-version';
import { resolveCatalog, type CatalogBaseline, type CatalogOp } from '../../shared/legacy/catalog-version';
import type { Architecture, Catalog, CatalogReference, CbbShelf, CompanyArchitecture } from '../../shared/panels';
import type { ShelfSearch } from './cbb';
import type { Query } from '../database';
import type { PlanningReferences } from '../ontology';
import { searchContactPatterns } from './search-visibility';

type Version<Base, Op> = { baseline: Base; ops: Op[]; revision: number | string };

function architectureVersions(query: Query, views: readonly string[]) {
  return query<Version<ArchNode[], ArchOp> & { view: string }>(`SELECT DISTINCT ON (v.view) v.view, v.baseline, v.ops, v.revision
    FROM planning.plan_architecture_versions v JOIN planning.planning_lines l USING (line_id)
    WHERE l.is_active AND l.status = 'active' AND v.view = ANY($1::text[]) AND v.baseline IS NOT NULL
    ORDER BY v.view, l.position, l.line_id`, [views]);
}

function architectureVersion(item: Version<ArchNode[], ArchOp>) {
  return { baseline: item.baseline, owner: resolveArchitecture(item.baseline, item.ops), revision: Number(item.revision) };
}

export async function architecture(query: Query, view: string): Promise<Architecture> {
  const [item] = await architectureVersions(query, [view]);
  return item ? architectureVersion(item) : null;
}

export async function companyArchitecture(query: Query): Promise<CompanyArchitecture> {
  const rows = await architectureVersions(query, ARCHITECTURE_VIEWS.map(({ view }) => view));
  return rows.map((item) => ({ view: item.view, architecture: architectureVersion(item) }));
}

export async function catalog(query: Query, productLine: string): Promise<Catalog> {
  const [item] = await query<Version<CatalogBaseline, CatalogOp>>(`SELECT v.baseline, v.ops, v.revision
    FROM planning.plan_catalog_versions v JOIN planning.planning_lines l USING (line_id)
    WHERE l.is_active AND l.status = 'active' AND v.product_line = $1 AND v.baseline IS NOT NULL
    ORDER BY l.position, l.line_id LIMIT 1`, [productLine]);
  return item ? {
    ...resolveCatalog(item.baseline, item.ops), baseline: resolveCatalog(item.baseline, []),
  } : null;
}

export async function productReference(references: PlanningReferences, { key, code }: { key: string; code: string }): Promise<CatalogReference> {
  const [ontologyKey, ontologyCode, rdKey, rdCode] = await Promise.all([
    references.lookup('ont_product_models', 'planning_node_key', key),
    code ? references.lookup('ont_product_models', 'model_code', code) : null,
    references.lookup('rd_product_tree_nodes', 'node_key', key),
    code ? references.lookup('rd_product_tree_nodes', 'model_code', code) : null,
  ]);
  const models = [...new Map([...ontologyKey.rows, ...ontologyCode?.rows ?? []]
    .filter((row) => !row.expired_at && !row.invalid_at).map((row) => [row.entity_id, row])).values()];
  const id = models[0]?.entity_id;
  const crosswalk = id ? await references.lookup('ont_entity_urn_crosswalk', 'entity_id', id) : null;
  const nodes = [...new Map([...rdKey.rows, ...rdCode?.rows ?? []].map((row) => [row.node_key, row])).values()];
  const parents = [...new Set([...models.map(({ sap_code }) => sap_code), ...nodes.map(({ sap_code }) => sap_code)]
    .filter((value): value is string => Boolean(value)))];
  const shelf = parents.length ? await references.coreCbb?.(parents) : undefined;
  const cbb = (shelf?.items ?? []).flatMap(({ sap, name }) => sap ? [{ name, sap }] : []);
  return {
    cbb, ontologyAvailable: ontologyKey.available || !!ontologyCode?.available, rdAvailable: rdKey.available || !!rdCode?.available,
    urn: crosswalk?.rows.find((row) => row.is_primary)?.urn ?? crosswalk?.rows[0]?.urn ?? null,
    models: models.map((model) => ({ code: model.model_code ?? '', status: model.status ?? '', sap: model.sap_code ?? null })),
    rdNodes: nodes.map((node) => ({ key: node.node_key ?? '', name: node.name ?? '', sap: node.sap_code ?? null })),
  };
}

export async function cbb(query: Query, references: PlanningReferences, search?: ShelfSearch): Promise<CbbShelf> {
  const live = await references.coreCbb?.(undefined, search);
  if (live?.available) return live;
  const nodes = await query<{ id: string; name: string; status: string }>(`WITH shelf AS (
    SELECT DISTINCT node->>'id' AS id, node->>'name' AS name, coalesce(node->>'status', '') AS status
    FROM planning.plan_architecture_versions v JOIN planning.planning_lines l USING (line_id)
    CROSS JOIN LATERAL jsonb_array_elements(v.baseline) AS node
    WHERE l.is_active AND l.status = 'active' AND node->>'kind' = 'cbb'
    ORDER BY name, id LIMIT 30
  ) SELECT * FROM shelf WHERE $1::text IS NULL OR (
    (name ILIKE $1 OR id ILIKE $1) AND id !~ ALL($3::text[]) AND btrim(name) <> '' AND left(btrim(name), 100) !~ ALL($3::text[])
  ) ORDER BY name, id LIMIT $2`, [search?.pattern ?? null, search?.limit ?? 30, searchContactPatterns]);
  return { available: false, items: nodes.map(({ id, name, status }) => ({
    id, name, sap: null, category: '规划基线', grade: status, finished: null, boms: null,
  })) };
}
