import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  PRODUCT_SAP_CODE_REGEX,
  PROJECT_ID_REGEX,
  RMA_ROOT_CAUSE_CATEGORIES,
  RMA_SEVERITIES,
  RMA_STATUSES,
  type RmaConvertToIssueResult,
  type RmaFeedbackRecord,
  type RmaListFilter,
  type RmaListResponse,
  type RmaRootCauseCategory,
  type RmaSeverity,
  type RmaStatus,
} from '../../shared/doc-rma-pilot/index';
import { isPostgresDb } from '../sap-plm-service';
import {
  assertCasAffectedOne,
  assertDocRmaWriteAuthorized,
  assertNoContactPii,
  assertRecordStringsPiiFree,
  buildLockTxOpts,
  buildTxOpts,
  computeAdvisoryLockPair,
  DocRmaPilotError,
  isUniqueConstraintError,
  runInTransaction,
  sanitizePlainText,
  toIsoString,
  toPlain,
  type DocRmaPilotActor,
} from './errors';

export {
  getPilotYieldTrend,
  listPilotBatches,
  mapPilotBatchRow,
  upsertPilotBatch,
} from './pilot-batch-service';

const RmaUpsertSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  rma_code: z.string().trim().min(3).max(80).optional(),
  product_sap_code: z.string().trim().min(2, '请填写整机 SAP 料号').max(80),
  product_model: z.string().trim().min(2, '请填写产品型号').max(120),
  serial_no: z.string().trim().max(120).optional().default(''),
  batch_code: z.string().trim().max(80).optional().default(''),
  failure_symptom: z.string().trim().min(4, '请描述故障现象（至少 4 个字符）').max(4000),
  root_cause_category: z.enum(RMA_ROOT_CAUSE_CATEGORIES),
  severity: z.enum(RMA_SEVERITIES),
  status: z.enum(RMA_STATUSES).optional().default('open'),
  reported_at: z.string().trim().optional(),
  owner_name: z.string().trim().max(120).optional(),
  created_by_name: z.string().trim().max(120).optional(),
  expected_lock_version: z.coerce.number().int().positive().optional(),
});

const RmaConvertToIssueSchema = z.object({
  id: z.coerce.number().int().positive(),
  expected_lock_version: z.coerce.number().int().positive(),
  project_id: z.string().trim().max(80).optional(),
  owner_name: z.string().trim().max(120).optional(),
  root_cause_note: z.string().trim().max(2000).optional(),
});

const RmaLinkEcrSchema = z.object({
  id: z.coerce.number().int().positive(),
  ecr_id: z.coerce.number().int().positive(),
  expected_lock_version: z.coerce.number().int().positive(),
});

function getRmaModel(db: Database) {
  const col = db.getCollection('rd_rma_feedbacks');
  if (!col?.model) {
    throw new DocRmaPilotError('COLLECTION_MISSING', 500, 'rd_rma_feedbacks 数据表尚未注册');
  }
  return col.model;
}

function getIpdIssuesModel(db: Database) {
  const col = db.getCollection('rd_ipd_issues');
  if (!col?.model) {
    throw new DocRmaPilotError(
      'IPD_ISSUES_COLLECTION_MISSING',
      500,
      'rd_ipd_issues 统一研发问题表尚未注册，无法执行一键转研发问题',
    );
  }
  return col.model;
}

export function mapRmaRow(raw: Record<string, any>): RmaFeedbackRecord {
  return {
    id: Number(raw.id ?? 0),
    rma_code: String(raw.rma_code ?? ''),
    product_sap_code: String(raw.product_sap_code ?? ''),
    product_model: String(raw.product_model ?? ''),
    serial_no: String(raw.serial_no ?? ''),
    batch_code: String(raw.batch_code ?? ''),
    failure_symptom: String(raw.failure_symptom ?? ''),
    root_cause_category: (raw.root_cause_category || 'hardware') as RmaRootCauseCategory,
    severity: (raw.severity || 'major') as RmaSeverity,
    status: (raw.status || 'open') as RmaStatus,
    linked_issue_id:
      raw.linked_issue_id !== null && raw.linked_issue_id !== undefined
        ? Number(raw.linked_issue_id)
        : null,
    linked_ecr_id:
      raw.linked_ecr_id !== null && raw.linked_ecr_id !== undefined
        ? Number(raw.linked_ecr_id)
        : null,
    reported_at: toIsoString(raw.reported_at),
    owner_name: String(raw.owner_name ?? '质量工程师'),
    lock_version: Number(raw.lock_version ?? 1),
    created_by_name: String(raw.created_by_name ?? '质量工程师'),
    created_at: toIsoString(raw.created_at ?? raw.createdAt),
    updated_at: toIsoString(raw.updated_at ?? raw.updatedAt),
  };
}

function nextCodeSeq(existingCodes: string[], pattern: RegExp): number {
  let maxSeq = 0;
  for (const code of existingCodes) {
    const m = pattern.exec(code);
    if (m) {
      const n = Number.parseInt(m[1]!, 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return maxSeq + 1;
}

function mapRmaSeverityToIpdSeverity(sev: RmaSeverity): 'S0' | 'S1' | 'S2' {
  if (sev === 'safety' || sev === 'critical') return 'S0';
  if (sev === 'major') return 'S1';
  return 'S2';
}

function buildBoundedIssueTitle(rmaCode: string, productModel: string, symptom: string, maxLen = 240): string {
  const prefix = `[RMA回流] ${rmaCode} `;
  const full = `${prefix}${productModel}：${symptom}`;
  if (full.length <= maxLen) return full;
  return `${full.slice(0, Math.max(1, maxLen - 1))}…`;
}

export async function listRmaFeedbacks(
  db: Database,
  filter: RmaListFilter = {},
): Promise<RmaListResponse> {
  const model = getRmaModel(db);
  const all = (await model.findAll({ order: [['id', 'DESC']] })).map((r: any) =>
    mapRmaRow(toPlain(r)),
  );

  const q = (filter.q ?? '').trim().toLowerCase();
  const prodSap = (filter.product_sap_code ?? '').trim().toLowerCase();
  const prodModel = (filter.product_model ?? '').trim().toLowerCase();
  const batchCode = (filter.batch_code ?? '').trim().toLowerCase();
  const rootCause = (filter.root_cause_category ?? '').trim();
  const severity = (filter.severity ?? '').trim();
  const status = (filter.status ?? '').trim();

  const scoped = all.filter((item) => {
    if (prodSap && item.product_sap_code.toLowerCase() !== prodSap) return false;
    if (prodModel && !item.product_model.toLowerCase().includes(prodModel)) return false;
    if (batchCode && item.batch_code.toLowerCase() !== batchCode) return false;
    if (q) {
      const hit =
        item.rma_code.toLowerCase().includes(q) ||
        item.product_sap_code.toLowerCase().includes(q) ||
        item.product_model.toLowerCase().includes(q) ||
        item.serial_no.toLowerCase().includes(q) ||
        item.batch_code.toLowerCase().includes(q) ||
        item.failure_symptom.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  const countsByStatus = Object.fromEntries(RMA_STATUSES.map((s) => [s, 0])) as Record<RmaStatus, number>;
  const countsBySeverity = Object.fromEntries(RMA_SEVERITIES.map((s) => [s, 0])) as Record<RmaSeverity, number>;
  const countsByRootCause = Object.fromEntries(RMA_ROOT_CAUSE_CATEGORIES.map((c) => [c, 0])) as Record<RmaRootCauseCategory, number>;

  for (const item of scoped) {
    if (item.status in countsByStatus) countsByStatus[item.status] += 1;
    if (item.severity in countsBySeverity) countsBySeverity[item.severity] += 1;
    if (item.root_cause_category in countsByRootCause) countsByRootCause[item.root_cause_category] += 1;
  }

  const rows = scoped.filter((item) => {
    if (status && status !== 'ALL' && item.status !== status) return false;
    if (severity && severity !== 'ALL' && item.severity !== severity) return false;
    if (rootCause && rootCause !== 'ALL' && item.root_cause_category !== rootCause) return false;
    return true;
  });

  return { rows, total: rows.length, countsByStatus, countsBySeverity, countsByRootCause };
}

const RMA_WRITE_FIELD_LABELS: Record<string, string> = {
  rma_code: 'RMA 编号', product_sap_code: '整机 SAP 料号', product_model: '产品型号',
  serial_no: '机身序列号', batch_code: '批次号', failure_symptom: '故障现象描述',
  owner_name: '跟进责任角色', created_by_name: '提交人', reported_at: '上报时间',
};

const ISSUE_WRITE_FIELD_LABELS: Record<string, string> = {
  issue_code: '问题编号', project_id: '关联项目 ID', product_code: '整机 SAP 料号',
  title: '问题标题', repro_steps: '复现步骤', root_cause: '根因分析', owner_name: '整改责任角色',
};

export async function upsertRmaFeedback(
  db: Database,
  input: unknown,
  actor: DocRmaPilotActor,
  nowMs = Date.now(),
): Promise<RmaFeedbackRecord> {
  assertDocRmaWriteAuthorized(actor, '登记或维护客诉/RMA 回流');

  const parsed = RmaUpsertSchema.safeParse(input);
  if (!parsed.success) {
    throw new DocRmaPilotError('INVALID_RMA_FEEDBACK', 400, '客诉/RMA 回流参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const cleanSapCode = sanitizePlainText(data.product_sap_code);
  const cleanModel = sanitizePlainText(data.product_model);
  const cleanSerial = sanitizePlainText(data.serial_no);
  const cleanBatch = sanitizePlainText(data.batch_code);
  const cleanSymptom = sanitizePlainText(data.failure_symptom);
  const cleanOwner = sanitizePlainText(data.owner_name ?? '') || sanitizePlainText(actor.name);
  const cleanCreatedByInput = sanitizePlainText(data.created_by_name ?? '');
  const cleanActorName = sanitizePlainText(actor.name);
  const cleanRmaCodeInput = data.rma_code ? sanitizePlainText(data.rma_code).toUpperCase() : undefined;

  if (cleanModel.length < 2 || cleanSymptom.length < 4) {
    throw new DocRmaPilotError('INVALID_RMA_FEEDBACK', 400, '产品型号至少 2 字符且故障现象描述至少 4 字符');
  }

  // Check caller-supplied created_by_name (if any) before discarding it
  assertNoContactPii(data.created_by_name, '提交人');
  assertNoContactPii(cleanCreatedByInput, '提交人');

  const sharedWritePayload = {
    product_sap_code: cleanSapCode,
    product_model: cleanModel,
    serial_no: cleanSerial,
    batch_code: cleanBatch,
    failure_symptom: cleanSymptom,
    root_cause_category: data.root_cause_category,
    severity: data.severity,
    status: data.status,
    owner_name: cleanOwner,
  };
  assertRecordStringsPiiFree(
    { ...sharedWritePayload, rma_code: cleanRmaCodeInput, created_by_name: cleanActorName },
    RMA_WRITE_FIELD_LABELS,
  );
  if (!PRODUCT_SAP_CODE_REGEX.test(cleanSapCode)) {
    throw new DocRmaPilotError('INVALID_PRODUCT_SAP_CODE', 400, '整机 SAP 料号格式不合法（仅允许字母、数字、点、短横线或下划线）');
  }

  const model = getRmaModel(db);
  const nowIso = new Date(nowMs).toISOString();
  const year = nowIso.slice(0, 4);

  return runInTransaction(db, async (tx) => {
    if (data.id === undefined) {
      if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
        const [k1, k2] = computeAdvisoryLockPair('rd_rma_feedbacks_code', year);
        await db.sequelize.query('SELECT pg_advisory_xact_lock($1, $2)', {
          bind: [k1, k2],
          transaction: tx as any,
        });
      }

      const existingRows = (await model.findAll(buildTxOpts(tx))).map(toPlain);
      const rmaCode =
        cleanRmaCodeInput ||
        `RMA-${year}-${String(
          nextCodeSeq(
            existingRows.map((r: any) => String(r.rma_code ?? '')),
            /^RMA-\d{4}-(\d+)$/,
          ),
        ).padStart(4, '0')}`;

      if (existingRows.some((r: any) => String(r.rma_code).toUpperCase() === rmaCode)) {
        throw new DocRmaPilotError('DUPLICATE_RMA_CODE', 409, `RMA 编号已存在：${rmaCode}`, {
          rma_code: rmaCode,
        });
      }

      const createPayload = {
        rma_code: rmaCode,
        ...sharedWritePayload,
        linked_issue_id: null,
        linked_ecr_id: null,
        reported_at: data.reported_at || nowIso,
        lock_version: 1,
        created_by_name: cleanActorName,
        created_at: nowIso,
        updated_at: nowIso,
      };
      assertRecordStringsPiiFree(createPayload, RMA_WRITE_FIELD_LABELS);
      const created = await model.create(createPayload, buildTxOpts(tx));
      return mapRmaRow(toPlain(created));
    }

    const existingRow = await model.findOne({ where: { id: data.id }, ...buildLockTxOpts(tx) });
    if (!existingRow) {
      throw new DocRmaPilotError('RMA_NOT_FOUND', 404, `未找到客诉/RMA 记录 #${data.id}`);
    }
    const existing = toPlain(existingRow);
    const currentLock = Number(existing.lock_version ?? 1);
    if (data.expected_lock_version === undefined || data.expected_lock_version !== currentLock) {
      throw new DocRmaPilotError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `RMA 记录 ${existing.rma_code} 已被并发修改，请刷新后重试`,
        { id: data.id, currentLockVersion: currentLock, expectedLockVersion: data.expected_lock_version },
      );
    }

    const updatePayload = {
      ...sharedWritePayload,
      lock_version: currentLock + 1,
      updated_at: nowIso,
    };
    assertRecordStringsPiiFree(updatePayload, RMA_WRITE_FIELD_LABELS);
    const updateRes = await model.update(updatePayload, {
      where: { id: data.id, lock_version: currentLock },
      ...buildTxOpts(tx),
    });
    assertCasAffectedOne(updateRes, `RMA 记录 ${existing.rma_code}`, currentLock);

    const refreshed = await model.findOne({ where: { id: data.id }, ...buildTxOpts(tx) });
    return mapRmaRow(toPlain(refreshed));
  });
}

/**
 * Atomically converts an RMA feedback entry into a unified R&D issue (`rd_ipd_issues`)
 * with `FOR UPDATE` + CAS `lock_version` to guarantee idempotency and prevent duplicate issues.
 */
export async function convertRmaToIssue(
  db: Database,
  input: unknown,
  actor: DocRmaPilotActor,
  nowMs = Date.now(),
): Promise<RmaConvertToIssueResult> {
  assertDocRmaWriteAuthorized(actor, 'RMA 一键转研发问题');

  const parsed = RmaConvertToIssueSchema.safeParse(input);
  if (!parsed.success) {
    throw new DocRmaPilotError('INVALID_RMA_CONVERT_PARAMS', 400, 'RMA 转研发问题参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const data = parsed.data;
  const cleanNote = sanitizePlainText(data.root_cause_note ?? '');
  const cleanOwnerOverride = sanitizePlainText(data.owner_name ?? '');
  const rawProjectId = (data.project_id ?? '').trim();
  assertNoContactPii(rawProjectId, '关联项目 ID');
  assertNoContactPii(cleanNote, '根因补充说明');
  assertNoContactPii(cleanOwnerOverride, '整改责任角色');
  if (rawProjectId && !PROJECT_ID_REGEX.test(rawProjectId)) {
    throw new DocRmaPilotError('INVALID_PROJECT_ID', 400, '关联项目 ID 格式不合法（仅允许字母、数字、短横线或下划线）');
  }

  const rmaModel = getRmaModel(db);
  const issueModel = getIpdIssuesModel(db);
  const nowIso = new Date(nowMs).toISOString();
  const year = nowIso.slice(0, 4);
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await runInTransaction(db, async (tx) => {
        const rmaRow = await rmaModel.findOne({ where: { id: data.id }, ...buildLockTxOpts(tx) });
        if (!rmaRow) {
          throw new DocRmaPilotError('RMA_NOT_FOUND', 404, `未找到客诉/RMA 记录 #${data.id}`);
        }
        const rma = mapRmaRow(toPlain(rmaRow));
        if (rma.linked_issue_id !== null) {
          throw new DocRmaPilotError(
            'RMA_ALREADY_CONVERTED',
            409,
            `RMA 记录 ${rma.rma_code} 已转化为研发问题 #${rma.linked_issue_id}，禁止重复转化`,
            { rma_id: rma.id, linked_issue_id: rma.linked_issue_id },
          );
        }
        if (rma.lock_version !== data.expected_lock_version) {
          throw new DocRmaPilotError(
            'OPTIMISTIC_LOCK_CONFLICT',
            409,
            `RMA 记录 ${rma.rma_code} 已被其他工程师并发修改，请刷新后重试`,
            { id: rma.id, currentLockVersion: rma.lock_version, expectedLockVersion: data.expected_lock_version },
          );
        }

        const safeRmaCode = sanitizePlainText(rma.rma_code);
        const safeProductSap = sanitizePlainText(rma.product_sap_code);
        const safeProductModel = sanitizePlainText(rma.product_model);
        const safeSerial = sanitizePlainText(rma.serial_no);
        const safeBatch = sanitizePlainText(rma.batch_code);
        const safeSymptom = sanitizePlainText(rma.failure_symptom);
        const safeRmaOwner = sanitizePlainText(rma.owner_name);

        if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
          const [k1, k2] = computeAdvisoryLockPair('rd_ipd_issues_code', year);
          await db.sequelize.query('SELECT pg_advisory_xact_lock($1, $2)', {
            bind: [k1, k2],
            transaction: tx as any,
          });
        }

        const existingIssues = (await issueModel.findAll(buildTxOpts(tx))).map(toPlain);
        const nextSeq = nextCodeSeq(
          existingIssues.map((r: any) => String(r.issue_code ?? '')),
          /^ISS-\d{4}-(\d+)$/,
        );
        const issueCode = `ISS-${year}-${String(nextSeq).padStart(3, '0')}`;
        const mappedSeverity = mapRmaSeverityToIpdSeverity(rma.severity);
        const projectId = rawProjectId || 'RMA-QUALITY-LOOP';
        const issueTitle = buildBoundedIssueTitle(safeRmaCode, safeProductModel, safeSymptom, 240);
        const reproSteps = [
          `来源 RMA：${safeRmaCode}`,
          `产品型号：${safeProductModel}（SAP ${safeProductSap}）`,
          safeSerial ? `机身 SN：${safeSerial}` : null,
          safeBatch ? `试制/生产批次：${safeBatch}` : null,
          `故障现象：${safeSymptom}`,
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, 4000);
        const rootCauseText = [
          `初步根因分类：${rma.root_cause_category}`,
          cleanNote ? `补充分析：${cleanNote}` : null,
        ]
          .filter(Boolean)
          .join(' | ')
          .slice(0, 4000);
        const resolvedOwner = (cleanOwnerOverride || safeRmaOwner || sanitizePlainText(actor.name)).slice(0, 80);

        const issuePayload = {
          issue_code: issueCode,
          source_type: 'customer_complaint',
          owner_user_id: actor.userId,
          severity: mappedSeverity,
          project_id: projectId,
          product_code: safeProductSap.slice(0, 80),
          title: issueTitle,
          repro_steps: reproSteps,
          root_cause: rootCauseText,
          status: 'open',
          owner_name: resolvedOwner,
          linked_ecr_no: null,
          lock_version: 1,
        };
        // Final Zero-PII validation on the exact persisted issue payload + legacy copied fields
        assertNoContactPii(rma.rma_code, 'RMA 编号');
        assertNoContactPii(safeRmaCode, 'RMA 编号');
        assertNoContactPii(rma.owner_name, '跟进责任角色');
        assertRecordStringsPiiFree(issuePayload, ISSUE_WRITE_FIELD_LABELS);

        const createdIssueRow = await issueModel.create(issuePayload, buildTxOpts(tx));

        const createdIssue = toPlain(createdIssueRow);
        const createdIssueId = Number(createdIssue.id);
        const nextStatus: RmaStatus =
          rma.status === 'open' || rma.status === 'analyzing' ? 'action_assigned' : rma.status;

        const updateRes = await rmaModel.update(
          {
            linked_issue_id: createdIssueId,
            status: nextStatus,
            lock_version: rma.lock_version + 1,
            updated_at: nowIso,
          },
          { where: { id: rma.id, lock_version: rma.lock_version, linked_issue_id: null }, ...buildTxOpts(tx) },
        );
        assertCasAffectedOne(updateRes, `RMA 记录 ${rma.rma_code}`, rma.lock_version);

        const updatedRmaRow = await rmaModel.findOne({ where: { id: rma.id }, ...buildTxOpts(tx) });
        return {
          rma: mapRmaRow(toPlain(updatedRmaRow)),
          issue: {
            id: createdIssueId,
            issue_code: String(createdIssue.issue_code ?? issueCode),
            source_type: 'customer_complaint',
            severity: mappedSeverity,
            status: String(createdIssue.status ?? 'open'),
            title: String(createdIssue.title ?? issueTitle),
            project_id: projectId,
            product_code: rma.product_sap_code,
          },
        };
      });
    } catch (err) {
      if (isUniqueConstraintError(err) && attempt < maxAttempts) {
        continue;
      }
      if (isUniqueConstraintError(err)) {
        throw new DocRmaPilotError('DUPLICATE_ISSUE_CODE', 409, '研发问题编号并发冲突，请重试');
      }
      throw err;
    }
  }
  throw new DocRmaPilotError('DUPLICATE_ISSUE_CODE', 409, '研发问题编号并发冲突，请重试');
}

export async function linkRmaToEcr(
  db: Database,
  input: unknown,
  actor: DocRmaPilotActor,
): Promise<RmaFeedbackRecord> {
  assertDocRmaWriteAuthorized(actor, 'RMA 关联工程变更申请 (ECR)');

  const parsed = RmaLinkEcrSchema.safeParse(input);
  if (!parsed.success) {
    throw new DocRmaPilotError('INVALID_RMA_LINK_ECR_PARAMS', 400, '关联 ECR 参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const data = parsed.data;
  const rmaModel = getRmaModel(db);
  const ecrCol = db.getCollection('rd_plm_ecrs');
  if (!ecrCol?.model) {
    throw new DocRmaPilotError('ECR_COLLECTION_MISSING', 500, 'rd_plm_ecrs 变更申请表尚未注册，拒绝执行关联');
  }

  return runInTransaction(db, async (tx) => {
    const rmaRow = await rmaModel.findOne({ where: { id: data.id }, ...buildLockTxOpts(tx) });
    if (!rmaRow) {
      throw new DocRmaPilotError('RMA_NOT_FOUND', 404, `未找到客诉/RMA 记录 #${data.id}`);
    }
    const rma = mapRmaRow(toPlain(rmaRow));
    if (rma.linked_ecr_id !== null && rma.linked_ecr_id !== data.ecr_id) {
      throw new DocRmaPilotError(
        'RMA_ECR_ALREADY_LINKED',
        409,
        `RMA 记录 ${rma.rma_code} 已关联工程变更申请 ECR #${rma.linked_ecr_id}`,
        { rma_id: rma.id, linked_ecr_id: rma.linked_ecr_id },
      );
    }
    if (rma.lock_version !== data.expected_lock_version) {
      throw new DocRmaPilotError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `RMA 记录 ${rma.rma_code} 已被其他工程师并发修改，请刷新后重试`,
      );
    }

    const ecrRow = await ecrCol.model.findOne({ where: { id: data.ecr_id }, ...buildTxOpts(tx) });
    if (!ecrRow) {
      throw new DocRmaPilotError('ECR_NOT_FOUND', 404, `未找到工程变更申请 ECR #${data.ecr_id}`);
    }

    const nextStatus: RmaStatus =
      rma.status === 'open' || rma.status === 'analyzing' ? 'action_assigned' : rma.status;
    const updateRes = await rmaModel.update(
      {
        linked_ecr_id: data.ecr_id,
        status: nextStatus,
        lock_version: rma.lock_version + 1,
        updated_at: new Date().toISOString(),
      },
      { where: { id: rma.id, lock_version: rma.lock_version }, ...buildTxOpts(tx) },
    );
    assertCasAffectedOne(updateRes, `RMA 记录 ${rma.rma_code}`, rma.lock_version);

    const refreshed = await modelFindById(rmaModel, rma.id, tx);
    return mapRmaRow(toPlain(refreshed));
  });
}

async function modelFindById(model: any, id: number, tx: unknown) {
  return model.findOne({ where: { id }, ...buildTxOpts(tx) });
}
