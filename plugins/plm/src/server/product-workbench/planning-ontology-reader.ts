import type { Database } from '@nocobase/database';
import {
  getCanonicalLineMeta,
  isExcludedPlanningUnit,
  PRODUCT_MATURITY_CODES,
  resolveCanonicalLineCode,
  type CanonicalProductLineCode,
  type ProductCounterpartItem,
  type ProductLifecycleKind,
  type ProductMaturityCode,
  type ProductSpecItem,
} from '../../shared/product-workbench/index';
import { canonicalLineNames, readPlatformLines } from '../platform-lines';
import { isPostgresDb } from '../sap-plm-service';
import { extractSqlRows, toNullableString, toPlainRow } from './errors';

export interface AuthoritativeProductLine {
  lineCode: CanonicalProductLineCode;
  prefix: 'EL' | 'IM' | 'NO' | 'DA' | 'SE';
  shortLabel: string;
  displayName: string;
  source: 'ontology' | 'planning' | 'merged';
  ontologyEntityId: string | null;
  status: string;
}

export interface AuthoritativeProductFamily {
  canonicalLineCode: CanonicalProductLineCode;
  familyCode: string;
  displayName: string;
  status: string;
  note: string;
  source: 'planning' | 'ontology';
}

export interface AuthoritativeProductSeries {
  canonicalLineCode: CanonicalProductLineCode;
  familyCode: string;
  seriesKey: string;
  displayName: string;
  status: string;
  inResearch: boolean;
  note: string;
  source: 'planning' | 'ontology';
}

export interface AuthoritativeProductIdentity {
  productCode: string;
  displayName: string;
  lifecycleKind: ProductLifecycleKind;
  planningLineCode: CanonicalProductLineCode | null;
  planningLineName: string | null;
  catalogLineCode?: CanonicalProductLineCode;
  familyCode: string | null;
  seriesKey: string | null;
  planningProductId: string | null;
  ontologyEntityId: string | null;
  primarySapCode: string | null;
  maturityCode: ProductMaturityCode | null;
  tags: string[];
  note: string;
  specs: ProductSpecItem[];
  counterparts: ProductCounterpartItem[];
  source: 'ontology' | 'planning' | 'merged';
}

export interface PlanningLineFinancialSnapshot {
  tableId: string;
  recordId: string;
  lineCode: CanonicalProductLineCode;
  lineName: string;
  fiscalYear: string | null;
  metrics: Record<string, number | null>;
}

export interface PlanningOntologySnapshot {
  ontologyAvailable: boolean;
  planningAvailable: boolean;
  lines: AuthoritativeProductLine[];
  families: AuthoritativeProductFamily[];
  series: AuthoritativeProductSeries[];
  products: AuthoritativeProductIdentity[];
  lineFinancials: PlanningLineFinancialSnapshot[];
  lineNames: ReturnType<typeof canonicalLineNames>;
}

async function safePgQuery(
  db: Database,
  sql: string,
  bind?: unknown[],
): Promise<Record<string, any>[] | null> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return null;
  }
  try {
    const raw = await db.sequelize.query(sql, bind ? { bind } : undefined);
    return extractSqlRows(raw);
  } catch {
    return null;
  }
}

function parseJsonObject(value: unknown): Record<string, any> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, any>;
  }
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, any>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function parseJsonArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mapOntologyStatusToLifecycleKind(rawStatus: unknown): ProductLifecycleKind {
  const s = String(rawStatus ?? '')
    .trim()
    .toLowerCase();
  return s === 'active' || s === 'formal' || s === '现售' || s === '在售' ? 'formal' : 'candidate';
}

function normalizeMaturity(raw: unknown): ProductMaturityCode | null {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase();
  return (PRODUCT_MATURITY_CODES as readonly string[]).includes(s)
    ? (s as ProductMaturityCode)
    : null;
}

function normalizeTags(raw: unknown): string[] {
  const list = parseJsonArray(raw);
  const out = new Set<string>();
  for (const item of list) {
    const t = toNullableString(item);
    if (t) out.add(t);
  }
  return Array.from(out);
}

function normalizeSpecs(raw: unknown): ProductSpecItem[] {
  const out: ProductSpecItem[] = [];
  for (const item of parseJsonArray(raw)) {
    const p = toPlainRow(item);
    const key = toNullableString(p.key);
    const label = toNullableString(p.label ?? key);
    if (!key || !label) continue;
    const values = parseJsonArray(p.values)
      .map((v) => toNullableString(v))
      .filter((v): v is string => v !== null);
    out.push({ key, label, values });
  }
  return out;
}

function normalizeCounterparts(raw: unknown): ProductCounterpartItem[] {
  const out: ProductCounterpartItem[] = [];
  for (const item of parseJsonArray(raw)) {
    const p = toPlainRow(item);
    const id = toNullableString(p.id);
    if (!id) continue;
    out.push({
      id,
      company: String(p.company ?? '').trim(),
      model: String(p.model ?? '').trim(),
      strength: String(p.strength ?? '').trim(),
      position: String(p.position ?? '').trim(),
      status: String(p.status ?? '').trim(),
    });
  }
  return out;
}

export interface ResolvedPlanningCatalogResult {
  families: AuthoritativeProductFamily[];
  series: AuthoritativeProductSeries[];
  products: Array<{
    id: string;
    code: string;
    name: string;
    canonicalLineCode: CanonicalProductLineCode;
    familyCode: string | null;
    seriesKey: string | null;
    status: string;
    note: string;
    primarySapCode: string | null;
    maturityCode: ProductMaturityCode | null;
    tags: string[];
    specs: ProductSpecItem[];
    counterparts: ProductCounterpartItem[];
  }>;
}

/**
 * Faithfully replays `planning.plan_catalog_versions` (`baseline` + `ops`) in full parity with
 * `resolveCatalog()`:
 * - Preserves Level-2 `families` and Level-3 `series` (never flattening or leaking them as products!).
 * - Branches strictly on `op.kind` (`'family' | 'series' | undefined`) so family/series `add` ops
 *   are NEVER ingested as fake products.
 * - Applies `add | remove | delete | rename | status | note | move | tags | upsert | update`.
 * - Enforces delete-non-empty guards for families and series with surviving live products.
 * - Maps every item strictly into a canonical line code (`L1`–`L5`).
 */
export function resolvePlanningCatalogSnapshot(
  rawLineId: string,
  rawProductLine: string,
  baselineRaw: unknown,
  opsRaw: unknown,
): ResolvedPlanningCatalogResult | null {
  const baseline = parseJsonObject(baselineRaw);
  const canonicalLine = resolveCanonicalLineCode({
    lineCode: rawProductLine || rawLineId,
  });
  if (!canonicalLine) return null;

  interface FamilyState {
    code: string;
    name: string;
    note: string;
    removed: boolean;
  }
  interface SeriesState {
    id: string;
    name: string;
    family: string;
    inResearch: boolean;
    note: string;
    removed: boolean;
  }
  interface ProductState {
    id: string;
    code: string;
    name: string;
    family: string | null;
    series: string | null;
    status: string;
    note: string;
    sap: string | null;
    maturity: ProductMaturityCode | null;
    tags: string[];
    specs: ProductSpecItem[];
    counterparts: ProductCounterpartItem[];
    removed: boolean;
  }

  const families = new Map<string, FamilyState>();
  const series = new Map<string, SeriesState>();
  const products = new Map<string, ProductState>();

  for (const rawFam of parseJsonArray(baseline.families)) {
    const f = toPlainRow(rawFam);
    const code = toNullableString(f.code ?? f.id);
    const name = toNullableString(f.name ?? f.display_name ?? code);
    if (!code || !name) continue;
    families.set(code, {
      code,
      name,
      note: String(f.note ?? '').trim(),
      removed: false,
    });
  }

  for (const rawSer of parseJsonArray(baseline.series)) {
    const s = toPlainRow(rawSer);
    const id = toNullableString(s.id ?? s.code);
    const family = toNullableString(s.family ?? s.familyCode ?? s.fc);
    const name = toNullableString(s.name ?? s.display_name ?? id);
    if (!id || !family || !name) continue;
    series.set(id, {
      id,
      name,
      family,
      inResearch: Boolean(s.inResearch ?? s.res ?? s.status === '在研'),
      note: String(s.note ?? '').trim(),
      removed: false,
    });
  }

  const candidateLists: unknown[] = [
    baseline.products,
    baseline.items,
    baseline.models,
    baseline.nodes,
  ];
  for (const list of candidateLists) {
    for (const rawEntry of parseJsonArray(list)) {
      const entry = toPlainRow(rawEntry);
      const id = toNullableString(entry.id ?? entry.product_id ?? entry.key ?? entry.code);
      const code = toNullableString(entry.code ?? entry.model_code ?? entry.product_code ?? id);
      const name = toNullableString(entry.name ?? entry.display_name ?? entry.title ?? code);
      if (!code || !name) continue;
      const key = id ?? code;
      products.set(key, {
        id: key,
        code,
        name,
        family: toNullableString(entry.family ?? entry.familyCode ?? entry.fc),
        series: toNullableString(entry.series ?? entry.seriesId ?? entry.sr),
        status: String(entry.status ?? '').trim(),
        note: String(entry.note ?? '').trim(),
        sap: toNullableString(entry.sap ?? entry.sap_code ?? entry.primary_sap_code),
        maturity: normalizeMaturity(entry.maturity),
        tags: normalizeTags(entry.tags),
        specs: normalizeSpecs(entry.specs),
        counterparts: normalizeCounterparts(entry.counterparts),
        removed: false,
      });
    }
  }

  for (const rawOp of parseJsonArray(opsRaw)) {
    const op = toPlainRow(rawOp);
    const opType = String(op.op ?? op.type ?? '')
      .trim()
      .toLowerCase();
    const nodeKind = toNullableString(op.kind)?.toLowerCase() ?? null;
    const key = toNullableString(op.id ?? op.key ?? op.code);
    if (!key || opType === 'clear') continue;

    // 1. Family node ops — NEVER leak into products!
    if (nodeKind === 'family') {
      const existing = families.get(key);
      if (opType === 'add') {
        if (!existing) {
          families.set(key, {
            code: key,
            name: toNullableString(op.name ?? key) ?? key,
            note: String(op.note ?? '').trim(),
            removed: false,
          });
        }
      } else if (existing) {
        if (opType === 'remove' || opType === 'delete') existing.removed = true;
        else if (opType === 'rename' && toNullableString(op.name)) existing.name = String(op.name).trim();
        else if (opType === 'note') existing.note = String(op.note ?? '').trim();
      }
      continue;
    }

    // 2. Series node ops — NEVER leak into products!
    if (nodeKind === 'series') {
      const existing = series.get(key);
      if (opType === 'add') {
        const fam = toNullableString(op.family);
        const famState = fam ? families.get(fam) : undefined;
        if (!existing && fam && famState && !famState.removed) {
          series.set(key, {
            id: key,
            name: toNullableString(op.name ?? key) ?? key,
            family: fam,
            inResearch: Boolean(op.inResearch ?? op.res ?? op.status === '在研'),
            note: String(op.note ?? '').trim(),
            removed: false,
          });
        }
      } else if (existing) {
        if (opType === 'remove' || opType === 'delete') existing.removed = true;
        else if (opType === 'rename' && toNullableString(op.name)) existing.name = String(op.name).trim();
        else if (opType === 'note') existing.note = String(op.note ?? '').trim();
      }
      continue;
    }

    // 3. Unknown non-product kind -> ignore safely
    if (nodeKind && nodeKind !== 'product') continue;

    // 4. Product ops
    const target = products.get(key);
    if (opType === 'add' || opType === 'upsert' || opType === 'update') {
      const payload = toPlainRow(op.value ?? op.item ?? op);
      if (opType === 'add' && target) continue;
      const fam = toNullableString(payload.family ?? payload.familyCode ?? target?.family);
      const ser = toNullableString(payload.series ?? payload.seriesId ?? target?.series);
      if (opType === 'add' && fam && families.size > 0) {
        const famState = families.get(fam);
        if (!famState || famState.removed) continue;
        if (ser) {
          const serState = series.get(ser);
          if (!serState || serState.removed || serState.family !== fam) continue;
        }
      }
      const code = toNullableString(payload.code ?? payload.model_code ?? target?.code ?? key);
      const name = toNullableString(payload.name ?? payload.display_name ?? target?.name ?? code);
      if (!code || !name) continue;
      products.set(key, {
        id: key,
        code,
        name,
        family: fam,
        series: ser,
        status: String(payload.status ?? target?.status ?? '').trim(),
        note: String(payload.note ?? target?.note ?? '').trim(),
        sap: toNullableString(payload.sap ?? payload.sap_code ?? target?.sap),
        maturity: normalizeMaturity(payload.maturity) ?? target?.maturity ?? null,
        tags: payload.tags !== undefined ? normalizeTags(payload.tags) : (target?.tags ?? []),
        specs: payload.specs !== undefined ? normalizeSpecs(payload.specs) : (target?.specs ?? []),
        counterparts:
          payload.counterparts !== undefined
            ? normalizeCounterparts(payload.counterparts)
            : (target?.counterparts ?? []),
        removed: false,
      });
      continue;
    }

    if (!target) continue;
    if (opType === 'remove' || opType === 'delete') {
      target.removed = true;
    } else if (opType === 'rename') {
      const nextName = toNullableString(op.name);
      if (nextName) target.name = nextName;
    } else if (opType === 'status') {
      target.status = String(op.status ?? '').trim();
    } else if (opType === 'note') {
      target.note = String(op.note ?? '').trim();
    } else if (opType === 'tags') {
      target.tags = normalizeTags(op.tags);
      if (op.maturity !== undefined) {
        target.maturity = normalizeMaturity(op.maturity);
      }
    } else if (opType === 'move') {
      const nextFam = toNullableString(op.family);
      const nextSer = toNullableString(op.series);
      if (nextFam) {
        const famState = families.get(nextFam);
        if (!famState || famState.removed) continue;
        if (nextSer) {
          const serState = series.get(nextSer);
          if (!serState || serState.removed || serState.family !== nextFam) continue;
        }
        target.family = nextFam;
        target.series = nextSer;
      }
    }
  }

  // Guard: do not remove series or families that still contain live products
  const liveProducts = Array.from(products.values()).filter((p) => !p.removed);
  for (const s of series.values()) {
    if (s.removed && liveProducts.some((p) => p.series === s.id)) {
      s.removed = false;
    }
  }
  for (const f of families.values()) {
    if (f.removed && liveProducts.some((p) => p.family === f.code)) {
      f.removed = false;
    }
  }

  const resolvedFamilies: AuthoritativeProductFamily[] = Array.from(families.values())
    .filter((f) => !f.removed)
    .map((f) => ({
      canonicalLineCode: resolveCanonicalLineCode({ familyCode: f.code, lineCode: canonicalLine }) ?? canonicalLine,
      familyCode: f.code,
      displayName: f.name,
      status: 'active',
      note: f.note,
      source: 'planning',
    }));

  const resolvedSeries: AuthoritativeProductSeries[] = Array.from(series.values())
    .filter((s) => {
      if (s.removed) return false;
      const fam = families.get(s.family);
      return !fam || !fam.removed;
    })
    .map((s) => ({
      canonicalLineCode:
        resolveCanonicalLineCode({ familyCode: s.family, lineCode: canonicalLine }) ?? canonicalLine,
      familyCode: s.family,
      seriesKey: s.id,
      displayName: s.name,
      status: s.inResearch ? 'in_research' : 'active',
      inResearch: s.inResearch,
      note: s.note,
      source: 'planning',
    }));

  const resolvedProducts = liveProducts.map((p) => {
    const resolvedLine =
      resolveCanonicalLineCode({
        familyCode: p.family,
        lineCode: canonicalLine,
        modelCode: p.code,
      }) ?? canonicalLine;
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      canonicalLineCode: resolvedLine,
      familyCode: p.family,
      seriesKey: p.series,
      status: p.status,
      note: p.note,
      primarySapCode: p.sap,
      maturityCode: p.maturity,
      tags: p.tags,
      specs: p.specs,
      counterparts: p.counterparts,
    };
  });

  return {
    families: resolvedFamilies,
    series: resolvedSeries,
    products: resolvedProducts,
  };
}

function upsertCanonicalLine(
  lineMap: Map<CanonicalProductLineCode, AuthoritativeProductLine>,
  code: CanonicalProductLineCode,
  source: 'ontology' | 'planning',
  ontologyEntityId: string | null = null,
): AuthoritativeProductLine {
  const meta = getCanonicalLineMeta(code);
  const existing = lineMap.get(code);
  if (existing) {
    if (existing.source !== source) existing.source = 'merged';
    if (!existing.ontologyEntityId && ontologyEntityId) {
      existing.ontologyEntityId = ontologyEntityId;
    }
    return existing;
  }
  const created: AuthoritativeProductLine = {
    lineCode: code,
    prefix: meta.prefix,
    shortLabel: meta.shortLabel,
    displayName: meta.displayName,
    source,
    ontologyEntityId,
    status: 'active',
  };
  lineMap.set(code, created);
  return created;
}

/**
 * Safe read-only identity & line-level resolver across `public.ont_entities`,
 * `public.ont_entity_relations` (`BELONGS_TO_LINE`), `planning.planning_lines`,
 * `planning.plan_catalog_versions`, `planning.plan_items`, and `planning.base_sync_records`.
 *
 * Canonical 5-Line Invariant:
 * - Strictly filters `planning.planning_lines` to `is_active = TRUE AND status = 'active' AND product_line_id IS NOT NULL`.
 * - Hard-excludes company (`CO`), sales departments (`ES/IS/OS/EC`), research (`RD`), function (`FN`), and archived units.
 * - Deterministically collapses ALL line codes/aliases (`L1–L5`, `EL/IM/NO/DA/SE`) into the 5 canonical lines (`L1–L5`).
 * - Preserves full 4-level catalog hierarchy (`Line -> Family -> Series? -> Model`) from `plan_catalog_versions`.
 *
 * Security & Isolation:
 * - Read-only (`SELECT` only); NEVER writes to `public.ont_*` or `planning.*`.
 * - Gracefully catches missing schemas/tables in isolated test DBs.
 * - Line-level financial records (`planning.base_sync_records`) are ONLY queried and returned
 *   when `options.canViewBusinessFinancials === true`.
 */
export async function readAuthoritativePlanningOntology(
  db: Database,
  options: { canViewBusinessFinancials: boolean },
): Promise<PlanningOntologySnapshot> {
  const lineMap = new Map<CanonicalProductLineCode, AuthoritativeProductLine>();
  const familyMap = new Map<string, AuthoritativeProductFamily>();
  const seriesMap = new Map<string, AuthoritativeProductSeries>();
  const productByCode = new Map<string, AuthoritativeProductIdentity>();
  const entityIdToLine = new Map<string, CanonicalProductLineCode>();

  let ontologyAvailable = false;
  let planningAvailable = false;

  const [platformLines, ontEntities, ontRelations, planningLines, catalogRows, planItems, syncRows] =
    await Promise.all([
      readPlatformLines(db),
      safePgQuery(
        db,
        `SELECT "entity_id", "entity_type", "canonical_code", "display_name", "owner_line", "status", "attrs_json"
         FROM "public"."ont_entities"
         WHERE "entity_type" IN ('product_line', 'product_model')
           AND "expired_at" IS NULL`,
      ),
      safePgQuery(
        db,
        `SELECT "from_entity_id", "to_entity_id"
         FROM "public"."ont_entity_relations"
         WHERE "relation_type" = 'BELONGS_TO_LINE'
           AND "expired_at" IS NULL`,
      ),
      // Strictly active product lines ONLY — excludes company/sales/research/function/archived!
      safePgQuery(
        db,
        `SELECT "line_id", "record_id", "product_line_id", "name", "status", "is_active"
         FROM "planning"."planning_lines"
         WHERE COALESCE("is_active", TRUE) = TRUE
           AND "status" = 'active'
           AND "product_line_id" IS NOT NULL`,
      ),
      // Prefer active planning_lines join when present, deduplicated deterministically per product_line
      safePgQuery(
        db,
        `SELECT DISTINCT ON (v."product_line") v."line_id", v."product_line", v."baseline", v."ops"
         FROM "planning"."plan_catalog_versions" v
         LEFT JOIN "planning"."planning_lines" l ON l."line_id" = v."line_id"
         WHERE v."baseline" IS NOT NULL
           AND (l."line_id" IS NULL OR (COALESCE(l."is_active", TRUE) = TRUE AND l."status" = 'active'))
         ORDER BY v."product_line", v."line_id"`,
      ),
      safePgQuery(
        db,
        `SELECT "record_id", "kind", "business_key", "body"
         FROM "planning"."plan_items"
         WHERE "kind" IN ('product', 'product_model', 'roadmap_product')`,
      ),
      options.canViewBusinessFinancials
        ? safePgQuery(
            db,
            `SELECT "table_id", "record_id", "fields"
             FROM "planning"."base_sync_records"
             LIMIT 200`,
          )
        : Promise.resolve(null),
    ]);
  const lineNames = canonicalLineNames(platformLines);

  // 1. Assemble public.ont_entities + public.ont_entity_relations (BELONGS_TO_LINE)
  if (ontEntities !== null) {
    ontologyAvailable = true;

    const modelToLineEntityId = new Map<string, string>();
    for (const rel of ontRelations ?? []) {
      const fromId = toNullableString(rel.from_entity_id);
      const toId = toNullableString(rel.to_entity_id);
      if (fromId && toId) {
        modelToLineEntityId.set(fromId, toId);
      }
    }

    for (const row of ontEntities) {
      if (String(row.entity_type) !== 'product_line') continue;
      const entityId = toNullableString(row.entity_id);
      const rawCode = toNullableString(row.canonical_code);
      const rawName = toNullableString(row.display_name);
      const canonical = resolveCanonicalLineCode({
        lineCode: rawCode,
        lineName: rawName,
        status: toNullableString(row.status),
      });
      if (!canonical) continue;
      if (entityId) {
        entityIdToLine.set(entityId, canonical);
      }
      upsertCanonicalLine(lineMap, canonical, 'ontology', entityId);
    }

    for (const row of ontEntities) {
      if (String(row.entity_type) !== 'product_model') continue;
      const entityId = toNullableString(row.entity_id);
      const code = toNullableString(row.canonical_code);
      const name = toNullableString(row.display_name) ?? code;
      if (!code || !name) continue;
      const attrs = parseJsonObject(row.attrs_json);
      const familyCode = toNullableString(attrs.family_code ?? attrs.family ?? attrs.familyCode);
      const seriesKey = toNullableString(attrs.series_key ?? attrs.series ?? attrs.seriesId);
      const relLineEntityId = entityId ? modelToLineEntityId.get(entityId) : undefined;
      const relCanonical = relLineEntityId ? entityIdToLine.get(relLineEntityId) : undefined;
      const canonicalLine =
        resolveCanonicalLineCode({
          familyCode,
          lineCode: relCanonical ?? toNullableString(attrs.product_line ?? attrs.catalog_line ?? row.owner_line),
          modelCode: code,
        }) ?? null;
      if (canonicalLine) {
        upsertCanonicalLine(lineMap, canonicalLine, 'ontology');
      }

      productByCode.set(code, {
        productCode: code,
        displayName: name,
        lifecycleKind: mapOntologyStatusToLifecycleKind(row.status),
        planningLineCode: canonicalLine,
        planningLineName: canonicalLine ? getCanonicalLineMeta(canonicalLine).displayName : null,
        familyCode,
        seriesKey,
        planningProductId: toNullableString(attrs.planning_product_id ?? attrs.planning_node_key),
        ontologyEntityId: entityId,
        primarySapCode: toNullableString(attrs.primary_sap_code ?? attrs.sap_code),
        maturityCode: normalizeMaturity(attrs.maturity_code ?? attrs.maturity),
        tags: normalizeTags(attrs.tags),
        note: String(attrs.note ?? '').trim(),
        specs: normalizeSpecs(attrs.specs),
        counterparts: normalizeCounterparts(attrs.counterparts),
        source: 'ontology',
      });
    }
  }

  // 2. Assemble planning.planning_lines + planning.plan_catalog_versions + planning.plan_items
  if (planningLines !== null || catalogRows !== null) {
    planningAvailable = true;
    const recordIdToCanonicalLine = new Map<string, CanonicalProductLineCode>();

    for (const row of planningLines ?? []) {
      const rawLineCode = toNullableString(row.product_line_id ?? row.line_id);
      const rawName = toNullableString(row.name);
      const rawStatus = toNullableString(row.status);
      if (isExcludedPlanningUnit(rawLineCode, rawName, rawStatus)) continue;
      const canonical = resolveCanonicalLineCode({
        lineCode: rawLineCode,
        lineName: rawName,
        status: rawStatus,
      });
      if (!canonical) continue;
      const recordId = toNullableString(row.record_id);
      if (recordId) recordIdToCanonicalLine.set(recordId, canonical);
      upsertCanonicalLine(lineMap, canonical, 'planning');
    }

    for (const cat of catalogRows ?? []) {
      const lineId = String(cat.line_id ?? '');
      const productLineCode = String(cat.product_line ?? lineId);
      const resolved = resolvePlanningCatalogSnapshot(lineId, productLineCode, cat.baseline, cat.ops);
      if (!resolved) continue;

      const catCanonical = resolveCanonicalLineCode({ lineCode: productLineCode || lineId });
      if (catCanonical) {
        upsertCanonicalLine(lineMap, catCanonical, 'planning');
      }

      for (const fam of resolved.families) {
        upsertCanonicalLine(lineMap, fam.canonicalLineCode, 'planning');
        if (!familyMap.has(fam.familyCode)) {
          familyMap.set(fam.familyCode, fam);
        }
      }

      for (const ser of resolved.series) {
        upsertCanonicalLine(lineMap, ser.canonicalLineCode, 'planning');
        if (!seriesMap.has(ser.seriesKey)) {
          seriesMap.set(ser.seriesKey, ser);
        }
      }

      for (const item of resolved.products) {
        upsertCanonicalLine(lineMap, item.canonicalLineCode, 'planning');
        const existing = productByCode.get(item.code);
        if (existing) {
          // Catalog provides exact canonical L1..L5 line + family/series disambiguation over division-level ontology owner_line
          existing.catalogLineCode = item.canonicalLineCode;
          existing.planningLineCode = item.canonicalLineCode;
          existing.planningLineName = getCanonicalLineMeta(item.canonicalLineCode).displayName;
          existing.familyCode = item.familyCode ?? existing.familyCode;
          existing.seriesKey = item.seriesKey ?? existing.seriesKey;
          existing.planningProductId = existing.planningProductId ?? item.id;
          existing.primarySapCode = existing.primarySapCode ?? item.primarySapCode;
          existing.maturityCode = existing.maturityCode ?? item.maturityCode;
          if (existing.tags.length === 0 && item.tags.length > 0) existing.tags = item.tags;
          if (!existing.note && item.note) existing.note = item.note;
          if (existing.specs.length === 0 && item.specs.length > 0) existing.specs = item.specs;
          if (existing.counterparts.length === 0 && item.counterparts.length > 0) {
            existing.counterparts = item.counterparts;
          }
          existing.source = 'merged';
        } else {
          productByCode.set(item.code, {
            productCode: item.code,
            displayName: item.name,
            lifecycleKind: 'formal',
            catalogLineCode: item.canonicalLineCode,
            planningLineCode: item.canonicalLineCode,
            planningLineName: getCanonicalLineMeta(item.canonicalLineCode).displayName,
            familyCode: item.familyCode,
            seriesKey: item.seriesKey,
            planningProductId: item.id,
            ontologyEntityId: null,
            primarySapCode: item.primarySapCode,
            maturityCode: item.maturityCode,
            tags: item.tags,
            note: item.note,
            specs: item.specs,
            counterparts: item.counterparts,
            source: 'planning',
          });
        }
      }
    }

    for (const pi of planItems ?? []) {
      const body = parseJsonObject(pi.body);
      const code = toNullableString(body.product_code ?? body.model_code ?? pi.business_key);
      const name = toNullableString(body.display_name ?? body.name ?? body.title ?? code);
      if (!code || !name) continue;
      const familyCode = toNullableString(body.family_code ?? body.family);
      const seriesKey = toNullableString(body.series_key ?? body.series);
      const recLine = recordIdToCanonicalLine.get(String(pi.record_id ?? '')) ?? null;
      const canonicalLine =
        resolveCanonicalLineCode({
          familyCode,
          lineCode: toNullableString(body.product_line ?? body.line_code) ?? recLine,
          lineName: toNullableString(body.line_name),
          modelCode: code,
        }) ?? null;

      // Skip plan_items belonging solely to excluded department records without valid product line
      if (!canonicalLine && isExcludedPlanningUnit(toNullableString(pi.record_id))) {
        continue;
      }

      if (canonicalLine) {
        upsertCanonicalLine(lineMap, canonicalLine, 'planning');
      }

      const existing = productByCode.get(code);
      if (existing) {
        existing.planningProductId = existing.planningProductId ?? String(pi.business_key);
        existing.planningLineCode = existing.planningLineCode ?? canonicalLine;
        existing.planningLineName =
          existing.planningLineCode ? getCanonicalLineMeta(existing.planningLineCode).displayName : null;
        existing.familyCode = existing.familyCode ?? familyCode;
        existing.seriesKey = existing.seriesKey ?? seriesKey;
        existing.primarySapCode = existing.primarySapCode ?? toNullableString(body.sap_code);
        existing.source = 'merged';
      } else {
        productByCode.set(code, {
          productCode: code,
          displayName: name,
          lifecycleKind: 'candidate',
          planningLineCode: canonicalLine,
          planningLineName: canonicalLine ? getCanonicalLineMeta(canonicalLine).displayName : null,
          familyCode,
          seriesKey,
          planningProductId: String(pi.business_key),
          ontologyEntityId: null,
          primarySapCode: toNullableString(body.sap_code),
          maturityCode: normalizeMaturity(body.maturity),
          tags: normalizeTags(body.tags),
          note: String(body.note ?? '').trim(),
          specs: normalizeSpecs(body.specs),
          counterparts: normalizeCounterparts(body.counterparts),
          source: 'planning',
        });
      }
    }
  }

  // 3. Assemble line-level financials ONLY when strictly authorized
  const lineFinancials: PlanningLineFinancialSnapshot[] = [];
  if (options.canViewBusinessFinancials) {
    for (const row of syncRows ?? []) {
      const fields = parseJsonObject(row.fields);
      const rawLineName = toNullableString(fields['产品线'] ?? fields['业务单元'] ?? fields.line_name);
      const canonicalLine = resolveCanonicalLineCode({ lineName: rawLineName });
      if (!canonicalLine) continue;
      const metrics: Record<string, number | null> = {};
      for (const [k, v] of Object.entries(fields)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          metrics[k] = v;
        }
      }
      lineFinancials.push({
        tableId: String(row.table_id ?? ''),
        recordId: String(row.record_id ?? ''),
        lineCode: canonicalLine,
        lineName: lineNames.name(canonicalLine),
        fiscalYear: toNullableString(fields['年度'] ?? fields.year),
        metrics,
      });
    }
  }

  // Deterministic L1 -> L5 order
  const orderedLines = Array.from(lineMap.values()).sort(
    (a, b) => getCanonicalLineMeta(a.lineCode).sortOrder - getCanonicalLineMeta(b.lineCode).sortOrder,
  );

  return {
    ontologyAvailable,
    planningAvailable,
    lines: orderedLines.map((line) => ({ ...line, displayName: lineNames.name(line.lineCode) })),
    families: Array.from(familyMap.values()),
    series: Array.from(seriesMap.values()),
    products: Array.from(productByCode.values(), (product) => (product.planningLineCode
      ? { ...product, planningLineName: lineNames.name(product.planningLineCode) } : product)),
    lineFinancials,
    lineNames,
  };
}

/**
 * Fast targeted single-product lookup against `public.ont_entities` (+ `BELONGS_TO_LINE`)
 * returning a strictly canonicalized 5-line identity.
 */
export async function findAuthoritativeOntologyProductDirect(
  db: Database,
  rawLookup: string,
): Promise<AuthoritativeProductIdentity | undefined> {
  const needle = rawLookup.trim();
  if (!needle) return undefined;

  const rows = await safePgQuery(
    db,
    `SELECT
       m."entity_id",
       m."canonical_code",
       m."display_name",
       m."owner_line",
       m."status",
       m."attrs_json",
       l."canonical_code" AS "rel_line_code",
       l."display_name" AS "rel_line_name",
       ol."display_name" AS "owner_line_name"
     FROM "public"."ont_entities" m
     LEFT JOIN "public"."ont_entity_relations" r
       ON r."from_entity_id" = m."entity_id"
      AND r."relation_type" = 'BELONGS_TO_LINE'
      AND r."expired_at" IS NULL
     LEFT JOIN "public"."ont_entities" l
       ON l."entity_id" = r."to_entity_id"
      AND l."entity_type" = 'product_line'
      AND l."expired_at" IS NULL
     LEFT JOIN "public"."ont_entities" ol
       ON ol."canonical_code" = m."owner_line"
      AND ol."entity_type" = 'product_line'
      AND ol."expired_at" IS NULL
     WHERE m."entity_type" = 'product_model'
       AND m."expired_at" IS NULL
       AND (
         m."canonical_code" = $1
         OR m."entity_id"::text = $1
         OR LOWER(m."canonical_code") = LOWER($1)
         OR LOWER(m."entity_id"::text) = LOWER($1)
       )
     ORDER BY
       CASE
         WHEN m."canonical_code" = $1 OR m."entity_id"::text = $1 THEN 0
         ELSE 1
       END ASC
     LIMIT 1`,
    [needle],
  );

  const row = rows?.[0];
  if (!row) return undefined;

  const code = toNullableString(row.canonical_code);
  const name = toNullableString(row.display_name) ?? code;
  if (!code || !name) return undefined;

  const attrs = parseJsonObject(row.attrs_json);
  const familyCode = toNullableString(attrs.family_code ?? attrs.family ?? attrs.familyCode);
  const seriesKey = toNullableString(attrs.series_key ?? attrs.series ?? attrs.seriesId);
  const canonicalLine = resolveCanonicalLineCode({
    familyCode,
    lineCode: toNullableString(row.rel_line_code) ?? toNullableString(row.owner_line),
    lineName: toNullableString(row.rel_line_name) ?? toNullableString(row.owner_line_name),
    modelCode: code,
  });

  return {
    productCode: code,
    displayName: name,
    lifecycleKind: mapOntologyStatusToLifecycleKind(row.status),
    planningLineCode: canonicalLine,
    planningLineName: canonicalLine ? getCanonicalLineMeta(canonicalLine).displayName : null,
    familyCode,
    seriesKey,
    planningProductId: toNullableString(attrs.planning_product_id ?? attrs.planning_node_key),
    ontologyEntityId: toNullableString(row.entity_id),
    primarySapCode: toNullableString(attrs.primary_sap_code ?? attrs.sap_code),
    maturityCode: normalizeMaturity(attrs.maturity_code ?? attrs.maturity),
    tags: normalizeTags(attrs.tags),
    note: String(attrs.note ?? '').trim(),
    specs: normalizeSpecs(attrs.specs),
    counterparts: normalizeCounterparts(attrs.counterparts),
    source: 'ontology',
  };
}
