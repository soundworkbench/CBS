import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  normalizeCbbReuseGrade,
  type CbbBatchTagMaterialsInput,
  type CbbBatchTagResult,
  type CbbExportCatalogFilter,
  type CbbPlanningCatalogItem,
  type CbbPlanningExportPayload,
  type CbbReuseGrade,
  type CbbTagMaterialInput,
  type CbbTagRecordResult,
} from '../../shared/draft-ebom/index';
import type { WorkbenchActor } from '../auth-helpers';
import { invalidateCbbShelfCache } from '../cbb-shelf-service';
import { assertNoPiiInFields, toIso, toPlain } from './draft-ebom-schemas';
import { buildLockTxOpts, buildTxOpts, runInTransaction } from './draft-ebom-tx';
import { DraftEbomServiceError } from './errors';

export const MAX_CBB_BATCH_SIZE = 200;

export const CBB_TAG_ALLOWED_ROLES = [
  'root',
  'admin',
  'rd_admin',
  'rd_manager',
  'rd_engineer',
  'rd_builder',
  'rd_pmo',
  'rd_member',
  'plm_admin',
  'plm_engineer',
  'pdt_manager',
] as const;

const CbbReuseGradeInputSchema = z
  .enum(['CBB 复用', '优选标准件', '优选', '专用件'])
  .transform((v): CbbReuseGrade => normalizeCbbReuseGrade(v)!);

const TagSingleSchema = z.object({
  sapCode: z.string().trim().min(1).max(80),
  reuseGrade: CbbReuseGradeInputSchema,
  ownerName: z.string().trim().max(80).optional(),
  cbbNote: z.string().trim().max(600).optional(),
  linkedPlatforms: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  planningCbbId: z.string().trim().max(80).optional(),
});

const BatchTagSchema = z.object({
  items: z.array(TagSingleSchema).min(1).max(MAX_CBB_BATCH_SIZE).optional(),
  sapCodes: z.array(z.string().trim().min(1).max(80)).min(1).max(MAX_CBB_BATCH_SIZE).optional(),
  reuseGrade: CbbReuseGradeInputSchema.optional(),
  ownerName: z.string().trim().max(80).optional(),
  cbbNote: z.string().trim().max(600).optional(),
  linkedPlatforms: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
});

function parseJsonArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Fail-closed role authorization check for CBB shelf claiming & tagging writes
 * (also reused for Draft EBOM write actions).
 */
export function assertCbbTagWriteAuthorized(
  actor: WorkbenchActor | null | undefined,
  roles: readonly string[] | null | undefined,
): void {
  if (!actor || !actor.userId || !String(actor.userId).trim()) {
    throw new DraftEbomServiceError(
      'CBB_AUTH_REQUIRED',
      401,
      '该写操作需要已登录的认证用户身份',
    );
  }
  const normalizedRoles = (roles ?? []).map((r) => String(r).trim()).filter(Boolean);
  const allowedSet = new Set<string>(CBB_TAG_ALLOWED_ROLES);
  const ok = normalizedRoles.some((r) => allowedSet.has(r));
  if (!ok) {
    throw new DraftEbomServiceError(
      'CBB_ROLE_FORBIDDEN',
      403,
      '当前角色无权执行草稿 BOM 编辑或 CBB 复用等级回写操作',
      { roles: normalizedRoles },
    );
  }
}

async function applySingleTagInTx(
  db: Database,
  item: {
    sapCode: string;
    reuseGrade: CbbReuseGrade;
    ownerName?: string;
    cbbNote?: string;
    linkedPlatforms?: string[];
    planningCbbId?: string;
  },
  actor: WorkbenchActor,
  roles: readonly string[],
  nowIso: string,
  tx: unknown,
): Promise<CbbTagRecordResult> {
  assertNoPiiInFields({ ownerName: item.ownerName, cbbNote: item.cbbNote });

  const partsCol = db.getCollection('rd_plm_parts');
  if (!partsCol) {
    throw new DraftEbomServiceError('COLLECTION_MISSING', 500, '物料主数据表 rd_plm_parts 尚未注册');
  }
  // P1-3: Fail-closed audit collection requirement — never commit tag writes without audit table
  const auditsCol = db.getCollection('rd_plm_cbb_tag_audits');
  if (!auditsCol) {
    throw new DraftEbomServiceError(
      'AUDIT_COLLECTION_MISSING',
      500,
      'CBB 审计表 rd_plm_cbb_tag_audits 尚未注册，拒绝执行无审计的物料回标',
    );
  }

  // P0-1 / P1-3: Lock rd_plm_parts row FOR UPDATE to prevent concurrent history_json lost updates
  const found = await partsCol.model.findOne({
    where: { sap_code: item.sapCode },
    ...buildLockTxOpts(tx),
  });
  if (!found) {
    throw new DraftEbomServiceError(
      'PART_NOT_FOUND',
      404,
      `未在物料主数据中找到料号 ${item.sapCode}`,
      { sapCode: item.sapCode },
    );
  }

  const plain = toPlain(found);
  const previousReuseGrade =
    typeof plain.reuse_grade === 'string' && plain.reuse_grade.trim()
      ? plain.reuse_grade.trim()
      : null;

  const nextOwnerName =
    item.ownerName !== undefined && item.ownerName.trim()
      ? item.ownerName.trim()
      : plain.owner_name
        ? String(plain.owner_name)
        : null;
  const cbbNote = item.cbbNote?.trim() ?? '';
  const linkedPlatforms = Array.from(
    new Set((item.linkedPlatforms ?? []).map((p) => p.trim()).filter(Boolean)),
  );
  const actorName = actor.name || '研发工程师';

  const summary = cbbNote
    ? `CBB 货架认领打标（${previousReuseGrade ?? '未分级'} → ${item.reuseGrade}）：${cbbNote}`
    : `CBB 货架认领打标：${previousReuseGrade ?? '未分级'} → ${item.reuseGrade}`;

  // P1-3: Complete PlmRevisionEntry shape (`rev`, `date`, `summary`, `actor`) for PlmPartDetailContent
  const history = parseJsonArray<Record<string, unknown>>(plain.history_json);
  history.push({
    rev: String(plain.rev ?? 'A.1'),
    date: nowIso.slice(0, 10),
    summary,
    actor: actorName,
    at: nowIso,
    by: actorName,
    byUserId: actor.userId,
    action: 'cbb_reuse_tag',
    previousReuseGrade,
    reuseGrade: item.reuseGrade,
    ownerName: nextOwnerName,
    cbbNote,
    linkedPlatforms,
    planningCbbId: item.planningCbbId ?? null,
    note: summary,
  });

  const updatePatch: Record<string, unknown> = {
    reuse_grade: item.reuseGrade,
    history_json: history,
  };
  if (item.ownerName !== undefined && item.ownerName.trim()) {
    updatePatch.owner_name = item.ownerName.trim();
  }

  const txOpts = buildTxOpts(tx);
  await partsCol.model.update(updatePatch, {
    where: { sap_code: item.sapCode },
    ...txOpts,
  });

  const auditRow = await auditsCol.model.create(
    {
      sap_code: item.sapCode,
      part_name: String(plain.name ?? item.sapCode),
      previous_reuse_grade: previousReuseGrade,
      new_reuse_grade: item.reuseGrade,
      owner_name: nextOwnerName,
      cbb_note: cbbNote,
      linked_platforms_json: linkedPlatforms,
      actor_user_id: actor.userId,
      actor_name: actorName,
      actor_roles_json: Array.from(roles),
    },
    txOpts,
  );
  const auditPlain = toPlain(auditRow);
  const auditLogId = Number(auditPlain.id);
  if (!Number.isFinite(auditLogId) || auditLogId <= 0) {
    throw new DraftEbomServiceError(
      'AUDIT_WRITE_FAILED',
      500,
      `CBB 审计日志写入失败（${item.sapCode}），已回滚回标事务`,
    );
  }

  return {
    sapCode: item.sapCode,
    partName: String(plain.name ?? item.sapCode),
    previousReuseGrade,
    reuseGrade: item.reuseGrade,
    ownerName: nextOwnerName,
    cbbNote: cbbNote || null,
    linkedPlatforms,
    updatedAt: nowIso,
    auditLogId,
  };
}

export async function tagCbbMaterial(
  db: Database,
  input: CbbTagMaterialInput | Record<string, unknown>,
  actor: WorkbenchActor,
  roles: readonly string[],
  nowMs = Date.now(),
): Promise<CbbTagRecordResult> {
  assertCbbTagWriteAuthorized(actor, roles);

  const parsed = TagSingleSchema.safeParse(input);
  if (!parsed.success) {
    throw new DraftEbomServiceError('INVALID_CBB_TAG_INPUT', 400, 'CBB 物料打标参数校验失败', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }

  const nowIso = new Date(nowMs).toISOString();
  const result = await runInTransaction(db, (tx) =>
    applySingleTagInTx(db, parsed.data, actor, roles, nowIso, tx),
  );
  // P1-3: Immediately invalidate 5-minute CBB shelf cache after commit
  invalidateCbbShelfCache();
  return result;
}

export async function batchTagCbbMaterials(
  db: Database,
  input: CbbBatchTagMaterialsInput | Record<string, unknown>,
  actor: WorkbenchActor,
  roles: readonly string[],
  nowMs = Date.now(),
): Promise<CbbBatchTagResult> {
  assertCbbTagWriteAuthorized(actor, roles);

  const parsed = BatchTagSchema.safeParse(input);
  if (!parsed.success) {
    throw new DraftEbomServiceError(
      'INVALID_CBB_BATCH_TAG_INPUT',
      400,
      'CBB 批量打标参数校验失败',
      { issues: parsed.error.issues.slice(0, 6) },
    );
  }

  const data = parsed.data;
  const normalizedItems: Array<{
    sapCode: string;
    reuseGrade: CbbReuseGrade;
    ownerName?: string;
    cbbNote?: string;
    linkedPlatforms?: string[];
    planningCbbId?: string;
  }> = [];

  if (data.items && data.items.length > 0) {
    const seen = new Set<string>();
    for (const item of data.items) {
      if (seen.has(item.sapCode)) continue;
      seen.add(item.sapCode);
      normalizedItems.push(item);
    }
  } else if (data.sapCodes && data.sapCodes.length > 0) {
    if (!data.reuseGrade) {
      throw new DraftEbomServiceError(
        'INVALID_CBB_BATCH_TAG_INPUT',
        400,
        '使用 sapCodes 批量打标时必须指定 reuseGrade',
      );
    }
    const uniqueCodes = Array.from(new Set(data.sapCodes));
    for (const sapCode of uniqueCodes) {
      normalizedItems.push({
        sapCode,
        reuseGrade: data.reuseGrade,
        ownerName: data.ownerName,
        cbbNote: data.cbbNote,
        linkedPlatforms: data.linkedPlatforms,
      });
    }
  } else {
    throw new DraftEbomServiceError(
      'INVALID_CBB_BATCH_TAG_INPUT',
      400,
      '请提供需要批量认领打标的 items 或 sapCodes 清单',
    );
  }

  // Validate PII before entering transaction
  for (const item of normalizedItems) {
    assertNoPiiInFields({ ownerName: item.ownerName, cbbNote: item.cbbNote });
  }

  // Fail-closed audit collection check up front before batch loop
  if (!db.getCollection('rd_plm_cbb_tag_audits')) {
    throw new DraftEbomServiceError(
      'AUDIT_COLLECTION_MISSING',
      500,
      'CBB 审计表 rd_plm_cbb_tag_audits 尚未注册，拒绝执行无审计的批量回标',
    );
  }

  const nowIso = new Date(nowMs).toISOString();
  const updated: CbbTagRecordResult[] = [];
  const failed: Array<{ sapCode: string; code: string; message: string }> = [];

  await runInTransaction(db, async (tx) => {
    for (const item of normalizedItems) {
      try {
        const res = await applySingleTagInTx(db, item, actor, roles, nowIso, tx);
        updated.push(res);
      } catch (err) {
        if (err instanceof DraftEbomServiceError && err.status === 404) {
          failed.push({
            sapCode: item.sapCode,
            code: err.code,
            message: err.message,
          });
        } else {
          throw err;
        }
      }
    }
  });

  if (updated.length > 0) {
    // P1-3: Immediately invalidate 5-minute CBB shelf cache after commit
    invalidateCbbShelfCache();
  }

  return {
    total: normalizedItems.length,
    updatedCount: updated.length,
    failedCount: failed.length,
    updated,
    failed,
  };
}

function extractLatestCbbMetaFromHistory(historyRaw: unknown): {
  note: string;
  linkedPlatforms: string[];
  planningCbbId?: string;
} {
  const entries = parseJsonArray<Record<string, unknown>>(historyRaw);
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e && e.action === 'cbb_reuse_tag') {
      const note =
        typeof e.cbbNote === 'string'
          ? e.cbbNote
          : typeof e.summary === 'string'
            ? e.summary
            : typeof e.note === 'string'
              ? e.note
              : '';
      const linkedPlatforms = Array.isArray(e.linkedPlatforms)
        ? e.linkedPlatforms.map((x) => String(x)).filter(Boolean)
        : [];
      const planningCbbId =
        typeof e.planningCbbId === 'string' && e.planningCbbId.trim()
          ? e.planningCbbId.trim()
          : undefined;
      return { note, linkedPlatforms, planningCbbId };
    }
  }
  return { note: '', linkedPlatforms: [] };
}

export async function exportCbbPlanningCatalog(
  db: Database,
  filter: CbbExportCatalogFilter = {},
  actor?: WorkbenchActor,
  nowMs = Date.now(),
): Promise<CbbPlanningExportPayload> {
  const partsCol = db.getCollection('rd_plm_parts');
  if (!partsCol) {
    throw new DraftEbomServiceError('COLLECTION_MISSING', 500, '物料主数据表 rd_plm_parts 尚未注册');
  }

  const exportedAt = new Date(nowMs).toISOString();
  const rawParts = (await partsCol.model.findAll()).map(toPlain);

  const latestAuditBySap = new Map<
    string,
    { cbbNote: string; linkedPlatforms: string[]; ownerName: string }
  >();
  const auditsCol = db.getCollection('rd_plm_cbb_tag_audits');
  if (auditsCol) {
    const auditRows = (await auditsCol.model.findAll({ order: [['id', 'DESC']] })).map(toPlain);
    for (const a of auditRows) {
      const sap = String(a.sap_code ?? '').trim();
      if (!sap || latestAuditBySap.has(sap)) continue;
      latestAuditBySap.set(sap, {
        cbbNote: String(a.cbb_note ?? ''),
        linkedPlatforms: parseJsonArray<string>(a.linked_platforms_json),
        ownerName: String(a.owner_name ?? ''),
      });
    }
  }

  let allowedGrades: Set<string>;
  if (filter.reuseGrades && filter.reuseGrades.length > 0) {
    allowedGrades = new Set<string>();
    for (const g of filter.reuseGrades) {
      const norm = normalizeCbbReuseGrade(g);
      if (norm) allowedGrades.add(norm);
      if (g.trim()) allowedGrades.add(g.trim());
    }
  } else if (filter.includeDedicated) {
    allowedGrades = new Set(['CBB 复用', '优选标准件', '专用件']);
  } else {
    allowedGrades = new Set(['CBB 复用', '优选标准件']);
  }

  const sapCodeFilter =
    filter.sapCodes && filter.sapCodes.length > 0 ? new Set(filter.sapCodes) : null;

  const cbbs: CbbPlanningCatalogItem[] = [];
  for (const p of rawParts) {
    const sapCode = String(p.sap_code ?? '').trim();
    const rawGrade = String(p.reuse_grade ?? '').trim();
    const canonicalGrade = normalizeCbbReuseGrade(rawGrade) ?? rawGrade;
    if (!sapCode) continue;
    if (sapCodeFilter && !sapCodeFilter.has(sapCode)) continue;
    if (!allowedGrades.has(canonicalGrade) && !allowedGrades.has(rawGrade)) continue;

    const historyMeta = extractLatestCbbMetaFromHistory(p.history_json);
    const auditMeta = latestAuditBySap.get(sapCode);
    const linkedPlatforms =
      auditMeta && auditMeta.linkedPlatforms.length > 0
        ? auditMeta.linkedPlatforms
        : historyMeta.linkedPlatforms;
    const note = auditMeta?.cbbNote || historyMeta.note || String(p.spec ?? '');

    cbbs.push({
      id: historyMeta.planningCbbId || `CBB-${sapCode}`,
      sapCode,
      name: String(p.name ?? sapCode),
      productType: String(p.product_type ?? ''),
      productGroup: String(p.product_group ?? ''),
      reuseGrade: canonicalGrade,
      ownerName: String(p.owner_name || auditMeta?.ownerName || '研发工程师'),
      status: String(p.lifecycle ?? '已发布'),
      linkedPlatforms,
      note,
      updatedAt: toIso(p.updatedAt ?? p.updated_at) || exportedAt,
    });
  }

  cbbs.sort((a, b) => a.sapCode.localeCompare(b.sapCode));

  return {
    schema: 'soundworkbench.planning.cbb_catalog.v1',
    exportedAt,
    exportedBy: actor?.name || '研发工程师',
    totalCount: cbbs.length,
    summary: {
      cbbReuseCount: cbbs.filter((c) => c.reuseGrade === 'CBB 复用').length,
      preferredCount: cbbs.filter((c) => c.reuseGrade === '优选标准件').length,
      dedicatedCount: cbbs.filter((c) => c.reuseGrade === '专用件').length,
    },
    cbbs,
  };
}
