import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type { TechTree } from '../src/shared/panels';
import type { Query } from '../src/server/database';
import { ARCHITECTURE_VIEWS } from '../src/shared/legacy/architecture-version';
import { CATALOG_LINES } from '../src/shared/legacy/catalog-version';

import organization from '../src/shared/default-organization.json';

const scriptRoot = fileURLToPath(new URL('.', import.meta.url));

interface CompatibilitySnapshot {
  lines: { lineId: string }[];
  plans: { line_id: string; table_contents?: unknown }[];
  architecture: Record<string, unknown>;
  catalog: { statuses: string[]; lines: Record<string, object> };
  market: { level: number; data: object }[];
  techTree?: TechTree;
  lineExtras?: { lineId: string; data: object }[];
}

const entry = `
  import { projectTechTree } from ${JSON.stringify(resolve(scriptRoot, 'tech-tree-projection.ts'))};
  import { callPlanningTool } from './server/modules/planning-mcp/service.ts';
  import { defaultMarketSource, getMarketCell, listMarketCells } from './server/modules/planning-mcp/markets.ts';
  import { projectPlanningLine } from './server/modules/planning/project.ts';
  import { planningRuntimeContext } from './server/modules/planning/runtime-context.ts';
  import architecture from './server/modules/planning-architecture/data/baseline.json';
  import catalog from './server/modules/planning-catalog/data/baseline.json';
  import { currentCompetitorBackground } from './server/modules/market/project.mjs';
  import { loadMarketPackages } from './api/market-data/_packages.ts';

  export async function capture(unsafe, factUnsafe = unsafe) {
    const db = { unsafe };
    const invoke = async (name, args) => (await callPlanningTool(db, {}, name, args)).structuredContent.result;
    const lines = await invoke('planning_list_lines', {});
    const units = await unsafe("SELECT line_id FROM planning.planning_lines WHERE is_active AND status <> 'archived'");
    const plans = await Promise.all(units.map(({ line_id }) => invoke('planning_get_plan', { line_id })));
    const lineExtras = await Promise.all(plans.filter(({ scope }) => scope === 'product_line').map(async (plan) => {
      const lineId = plan.line_id;
      const foundation = await invoke('planning_get_foundation', { line_id: lineId });
      const check = await invoke('planning_check', { line_id: lineId, draft: plan });
      const markets = [];
      let offset = 0;
      do {
        const page = await invoke('planning_list_markets', { line_id: lineId, offset, limit: 100 });
        markets.push(...page.rows);
        offset = page.nextOffset;
      } while (offset !== null);
      const { parameters, paths, marketChoices, newtypes, requirements } = projectPlanningLine(plan, planningRuntimeContext);
      const lineProjection = { parameters, paths: { rows: paths.rows }, foundation, marketChoices, newtypes, requirements };
      return { lineId, data: { foundation, check, markets, lineProjection } };
    }));
    const source = { ...defaultMarketSource, transaction: (callback) => callback({ unsafe: factUnsafe }) };
    const { values, context } = await loadMarketPackages(source.transaction, source.taxonomy,
      ['ontology', 'catalog-directory-products', 'competitor-product-links', 'product-price-specs']);
    const byDirectoryId = new Map(values['catalog-directory-products'].generatedCatalogDirectoryProducts.map(item => [item.id, item]));
    const specs = values['product-price-specs'].generatedFamilySpecKeys;
    const counterparts = new Map();
    for (const entry of values['competitor-product-links'].generatedCompetitorProductCounterparts) {
      const list = counterparts.get(entry[${JSON.stringify(organization.catalogIdField)}]) ?? [];
      list.push({
        id: entry.id, company: entry.companyName, model: entry.competitorModel || entry.competitorName,
        strength: entry.status !== '已确认' && entry.mismatchLevel === '高' ? '' : entry.strength,
        position: entry.status !== '已确认' && entry.mismatchLevel === '高' ? '疑似错配' : entry.position,
        status: entry.status,
      });
      counterparts.set(entry[${JSON.stringify(organization.catalogIdField)}], list);
    }
    const enrichedCatalog = { ...catalog, lines: Object.fromEntries(Object.entries(catalog.lines).map(([key, line]) => [
      key, { ...line, products: line.products.map(product => {
        const directory = byDirectoryId.get(product.id);
        if (!directory) return product;
        const keys = specs.filter(item => item.familyId === directory.familyCode).sort((a, b) => a.displayOrder - b.displayOrder);
        const core = keys.some(item => item.core) ? keys.filter(item => item.core) : keys.slice(0, 5);
        return { ...product, specs: core.map(item => ({
          key: item.key, label: item.label, values: (directory.specs ?? []).filter(spec => spec.key === item.key)
            .map(spec => spec.withheld ? '内部资料，未公开' : [spec.qualifier, spec.value, spec.unit ?? item.unit].filter(Boolean).join(' ')),
        })), counterparts: counterparts.get(directory.id) ?? [] };
      }) },
    ])) };
    const { applications, industries } = currentCompetitorBackground(context.ontology);
    const names = Object.fromEntries(values.ontology.generatedCompanyProductLines.map(({ code, name }) => [code, name]));
    const aliases = {
      application: Object.fromEntries(applications.map(({ code, name, label, sourceIds }) => [code, [name, label, ...sourceIds]])),
      industry: Object.fromEntries(industries.map(({ id, key }) => [id, [key]])),
    };
    const market = [];
    for (const level of [1, 2]) {
      const rows = [];
      let offset = 0;
      do {
        const page = await listMarketCells(db, { level, limit: 48, offset }, source);
        rows.push(...page.rows);
        offset = page.nextOffset;
        if (offset === null) {
          const { units, meta, notice } = page;
          const details = {};
          for (const { cell_key } of rows) {
            const cell = await getMarketCell(db, { level, cell_key }, source);
            const { solutions, segment_markets, competitors, row_only_competitors, other_allocated_companies, amount_rule } = cell;
            const companies = (list) => list?.map(({ company_id, name, presence, allocated_revenue_yi }) =>
              ({ company_id, name, presence, allocated_revenue_yi }));
            details[cell_key] = { solutions, segment_markets, competitors: companies(competitors),
              row_only_competitors: companies(row_only_competitors), other_allocated_companies: companies(other_allocated_companies), amount_rule };
          }
          market.push({ level, data: { rows, units, meta, notice, aliases, names, details } });
        }
      } while (offset !== null);
    }
    return { lines, plans, architecture, catalog: enrichedCatalog, market, lineExtras, techTree: projectTechTree(values.ontology) };
  }
`;

export async function loadCompatibilityExporter(checkout: string) {
  const temp = await mkdtemp('/var/tmp/planning-export-');
  try {
    await symlink(resolve(scriptRoot, '../../../node_modules'), resolve(temp, 'node_modules'), 'dir');
    const output = resolve(temp, 'projection.mjs');
    await build({
      stdin: { contents: entry, resolveDir: resolve(checkout), sourcefile: 'planning-compatibility.mjs' },
      outfile: output, bundle: true, platform: 'node', format: 'esm', packages: 'external', logLevel: 'silent',
      plugins: [{
        name: 'legacy-module-file-urls',
        setup(builder) {
          builder.onLoad({ filter: /\.(?:[cm]?js|ts)$/ }, async ({ path }) => ({
            contents: (await readFile(path, 'utf8')).replaceAll('import.meta.url', JSON.stringify(pathToFileURL(path).href)),
            loader: extname(path) === '.ts' ? 'ts' : 'js',
          }));
        },
      }],
    });
    const module = await import(pathToFileURL(output).href) as {
      capture: (source: Query, facts?: Query) => Promise<CompatibilitySnapshot>;
    };
    return { capture: module.capture, close: () => rm(temp, { recursive: true, force: true }) };
  } catch {
    await rm(temp, { recursive: true, force: true });
    throw new Error('COMPATIBILITY_EXPORTER_UNAVAILABLE');
  }
}

const projection = JSON.stringify;

export async function importCompatibility(query: Query, snapshot: CompatibilitySnapshot, legacyImport = false) {
  for (const line of snapshot.lines) {
    await query(`UPDATE planning.planning_lines SET mcp_index = $2::text::jsonb WHERE line_id = $1
      AND mcp_index IS DISTINCT FROM $2::text::jsonb`, [line.lineId, projection(line)]);
  }
  for (const { table_contents: _tableContents, ...plan } of snapshot.plans) {
    await query(`UPDATE planning.planning_lines SET mcp_plan = $2::text::jsonb WHERE line_id = $1
      AND mcp_plan IS DISTINCT FROM $2::text::jsonb`, [plan.line_id, projection(plan)]);
  }
  for (const { view, lineId } of ARCHITECTURE_VIEWS) {
    const nodes = snapshot.architecture[view];
    if (!Array.isArray(nodes)) throw new Error('ARCHITECTURE_BASELINE_MISSING');
    await query(`INSERT INTO planning.plan_architecture_versions AS dest (line_id, view, baseline, revision, ops, updated_at)
      SELECT line_id, $2, $3::text::jsonb, 0, '[]'::jsonb, CURRENT_TIMESTAMP FROM planning.planning_lines
      WHERE is_active AND status = 'active' AND (product_line_id = $1 OR covered_product_line_ids ? $1)
      ON CONFLICT (line_id, view) DO UPDATE SET baseline = EXCLUDED.baseline
      WHERE dest.baseline IS DISTINCT FROM EXCLUDED.baseline`, [lineId, view, projection(nodes)]);
  }
  for (const { code } of legacyImport ? CATALOG_LINES : []) {
    const line = snapshot.catalog.lines[code];
    if (!line) throw new Error('CATALOG_BASELINE_MISSING');
    await query(`INSERT INTO planning.plan_catalog_versions AS dest (line_id, product_line, baseline, revision, ops, updated_at)
      SELECT line_id, $1, $2::text::jsonb, 0, '[]'::jsonb, CURRENT_TIMESTAMP FROM planning.planning_lines
      WHERE is_active AND status = 'active' AND (product_line_id = $1 OR covered_product_line_ids ? $1)
      ON CONFLICT (line_id, product_line) DO UPDATE SET baseline = EXCLUDED.baseline
      WHERE dest.baseline IS DISTINCT FROM EXCLUDED.baseline`, [code, projection({ ...line, statuses: snapshot.catalog.statuses })]);
  }
  const assets = [
    ...(legacyImport && snapshot.techTree ? [{ key: 'tech-tree', title: '技术树', data: snapshot.techTree }] : []),
    ...snapshot.market.map(({ level, data }) => ({ key: `market-cells-${level}`, title: '市场总览', data })),
    ...(snapshot.lineExtras ?? []).map(({ lineId, data }) => ({ key: `line-extra-${lineId}`, title: '产品线兼容读取', data })),
  ];
  for (const { key, title, data } of assets) {
    await query(`INSERT INTO planning.plan_assets AS dest (kind, legacy_key, title, projection, updated_at)
      VALUES ('compatibility', $1, $2, $3::text::jsonb, CURRENT_TIMESTAMP)
      ON CONFLICT (kind, legacy_key) DO UPDATE SET projection = EXCLUDED.projection, updated_at = CURRENT_TIMESTAMP
      WHERE dest.projection IS DISTINCT FROM EXCLUDED.projection`, [key, title, projection(data)]);
  }
}
