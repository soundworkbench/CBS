import { certMatchesQuery } from '../../shared/plm/certReports';
import type { Database } from '@nocobase/database';
import type {
  PlmAvlQualApproveResponse,
  PlmAvlSupplier,
  PlmCertStatus,
  PlmCertType,
  PlmCertsListResponse,
  PlmComplianceCert,
  PlmPart,
  PlmRequirementRecord,
  PlmRequirementRecordType,
  PlmRequirementTestResult,
  PlmRequirementsListResponse,
  PlmRevisionEntry,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import { assertAvlApprovalAllowed, lockAvlGuardEvidence } from '../part-selector/avl-guard';
import { avlKey, findExistingAvlCandidate, isActiveAvlCandidate, lockRequirements } from '../part-selector/workflow-dedup';
import {
  enforceSeparationOfDuties,
  mapCadRow,
  mapPartRow,
  parseJsonArray,
  PlmServiceError,
  toIso,
  toPlain,
} from './common';
import {
  AvlQualApproveSchema,
  CertCreateSchema,
  CertUpdateSchema,
  nextSequenceNumber,
  RequirementCreateSchema,
  RequirementUpdateSchema,
} from './p2p3-common';

// ==================== P3-B: Compliance Certs + 90-Day Expiry Alert ====================

export function computeCertExpiryState(
  expiresAtIso: string,
  nowMs = Date.now(),
): { status: PlmCertStatus; daysRemaining: number } {
  const expMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expMs)) {
    return { status: 'valid', daysRemaining: 365 };
  }
  const daysRemaining = Math.ceil((expMs - nowMs) / (24 * 60 * 60 * 1000));
  if (daysRemaining < 0) return { status: 'expired', daysRemaining };
  if (daysRemaining <= 90) return { status: 'expiring_soon', daysRemaining };
  return { status: 'valid', daysRemaining };
}

// Inbound dates are calendar days. Compare with the host's business day (UTC+8).
export function reportExpiry(value: string | Date | null | undefined, nowMs: number) {
  if (!value) return { status: 'valid' as const, daysRemaining: null };
  const today = new Date(nowMs + 8 * 3600_000).toISOString().slice(0, 10);
  return computeCertExpiryState(toIso(value).slice(0, 10), Date.parse(today));
}

function mapCertRow(raw: Record<string, any>, nowMs = Date.now()): PlmComplianceCert {
  const issuedAt = raw.issued_at ? toIso(raw.issued_at) : '';
  const expiresAt = raw.expires_at ? toIso(raw.expires_at) : '';
  const { status, daysRemaining } = raw.source_system || !expiresAt
    ? reportExpiry(expiresAt, nowMs) : computeCertExpiryState(expiresAt, nowMs);
  return {
    id: Number(raw.id ?? 0),
    certNo: String(raw.external_cert_no ?? raw.cert_no ?? ''),
    certType: (raw.cert_type || 'CE') as PlmCertType,
    material: String(raw.material ?? ''),
    sourceSystem: raw.source_system ?? undefined,
    syncedAt: raw.synced_at ? toIso(raw.synced_at) : undefined,
    reportName: raw.report_name ?? undefined,
    reportSubtype: raw.report_subtype ?? undefined,
    objectCategory: raw.object_category ?? undefined,
    supplierOrClient: raw.supplier_or_client ?? undefined,
    sourceChannel: raw.source_channel ?? undefined,
    externalUrl: raw.external_url ?? undefined,
    attachments: parseJsonArray(raw.attachments_json),
    productName: String(raw.product_name ?? ''),
    authority: String(raw.authority ?? ''),
    issuedAt,
    expiresAt,
    safetyCritical: Boolean(raw.safety_critical),
    status,
    daysRemaining,
    fileId: raw.file_id ? String(raw.file_id) : null,
    note: String(raw.note ?? ''),
  };
}

export async function listComplianceCerts(
  db: Database,
  filter: {
    certType?: string;
    status?: string;
    material?: string;
    safetyCritical?: boolean;
    q?: string;
  } = {},
  nowMs = Date.now(),
): Promise<PlmCertsListResponse> {
  const certType = (filter.certType ?? '').trim();
  const status = (filter.status ?? '').trim();
  const material = (filter.material ?? '').trim().toLowerCase();
  const q = (filter.q ?? '').trim().toLowerCase();

  const col = db.getCollection('rd_plm_compliance_certs');
  const rows = col ? await col.model.findAll({ order: [['expires_at', 'ASC']] }) : [];
  const items = rows
    .map((r) => mapCertRow(toPlain(r), nowMs))
    .filter((c) => {
      if (certType && certType !== 'ALL' && c.certType !== certType) return false;
      if (status && status !== 'ALL' && c.status !== status) return false;
      if (material && c.material.toLowerCase() !== material) return false;
      if (typeof filter.safetyCritical === 'boolean' && c.safetyCritical !== filter.safetyCritical) {
        return false;
      }
      if (q && !certMatchesQuery(c, q)) return false;
      return true;
    });

  return {
    total: items.length,
    validCount: items.filter((c) => c.status === 'valid').length,
    expiringSoonCount: items.filter((c) => c.status === 'expiring_soon').length,
    expiredCount: items.filter((c) => c.status === 'expired').length,
    items,
  };
}

export async function createComplianceCert(
  db: Database,
  input: unknown,
  nowMs = Date.now(),
): Promise<PlmComplianceCert> {
  const parsed = CertCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_CERT_INPUT', 400, '合规认证字段校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = db.getCollection('rd_plm_compliance_certs')!.model;
  const existing = (await model.findAll()).map(toPlain);
  const year = new Date(nowMs).toISOString().slice(0, 4);
  const seq = nextSequenceNumber(
    existing.map((r) => String(r.cert_no ?? '')),
    /^CERT-\d{4}-(\d+)$/,
  );
  const certNo = data.certNo?.trim() || `CERT-${year}-${String(seq).padStart(3, '0')}`;
  const { status } = computeCertExpiryState(data.expiresAt, nowMs);

  const created = await model.create({
    cert_no: certNo,
    cert_type: data.certType,
    material: data.material,
    product_name: data.productName,
    authority: data.authority,
    issued_at: new Date(data.issuedAt),
    expires_at: new Date(data.expiresAt),
    safety_critical: Boolean(data.safetyCritical),
    status,
    file_id: data.fileId ?? null,
    note: data.note?.trim() || '',
  });

  return mapCertRow(toPlain(created), nowMs);
}

export async function updateComplianceCert(
  db: Database,
  input: unknown,
  nowMs = Date.now(),
): Promise<PlmComplianceCert> {
  const parsed = CertUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_CERT_UPDATE', 400, '更新认证证书参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = db.getCollection('rd_plm_compliance_certs')!.model;
  const row = await model.findOne({ where: { cert_no: data.certNo } });
  if (!row) {
    throw new PlmServiceError('CERT_NOT_FOUND', 404, `未找到合规认证证书：${data.certNo}`);
  }
  const plain = toPlain(row);
  if (plain.source_system) throw new PlmServiceError('READ_ONLY_REPORT', 409, '外部报告仅可通过同步更新');
  const nextExpires = data.expiresAt ? new Date(data.expiresAt) : plain.expires_at;
  const { status } = computeCertExpiryState(toIso(nextExpires), nowMs);

  const updates = {
    cert_type: data.certType ?? plain.cert_type,
    product_name: data.productName ?? plain.product_name,
    authority: data.authority ?? plain.authority,
    issued_at: data.issuedAt ? new Date(data.issuedAt) : plain.issued_at,
    expires_at: nextExpires,
    safety_critical:
      typeof data.safetyCritical === 'boolean' ? data.safetyCritical : plain.safety_critical,
    status,
    file_id: data.fileId !== undefined ? data.fileId : plain.file_id,
    note: data.note ?? plain.note,
  };

  await model.update(updates, { where: { cert_no: data.certNo } });
  return mapCertRow({ ...plain, ...updates }, nowMs);
}

// ==================== P3-C: Requirements Traceability Matrix (RTM) & 2nd-Source AVL Qualification ====================

function mapRequirementRow(raw: Record<string, any>): PlmRequirementRecord {
  return {
    id: Number(raw.id ?? 0),
    reqNo: String(raw.req_no),
    recordType: (raw.record_type || 'rtm') as PlmRequirementRecordType,
    productId: String(raw.product_id ?? ''),
    material: String(raw.material ?? ''),
    title: String(raw.title),
    category: String(raw.category ?? ''),
    specTarget: String(raw.spec_target ?? ''),
    designRef: String(raw.design_ref ?? ''),
    testCaseRef: String(raw.test_case_ref ?? ''),
    testResult: (raw.test_result || 'pending') as PlmRequirementTestResult,
    supplierName: String(raw.supplier_name ?? ''),
    mpn: String(raw.mpn ?? ''),
    status: String(raw.status ?? 'in_progress'),
    ownerName: String(raw.owner_name ?? ''),
    createdByUserId: raw.created_by_user_id ? String(raw.created_by_user_id) : null,
    note: String(raw.note ?? ''),
    updatedAt: toIso(raw.updated_at ?? raw.updatedAt ?? new Date()),
  };
}

export async function listRequirements(
  db: Database,
  filter: {
    recordType?: string;
    productId?: string;
    material?: string;
    status?: string;
    testResult?: string;
    q?: string;
  } = {},
): Promise<PlmRequirementsListResponse> {
  const recordType = (filter.recordType ?? '').trim();
  const productId = (filter.productId ?? '').trim().toLowerCase();
  const material = (filter.material ?? '').trim().toLowerCase();
  const status = (filter.status ?? '').trim();
  const testResult = (filter.testResult ?? '').trim();
  const q = (filter.q ?? '').trim().toLowerCase();

  const col = db.getCollection('rd_plm_requirements');
  const rows = col ? await col.model.findAll({ order: [['id', 'DESC']] }) : [];
  const items = rows
    .map((r) => mapRequirementRow(toPlain(r)))
    .filter((rec) => {
      if (recordType && recordType !== 'ALL' && rec.recordType !== recordType) return false;
      if (productId && rec.productId.toLowerCase() !== productId) return false;
      if (material && rec.material.toLowerCase() !== material) return false;
      if (status && status !== 'ALL' && rec.status !== status) return false;
      if (testResult && testResult !== 'ALL' && rec.testResult !== testResult) return false;
      if (q) {
        const hit =
          rec.reqNo.toLowerCase().includes(q) ||
          rec.title.toLowerCase().includes(q) ||
          rec.material.toLowerCase().includes(q) ||
          rec.specTarget.toLowerCase().includes(q) ||
          rec.supplierName.toLowerCase().includes(q) ||
          rec.mpn.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

  const passCount = items.filter((i) => i.testResult === 'pass').length;
  const failCount = items.filter((i) => i.testResult === 'fail').length;
  const pendingCount = items.filter((i) => i.testResult === 'pending').length;
  const passRate = items.length > 0 ? Math.round((passCount / items.length) * 100) : 0;

  return {
    total: items.length,
    passCount,
    failCount,
    pendingCount,
    passRate,
    items,
  };
}

export async function createRequirement(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmRequirementRecord> {
  const parsed = RequirementCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_REQUIREMENT_INPUT', 400, '需求/二供记录参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const initialStatus = data.status?.trim() || 'in_progress';
  if (
    data.recordType === 'avl_qual' &&
    (initialStatus.toLowerCase() === 'approved' || initialStatus.toLowerCase() === 'rejected')
  ) {
    throw new PlmServiceError(
      'AVL_USE_APPROVE_ACTION',
      409,
      '二供 AVL 验证记录不可直接创建为 approved/rejected，必须经由批准入库审批流',
    );
  }
  return db.sequelize.transaction(async (transaction) => {
    await lockRequirements(db, transaction);
    if (data.recordType === 'avl_qual' && isActiveAvlCandidate(initialStatus)) {
      const prior = await findExistingAvlCandidate(db, {
        material: data.material, supplier: data.supplierName, mpn: data.mpn,
      }, transaction);
      if (prior) throw new PlmServiceError('DUPLICATE_AVL_CANDIDATE', 409, '已有相同的二供核验记录', { reqNo: prior });
    }
    const model = db.getCollection('rd_plm_requirements')!.model;
    const existing = (await model.findAll({ transaction })).map(toPlain);
    const prefix = data.recordType === 'avl_qual' ? 'AVLQ' : 'RTM';
    const seq = nextSequenceNumber(
      existing.map((r) => String(r.req_no ?? '')),
      new RegExp(`^${prefix}-(\\d+)$`),
    );
    const reqNo = data.reqNo?.trim() || `${prefix}-${String(seq).padStart(3, '0')}`;

    const created = await model.create({
      req_no: reqNo,
      record_type: data.recordType,
      product_id: data.productId?.trim() || '',
      material: data.material?.trim() || '',
      title: data.title,
      category: data.category?.trim() || (data.recordType === 'avl_qual' ? '二供认证' : '系统需求'),
      spec_target: data.specTarget?.trim() || '',
      design_ref: data.designRef?.trim() || '',
      test_case_ref: data.testCaseRef?.trim() || '',
      test_result: data.testResult ?? 'pending',
      supplier_name: data.supplierName?.trim() || '',
      mpn: data.mpn?.trim() || '',
      status: initialStatus,
      owner_name: data.ownerName?.trim() || actor.name,
      created_by_user_id: actor.userId,
      note: data.note?.trim() || '',
      updated_at: new Date(nowMs),
    }, { transaction });

    return mapRequirementRow(toPlain(created));
  });
}

export async function updateRequirement(
  db: Database,
  input: unknown,
  nowMs = Date.now(),
): Promise<PlmRequirementRecord> {
  const parsed = RequirementUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_REQUIREMENT_UPDATE', 400, '更新需求/二供记录参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  return db.sequelize.transaction(async (transaction) => {
    await lockRequirements(db, transaction);
    const model = db.getCollection('rd_plm_requirements')!.model;
    const row = await model.findOne({ where: { req_no: data.reqNo }, transaction });
    if (!row) {
      throw new PlmServiceError('REQUIREMENT_NOT_FOUND', 404, `未找到记录：${data.reqNo}`);
    }
    const plain = toPlain(row);
    if (
      plain.record_type === 'avl_qual' &&
      data.status !== undefined &&
      (data.status.trim().toLowerCase() === 'approved' ||
        data.status.trim().toLowerCase() === 'rejected')
    ) {
      throw new PlmServiceError(
        'AVL_USE_APPROVE_ACTION',
        409,
        `二供 AVL 验证记录 ${data.reqNo} 不可通过普通更新设置为 ${data.status}，必须经由 plmAvlQualApprove 受控审批流`,
      );
    }
    const updates = {
      title: data.title ?? plain.title,
      category: data.category ?? plain.category,
      spec_target: data.specTarget ?? plain.spec_target,
      design_ref: data.designRef ?? plain.design_ref,
      test_case_ref: data.testCaseRef ?? plain.test_case_ref,
      test_result: data.testResult ?? plain.test_result,
      supplier_name: data.supplierName ?? plain.supplier_name,
      mpn: data.mpn ?? plain.mpn,
      status: data.status ?? plain.status,
      owner_name: data.ownerName ?? plain.owner_name,
      note: data.note ?? plain.note,
      updated_at: new Date(nowMs),
    };

    const before = avlKey({ material: plain.material, supplier: plain.supplier_name, mpn: plain.mpn });
    const after = avlKey({ material: plain.material, supplier: updates.supplier_name, mpn: updates.mpn });
    if (plain.record_type === 'avl_qual' && isActiveAvlCandidate(updates.status)
      && (before.supplier !== after.supplier || before.mpn !== after.mpn || !isActiveAvlCandidate(plain.status))) {
      const prior = await findExistingAvlCandidate(db, after, transaction, data.reqNo);
      if (prior) throw new PlmServiceError('DUPLICATE_AVL_CANDIDATE', 409, '已有相同的二供核验记录', { reqNo: prior });
    }
    await model.update(updates, { where: { req_no: data.reqNo }, transaction });
    return mapRequirementRow({ ...plain, ...updates });
  });
}

export async function approveAvlQualification(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmAvlQualApproveResponse> {
  const parsed = AvlQualApproveSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_AVL_QUAL_APPROVE', 400, '批准二供入库 AVL 参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const { reqNo, role, note, ecnNo, overrideReason } = parsed.data;
  const today = new Date(nowMs).toISOString().slice(0, 10);

  return db.sequelize.transaction(async (transaction: any) => {
    await lockRequirements(db, transaction);
    const reqModel = db.getCollection('rd_plm_requirements')!.model;
    const partModel = db.getCollection('rd_plm_parts')!.model;
    const cadModel = db.getCollection('rd_plm_cad_files')!.model;

    const reqRow = await reqModel.findOne({
      where: { req_no: reqNo },
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    });
    if (!reqRow) {
      throw new PlmServiceError('REQUIREMENT_NOT_FOUND', 404, `未找到二供认证记录：${reqNo}`);
    }
    const plain = toPlain(reqRow);
    if (plain.record_type !== 'avl_qual') {
      throw new PlmServiceError(
        'INVALID_RECORD_TYPE',
        400,
        `记录 ${reqNo} 类型为 ${plain.record_type}，仅二供 AVL 验证（avl_qual）可执行批准入库`,
      );
    }

    // P1-3a: Reject re-approving already decided records
    const currentStatus = String(plain.status ?? '').trim();
    if (currentStatus === 'approved' || currentStatus === 'rejected') {
      throw new PlmServiceError(
        'AVL_ALREADY_DECIDED',
        409,
        `二供验证记录 ${reqNo} 已完成审批决定（${currentStatus}），不可重复批准入库`,
      );
    }

    // P1-3b: Strictly require test_result === 'pass' — NEVER overwrite 'fail'/'pending'!
    const currentTestResult = String(plain.test_result ?? 'pending').trim();
    if (currentTestResult !== 'pass') {
      throw new PlmServiceError(
        'AVL_TEST_NOT_PASSED',
        422,
        `二供验证记录 ${reqNo} 当前测试结果为「${currentTestResult}」，必须测试通过（pass）后才可批准入库 AVL`,
        { reqNo, testResult: currentTestResult },
      );
    }

    // P1-3c: Enforce SoD strictly against immutable created_by_user_id (owner_name fallback ONLY for legacy rows with null created_by_user_id)
    const sod = enforceSeparationOfDuties({
      initiatorUserId: plain.created_by_user_id ? String(plain.created_by_user_id) : null,
      initiatorName: plain.owner_name ? String(plain.owner_name) : null,
      matchNameWhenNoUserId: true,
      actor,
      overrideReason,
      entityLabel: `二供 AVL 入库 ${reqNo}`,
    });

    const supplierName = String(plain.supplier_name ?? '').trim();
    const mpn = String(plain.mpn ?? '').trim();
    const material = String(plain.material ?? '').trim();
    if (!supplierName || !material) {
      throw new PlmServiceError(
        'INCOMPLETE_AVL_QUAL',
        400,
        `二供记录 ${reqNo} 缺少供应商名称或关联 SAP 料号`,
      );
    }

    await lockAvlGuardEvidence(db, transaction, true);
    let updatedPart: PlmPart | null = null;
    const partRow = await partModel.findOne({
      where: { sap_code: material },
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    });

    // P1-3d: If target part is 已发布, require an active ECN covering this material BEFORE any mutation!
    let verifiedEcnNo: string | undefined;
    if (partRow) {
      const partPlain = toPlain(partRow);
      verifiedEcnNo = await assertAvlApprovalAllowed(db, material, partPlain.lifecycle, ecnNo, transaction);

      const avl = parseJsonArray<PlmAvlSupplier>(partPlain.avl_json);
      const newEntry: PlmAvlSupplier = {
        vendor: supplierName,
        role: role ?? '备',
        mpn: mpn || undefined,
        status: 'approved',
        note: note?.trim() || `由二供验证 ${reqNo} 批准入库`,
      };
      const key = avlKey({ material, supplier: supplierName, mpn });
      const existingIdx = avl.findIndex((entry) => {
        const existing = avlKey({ material, supplier: entry.vendor, mpn: entry.mpn });
        return existing.supplier === key.supplier && existing.mpn === key.mpn;
      });
      if (existingIdx >= 0) {
        avl[existingIdx] = { ...avl[existingIdx], ...newEntry };
      } else {
        avl.push(newEntry);
      }

      const history = parseJsonArray<PlmRevisionEntry>(partPlain.history_json);
      history.push({
        rev: String(partPlain.rev ?? 'A.1'),
        date: today,
        summary: `二供验证 ${reqNo} 批准入库 AVL：${supplierName}${mpn ? ` (${mpn})` : ''}`,
        actor: actor.name,
        ...(verifiedEcnNo ? { ecnId: verifiedEcnNo } : {}),
      });

      await partModel.update(
        { avl_json: avl, history_json: history },
        { where: { sap_code: material }, transaction },
      );

      const cadRows = await cadModel.findAll({ where: { sap_code: material }, transaction });
      updatedPart = mapPartRow(
        { ...partPlain, avl_json: avl, history_json: history },
        cadRows.map((c) => mapCadRow(toPlain(c))),
      );
    }

    const updatedNote = [
      String(plain.note ?? '').trim(),
      note?.trim()
        ? `[${actor.name} 批准入库] ${note.trim()}`
        : `[${actor.name}] 已批准写入优选供应商清单 AVL`,
      verifiedEcnNo ? `关联 ${verifiedEcnNo}` : '',
      sod.auditNote ?? '',
    ]
      .filter(Boolean)
      .join(' · ');

    await reqModel.update(
      {
        status: 'approved',
        note: updatedNote,
        updated_at: new Date(nowMs),
      },
      { where: { req_no: reqNo }, transaction },
    );

    const updatedRecord = mapRequirementRow({
      ...plain,
      status: 'approved',
      test_result: currentTestResult,
      note: updatedNote,
      updated_at: new Date(nowMs),
    });

    return { ok: true as const, record: updatedRecord, updatedPart };
  });
}
