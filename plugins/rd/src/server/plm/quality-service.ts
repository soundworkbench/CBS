import { allocationCodes, projectScope } from '../project-scope';
import type { Database } from '@nocobase/database';
import type {
  PlmQualityIssue,
  PlmQualityIssuesListResponse,
  PlmQualitySeverity,
  PlmQualityStage,
  PlmQualityStatus,
  PlmQualityToEcrResponse,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import { PlmServiceError, toIso, toPlain } from './common';
import { createEcr } from './ecr-service';
import {
  nextSequenceNumber,
  QualityCreateSchema,
  QualityToEcrSchema,
  QualityUpdateSchema,
} from './p2p3-common';

// ==================== P3-A: DVT Quality Issues / CAPA + 1-Click Turn into ECR ====================

function mapQualityIssueRow(raw: Record<string, any>): PlmQualityIssue {
  return {
    id: Number(raw.id ?? 0),
    issueNo: String(raw.issue_no),
    title: String(raw.title),
    projectWorkItemId: String(raw.project_work_item_id ?? ''),
    material: String(raw.material ?? ''),
    stage: (raw.stage || 'DVT') as PlmQualityStage,
    severity: (raw.severity || 'S1严重') as PlmQualitySeverity,
    status: (raw.status || 'open') as PlmQualityStatus,
    rootCause: String(raw.root_cause ?? ''),
    capaAction: String(raw.capa_action ?? ''),
    linkedEcrNo: raw.linked_ecr_no ? String(raw.linked_ecr_no) : null,
    linkedEcnNo: raw.linked_ecn_no ? String(raw.linked_ecn_no) : null,
    resolvedRev: raw.resolved_rev ? String(raw.resolved_rev) : null,
    ownerName: String(raw.owner_name ?? ''),
    reportedByUserId: raw.reported_by_user_id ? String(raw.reported_by_user_id) : null,
    closedAt: raw.closed_at ? toIso(raw.closed_at) : null,
    createdAt: toIso(raw.created_at ?? raw.createdAt ?? new Date()),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at ?? new Date()),
  };
}

export async function listQualityIssues(
  db: Database,
  filter: {
    severity?: string;
    status?: string;
    stage?: string;
    material?: string;
    projectWorkItemId?: string;
    q?: string;
  } = {},
): Promise<PlmQualityIssuesListResponse> {
  const severity = (filter.severity ?? '').trim();
  const status = (filter.status ?? '').trim();
  const stage = (filter.stage ?? '').trim();
  const material = (filter.material ?? '').trim().toLowerCase();
  const projectWorkItemId = (filter.projectWorkItemId ?? '').trim();
  await projectScope(db)?.requireProject(projectWorkItemId);
  const q = (filter.q ?? '').trim().toLowerCase();

  const col = db.getCollection('rd_plm_quality_issues');
  const rows = col ? await col.model.findAll({ order: [['id', 'DESC']] }) : [];
  const all = rows.map((r) => mapQualityIssueRow(toPlain(r)));

  const items = all.filter((i) => {
    if (severity && severity !== 'ALL' && i.severity !== severity) return false;
    if (status && status !== 'ALL' && i.status !== status) return false;
    if (stage && stage !== 'ALL' && i.stage !== stage) return false;
    if (material && i.material.toLowerCase() !== material) return false;
    if (projectWorkItemId && i.projectWorkItemId !== projectWorkItemId) return false;
    if (q) {
      const hit =
        i.issueNo.toLowerCase().includes(q) ||
        i.title.toLowerCase().includes(q) ||
        i.material.toLowerCase().includes(q) ||
        i.rootCause.toLowerCase().includes(q) ||
        i.capaAction.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  const openCount = items.filter((i) => i.status !== 'closed').length;
  const criticalOpenCount = items.filter(
    (i) => i.status !== 'closed' && (i.severity === 'S0致命' || i.severity === 'S1严重'),
  ).length;

  return { total: items.length, openCount, criticalOpenCount, items };
}

export async function createQualityIssue(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
  outerTransaction?: unknown,
): Promise<PlmQualityIssue> {
  const parsed = QualityCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_QUALITY_ISSUE', 400, '质量问题字段校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const txOpts = outerTransaction ? { transaction: outerTransaction } : {};
  const model = db.getCollection('rd_plm_quality_issues')!.model;
  const existing = (await model.findAll(txOpts)).map(toPlain);
  const year = new Date(nowMs).toISOString().slice(0, 4);
  const seq = nextSequenceNumber(
    projectScope(db) ? await allocationCodes(db, 'rd_plm_quality_issues', 'issue_no', txOpts) : existing.map((r) => String(r.issue_no ?? '')),
    /^QIS-\d{4}-(\d+)$/,
  );
  const issueNo = `QIS-${year}-${String(seq).padStart(3, '0')}`;

  const created = await model.create(
    {
      issue_no: issueNo,
      title: data.title,
      project_work_item_id: data.projectWorkItemId?.trim() || '',
      material: data.material,
      stage: data.stage,
      severity: data.severity,
      status: 'open',
      root_cause: data.rootCause?.trim() || '',
      capa_action: data.capaAction?.trim() || '',
      linked_ecr_no: null,
      linked_ecn_no: null,
      resolved_rev: null,
      owner_name: data.ownerName?.trim() || actor.name,
      reported_by_user_id: actor.userId,
      closed_at: null,
      created_at: new Date(nowMs),
    },
    txOpts,
  );

  return mapQualityIssueRow(toPlain(created));
}

export async function updateQualityIssue(
  db: Database,
  input: unknown,
  nowMs = Date.now(),
): Promise<PlmQualityIssue> {
  const parsed = QualityUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_QUALITY_UPDATE', 400, '更新质量问题参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = db.getCollection('rd_plm_quality_issues')!.model;
  const row = await model.findOne({ where: { issue_no: data.issueNo } });
  if (!row) {
    throw new PlmServiceError('QUALITY_ISSUE_NOT_FOUND', 404, `未找到质量问题：${data.issueNo}`);
  }
  const plain = toPlain(row);
  const nextStatus = data.status ?? plain.status;
  const closedAt =
    nextStatus === 'closed'
      ? plain.closed_at ?? new Date(nowMs)
      : nextStatus !== 'closed' && data.status
        ? null
        : plain.closed_at;

  const updates = {
    title: data.title ?? plain.title,
    stage: data.stage ?? plain.stage,
    severity: data.severity ?? plain.severity,
    status: nextStatus,
    root_cause: data.rootCause ?? plain.root_cause,
    capa_action: data.capaAction ?? plain.capa_action,
    linked_ecr_no: data.linkedEcrNo !== undefined ? data.linkedEcrNo : plain.linked_ecr_no,
    linked_ecn_no: data.linkedEcnNo !== undefined ? data.linkedEcnNo : plain.linked_ecn_no,
    resolved_rev: data.resolvedRev !== undefined ? data.resolvedRev : plain.resolved_rev,
    owner_name: data.ownerName ?? plain.owner_name,
    closed_at: closedAt,
  };

  await model.update(updates, { where: { issue_no: data.issueNo } });
  return mapQualityIssueRow({ ...plain, ...updates });
}

export async function convertQualityIssueToEcr(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
  outerTransaction?: unknown,
): Promise<PlmQualityToEcrResponse> {
  const parsed = QualityToEcrSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_QUALITY_TO_ECR', 400, '质量问题转 ECR 参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const { issueNo, moldCostEst, obsoleteStockEst, cycleDaysEst } = parsed.data;

  // P1-2: Atomic transaction + FOR UPDATE prevents duplicate ECR creation on double-submit
  const run = async (transaction: any): Promise<PlmQualityToEcrResponse> => {
    const model = db.getCollection('rd_plm_quality_issues')!.model;
    const row = await model.findOne({
      where: { issue_no: issueNo },
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    });
    if (!row) {
      throw new PlmServiceError('QUALITY_ISSUE_NOT_FOUND', 404, `未找到质量问题：${issueNo}`);
    }
    const plain = toPlain(row);
    const issue = mapQualityIssueRow(plain);
    if (issue.linkedEcrNo) {
      throw new PlmServiceError(
        'ISSUE_ALREADY_CONVERTED',
        409,
        `质量问题 ${issueNo} 已关联工程变更申请 ${issue.linkedEcrNo}，禁止重复转单`,
      );
    }

    const evalSummary = [
      `来源质量缺陷：${issue.issueNo}（${issue.stage} · ${issue.severity}）`,
      issue.rootCause ? `8D 根因：${issue.rootCause}` : null,
      issue.capaAction ? `CAPA 措施：${issue.capaAction}` : null,
    ]
      .filter(Boolean)
      .join(' | ');

    const ecr = await createEcr(
      db,
      {
        title: `${issue.issueNo} 品质整改：${issue.title}`,
        reasonType: '品质整改',
        targetMaterials: [issue.material],
        moldCostEst: moldCostEst ?? 0,
        obsoleteStockEst: obsoleteStockEst ?? 0,
        cycleDaysEst: cycleDaysEst ?? 7,
        evalNote: evalSummary,
        submitImmediately: true,
      },
      actor,
      nowMs,
      transaction,
    );

    const nextStatus: PlmQualityStatus =
      issue.status === 'open' || issue.status === 'analyzing' ? 'capa_pending' : issue.status;

    await model.update(
      { linked_ecr_no: ecr.ecrNo, status: nextStatus },
      { where: { issue_no: issueNo }, transaction },
    );

    return {
      ok: true as const,
      issue: { ...issue, linkedEcrNo: ecr.ecrNo, status: nextStatus },
      ecr,
    };
  };
  return outerTransaction ? run(outerTransaction) : db.sequelize.transaction(run);
}
