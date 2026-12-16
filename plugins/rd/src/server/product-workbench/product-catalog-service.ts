import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  CANONICAL_PRODUCT_LINES,
  getCanonicalLineMeta,
  isExcludedPlanningUnit,
  PRODUCT_LIFECYCLE_KINDS,
  PRODUCT_LIFECYCLE_STAGES,
  PRODUCT_MATURITY_CODES,
  PRODUCT_PROJECT_LINK_ROLES,
  PRODUCT_VERSION_STATUSES,
  PRODUCT_VERSION_TRACKS,
  resolveCanonicalLineCode,
  type CanonicalProductLineCode,
  type ProductCounterpartItem,
  type ProductLifecycleKind,
  type ProductLifecycleStage,
  type ProductMaturityCode,
  type ProductProjectLinkRole,
  type ProductSpecItem,
  type ProductTreeFamilyNode,
  type ProductTreeLineNode,
  type ProductTreeSeriesNode,
  type ProductVersionStatus,
  type ProductVersionTrack,
  type RdProductFamilyRecord,
  type RdProductProjectLinkRecord,
  type RdProductRecord,
  type RdProductSeriesRecord,
  type RdProductVersionRecord,
  type UnlinkedProjectSummary,
} from '../../shared/product-workbench/index';
import {
  assertCasUpdated,
  assertNoPii,
  isUniqueConstraintError,
  ProductWorkbenchError,
  requireModel,
  runInTx,
  toIso,
  toNullableInt,
  toNullableString,
  toPlainRow,
  txOpts,
  type ProductWorkbenchActor,
} from './errors';
import {
  findAuthoritativeOntologyProductDirect,
  readAuthoritativePlanningOntology,
  type AuthoritativeProductIdentity,
  type AuthoritativeProductLine,
} from './planning-ontology-reader';
import { listProductImages, loadPrimaryImageMap } from './product-image-service';

const SafePositiveIdSchema = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const IsoDateOptionalSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期必须为 YYYY-MM-DD 格式')
  .nullable()
  .optional();

const ProductSpecItemSchema = z.object({
  key: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  values: z.array(z.string().trim().max(200)).max(24).default([]),
});

const ProductCounterpartItemSchema = z.object({
  id: z.string().trim().min(1).max(128),
  company: z.string().trim().max(128).default(''),
  model: z.string().trim().max(128).default(''),
  strength: z.string().trim().max(64).default(''),
  position: z.string().trim().max(64).default(''),
  status: z.string().trim().max(64).default(''),
});

const ProductCreateSchema = z.object({
  product_code: z.string().trim().min(1, '产品编码 product_code 不能为空').max(128),
  display_name: z.string().trim().min(1, '产品名称 display_name 不能为空').max(255),
  lifecycle_kind: z.enum(PRODUCT_LIFECYCLE_KINDS).default('candidate'),
  lifecycle_stage: z.enum(PRODUCT_LIFECYCLE_STAGES).default('planning'),
  planning_line_code: z.string().trim().max(128).nullable().optional(),
  family_code: z.string().trim().max(64).nullable().optional(),
  series_key: z.string().trim().max(128).nullable().optional(),
  maturity_code: z.enum(PRODUCT_MATURITY_CODES).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(64)).max(32).optional(),
  note: z.string().trim().max(2000).optional(),
  specs: z.array(ProductSpecItemSchema).max(40).optional(),
  counterparts: z.array(ProductCounterpartItemSchema).max(40).optional(),
  sort_order: z.coerce.number().int().min(0).max(100000).optional(),
  planning_product_id: z.string().trim().max(128).nullable().optional(),
  ontology_entity_id: z.string().trim().max(128).nullable().optional(),
  primary_sap_code: z.string().trim().max(128).nullable().optional(),
  eol_date: IsoDateOptionalSchema,
  eol_replacement_product_id: SafePositiveIdSchema.nullable().optional(),
  quality_health_override: z.string().trim().max(32).nullable().optional(),
  owner_role: z.string().trim().min(1).max(128).default('产品经理'),
});

const ProductUpdateSchema = z.object({
  id: SafePositiveIdSchema,
  expected_lock_version: z.coerce.number().int().min(1, '更新产品必须提供 expected_lock_version'),
  display_name: z.string().trim().min(1).max(255).optional(),
  lifecycle_stage: z.enum(PRODUCT_LIFECYCLE_STAGES).optional(),
  planning_line_code: z.string().trim().max(128).nullable().optional(),
  family_code: z.string().trim().max(64).nullable().optional(),
  series_key: z.string().trim().max(128).nullable().optional(),
  maturity_code: z.enum(PRODUCT_MATURITY_CODES).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(64)).max(32).optional(),
  note: z.string().trim().max(2000).optional(),
  specs: z.array(ProductSpecItemSchema).max(40).optional(),
  counterparts: z.array(ProductCounterpartItemSchema).max(40).optional(),
  sort_order: z.coerce.number().int().min(0).max(100000).optional(),
  planning_product_id: z.string().trim().max(128).nullable().optional(),
  ontology_entity_id: z.string().trim().max(128).nullable().optional(),
  primary_sap_code: z.string().trim().max(128).nullable().optional(),
  eol_date: IsoDateOptionalSchema,
  eol_replacement_product_id: SafePositiveIdSchema.nullable().optional(),
  quality_health_override: z.string().trim().max(32).nullable().optional(),
  owner_role: z.string().trim().min(1).max(128).optional(),
});

const ProductPromoteSchema = z.object({
  id: SafePositiveIdSchema,
  expected_lock_version: z.coerce.number().int().min(1, '转正必须提供 expected_lock_version'),
  planning_product_id: z.string().trim().min(1).max(128).nullable().optional(),
  ontology_entity_id: z.string().trim().min(1).max(128).nullable().optional(),
  lifecycle_stage: z.enum(PRODUCT_LIFECYCLE_STAGES).optional(),
});

const ProductVersionUpsertSchema = z.object({
  id: SafePositiveIdSchema.optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  product_id: SafePositiveIdSchema,
  version_code: z.string().trim().min(1, '版本编码 version_code 不能为空').max(128),
  version_track: z.enum(PRODUCT_VERSION_TRACKS).default('in_dev'),
  status: z.enum(PRODUCT_VERSION_STATUSES).default('draft'),
  bom_key: z.string().trim().max(128).nullable().optional(),
  bom_plant: z.string().trim().max(64).nullable().optional(),
  frozen_baseline_no: z.string().trim().max(128).nullable().optional(),
  launch_date: IsoDateOptionalSchema,
  target_ga_date: IsoDateOptionalSchema,
});

const ProductProjectLinkCreateSchema = z.object({
  product_id: SafePositiveIdSchema,
  project_work_item_id: z.string().trim().min(1, '项目 work_item_id 不能为空').max(128),
  target_version_id: SafePositiveIdSchema.nullable().optional(),
  link_role: z.enum(PRODUCT_PROJECT_LINK_ROLES).default('primary_delivery'),
  is_primary: z.boolean().default(false),
  note: z.string().trim().max(1000).default(''),
});

function parseJsonArraySafe(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Validates and canonicalizes a write-boundary `planning_line_code` (or `family_code`) into
 * one of the 5 canonical product lines (`L1`–`L5`), rejecting sales/company/support department codes.
 */
export function resolveAndValidateCanonicalLine(
  rawLineCode: string | null | undefined,
  familyCode?: string | null,
  required = false,
): CanonicalProductLineCode | null {
  const trimmedLine = toNullableString(rawLineCode);
  const trimmedFamily = toNullableString(familyCode);

  if (trimmedLine && isExcludedPlanningUnit(trimmedLine, trimmedLine)) {
    throw new ProductWorkbenchError(
      'INVALID_PRODUCT_LINE',
      400,
      `「${trimmedLine}」属于非产品线部门或已归档单元，仅允许归属 5 条规范产品线（L1/EL、L2/IM、L3/NO、L4/DA、L5/SE）`,
    );
  }

  if (!trimmedLine && !trimmedFamily) {
    if (required) {
      throw new ProductWorkbenchError(
        'INVALID_PRODUCT_LINE',
        400,
        '必须指定有效的规范产品线编码（L1/EL、L2/IM、L3/NO、L4/DA、L5/SE）',
      );
    }
    return null;
  }

  const canonical = resolveCanonicalLineCode({
    lineCode: trimmedLine,
    familyCode: trimmedFamily,
  });
  if (!canonical) {
    throw new ProductWorkbenchError(
      'INVALID_PRODUCT_LINE',
      400,
      `无效的产品线编码「${trimmedLine ?? trimmedFamily}」，仅允许 5 条规范产品线（L1/EL、L2/IM、L3/NO、L4/DA、L5/SE）`,
    );
  }
  return canonical;
}

export function mapProductRow(
  row: unknown,
  identitySource: RdProductRecord['identity_source'] = 'rd_products',
): RdProductRecord {
  const p = toPlainRow(row);
  const familyCode = toNullableString(p.family_code);
  const rawLine = toNullableString(p.planning_line_code);
  const canonicalLine =
    resolveCanonicalLineCode({
      familyCode,
      lineCode: rawLine,
      modelCode: toNullableString(p.product_code),
    }) ?? null;
  const rawMaturity = toNullableString(p.maturity_code)?.toUpperCase() ?? null;
  const maturityCode =
    rawMaturity && (PRODUCT_MATURITY_CODES as readonly string[]).includes(rawMaturity)
      ? (rawMaturity as ProductMaturityCode)
      : null;

  return {
    id: toNullableInt(p.id),
    product_code: String(p.product_code ?? ''),
    lifecycle_kind: (p.lifecycle_kind ?? 'candidate') as ProductLifecycleKind,
    lifecycle_stage: (p.lifecycle_stage ?? 'planning') as ProductLifecycleStage,
    planning_line_code: canonicalLine,
    planning_product_id: toNullableString(p.planning_product_id),
    ontology_entity_id: toNullableString(p.ontology_entity_id),
    primary_sap_code: toNullableString(p.primary_sap_code),
    display_name: String(p.display_name ?? ''),
    family_code: familyCode,
    series_key: toNullableString(p.series_key),
    maturity_code: maturityCode,
    tags: parseJsonArraySafe(p.tags_json ?? p.tags)
      .map((v) => toNullableString(v))
      .filter((v): v is string => v !== null),
    note: String(p.note ?? ''),
    specs: parseJsonArraySafe(p.specs_json ?? p.specs) as ProductSpecItem[],
    counterparts: parseJsonArraySafe(p.counterparts_json ?? p.counterparts) as ProductCounterpartItem[],
    eol_date: toNullableString(p.eol_date),
    eol_replacement_product_id: toNullableInt(p.eol_replacement_product_id),
    quality_health_override: toNullableString(p.quality_health_override),
    owner_role: String(p.owner_role ?? '产品经理'),
    lock_version: Number(p.lock_version ?? 1),
    identity_source: identitySource,
    parent_line_name: canonicalLine ? getCanonicalLineMeta(canonicalLine).displayName : null,
    created_at: toIso(p.created_at ?? p.createdAt),
    updated_at: toIso(p.updated_at ?? p.updatedAt),
  };
}

export function mapProductFamilyRow(row: unknown): RdProductFamilyRecord {
  const p = toPlainRow(row);
  const canonicalLine =
    resolveCanonicalLineCode({
      lineCode: toNullableString(p.canonical_line_code),
      familyCode: toNullableString(p.family_code),
    }) ?? 'L1';
  return {
    id: toNullableInt(p.id),
    canonical_line_code: canonicalLine,
    family_code: String(p.family_code ?? ''),
    display_name: String(p.display_name ?? ''),
    status: String(p.status ?? 'active'),
    note: String(p.note ?? ''),
    sort_order: Number(p.sort_order ?? 0),
    source_origin: (p.source_origin ?? 'rd_ssot') as RdProductFamilyRecord['source_origin'],
    lock_version: Number(p.lock_version ?? 1),
    created_at: toIso(p.created_at ?? p.createdAt),
    updated_at: toIso(p.updated_at ?? p.updatedAt),
  };
}

export function mapProductSeriesRow(row: unknown): RdProductSeriesRecord {
  const p = toPlainRow(row);
  const familyCode = String(p.family_code ?? '');
  const canonicalLine =
    resolveCanonicalLineCode({
      lineCode: toNullableString(p.canonical_line_code),
      familyCode,
    }) ?? 'L1';
  return {
    id: toNullableInt(p.id),
    canonical_line_code: canonicalLine,
    family_code: familyCode,
    series_key: String(p.series_key ?? ''),
    display_name: String(p.display_name ?? ''),
    status: String(p.status ?? 'active'),
    in_research: Boolean(p.in_research),
    note: String(p.note ?? ''),
    sort_order: Number(p.sort_order ?? 0),
    source_origin: (p.source_origin ?? 'rd_ssot') as RdProductSeriesRecord['source_origin'],
    lock_version: Number(p.lock_version ?? 1),
    created_at: toIso(p.created_at ?? p.createdAt),
    updated_at: toIso(p.updated_at ?? p.updatedAt),
  };
}

export function mapProductVersionRow(row: unknown): RdProductVersionRecord {
  const p = toPlainRow(row);
  return {
    id: Number(p.id),
    product_id: Number(p.product_id),
    version_code: String(p.version_code ?? ''),
    version_track: (p.version_track ?? 'in_dev') as ProductVersionTrack,
    status: (p.status ?? 'draft') as ProductVersionStatus,
    bom_key: toNullableString(p.bom_key),
    bom_plant: toNullableString(p.bom_plant),
    frozen_baseline_no: toNullableString(p.frozen_baseline_no),
    launch_date: toNullableString(p.launch_date),
    target_ga_date: toNullableString(p.target_ga_date),
    lock_version: Number(p.lock_version ?? 1),
    created_at: toIso(p.created_at ?? p.createdAt),
    updated_at: toIso(p.updated_at ?? p.updatedAt),
  };
}

export function mapProductProjectLinkRow(row: unknown): RdProductProjectLinkRecord {
  const p = toPlainRow(row);
  return {
    id: Number(p.id),
    product_id: Number(p.product_id),
    project_work_item_id: String(p.project_work_item_id ?? ''),
    target_version_id: toNullableInt(p.target_version_id),
    link_role: (p.link_role ?? 'primary_delivery') as ProductProjectLinkRole,
    is_primary: Boolean(p.is_primary),
    linked_by_user_id: String(p.linked_by_user_id ?? ''),
    linked_by_role: String(p.linked_by_role ?? ''),
    note: String(p.note ?? ''),
    lock_version: Number(p.lock_version ?? 1),
    created_at: toIso(p.created_at ?? p.createdAt),
    updated_at: toIso(p.updated_at ?? p.updatedAt),
  };
}

async function loadLeanProjects(
  db: Database,
  workItemIds?: readonly string[],
): Promise<Array<Record<string, any>>> {
  if (workItemIds && workItemIds.length === 0) return [];
  const projCol = db.getCollection('rd_projects');
  if (!projCol?.model || typeof projCol.model.findAll !== 'function') {
    return [];
  }
  const rows = await projCol.model.findAll({
    ...(workItemIds ? { where: { work_item_id: [...workItemIds] } } : {}),
    attributes: ['id', 'work_item_id', 'name', 'stage', 'status', 'is_test'],
    raw: true,
  });
  return Array.isArray(rows) ? rows.map(toPlainRow) : [];
}

async function safeFindCollectionRows(db: Database, collectionName: string): Promise<Record<string, any>[]> {
  const col = db.getCollection(collectionName);
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  try {
    const rows = await col.model.findAll({ order: [['id', 'ASC']], raw: true });
    return Array.isArray(rows) ? rows.map(toPlainRow) : [];
  } catch {
    return [];
  }
}

function extractUnlinkedProjects(
  projectRows: readonly Record<string, any>[],
  linkedWorkItemIds: Set<string>,
): UnlinkedProjectSummary[] {
  const unlinked: UnlinkedProjectSummary[] = [];
  for (const p of projectRows) {
    if (p.is_test === true) continue;
    const wid = toNullableString(p.work_item_id ?? p.id);
    if (!wid || linkedWorkItemIds.has(wid)) continue;
    // Strict Anti-Heuristic Invariant: NEVER auto-match by name or code!
    unlinked.push({
      work_item_id: wid,
      name: String(p.name ?? wid),
      stage: String(p.stage ?? ''),
      status: String(p.status ?? ''),
      unlinked: true,
    });
  }
  return unlinked;
}

function buildAuthoritativeProductRecord(
  ext: AuthoritativeProductIdentity,
  familyNameByCode: Map<string, string>,
  seriesNameByKey: Map<string, string>,
  primaryImageMap: Map<string, { id: number }>,
): RdProductRecord {
  const img = primaryImageMap.get(ext.productCode);
  return {
    id: null,
    product_code: ext.productCode,
    lifecycle_kind: ext.lifecycleKind,
    lifecycle_stage: ext.lifecycleKind === 'formal' ? 'on_sale' : 'planning',
    planning_line_code: ext.planningLineCode,
    planning_product_id: ext.planningProductId,
    ontology_entity_id: ext.ontologyEntityId,
    primary_sap_code: ext.primarySapCode,
    display_name: ext.displayName,
    family_code: ext.familyCode,
    family_name: ext.familyCode ? (familyNameByCode.get(ext.familyCode) ?? null) : null,
    series_key: ext.seriesKey,
    series_name: ext.seriesKey ? (seriesNameByKey.get(ext.seriesKey) ?? null) : null,
    maturity_code: ext.maturityCode,
    tags: ext.tags,
    note: ext.note,
    specs: ext.specs,
    counterparts: ext.counterparts,
    primary_image_id: img?.id ?? null,
    has_image: Boolean(img),
    eol_date: null,
    eol_replacement_product_id: null,
    quality_health_override: null,
    owner_role: '产品经理',
    lock_version: 1,
    identity_source: ext.source,
    parent_line_name: ext.planningLineCode
      ? getCanonicalLineMeta(ext.planningLineCode).displayName
      : null,
    linked_project_count: 0,
    version_count: 0,
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
  };
}

function findAuthoritativeProduct(
  products: readonly AuthoritativeProductIdentity[],
  rawLookup: string,
): AuthoritativeProductIdentity | undefined {
  const needle = rawLookup.trim();
  if (!needle) return undefined;
  const exact = products.find(
    (item) =>
      item.productCode === needle ||
      item.ontologyEntityId === needle ||
      item.planningProductId === needle,
  );
  if (exact) return exact;
  const lower = needle.toLowerCase();
  return products.find(
    (item) =>
      item.productCode.toLowerCase() === lower ||
      item.ontologyEntityId?.toLowerCase() === lower ||
      item.planningProductId?.toLowerCase() === lower,
  );
}

/**
 * Builds the canonical 5-line, 4-level Product Tree (`Line -> Family -> Series? -> Model`).
 */
export function assembleFourLevelTree(
  externalLines: readonly AuthoritativeProductLine[],
  families: readonly RdProductFamilyRecord[],
  series: readonly RdProductSeriesRecord[],
  products: readonly RdProductRecord[],
): {
  canonicalLines: ProductTreeLineNode[];
  unassignedProducts: RdProductRecord[];
} {
  const extLineByCode = new Map(externalLines.map((l) => [l.lineCode, l]));
  const familiesByLine = new Map<CanonicalProductLineCode, RdProductFamilyRecord[]>();
  const seriesByFamily = new Map<string, RdProductSeriesRecord[]>();

  for (const f of families) {
    const list = familiesByLine.get(f.canonical_line_code) ?? [];
    list.push(f);
    familiesByLine.set(f.canonical_line_code, list);
  }
  for (const s of series) {
    const list = seriesByFamily.get(s.family_code) ?? [];
    list.push(s);
    seriesByFamily.set(s.family_code, list);
  }

  const productsByLine = new Map<CanonicalProductLineCode, RdProductRecord[]>();
  const unassignedProducts: RdProductRecord[] = [];
  for (const p of products) {
    const lineCode = resolveCanonicalLineCode({
      familyCode: p.family_code,
      lineCode: p.planning_line_code,
      modelCode: p.product_code,
    });
    if (!lineCode) {
      unassignedProducts.push(p);
      continue;
    }
    const list = productsByLine.get(lineCode) ?? [];
    list.push(p);
    productsByLine.set(lineCode, list);
  }

  const canonicalLines: ProductTreeLineNode[] = CANONICAL_PRODUCT_LINES.map((spec) => {
    const ext = extLineByCode.get(spec.code);
    const lineFamilies = [...(familiesByLine.get(spec.code) ?? [])].sort(
      (a, b) => a.sort_order - b.sort_order || a.family_code.localeCompare(b.family_code),
    );
    const lineProducts = productsByLine.get(spec.code) ?? [];

    const familyNodeMap = new Map<string, ProductTreeFamilyNode>();
    for (const f of lineFamilies) {
      const famSeries = [...(seriesByFamily.get(f.family_code) ?? [])]
        .sort((a, b) => a.sort_order - b.sort_order || a.series_key.localeCompare(b.series_key))
        .map<ProductTreeSeriesNode>((s) => ({
          id: s.id,
          series_key: s.series_key,
          display_name: s.display_name,
          family_code: s.family_code,
          canonical_line_code: spec.code,
          status: s.status,
          in_research: s.in_research,
          note: s.note,
          sort_order: s.sort_order,
          source_origin: s.source_origin,
          lock_version: s.lock_version,
          products: [],
        }));
      familyNodeMap.set(f.family_code, {
        id: f.id,
        family_code: f.family_code,
        display_name: f.display_name,
        canonical_line_code: spec.code,
        status: f.status,
        note: f.note,
        sort_order: f.sort_order,
        source_origin: f.source_origin,
        lock_version: f.lock_version,
        series: famSeries,
        directProducts: [],
        productCount: 0,
      });
    }

    const ungroupedProducts: RdProductRecord[] = [];
    for (const prod of lineProducts) {
      const famCode = toNullableString(prod.family_code);
      if (!famCode) {
        ungroupedProducts.push(prod);
        continue;
      }
      let famNode = familyNodeMap.get(famCode);
      if (!famNode) {
        famNode = {
          id: null,
          family_code: famCode,
          display_name: prod.family_name || famCode,
          canonical_line_code: spec.code,
          status: 'active',
          note: '',
          sort_order: 999,
          source_origin: 'rd_ssot',
          lock_version: 1,
          series: [],
          directProducts: [],
          productCount: 0,
        };
        familyNodeMap.set(famCode, famNode);
      }

      const serKey = toNullableString(prod.series_key);
      if (serKey) {
        let serNode = famNode.series.find((s) => s.series_key === serKey);
        if (!serNode) {
          serNode = {
            id: null,
            series_key: serKey,
            display_name: prod.series_name || serKey,
            family_code: famCode,
            canonical_line_code: spec.code,
            status: 'active',
            in_research: false,
            note: '',
            sort_order: 999,
            source_origin: 'rd_ssot',
            lock_version: 1,
            products: [],
          };
          famNode.series.push(serNode);
        }
        serNode.products.push(prod);
      } else {
        famNode.directProducts.push(prod);
      }
      famNode.productCount += 1;
    }

    const familyNodes = Array.from(familyNodeMap.values());
    const seriesCount = familyNodes.reduce((sum, f) => sum + f.series.length, 0);

    return {
      lineCode: spec.code,
      prefix: spec.prefix,
      shortLabel: spec.shortLabel,
      displayName: spec.displayName,
      ontologyEntityId: ext?.ontologyEntityId ?? null,
      source: ext ? ext.source : 'rd_ssot',
      status: 'active',
      families: familyNodes,
      ungroupedProducts,
      familyCount: familyNodes.length,
      seriesCount,
      productCount: lineProducts.length,
    };
  });

  return { canonicalLines, unassignedProducts };
}

export async function listProductCatalog(
  db: Database,
  actor: ProductWorkbenchActor,
  filter: {
    planning_line_code?: string;
    family_code?: string;
    lifecycle_kind?: string;
    lifecycle_stage?: string;
    q?: string;
  } = {},
) {
  const prodModel = requireModel(db, 'rd_products');
  const verCol = db.getCollection('rd_product_versions');
  const linkCol = db.getCollection('rd_product_project_links');

  const [govRows, famRows, serRows, verRows, linkRows, external, projectRows, primaryImageMap] =
    await Promise.all([
      prodModel.findAll({ order: [['id', 'ASC']], raw: true }),
      safeFindCollectionRows(db, 'rd_product_families'),
      safeFindCollectionRows(db, 'rd_product_series'),
      verCol?.model?.findAll
        ? verCol.model.findAll({ attributes: ['product_id'], raw: true })
        : Promise.resolve([]),
      linkCol?.model?.findAll
        ? linkCol.model.findAll({ attributes: ['product_id', 'project_work_item_id'], raw: true })
        : Promise.resolve([]),
      // Product catalog never exposes lineFinancials; avoid scanning planning.base_sync_records
      readAuthoritativePlanningOntology(db, { canViewBusinessFinancials: false }),
      loadLeanProjects(db),
      loadPrimaryImageMap(db),
    ]);

  const versionCounts = new Map<number, number>();
  for (const v of verRows) {
    const pid = Number(toPlainRow(v).product_id);
    versionCounts.set(pid, (versionCounts.get(pid) ?? 0) + 1);
  }
  const linkCounts = new Map<number, number>();
  const linkedWorkItemIds = new Set<string>();
  for (const l of linkRows) {
    const plain = toPlainRow(l);
    const pid = Number(plain.product_id);
    linkCounts.set(pid, (linkCounts.get(pid) ?? 0) + 1);
    const wid = toNullableString(plain.project_work_item_id);
    if (wid) linkedWorkItemIds.add(wid);
  }

  // Merge SSOT families + Planning authoritative families (SSOT takes precedence)
  const mergedFamilies = new Map<string, RdProductFamilyRecord>();
  for (const extFam of external.families) {
    mergedFamilies.set(extFam.familyCode, {
      id: null,
      canonical_line_code: extFam.canonicalLineCode,
      family_code: extFam.familyCode,
      display_name: extFam.displayName,
      status: extFam.status,
      note: extFam.note,
      sort_order: 0,
      source_origin: extFam.source,
      lock_version: 1,
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
  }
  for (const row of famRows) {
    const mapped = mapProductFamilyRow(row);
    const prev = mergedFamilies.get(mapped.family_code);
    mergedFamilies.set(mapped.family_code, {
      ...mapped,
      source_origin: prev ? 'merged' : mapped.source_origin,
    });
  }

  // Merge SSOT series + Planning authoritative series (SSOT takes precedence)
  const mergedSeries = new Map<string, RdProductSeriesRecord>();
  for (const extSer of external.series) {
    mergedSeries.set(extSer.seriesKey, {
      id: null,
      canonical_line_code: extSer.canonicalLineCode,
      family_code: extSer.familyCode,
      series_key: extSer.seriesKey,
      display_name: extSer.displayName,
      status: extSer.status,
      in_research: extSer.inResearch,
      note: extSer.note,
      sort_order: 0,
      source_origin: extSer.source,
      lock_version: 1,
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
  }
  for (const row of serRows) {
    const mapped = mapProductSeriesRow(row);
    const prev = mergedSeries.get(mapped.series_key);
    mergedSeries.set(mapped.series_key, {
      ...mapped,
      source_origin: prev ? 'merged' : mapped.source_origin,
    });
  }

  const familyNameByCode = new Map(
    Array.from(mergedFamilies.values()).map((f) => [f.family_code, f.display_name]),
  );
  const seriesNameByKey = new Map(
    Array.from(mergedSeries.values()).map((s) => [s.series_key, s.display_name]),
  );

  const mergedByCode = new Map<string, RdProductRecord>();

  // 1. Seed read-through authoritative identities from Ontology & Planning (canonical 5-line)
  for (const ext of external.products) {
    mergedByCode.set(
      ext.productCode,
      buildAuthoritativeProductRecord(ext, familyNameByCode, seriesNameByKey, primaryImageMap),
    );
  }

  // 2. Merge governed `rd_products` overlay rows with canonical 5-line & hierarchy preservation
  for (const row of govRows) {
    const mapped = mapProductRow(row);
    const ext = mergedByCode.get(mapped.product_code);
    const familyCode = mapped.family_code ?? ext?.family_code ?? null;
    const seriesKey = mapped.series_key ?? ext?.series_key ?? null;
    const canonicalLine =
      resolveCanonicalLineCode({
        familyCode,
        lineCode: mapped.planning_line_code ?? ext?.planning_line_code ?? null,
        modelCode: mapped.product_code,
      }) ?? null;
    const img = primaryImageMap.get(mapped.product_code);
    mergedByCode.set(mapped.product_code, {
      ...mapped,
      planning_line_code: canonicalLine,
      planning_product_id: mapped.planning_product_id ?? ext?.planning_product_id ?? null,
      ontology_entity_id: mapped.ontology_entity_id ?? ext?.ontology_entity_id ?? null,
      primary_sap_code: mapped.primary_sap_code ?? ext?.primary_sap_code ?? null,
      family_code: familyCode,
      family_name: familyCode ? (familyNameByCode.get(familyCode) ?? ext?.family_name ?? null) : null,
      series_key: seriesKey,
      series_name: seriesKey ? (seriesNameByKey.get(seriesKey) ?? ext?.series_name ?? null) : null,
      maturity_code: mapped.maturity_code ?? ext?.maturity_code ?? null,
      tags: (mapped.tags && mapped.tags.length > 0 ? mapped.tags : ext?.tags) ?? [],
      note: mapped.note || ext?.note || '',
      specs: (mapped.specs && mapped.specs.length > 0 ? mapped.specs : ext?.specs) ?? [],
      counterparts:
        (mapped.counterparts && mapped.counterparts.length > 0
          ? mapped.counterparts
          : ext?.counterparts) ?? [],
      primary_image_id: img?.id ?? null,
      has_image: Boolean(img),
      identity_source: ext ? 'merged' : 'rd_products',
      parent_line_name: canonicalLine ? getCanonicalLineMeta(canonicalLine).displayName : null,
      linked_project_count: mapped.id ? (linkCounts.get(mapped.id) ?? 0) : 0,
      version_count: mapped.id ? (versionCounts.get(mapped.id) ?? 0) : 0,
    });
  }

  const normalizedLineFilter = filter.planning_line_code
    ? resolveCanonicalLineCode({ lineCode: filter.planning_line_code }) ?? filter.planning_line_code.trim()
    : undefined;
  const familyFilter = filter.family_code?.trim();
  const q = filter.q?.trim().toLowerCase() ?? '';

  const allItems = Array.from(mergedByCode.values());
  const items = allItems.filter((item) => {
    if (normalizedLineFilter && item.planning_line_code !== normalizedLineFilter) {
      return false;
    }
    if (familyFilter && item.family_code !== familyFilter) {
      return false;
    }
    if (filter.lifecycle_kind && item.lifecycle_kind !== filter.lifecycle_kind) return false;
    if (filter.lifecycle_stage && item.lifecycle_stage !== filter.lifecycle_stage) return false;
    if (q) {
      const hay = [
        item.product_code,
        item.display_name,
        item.planning_line_code ?? '',
        item.parent_line_name ?? '',
        item.family_code ?? '',
        item.family_name ?? '',
        item.series_key ?? '',
        item.series_name ?? '',
        item.primary_sap_code ?? '',
        ...(item.tags ?? []),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const allFamilies = Array.from(mergedFamilies.values());
  const allSeries = Array.from(mergedSeries.values());
  const filteredFamilies = normalizedLineFilter
    ? allFamilies.filter((f) => f.canonical_line_code === normalizedLineFilter)
    : allFamilies;
  const filteredSeries = normalizedLineFilter
    ? allSeries.filter((s) => s.canonical_line_code === normalizedLineFilter)
    : allSeries;

  const { canonicalLines, unassignedProducts } = assembleFourLevelTree(
    external.lines,
    filteredFamilies,
    filteredSeries,
    items,
  );

  // ALWAYS expose strictly the 5 canonical product lines (L1–L5) — zero duplicates, zero departments!
  const productLines = canonicalLines.map((line) => ({
    lineCode: line.lineCode,
    prefix: line.prefix,
    shortLabel: line.shortLabel,
    displayName: line.displayName,
    source: line.source === 'rd_ssot' ? ('merged' as const) : line.source,
    ontologyEntityId: line.ontologyEntityId,
    status: line.status,
    familyCount: line.familyCount,
    seriesCount: line.seriesCount,
    productCount: line.productCount,
  }));

  const unlinkedProjects = extractUnlinkedProjects(projectRows, linkedWorkItemIds);

  return {
    items,
    total: items.length,
    productLines,
    tree: canonicalLines,
    families: filteredFamilies,
    series: filteredSeries,
    unassignedProducts,
    ontologyAvailable: external.ontologyAvailable,
    planningAvailable: external.planningAvailable,
    unlinkedProjects,
    financialsRestricted: !actor.canViewBusinessFinancials,
  };
}

export async function getProductDetail(
  db: Database,
  actor: ProductWorkbenchActor,
  lookup: { id?: number; product_code?: string },
) {
  const prodModel = requireModel(db, 'rd_products');
  const codeNeedle = lookup.product_code?.trim() ?? '';
  let row = null;
  if (lookup.id) {
    row = await prodModel.findOne({ where: { id: lookup.id } });
  } else if (codeNeedle) {
    row = await prodModel.findOne({ where: { product_code: codeNeedle } });
  } else {
    throw new ProductWorkbenchError('INVALID_INPUT', 400, '必须提供产品 id 或 product_code');
  }

  let matchedExternal: AuthoritativeProductIdentity | undefined;
  let familyNameByCode = new Map<string, string>();
  let seriesNameByKey = new Map<string, string>();

  if (!row && codeNeedle) {
    matchedExternal = await findAuthoritativeOntologyProductDirect(db, codeNeedle);
    if (!matchedExternal) {
      const external = await readAuthoritativePlanningOntology(db, {
        canViewBusinessFinancials: false,
      });
      familyNameByCode = new Map(external.families.map((f) => [f.familyCode, f.displayName]));
      seriesNameByKey = new Map(external.series.map((s) => [s.seriesKey, s.displayName]));
      matchedExternal = findAuthoritativeProduct(external.products, codeNeedle);
    }
    if (matchedExternal) {
      row = await prodModel.findOne({ where: { product_code: matchedExternal.productCode } });
    }
  }

  if (!row && !matchedExternal) {
    throw new ProductWorkbenchError('PRODUCT_NOT_FOUND', 404, '未找到指定产品记录');
  }

  if (!row && matchedExternal) {
    const imagesRes = await listProductImages(db, matchedExternal.productCode).catch(() => ({
      items: [],
      total: 0,
    }));
    const primaryImg = imagesRes.items.find((img) => img.is_primary) ?? imagesRes.items[0];
    const primaryImgMap = new Map<string, { id: number }>();
    if (primaryImg) primaryImgMap.set(matchedExternal.productCode, { id: primaryImg.id });

    const product = buildAuthoritativeProductRecord(
      matchedExternal,
      familyNameByCode,
      seriesNameByKey,
      primaryImgMap,
    );
    const dataGaps = [
      'governance_card_not_materialized',
      ...(product.primary_sap_code ? [] : ['sap_bom_not_bound']),
    ];
    return {
      product,
      source: matchedExternal.source,
      versions: [] as RdProductVersionRecord[],
      projectLinks: [] as RdProductProjectLinkRecord[],
      linkedProjects: [] as Array<Record<string, unknown>>,
      images: imagesRes.items,
      bomStatus: product.primary_sap_code ? ('sap_code_bound' as const) : ('not_connected' as const),
      qualityStatus: product.quality_health_override ?? 'normal',
      dataGaps,
      financialsRestricted: !actor.canViewBusinessFinancials,
    };
  }

  const baseProduct = mapProductRow(row);
  const verModel = requireModel(db, 'rd_product_versions');
  const linkModel = requireModel(db, 'rd_product_project_links');
  const [verRows, linkRows, imagesRes, famRows, serRows] = await Promise.all([
    verModel.findAll({ where: { product_id: baseProduct.id }, order: [['id', 'ASC']] }),
    linkModel.findAll({ where: { product_id: baseProduct.id }, order: [['id', 'ASC']] }),
    listProductImages(db, baseProduct.product_code).catch(() => ({ items: [], total: 0 })),
    safeFindCollectionRows(db, 'rd_product_families'),
    safeFindCollectionRows(db, 'rd_product_series'),
  ]);

  for (const f of famRows) {
    const mapped = mapProductFamilyRow(f);
    familyNameByCode.set(mapped.family_code, mapped.display_name);
  }
  for (const s of serRows) {
    const mapped = mapProductSeriesRow(s);
    seriesNameByKey.set(mapped.series_key, mapped.display_name);
  }

  const primaryImg = imagesRes.items.find((img) => img.is_primary) ?? imagesRes.items[0];
  const resolvedFamilyCode = baseProduct.family_code ?? matchedExternal?.familyCode ?? null;
  const resolvedSeriesKey = baseProduct.series_key ?? matchedExternal?.seriesKey ?? null;
  const resolvedLine =
    resolveCanonicalLineCode({
      familyCode: resolvedFamilyCode,
      lineCode: baseProduct.planning_line_code ?? matchedExternal?.planningLineCode ?? null,
      modelCode: baseProduct.product_code,
    }) ?? null;

  const product: RdProductRecord = {
    ...baseProduct,
    planning_line_code: resolvedLine,
    planning_product_id: baseProduct.planning_product_id ?? matchedExternal?.planningProductId ?? null,
    ontology_entity_id: baseProduct.ontology_entity_id ?? matchedExternal?.ontologyEntityId ?? null,
    primary_sap_code: baseProduct.primary_sap_code ?? matchedExternal?.primarySapCode ?? null,
    family_code: resolvedFamilyCode,
    family_name: resolvedFamilyCode ? (familyNameByCode.get(resolvedFamilyCode) ?? null) : null,
    series_key: resolvedSeriesKey,
    series_name: resolvedSeriesKey ? (seriesNameByKey.get(resolvedSeriesKey) ?? null) : null,
    maturity_code: baseProduct.maturity_code ?? matchedExternal?.maturityCode ?? null,
    tags:
      (baseProduct.tags && baseProduct.tags.length > 0
        ? baseProduct.tags
        : matchedExternal?.tags) ?? [],
    note: baseProduct.note || matchedExternal?.note || '',
    specs:
      (baseProduct.specs && baseProduct.specs.length > 0
        ? baseProduct.specs
        : matchedExternal?.specs) ?? [],
    counterparts:
      (baseProduct.counterparts && baseProduct.counterparts.length > 0
        ? baseProduct.counterparts
        : matchedExternal?.counterparts) ?? [],
    primary_image_id: primaryImg?.id ?? null,
    has_image: Boolean(primaryImg),
    identity_source: matchedExternal ? 'merged' : baseProduct.identity_source,
    parent_line_name: resolvedLine ? getCanonicalLineMeta(resolvedLine).displayName : null,
  };

  const versions: RdProductVersionRecord[] = verRows.map(mapProductVersionRow);
  const projectLinks: RdProductProjectLinkRecord[] = linkRows.map(mapProductProjectLinkRow);

  // Strict explicit-only project resolution (NEVER guess by name/code!)
  const linkedWorkItemIds = new Set(projectLinks.map((l) => l.project_work_item_id).filter(Boolean));
  const linkedProjects: Array<Record<string, unknown>> = [];
  if (linkedWorkItemIds.size > 0) {
    const matchedProjects = await loadLeanProjects(db, Array.from(linkedWorkItemIds));
    for (const p of matchedProjects) {
      const wid = toNullableString(p.work_item_id ?? p.id);
      if (wid && linkedWorkItemIds.has(wid)) {
        linkedProjects.push({
          work_item_id: wid,
          name: String(p.name ?? wid),
          stage: String(p.stage ?? ''),
          status: String(p.status ?? ''),
          unlinked: false,
        });
      }
    }
  }

  const dataGaps = product.primary_sap_code ? [] : ['sap_bom_not_bound'];

  return {
    product: {
      ...product,
      linked_project_count: projectLinks.length,
      version_count: versions.length,
    },
    source: product.identity_source,
    versions,
    projectLinks,
    linkedProjects,
    images: imagesRes.items,
    bomStatus: product.primary_sap_code ? ('sap_code_bound' as const) : ('not_connected' as const),
    qualityStatus: product.quality_health_override ?? 'normal',
    dataGaps,
    financialsRestricted: !actor.canViewBusinessFinancials,
  };
}

export async function createProduct(
  db: Database,
  rawInput: unknown,
  _actor: ProductWorkbenchActor,
): Promise<RdProductRecord> {
  const parsed = ProductCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '产品参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '产品主档');

  const canonicalLine = resolveAndValidateCanonicalLine(
    input.planning_line_code,
    input.family_code,
    false,
  );

  if (
    input.lifecycle_kind === 'formal' &&
    !toNullableString(input.planning_product_id) &&
    !toNullableString(input.ontology_entity_id)
  ) {
    throw new ProductWorkbenchError(
      'FORMAL_ANCHOR_REQUIRED',
      400,
      '正式产品（formal）必须绑定 planning_product_id 或 ontology_entity_id 权威身份锚点',
    );
  }

  const model = requireModel(db, 'rd_products');
  const now = new Date();
  try {
    const created = await model.create({
      product_code: input.product_code,
      display_name: input.display_name,
      lifecycle_kind: input.lifecycle_kind,
      lifecycle_stage: input.lifecycle_stage,
      planning_line_code: canonicalLine,
      family_code: toNullableString(input.family_code),
      series_key: toNullableString(input.series_key),
      maturity_code: input.maturity_code ?? null,
      tags_json: input.tags ?? [],
      note: input.note ?? '',
      specs_json: input.specs ?? [],
      counterparts_json: input.counterparts ?? [],
      sort_order: input.sort_order ?? 0,
      planning_product_id: toNullableString(input.planning_product_id),
      ontology_entity_id: toNullableString(input.ontology_entity_id),
      primary_sap_code: toNullableString(input.primary_sap_code),
      eol_date: toNullableString(input.eol_date),
      eol_replacement_product_id: input.eol_replacement_product_id ?? null,
      quality_health_override: toNullableString(input.quality_health_override),
      owner_role: input.owner_role,
      lock_version: 1,
      created_at: now,
      updated_at: now,
    });
    return mapProductRow(created);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new ProductWorkbenchError(
        'DUPLICATE_PRODUCT',
        409,
        `产品编码 ${input.product_code} 或关联规划产品 ID 已存在`,
      );
    }
    throw err;
  }
}

export async function updateProduct(
  db: Database,
  rawInput: unknown,
  _actor: ProductWorkbenchActor,
): Promise<RdProductRecord> {
  const parsed = ProductUpdateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '更新产品参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '产品更新');
  const model = requireModel(db, 'rd_products');

  return runInTx(db, async (tx) => {
    const existingRow = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
    if (!existingRow) {
      throw new ProductWorkbenchError('PRODUCT_NOT_FOUND', 404, `未找到产品 #${input.id}`);
    }
    const existing = mapProductRow(existingRow);
    if (existing.lock_version !== input.expected_lock_version) {
      throw new ProductWorkbenchError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `产品 #${input.id} 乐观锁冲突`,
        { currentLockVersion: existing.lock_version, expectedLockVersion: input.expected_lock_version },
      );
    }

    const nextFamilyCode =
      input.family_code !== undefined ? toNullableString(input.family_code) : (existing.family_code ?? null);
    const nextLineCode =
      input.planning_line_code !== undefined || input.family_code !== undefined
        ? resolveAndValidateCanonicalLine(
            input.planning_line_code !== undefined ? input.planning_line_code : existing.planning_line_code,
            nextFamilyCode,
            false,
          )
        : existing.planning_line_code;

    const updateRes = await model.update(
      {
        display_name: input.display_name ?? existing.display_name,
        lifecycle_stage: input.lifecycle_stage ?? existing.lifecycle_stage,
        planning_line_code: nextLineCode,
        family_code: nextFamilyCode,
        series_key:
          input.series_key !== undefined ? toNullableString(input.series_key) : (existing.series_key ?? null),
        maturity_code:
          input.maturity_code !== undefined ? input.maturity_code : (existing.maturity_code ?? null),
        tags_json: input.tags !== undefined ? input.tags : (existing.tags ?? []),
        note: input.note !== undefined ? input.note : (existing.note ?? ''),
        specs_json: input.specs !== undefined ? input.specs : (existing.specs ?? []),
        counterparts_json:
          input.counterparts !== undefined ? input.counterparts : (existing.counterparts ?? []),
        sort_order: input.sort_order !== undefined ? input.sort_order : 0,
        planning_product_id:
          input.planning_product_id !== undefined
            ? toNullableString(input.planning_product_id)
            : existing.planning_product_id,
        ontology_entity_id:
          input.ontology_entity_id !== undefined
            ? toNullableString(input.ontology_entity_id)
            : existing.ontology_entity_id,
        primary_sap_code:
          input.primary_sap_code !== undefined
            ? toNullableString(input.primary_sap_code)
            : existing.primary_sap_code,
        eol_date: input.eol_date !== undefined ? toNullableString(input.eol_date) : existing.eol_date,
        eol_replacement_product_id:
          input.eol_replacement_product_id !== undefined
            ? input.eol_replacement_product_id
            : existing.eol_replacement_product_id,
        quality_health_override:
          input.quality_health_override !== undefined
            ? toNullableString(input.quality_health_override)
            : existing.quality_health_override,
        owner_role: input.owner_role ?? existing.owner_role,
        lock_version: existing.lock_version + 1,
        updated_at: new Date(),
      },
      { where: { id: input.id, lock_version: input.expected_lock_version }, ...txOpts(tx) },
    );
    assertCasUpdated(updateRes, `产品 #${input.id}`, input.expected_lock_version);
    const updated = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
    return mapProductRow(updated);
  });
}

/**
 * Promotes a `candidate` product to `formal` inside a CAS-locked transaction.
 * Strictly requires an explicit `planning_product_id` or `ontology_entity_id` anchor.
 */
export async function promoteProductFormal(
  db: Database,
  rawInput: unknown,
  _actor: ProductWorkbenchActor,
): Promise<RdProductRecord> {
  const parsed = ProductPromoteSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '产品转正参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  const model = requireModel(db, 'rd_products');

  return runInTx(db, async (tx) => {
    const existingRow = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
    if (!existingRow) {
      throw new ProductWorkbenchError('PRODUCT_NOT_FOUND', 404, `未找到产品 #${input.id}`);
    }
    const existing = mapProductRow(existingRow);
    if (existing.lock_version !== input.expected_lock_version) {
      throw new ProductWorkbenchError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `产品 #${input.id} 乐观锁冲突`,
        { currentLockVersion: existing.lock_version, expectedLockVersion: input.expected_lock_version },
      );
    }

    const nextPlanningId =
      input.planning_product_id !== undefined
        ? toNullableString(input.planning_product_id)
        : existing.planning_product_id;
    const nextOntologyId =
      input.ontology_entity_id !== undefined
        ? toNullableString(input.ontology_entity_id)
        : existing.ontology_entity_id;

    if (!nextPlanningId && !nextOntologyId) {
      throw new ProductWorkbenchError(
        'FORMAL_ANCHOR_REQUIRED',
        400,
        '候选产品转正为正式产品（formal）必须提供有效的 planning_product_id 或 ontology_entity_id 权威锚点',
      );
    }

    const nextStage: ProductLifecycleStage =
      input.lifecycle_stage ??
      (existing.lifecycle_stage === 'planning' ? 'developing' : existing.lifecycle_stage);

    const updateRes = await model.update(
      {
        lifecycle_kind: 'formal',
        lifecycle_stage: nextStage,
        planning_product_id: nextPlanningId,
        ontology_entity_id: nextOntologyId,
        lock_version: existing.lock_version + 1,
        updated_at: new Date(),
      },
      { where: { id: input.id, lock_version: input.expected_lock_version }, ...txOpts(tx) },
    );
    assertCasUpdated(updateRes, `产品 #${input.id}`, input.expected_lock_version);
    const updated = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
    return mapProductRow(updated);
  });
}

export async function listProductVersions(
  db: Database,
  filter: { product_id?: number; version_track?: string; status?: string } = {},
) {
  const model = requireModel(db, 'rd_product_versions');
  const where: Record<string, unknown> = {};
  if (filter.product_id !== undefined) where.product_id = filter.product_id;
  if (filter.version_track) where.version_track = filter.version_track;
  if (filter.status) where.status = filter.status;
  const rows = await model.findAll({ where, order: [['id', 'ASC']] });
  const items = rows.map(mapProductVersionRow);
  return { items, total: items.length };
}

export async function upsertProductVersion(
  db: Database,
  rawInput: unknown,
  _actor: ProductWorkbenchActor,
): Promise<RdProductVersionRecord> {
  const parsed = ProductVersionUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '产品版本参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '产品版本');

  const prodModel = requireModel(db, 'rd_products');
  const verModel = requireModel(db, 'rd_product_versions');

  try {
    return await runInTx(db, async (tx) => {
      const prod = await prodModel.findOne({ where: { id: input.product_id }, ...txOpts(tx) });
      if (!prod) {
        throw new ProductWorkbenchError('PRODUCT_NOT_FOUND', 404, `未找到产品 #${input.product_id}`);
      }

      if (input.id !== undefined) {
        if (input.expected_lock_version === undefined) {
          throw new ProductWorkbenchError(
            'EXPECTED_LOCK_VERSION_REQUIRED',
            400,
            '更新产品版本必须提供 expected_lock_version',
          );
        }
        const existingRow = await verModel.findOne({ where: { id: input.id }, ...txOpts(tx) });
        if (!existingRow) {
          throw new ProductWorkbenchError('PRODUCT_VERSION_NOT_FOUND', 404, `未找到产品版本 #${input.id}`);
        }
        const existing = mapProductVersionRow(existingRow);
        if (existing.lock_version !== input.expected_lock_version) {
          throw new ProductWorkbenchError('OPTIMISTIC_LOCK_CONFLICT', 409, '产品版本已被并发修改');
        }
        const updateRes = await verModel.update(
          {
            version_code: input.version_code,
            version_track: input.version_track,
            status: input.status,
            bom_key: input.bom_key !== undefined ? toNullableString(input.bom_key) : existing.bom_key,
            bom_plant:
              input.bom_plant !== undefined ? toNullableString(input.bom_plant) : existing.bom_plant,
            frozen_baseline_no:
              input.frozen_baseline_no !== undefined
                ? toNullableString(input.frozen_baseline_no)
                : existing.frozen_baseline_no,
            launch_date:
              input.launch_date !== undefined ? toNullableString(input.launch_date) : existing.launch_date,
            target_ga_date:
              input.target_ga_date !== undefined
                ? toNullableString(input.target_ga_date)
                : existing.target_ga_date,
            lock_version: existing.lock_version + 1,
            updated_at: new Date(),
          },
          { where: { id: input.id, lock_version: input.expected_lock_version }, ...txOpts(tx) },
        );
        assertCasUpdated(updateRes, `产品版本 #${input.id}`, input.expected_lock_version);
        const updated = await verModel.findOne({ where: { id: input.id }, ...txOpts(tx) });
        return mapProductVersionRow(updated);
      }

      const now = new Date();
      const created = await verModel.create(
        {
          product_id: input.product_id,
          version_code: input.version_code,
          version_track: input.version_track,
          status: input.status,
          bom_key: toNullableString(input.bom_key),
          bom_plant: toNullableString(input.bom_plant),
          frozen_baseline_no: toNullableString(input.frozen_baseline_no),
          launch_date: toNullableString(input.launch_date),
          target_ga_date: toNullableString(input.target_ga_date),
          lock_version: 1,
          created_at: now,
          updated_at: now,
        },
        txOpts(tx),
      );
      return mapProductVersionRow(created);
    });
  } catch (err) {
    if (err instanceof ProductWorkbenchError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new ProductWorkbenchError('DUPLICATE_PRODUCT_VERSION', 409, '该产品下版本号已存在');
    }
    throw err;
  }
}

export async function createProductProjectLink(
  db: Database,
  rawInput: unknown,
  actor: ProductWorkbenchActor,
): Promise<RdProductProjectLinkRecord> {
  const parsed = ProductProjectLinkCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '产品-项目显式绑定参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '产品项目绑定');

  const prodModel = requireModel(db, 'rd_products');
  const linkModel = requireModel(db, 'rd_product_project_links');

  try {
    return await runInTx(db, async (tx) => {
      const prod = await prodModel.findOne({ where: { id: input.product_id }, ...txOpts(tx) });
      if (!prod) {
        throw new ProductWorkbenchError('PRODUCT_NOT_FOUND', 404, `未找到产品 #${input.product_id}`);
      }
      if (input.target_version_id !== undefined && input.target_version_id !== null) {
        const verModel = requireModel(db, 'rd_product_versions');
        const ver = await verModel.findOne({
          where: { id: input.target_version_id, product_id: input.product_id },
          ...txOpts(tx),
        });
        if (!ver) {
          throw new ProductWorkbenchError(
            'PRODUCT_VERSION_NOT_FOUND',
            404,
            `目标版本 #${input.target_version_id} 不属于产品 #${input.product_id}`,
          );
        }
      }

      const existingRows = await linkModel.findAll({
        where: { product_id: input.product_id, project_work_item_id: input.project_work_item_id },
        ...txOpts(tx),
      });
      const targetVerNormalized = input.target_version_id ?? null;
      const duplicate = existingRows.some(
        (r: unknown) => toNullableInt(toPlainRow(r).target_version_id) === targetVerNormalized,
      );
      if (duplicate) {
        throw new ProductWorkbenchError(
          'DUPLICATE_PRODUCT_PROJECT_LINK',
          409,
          '该产品、研发项目与目标版本的显式绑定关系已存在',
        );
      }

      const now = new Date();
      const created = await linkModel.create(
        {
          product_id: input.product_id,
          project_work_item_id: input.project_work_item_id,
          target_version_id: targetVerNormalized,
          link_role: input.link_role,
          is_primary: input.is_primary,
          linked_by_user_id: actor.userId,
          linked_by_role: actor.roleLabel,
          note: input.note,
          lock_version: 1,
          created_at: now,
          updated_at: now,
        },
        txOpts(tx),
      );
      return mapProductProjectLinkRow(created);
    });
  } catch (err) {
    if (err instanceof ProductWorkbenchError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new ProductWorkbenchError(
        'DUPLICATE_PRODUCT_PROJECT_LINK',
        409,
        '该产品、研发项目与目标版本的显式绑定关系已存在',
      );
    }
    throw err;
  }
}

export async function deleteProductProjectLink(
  db: Database,
  id: number,
): Promise<{ deleted: true; id: number }> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new ProductWorkbenchError('INVALID_ID', 400, '绑定关系 ID 无效');
  }
  const linkModel = requireModel(db, 'rd_product_project_links');
  const existing = await linkModel.findOne({ where: { id } });
  if (!existing) {
    throw new ProductWorkbenchError('PRODUCT_PROJECT_LINK_NOT_FOUND', 404, `未找到绑定关系 #${id}`);
  }
  await linkModel.destroy({ where: { id } });
  return { deleted: true, id };
}
