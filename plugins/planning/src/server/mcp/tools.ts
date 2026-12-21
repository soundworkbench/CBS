import { marketCells, marketDetail } from '../workbench/landscape';
import { editor, readLine, saveTable, type Actor } from '../workbench/annual';
import { annualLock } from '../workbench/annual-state';
import { edits, line, revision, section, tableIndex } from '../workbench/table-input';
import { z } from 'zod';
import { readAnnualChapter } from '../workbench/review';
import { WorkbenchError } from '../workbench/errors';
import { isDeepStrictEqual } from 'node:util';
import { ARCHITECTURE_VIEWS, type ArchNode, type ArchOp, type ResolvedNode } from '../../shared/legacy/architecture-version';
import { CATALOG_LINES, lineOfAlias, type ResolvedProduct } from '../../shared/legacy/catalog-version';
import { architectureProjection, catalog as readCatalog } from '../workbench/products';
import { directPlanningReferences, type PlanningReferences } from '../ontology';
import type { Database, Query, Row } from '../database';
import type { Identity } from './access';
import { McpFault } from './errors';
import { method, template } from './guidance';
import definitions from './tool-definitions.json';
import { currentTargetTiers, planningYears, targetTierList } from './target-tiers';

for (const { inputSchema } of definitions) {
  const { view, product_line } = inputSchema.properties;
  if (product_line) Object.assign(product_line, { enum: CATALOG_LINES.map(item => item.code) });
  if (view) Object.assign(view, { enum: ARCHITECTURE_VIEWS.map(item => item.view) });
}
export const toolDefinitions = definitions;
const schemas = new Map(definitions.filter(def => def.annotations.readOnlyHint).map(({ name, inputSchema }) => [name, inputSchema]));
type Rule = { type: string | string[]; minLength?: number; maxLength?: number; minimum?: number; maximum?: number; enum?: (string | number)[]; pattern?: string };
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
        ? typeof value === 'string' && value.trim().length >= (rule.minLength ?? 0) && value.length <= (rule.maxLength ?? Infinity)
          && (!rule.pattern || new RegExp(rule.pattern).test(value))
        : kind === 'object' ? !!value && typeof value === 'object' && !Array.isArray(value) : typeof value === 'boolean';
    if (!valid) throw invalid();
  }
  return { ...args } as Args;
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
    ...(item.productCount !== undefined ? { productCount: item.productCount } : {}),
    ...(item.estimate ? { estimate: item.estimate } : {}), ...preview(item.note),
    ...('change' in item && item.change ? { change: item.change, ...(item.was ? { was: item.was } : {}) } : {}),
  };
}

async function architecture(query: Query, references: PlanningReferences, args: Args, diff: boolean) {
  const line = await lookupLine(query, args.line_id);
  if (line.status !== 'active') throw missing();
  const codes = covered(line);
  const views = ARCHITECTURE_VIEWS.filter(({ lineId }) => codes.has(lineId)).map(({ view }) => view);
  const view = args.view ?? (views.length === 1 ? views[0] : undefined);
  if (!views.some((item) => item === view)) throw invalid(`请指定架构视图：${views.join('、')}`);
  const [row] = await query<Version<ArchOp, ArchNode[]>>(`SELECT revision, ops, baseline, updated_at, updated_by
    FROM planning.plan_architecture_versions WHERE line_id = $1 AND view = $2`, [line.line_id, view]);
  if (!row?.baseline) throw unseeded();
  const item = { ...row, baseline: row.baseline };
  const project = await architectureProjection(references, [item]);
  const { baseline, owner: resolved } = project(item);
  const base = { line_id: line.line_id, view, can_edit: false, ops: [] };
  const select = (items: (ArchNode | ResolvedNode)[]) => items.filter((item) => args.kind === undefined || args.kind === item.kind).map(node);
  if (args.version === 'baseline') return { ...base, views, version: 'baseline', nodes: select(baseline) };
  const summary = {
    ...base, ...versionMeta(row), counts: resolved.counts,
    changes: resolved.nodes.filter(({ change }) => change).map(node), stale: resolved.stale,
  };
  if (diff) return summary;
  return { ...summary, views, version: 'owner', nodes: select(live(resolved.nodes)) };
}

function product(item: ResolvedProduct) {
  return {
    id: item.id, name: item.name, ...(item.code ? { code: item.code } : {}), family: item.family, series: item.series,
    status: item.status, origin: item.origin, ...preview(item.note),
    ...(item.tags.length ? { tags: item.tags } : {}), ...(item.maturity ? { maturity: item.maturity } : {}),
  };
}

async function catalog(query: Query, references: PlanningReferences, args: Args, diff: boolean) {
  const line = await lookupLine(query, args.line_id);
  const codes = covered(line);
  const productLines = CATALOG_LINES.map(({ code }) => code).filter((code) => codes.has(code));
  if (line.status !== 'active' || !productLines.length) throw missing();
  const productLine = args.product_line ?? (productLines.length === 1 ? productLines[0] : lineOfAlias(args.line_id));
  if (!productLines.some((code) => code === productLine)) throw invalid(`请指定产品线：${productLines.join('、')}`);
  const current = await readCatalog(query, String(productLine), references);
  if (!current) throw unseeded();
  const base = {
    line_id: line.line_id, product_line: productLine, ssot_owner: 'rd', version: 'ssot',
    source: current.baseline ? 'planning_archive' : 'rd', can_edit: false, ops: [],
    revision: 0, updated_by: null, updated_at: null,
    counts: { added: 0, removed: 0, changed: 0, stale: 0, total: 0 },
    family_changes: [], series_changes: [], changes: [], stale: [],
  };
  if (diff) return { ...base, deprecated_notice: '产品目录由产品工作台统一维护，规划工作台不再保留独立版本。' };
  const families = live(current.families);
  if (args.family !== undefined && !families.some(item => item.code === args.family)) throw invalid('本线没有这个产品类');
  const select = <T extends { family: string }>(items: T[]) => items.filter(item => args.family === undefined || args.family === item.family);
  const products = live(current.products);
  return {
    ...base, product_lines: productLines, statuses: [...new Set(products.map(item => item.status))],
    families: families.map(({ code, name, note }) => ({ code, name, ...preview(note) })),
    series: select(live(current.series)).map(({ id, name, family, note }) => ({ id, name, family, ...preview(note) })),
    products: select(products).map(product),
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

async function getMarketCell(query: Query, args: Args) {
  const level = args.level === 2 ? 2 : 1;
  if (typeof args.cell_key === 'string') {
    if (args.application !== undefined || args.industry !== undefined || args.cell_key.split('|').some(part => !part.trim())) {
      throw invalid('请单独指定有效的 cell_key');
    }
    return marketDetail(query, level, args.cell_key.trim());
  }
  if (!args.application || !args.industry) throw invalid('请指定 cell_key 或同时指定应用和行业');
  const { rows, total } = await market(query, { ...args, limit: 1 });
  if (!total) throw missing('市场格不存在');
  if (total > 1) throw invalid('匹配多个市场格，请指定 cell_key');
  return marketDetail(query, level, rows[0].cell_key);
}

async function getCells(query: Query, actor: Actor, args: Args) {
  const line = await readLine(query, String(args.line_id).trim());
  const chapter = await readAnnualChapter(query, actor, line, String(args.section));
  const tables = chapter.tables.filter(table => args.table === undefined || table.index === args.table);
  if (args.table !== undefined && !tables.length) throw missing('表格不存在');
  return {
    line_id: line.id, scope: line.scope, section: chapter.number, title: chapter.title, status: chapter.status,
    tables: tables.map(({ index, name, columns, revision, editable, free, rows }) => ({
      table: index, name, columns, revision, editable, can_add_row: editable && free,
      rows: rows.map(row => ({
        key: row.key,
        cells: row.cells.map((value, col) => ({
          value, source: row.marks[col]?.source ?? (row.calculated ? 'calculated' : 'base'), locked: row.locked[col],
        })),
      })),
    })),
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
async function getPlan(query: Query, line: Pick<PlanLine, 'line_id' | 'mcp_plan'>) {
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

async function checkCurrentPlan(query: Query, line: Pick<PlanLine, 'line_id' | 'product_line_id' | 'status' | 'mcp_plan'>, draft: Row) {
  if (line.status !== 'active') throw new McpFault('PRODUCT_LINE_REQUIRED', '只有产品线可以核验草稿');
  if (!line.mcp_plan) throw unseeded();
  if ((draft.scope !== undefined && draft.scope !== 'product_line')
    || (draft.record_id !== undefined && draft.record_id !== line.mcp_plan.record_id)
    || (draft.product_line_id !== undefined && draft.product_line_id !== line.product_line_id)) {
    throw new McpFault('DRAFT_LINE_MISMATCH', '草稿与请求产品线不一致');
  }
  const comparable = ({ target_tiers: _tiers, table_contents: _tables, ...record }: Row) => record;
  if (!isDeepStrictEqual(comparable(draft), comparable(line.mcp_plan))) throw invalid('请提交从 planning_get_plan 读取的当前正本');
  return (await lineExtra(query, line.line_id)).check;
}

const draftInput = z.object({ line_id: line, draft: z.record(z.unknown()) }).strict();
const passedCheck = z.object({
  validation: z.object({ ok: z.literal(true) }),
  checks: z.array(z.object({ result: z.enum(['通过', '提示', '不适用']) })),
});

async function submitDraft(db: Database, actor: Actor & { id: string }, args: z.infer<typeof draftInput>) {
  return db.transaction(async query => {
    await query("SELECT pg_advisory_xact_lock_shared(hashtextextended('planning-workbench-import', 0))");
    await annualLock(query, 'shared');
    const unit = await readLine(query, args.line_id);
    if (!await editor(query, unit, actor)) throw new WorkbenchError(403, '当前规划单元无编辑权限');
    const plan = { line_id: unit.id, product_line_id: unit.productLine, mcp_plan: unit.raw,
      status: unit.scope === 'product_line' ? 'active' : unit.scope };
    const check = await checkCurrentPlan(query, plan, args.draft);
    if (!passedCheck.safeParse(check).success) throw new McpFault('DRAFT_CHECK_FAILED', '草稿校验未通过');

    // check 不比较动态表格和目标档位，保存时从同一单元重新读取这些字段。
    const body = { ...await getPlan(query, plan), actor: actor.name };
    // 旧库 plan_drafts 在当前库映射到 annualDrafts 读取的非评审草稿。
    const [draft] = await query<{ draft_id: string }>(`INSERT INTO planning.plan_working_versions
      (kind, legacy_id, record_id, product_line_id, union_id, status, body)
      VALUES ('draft', 1000000000000 + nextval(pg_get_serial_sequence('planning.plan_working_versions', '_row_id')),
        $1, $2, $3, '待处理', $4::text::jsonb) RETURNING legacy_id::text AS draft_id`,
    [unit.recordId, unit.productLine, actor.unionId ?? null, JSON.stringify(body)]);
    await query(`INSERT INTO planning.plan_line_owner_audit
      (product_line_id, union_id, actor_name, operation, section_number, row_ids, before_value, after_value, revision)
      VALUES ($1, $2, $3, 'submit_draft', '', $4::text::jsonb, '{}', $5::text::jsonb, 1)`,
    [unit.productLine ?? unit.id, actor.unionId ?? actor.id, actor.name, JSON.stringify([draft.draft_id]),
      JSON.stringify({ ...draft, line_id: unit.id, actorId: actor.id })]);
    return draft;
  });
}

const writeAddress = z.object({
  line_id: line, section, table: z.union([tableIndex, z.string().trim().min(1).max(144)]), expected_revision: revision,
});

export async function invokeWrite(db: Database, actor: Actor & { id: string }, name: string, args: Row) {
  try {
    if (name === 'planning_submit_draft') {
      const parsed = draftInput.safeParse(args);
      if (!parsed.success) throw invalid();
      return await submitDraft(db, actor, parsed.data);
    }
    if (name !== 'planning_write_cells') throw new McpFault('TOOL_NOT_FOUND', '未知工具', 404);
    const { line_id, section, table, expected_revision, ...operation } = args;
    const address = writeAddress.safeParse({ line_id, section, table, expected_revision });
    const edit = edits.safeParse(operation);
    if (!address.success || !edit.success) throw invalid();
    const input = address.data;
    const updated = await saveTable(db, actor, {
      line: input.line_id, section: input.section, table: input.table, revision: input.expected_revision, edit: edit.data,
    });
    return { line_id: input.line_id, section: input.section, table: updated.index, revision: updated.revision };
  } catch (error) {
    if (!(error instanceof WorkbenchError)) throw error;
    if (error.status === 404) throw missing(error.message);
    if (error.status === 409) throw new McpFault('CONFLICT', error.message, 409);
    if (error.status === 403) throw new McpFault('FORBIDDEN', error.message, 403);
    if (error.status === 400) throw invalid(error.message);
    throw error;
  }
}

async function workbenchRead(read: () => Promise<unknown>) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof WorkbenchError && error.status === 404) throw missing(error.message);
    throw error;
  }
}

export async function invokeTool(query: Query, identity: Identity | Actor, name: string, values: unknown, references = directPlanningReferences(query)) {
  const args = input(name, values);
  switch (name) {
    case 'planning_list_lines': return listLines(query);
    case 'planning_get_plan': return getPlan(query, await lookupLine(query, args.line_id));
    case 'planning_get_foundation': return getFoundation(query, args);
    case 'planning_list_markets': return listSelectedMarkets(query, args);
    case 'planning_check': return checkCurrentPlan(query, await lookupLine(query, args.line_id), args.draft as Row);
    case 'planning_get_architecture': return architecture(query, references, args, false);
    case 'planning_diff_architecture': return architecture(query, references, args, true);
    case 'planning_get_catalog': return catalog(query, references, args, false);
    case 'planning_diff_catalog': return catalog(query, references, args, true);
    case 'planning_list_market_cells': return market(query, args);
    case 'planning_get_market_cell': return workbenchRead(() => getMarketCell(query, args));
    case 'planning_get_template': return template(query, args);
    case 'planning_get_method': return method(query, args);
    case 'planning_get_cells': {
      // Legacy membership alone does not establish any host editing role.
      const actor = 'roles' in identity ? identity : { name: '', roles: [], unionId: identity.unionId };
      return workbenchRead(() => getCells(query, actor, args));
    }
    default: throw new McpFault('TOOL_NOT_FOUND', '未知工具', 404);
  }
}
