import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  computeWeightedScore,
  INTEL_CATEGORY_LABELS,
  INTEL_CONVERT_TARGETS,
  type IntelCategory,
  type IntelConvertedRequirementSummary,
  type IntelSignalConvertResponse,
  type IntelSignalRecord,
  type IntelStatus,
  type IntelSyncInput,
  type IntelSyncResult,
} from '../../shared/intel-intake/index';
import {
  assertCasAffectedOne,
  assertIntelWriteAuthorized,
  buildLockTxOpts,
  buildTxOpts,
  IntelIntakeError,
  runInTransaction,
  toPlain,
  type IntelIntakeActor,
} from './errors';
import {
  assertNoIntelFormulaInjection,
  assertNoIntelPii,
  fetchFromInsightCenter,
  parseControlledIntelBatch,
  type InsightAdapterDeps,
  type NormalizedIntelImportItem,
} from './insight-adapter';
import {
  CONVERTED_STATUSES,
  getRequirementsModel,
  getSignalsModel,
  mapIntelSignalRow,
  nextSequenceCode,
} from './intel-service';

const ConvertSignalSchema = z.object({
  id: z.number().int().positive(),
  target_type: z.enum(INTEL_CONVERT_TARGETS),
  expected_lock_version: z.number().int().positive(),
  product_id: z.string().trim().max(120).optional(),
  linked_project_id: z.number().int().positive().nullable().optional(),
  note: z.string().max(1000).optional(),
});

export async function convertIntelSignal(
  db: Database,
  rawInput: unknown,
  actor: IntelIntakeActor,
): Promise<IntelSignalConvertResponse> {
  assertIntelWriteAuthorized(actor, '一键转研发需求/立项池');
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new IntelIntakeError('INVALID_CONVERT_INPUT', 400, '转化参数必须为 JSON 对象');
  }
  const obj = rawInput as Record<string, unknown>;
  assertNoIntelFormulaInjection([], [obj], '情报一键转化');
  assertNoIntelPii([], [obj], '情报一键转化');

  const parsed = ConvertSignalSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IntelIntakeError('INVALID_CONVERT_INPUT', 400, '转化参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const signalModel = getSignalsModel(db);

  return runInTransaction(db, async (tx) => {
    const existing = await signalModel.findOne({
      where: { id: data.id },
      ...buildLockTxOpts(tx),
    });
    if (!existing) {
      throw new IntelIntakeError('INTEL_NOT_FOUND', 404, `未找到情报记录 #${data.id}`);
    }
    const plain = toPlain(existing);
    const currentStatus = String(plain.status ?? 'new') as IntelStatus;
    const currentLock = Number(plain.lock_version ?? 1);

    if (
      CONVERTED_STATUSES.has(currentStatus) ||
      (plain.linked_requirement_id !== null && plain.linked_requirement_id !== undefined) ||
      (plain.linked_project_id !== null && plain.linked_project_id !== undefined)
    ) {
      throw new IntelIntakeError(
        'INTEL_ALREADY_CONVERTED',
        409,
        `情报 ${plain.signal_code} 已完成转化（当前状态：${currentStatus}），禁止重复转化`,
        {
          id: data.id,
          status: currentStatus,
          linked_requirement_id: plain.linked_requirement_id ?? null,
          linked_project_id: plain.linked_project_id ?? null,
        },
      );
    }

    if (data.expected_lock_version !== currentLock) {
      throw new IntelIntakeError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `情报 ${plain.signal_code} 已被其他成员并发更新，请刷新后再执行转化`,
        { expectedLockVersion: data.expected_lock_version, actualLockVersion: currentLock },
      );
    }

    const now = new Date();
    let createdReqSummary: IntelConvertedRequirementSummary | null = null;
    let linkedReqId: number | null = null;
    let linkedProjId: number | null = null;
    const nextStatus: IntelStatus =
      data.target_type === 'requirement' ? 'converted_req' : 'converted_project';

    if (data.target_type === 'requirement') {
      const reqModel = getRequirementsModel(db);
      const existingReqs = await reqModel.findAll(buildTxOpts(tx));
      const reqNo = nextSequenceCode(
        existingReqs.map((r) => String(toPlain(r).req_no ?? '')),
        'RTM',
      );
      const signalCategory = (plain.category ?? 'customer_pain') as IntelCategory;
      const productId = data.product_id || String(plain.product_line ?? 'SHARED');
      const noteParts = [
        `由上游情报 ${plain.signal_code} 一键转化（综合价值分 ${plain.weighted_score}）`,
      ];
      if (data.note?.trim()) noteParts.push(data.note.trim());

      const createdReq = await reqModel.create(
        {
          req_no: reqNo,
          record_type: 'rtm',
          product_id: productId,
          material: '',
          title: String(plain.title ?? '').slice(0, 255),
          category: INTEL_CATEGORY_LABELS[signalCategory] ?? '系统需求',
          spec_target: String(plain.summary || plain.title || ''),
          design_ref: String(plain.signal_code ?? ''),
          test_case_ref: '',
          test_result: 'pending',
          supplier_name: '',
          mpn: '',
          status: 'in_progress',
          owner_name: actor.name,
          created_by_user_id: actor.userId,
          note: noteParts.join('；'),
          updated_at: now,
        },
        buildTxOpts(tx),
      );
      const reqPlain = toPlain(createdReq);
      linkedReqId = Number(reqPlain.id);
      createdReqSummary = {
        id: linkedReqId,
        req_no: String(reqPlain.req_no ?? reqNo),
        title: String(reqPlain.title ?? plain.title ?? ''),
        product_id: String(reqPlain.product_id ?? productId),
        status: String(reqPlain.status ?? 'in_progress'),
      };
    } else {
      linkedProjId = data.linked_project_id ?? null;
    }

    const updateRes = await signalModel.update(
      {
        status: nextStatus,
        linked_requirement_id: linkedReqId,
        linked_project_id: linkedProjId,
        lock_version: currentLock + 1,
        updated_at: now,
      },
      {
        where: {
          id: data.id,
          lock_version: currentLock,
          status: currentStatus,
        },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(updateRes, `情报 ${plain.signal_code}`, currentLock);

    const refreshed = await signalModel.findOne({ where: { id: data.id }, ...buildTxOpts(tx) });
    return {
      signal: mapIntelSignalRow(toPlain(refreshed)),
      target_type: data.target_type,
      requirement: createdReqSummary,
      project_pool_marked: data.target_type === 'project',
    };
  });
}

async function persistNormalizedBatch(
  db: Database,
  items: NormalizedIntelImportItem[],
  actor: IntelIntakeActor,
): Promise<{ created: number; updated: number; skipped: number; signals: IntelSignalRecord[] }> {
  if (items.length === 0) {
    return { created: 0, updated: 0, skipped: 0, signals: [] };
  }
  const model = getSignalsModel(db);

  return runInTransaction(db, async (tx) => {
    const existingRows = (await model.findAll(buildTxOpts(tx))).map(toPlain);
    const existingCodes = existingRows.map((r) => String(r.signal_code ?? ''));
    const byExternalUid = new Map<string, Record<string, any>>();
    for (const r of existingRows) {
      if (r.external_uid) byExternalUid.set(String(r.external_uid), r);
    }

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const touched: IntelSignalRecord[] = [];
    const now = new Date();

    for (const item of items) {
      const weightedScore = computeWeightedScore({
        score_strategic: item.score_strategic,
        score_revenue: item.score_revenue,
        score_urgency: item.score_urgency,
        score_effort: item.score_effort,
      });

      const match = item.external_uid ? byExternalUid.get(item.external_uid) : undefined;
      if (match) {
        const matchStatus = String(match.status ?? 'new') as IntelStatus;
        if (CONVERTED_STATUSES.has(matchStatus)) {
          skipped += 1;
          touched.push(mapIntelSignalRow(match));
          continue;
        }
        const currLock = Number(match.lock_version ?? 1);
        const updateRes = await model.update(
          {
            source_channel: item.source_channel,
            product_line: item.product_line,
            category: item.category,
            title: item.title,
            summary: item.summary,
            source_url: item.source_url,
            score_strategic: item.score_strategic,
            score_revenue: item.score_revenue,
            score_urgency: item.score_urgency,
            score_effort: item.score_effort,
            weighted_score: weightedScore,
            lock_version: currLock + 1,
            updated_at: now,
          },
          {
            where: { id: match.id, lock_version: currLock },
            ...buildTxOpts(tx),
          },
        );
        assertCasAffectedOne(updateRes, `上游情报 ${match.signal_code}`, currLock);
        const latest = await model.findOne({ where: { id: match.id }, ...buildTxOpts(tx) });
        const latestPlain = toPlain(latest);
        byExternalUid.set(item.external_uid!, latestPlain);
        touched.push(mapIntelSignalRow(latestPlain));
        updated += 1;
        continue;
      }

      const signalCode = item.signal_code || nextSequenceCode(existingCodes, 'INT');
      existingCodes.push(signalCode);
      const inserted = await model.create(
        {
          signal_code: signalCode,
          external_uid: item.external_uid,
          source_channel: item.source_channel,
          product_line: item.product_line,
          category: item.category,
          title: item.title,
          summary: item.summary,
          source_url: item.source_url,
          score_strategic: item.score_strategic,
          score_revenue: item.score_revenue,
          score_urgency: item.score_urgency,
          score_effort: item.score_effort,
          weighted_score: weightedScore,
          status: 'new',
          linked_requirement_id: null,
          linked_project_id: null,
          lock_version: 1,
          created_by_name: actor.name,
          created_at: now,
          updated_at: now,
        },
        buildTxOpts(tx),
      );
      const plainIns = toPlain(inserted);
      if (item.external_uid) byExternalUid.set(item.external_uid, plainIns);
      touched.push(mapIntelSignalRow(plainIns));
      created += 1;
    }

    return { created, updated, skipped, signals: touched };
  });
}

export async function syncFromInsightCenter(
  db: Database,
  input: IntelSyncInput = {},
  actor: IntelIntakeActor,
  deps?: InsightAdapterDeps,
): Promise<IntelSyncResult> {
  assertIntelWriteAuthorized(actor, '同步上游洞察情报');

  const isBatchImport =
    input.mode === 'csv' ||
    input.mode === 'json' ||
    (typeof input.csvText === 'string' && input.csvText.trim().length > 0) ||
    Array.isArray(input.items);

  if (isBatchImport) {
    const batch = parseControlledIntelBatch({
      mode: input.mode === 'csv' ? 'csv' : input.mode === 'json' ? 'json' : undefined,
      csvText: input.csvText,
      items: input.items,
    });
    const persisted = await persistNormalizedBatch(db, batch.items, actor);
    return {
      configured: true,
      mode: batch.mode,
      synced: persisted.created + persisted.updated,
      created: persisted.created,
      updated: persisted.updated,
      skipped: persisted.skipped,
      endpoint_host: null,
      message: `已完成受控 ${batch.mode.toUpperCase()} 导入：新增 ${persisted.created} 条，更新 ${persisted.updated} 条，跳过已转化 ${persisted.skipped} 条`,
      signals: persisted.signals,
    };
  }

  const fetched = await fetchFromInsightCenter({ limit: input.limit }, deps);
  if (!fetched.configured) {
    return {
      configured: false,
      mode: 'remote',
      synced: 0,
      created: 0,
      updated: 0,
      skipped: 0,
      endpoint_host: null,
      message: fetched.message,
      signals: [],
    };
  }

  const persisted = await persistNormalizedBatch(db, fetched.items, actor);
  return {
    configured: true,
    mode: 'remote',
    synced: persisted.created + persisted.updated,
    created: persisted.created,
    updated: persisted.updated,
    skipped: persisted.skipped,
    endpoint_host: fetched.endpointHost,
    message: `已从上游洞察中心（${fetched.endpointHost}）同步：新增 ${persisted.created} 条，更新 ${persisted.updated} 条，跳过 ${persisted.skipped} 条`,
    signals: persisted.signals,
  };
}
