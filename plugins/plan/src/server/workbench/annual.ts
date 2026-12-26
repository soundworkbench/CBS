import { createHash } from 'node:crypto';
import type { AiPackage, Budget, BudgetPhase, BudgetVersion, Chapter, Check, SectionSummary, Table, Unit, WriteTable } from '../../shared/panels';
import {
  baseTableGrid, editProblem, mergeTableContent, overlayBasePrefill,
  type BaseGrid, type GridRow, type StoredRow, type TableContent,
} from '../../shared/legacy/planning-cell-grid';
import { planningHeader, planningTableName, planningTemplateLayout } from '../../shared/legacy/planning-template-display';
import type { PlanningLineProjection } from '../../shared/legacy/planning-section-rows';
import type { PlanningRecordLike, Row as RecordRow } from '../../shared/legacy/planning-record-model';
import { baseYear } from '../../shared/legacy/planning-record-tables';
import { TIER_TABLES } from '../../shared/legacy/target-tiers';
import { planningYears } from '../mcp/target-tiers';
import type { Database, Query } from '../database';
import { sectionConfirmed } from '../section-confirmation';
import { canPlanningAction, isPlanningAdmin, readPlanningRbacPolicies, type PlanningPolicyAction } from './access-policy';
import { basePrefill } from './base-cells';
import { loadFigures, type Figures } from './base-figures';
import { companyLineTables, salesDepartmentTables, withoutLineColumns } from './line-tables';
import { WorkbenchError } from './errors';
import { annualLock, annualState, frozenAnnualChapters, pendingDraftStatus, requireAnnualDraft } from './annual-state';

export type Actor = { id?: string; name: string; unionId?: string; username?: string; roles: string[] };
type Template = { key: string; columns: string[]; templateRows: string[][] };
type SectionRow = SectionSummary & { guidance: string; providers: string[]; templates: Template[]; effective_status: string };
export type LineRow = {
  id: string; name: string; scope: Unit['scope']; productLine: string | null; recordId: string; covered: string[];
  owner?: string | null; raw: RecordRow | null; values: RecordRow | null; source: RecordRow | null;
  extra: { lineProjection?: PlanningLineProjection; check?: { checks?: Check[] }; foundation?: PlanningLineProjection['foundation']; markets?: RecordRow[] } | null;
};
type StoredTable = { number: string; index: number; revision: number | string; rows: StoredRow[] };

export const scopeExpression = "CASE WHEN l.status = 'active' THEN 'product_line' ELSE l.status END";
export const liveLines = "l.is_active AND l.status IN ('active', 'company', 'sales', 'research', 'function')";

export function listUnits(query: Query) {
  return query<Unit>(`SELECT l.line_id AS id, l.name, ${scopeExpression} AS scope,
    l.aliases || l.covered_product_line_ids || jsonb_build_array(l.record_id) AS aliases FROM planning.planning_lines l
    WHERE ${liveLines} ORDER BY CASE l.status WHEN 'company' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, l.position, l.line_id`);
}

export async function readLine(query: Query, lineId: string) {
  const [line] = await query<LineRow>(`SELECT l.line_id AS id, l.name, ${scopeExpression} AS scope, l.product_line_id AS "productLine",
    l.record_id AS "recordId", l.covered_product_line_ids AS covered, l.mcp_plan AS raw, l.line_values AS values,
    coalesce(l.line_values->>'owner', l.mcp_index->>'owner', l.mcp_plan->>'owner',
      l.source_records->0->'record'->>'owner') AS owner,
    l.source_records->0->'record' AS source, a.projection AS extra
    FROM planning.planning_lines l
    LEFT JOIN planning.plan_assets a ON a.kind = 'compatibility' AND a.legacy_key = 'line-extra-' || l.line_id
    WHERE ${liveLines} AND (upper(l.line_id) = upper($1) OR upper(l.record_id) = upper($1)
      OR upper(l.product_line_id) = upper($1) OR l.covered_product_line_ids ? upper($1)
      OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(l.aliases) AS alias WHERE upper(alias) = upper($1)))
    ORDER BY CASE WHEN upper(l.line_id) = upper($1) THEN 0 ELSE 1 END, l.position, l.line_id LIMIT 1`, [lineId]);
  if (!line) throw new WorkbenchError(404, '规划单元不存在');
  return line;
}

export function recordOf(line: LineRow): PlanningRecordLike & RecordRow {
  const source = line.raw ?? { ...(line.source?.body as RecordRow | undefined), ...line.source };
  const values = line.values ?? {};
  const yearValues = values.planning_years ?? source.planning_years;
  const [y1, y2, y3] = planningYears(yearValues, line.recordId);
  const base = Number((yearValues as { base?: unknown } | null)?.base ?? y1 - 1);
  const rows = (value: unknown): RecordRow[] => Array.isArray(value)
    ? value.filter((item): item is RecordRow => !!item && typeof item === 'object' && !Array.isArray(item)) : [];
  const sections = rows(source.sections).map((row) => ({
    section: typeof row.section === 'string' ? row.section : undefined,
    table_rows: Array.isArray(row.table_rows) ? row.table_rows : [],
  }));
  return {
    ...source, ...values, scope: line.scope, planning_years: { base, y1, y2, y3 },
    baseline_metrics: rows(values.baseline_metrics ?? source.baseline_metrics),
    targets_3y: rows(values.targets_3y ?? source.targets_3y),
    risks: rows(source.risks), sections, market_choices: rows(source.market_choices),
  };
}

export const ownerUsername = (id: string) => 'oidc_' + createHash('sha256').update(id.trim()).digest('hex').slice(0, 16);

async function permitted(query: Query, actor: Actor, action: PlanningPolicyAction) {
  return actor.roles.length > 0 && canPlanningAction(actor.roles, await readPlanningRbacPolicies(query), action);
}

// Callers must check the action policy first.
async function assignedProviders(query: Query, actor: Actor, providers: string[]) {
  if (!providers.length) return new Set<string>();
  const assignments = await query<{ provider: string; union_id: string }>(
    'SELECT provider, union_id FROM planning.plan_provider_editors WHERE provider = ANY($1::text[])', [providers]);
  return new Set(assignments.filter(({ union_id }) => actor.unionId ? actor.unionId === union_id
    : actor.username === ownerUsername(union_id)).map(({ provider }) => provider));
}

export async function editor(query: Query, line: LineRow, actor: Actor, providers: string[] = [],
  policyAction: PlanningPolicyAction = 'write') {
  if (!await permitted(query, actor, policyAction)) return false;
  if (isPlanningAdmin(actor.roles)) return true;
  const owners = await query<{ union_id: string }>(`SELECT union_id FROM planning.plan_line_owners
    WHERE product_line_id IN ($1, $2)`, [line.id, line.productLine]);
  if (owners.some(({ union_id }) => actor.unionId === union_id || actor.username === ownerUsername(union_id))) return true;
  return (await assignedProviders(query, actor, providers)).size > 0;
}

export const assistantCellsPending = (line: '$1' | 'l.line_id') => `EXISTS (
    SELECT 1 FROM planning.plan_table_contents t
    CROSS JOIN LATERAL jsonb_array_elements(t.rows) r
    CROSS JOIN LATERAL jsonb_each(r->'cells') c
    WHERE t.line_id = ${line} AND t.scope = s.scope AND t.section_number = s.section_number
      AND coalesce(r->>'deleted', 'false') <> 'true' AND c.value->>'src' = 'assistant'
  )`;

const sectionFields = `s.scope, s.section_number AS number, s.title, s.group_name AS "group", s.deadline::text,
  s.guidance_markdown AS guidance, s.providers, s.tables AS templates, jsonb_array_length(s.tables) AS "tableCount"`;

export async function readSections(query: Query, line: LineRow | { scope: Unit['scope'] | null }, numbers: string[] | null = null) {
  // Template reads have no unit and must not inherit a particular owner's progress.
  if (!('id' in line)) {
    return query<SectionRow & { scope: Unit['scope'] }>(`SELECT ${sectionFields}, s.status AS effective_status
      FROM planning.plan_sections s
      WHERE ($1::text IS NULL OR s.scope = $1) AND ($2::text[] IS NULL OR s.section_number = ANY($2))
      ORDER BY s.scope, s.position, s.section_number`, [line.scope, numbers]);
  }
  return query<SectionRow & { scope: Unit['scope'] }>(`SELECT ${sectionFields},
    CASE WHEN ${sectionConfirmed}
      THEN '已确认' WHEN ${assistantCellsPending('$1')} THEN '已预填'
      ELSE coalesce(status.status, s.status) END AS effective_status
    FROM planning.plan_sections s
    LEFT JOIN planning.plan_section_statuses status ON status.product_line_id = coalesce($2, $1)
      AND status.section_number = s.section_number AND status.scope = s.scope
    LEFT JOIN planning.plan_line_owner_state owner ON owner.product_line_id = coalesce($2, $1)
    WHERE s.scope = $3 AND ($4::text[] IS NULL OR s.section_number = ANY($4))
    ORDER BY s.position, s.section_number`, [line.id, line.productLine, line.scope, numbers]);
}

export function summarize(section: SectionRow): SectionSummary {
  const { number, title, group, deadline, tableCount, effective_status: status } = section;
  return { number, title, group, deadline, tableCount, status };
}

const budgetSections = {
  company: ['4.3'],
  product_line: ['5.6', '5.7'],
  sales: ['4.5'],
  research: ['4.1'],
  function: ['4.1'],
};
const phaseFields = `legacy_id::text AS id, substr(stage, 17) AS phase, created_at AS at,
  body->>'actor' AS actor`;
const versionMarker = 'planning-budget:';

export function checksOf(line: LineRow): Check[] {
  const checks = line.extra?.check?.checks;
  if (checks?.length) return checks;
  if (line.scope !== 'product_line') return [];
  return [
    ['四要素', '逐条核对市场、客户类别、产品和技术。'],
    ['状态分开', '探索、承诺和批准按各自状态汇总。'],
    ['毛利齐全', '已填收入的路径同时填写毛利。'],
    ['毛利公式', '按市场容量 × 预期份额 × 毛利率核算。'],
    ['覆盖倍数', '用产品与服务路径的去重合计核对两档目标。'],
    ['市场重叠', '核查多条路径是否重复归因同一细分市场。'],
  ].map(([title, summary], index) => ({ id: 'C' + (index + 1), title, summary, result: '自查', items: [] }));
}

export async function budget(query: Query, actor: Actor, lineId: string): Promise<Budget> {
  const line = await readLine(query, lineId);
  const [sections, draftReviews, versions, canEdit, annual, frozen] = await Promise.all([
    readSections(query, line),
    query<Budget['draftReviews'][number]>(`SELECT legacy_id::text AS id, status, created_at AS at
      FROM planning.plan_working_versions WHERE kind = 'draft' AND ${pendingDraftStatus}
        AND (record_id = $1 OR product_line_id IN ($2, $3)) ORDER BY created_at DESC, legacy_id DESC LIMIT 100`,
      [line.recordId, line.productLine, line.id]),
    query<Budget['versions'][number]>(`SELECT ${phaseFields} FROM planning.plan_working_versions
      WHERE kind = 'snapshot' AND record_id = $1 AND starts_with(stage, $2)
      ORDER BY created_at DESC, legacy_id DESC LIMIT 100`, [line.recordId, versionMarker]),
    editor(query, line, actor),
    annualState(query, line.recordId),
    frozenAnnualChapters(query, line.recordId),
  ]);
  return { sections: frozen?.map(({ number, title, group, deadline, tableCount, status }) =>
    ({ number, title, group, deadline, tableCount, status })) ?? sections.map(summarize),
  checks: annual.state.status === 'draft' ? checksOf(line) : annual.state.summary?.checks ?? [],
    draftReviews, versions, canSaveVersion: canEdit && annual.state.status === 'draft' };
}

export async function budgetVersion(query: Query, lineId: string, id: string): Promise<BudgetVersion> {
  const line = await readLine(query, lineId);
  const [version] = await query<BudgetVersion>(`SELECT ${phaseFields}, body->'chapters' AS chapters FROM planning.plan_working_versions
    WHERE kind = 'snapshot' AND record_id = $1 AND starts_with(stage, $2) AND legacy_id = $3`, [line.recordId, versionMarker, id]);
  if (!version) throw new WorkbenchError(404, '预算版本不存在');
  return version;
}

export async function saveBudgetVersion(db: Database, actor: Actor, lineId: string, phase: BudgetPhase): Promise<Budget['versions'][number]> {
  return db.transaction(async (query) => {
    await query("SELECT pg_advisory_xact_lock_shared(hashtextextended('planning-workbench-import', 0))");
    await annualLock(query, 'exclusive');
    const line = await readLine(query, lineId);
    if (!await editor(query, line, actor)) throw new WorkbenchError(403, '当前规划单元无编辑权限');
    await requireAnnualDraft(query, line.recordId);
    const current = await chapters(query, line, actor, budgetSections[line.scope]);
    if (!current.some(({ tables }) => tables.length)) throw new WorkbenchError(404, '费用包模板尚未导入');
    const payload = { actor: actor.name, chapters: current.map((chapter) => ({
      ...chapter, tables: chapter.tables.map((table) => ({ ...table, editable: false, free: false })),
    })) };
    const [version] = await query<Budget['versions'][number]>(`INSERT INTO planning.plan_working_versions
      (kind, legacy_id, record_id, product_line_id, union_id, stage, body, created_at)
      VALUES ('snapshot', 1000000000000 + nextval(pg_get_serial_sequence('planning.plan_working_versions', '_row_id')),
        $1, $2, $3, $4, $5::text::jsonb, CURRENT_TIMESTAMP) RETURNING ${phaseFields}`,
      [line.recordId, line.productLine, actor.unionId ?? null, versionMarker + phase, JSON.stringify(payload)]);
    return version;
  });
}

export async function aiPackage(query: Query, actor: Actor, lineId: string): Promise<AiPackage> {
  const line = await readLine(query, lineId);
  const sections = await readSections(query, line);
  const current = await chapters(query, line, actor, sections.map(({ number }) => number));
  return {
    unit: { id: line.id, name: line.name, scope: line.scope },
    instructions: '按板块指引提出填报草案。保留表序号、行与列顺序及金额口径；缺少依据的数值留空并注明待核实。将草案交给规划负责人确认。',
    checks: checksOf(line),
    sections: current.map((chapter) => ({
      ...chapter, tables: chapter.tables.map(({ index, name, columns, rows }) => ({ index, name, columns, rows: rows.map(({ cells }) => cells) })),
    })),
  };
}

const tableKey = (section: string, index: number) => section + ':' + index;
const publicRows = (grid: BaseGrid, content: TableContent, confirmed: boolean) => mergeTableContent(grid, {
  ...content, rows: content.rows.map((row) => ({
    ...row, cells: Object.fromEntries(Object.entries(row.cells ?? {}).map(([key, cell]) => [
      key, { ...cell, pending: cell.src === 'assistant' && !confirmed },
    ])),
  })),
});

export function projection(line: LineRow, record: PlanningRecordLike & RecordRow): PlanningLineProjection | undefined {
  if (line.scope !== 'product_line') return;
  if (line.extra?.lineProjection) return line.extra.lineProjection;
  const paths = Array.isArray(record.growth_paths) ? record.growth_paths as RecordRow[] : [];
  const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
  return {
    parameters: record.parameters as PlanningLineProjection['parameters'],
    foundation: line.extra?.foundation,
    marketChoices: { rows: line.extra?.markets ?? [] },
    paths: { rows: paths.map((path) => ({
      id: String(path.id ?? ''), name: String(path.name ?? ''), incrementSource: String(path.increment_source ?? ''),
      revenueRole: String(path.revenue_role ?? ''), state: String(path.state ?? ''), reviewConclusion: String(path.review_conclusion ?? ''),
      targetCustomers: list(path.target_customers), targetMarkets: list(path.target_markets).map((id) => ({ id, name: id })),
      products: list(path.products).map((name) => ({ id: null, name })), keyAssumptions: list(path.key_assumptions), controlPoints: [],
      technologies: Array.isArray(path.technologies) ? path.technologies : [],
      revenue: path.y1_revenue as { base: number; unit?: string } | null ?? null, margin: typeof path.y1_margin === 'number' ? path.y1_margin : null,
    })) },
  };
}

const tableName = (line: LineRow, section: string, index: number) =>
  planningTableName(line.scope, section, index) || `表 ${index + 1}`;

async function chapterContext(query: Query, line: LineRow, actor: Actor, numbers: string[], knownFigures?: Figures | null) {
  const companyLines = line.scope === 'company' ? query<{ lineId: string; name: string; aliases: string[]; status: string }>(
    `SELECT line_id AS "lineId", name, aliases, status FROM planning.planning_lines
      WHERE is_active AND status IN ('active', 'company', 'archived') ORDER BY position, line_id`) : [];
  const record = recordOf(line);
  const [sections, stored, lines, editable, figures] = await Promise.all([
    readSections(query, line, numbers),
    query<StoredTable>(`SELECT section_number AS number, table_index AS index, revision, rows FROM planning.plan_table_contents
      WHERE line_id = $1 AND scope = $2 AND section_number = ANY($3::text[])`, [
      line.id, line.scope, line.scope === 'product_line' ? [...new Set([...numbers, '3.1'])] : numbers,
    ]),
    companyLines, editor(query, line, actor),
    knownFigures === undefined && ['company', 'product_line'].includes(line.scope) ? loadFigures(query, baseYear(record)) : knownFigures ?? null,
  ]);
  const providers = editable ? [] : sections.flatMap(s => s.providers);
  const assigned = providers.length && await permitted(query, actor, 'write')
    ? await assignedProviders(query, actor, providers) : new Set<string>();
  const contents = new Map(stored.map((table) => [tableKey(table.number, table.index), { revision: Number(table.revision), rows: table.rows }]));
  const projected = projection(line, record);
  const finance = line.scope === 'product_line' && numbers.some((number) => number === '3.3' || number === '5.7')
    ? (sections.find(({ number }) => number === '3.1') ?? (await readSections(query, line, ['3.1']))[0])?.templates[0]
    : undefined;
  const finance31 = finance && { table: finance, content: contents.get('3.1:0') };

  function build(section: SectionRow, index: number, template: Template, cells: ReturnType<typeof basePrefill>, companyRevenue?: GridRow) {
    const content = contents.get(tableKey(section.number, index)) ?? { revision: 0, rows: [] };
    const confirmed = section.effective_status === '已确认';
    const base = baseTableGrid({
      scope: line.scope, section, table: template, index, record, line: projected, finance31, content, confirmed, companyRevenue,
    });
    const grid = overlayBasePrefill(base, cells?.cells.filter((cell) => cell.table === index));
    const table: Table = {
      index, name: tableName(line, section.number, index),
      columns: grid.columns.map(planningHeader), rows: publicRows(grid, content, confirmed),
      revision: content.revision, editable: (editable || section.providers.some(p => assigned.has(p))) && !confirmed && grid.ready,
      free: grid.free, options: planningTemplateLayout(line.scope, section.number, template).options,
    };
    return { table, grid, content, confirmed };
  }

  return sections.map((section) => {
    let templates = section.templates.map((table) => ({
      ...table, columns: (table.columns ?? []).map((header) => header.replaceAll('`', '')),
      templateRows: (table.templateRows ?? []).map((row) => row.map((cell) => cell.replaceAll('`', ''))),
    }));
    if (line.scope === 'company') templates = companyLineTables(section.number, templates, lines);
    if (line.scope === 'sales') templates = salesDepartmentTables(templates, line.name);
    const prefill = line.scope === 'company' || line.scope === 'product_line'
      ? basePrefill(figures, line.scope, line.id, { number: section.number, tables: templates }) : null;
    if (line.scope === 'company' && section.number === '4.3' &&
      prefill?.cells.some(({ table, row }) => row >= (templates[table]?.templateRows.length ?? 0))) {
      templates = withoutLineColumns(templates, lines);
    }
    const inputs: ReturnType<typeof build>[] = [];
    for (const [index, template] of templates.entries()) {
      const companyRevenue = line.scope === 'company' && section.number === TIER_TABLES.company.section && index === 1
        ? inputs[TIER_TABLES.company.table].table.rows.find(({ key }) => key === TIER_TABLES.company.rows.达标) : undefined;
      inputs.push(build(section, index, template, prefill, companyRevenue));
    }
    const tables = inputs.map(({ table }) => table);
    const canConfirm = editable && section.effective_status !== '已确认' &&
      (['已预填', '已有数据', '已填待确认'].includes(section.effective_status) ||
        tables.some(({ rows }) => rows.some(({ marks }) => Object.values(marks).some((mark) => mark?.source))));
    const chapter: Chapter = { ...summarize(section), guidance: section.guidance, providers: section.providers, tables, canConfirm };
    return { chapter, inputs };
  });
}

export async function chapters(query: Query, line: LineRow, actor: Actor, numbers: string[], figures?: Figures | null) {
  return (await chapterContext(query, line, actor, numbers, figures)).map(({ chapter }) => chapter);
}

function patchRows(content: TableContent, input: WriteTable, actor: Actor) {
  const rows = structuredClone(content.rows);
  const before: Record<string, StoredRow | null> = {};
  const after: Record<string, StoredRow | null> = {};
  const edit = input.edit;
  const now = new Date().toISOString();
  const change = (key: string, patch: (row: StoredRow) => void) => {
    let row = rows.find((item) => item.key === key);
    if (!Object.hasOwn(before, key)) before[key] = row ? structuredClone(row) : null;
    if (!row) {
      row = { key, cells: {} };
      rows.push(row);
    }
    patch(row);
    after[key] = row;
  };
  if (edit.operation === 'set_cells') {
    for (const { row, col, value } of edit.cells) {
      change(row, (item) => {
        item.cells[col] = { v: value, src: 'owner', name: actor.name, at: now };
      });
    }
  } else if (edit.operation === 'delete_row') {
    change(edit.row, (item) => { item.deleted = true; });
  } else {
    const index = Math.max(0, ...rows.filter(({ key }) => /^n\d+$/.test(key)).map(({ key }) => Number(key.slice(1)))) + 1;
    change(`n${index}`, () => {});
  }
  return { rows, before, after };
}

export async function saveTable(db: Database, actor: Actor, request: Omit<WriteTable, 'table'> & { table: number | string }): Promise<Table> {
  return db.transaction(async (query) => {
    await query("SELECT pg_advisory_xact_lock_shared(hashtextextended('planning-workbench-import', 0))");
    await annualLock(query, 'shared');
    const line = await readLine(query, request.line);
    const [section] = await readSections(query, line, [request.section]);
    if (!await editor(query, line, actor, section?.providers)) throw new WorkbenchError(403, '当前规划单元无编辑权限');
    await requireAnnualDraft(query, line.recordId);
    const table = typeof request.table === 'number' ? request.table
      : section?.templates.findIndex((_, index) => tableName(line, request.section, index) === request.table);
    if (table === undefined || table < 0 || table > 31) throw new WorkbenchError(404, '表格不存在');
    const input = { ...request, table };
    await query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(['planning-table', line.id, input.section, input.table])]);
    const [loaded] = await chapterContext(query, line, actor, [input.section]);
    const target = loaded?.inputs[input.table];
    if (!target) throw new WorkbenchError(404, '表格不存在');
    if (!target.table.editable) throw new WorkbenchError(403, '当前表格无编辑权限');
    if (target.content.revision !== input.revision) throw new WorkbenchError(409, '表格已更新，请重新加载后再编辑');
    const issue = editProblem(target.grid, target.content, input.edit);
    if (issue) throw new WorkbenchError(400, issue);
    const { rows, before, after } = patchRows(target.content, input, actor);
    const revision = input.revision + 1;
    const address = [line.id, line.scope, input.section, input.table];
    const written = await query(`INSERT INTO planning.plan_table_contents (line_id, scope, section_number, table_index, revision, rows, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6::text::jsonb, CURRENT_TIMESTAMP)
      ON CONFLICT (line_id, scope, section_number, table_index) DO UPDATE
      SET revision = EXCLUDED.revision, rows = EXCLUDED.rows, updated_at = CURRENT_TIMESTAMP, _migration_owned = false
      WHERE plan_table_contents.revision = $7 RETURNING revision`, [...address, revision, JSON.stringify(rows), input.revision]);
    if (!written.length) throw new WorkbenchError(409, '表格已更新，请重新加载后再编辑');
    await query(`INSERT INTO planning.plan_table_content_audit
      (line_id, scope, section_number, table_index, source, union_id, actor_name, operation, before_value, after_value, revision, created_at)
      VALUES ($1, $2, $3, $4, 'owner', $5, $6, $7, $8::text::jsonb, $9::text::jsonb, $10, CURRENT_TIMESTAMP)`, [
      ...address, actor.unionId ?? null, actor.name, input.via === 'upload' ? 'upload_cells' : input.edit.operation,
      JSON.stringify(before), JSON.stringify(after), revision,
    ]);
    const [updated] = await chapterContext(query, line, actor, [input.section]);
    return updated.inputs[input.table].table;
  });
}
