import type { Database } from '@nocobase/database';
import type { ActionContext, Plugin } from '@nocobase/server';
import { getHeaderValue, getQueryString, getRequestBody, sendError } from '../auth-helpers';
import {
  parseOptionalBoolean,
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import {
  PRODUCT_WORKBENCH_COLLECTION_NAMES,
  PRODUCT_WORKBENCH_COLLECTIONS,
  PRODUCT_WORKBENCH_RESTRICTED_REST_COLLECTION_NAMES,
  SSOT_TREE_IMAGE_COLLECTION_NAMES,
  SSOT_TREE_IMAGE_COLLECTIONS,
  SSOT_TREE_IMAGE_RESTRICTED_REST_COLLECTION_NAMES,
} from './collections';
import {
  convertPlrGapToAction,
  createCommercialSimulation,
  deleteCommercialSimulation,
  listCommercialSimulations,
  listLeadAttributions,
  listPlrGapActions,
  reopenPlrGapVerification,
  upsertLeadAttribution,
} from './commercial-governance-service';
import {
  getBizOverviewSummary,
  getGrowthSummary,
  listDataGapRegistry,
  upsertDataGapRegistry,
} from './data-gap-and-summary-service';
import {
  assertFinancialReadAccess,
  assertFinancialWriteAccess,
  assertProductReadAccess,
  assertProductWriteAccess,
  isUniqueConstraintError,
  ProductWorkbenchError,
  resolveProductWorkbenchActor,
  type ProductWorkbenchActor,
} from './errors';
import {
  createProduct,
  createProductProjectLink,
  deleteProductProjectLink,
  getProductDetail,
  listProductCatalog,
  listProductVersions,
  promoteProductFormal,
  updateProduct,
  upsertProductVersion,
} from './product-catalog-service';
import {
  batchImportProductImages,
  deleteProductImage,
  listProductImages,
  serveProductImage,
  setPrimaryProductImage,
  uploadProductImage,
} from './product-image-service';
import { listProductTree, upsertProductTreeNode } from './product-tree-service';

export {
  PRODUCT_WORKBENCH_COLLECTION_NAMES,
  PRODUCT_WORKBENCH_COLLECTIONS,
  PRODUCT_WORKBENCH_RESTRICTED_REST_COLLECTION_NAMES,
  SSOT_TREE_IMAGE_COLLECTION_NAMES,
  SSOT_TREE_IMAGE_COLLECTIONS,
  SSOT_TREE_IMAGE_RESTRICTED_REST_COLLECTION_NAMES,
};

export const PRODUCT_WORKBENCH_ACTION_NAMES = [
  'productCatalogList',
  'productTreeList',
  'productTreeNodeUpsert',
  'productDetailGet',
  'productCreate',
  'productUpdate',
  'productPromoteFormal',
  'productVersionsList',
  'productVersionUpsert',
  'productProjectLinkCreate',
  'productProjectLinkDelete',
  'productImageUpload',
  'productImageServe',
  'productImageList',
  'productImageSetPrimary',
  'productImageDelete',
  'productImageBatchImport',
  'bizOverviewSummary',
  'growthSummary',
  'leadAttributionsList',
  'leadAttributionUpsert',
  'commercialSimulationsList',
  'commercialSimulationCreate',
  'commercialSimulationDelete',
  'plrConvertGapToAction',
  'plrReopenGapVerification',
  'plrGapActionsList',
  'dataGapRegistryList',
  'dataGapRegistryUpsert',
] as const;

export type ProductWorkbenchActionName = (typeof PRODUCT_WORKBENCH_ACTION_NAMES)[number];
export type ProductWorkbenchPluginLike = Plugin | { db: Database } | Database;

function resolveDb(pluginOrDb: ProductWorkbenchPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

function handleProductWorkbenchError(ctx: ActionContext, error: unknown): void {
  if (error instanceof ProductWorkbenchError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '记录唯一键冲突，请刷新后重试');
    return;
  }
  sendError(ctx, 500, 'PRODUCT_WORKBENCH_INTERNAL_ERROR', '产品工作台服务内部错误');
}

function resolveIntId(ctx: ActionContext, body: Record<string, unknown>, key = 'id'): number {
  const fromQuery = parseOptionalInt(getQueryString(ctx, key));
  if (fromQuery !== undefined) return fromQuery;
  const raw = body[key];
  if (typeof raw === 'number' && Number.isSafeInteger(raw)) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  return Number.NaN;
}

type GuardKind = 'product_read' | 'product_write' | 'financial_read' | 'financial_write';

function wrapGuarded(
  db: Database,
  guard: GuardKind,
  label: string,
  fn: (ctx: ActionContext, lookupDb: Database, actor: ProductWorkbenchActor) => Promise<unknown>,
  successStatus = 200,
): ResourcerActionHandler {
  return async (ctx, next) => {
    try {
      const lookupDb = (ctx.db as Database | undefined) ?? db;
      const actor = await resolveProductWorkbenchActor(ctx, lookupDb);
      if (guard === 'product_read') assertProductReadAccess(actor, label);
      else if (guard === 'product_write') assertProductWriteAccess(actor, label);
      else if (guard === 'financial_read') assertFinancialReadAccess(actor, label);
      else assertFinancialWriteAccess(actor, label);

      const result = await fn(ctx, lookupDb, actor);
      sendJson(ctx, result, successStatus);
    } catch (err) {
      handleProductWorkbenchError(ctx, err);
    }
    await next();
  };
}

export function createProductWorkbenchActions(
  pluginOrDb: ProductWorkbenchPluginLike,
): Record<ProductWorkbenchActionName, ResourcerActionHandler> {
  const db = resolveDb(pluginOrDb);

  return {
    productCatalogList: wrapGuarded(db, 'product_read', '查看产品目录', (ctx, lookupDb, actor) =>
      listProductCatalog(lookupDb, actor, {
        planning_line_code:
          getQueryString(ctx, 'planning_line_code') ?? getQueryString(ctx, 'planningLineCode'),
        family_code: getQueryString(ctx, 'family_code') ?? getQueryString(ctx, 'familyCode'),
        lifecycle_kind:
          getQueryString(ctx, 'lifecycle_kind') ?? getQueryString(ctx, 'lifecycleKind'),
        lifecycle_stage:
          getQueryString(ctx, 'lifecycle_stage') ?? getQueryString(ctx, 'lifecycleStage'),
        q: getQueryString(ctx, 'q'),
      }),
    ),

    productTreeList: wrapGuarded(db, 'product_read', '查看四级产品树', (ctx, lookupDb, actor) =>
      listProductTree(lookupDb, actor, {
        planning_line_code:
          getQueryString(ctx, 'planning_line_code') ?? getQueryString(ctx, 'planningLineCode'),
        family_code: getQueryString(ctx, 'family_code') ?? getQueryString(ctx, 'familyCode'),
        lifecycle_kind:
          getQueryString(ctx, 'lifecycle_kind') ?? getQueryString(ctx, 'lifecycleKind'),
        lifecycle_stage:
          getQueryString(ctx, 'lifecycle_stage') ?? getQueryString(ctx, 'lifecycleStage'),
        q: getQueryString(ctx, 'q'),
      }),
    ),

    productTreeNodeUpsert: wrapGuarded(
      db,
      'product_write',
      '维护产品树节点',
      (ctx, lookupDb, actor) => upsertProductTreeNode(lookupDb, getRequestBody(ctx), actor),
    ),

    productDetailGet: wrapGuarded(db, 'product_read', '查看产品详情', (ctx, lookupDb, actor) => {
      const body = getRequestBody(ctx);
      const id = resolveIntId(ctx, body, 'id');
      const rawIdCode = !Number.isSafeInteger(id)
        ? (getQueryString(ctx, 'id') ?? (typeof body.id === 'string' ? body.id.trim() : undefined))
        : undefined;
      const productCode =
        getQueryString(ctx, 'product_code') ??
        getQueryString(ctx, 'productCode') ??
        (typeof body.product_code === 'string' ? body.product_code : undefined) ??
        (typeof body.productCode === 'string' ? body.productCode : undefined) ??
        rawIdCode;
      return getProductDetail(lookupDb, actor, {
        id: Number.isSafeInteger(id) ? id : undefined,
        product_code: productCode,
      });
    }),

    productCreate: wrapGuarded(
      db,
      'product_write',
      '创建产品主档',
      (ctx, lookupDb, actor) => createProduct(lookupDb, getRequestBody(ctx), actor),
      201,
    ),

    productUpdate: wrapGuarded(db, 'product_write', '更新产品主档', (ctx, lookupDb, actor) =>
      updateProduct(lookupDb, getRequestBody(ctx), actor),
    ),

    productPromoteFormal: wrapGuarded(
      db,
      'product_write',
      '候选产品转正为正式产品',
      (ctx, lookupDb, actor) => promoteProductFormal(lookupDb, getRequestBody(ctx), actor),
    ),

    productVersionsList: wrapGuarded(db, 'product_read', '查看产品版本列表', (ctx, lookupDb) =>
      listProductVersions(lookupDb, {
        product_id:
          parseOptionalInt(getQueryString(ctx, 'product_id')) ??
          parseOptionalInt(getQueryString(ctx, 'productId')),
        version_track:
          getQueryString(ctx, 'version_track') ?? getQueryString(ctx, 'versionTrack'),
        status: getQueryString(ctx, 'status'),
      }),
    ),

    productVersionUpsert: wrapGuarded(
      db,
      'product_write',
      '维护产品版本轨道',
      (ctx, lookupDb, actor) => upsertProductVersion(lookupDb, getRequestBody(ctx), actor),
    ),

    productProjectLinkCreate: wrapGuarded(
      db,
      'product_write',
      '创建产品与研发项目显式绑定',
      (ctx, lookupDb, actor) => createProductProjectLink(lookupDb, getRequestBody(ctx), actor),
      201,
    ),

    productProjectLinkDelete: wrapGuarded(
      db,
      'product_write',
      '解除产品与研发项目绑定',
      (ctx, lookupDb) => {
        const id = resolveIntId(ctx, getRequestBody(ctx), 'id');
        return deleteProductProjectLink(lookupDb, id);
      },
    ),

    productImageUpload: wrapGuarded(
      db,
      'product_write',
      '上传受控产品图片',
      (ctx, lookupDb, actor) => uploadProductImage(lookupDb, getRequestBody(ctx), actor),
      201,
    ),

    productImageServe: async (ctx, next) => {
      try {
        const lookupDb = (ctx.db as Database | undefined) ?? db;
        const actor = await resolveProductWorkbenchActor(ctx, lookupDb);
        assertProductReadAccess(actor, '读取受控产品图片');

        const body = getRequestBody(ctx);
        const id = resolveIntId(ctx, body, 'id');
        const productCode =
          getQueryString(ctx, 'product_code') ??
          getQueryString(ctx, 'productCode') ??
          (typeof body.product_code === 'string' ? body.product_code : undefined);

        const served = await serveProductImage(lookupDb, {
          id: Number.isSafeInteger(id) ? id : undefined,
          product_code: productCode,
        });

        ctx.withoutDataWrapping = true;
        for (const [headerName, headerVal] of Object.entries(served.headers)) {
          if (typeof ctx.set === 'function') {
            ctx.set(headerName, headerVal);
          } else {
            ctx.responseHeaders = ctx.responseHeaders ?? {};
            ctx.responseHeaders[headerName] = headerVal;
          }
        }

        const ifNoneMatch = getHeaderValue(ctx, 'if-none-match').trim();
        if (ifNoneMatch && ifNoneMatch === served.headers.ETag) {
          ctx.status = 304;
          ctx.body = null;
        } else {
          ctx.status = 200;
          ctx.body = served.buffer;
        }
      } catch (err) {
        handleProductWorkbenchError(ctx, err);
      }
      await next();
    },

    productImageList: wrapGuarded(db, 'product_read', '查看产品受控图片列表', (ctx, lookupDb) => {
      const code =
        getQueryString(ctx, 'product_code') ??
        getQueryString(ctx, 'productCode') ??
        '';
      return listProductImages(lookupDb, code);
    }),

    productImageSetPrimary: wrapGuarded(
      db,
      'product_write',
      '设置产品主图',
      (ctx, lookupDb, actor) => setPrimaryProductImage(lookupDb, getRequestBody(ctx), actor),
    ),

    productImageDelete: wrapGuarded(
      db,
      'product_write',
      '删除产品图片附件',
      (ctx, lookupDb, actor) => {
        const body = getRequestBody(ctx);
        const id = resolveIntId(ctx, body, 'id');
        return deleteProductImage(
          lookupDb,
          { id, expected_lock_version: body.expected_lock_version },
          actor,
        );
      },
    ),

    productImageBatchImport: wrapGuarded(
      db,
      'product_write',
      '批量导入受控产品图片',
      (ctx, lookupDb, actor) => batchImportProductImages(lookupDb, getRequestBody(ctx), actor),
    ),

    bizOverviewSummary: wrapGuarded(
      db,
      'product_read',
      '查看经营与研发总览',
      (_ctx, lookupDb, actor) => getBizOverviewSummary(lookupDb, actor),
    ),

    growthSummary: wrapGuarded(db, 'product_read', '查看商业增长与上市总览', (ctx, lookupDb, actor) => {
      const includeFinancials =
        parseOptionalBoolean(getQueryString(ctx, 'includeFinancials')) === true ||
        getQueryString(ctx, 'section') === 'financials';
      return getGrowthSummary(lookupDb, actor, { includeFinancials });
    }),

    leadAttributionsList: wrapGuarded(
      db,
      'financial_read',
      '查看专业设备导流归因',
      (ctx, lookupDb) =>
        listLeadAttributions(lookupDb, {
          source_product_id:
            parseOptionalInt(getQueryString(ctx, 'source_product_id')) ??
            parseOptionalInt(getQueryString(ctx, 'sourceProductId')),
          target_pro_product_id:
            parseOptionalInt(getQueryString(ctx, 'target_pro_product_id')) ??
            parseOptionalInt(getQueryString(ctx, 'targetProProductId')),
          review_window:
            getQueryString(ctx, 'review_window') ?? getQueryString(ctx, 'reviewWindow'),
        }),
    ),

    leadAttributionUpsert: wrapGuarded(
      db,
      'financial_write',
      '维护专业设备导流归因',
      (ctx, lookupDb, actor) => upsertLeadAttribution(lookupDb, getRequestBody(ctx), actor),
    ),

    commercialSimulationsList: wrapGuarded(
      db,
      'financial_read',
      '查看商业沙盘测算列表',
      (ctx, lookupDb) =>
        listCommercialSimulations(lookupDb, {
          product_id:
            parseOptionalInt(getQueryString(ctx, 'product_id')) ??
            parseOptionalInt(getQueryString(ctx, 'productId')),
          product_version_id:
            parseOptionalInt(getQueryString(ctx, 'product_version_id')) ??
            parseOptionalInt(getQueryString(ctx, 'productVersionId')),
          base_plr_id:
            parseOptionalInt(getQueryString(ctx, 'base_plr_id')) ??
            parseOptionalInt(getQueryString(ctx, 'basePlrId')),
        }),
    ),

    commercialSimulationCreate: wrapGuarded(
      db,
      'financial_write',
      '创建商业沙盘测算',
      (ctx, lookupDb, actor) => createCommercialSimulation(lookupDb, getRequestBody(ctx), actor),
      201,
    ),

    commercialSimulationDelete: wrapGuarded(
      db,
      'financial_write',
      '删除商业沙盘测算',
      (ctx, lookupDb) => {
        const id = resolveIntId(ctx, getRequestBody(ctx), 'id');
        return deleteCommercialSimulation(lookupDb, id);
      },
    ),

    plrConvertGapToAction: wrapGuarded(
      db,
      'financial_write',
      '复盘偏差转改进闭环',
      (ctx, lookupDb, actor) => convertPlrGapToAction(lookupDb, getRequestBody(ctx), actor),
    ),

    plrReopenGapVerification: wrapGuarded(
      db,
      'financial_write',
      '重开复盘纠偏复验轮次',
      (ctx, lookupDb, actor) => reopenPlrGapVerification(lookupDb, getRequestBody(ctx), actor),
    ),

    plrGapActionsList: wrapGuarded(
      db,
      'financial_read',
      '查看复盘纠偏闭环台账',
      (ctx, lookupDb) =>
        listPlrGapActions(lookupDb, {
          plr_id:
            parseOptionalInt(getQueryString(ctx, 'plr_id')) ??
            parseOptionalInt(getQueryString(ctx, 'plrId')),
          product_id:
            parseOptionalInt(getQueryString(ctx, 'product_id')) ??
            parseOptionalInt(getQueryString(ctx, 'productId')),
          status: getQueryString(ctx, 'status'),
        }),
    ),

    dataGapRegistryList: wrapGuarded(
      db,
      'product_read',
      '查看指标接入与数据缺口台账',
      (ctx, lookupDb, actor) =>
        listDataGapRegistry(lookupDb, actor, {
          domain: getQueryString(ctx, 'domain'),
          status: getQueryString(ctx, 'status'),
        }),
    ),

    dataGapRegistryUpsert: wrapGuarded(
      db,
      'product_write',
      '更新指标接入与数据缺口台账',
      (ctx, lookupDb, actor) => upsertDataGapRegistry(lookupDb, getRequestBody(ctx), actor),
    ),
  };
}
