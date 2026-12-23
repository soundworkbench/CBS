import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  PRODUCT_LIFECYCLE_KINDS,
  PRODUCT_LIFECYCLE_STAGES,
  PRODUCT_MATURITY_CODES,
  type ProductTreeLineNode,
  type RdProductFamilyRecord,
  type RdProductRecord,
  type RdProductSeriesRecord,
  type UnlinkedProjectSummary,
} from '../../shared/product-workbench/index';
import {
  assertCasUpdated,
  assertNoPii,
  isUniqueConstraintError,
  ProductWorkbenchError,
  requireModel,
  runInTx,
  toNullableString,
  toPlainRow,
  txOpts,
  type ProductWorkbenchActor,
} from './errors';
import {
  createProduct,
  listProductCatalog,
  mapProductFamilyRow,
  mapProductSeriesRow,
  resolveAndValidateCanonicalLine,
  updateProduct,
} from './product-catalog-service';

const SafePositiveIdSchema = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

const FamilyNodeUpsertSchema = z.object({
  node_kind: z.literal('family'),
  id: SafePositiveIdSchema.optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  canonical_line_code: z.string().trim().min(1, '产品线编码不能为空').max(64),
  family_code: z.string().trim().min(1, '产品族编码 family_code 不能为空').max(64),
  display_name: z.string().trim().min(1, '产品族名称 display_name 不能为空').max(200),
  status: z.string().trim().max(32).default('active'),
  note: z.string().trim().max(2000).default(''),
  sort_order: z.coerce.number().int().min(0).max(100000).default(0),
});

const SeriesNodeUpsertSchema = z.object({
  node_kind: z.literal('series'),
  id: SafePositiveIdSchema.optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  canonical_line_code: z.string().trim().max(64).optional(),
  family_code: z.string().trim().min(1, '所属产品族编码 family_code 不能为空').max(64),
  series_key: z.string().trim().min(1, '系列唯一键 series_key 不能为空').max(128),
  display_name: z.string().trim().min(1, '系列名称 display_name 不能为空').max(200),
  status: z.string().trim().max(32).default('active'),
  in_research: z.boolean().default(false),
  note: z.string().trim().max(2000).default(''),
  sort_order: z.coerce.number().int().min(0).max(100000).default(0),
});

const ProductSpecSchema = z.object({
  key: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  values: z.array(z.string().trim().max(200)).max(24).default([]),
});

const ProductCounterpartSchema = z.object({
  id: z.string().trim().min(1).max(128),
  company: z.string().trim().max(128).default(''),
  model: z.string().trim().max(128).default(''),
  strength: z.string().trim().max(64).default(''),
  position: z.string().trim().max(64).default(''),
  status: z.string().trim().max(64).default(''),
});

const ProductNodeUpsertSchema = z.object({
  node_kind: z.literal('product'),
  id: SafePositiveIdSchema.optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  product_code: z.string().trim().min(1, '产品编码 product_code 不能为空').max(128),
  display_name: z.string().trim().min(1, '产品名称 display_name 不能为空').max(255),
  canonical_line_code: z.string().trim().max(64).nullable().optional(),
  planning_line_code: z.string().trim().max(64).nullable().optional(),
  family_code: z.string().trim().max(64).nullable().optional(),
  series_key: z.string().trim().max(128).nullable().optional(),
  lifecycle_kind: z.enum(PRODUCT_LIFECYCLE_KINDS).default('candidate'),
  lifecycle_stage: z.enum(PRODUCT_LIFECYCLE_STAGES).default('planning'),
  maturity_code: z.enum(PRODUCT_MATURITY_CODES).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(64)).max(32).optional(),
  note: z.string().trim().max(2000).optional(),
  specs: z.array(ProductSpecSchema).max(40).optional(),
  counterparts: z.array(ProductCounterpartSchema).max(40).optional(),
  primary_sap_code: z.string().trim().max(128).nullable().optional(),
  planning_product_id: z.string().trim().max(128).nullable().optional(),
  ontology_entity_id: z.string().trim().max(128).nullable().optional(),
  owner_role: z.string().trim().min(1).max(128).optional(),
  sort_order: z.coerce.number().int().min(0).max(100000).optional(),
});

const ProductTreeNodeUpsertSchema = z.discriminatedUnion('node_kind', [
  FamilyNodeUpsertSchema,
  SeriesNodeUpsertSchema,
  ProductNodeUpsertSchema,
]);

export interface ProductTreeListResponse {
  lines: ProductTreeLineNode[];
  totalLines: number;
  totalFamilies: number;
  totalSeries: number;
  totalProducts: number;
  unassignedProducts: RdProductRecord[];
  unlinkedProjects: UnlinkedProjectSummary[];
  ontologyAvailable: boolean;
  planningAvailable: boolean;
  financialsRestricted: boolean;
}

export async function listProductTree(
  db: Database,
  actor: ProductWorkbenchActor,
  filter: {
    planning_line_code?: string;
    family_code?: string;
    lifecycle_kind?: string;
    lifecycle_stage?: string;
    q?: string;
  } = {},
): Promise<ProductTreeListResponse> {
  const catalog = await listProductCatalog(db, actor, filter);
  const totalFamilies = catalog.tree.reduce((sum, l) => sum + l.familyCount, 0);
  const totalSeries = catalog.tree.reduce((sum, l) => sum + l.seriesCount, 0);
  return {
    lines: catalog.tree,
    totalLines: catalog.tree.length,
    totalFamilies,
    totalSeries,
    totalProducts: catalog.total,
    unassignedProducts: catalog.unassignedProducts,
    unlinkedProjects: catalog.unlinkedProjects,
    ontologyAvailable: catalog.ontologyAvailable,
    planningAvailable: catalog.planningAvailable,
    financialsRestricted: catalog.financialsRestricted,
  };
}

export type ProductTreeNodeUpsertResult =
  | { node_kind: 'family'; node: RdProductFamilyRecord }
  | { node_kind: 'series'; node: RdProductSeriesRecord }
  | { node_kind: 'product'; node: RdProductRecord };

export async function upsertProductTreeNode(
  db: Database,
  rawInput: unknown,
  actor: ProductWorkbenchActor,
): Promise<ProductTreeNodeUpsertResult> {
  const parsed = ProductTreeNodeUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '产品树节点参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '产品树节点');

  if (input.node_kind === 'family') {
    const canonicalLine = resolveAndValidateCanonicalLine(
      input.canonical_line_code,
      input.family_code,
      true,
    )!;
    const famModel = requireModel(db, 'rd_product_families');
    try {
      const saved = await runInTx(db, async (tx) => {
        const existingRow = input.id
          ? await famModel.findOne({ where: { id: input.id }, ...txOpts(tx) })
          : await famModel.findOne({ where: { family_code: input.family_code }, ...txOpts(tx) });
        const now = new Date();
        if (existingRow) {
          const existing = toPlainRow(existingRow);
          const currentVer = Number(existing.lock_version ?? 1);
          if (input.expected_lock_version === undefined) {
            throw new ProductWorkbenchError(
              'EXPECTED_LOCK_VERSION_REQUIRED',
              400,
              '更新产品族必须提供 expected_lock_version',
            );
          }
          if (currentVer !== input.expected_lock_version) {
            throw new ProductWorkbenchError(
              'OPTIMISTIC_LOCK_CONFLICT',
              409,
              `产品族 ${input.family_code} 乐观锁冲突`,
              { currentLockVersion: currentVer, expectedLockVersion: input.expected_lock_version },
            );
          }
          const updateRes = await famModel.update(
            {
              canonical_line_code: canonicalLine,
              display_name: input.display_name,
              status: input.status,
              note: input.note,
              sort_order: input.sort_order,
              source_origin: 'rd_ssot',
              lock_version: currentVer + 1,
              updated_at: now,
            },
            { where: { id: existing.id, lock_version: currentVer }, ...txOpts(tx) },
          );
          assertCasUpdated(updateRes, `产品族 ${input.family_code}`, currentVer);
          return famModel.findOne({ where: { id: existing.id }, ...txOpts(tx) });
        }

        return famModel.create(
          {
            canonical_line_code: canonicalLine,
            family_code: input.family_code,
            display_name: input.display_name,
            status: input.status,
            note: input.note,
            sort_order: input.sort_order,
            source_origin: 'rd_ssot',
            lock_version: 1,
            created_at: now,
            updated_at: now,
          },
          txOpts(tx),
        );
      });
      return { node_kind: 'family', node: mapProductFamilyRow(saved) };
    } catch (err) {
      if (err instanceof ProductWorkbenchError) throw err;
      if (isUniqueConstraintError(err)) {
        throw new ProductWorkbenchError('DUPLICATE_FAMILY', 409, `产品族编码 ${input.family_code} 已存在`);
      }
      throw err;
    }
  }

  if (input.node_kind === 'series') {
    const famModel = requireModel(db, 'rd_product_families');
    const serModel = requireModel(db, 'rd_product_series');
    const parentFamRow = await famModel.findOne({ where: { family_code: input.family_code } });
    const parentLine = parentFamRow
      ? toNullableString(toPlainRow(parentFamRow).canonical_line_code)
      : null;
    const canonicalLine = resolveAndValidateCanonicalLine(
      input.canonical_line_code ?? parentLine,
      input.family_code,
      true,
    )!;

    try {
      const saved = await runInTx(db, async (tx) => {
        const existingRow = input.id
          ? await serModel.findOne({ where: { id: input.id }, ...txOpts(tx) })
          : await serModel.findOne({ where: { series_key: input.series_key }, ...txOpts(tx) });
        const now = new Date();
        if (existingRow) {
          const existing = toPlainRow(existingRow);
          const currentVer = Number(existing.lock_version ?? 1);
          if (input.expected_lock_version === undefined) {
            throw new ProductWorkbenchError(
              'EXPECTED_LOCK_VERSION_REQUIRED',
              400,
              '更新产品系列必须提供 expected_lock_version',
            );
          }
          if (currentVer !== input.expected_lock_version) {
            throw new ProductWorkbenchError(
              'OPTIMISTIC_LOCK_CONFLICT',
              409,
              `产品系列 ${input.series_key} 乐观锁冲突`,
              { currentLockVersion: currentVer, expectedLockVersion: input.expected_lock_version },
            );
          }
          const updateRes = await serModel.update(
            {
              canonical_line_code: canonicalLine,
              family_code: input.family_code,
              display_name: input.display_name,
              status: input.status,
              in_research: input.in_research,
              note: input.note,
              sort_order: input.sort_order,
              source_origin: 'rd_ssot',
              lock_version: currentVer + 1,
              updated_at: now,
            },
            { where: { id: existing.id, lock_version: currentVer }, ...txOpts(tx) },
          );
          assertCasUpdated(updateRes, `产品系列 ${input.series_key}`, currentVer);
          return serModel.findOne({ where: { id: existing.id }, ...txOpts(tx) });
        }

        return serModel.create(
          {
            canonical_line_code: canonicalLine,
            family_code: input.family_code,
            series_key: input.series_key,
            display_name: input.display_name,
            status: input.status,
            in_research: input.in_research,
            note: input.note,
            sort_order: input.sort_order,
            source_origin: 'rd_ssot',
            lock_version: 1,
            created_at: now,
            updated_at: now,
          },
          txOpts(tx),
        );
      });
      return { node_kind: 'series', node: mapProductSeriesRow(saved) };
    } catch (err) {
      if (err instanceof ProductWorkbenchError) throw err;
      if (isUniqueConstraintError(err)) {
        throw new ProductWorkbenchError('DUPLICATE_SERIES', 409, `系列唯一键 ${input.series_key} 已存在`);
      }
      throw err;
    }
  }

  // node_kind === 'product'
  const prodModel = requireModel(db, 'rd_products');
  const existingProd = input.id
    ? await prodModel.findOne({ where: { id: input.id } })
    : await prodModel.findOne({ where: { product_code: input.product_code } });
  const rawLine = input.canonical_line_code ?? input.planning_line_code;

  if (existingProd) {
    const plain = toPlainRow(existingProd);
    if (input.expected_lock_version === undefined) {
      throw new ProductWorkbenchError(
        'EXPECTED_LOCK_VERSION_REQUIRED',
        400,
        '更新产品树机型节点必须提供 expected_lock_version',
      );
    }
    const updated = await updateProduct(
      db,
      {
        id: Number(plain.id),
        expected_lock_version: input.expected_lock_version,
        display_name: input.display_name,
        lifecycle_stage: input.lifecycle_stage,
        planning_line_code: rawLine,
        family_code: input.family_code,
        series_key: input.series_key,
        maturity_code: input.maturity_code,
        tags: input.tags,
        note: input.note,
        specs: input.specs,
        counterparts: input.counterparts,
        sort_order: input.sort_order,
        primary_sap_code: input.primary_sap_code,
        planning_product_id: input.planning_product_id,
        ontology_entity_id: input.ontology_entity_id,
        owner_role: input.owner_role,
      },
      actor,
    );
    return { node_kind: 'product', node: updated };
  }

  const created = await createProduct(
    db,
    {
      product_code: input.product_code,
      display_name: input.display_name,
      lifecycle_kind: input.lifecycle_kind,
      lifecycle_stage: input.lifecycle_stage,
      planning_line_code: rawLine,
      family_code: input.family_code,
      series_key: input.series_key,
      maturity_code: input.maturity_code,
      tags: input.tags,
      note: input.note,
      specs: input.specs,
      counterparts: input.counterparts,
      sort_order: input.sort_order,
      primary_sap_code: input.primary_sap_code,
      planning_product_id: input.planning_product_id,
      ontology_entity_id: input.ontology_entity_id,
      owner_role: input.owner_role ?? '产品经理',
    },
    actor,
  );
  return { node_kind: 'product', node: created };
}
