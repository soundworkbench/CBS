import type { Database } from '@nocobase/database';
import type { ProductLifecycleKind } from '../../shared/product-workbench/types';
import { isPostgresDb } from '../sap-plm-service';
import { extractSqlRows, toNullableString, toPlainRow } from './errors';

export interface AuthoritativeProductLine {
  lineCode: string;
  displayName: string;
  source: 'ontology' | 'planning' | 'merged';
  ontologyEntityId: string | null;
  status: string;
}

export interface AuthoritativeProductIdentity {
  productCode: string;
  displayName: string;
  lifecycleKind: ProductLifecycleKind;
  planningLineCode: string | null;
  planningLineName: string | null;
  planningProductId: string | null;
  ontologyEntityId: string | null;
  primarySapCode: string | null;
  source: 'ontology' | 'planning' | 'merged';
}

export interface PlanningLineFinancialSnapshot {
  tableId: string;
  recordId: string;
  lineName: string | null;
  fiscalYear: string | null;
  metrics: Record<string, number | null>;
}

export interface PlanningOntologySnapshot {
  ontologyAvailable: boolean;
  planningAvailable: boolean;
  lines: AuthoritativeProductLine[];
  products: AuthoritativeProductIdentity[];
  lineFinancials: PlanningLineFinancialSnapshot[];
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
  const s = String(rawStatus ?? '').trim().toLowerCase();
  return s === 'active' ? 'formal' : 'candidate';
}

/**
 * Safely resolves catalog items from `planning.plan_catalog_versions` (`baseline` + `ops`),
 * handling missing or empty baseline gracefully without duplicating planning tables.
 */
function extractCatalogProducts(
  lineId: string,
  productLineCode: string,
  baselineRaw: unknown,
  opsRaw: unknown,
): Array<{ id: string; code: string; name: string; lineCode: string }> {
  const baseline = parseJsonObject(baselineRaw);
  const items = new Map<string, { id: string; code: string; name: string; lineCode: string }>();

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
      items.set(id ?? code, {
        id: id ?? `${lineId}:${code}`,
        code,
        name,
        lineCode: productLineCode || lineId,
      });
    }
  }

  for (const rawOp of parseJsonArray(opsRaw)) {
    const op = toPlainRow(rawOp);
    const kind = String(op.op ?? op.type ?? '').toLowerCase();
    const key = toNullableString(op.id ?? op.key ?? op.code);
    if (!key) continue;
    if (kind === 'delete' || kind === 'remove') {
      items.delete(key);
    } else if (kind === 'add' || kind === 'upsert' || kind === 'update') {
      const payload = toPlainRow(op.value ?? op.item ?? op);
      const code = toNullableString(payload.code ?? payload.model_code ?? key);
      const name = toNullableString(payload.name ?? payload.display_name ?? code);
      if (code && name) {
        items.set(key, {
          id: key,
          code,
          name,
          lineCode: productLineCode || lineId,
        });
      }
    }
  }

  return Array.from(items.values());
}

/**
 * Safe read-only identity & line-level resolver across `public.ont_entities`,
 * `public.ont_entity_relations` (`BELONGS_TO_LINE`), `planning.planning_lines`,
 * `planning.plan_catalog_versions`, `planning.plan_items`, and `planning.base_sync_records`.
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
  const lineMap = new Map<string, AuthoritativeProductLine>();
  const productByCode = new Map<string, AuthoritativeProductIdentity>();
  const entityIdToLine = new Map<string, { lineCode: string; displayName: string }>();

  let ontologyAvailable = false;
  let planningAvailable = false;

  // Parallelize all independent read-only SELECTs across public.ont_* and planning.*
  const [ontEntities, ontRelations, planningLines, catalogRows, planItems, syncRows] =
    await Promise.all([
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
      safePgQuery(
        db,
        `SELECT "line_id", "record_id", "product_line_id", "name", "status", "is_active"
         FROM "planning"."planning_lines"
         WHERE COALESCE("is_active", TRUE) = TRUE`,
      ),
      safePgQuery(
        db,
        `SELECT "line_id", "product_line", "baseline", "ops"
         FROM "planning"."plan_catalog_versions"
         WHERE "baseline" IS NOT NULL`,
      ),
      safePgQuery(
        db,
        `SELECT "record_id", "kind", "business_key", "body"
         FROM "planning"."plan_items"
         WHERE "kind" IN ('product', 'product_model', 'roadmap_product')`,
      ),
      // Line-level financials ONLY when strictly authorized (`canViewBusinessFinancials === true`)
      options.canViewBusinessFinancials
        ? safePgQuery(
            db,
            `SELECT "table_id", "record_id", "fields"
             FROM "planning"."base_sync_records"
             LIMIT 200`,
          )
        : Promise.resolve(null),
    ]);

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
      const code = toNullableString(row.canonical_code);
      const name = toNullableString(row.display_name) ?? code;
      if (!code || !name) continue;
      if (entityId) {
        entityIdToLine.set(entityId, { lineCode: code, displayName: name });
      }
      lineMap.set(code, {
        lineCode: code,
        displayName: name,
        source: 'ontology',
        ontologyEntityId: entityId,
        status: String(row.status ?? 'active'),
      });
    }

    for (const row of ontEntities) {
      if (String(row.entity_type) !== 'product_model') continue;
      const entityId = toNullableString(row.entity_id);
      const code = toNullableString(row.canonical_code);
      const name = toNullableString(row.display_name) ?? code;
      if (!code || !name) continue;
      const attrs = parseJsonObject(row.attrs_json);
      const relLineEntityId = entityId ? modelToLineEntityId.get(entityId) : undefined;
      const relLine = relLineEntityId ? entityIdToLine.get(relLineEntityId) : undefined;
      const lineCode = relLine?.lineCode ?? toNullableString(row.owner_line);
      const lineName = relLine?.displayName ?? (lineCode ? lineMap.get(lineCode)?.displayName ?? null : null);

      productByCode.set(code, {
        productCode: code,
        displayName: name,
        lifecycleKind: mapOntologyStatusToLifecycleKind(row.status),
        planningLineCode: lineCode,
        planningLineName: lineName,
        planningProductId: toNullableString(attrs.planning_product_id ?? attrs.planning_node_key),
        ontologyEntityId: entityId,
        primarySapCode: toNullableString(attrs.primary_sap_code ?? attrs.sap_code),
        source: 'ontology',
      });
    }
  }

  // 2. Assemble planning.planning_lines + planning.plan_catalog_versions + planning.plan_items
  if (planningLines !== null) {
    planningAvailable = true;
    const recordIdToLineCode = new Map<string, string>();
    for (const row of planningLines) {
      const lineCode = toNullableString(row.product_line_id ?? row.line_id);
      const recordId = toNullableString(row.record_id);
      const name = toNullableString(row.name) ?? lineCode;
      if (!lineCode || !name) continue;
      if (recordId) recordIdToLineCode.set(recordId, lineCode);
      const existing = lineMap.get(lineCode);
      if (existing) {
        existing.source = 'merged';
      } else {
        lineMap.set(lineCode, {
          lineCode,
          displayName: name,
          source: 'planning',
          ontologyEntityId: null,
          status: String(row.status ?? 'active'),
        });
      }
    }

    for (const cat of catalogRows ?? []) {
      const lineId = String(cat.line_id ?? '');
      const productLineCode = String(cat.product_line ?? lineId);
      const extracted = extractCatalogProducts(lineId, productLineCode, cat.baseline, cat.ops);
      for (const item of extracted) {
        const existing = productByCode.get(item.code);
        if (existing) {
          existing.planningProductId = existing.planningProductId ?? item.id;
          existing.planningLineCode = existing.planningLineCode ?? item.lineCode;
          existing.source = 'merged';
        } else {
          productByCode.set(item.code, {
            productCode: item.code,
            displayName: item.name,
            lifecycleKind: 'formal',
            planningLineCode: item.lineCode,
            planningLineName: lineMap.get(item.lineCode)?.displayName ?? null,
            planningProductId: item.id,
            ontologyEntityId: null,
            primarySapCode: null,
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
      const lineCode = recordIdToLineCode.get(String(pi.record_id ?? '')) ?? null;
      const existing = productByCode.get(code);
      if (existing) {
        existing.planningProductId = existing.planningProductId ?? String(pi.business_key);
        existing.planningLineCode = existing.planningLineCode ?? lineCode;
        existing.source = 'merged';
      } else {
        productByCode.set(code, {
          productCode: code,
          displayName: name,
          lifecycleKind: 'candidate',
          planningLineCode: lineCode,
          planningLineName: lineCode ? lineMap.get(lineCode)?.displayName ?? null : null,
          planningProductId: String(pi.business_key),
          ontologyEntityId: null,
          primarySapCode: toNullableString(body.sap_code),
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
      const metrics: Record<string, number | null> = {};
      for (const [k, v] of Object.entries(fields)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          metrics[k] = v;
        }
      }
      lineFinancials.push({
        tableId: String(row.table_id ?? ''),
        recordId: String(row.record_id ?? ''),
        lineName: toNullableString(fields['产品线'] ?? fields['业务单元'] ?? fields.line_name),
        fiscalYear: toNullableString(fields['年度'] ?? fields.year),
        metrics,
      });
    }
  }

  return {
    ontologyAvailable,
    planningAvailable,
    lines: Array.from(lineMap.values()),
    products: Array.from(productByCode.values()),
    lineFinancials,
  };
}

/**
 * Fast targeted single-product lookup against `public.ont_entities` (+ `BELONGS_TO_LINE`)
 * so `productDetailGet` avoids scanning all ~592 ontology models + planning tables when
 * resolving a single authoritative product by `canonical_code` or `entity_id`.
 * Strictly non-financial and read-only; returns `undefined` when not found so callers can fall back.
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
  const lineCode = toNullableString(row.rel_line_code) ?? toNullableString(row.owner_line);
  const lineName = toNullableString(row.rel_line_name) ?? toNullableString(row.owner_line_name);

  return {
    productCode: code,
    displayName: name,
    lifecycleKind: mapOntologyStatusToLifecycleKind(row.status),
    planningLineCode: lineCode,
    planningLineName: lineName,
    planningProductId: toNullableString(attrs.planning_product_id ?? attrs.planning_node_key),
    ontologyEntityId: toNullableString(row.entity_id),
    primarySapCode: toNullableString(attrs.primary_sap_code ?? attrs.sap_code),
    source: 'ontology',
  };
}
