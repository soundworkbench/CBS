import { ARCHITECTURE_VIEWS, resolveArchitecture, type ArchNode, type ArchOp } from '../../shared/legacy/architecture-version';
import { resolveCatalog, type CatalogBaseline, type CatalogOp } from '../../shared/legacy/catalog-version';
import type { Architecture, Catalog, CatalogReference, CbbShelf, CompanyArchitecture } from '../../shared/panels';
import type { ShelfSearch } from './cbb';
import type { Query } from '../database';
import { unavailableReferences, type PlanningReferences } from '../ontology';
import { searchContactPatterns } from './search-visibility';
import { readPlatformProductLines } from './platform-lines';

type Version<Base, Op> = { baseline: Base; ops: Op[]; revision: number | string };

function architectureVersions(query: Query, views: readonly string[]) {
  return query<Version<ArchNode[], ArchOp> & { view: string }>(`SELECT DISTINCT ON (v.view) v.view, v.baseline, v.ops, v.revision
    FROM planning.plan_architecture_versions v JOIN planning.planning_lines l USING (line_id)
    WHERE l.is_active AND l.status = 'active' AND v.view = ANY($1::text[]) AND v.baseline IS NOT NULL
    ORDER BY v.view, l.position, l.line_id`, [views]);
}

export async function architectureProjection(references: PlanningReferences, rows: Version<ArchNode[], ArchOp>[], codes?: string[]) {
  const labels = new Map<string, { name: string; productCount?: number }>();
  const ids = new Set<string>();
  for (const row of rows) {
    for (const item of [...row.baseline, ...row.ops]) if (item.kind === 'cbb') ids.add(item.id);
  }
  if (rows.length) {
    for (const item of await references.productLabels?.(codes) ?? []) labels.set(item.kind + ':' + item.id, item);
    const tech = await references.techTree?.();
    for (const platform of tech?.tree.platforms ?? []) {
      labels.set('tech_platform:' + platform.id, platform);
      if (!labels.has('platform:' + platform.id)) labels.set('platform:' + platform.id, platform);
    }
    for (const domain of tech?.tree.domains ?? []) {
      for (const item of domain.technologies) {
        labels.set('core_tech:' + item.id, item);
        for (const child of item.subtechnologies) labels.set('core_tech:' + child.id, child);
      }
    }
    if (ids.size) {
      for (const part of await references.componentLabels?.([...ids]) ?? []) {
        labels.set('cbb:' + part.id, { name: part.name, productCount: tech?.componentCounts.get(part.id) });
      }
    }
  }
  function hydrate<T extends ArchNode>(node: T): T {
    const label = labels.get(node.kind + ':' + node.id);
    return label ? { ...node, name: label.name, productCount: label.productCount } : node;
  }
  return (item: Version<ArchNode[], ArchOp>) => {
    const baseline = item.baseline.map(hydrate);
    const ops = item.ops.filter(op => op.op !== 'rename' || !labels.has(op.kind + ':' + op.id));
    const owner = resolveArchitecture(baseline, ops);
    owner.nodes = owner.nodes.map(hydrate);
    return { baseline, owner, revision: Number(item.revision) };
  };
}

export async function architecture(query: Query, view: string, references = unavailableReferences, code?: string): Promise<Architecture> {
  const rows = await architectureVersions(query, [view]);
  const project = await architectureProjection(references, rows, code ? [code] : undefined);
  return rows.length ? project(rows[0]) : null;
}

export async function companyArchitecture(query: Query, references = unavailableReferences): Promise<CompanyArchitecture> {
  const lines = await readPlatformProductLines(query);
  const views = (lines.length ? lines : ARCHITECTURE_VIEWS).map(({ view }) => view);
  const rows = await architectureVersions(query, views);
  const byView = new Map(rows.map(row => [row.view, row]));
  const ordered = views.flatMap(view => byView.get(view) ?? []);
  const project = await architectureProjection(references, ordered, lines.map(line => line.code));
  return ordered.map((item) => ({ view: item.view, architecture: project(item) }));
}

export async function catalog(query: Query, productLine: string, references = unavailableReferences, codes?: string[]): Promise<Catalog> {
  const current = await references.catalog?.(productLine, codes);
  if (current) return current;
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
    references.lookup('rd_products', 'planning_product_id', key),
    references.lookup('rd_products', 'product_code', code || key),
  ]);
  const models = [...new Map([...ontologyKey.rows, ...ontologyCode?.rows ?? []]
    .filter((row) => !row.expired_at && !row.invalid_at).map((row) => [row.entity_id, row])).values()];
  const id = models[0]?.entity_id;
  const crosswalk = id ? await references.lookup('ont_entity_urn_crosswalk', 'entity_id', id) : null;
  const nodes = [...new Map([...rdKey.rows, ...rdCode?.rows ?? []].map((row) => [row.product_code, row])).values()];
  const rdNodes = await Promise.all(nodes.map(async node => {
    const versions = node.id ? await references.lookup('rd_product_versions', 'product_id', String(node.id)) : null;
    return { key: node.product_code ?? '', name: node.display_name ?? '', sap: node.primary_sap_code ?? null,
      versions: versions?.rows.flatMap(row => row.version_code ? [row.version_code] : []) ?? [] };
  }));
  const parents = [...new Set([...models.map(({ sap_code }) => sap_code), ...nodes.map(({ primary_sap_code }) => primary_sap_code)]
    .filter((value): value is string => Boolean(value)))];
  const shelf = parents.length ? await references.coreCbb?.(parents) : undefined;
  const cbb = (shelf?.items ?? []).flatMap(({ sap, name }) => sap ? [{ name, sap }] : []);
  return {
    cbb, ontologyAvailable: ontologyKey.available || !!ontologyCode?.available, rdAvailable: rdKey.available || !!rdCode?.available,
    urn: crosswalk?.rows.find((row) => row.is_primary)?.urn ?? crosswalk?.rows[0]?.urn ?? null,
    models: models.map((model) => ({ code: model.model_code ?? '', status: model.status ?? '', sap: model.sap_code ?? null })),
    rdNodes,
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
