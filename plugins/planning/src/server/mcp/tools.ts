import { marketCells } from '../workbench/landscape';
import { isDeepStrictEqual } from 'node:util';
import { ARCHITECTURE_VIEWS, resolveArchitecture, type ArchNode, type ArchOp, type ResolvedNode } from '../../shared/legacy/architecture-version';
import {
  CATALOG_LINES, lineOfAlias, resolveCatalog,
  type CatalogBaseline, type CatalogOp, type ResolvedFamily, type ResolvedProduct, type ResolvedSeries,
} from '../../shared/legacy/catalog-version';
import type { Query, Row } from '../database';
import type { Identity } from './access';
import { McpFault } from './errors';
import definitions from './tool-definitions.json';
import { currentTargetTiers, planningYears, targetTierList } from './target-tiers';

for (const { inputSchema } of definitions) {
  const { view, product_line } = inputSchema.properties;
  if (product_line) Object.assign(product_line, { enum: CATALOG_LINES.map(item => item.code) });
  if (view) Object.assign(view, { enum: ARCHITECTURE_VIEWS.map(item => item.view) });
}
export const toolDefinitions = definitions;
const schemas = new Map(definitions.map(({ name, inputSchema }) => [name, inputSchema]));
type Rule = { type: string | string[]; minLength?: number; maxLength?: number; minimum?: number; maximum?: number; enum?: (string | number)[] };
type Args = Record<string, string | number | boolean | Row | null | undefined>;
type PlanLine = {
  line_id: string; product_line_id: string | null; covered_product_line_ids: string[];
  status: string; name: string; mcp_plan: Row | null;
};
type Version<Op, Base> = { revision: string | number; ops: Op[]; baseline: Base | null; updated_at: Date | string; updated_by: string | null };

const invalid = (message = '参数不符合工具定义') => new McpFault('INVALID_ARGUMENTS', message);
const missing = (message = '规划单元不存在') => new McpFault('NOT_FOUND', message, 404);
const unseeded = () => new McpFault('DATA_UNAVAILABLE', '规划数据暂不可用', 503);
const live = <T extends { change: string | null }>(rows: T[]) => rows.filter(({ change }) => change !== 'removed');
const preview = (note?: string) => note ? { note: note.length > 120 ? `${note.slice(0, 120)}…` : note } : {};

function input(name: string, args: unknown): Args {
  const schema = schemas.get(name);
  if (!schema) throw new McpFault('TOOL_NOT_FOUND', '未知工具', 404);
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw invalid();
  const properties = schema.properties as Record<string, Rule>;
  if (schema.required?.some((key) => !Object.hasOwn(args, key))) throw invalid();
  for (const [key, value] of Object.entries(args)) {
    const rule = Object.hasOwn(properties, key) ? properties[key] : undefined;
    if (!rule || (rule.enum && !rule.enum.includes(value))) throw invalid();
    const kind = Array.isArray(rule.type) ? rule.type[0] : rule.type;
    if (value === null && Array.isArray(rule.type) && rule.type.includes('null')) continue;
    const valid = kind === 'integer'
      ? Number.isSafeInteger(value) && value >= (rule.minimum ?? -Infinity) && value <= (rule.maximum ?? Infinity)
      : kind === 'string'
        ? typeof value === 'string' && value.length >= (rule.minLength ?? 0) && value.length <= (rule.maxLength ?? Infinity)
        : kind === 'object' ? !!value && typeof value === 'object' && !Array.isArray(value) : typeof value === 'boolean';
    if (!valid) throw invalid();
  }
  return args as Args;
}

async function lookupLine(query: Query, alias: Args[string]): Promise<PlanLine> {
  const token = String(alias).trim().toUpperCase();
  const [line] = await query<PlanLine>(`SELECT line_id, product_line_id, covered_product_line_ids, status, name, mcp_plan
    FROM planning.planning_lines WHERE is_active AND (
      upper(line_id) = $1 OR upper(record_id) = $1 OR product_line_id = $1 OR aliases ? $1
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(source_records) AS source
        WHERE $1 IN (upper(source->>'source_record_id'), upper(source->>'source_line_id'), upper(source->>'source_product_line_id')))
    ) ORDER BY position LIMIT 1`, [token]);
  if (!line) throw missing();
  if (line.status !== 'archived') return line;
  const [company] = await query<PlanLine>(`SELECT line_id, product_line_id, covered_product_line_ids, status, name, mcp_plan
    FROM planning.planning_lines WHERE is_active AND status = 'company' ORDER BY position LIMIT 1`);
  if (!company) throw missing();
  return company;
}

async function canEdit(query: Query, line: PlanLine, identity: Identity) {
  const [row] = await query<{ allowed: boolean }>(`SELECT EXISTS(SELECT 1 FROM planning.plan_line_owners
    WHERE union_id = $1 AND product_line_id IN ($2, $3)) AS allowed`, [identity.unionId, line.line_id, line.product_line_id]);
  return row.allowed;
}

const covered = (line: PlanLine) => new Set([...line.covered_product_line_ids, line.product_line_id]);
const versionMeta = <Op, Base>(row: Version<Op, Base>) => ({
  revision: Number(row.revision),
  updated_at: Number(row.revision) === 0 && !row.updated_by ? null : new Date(row.updated_at).toISOString(),
  updated_by: row.updated_by,
});

function node(item: ArchNode | ResolvedNode) {
  return {
    kind: item.kind, id: item.id, name: item.name, status: item.status, parent: item.parent, platforms: item.platforms,
    ...(item.links?.length ? { links: item.links } : {}),
    ...(item.estimate ? { estimate: item.estimate } : {}), ...preview(item.note),
    ...('change' in item && item.change ? { change: item.change, ...(item.was ? { was: item.was } : {}) } : {}),
  };
}

async function architecture(query: Query, identity: Identity, args: Args, diff: boolean) {
  const line = await lookupLine(query, args.line_id);
  if (line.status !== 'active') throw missing();
  const codes = covered(line);
  const views = ARCHITECTURE_VIEWS.filter(({ lineId }) => codes.has(lineId)).map(({ view }) => view);
  const view = args.view ?? (views.length === 1 ? views[0] : undefined);
  if (!views.some((item) => item === view)) throw invalid(`请指定架构视图：${views.join('、')}`);
  const [row] = await query<Version<ArchOp, ArchNode[]>>(`SELECT revision, ops, baseline, updated_at, updated_by
    FROM planning.plan_architecture_versions WHERE line_id = $1 AND view = $2`, [line.line_id, view]);
  if (!row?.baseline) throw unseeded();
  const base = { line_id: line.line_id, view };
  const select = (items: (ArchNode | ResolvedNode)[]) => items.filter((item) => args.kind === undefined || args.kind === item.kind).map(node);
  if (args.version === 'baseline') return { ...base, views, version: 'baseline', nodes: select(row.baseline) };
  const resolved = resolveArchitecture(row.baseline, row.ops);
  const summary = {
    ...base, ...versionMeta(row), counts: resolved.counts,
    changes: resolved.nodes.filter(({ change }) => change).map(node), stale: resolved.stale,
  };
  if (diff) return summary;
  return { ...summary, views, version: 'owner', can_edit: await canEdit(query, line, identity), ops: row.ops, nodes: select(live(resolved.nodes)) };
}

function changeOf(item: ResolvedFamily | ResolvedSeries | ResolvedProduct) {
  return item.change ? { change: item.change, ...(item.was ? { was: item.was } : {}) } : {};
}
const familyNode = (item: ResolvedFamily) => ({ code: item.code, name: item.name, ...preview(item.note), ...changeOf(item) });
const seriesNode = (item: ResolvedSeries) => ({ id: item.id, name: item.name, family: item.family, ...preview(item.note), ...changeOf(item) });
function product(item: CatalogBaseline['products'][number] | ResolvedProduct) {
  return {
    id: item.id, name: item.name, ...(item.code ? { code: item.code } : {}), family: item.family, series: item.series,
    status: item.status, origin: item.origin, ...preview(item.note),
    ...('tags' in item && item.tags.length ? { tags: item.tags } : {}),
    ...('maturity' in item && item.maturity ? { maturity: item.maturity } : {}),
    ...('change' in item ? changeOf(item) : {}),
  };
}

async function catalog(query: Query, identity: Identity, args: Args, diff: boolean) {
  const line = await lookupLine(query, args.line_id);
  const codes = covered(line);
  const productLines = CATALOG_LINES.map(({ code }) => code).filter((code) => codes.has(code));
  if (line.status !== 'active' || !productLines.length) throw missing();
  const productLine = args.product_line ?? (productLines.length === 1 ? productLines[0] : lineOfAlias(args.line_id));
  if (!productLines.some((code) => code === productLine)) throw invalid(`请指定产品线：${productLines.join('、')}`);
  const [row] = await query<Version<CatalogOp, CatalogBaseline & { statuses: string[] }>>(`SELECT revision, ops, baseline, updated_at, updated_by
    FROM planning.plan_catalog_versions WHERE line_id = $1 AND product_line = $2`, [line.line_id, productLine]);
  if (!row?.baseline) throw unseeded();
  const base = { line_id: line.line_id, product_line: productLine };
  const { statuses, families, series, products } = row.baseline;
  const select = <T extends { family: string }>(items: T[]) => items.filter((item) => args.family === undefined || args.family === item.family);
  const check = (items: { code: string }[]) => {
    if (args.family !== undefined && !items.some(({ code }) => code === args.family)) throw invalid('本线没有这个产品类');
  };
  const view = { product_lines: productLines, statuses };
  if (args.version === 'baseline') {
    check(families);
    return { ...base, ...view, version: 'baseline', families, series: select(series), products: select(products).map(product) };
  }
  const resolved = resolveCatalog(row.baseline, row.ops);
  const summary = {
    ...base, ...versionMeta(row), counts: resolved.counts,
    family_changes: resolved.families.filter(({ change }) => change).map(familyNode),
    series_changes: resolved.series.filter(({ change }) => change).map(seriesNode),
    changes: resolved.products.filter(({ change }) => change).map(product),
    stale: resolved.stale.map(({ refused: _refused, ...stale }) => stale),
  };
  if (diff) return summary;
  const liveFamilies = live(resolved.families);
  check(liveFamilies);
  return {
    ...summary, ...view, version: 'owner', can_edit: await canEdit(query, line, identity), ops: row.ops,
    families: liveFamilies.map(familyNode), series: select(live(resolved.series)).map(seriesNode), products: select(live(resolved.products)).map(product),
  };
}

type Axis = 'application' | 'industry';
type MarketRow = {
  cell_key: string; application_id: string; application_name: string; application_group_id?: string; application_group_name?: string;
  industry_id: string; industry_name: string; industry_group_id?: string; industry_group_name?: string;
  product_line_ids: string[]; coverage_gap?: boolean;
};
type MarketData = {
  rows: MarketRow[]; units: object; meta: object; notice: string;
  aliases?: Partial<Record<Axis, Record<string, string[]>>>; names?: Record<string, string>;
};
const equal = (value: string, candidate: string | undefined) => value.trim().toLowerCase() === candidate?.trim().toLowerCase();

function marketFilter(data: MarketData, axis: Axis, filter: Args[string]) {
  if (typeof filter !== 'string') return () => true;
  const groups = data.aliases?.[axis] ?? {};
  const groupKey = Object.keys(groups).find((id) => [id, ...groups[id]].some((value) => equal(filter, value)));
  const [id, group] = filter.split('@');
  const predicate = (row: MarketRow) => {
    const rowGroup = row[`${axis}_group_id`] ?? row[`${axis}_id`];
    if (groupKey) return rowGroup === groupKey;
    return (!group || equal(group, rowGroup)) && [row[`${axis}_id`], row[`${axis}_name`], rowGroup, row[`${axis}_group_name`]]
      .some((value) => equal(id, value));
  };
  if (!groupKey && !data.rows.some(predicate)) throw missing(axis === 'application' ? '没有这个应用' : '没有这个行业');
  return predicate;
}

async function market(query: Query, args: Args) {
  const level = args.level === 2 ? 2 : 1;
  if (level === 2 && args.gaps_only) throw invalid('gaps_only 只用于 level=1');
  const data = await marketCells<MarketData>(query, level);
  if (!data) throw unseeded();
  const matchesApp = marketFilter(data, 'application', args.application);
  const matchesIndustry = marketFilter(data, 'industry', args.industry);
  let lines: string[] | undefined;
  if (typeof args.line_id === 'string') {
    const token = args.line_id.trim().toUpperCase();
    if (/^L\d+$/.test(token)) lines = [token];
    else {
      const unit = await lookupLine(query, token);
      if (unit.status !== 'active') throw new McpFault('PRODUCT_LINE_REQUIRED', '该单元没有归属的市场格');
      lines = unit.covered_product_line_ids.length ? unit.covered_product_line_ids : unit.product_line_id ? [unit.product_line_id] : [];
    }
  }
  const all = data.rows.filter((cell) => matchesApp(cell) && matchesIndustry(cell)
    && (!args.gaps_only || cell.coverage_gap) && (!lines || cell.product_line_ids.some((id) => lines.includes(id))));
  const offset = Number(args.offset ?? 0);
  const rows = all.slice(offset, offset + Number(args.limit ?? 20));
  return {
    ...(level === 2 ? { level } : {}), rows, total: all.length,
    nextOffset: offset + rows.length < all.length ? offset + rows.length : null,
    ...(lines ? { product_lines: lines.map((id) => ({ id, name: data.names?.[id] ?? id })) } : {}),
    units: data.units, meta: data.meta, notice: data.notice,
  };
}

async function listLines(query: Query) {
  const rows = await query<{ line_id: string; record_id: string; planning_years: unknown; mcp_index: Row | null; owner_ids: string[] }>(`SELECT
    line_id, record_id, mcp_plan->'planning_years' AS planning_years, mcp_index,
    ARRAY(SELECT DISTINCT union_id FROM planning.plan_line_owners WHERE product_line_id = l.product_line_id ORDER BY union_id) AS owner_ids
    FROM planning.planning_lines l WHERE is_active AND status IN ('active', 'sales', 'research', 'function')
    ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, position`);
  const tiers = await currentTargetTiers(query, rows.map(({ line_id }) => line_id));
  const years = planningYears(rows[0]?.planning_years, rows[0]?.record_id ?? '');
  return rows.map(({ line_id, mcp_index, owner_ids }) => {
    if (!mcp_index) throw unseeded();
    return { ...mcp_index, targetTiers: targetTierList(tiers.get(line_id), years), ownerIds: owner_ids };
  });
}

type Cell = { v: unknown; src: string; name?: string; at?: string };
type StoredRow = { key: string; deleted?: boolean; cells: Record<string, Cell> };
async function getPlan(query: Query, args: Args) {
  const line = await lookupLine(query, args.line_id);
  if (!line.mcp_plan) throw unseeded();
  const tables = await query<{ section_number: string; table_index: number; revision: string; rows: StoredRow[] }>(`SELECT section_number,
    table_index, revision, rows FROM planning.plan_table_contents
    WHERE line_id = $1 AND scope = $2 ORDER BY section_number, table_index`, [line.line_id, line.mcp_plan.scope]);
  const table_contents = tables.filter(({ rows }) => rows.some((row) => !row.deleted && Object.values(row.cells ?? {}).some((cell) => String(cell?.v ?? '').trim()))).map((table) => ({
    section: table.section_number, table_index: table.table_index, revision: Number(table.revision),
    rows: table.rows.filter(({ deleted }) => !deleted).map(({ key, cells }) => ({
      key, cells: Object.fromEntries(Object.entries(cells ?? {}).map(([column, cell]) => [
        column, { value: cell.v, source: cell.src, by: cell.name ?? '', at: cell.at ?? '' },
      ])),
    })),
  }));
  const tiers = await currentTargetTiers(query, [line.line_id]);
  const years = planningYears(line.mcp_plan.planning_years, String(line.mcp_plan.record_id ?? ''));
  return { ...line.mcp_plan, target_tiers: targetTierList(tiers.get(line.line_id), years), table_contents };
}

type LineExtra = { foundation: Row; check: Row; markets: Row[] };

async function lineExtra(query: Query, lineId: string) {
  const [row] = await query<{ projection: LineExtra }>(
    "SELECT projection FROM planning.plan_assets WHERE kind = 'compatibility' AND legacy_key = $1", [`line-extra-${lineId}`],
  );
  if (!row?.projection) throw unseeded();
  return row.projection;
}

async function listSelectedMarkets(query: Query, args: Args) {
  let rows: Row[];
  if (args.line_id === undefined) {
    const lines = await query<{ line_id: string; markets: Row[] | null }>(`SELECT l.line_id, a.projection->'markets' AS markets
      FROM planning.planning_lines l
      LEFT JOIN planning.plan_assets a ON a.kind = 'compatibility' AND a.legacy_key = 'line-extra-' || l.line_id
      WHERE l.is_active AND l.status = 'active' ORDER BY l.position`);
    rows = lines.flatMap(({ markets }) => {
      if (!markets) throw unseeded();
      return markets;
    });
  } else {
    const line = await lookupLine(query, args.line_id);
    if (line.status === 'company') throw missing('产品线不存在');
    if (line.status !== 'active') throw new McpFault('PRODUCT_LINE_REQUIRED', '该单元没有细分市场格');
    rows = (await lineExtra(query, line.line_id)).markets;
  }
  const filters = {
    appRootId: args.app_root_id, applicationName: args.application_name,
    industryName: args.industry_name, industryRootName: args.industry_root_name,
  };
  const matches = rows.filter((row) => Object.entries(filters).every(([key, value]) => value === undefined || value === row[key]));
  const offset = Number(args.offset ?? 0);
  const page = matches.slice(offset, offset + Number(args.limit ?? 100));
  return {
    rows: page, total: matches.length, nextOffset: offset + page.length < matches.length ? offset + page.length : null,
    ...(matches.length ? {} : { notice: '本线负责人还没有选定细分市场。市场总览数据用 planning_list_market_cells 读取。' }),
  };
}

async function getFoundation(query: Query, args: Args) {
  const line = await lookupLine(query, args.line_id);
  if (line.status === 'active') return (await lineExtra(query, line.line_id)).foundation;
  if (line.status !== 'company') throw new McpFault('PRODUCT_LINE_REQUIRED', '请用 planning_get_plan 读取该单元正本');
  if (!line.mcp_plan) throw unseeded();
  const { target_tiers: _tiers, table_contents: _tables, ...record } = line.mcp_plan;
  return { scope: 'company', line_id: line.line_id, product_line_name: line.name, record };
}

async function checkCurrentPlan(query: Query, args: Args) {
  const line = await lookupLine(query, args.line_id);
  if (line.status !== 'active') throw new McpFault('PRODUCT_LINE_REQUIRED', '只有产品线可以核验草稿');
  if (!line.mcp_plan) throw unseeded();
  const draft = args.draft as Row;
  if ((draft.scope !== undefined && draft.scope !== 'product_line')
    || (draft.record_id !== undefined && draft.record_id !== line.mcp_plan.record_id)
    || (draft.product_line_id !== undefined && draft.product_line_id !== line.product_line_id)) {
    throw new McpFault('DRAFT_LINE_MISMATCH', '草稿与请求产品线不一致');
  }
  const comparable = ({ target_tiers: _tiers, table_contents: _tables, ...record }: Row) => record;
  if (!isDeepStrictEqual(comparable(draft), comparable(line.mcp_plan))) throw invalid('请提交从 planning_get_plan 读取的当前正本');
  return (await lineExtra(query, line.line_id)).check;
}

export async function invokeTool(query: Query, identity: Identity, name: string, values: unknown) {
  const args = input(name, values);
  switch (name) {
    case 'planning_list_lines': return listLines(query);
    case 'planning_get_plan': return getPlan(query, args);
    case 'planning_get_foundation': return getFoundation(query, args);
    case 'planning_list_markets': return listSelectedMarkets(query, args);
    case 'planning_check': return checkCurrentPlan(query, args);
    case 'planning_get_architecture': return architecture(query, identity, args, false);
    case 'planning_diff_architecture': return architecture(query, identity, args, true);
    case 'planning_get_catalog': return catalog(query, identity, args, false);
    case 'planning_diff_catalog': return catalog(query, identity, args, true);
    case 'planning_list_market_cells': return market(query, args);
    default: throw new McpFault('TOOL_NOT_FOUND', '未知工具', 404);
  }
}
