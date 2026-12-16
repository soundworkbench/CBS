import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  PRODUCT_LIFECYCLE_KINDS,
  PRODUCT_LIFECYCLE_STAGES,
  PRODUCT_PROJECT_LINK_ROLES,
  PRODUCT_VERSION_STATUSES,
  PRODUCT_VERSION_TRACKS,
  type ProductLifecycleKind,
  type ProductLifecycleStage,
  type ProductProjectLinkRole,
  type ProductVersionStatus,
  type ProductVersionTrack,
  type RdProductProjectLinkRecord,
  type RdProductRecord,
  type RdProductVersionRecord,
  type UnlinkedProjectSummary,
} from '../../shared/product-workbench/types';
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
} from './planning-ontology-reader';

const SafePositiveIdSchema = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const IsoDateOptionalSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期必须为 YYYY-MM-DD 格式')
  .nullable()
  .optional();

const ProductCreateSchema = z.object({
  product_code: z.string().trim().min(1, '产品编码 product_code 不能为空').max(128),
  display_name: z.string().trim().min(1, '产品名称 display_name 不能为空').max(255),
  lifecycle_kind: z.enum(PRODUCT_LIFECYCLE_KINDS).default('candidate'),
  lifecycle_stage: z.enum(PRODUCT_LIFECYCLE_STAGES).default('planning'),
  planning_line_code: z.string().trim().max(128).nullable().optional(),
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

export function mapProductRow(
  row: unknown,
  identitySource: RdProductRecord['identity_source'] = 'rd_products',
): RdProductRecord {
  const p = toPlainRow(row);
  return {
    id: toNullableInt(p.id),
    product_code: String(p.product_code ?? ''),
    lifecycle_kind: (p.lifecycle_kind ?? 'candidate') as ProductLifecycleKind,
    lifecycle_stage: (p.lifecycle_stage ?? 'planning') as ProductLifecycleStage,
    planning_line_code: toNullableString(p.planning_line_code),
    planning_product_id: toNullableString(p.planning_product_id),
    ontology_entity_id: toNullableString(p.ontology_entity_id),
    primary_sap_code: toNullableString(p.primary_sap_code),
    display_name: String(p.display_name ?? ''),
    eol_date: toNullableString(p.eol_date),
    eol_replacement_product_id: toNullableInt(p.eol_replacement_product_id),
    quality_health_override: toNullableString(p.quality_health_override),
    owner_role: String(p.owner_role ?? '产品经理'),
    lock_version: Number(p.lock_version ?? 1),
    identity_source: identitySource,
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
  lineNameByCode: Map<string, string>,
): RdProductRecord {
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
    eol_date: null,
    eol_replacement_product_id: null,
    quality_health_override: null,
    owner_role: '产品经理',
    lock_version: 1,
    identity_source: ext.source,
    parent_line_name:
      ext.planningLineName ?? (ext.planningLineCode ? lineNameByCode.get(ext.planningLineCode) ?? null : null),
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

export async function listProductCatalog(
  db: Database,
  actor: ProductWorkbenchActor,
  filter: {
    planning_line_code?: string;
    lifecycle_kind?: string;
    lifecycle_stage?: string;
    q?: string;
  } = {},
) {
  const prodModel = requireModel(db, 'rd_products');
  const verCol = db.getCollection('rd_product_versions');
  const linkCol = db.getCollection('rd_product_project_links');

  const [govRows, verRows, linkRows, external, projectRows] = await Promise.all([
    prodModel.findAll({ order: [['id', 'ASC']], raw: true }),
    verCol?.model?.findAll
      ? verCol.model.findAll({ attributes: ['product_id'], raw: true })
      : Promise.resolve([]),
    linkCol?.model?.findAll
      ? linkCol.model.findAll({ attributes: ['product_id', 'project_work_item_id'], raw: true })
      : Promise.resolve([]),
    // Product catalog never exposes lineFinancials; avoid scanning planning.base_sync_records
    readAuthoritativePlanningOntology(db, { canViewBusinessFinancials: false }),
    loadLeanProjects(db),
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

  const lineNameByCode = new Map(external.lines.map((l) => [l.lineCode, l.displayName]));
  const mergedByCode = new Map<string, RdProductRecord>();

  // First seed read-through authoritative identities from Ontology & Planning (zero duplication!)
  for (const ext of external.products) {
    mergedByCode.set(ext.productCode, buildAuthoritativeProductRecord(ext, lineNameByCode));
  }

  // Merge governed `rd_products` overlay rows without overwriting authoritative tree links
  for (const row of govRows) {
    const mapped = mapProductRow(row);
    const ext = mergedByCode.get(mapped.product_code);
    const lineCode = mapped.planning_line_code ?? ext?.planning_line_code ?? null;
    mergedByCode.set(mapped.product_code, {
      ...mapped,
      planning_line_code: lineCode,
      planning_product_id: mapped.planning_product_id ?? ext?.planning_product_id ?? null,
      ontology_entity_id: mapped.ontology_entity_id ?? ext?.ontology_entity_id ?? null,
      primary_sap_code: mapped.primary_sap_code ?? ext?.primary_sap_code ?? null,
      identity_source: ext ? 'merged' : 'rd_products',
      parent_line_name:
        ext?.parent_line_name ?? (lineCode ? lineNameByCode.get(lineCode) ?? null : null),
      linked_project_count: mapped.id ? linkCounts.get(mapped.id) ?? 0 : 0,
      version_count: mapped.id ? versionCounts.get(mapped.id) ?? 0 : 0,
    });
  }

  const q = filter.q?.trim().toLowerCase() ?? '';
  const items = Array.from(mergedByCode.values()).filter((item) => {
    if (filter.planning_line_code && item.planning_line_code !== filter.planning_line_code) {
      return false;
    }
    if (filter.lifecycle_kind && item.lifecycle_kind !== filter.lifecycle_kind) return false;
    if (filter.lifecycle_stage && item.lifecycle_stage !== filter.lifecycle_stage) return false;
    if (q) {
      const hay = `${item.product_code} ${item.display_name} ${item.planning_line_code ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const unlinkedProjects = extractUnlinkedProjects(projectRows, linkedWorkItemIds);

  return {
    items,
    total: items.length,
    productLines: external.lines,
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
  let lineNameByCode = new Map<string, string>();
  if (!row && codeNeedle) {
    // Fast targeted single-row lookup in public.ont_entities before full ontology/planning fallback
    matchedExternal = await findAuthoritativeOntologyProductDirect(db, codeNeedle);
    if (!matchedExternal) {
      const external = await readAuthoritativePlanningOntology(db, {
        canViewBusinessFinancials: false,
      });
      lineNameByCode = new Map(external.lines.map((l) => [l.lineCode, l.displayName]));
      matchedExternal = findAuthoritativeProduct(external.products, codeNeedle);
    }
    if (matchedExternal) {
      // Handle lookup by ontologyEntityId / planningProductId / case-variant when a governance row exists
      row = await prodModel.findOne({ where: { product_code: matchedExternal.productCode } });
    }
  }

  if (!row && !matchedExternal) {
    throw new ProductWorkbenchError('PRODUCT_NOT_FOUND', 404, '未找到指定产品记录');
  }

  if (!row && matchedExternal) {
    const product = buildAuthoritativeProductRecord(matchedExternal, lineNameByCode);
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
      bomStatus: product.primary_sap_code ? ('sap_code_bound' as const) : ('not_connected' as const),
      qualityStatus: product.quality_health_override ?? 'normal',
      dataGaps,
      financialsRestricted: !actor.canViewBusinessFinancials,
    };
  }

  const baseProduct = mapProductRow(row);
  const product: RdProductRecord = matchedExternal
    ? {
        ...baseProduct,
        planning_line_code: baseProduct.planning_line_code ?? matchedExternal.planningLineCode,
        planning_product_id: baseProduct.planning_product_id ?? matchedExternal.planningProductId,
        ontology_entity_id: baseProduct.ontology_entity_id ?? matchedExternal.ontologyEntityId,
        primary_sap_code: baseProduct.primary_sap_code ?? matchedExternal.primarySapCode,
        identity_source: 'merged',
        parent_line_name:
          matchedExternal.planningLineName ??
          (baseProduct.planning_line_code ? lineNameByCode.get(baseProduct.planning_line_code) ?? null : null),
      }
    : baseProduct;
  const verModel = requireModel(db, 'rd_product_versions');
  const linkModel = requireModel(db, 'rd_product_project_links');
  const [verRows, linkRows] = await Promise.all([
    verModel.findAll({ where: { product_id: product.id }, order: [['id', 'ASC']] }),
    linkModel.findAll({ where: { product_id: product.id }, order: [['id', 'ASC']] }),
  ]);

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
      planning_line_code: toNullableString(input.planning_line_code),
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

    const updateRes = await model.update(
      {
        display_name: input.display_name ?? existing.display_name,
        lifecycle_stage: input.lifecycle_stage ?? existing.lifecycle_stage,
        planning_line_code:
          input.planning_line_code !== undefined
            ? toNullableString(input.planning_line_code)
            : existing.planning_line_code,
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
