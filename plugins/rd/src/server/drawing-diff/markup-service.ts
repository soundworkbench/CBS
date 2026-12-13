import { randomBytes } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  ConvertMarkupToDefectInputSchema,
  type ConvertMarkupToDefectResponse,
  ConvertMarkupToEcrInputSchema,
  type ConvertMarkupToEcrResponse,
  CreateDrawingMarkupInputSchema,
  type Drawing2dMarkupRecord,
  type DrawingMarkupSeverity,
  type LinkedDefectTable,
  UpdateDrawingMarkupStatusInputSchema,
} from '../../shared/drawing-diff/index';
import { createEcr } from '../plm/ecr-service';
import {
  assertCasAffectedOne,
  assertDrawingDiffAuthenticated,
  assertDrawingDiffConvertAuthorized,
  assertDrawingDiffWriteAuthorized,
  assertMarkupDisposalAuthorized,
  buildLockTxOpts,
  buildTxOpts,
  type DrawingDiffActor,
  DrawingDiffError,
  requireCollection,
  requireNumericActorId,
  runInTransaction,
  sanitizeDrawingDiffActorName,
  toPlain,
} from './errors';
import {
  listDrawingCompareCandidates,
  listDrawingDiffSessions,
  listDrawingMarkups,
  mapMarkupRow,
} from './markup-query-service';
import {
  assertDrawingSignoffCompleteForExternalShare,
  loadAndAuthorizeVaultFile,
} from './vault-access-guard';

export {
  listDrawingCompareCandidates,
  listDrawingDiffSessions,
  listDrawingMarkups,
  mapMarkupRow,
};

function shortCodeSuffix(): string {
  return randomBytes(3).toString('hex').toUpperCase();
}

function mapSeverityToIpdIssue(sev: DrawingMarkupSeverity): 'S0' | 'S1' | 'S2' | 'S3' {
  if (sev === 'critical') return 'S0';
  if (sev === 'major') return 'S1';
  if (sev === 'minor') return 'S2';
  return 'S3';
}

function mapSeverityToPlmQuality(sev: DrawingMarkupSeverity): 'S0致命' | 'S1严重' | 'S2一般' {
  if (sev === 'critical') return 'S0致命';
  if (sev === 'major') return 'S1严重';
  return 'S2一般';
}

export async function createDrawingMarkup(
  db: Database,
  rawInput: unknown,
  actor: DrawingDiffActor,
): Promise<Drawing2dMarkupRecord> {
  assertDrawingDiffAuthenticated(actor);
  assertDrawingDiffWriteAuthorized(actor, '创建 2D 审图批注');

  const parsed = CreateDrawingMarkupInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DrawingDiffError(
      'INVALID_INPUT',
      400,
      `审图批注参数校验失败：${parsed.error.issues.map((i) => i.message).join('；')}`,
    );
  }
  const input = parsed.data;
  const actorNumericId = requireNumericActorId(actor);
  const safeAuthorName = sanitizeDrawingDiffActorName(actor.name, actor.userId, actor.roles);

  await loadAndAuthorizeVaultFile(db, input.base_file_id, actor);
  if (input.compare_file_id !== undefined && input.compare_file_id !== null) {
    await loadAndAuthorizeVaultFile(db, input.compare_file_id, actor);
  }

  const col = requireCollection(db, 'rd_plm_2d_markups');
  const nowIso = new Date().toISOString();

  return runInTransaction(db, async (tx) => {
    const created = await col.model.create(
      {
        base_file_id: input.base_file_id,
        compare_file_id: input.compare_file_id ?? null,
        drawing_kind: input.drawing_kind,
        page_number: input.page_number,
        x_ratio: input.x_ratio,
        y_ratio: input.y_ratio,
        width_ratio: input.width_ratio ?? null,
        height_ratio: input.height_ratio ?? null,
        diff_layer: input.diff_layer,
        severity: input.severity,
        title: input.title,
        comment_text: input.comment_text,
        status: 'open',
        linked_defect_id: null,
        linked_defect_table: null,
        linked_ecr_id: null,
        author_user_id: actorNumericId,
        author_name: safeAuthorName,
        lock_version: 1,
        created_at: nowIso,
        updated_at: nowIso,
      },
      buildTxOpts(tx),
    );
    return mapMarkupRow(toPlain(created));
  });
}

export async function updateDrawingMarkupStatus(
  db: Database,
  rawInput: unknown,
  actor: DrawingDiffActor,
): Promise<Drawing2dMarkupRecord> {
  assertDrawingDiffAuthenticated(actor);
  assertDrawingDiffWriteAuthorized(actor, '更新 2D 审图批注状态');

  const parsed = UpdateDrawingMarkupStatusInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DrawingDiffError(
      'INVALID_INPUT',
      400,
      `批注状态流转参数校验失败：${parsed.error.issues.map((i) => i.message).join('；')}`,
    );
  }
  const input = parsed.data;
  const col = requireCollection(db, 'rd_plm_2d_markups');

  return runInTransaction(db, async (tx) => {
    const existingRaw = await col.model.findOne({
      where: { id: input.id },
      ...buildLockTxOpts(tx),
    });
    if (!existingRaw) {
      throw new DrawingDiffError('MARKUP_NOT_FOUND', 404, `未找到 2D 审图批注（id=${input.id}）`);
    }
    const existing = mapMarkupRow(toPlain(existingRaw));

    assertMarkupDisposalAuthorized(existing, actor, '状态流转');
    await loadAndAuthorizeVaultFile(db, existing.base_file_id, actor);
    if (existing.compare_file_id !== null) {
      await loadAndAuthorizeVaultFile(db, existing.compare_file_id, actor);
    }

    if (existing.status === 'converted_defect' || existing.status === 'converted_ecr') {
      throw new DrawingDiffError(
        'INVALID_STATUS_TRANSITION',
        409,
        `批注 #${existing.id} 已转为正式单据（${existing.status}），禁止回退为 ${input.status}`,
      );
    }
    if (existing.lock_version !== input.expected_lock_version) {
      throw new DrawingDiffError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `批注 #${existing.id} 已被其他工程师并发修改，请刷新后重试`,
        {
          expectedLockVersion: input.expected_lock_version,
          actualLockVersion: existing.lock_version,
        },
      );
    }

    const nextVersion = existing.lock_version + 1;
    const nowIso = new Date().toISOString();
    const nextComment = input.resolution_note
      ? existing.comment_text
        ? `${existing.comment_text}\n[状态变更说明] ${input.resolution_note}`
        : `[状态变更说明] ${input.resolution_note}`
      : existing.comment_text;

    const updateRes = await col.model.update(
      {
        status: input.status,
        comment_text: nextComment,
        lock_version: nextVersion,
        updated_at: nowIso,
      },
      {
        where: { id: existing.id, lock_version: input.expected_lock_version },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(updateRes, `2D 审图批注 #${existing.id}`, input.expected_lock_version);

    return {
      ...existing,
      status: input.status,
      comment_text: nextComment,
      lock_version: nextVersion,
      updated_at: nowIso,
    };
  });
}

export async function convertMarkupToDefect(
  db: Database,
  rawInput: unknown,
  actor: DrawingDiffActor,
): Promise<ConvertMarkupToDefectResponse> {
  assertDrawingDiffAuthenticated(actor);
  assertDrawingDiffConvertAuthorized(actor, '批注一键转缺陷');

  const parsed = ConvertMarkupToDefectInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DrawingDiffError(
      'INVALID_INPUT',
      400,
      `批注转缺陷参数校验失败：${parsed.error.issues.map((i) => i.message).join('；')}`,
    );
  }
  const input = parsed.data;
  const markupCol = requireCollection(db, 'rd_plm_2d_markups');

  return runInTransaction(db, async (tx) => {
    const existingRaw = await markupCol.model.findOne({
      where: { id: input.id },
      ...buildLockTxOpts(tx),
    });
    if (!existingRaw) {
      throw new DrawingDiffError('MARKUP_NOT_FOUND', 404, `未找到 2D 审图批注（id=${input.id}）`);
    }
    const existing = mapMarkupRow(toPlain(existingRaw));

    assertMarkupDisposalAuthorized(existing, actor, '一键转缺陷');
    const baseFile = await loadAndAuthorizeVaultFile(db, existing.base_file_id, actor);
    await assertDrawingSignoffCompleteForExternalShare(db, baseFile, actor);
    if (existing.compare_file_id !== null) {
      const compFile = await loadAndAuthorizeVaultFile(db, existing.compare_file_id, actor);
      await assertDrawingSignoffCompleteForExternalShare(db, compFile, actor);
    }

    if (existing.status !== 'open') {
      throw new DrawingDiffError(
        'INVALID_STATUS_TRANSITION',
        409,
        `仅待处理（open）状态的审图批注可一键转缺陷，当前状态为 ${existing.status}`,
      );
    }
    if (existing.lock_version !== input.expected_lock_version) {
      throw new DrawingDiffError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `批注 #${existing.id} 已被其他工程师并发修改，请刷新后重试`,
      );
    }

    const ownerName = sanitizeDrawingDiffActorName(input.owner_name, actor.userId, actor.roles);
    const coordNote = `来源图档：${String(baseFile.file_name ?? `#${existing.base_file_id}`)}（版本 ${String(baseFile.version ?? 'A.1')}），第 ${existing.page_number} 页坐标 (${Math.round(existing.x_ratio * 100)}%, ${Math.round(existing.y_ratio * 100)}%)，图层 ${existing.diff_layer}。\n${existing.comment_text}`;

    const preferredCol = db.getCollection(input.target_table);
    const fallbackCol =
      !preferredCol && input.target_table === 'rd_ipd_issues'
        ? db.getCollection('rd_plm_quality_issues')
        : null;
    const effectiveTarget: LinkedDefectTable = preferredCol
      ? input.target_table
      : fallbackCol
        ? 'rd_plm_quality_issues'
        : input.target_table;
    const targetCol = preferredCol ?? fallbackCol;
    if (!targetCol?.model) {
      throw new DrawingDiffError(
        'TARGET_COLLECTION_MISSING',
        500,
        `目标缺陷集合 ${effectiveTarget} 尚未注册`,
      );
    }

    const nowIso = new Date().toISOString();
    const defectCode =
      effectiveTarget === 'rd_ipd_issues'
        ? `ISS-2D-${existing.id}-${shortCodeSuffix()}`
        : `QI-2D-${existing.id}-${shortCodeSuffix()}`;

    const createdDefectRaw =
      effectiveTarget === 'rd_ipd_issues'
        ? await targetCol.model.create(
            {
              issue_code: defectCode,
              source_type: 'hardware_dvt',
              severity: mapSeverityToIpdIssue(existing.severity),
              project_id: input.project_id?.trim() || 'PRJ-DRAWING-REVIEW',
              product_code: String(baseFile.sap_code ?? ''),
              title: `[审图批注] ${existing.title}`,
              repro_steps: coordNote,
              root_cause: '',
              status: 'open',
              owner_name: ownerName,
              linked_ecr_no: null,
              lock_version: 1,
            },
            buildTxOpts(tx),
          )
        : await targetCol.model.create(
            {
              issue_no: defectCode,
              title: `[审图批注] ${existing.title}`,
              project_work_item_id: input.project_id?.trim() || '',
              material: String(baseFile.sap_code ?? ''),
              stage: 'DVT',
              severity: mapSeverityToPlmQuality(existing.severity),
              status: 'open',
              root_cause: coordNote,
              capa_action: '',
              owner_name: ownerName,
              reported_by_user_id: actor.userId,
              created_at: nowIso,
            },
            buildTxOpts(tx),
          );

    const createdDefect = toPlain(createdDefectRaw);
    const defectId = Number(createdDefect.id);
    const nextVersion = existing.lock_version + 1;

    const updateRes = await markupCol.model.update(
      {
        status: 'converted_defect',
        linked_defect_id: defectId,
        linked_defect_table: effectiveTarget,
        lock_version: nextVersion,
        updated_at: nowIso,
      },
      {
        where: { id: existing.id, lock_version: input.expected_lock_version },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(updateRes, `2D 审图批注 #${existing.id}`, input.expected_lock_version);

    return {
      markup: {
        ...existing,
        status: 'converted_defect',
        linked_defect_id: defectId,
        linked_defect_table: effectiveTarget,
        lock_version: nextVersion,
        updated_at: nowIso,
      },
      defect_id: defectId,
      defect_code: defectCode,
      target_table: effectiveTarget,
    };
  });
}

/**
 * Converts an open 2D/ECAD markup into a formal PLM ECR inside the same DB transaction:
 * - Reuses canonical `createEcr(..., outerTransaction = tx)` so multi-level Where-Used
 *   `affected_products_json` and `safety_impact_flag` (via `rd_plm_compliance_certs`)
 *   are always preserved (P1-2).
 * - Blocks conversion when the underlying drawing package has not completed signoff (P1-1).
 */
export async function convertMarkupToEcr(
  db: Database,
  rawInput: unknown,
  actor: DrawingDiffActor,
): Promise<ConvertMarkupToEcrResponse> {
  assertDrawingDiffAuthenticated(actor);
  assertDrawingDiffConvertAuthorized(actor, '批注生成 ECR');

  const parsed = ConvertMarkupToEcrInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DrawingDiffError(
      'INVALID_INPUT',
      400,
      `批注转 ECR 参数校验失败：${parsed.error.issues.map((i) => i.message).join('；')}`,
    );
  }
  const input = parsed.data;
  const markupCol = requireCollection(db, 'rd_plm_2d_markups');
  const ecrCol = requireCollection(db, 'rd_plm_ecrs');

  return runInTransaction(db, async (tx) => {
    const existingRaw = await markupCol.model.findOne({
      where: { id: input.id },
      ...buildLockTxOpts(tx),
    });
    if (!existingRaw) {
      throw new DrawingDiffError('MARKUP_NOT_FOUND', 404, `未找到 2D 审图批注（id=${input.id}）`);
    }
    const existing = mapMarkupRow(toPlain(existingRaw));

    assertMarkupDisposalAuthorized(existing, actor, '生成 ECR');
    const baseFile = await loadAndAuthorizeVaultFile(db, existing.base_file_id, actor);
    await assertDrawingSignoffCompleteForExternalShare(db, baseFile, actor);
    if (existing.compare_file_id !== null) {
      const compFile = await loadAndAuthorizeVaultFile(db, existing.compare_file_id, actor);
      await assertDrawingSignoffCompleteForExternalShare(db, compFile, actor);
    }

    if (existing.status !== 'open') {
      throw new DrawingDiffError(
        'INVALID_STATUS_TRANSITION',
        409,
        `仅待处理（open）状态的审图批注可生成 ECR，当前状态为 ${existing.status}`,
      );
    }
    if (existing.lock_version !== input.expected_lock_version) {
      throw new DrawingDiffError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `批注 #${existing.id} 已被其他工程师并发修改，请刷新后重试`,
      );
    }

    const sapCode = String(baseFile.sap_code ?? '').trim();
    if (!sapCode) {
      throw new DrawingDiffError(
        'MISSING_TARGET_MATERIAL',
        400,
        `基准图档 #${existing.base_file_id} 缺少关联 SAP 料号，无法生成正式 ECR`,
      );
    }

    const safeApplicantName = sanitizeDrawingDiffActorName(actor.name, actor.userId, actor.roles);
    const rawEvalNote =
      input.eval_note?.trim() ||
      `源自 2D/ECAD 审图批注 #${existing.id}（图档 ${String(baseFile.file_name ?? '')} 第 ${existing.page_number} 页坐标 ${Math.round(existing.x_ratio * 100)}%,${Math.round(existing.y_ratio * 100)}%）：${existing.comment_text}`;

    // Delegate to canonical `createEcr` inside the same outer transaction `tx`
    const createdEcr = await createEcr(
      db,
      {
        title: `[审图变更] ${existing.title}`.slice(0, 200),
        reasonType: input.reason_type,
        targetMaterials: [sapCode],
        evalNote: rawEvalNote.slice(0, 600),
        submitImmediately: true,
      },
      { userId: actor.userId, name: safeApplicantName },
      Date.now(),
      tx,
    );

    let effectiveSafetyImpact = createdEcr.safetyImpactFlag;
    if (input.safety_impact_flag && !effectiveSafetyImpact) {
      await ecrCol.model.update(
        { safety_impact_flag: true },
        { where: { id: createdEcr.id }, ...buildTxOpts(tx) },
      );
      effectiveSafetyImpact = true;
    }

    const nowIso = new Date().toISOString();
    const nextVersion = existing.lock_version + 1;
    const updateRes = await markupCol.model.update(
      {
        status: 'converted_ecr',
        linked_ecr_id: createdEcr.id,
        lock_version: nextVersion,
        updated_at: nowIso,
      },
      {
        where: { id: existing.id, lock_version: input.expected_lock_version },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(updateRes, `2D 审图批注 #${existing.id}`, input.expected_lock_version);

    return {
      markup: {
        ...existing,
        status: 'converted_ecr',
        linked_ecr_id: createdEcr.id,
        lock_version: nextVersion,
        updated_at: nowIso,
      },
      ecr_id: createdEcr.id,
      ecr_no: createdEcr.ecrNo,
      safety_impact_flag: effectiveSafetyImpact,
      affected_products_count: createdEcr.affectedProducts.length,
    };
  });
}
