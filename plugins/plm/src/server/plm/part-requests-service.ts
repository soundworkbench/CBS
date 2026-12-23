import type { Database } from '@nocobase/database';
import type {
  PlmPart,
  PlmPartLifecycle,
  PlmPartRequest,
  PlmPartRequestProductType,
  PlmPartRequestReviewResponse,
  PlmPartRequestStatus,
  PlmPartRequestsListResponse,
  PlmPartSimilarResponse,
  PlmReuseLevel,
  PlmRevisionEntry,
  PlmSimilarPartHit,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import { findExistingPart, findPendingPartRequest, lockPartRequests } from '../part-selector/workflow-dedup';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import {
  mapPartRow,
  parseJsonArray,
  PlmServiceError,
  toIso,
  toPlain,
  unwrapStateMachineResult,
} from './common';
import {
  computeSimilarityScore,
  extractTokens,
  nextSequenceNumber,
  PartRequestCreateSchema,
  PartRequestReviewSchema,
} from './p2p3-common';
import { evaluatePartRequestReview } from './state-machines';

// ==================== P2-C: Smart Material Deduplication & Pre-Code Request ====================

export async function findSimilarParts(
  db: Database,
  options: { q: string; productType?: string; limit?: number },
): Promise<PlmPartSimilarResponse> {
  const q = (options.q ?? '').trim();
  const productType = (options.productType ?? '').trim().toUpperCase();
  const limit = Math.min(30, Math.max(1, Math.floor(options.limit ?? 10)));

  if (!q) {
    return { query: q, productType: productType || undefined, hits: [], total: 0 };
  }

  let candidateRows: Record<string, any>[] = [];
  const tokens = extractTokens(q);

  if (isPostgresDb(db)) {
    const params: unknown[] = [];
    const clauses: string[] = [];

    if (productType && productType !== 'ALL') {
      params.push(productType);
      clauses.push(`UPPER(COALESCE(product_type, '')) = $${params.length}`);
    }

    const searchTerms = Array.from(new Set([q, ...tokens])).slice(0, 6);
    const orParts: string[] = [];
    for (const term of searchTerms) {
      params.push(`%${term}%`);
      const idx = params.length;
      orParts.push(`sap_code ILIKE $${idx} OR name ILIKE $${idx} OR COALESCE(spec, '') ILIKE $${idx}`);
    }
    if (orParts.length > 0) {
      clauses.push(`(${orParts.join(' OR ')})`);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    candidateRows = await runPgSelect(
      db,
      `SELECT sap_code, name, spec, product_type, product_group, unit, base_unit, lifecycle, reuse_grade
       FROM rd_plm_parts
       ${whereSql}
       LIMIT 160`,
      params,
    );
  } else {
    const all = await db.getCollection('rd_plm_parts')!.model.findAll();
    candidateRows = all.map(toPlain).filter((r) => {
      if (productType && productType !== 'ALL') {
        if (String(r.product_type ?? '').toUpperCase() !== productType) return false;
      }
      return true;
    });
  }

  const scored: PlmSimilarPartHit[] = [];
  for (const r of candidateRows) {
    const text = `${r.sap_code ?? ''} ${r.name ?? ''} ${r.spec ?? ''}`;
    const score = computeSimilarityScore(q, text);
    if (score >= 0.18) {
      scored.push({
        sap: String(r.sap_code),
        name: String(r.name),
        spec: String(r.spec ?? ''),
        productType: r.product_type ? String(r.product_type) : undefined,
        productGroup: r.product_group ? String(r.product_group) : undefined,
        unit: String(r.base_unit || r.unit || 'EA'),
        lifecycle: (r.lifecycle || 'WIP') as PlmPartLifecycle,
        reuse: (r.reuse_grade || '专用件') as PlmReuseLevel,
        score,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.sap.localeCompare(b.sap));
  const hits = scored.slice(0, limit);
  return {
    query: q,
    productType: productType || undefined,
    hits,
    total: hits.length,
  };
}

function mapPartRequestRow(raw: Record<string, any>): PlmPartRequest {
  return {
    id: Number(raw.id ?? 0),
    requestNo: String(raw.request_no),
    proposedName: String(raw.proposed_name),
    spec: String(raw.spec ?? ''),
    productType: (raw.product_type || 'ROH') as PlmPartRequestProductType,
    productGroup: String(raw.product_group ?? ''),
    baseUnit: String(raw.base_unit ?? 'EA'),
    reuseGrade: (raw.reuse_grade || '专用件') as PlmReuseLevel,
    similarHits: parseJsonArray<PlmSimilarPartHit>(raw.similar_hits_json),
    generatedSapCode: String(raw.generated_sap_code ?? ''),
    status: (raw.status || 'review') as PlmPartRequestStatus,
    applicant: String(raw.applicant ?? ''),
    applicantUserId: raw.applicant_user_id ? String(raw.applicant_user_id) : null,
    reviewer: raw.reviewer ? String(raw.reviewer) : null,
    reviewerUserId: raw.reviewer_user_id ? String(raw.reviewer_user_id) : null,
    reviewComment: raw.review_comment ? String(raw.review_comment) : null,
    createdAt: toIso(raw.created_at ?? raw.createdAt ?? new Date()),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at ?? new Date()),
  };
}

export async function listPartRequests(
  db: Database,
  filter: { status?: string; q?: string } = {},
): Promise<PlmPartRequestsListResponse> {
  const status = (filter.status ?? '').trim();
  const q = (filter.q ?? '').trim().toLowerCase();
  const col = db.getCollection('rd_plm_part_requests');
  const rows = col ? await col.model.findAll({ order: [['id', 'DESC']] }) : [];

  const items = rows
    .map((r) => mapPartRequestRow(toPlain(r)))
    .filter((req) => {
      if (status && status !== 'ALL' && req.status !== status) return false;
      if (q) {
        const hit =
          req.requestNo.toLowerCase().includes(q) ||
          req.proposedName.toLowerCase().includes(q) ||
          req.spec.toLowerCase().includes(q) ||
          req.generatedSapCode.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

  return { total: items.length, items };
}

async function assertNewPart(
  db: Database, input: Parameters<typeof findExistingPart>[1], transaction: object, approving: boolean,
) {
  const existingSapCode = await findExistingPart(db, input, transaction, approving);
  if (existingSapCode) {
    throw new PlmServiceError('DUPLICATE_PART', 409,
      `物料主档已存在相同型号或规格（${existingSapCode}），请复用该料号，新增供应商请转二供 AVL 验证。`,
      { existingSapCode });
  }
}

export async function createPartRequest(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmPartRequest> {
  const parsed = PartRequestCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_PART_REQUEST', 400, '新料申请参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  // Mandatory similarity scan across full catalog (all material types) before allocating pre-code
  const sim = await findSimilarParts(db, {
    q: `${data.proposedName} ${data.spec}`.trim(),
    limit: 8,
  });

  return db.sequelize.transaction(async (transaction) => {
    await lockPartRequests(db, transaction);
    await assertNewPart(db, data, transaction, false);
    const prior = await findPendingPartRequest(db, data, transaction);
    if (prior) throw new PlmServiceError('DUPLICATE_PART_REQUEST', 409, '该型号已有待评审的新料申请', { requestNo: prior });

    const model = db.getCollection('rd_plm_part_requests')!.model;
    const existing = (await model.findAll({ transaction })).map(toPlain);
    const year = new Date(nowMs).toISOString().slice(0, 4);
    const nextReqSeq = nextSequenceNumber(
      existing.map((r) => String(r.request_no ?? '')),
      /^PRQ-\d{4}-(\d+)$/,
    );
    const requestNo = `PRQ-${year}-${String(nextReqSeq).padStart(4, '0')}`;

    const nextCodeSeq = nextSequenceNumber(
      existing
        .filter((r) => String(r.product_type ?? '') === data.productType)
        .map((r) => String(r.generated_sap_code ?? '')),
      new RegExp(`^${data.productType}-PLM-(\\d+)$`),
    );
    const generatedSapCode = `${data.productType}-PLM-${String(nextCodeSeq).padStart(4, '0')}`;

    const created = await model.create({
      request_no: requestNo,
      proposed_name: data.proposedName,
      spec: data.spec,
      product_type: data.productType,
      product_group: data.productGroup?.trim() || '',
      base_unit: data.baseUnit?.trim() || 'EA',
      reuse_grade: data.reuseGrade ?? '专用件',
      similar_hits_json: sim.hits,
      generated_sap_code: generatedSapCode,
      status: 'review',
      applicant: actor.name,
      applicant_user_id: actor.userId,
      reviewer: null,
      reviewer_user_id: null,
      review_comment: null,
      created_at: new Date(nowMs),
    }, { transaction });

    return mapPartRequestRow(toPlain(created));
  });
}

export async function reviewPartRequest(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmPartRequestReviewResponse> {
  const parsed = PartRequestReviewSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_PART_REQUEST_REVIEW', 400, '新料审核参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const { requestNo, decision, comment, overrideReason } = parsed.data;
  const today = new Date(nowMs).toISOString().slice(0, 10);

  return db.sequelize.transaction(async (transaction: any) => {
    const reqModel = db.getCollection('rd_plm_part_requests')!.model;
    const partModel = db.getCollection('rd_plm_parts')!.model;

    if (decision === 'approve') await lockPartRequests(db, transaction);
    const lockedRow = await reqModel.findOne({
      where: { request_no: requestNo },
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    });
    if (!lockedRow) {
      throw new PlmServiceError('PART_REQUEST_NOT_FOUND', 404, `未找到新料申请单：${requestNo}`);
    }
    const plain = toPlain(lockedRow);
    const reviewPlan = unwrapStateMachineResult(
      evaluatePartRequestReview({
        requestNo,
        currentStatus: String(plain.status ?? 'review') as PlmPartRequestStatus,
        decision,
        applicantUserId: plain.applicant_user_id ? String(plain.applicant_user_id) : null,
        actor,
        overrideReason,
        // Preserve legacy HTTP 409 status for existing API consumers
        illegalTransitionStatus: 409,
      }),
    );

    if (decision === 'approve') {
      await assertNewPart(db, {
        proposedName: String(plain.proposed_name ?? ''),
        spec: String(plain.spec ?? ''),
        mpn: plain.external_catalog_json?.mpn,
      }, transaction, true);
    }

    const finalComment = [comment?.trim() || '', reviewPlan.sodAuditNote]
      .filter(Boolean)
      .join(' · ');

    const nextStatus: PlmPartRequestStatus = reviewPlan.nextStatus;
    await reqModel.update(
      {
        status: nextStatus,
        reviewer: actor.name,
        reviewer_user_id: actor.userId,
        review_comment: finalComment || (decision === 'approve' ? '查重通过，准予建档' : '驳回，请复用现有优选物料'),
      },
      { where: { request_no: requestNo }, transaction },
    );

    let createdPart: PlmPart | undefined;
    if (decision === 'approve') {
      const sapCode = String(plain.generated_sap_code);
      const existingPart = await partModel.findOne({
        where: { sap_code: sapCode },
        transaction,
      });
      if (existingPart) {
        createdPart = mapPartRow(toPlain(existingPart), []);
      } else {
        const pt = String(plain.product_type ?? 'ROH');
        const tool = pt === 'FERT' || pt === 'HALB' ? 'SolidWorks' : '采购标准件';
        const categoryMap: Record<string, string> = {
          'FERT': '整机成品',
          'HALB': '自制半成品',
          'HAWA': '外购组件',
          'ROH': '原料器件',
        };
        const unit = String(plain.base_unit || 'EA');
        const history: PlmRevisionEntry[] = [
          {
            rev: 'A.1',
            date: today,
            summary: `由新料查重申请 ${requestNo} 批准建档（WIP）`,
            actor: actor.name,
          },
        ];
        const row = await partModel.create(
          {
            sap_code: sapCode,
            name: String(plain.proposed_name),
            rev: 'A.1',
            tool,
            category: categoryMap[pt] ?? '新建物料',
            reuse_grade: String(plain.reuse_grade || '专用件'),
            lifecycle: 'WIP',
            lock_status: '已受控',
            sap_sync_status: '未同步',
            shape: pt === 'ROH' ? 'pcb' : 'enclosure',
            owner_name: String(plain.applicant || actor.name),
            spec: String(plain.spec ?? ''),
            unit,
            base_unit: unit,
            product_type: pt,
            product_group: String(plain.product_group ?? ''),
            plants_json: [],
            sap_changed_at: null,
            data_source: 'seed',
            has_bom: false,
            avl_json: [],
            used_in_json: [],
            history_json: history,
          },
          { transaction },
        );
        createdPart = mapPartRow(toPlain(row), []);
      }
    }

    const updatedReq = mapPartRequestRow({
      ...plain,
      status: nextStatus,
      reviewer: actor.name,
      reviewer_user_id: actor.userId,
      review_comment:
        finalComment || (decision === 'approve' ? '查重通过，准予建档' : '驳回，请复用现有优选物料'),
    });

    return { ok: true as const, request: updatedReq, createdPart };
  });
}
