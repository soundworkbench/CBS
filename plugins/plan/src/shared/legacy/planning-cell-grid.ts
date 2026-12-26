import type { PlanningScope } from './planning-units.js';
import { planningCell } from './planning-copy.js';
import { materialTableRows } from './planning-material-rows.js';
import { recordTable } from './planning-record-tables.js';
import { readTierYears, TIER_TABLES } from './target-tiers.js';
import { derivedCells } from './planning-derived-cells.js';
import { riskModel, type PlanningRecordLike } from './planning-record-model.js';
import { projectSectionTable, type PlanningLineProjection } from './planning-section-rows.js';
import { planningTemplateCell, planningTemplateLayout } from './planning-template-display.js';

/**
 * One table on the page = base rows (template, or values projected from records)
 * plus stored cell content. Base values that come from records, targets or
 * reconciliation are locked and always win; template row names and total rows
 * are locked too. Everything else is editable. The page, the write API, the
 * Excel export and the planning assistant's script all use this module.
 */
export type CellSource = 'owner' | 'assistant' | 'import';
export type StoredCell = { v: string; src: CellSource; name?: string; at?: string; by?: string; pending?: boolean };
export type StoredRow = { key: string; deleted?: boolean; after?: string; cells: Record<string, StoredCell> };
export type TableContent = { revision: number; rows: StoredRow[] };
export type CellMark = { source: CellSource; pending: boolean; name: string; at: string };
export type BaseRow = { key: string; cells: string[]; locked: boolean[]; total: boolean; calculated: boolean; deletable: boolean };
export type BaseGrid = { ready: boolean; columns: string[]; rows: BaseRow[]; free: boolean };
export type GridRow = BaseRow & { added: boolean; stored: boolean[]; marks: (CellMark | null)[] };
export type GridEdit =
  | { operation: 'set_cells'; cells: { row: string; col: number; value: string }[] }
  | { operation: 'add_row' }
  | { operation: 'delete_row'; row: string };

type Scope = PlanningScope;
type Section = { number: string };
type Table = { key: string; columns: string[]; templateRows: string[][] };

const PROJECTED = new Set(['1.6', '3.2', '3.4', '3.9', '3.10', '3.11', '3.12', '5.3', '5.5']);
/** Projected lists that owners may extend: competitors, roadmap, selling points, technology needs. */
const SUPPLEMENTED = new Set(['3.9', '3.10', '3.11', '3.12']);
const isTotal = (row: string[]) => row.some(value => /^\*\*.+\*\*$/.test(String(value ?? '').trim()));
/** Placeholders, dashes and slashes alone are not a value. */
export const hasValue = (value: string) => /[^\s—\-/／|]/.test(planningCell(String(value ?? '')));
const isLabel = (value: string, scope: Scope, section: string, column: number) => {
  const shown = planningTemplateCell(String(value ?? ''), scope, section, column);
  return shown !== '' && !/^[①-⑨]$/.test(shown);
};

/** Rows the template itself derives from other rows. */
export function calculatedRow(scope: Scope, section: string, index: number, row: string[]) {
  return scope === 'product_line' && ((section === '4.1' && /^(毛利额|可花研发费用|可承担研发人数|承载余量)/.test(planningCell(row[0] ?? '')))
    || (section === '3.3' && index === 0 && /^(期初|可保有|期末)/.test(planningCell(row[0] ?? '')))
    || (section === '5.7' && /^(毛利$|可花费用包$|预算口径虚拟经营利润$|人均)/.test(planningCell(row[1] ?? ''))));
}

const exampleId = /^[A-Z]+(?:-[A-Z]+)*-\d+$/;
const calculatedRows = (rows: BaseRow[]) => rows.some(row => row.calculated);
const idLike = /^[A-Za-z][A-Za-z0-9_.-]*(?:::[A-Za-z0-9_.-]+)?-?\d[A-Za-z0-9_.:-]*$/;
function projectedKeys(rows: string[][]) {
  const seen = new Map<string, number>();
  return rows.map(row => {
    const identity = (row.find(cell => idLike.test(String(cell ?? '').trim())) ?? row.find(cell => String(cell ?? '').trim()) ?? '').trim().slice(0, 120);
    const count = (seen.get(identity) ?? 0) + 1; seen.set(identity, count);
    return `p:${identity || '-'}${count > 1 ? `#${count}` : ''}`;
  });
}

export function baseTableGrid({ scope, section, table, index, line, record, finance31, content, confirmed = false, companyRevenue }: {
  scope: Scope; section: Section; table: Table; index: number; line?: PlanningLineProjection | null; record?: PlanningRecordLike | null;
  /** The unit's 3.1 first table and its stored content: the owner's financial targets feed the derived cells of 3.3 and 5.7. */
  finance31?: { table: Table; content?: TableContent | null };
  /** This table's own stored content: the 3.3 retained-base rows subtract the churn rows the owner filled. */
  content?: TableContent | null;
  confirmed?: boolean;
  companyRevenue?: GridRow;
}): BaseGrid {
  const number = section.number;
  const template = planningTemplateLayout(scope, number, table).rows;
  const risk = (scope === 'company' && number === '5.1') || (scope === 'product_line' && number === '6.1');
  const runtimeRequired = (scope === 'company' && ['1.1', '2.1', '4.1', '5.1'].includes(number)) || risk;
  const companyTargets = TIER_TABLES.company;
  const acceptedCompanyRevenue = scope === 'company' && number === companyTargets.section && index === companyTargets.table
    ? readTierYears(content?.rows, scope, confirmed).达标 : undefined;
  const runtime = record && (scope === 'company' || scope === 'product_line') && !(risk && !riskModel(record, number).length)
    ? recordTable(table, record, scope, number, index, acceptedCompanyRevenue, confirmed ? companyRevenue : undefined) : null;
  const projected = projectSectionTable(scope, section, table, index, line ?? undefined);
  const columns = runtime?.columns ?? projected.columns;
  if (runtimeRequired && !record) return { ready: false, columns, rows: [], free: false };
  const material = runtime?.rows ?? (scope === 'product_line' && line && record ? materialTableRows(section, table, index, line, record) : projected.rows);
  const derives = scope === 'product_line' && ((number === '3.3' && index === 0) || number === '5.7');
  const finance = derives && finance31
    ? mergeTableContent(baseTableGrid({ scope, section: { number: '3.1' }, table: finance31.table, index: 0, line, record }), finance31.content).map(row => row.cells) : undefined;
  const planYears = (line as { planningYears?: { base: number; y1: number; y2: number; y3: number } } | null | undefined)?.planningYears;
  const years = planYears ? { base: planYears.base, plan: [planYears.y1, planYears.y2, planYears.y3] } : undefined;
  const values = derives ? derivedCells(number, index, material, { record, finance, own: content, years: record ? undefined : years }) : material;
  const pad = (row: string[]) => columns.map((_, column) => String(row[column] ?? ''));

  // Rows wholly replaced by records: risks, and the projected product-line tables.
  const recordRows = (risk && runtime) || (scope === 'product_line' && line && (PROJECTED.has(number) || (number === '3.3' && index > 0)));
  if (recordRows) {
    const body = values.filter(row => !isTotal(row));
    const totals = values.filter(isTotal).map(row => ({ row, key: `t${Math.max(0, template.findIndex(item => item.join('\u0001') === row.join('\u0001')))}` }));
    const keys = projectedKeys(body);
    const rows: BaseRow[] = [
      ...body.map((row, position) => { const cells = pad(row); return { key: keys[position], cells, locked: cells.map(hasValue), total: false, calculated: false, deletable: false }; }),
      ...totals.map(({ row, key }) => { const cells = pad(row); return { key, cells, locked: cells.map((value, column) => isLabel(value, scope, number, column)), total: true, calculated: false, deletable: false }; }),
    ];
    return { ready: true, columns, rows, free: body.length === 0 || SUPPLEMENTED.has(number) || (number === '3.3' && index === 1) };
  }

  const rows: BaseRow[] = values.map((row, position) => {
    const cells = pad(row), source = template[position] ?? [];
    const total = isTotal(cells), calculated = calculatedRow(scope, number, index, cells);
    // Template total rows are filled like any other row; only their label is fixed.
    const locked = cells.map((value, column) => calculated || isLabel(source[column] ?? '', scope, number, column)
      || (value !== String(source[column] ?? '') && hasValue(value)));
    return { key: `t${position}`, cells, locked, total, calculated, deletable: false };
  });
  const body = rows.filter(row => !row.total && !row.calculated);
  const label = (row: BaseRow) => planningCell(row.cells[0] ?? '');
  // Rows can be added when the template gives no row names, only placeholder ids
  // (PATH-01), or a repeatable type column (挑战/机遇); the template's own option
  // rows may also have been filtered out, leaving an empty body.
  const free = calculatedRows(rows) ? false : body.length === 0
    || body.every(row => !isLabel(template[Number(row.key.slice(1))]?.[0] ?? '', scope, number, 0) && !row.locked[0])
    || /类型/.test(planningCell(columns[0] ?? ''))
    || body.every(row => exampleId.test(label(row)) && row.locked.every((locked, column) => !locked || column === 0));
  if (free) body.forEach(row => { row.deletable = true; });
  return { ready: true, columns, rows, free };
}

/** 经营数据看板预填：写进基础网格里没有数据的格；表里已有的记录值不动，追加的业务单元行只读。已存内容在合并时优先于预填。 */
export function overlayBasePrefill(grid: BaseGrid, cells?: { row: number; col: number; value: string }[]): BaseGrid {
  if (!cells?.length) return grid;
  const rows = grid.rows.map(row => ({ ...row, cells: [...row.cells], locked: [...row.locked] }));
  const count = rows.length;
  const extra: BaseRow[] = [];
  for (const { row, col, value } of cells) {
    if (row < count) { if (!(rows[row].locked[col] && hasValue(rows[row].cells[col]))) rows[row].cells[col] = value; continue; }
    const at = row - count;
    while (extra.length <= at) extra.push({ key: `b${count + extra.length}`, cells: grid.columns.map(() => ''), locked: grid.columns.map(() => true), total: false, calculated: false, deletable: false });
    extra[at].cells[col] = value;
  }
  return { ...grid, rows: [...rows, ...extra] };
}

/** Merge stored content into the base grid. Locked base values always win. */
export function mergeTableContent(grid: BaseGrid, content?: TableContent | null): GridRow[] {
  const stored = new Map((content?.rows ?? []).map(row => [row.key, row]));
  const mark = (cell?: StoredCell): CellMark | null => cell ? { source: cell.src, pending: Boolean(cell.pending), name: cell.name ?? '', at: cell.at ?? '' } : null;
  const merged = grid.rows.filter(row => !stored.get(row.key)?.deleted).map(row => {
    const entry = stored.get(row.key);
    const marks = row.cells.map((_, column) => row.locked[column] ? null : mark(entry?.cells[String(column)]));
    return { ...row, added: false, cells: row.cells.map((value, column) => marks[column] ? entry!.cells[String(column)].v : value), stored: marks.map(Boolean), marks };
  });
  // A source row can disappear while cells entered by the owner remain valid.
  // Render only the stored cells, without restoring removed source values.
  const baseKeys = new Set(grid.rows.map(row => row.key));
  const added = (content?.rows ?? []).filter(row => !row.deleted && (row.key.startsWith('n') || (row.key.startsWith('p:') && !baseKeys.has(row.key)))).map(row => {
    const marks = grid.columns.map((_, column) => mark(row.cells[String(column)]));
    return { after: row.after, row: { key: row.key, cells: marks.map((item, column) => item ? row.cells[String(column)].v : ''), locked: grid.columns.map(() => false),
      total: false, calculated: false, deletable: row.key.startsWith('n'), added: true, stored: marks.map(Boolean), marks } as GridRow };
  });
  // Added rows follow their anchor row when they have one, otherwise sit above the totals.
  const result = [...merged];
  for (const { after, row } of added) {
    let at = after ? result.findIndex(item => item.key === after) : -1;
    if (at >= 0) { while (at + 1 < result.length && result[at + 1].added && (added.find(item => item.row.key === result[at + 1].key)?.after === after)) at++; result.splice(at + 1, 0, row); continue; }
    let tail = result.length;
    while (tail > 0 && result[tail - 1].total) tail--;
    result.splice(tail, 0, row);
  }
  return result;
}

export function hasStoredContent(content?: Pick<TableContent, 'rows'> | null) {
  return Boolean(content?.rows.some(row => !row.deleted && Object.values(row.cells ?? {}).some(cell => cell && String(cell.v ?? '').trim())));
}

/** Returns the reason an edit is not allowed on this grid, or null. */
export function editProblem(grid: BaseGrid, content: TableContent | null | undefined, edit: GridEdit): string | null {
  if (!grid.ready) return '表格尚未就绪';
  const stored = new Map((content?.rows ?? []).map(row => [row.key, row]));
  const base = new Map(grid.rows.map(row => [row.key, row]));
  if (edit.operation === 'add_row') return grid.free ? null : '本表不能加行';
  if (edit.operation === 'delete_row') {
    if (edit.row.startsWith('n')) return stored.has(edit.row) && !stored.get(edit.row)!.deleted ? null : '行不存在';
    const row = base.get(edit.row);
    return row && row.deletable && !stored.get(edit.row)?.deleted ? null : '本行不能删除';
  }
  for (const cell of edit.cells) {
    if (!Number.isInteger(cell.col) || cell.col < 0 || cell.col >= grid.columns.length) return '列不存在';
    if (cell.row.startsWith('n') || (cell.row.startsWith('p:') && !base.has(cell.row))) { if (!stored.has(cell.row) || stored.get(cell.row)!.deleted) return '行不存在'; continue; }
    const row = base.get(cell.row);
    if (!row || stored.get(cell.row)?.deleted) return '行不存在';
    if (row.locked[cell.col]) return '计算格不能修改';
  }
  return null;
}
