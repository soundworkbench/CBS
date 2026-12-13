import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  countSalesKitWords,
  evaluateOnePagerWordCount,
  GTM_AUDIENCE_SCOPES,
  GTM_SALES_KIT_APPROVAL_STATUSES,
  GTM_SALES_KIT_TYPES,
  GTM_TARGET_ROLES,
  type GtmAudienceScope,
  type GtmSalesKitApprovalStatus,
  type GtmSalesKitExportCheckResult,
  type GtmSalesKitListFilter,
  type GtmSalesKitListResponse,
  type GtmSalesKitRecord,
  type GtmSalesKitType,
} from '../../shared/gtm/index';
import {
  assertCasUpdated,
  assertGtmSnapshotVersion,
  gtmValidationMessage,
  projectJsonArray,
  requireGtmModel,
  runInGtmTransaction,
  toIsoString,
  toNullableIsoString,
  toNullableNumber,
  toNullableString,
  txOpts,
} from './db-helpers';
import {
  assertConfigQuoteCompliance,
  assertNoGtmPii,
  configQuoteViolation,
  GtmServiceError,
  hasConfigQuoteCostFloor,
  hasConfigQuoteMoney,
  isUniqueConstraintError,
  resolveSalesKitAudience,
  sanitizeGtmResponse,
  toPlainRow,
  type GtmActor,
} from './guards';

const PositiveIntSchema = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

const SalesKitTypeSchema = z.enum(GTM_SALES_KIT_TYPES);
const TargetRoleSchema = z.enum(GTM_TARGET_ROLES);
const AudienceScopeSchema = z.enum(GTM_AUDIENCE_SCOPES);
const ApprovalStatusSchema = z.enum(GTM_SALES_KIT_APPROVAL_STATUSES);

const SalesKitUpsertSchema = z.object({
  id: PositiveIntSchema.optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  project_id: PositiveIntSchema.nullable().optional(),
  product_tree_node_id: z.string().trim().max(128).nullable().optional(),
  kit_code: z.string().trim().min(1, '工具包编码 kit_code 不能为空').max(64),
  kit_type: SalesKitTypeSchema,
  target_roles_json: z.array(TargetRoleSchema).min(1, '请至少选择一个目标角色').max(10),
  title: z.string().trim().min(1, '工具包标题不能为空').max(255),
  summary_content: z.string().trim().min(1, '工具包核心内容不能为空').max(20000),
  audience_scope: AudienceScopeSchema.optional(),
  external_share_allowed: z.boolean().optional(),
  version_label: z.string().trim().min(1, '版本号不能为空').max(32).default('v1.0'),
});

const SalesKitPublishSchema = z.object({
  id: PositiveIntSchema,
  expected_lock_version: z.coerce.number().int().min(1, '审批流转必须提供 expected_lock_version'),
  target_status: ApprovalStatusSchema,
});

const SALES_KIT_TRANSITIONS: Record<GtmSalesKitApprovalStatus, readonly GtmSalesKitApprovalStatus[]> = {
  draft: ['in_review'],
  in_review: ['draft', 'published'],
  published: ['superseded'],
  superseded: ['draft'],
};

export function mapSalesKitRow(row: unknown): GtmSalesKitRecord {
  const p = toPlainRow(row);
  const kitType = (p.kit_type ?? 'one_pager') as GtmSalesKitType;
  const needsIsolation = kitType === 'config_quote' && configQuoteViolation(p) !== null;
  const redactMetadata = (value: unknown) =>
    needsIsolation && (hasConfigQuoteCostFloor(value) || hasConfigQuoteMoney(value));
  const summaryContent = needsIsolation ? '[报价内容已隔离]' : String(p.summary_content ?? '');
  const wordCount = needsIsolation
    ? 0
    : typeof p.word_count === 'number' ? p.word_count : countSalesKitWords(summaryContent);

  // Defense-in-depth: never expose internal_faq as external shareable even if legacy DB data was altered
  const audienceScope: GtmAudienceScope =
    kitType === 'internal_faq'
      ? 'internal_only'
      : ((p.audience_scope ?? 'internal_only') as GtmAudienceScope);
  const externalShareAllowed =
    kitType === 'internal_faq' ? false : Boolean(p.external_share_allowed);

  return sanitizeGtmResponse({
    id: Number(p.id),
    project_id: toNullableNumber(p.project_id),
    product_tree_node_id: redactMetadata(p.product_tree_node_id)
      ? null : toNullableString(p.product_tree_node_id),
    kit_code: redactMetadata(p.kit_code) ? '[编码已隔离]' : String(p.kit_code ?? ''),
    kit_type: kitType,
    target_roles_json: projectJsonArray(p.target_roles_json, TargetRoleSchema),
    title: needsIsolation ? '目录价指引待核验' : String(p.title ?? ''),
    summary_content: summaryContent,
    word_count: wordCount,
    one_pager_guidance: kitType === 'one_pager' ? evaluateOnePagerWordCount(wordCount) : null,
    audience_scope: audienceScope,
    external_share_allowed: !needsIsolation && externalShareAllowed,
    version_label: redactMetadata(p.version_label)
      ? '[版本已隔离]' : String(p.version_label ?? 'v1.0'),
    approval_status: (p.approval_status ?? 'draft') as GtmSalesKitApprovalStatus,
    created_by_user_id: String(p.created_by_user_id ?? ''),
    reviewer_user_id: toNullableString(p.reviewer_user_id),
    published_at: toNullableIsoString(p.published_at),
    lock_version: Number(p.lock_version ?? 1),
    created_at: toIsoString(p.created_at ?? p.createdAt),
    updated_at: toIsoString(p.updated_at ?? p.updatedAt),
  });
}

export async function listSalesKits(
  db: Database,
  filter: GtmSalesKitListFilter = {},
): Promise<GtmSalesKitListResponse> {
  const model = requireGtmModel(db, 'rd_gtm_sales_kits');
  const rows = await model.findAll({ order: [['updated_at', 'DESC'], ['id', 'DESC']] });
  const q = filter.q?.trim().toLowerCase() ?? '';

  const mapped = rows.map(mapSalesKitRow).filter((item) => {
    if (filter.project_id !== undefined && item.project_id !== filter.project_id) return false;
    if (filter.product_tree_node_id && item.product_tree_node_id !== filter.product_tree_node_id) {
      return false;
    }
    if (filter.kit_type && item.kit_type !== filter.kit_type) return false;
    if (filter.audience_scope && item.audience_scope !== filter.audience_scope) return false;
    if (filter.approval_status && item.approval_status !== filter.approval_status) return false;
    if (q) {
      const hay = `${item.kit_code} ${item.title} ${item.summary_content}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const internalFaqLockedCount = mapped.filter(
    (k) =>
      k.kit_type === 'internal_faq' &&
      k.audience_scope === 'internal_only' &&
      !k.external_share_allowed,
  ).length;

  return {
    items: mapped,
    total: mapped.length,
    internal_faq_locked_count: internalFaqLockedCount,
  };
}

export async function upsertSalesKit(
  db: Database,
  rawInput: unknown,
  actor: GtmActor,
): Promise<GtmSalesKitRecord> {
  const request = toPlainRow(rawInput);
  const parsed = SalesKitUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new GtmServiceError(
      'INVALID_SALES_KIT_INPUT',
      400,
      gtmValidationMessage(parsed.error.issues[0], '销售工具包参数核验失败'),
    );
  }
  const input = parsed.data;
  assertConfigQuoteCompliance(input.kit_type, request);
  assertNoGtmPii(rawInput, '六五六销售工具包');

  const audience = resolveSalesKitAudience(input);
  const wordCount = countSalesKitWords(input.summary_content);
  const model = requireGtmModel(db, 'rd_gtm_sales_kits');

  try {
    return await runInGtmTransaction(db, async (tx) => {
      const now = new Date();
      if (input.id !== undefined) {
        if (input.expected_lock_version === undefined) {
          throw new GtmServiceError(
            'EXPECTED_LOCK_VERSION_REQUIRED',
            400,
            '更新销售工具包必须提供 expected_lock_version 乐观锁版本号',
          );
        }
        const existingRow = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
        if (!existingRow) {
          throw new GtmServiceError('SALES_KIT_NOT_FOUND', 404, `未找到销售工具包 #${input.id}`);
        }
        const existing = toPlainRow(existingRow);
        if (existing.kit_type === 'internal_faq' && input.kit_type !== 'internal_faq') {
          throw new GtmServiceError(
            'INTERNAL_FAQ_TYPE_LOCKED',
            403,
            '内部 FAQ 属于受控资料，禁止变更工具包分类',
          );
        }
        assertGtmSnapshotVersion(existing, '销售工具包', input.id, input.expected_lock_version);
        if (existing.kit_type !== input.kit_type) {
          assertConfigQuoteCompliance(existing.kit_type, request);
        }
        if (existing.approval_status === 'published') {
          throw new GtmServiceError(
            'PUBLISHED_SALES_KIT_LOCKED',
            400,
            '已发布生效的工具包不可直接篡改正文，请先置为 superseded 或新建版本',
          );
        }

        const updateRes = await model.update(
          {
            project_id: input.project_id ?? null,
            product_tree_node_id: input.product_tree_node_id ?? null,
            kit_code: input.kit_code,
            kit_type: input.kit_type,
            target_roles_json: input.target_roles_json,
            title: input.title,
            summary_content: input.summary_content,
            word_count: wordCount,
            audience_scope: audience.audience_scope,
            external_share_allowed: audience.external_share_allowed,
            version_label: input.version_label,
            lock_version: input.expected_lock_version + 1,
            updated_at: now,
          },
          { where: { id: input.id, lock_version: input.expected_lock_version }, ...txOpts(tx) },
        );
        assertCasUpdated(updateRes, '销售工具包', input.id, input.expected_lock_version);
        const refreshed = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
        return mapSalesKitRow(refreshed);
      }

      const duplicate = await model.findOne({ where: { kit_code: input.kit_code }, ...txOpts(tx) });
      if (duplicate) {
        throw new GtmServiceError(
          'DUPLICATE_KIT_CODE',
          409,
          '工具包编码已存在',
        );
      }

      const created = await model.create(
        {
          project_id: input.project_id ?? null,
          product_tree_node_id: input.product_tree_node_id ?? null,
          kit_code: input.kit_code,
          kit_type: input.kit_type,
          target_roles_json: input.target_roles_json,
          title: input.title,
          summary_content: input.summary_content,
          word_count: wordCount,
          audience_scope: audience.audience_scope,
          external_share_allowed: audience.external_share_allowed,
          version_label: input.version_label,
          approval_status: 'draft',
          created_by_user_id: actor.userId,
          reviewer_user_id: null,
          published_at: null,
          lock_version: 1,
          created_at: now,
          updated_at: now,
        },
        txOpts(tx),
      );
      return mapSalesKitRow(created);
    });
  } catch (err) {
    if (err instanceof GtmServiceError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new GtmServiceError('DUPLICATE_KIT_CODE', 409, '工具包编码已存在');
    }
    throw err;
  }
}

export async function publishOrTransitionSalesKit(
  db: Database,
  rawInput: unknown,
  actor: GtmActor,
): Promise<GtmSalesKitRecord> {
  const request = toPlainRow(rawInput);
  for (const key of ['reviewer_user_id', 'reviewerUserId']) {
    if (!Object.hasOwn(request, key)) continue;
    const value = request[key];
    if ((typeof value !== 'string' && typeof value !== 'number') || String(value) !== actor.userId) {
      throw new GtmServiceError('REVIEWER_ID_MISMATCH', 403, '评审人必须与当前认证操作者一致');
    }
  }

  const parsed = SalesKitPublishSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new GtmServiceError(
      'INVALID_SALES_KIT_PUBLISH_INPUT',
      400,
      gtmValidationMessage(parsed.error.issues[0], '销售工具包审批流转参数核验失败'),
    );
  }
  const { id, expected_lock_version, target_status } = parsed.data;
  const model = requireGtmModel(db, 'rd_gtm_sales_kits');

  return runInGtmTransaction(db, async (tx) => {
    const existingRow = await model.findOne({ where: { id }, ...txOpts(tx) });
    if (!existingRow) {
      throw new GtmServiceError('SALES_KIT_NOT_FOUND', 404, `未找到销售工具包 #${id}`);
    }
    const existing = toPlainRow(existingRow);
    assertGtmSnapshotVersion(existing, '销售工具包', id, expected_lock_version);
    const currentStatus = ApprovalStatusSchema.safeParse(existing.approval_status);
    const allowedNext = currentStatus.success ? SALES_KIT_TRANSITIONS[currentStatus.data] : [];
    if (!allowedNext.includes(target_status)) {
      throw new GtmServiceError(
        'INVALID_APPROVAL_TRANSITION',
        400,
        '工具包审批状态不允许执行本次流转',
      );
    }

    const patch: Record<string, unknown> = {
      approval_status: target_status,
      lock_version: expected_lock_version + 1,
      updated_at: new Date(),
    };

    if (target_status === 'in_review' || target_status === 'published') {
      assertConfigQuoteCompliance(existing.kit_type, existing);
    }
    if (existing.kit_type === 'internal_faq') {
      patch.audience_scope = 'internal_only';
      patch.external_share_allowed = false;
    }

    if (target_status === 'published') {
      const creatorId = String(existing.created_by_user_id ?? '').trim();
      if (!creatorId || creatorId === actor.userId) {
        throw new GtmServiceError(
          'SOD_SELF_APPROVAL_FORBIDDEN',
          403,
          '职责分离（SoD）护栏拦截：请由其他有权限的评审人核验发布',
        );
      }
      if (existing.kit_type !== 'internal_faq') {
        const scope = AudienceScopeSchema.safeParse(existing.audience_scope);
        Object.assign(patch, resolveSalesKitAudience({
          kit_type: SalesKitTypeSchema.parse(existing.kit_type),
          audience_scope: scope.success ? scope.data : undefined,
          external_share_allowed: Boolean(existing.external_share_allowed),
        }));
      }
      patch.reviewer_user_id = actor.userId;
      patch.published_at = new Date();
    }

    const updateRes = await model.update(patch, {
      where: { id, lock_version: expected_lock_version },
      ...txOpts(tx),
    });
    assertCasUpdated(updateRes, '销售工具包', id, expected_lock_version);
    const refreshed = await model.findOne({ where: { id }, ...txOpts(tx) });
    return mapSalesKitRow(refreshed);
  });
}

export async function verifySalesKitExternalShare(
  db: Database,
  kitId: number,
): Promise<GtmSalesKitExportCheckResult> {
  if (!Number.isSafeInteger(kitId) || kitId < 1) {
    throw new GtmServiceError('INVALID_KIT_ID', 400, '请提供有效的工具包 ID');
  }
  const model = requireGtmModel(db, 'rd_gtm_sales_kits');
  const row = await model.findOne({ where: { id: kitId } });
  if (!row) {
    throw new GtmServiceError('SALES_KIT_NOT_FOUND', 404, `未找到销售工具包 #${kitId}`);
  }
  const raw = toPlainRow(row);
  assertConfigQuoteCompliance(raw.kit_type, raw, 403);
  const kit = mapSalesKitRow(raw);

  if (kit.kit_type === 'internal_faq') {
    throw new GtmServiceError(
      'INTERNAL_FAQ_EXTERNAL_SHARE_FORBIDDEN',
      403,
      '内部 FAQ 严格禁止外发客户或导出外发包（仅限内部查阅）',
      { kit_id: kit.id },
    );
  }
  if (kit.audience_scope === 'internal_only' || !kit.external_share_allowed) {
    throw new GtmServiceError(
      'SALES_KIT_EXTERNAL_SHARE_FORBIDDEN',
      403,
      '工具包受众范围为仅限内部或未开启外发许可，已阻断外发导出',
      { kit_id: kit.id, audience_scope: kit.audience_scope },
    );
  }
  if (kit.approval_status !== 'published') {
    throw new GtmServiceError(
      'SALES_KIT_NOT_PUBLISHED',
      400,
      '工具包尚未评审发布，禁止外发客户',
    );
  }

  return {
    allowed: true,
    kit_id: kit.id,
    kit_code: kit.kit_code,
    kit_type: kit.kit_type,
    audience_scope: kit.audience_scope,
    version_label: kit.version_label,
    watermark_notice: `受控外发核验通过（${kit.version_label} · ${kit.audience_scope}）`,
  };
}
