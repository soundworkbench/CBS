import type { Database } from '@nocobase/database';
import {
  assertOverallResultConsistent,
  getLabTestTemplatePreset,
  LAB_OVERALL_RESULTS,
  LAB_TEST_DOMAINS,
  LabTestMetricCreateSchema,
  LabTestMetricDeleteSchema,
  LabTestMetricUpdateSchema,
  listLabTestTemplatePresets,
  type LabMetricItem,
  type LabMetricTemplatePreset,
  type LabOverallResult,
  type LabTestDomain,
  type LabTestMetricListFilter,
  type LabTestMetricListResponse,
  type LabTestMetricRecord,
} from '../../shared/dfmea-lab/index';
import { coerceControlledRole, toNullableSafeInt } from './dfmea-mapper';
import {
  assertCasAffectedOne,
  assertDfmeaDeleteAuthorized,
  assertDfmeaReadAuthorized,
  assertDfmeaWriteAuthorized,
  assertVaultFileExists,
  buildLockTxOpts,
  buildTxOpts,
  deriveCanonicalRoleLabel,
  DfmeaLabError,
  isUniqueConstraintError,
  nextSeqNumber,
  parseSafeBigIntId,
  resolveAndVerifyProject,
  runInTransaction,
  toIsoString,
  toPlain,
  type DfmeaLabActor,
} from './errors';

export { compareLabMetricsAcrossRevs } from './lab-metrics-compare';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

const DOMAIN_CODE_PREFIX: Record<LabTestDomain, string> = {
  acoustic: 'ACO',
  emc: 'EMC',
  ex_proof: 'EX',
  ip_ingress: 'IP',
  reliability_env: 'ENV',
};

function getLabMetricsModel(db: Database) {
  const col = db.getCollection('rd_plm_lab_test_metrics');
  if (!col?.model) {
    throw new DfmeaLabError(
      'LAB_METRICS_COLLECTION_MISSING',
      500,
      'rd_plm_lab_test_metrics 数据表尚未注册',
    );
  }
  return col.model;
}

function parseMetricsJson(raw: unknown): LabMetricItem[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is Record<string, any> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      key: String(item.key ?? ''),
      label: String(item.label ?? ''),
      targetSpec: String(item.targetSpec ?? ''),
      measuredValue: String(item.measuredValue ?? ''),
      unit: String(item.unit ?? ''),
      margin: String(item.margin ?? ''),
      passed: Boolean(item.passed),
    }));
}

export function mapLabMetricRow(raw: Record<string, any>): LabTestMetricRecord {
  const createdByName = coerceControlledRole(raw.created_by_name, '测试负责人');
  return {
    id: toNullableSafeInt(raw.id) ?? 0,
    report_code: String(raw.report_code ?? ''),
    product_sap_code: String(raw.product_sap_code ?? ''),
    project_id: toNullableSafeInt(raw.project_id),
    test_domain: (raw.test_domain || 'acoustic') as LabTestDomain,
    test_standard: String(raw.test_standard ?? ''),
    hw_rev: String(raw.hw_rev ?? ''),
    fw_version: String(raw.fw_version ?? ''),
    metrics_json: parseMetricsJson(raw.metrics_json),
    overall_result: (raw.overall_result || 'fail') as LabOverallResult,
    vault_file_id: toNullableSafeInt(raw.vault_file_id),
    tested_at: toIsoString(raw.tested_at),
    lab_name: String(raw.lab_name ?? ''),
    lock_version: Number(raw.lock_version ?? 1),
    created_by_user_id: toNullableSafeInt(raw.created_by_user_id),
    created_by_name: createdByName,
    updated_by_user_id: toNullableSafeInt(raw.updated_by_user_id),
    updated_by_name: coerceControlledRole(raw.updated_by_name, createdByName),
    created_at: toIsoString(raw.created_at ?? raw.createdAt),
    updated_at: toIsoString(raw.updated_at ?? raw.updatedAt),
  };
}

export function getLabMetricTemplates(domain?: LabTestDomain): LabMetricTemplatePreset[] {
  if (domain) {
    if (!LAB_TEST_DOMAINS.includes(domain)) {
      throw new DfmeaLabError('INVALID_TEST_DOMAIN', 400, `不支持的试验域：${domain}`);
    }
    return [getLabTestTemplatePreset(domain)];
  }
  return listLabTestTemplatePresets();
}

export async function listLabTestMetrics(
  db: Database,
  filter: LabTestMetricListFilter = {},
  actor?: DfmeaLabActor,
): Promise<LabTestMetricListResponse> {
  if (actor) assertDfmeaReadAuthorized(actor);
  const model = getLabMetricsModel(db);
  const rawRows = await model.findAll({
    order: [
      ['tested_at', 'DESC'],
      ['id', 'DESC'],
    ],
  });

  const all = rawRows.map((r: unknown) => mapLabMetricRow(toPlain(r)));
  const q = (filter.q ?? '').trim().toLowerCase();
  const productSap = (filter.product_sap_code ?? '').trim().toLowerCase();
  const projectId = filter.project_id;
  const domain = filter.test_domain;
  const standard = (filter.test_standard ?? '').trim().toLowerCase();
  const hwRev = (filter.hw_rev ?? '').trim().toLowerCase();
  const overallResult = filter.overall_result;

  const filtered = all.filter((item) => {
    if (productSap && !item.product_sap_code.toLowerCase().includes(productSap)) return false;
    if (projectId !== undefined && item.project_id !== projectId) return false;
    if (domain && domain !== 'ALL' && item.test_domain !== domain) return false;
    if (standard && !item.test_standard.toLowerCase().includes(standard)) return false;
    if (hwRev && item.hw_rev.toLowerCase() !== hwRev) return false;
    if (overallResult && overallResult !== 'ALL' && item.overall_result !== overallResult) {
      return false;
    }
    if (q) {
      const metricHit = item.metrics_json.some(
        (m) =>
          m.label.toLowerCase().includes(q) ||
          m.key.toLowerCase().includes(q) ||
          m.measuredValue.toLowerCase().includes(q) ||
          m.targetSpec.toLowerCase().includes(q),
      );
      const hit =
        metricHit ||
        item.report_code.toLowerCase().includes(q) ||
        item.product_sap_code.toLowerCase().includes(q) ||
        item.test_standard.toLowerCase().includes(q) ||
        item.hw_rev.toLowerCase().includes(q) ||
        item.fw_version.toLowerCase().includes(q) ||
        item.lab_name.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const ta = Date.parse(a.tested_at) || 0;
    const tb = Date.parse(b.tested_at) || 0;
    if (tb !== ta) return tb - ta;
    return b.id - a.id;
  });

  const countsByDomain: Record<LabTestDomain, number> = {
    acoustic: 0,
    emc: 0,
    ex_proof: 0,
    ip_ingress: 0,
    reliability_env: 0,
  };
  const countsByResult: Record<LabOverallResult, number> = {
    pass: 0,
    conditional: 0,
    fail: 0,
  };
  for (const r of filtered) {
    if (LAB_TEST_DOMAINS.includes(r.test_domain)) countsByDomain[r.test_domain] += 1;
    if (LAB_OVERALL_RESULTS.includes(r.overall_result)) countsByResult[r.overall_result] += 1;
  }

  const page = Math.max(1, Math.trunc(filter.page ?? 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(filter.pageSize ?? DEFAULT_PAGE_SIZE)));
  const start = (page - 1) * pageSize;

  return {
    rows: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize,
    countsByDomain,
    countsByResult,
  };
}

export async function getLabTestMetric(
  db: Database,
  id: number,
  actor?: DfmeaLabActor,
): Promise<LabTestMetricRecord> {
  if (actor) assertDfmeaReadAuthorized(actor);
  const safeId = parseSafeBigIntId(id, 'id');
  const model = getLabMetricsModel(db);
  const row = await model.findOne({ where: { id: safeId } });
  if (!row) {
    throw new DfmeaLabError('LAB_METRIC_NOT_FOUND', 404, `型式试验报告 #${safeId} 不存在`);
  }
  return mapLabMetricRow(toPlain(row));
}

export async function createLabTestMetric(
  db: Database,
  input: unknown,
  actor: DfmeaLabActor,
  nowMs = Date.now(),
): Promise<LabTestMetricRecord> {
  assertDfmeaWriteAuthorized(actor, '录入型式试验指标报告');

  const parsed = LabTestMetricCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new DfmeaLabError('INVALID_LAB_METRIC_INPUT', 400, '型式试验指标参数核验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const consistencyErr = assertOverallResultConsistent(data.overall_result, data.metrics_json);
  if (consistencyErr) {
    throw new DfmeaLabError('INCONSISTENT_OVERALL_RESULT', 400, consistencyErr);
  }

  const model = getLabMetricsModel(db);
  const year = new Date(nowMs).toISOString().slice(0, 4);
  const nowIso = new Date(nowMs).toISOString();
  const testedAtIso = new Date(Date.parse(data.tested_at)).toISOString();
  const actorRoleLabel = deriveCanonicalRoleLabel(actor.roles, '测试负责人');

  try {
    return await runInTransaction(db, async (tx) => {
      const txOpts = buildTxOpts(tx);
      let resolvedProjectId: number | null = null;
      if (data.project_id !== null && data.project_id !== undefined) {
        const proj = await resolveAndVerifyProject(db, data.project_id, txOpts);
        resolvedProjectId = proj.id;
      }
      await assertVaultFileExists(db, data.vault_file_id, txOpts);

      let reportCode = data.report_code;
      if (!reportCode) {
        const prefix = DOMAIN_CODE_PREFIX[data.test_domain] ?? 'LAB';
        const existing = await model.findAll(txOpts);
        const codes = existing.map((r: unknown) => String(toPlain(r).report_code ?? ''));
        const seq = nextSeqNumber(codes, new RegExp(`^LAB-${prefix}-\\d{4}-(\\d+)$`));
        reportCode = `LAB-${prefix}-${year}-${String(seq).padStart(3, '0')}`;
      } else {
        const dup = await model.findOne({ where: { report_code: reportCode }, ...txOpts });
        if (dup) {
          throw new DfmeaLabError(
            'DUPLICATE_LAB_REPORT_CODE',
            409,
            `试验报告编号已存在：${reportCode}`,
            { report_code: reportCode },
          );
        }
      }

      const created = await model.create(
        {
          report_code: reportCode,
          product_sap_code: data.product_sap_code,
          project_id: resolvedProjectId,
          test_domain: data.test_domain,
          test_standard: data.test_standard,
          hw_rev: data.hw_rev,
          fw_version: data.fw_version,
          metrics_json: data.metrics_json,
          overall_result: data.overall_result,
          vault_file_id: data.vault_file_id ?? null,
          tested_at: testedAtIso,
          lab_name: data.lab_name,
          lock_version: 1,
          created_by_user_id: actor.numericUserId,
          created_by_name: actorRoleLabel,
          updated_by_user_id: actor.numericUserId,
          updated_by_name: actorRoleLabel,
          created_at: nowIso,
          updated_at: nowIso,
        },
        txOpts,
      );
      return mapLabMetricRow(toPlain(created));
    });
  } catch (err) {
    if (err instanceof DfmeaLabError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new DfmeaLabError('DUPLICATE_LAB_REPORT_CODE', 409, '试验报告编号唯一键冲突，请重试');
    }
    throw err;
  }
}

export async function updateLabTestMetric(
  db: Database,
  input: unknown,
  actor: DfmeaLabActor,
  nowMs = Date.now(),
): Promise<LabTestMetricRecord> {
  assertDfmeaWriteAuthorized(actor, '更新型式试验指标报告');

  const parsed = LabTestMetricUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new DfmeaLabError('INVALID_LAB_METRIC_INPUT', 400, '型式试验更新参数核验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = getLabMetricsModel(db);
  const nowIso = new Date(nowMs).toISOString();
  const actorRoleLabel = deriveCanonicalRoleLabel(actor.roles, '测试负责人');

  return runInTransaction(db, async (tx) => {
    const txOpts = buildTxOpts(tx);
    const locked = await model.findOne({ where: { id: data.id }, ...buildLockTxOpts(tx) });
    if (!locked) {
      throw new DfmeaLabError('LAB_METRIC_NOT_FOUND', 404, `型式试验报告 #${data.id} 不存在`);
    }
    const current = mapLabMetricRow(toPlain(locked));
    if (current.lock_version !== data.expected_lock_version) {
      throw new DfmeaLabError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `试验报告 ${current.report_code} 已被其他工程师并发修改，请刷新后重试`,
      );
    }

    let nextProjectId = current.project_id;
    if (data.project_id !== undefined) {
      if (data.project_id === null) {
        nextProjectId = null;
      } else {
        const proj = await resolveAndVerifyProject(db, data.project_id, txOpts);
        nextProjectId = proj.id;
      }
    }
    if (data.vault_file_id !== undefined) {
      await assertVaultFileExists(db, data.vault_file_id, txOpts);
    }

    const nextMetrics = data.metrics_json ?? current.metrics_json;
    const nextOverall = data.overall_result ?? current.overall_result;
    const consistencyErr = assertOverallResultConsistent(nextOverall, nextMetrics);
    if (consistencyErr) {
      throw new DfmeaLabError('INCONSISTENT_OVERALL_RESULT', 400, consistencyErr);
    }

    const nextTestedAt = data.tested_at
      ? new Date(Date.parse(data.tested_at)).toISOString()
      : current.tested_at;

    const patch: Record<string, unknown> = {
      product_sap_code: data.product_sap_code ?? current.product_sap_code,
      project_id: nextProjectId,
      test_domain: data.test_domain ?? current.test_domain,
      test_standard: data.test_standard ?? current.test_standard,
      hw_rev: data.hw_rev ?? current.hw_rev,
      fw_version: data.fw_version ?? current.fw_version,
      metrics_json: nextMetrics,
      overall_result: nextOverall,
      vault_file_id: data.vault_file_id !== undefined ? data.vault_file_id : current.vault_file_id,
      tested_at: nextTestedAt,
      lab_name: data.lab_name ?? current.lab_name,
      lock_version: current.lock_version + 1,
      updated_by_user_id: actor.numericUserId,
      updated_by_name: actorRoleLabel,
      updated_at: nowIso,
    };

    const res = await model.update(patch, {
      where: { id: data.id, lock_version: data.expected_lock_version },
      ...txOpts,
    });
    assertCasAffectedOne(res, `试验报告 ${current.report_code}`, data.expected_lock_version);

    const updated = await model.findOne({ where: { id: data.id }, ...txOpts });
    return mapLabMetricRow(toPlain(updated ?? { ...toPlain(locked), ...patch }));
  });
}

export async function deleteLabTestMetric(
  db: Database,
  input: unknown,
  actor: DfmeaLabActor,
): Promise<{ deletedId: number }> {
  assertDfmeaDeleteAuthorized(actor, '删除型式试验指标报告');

  const parsed = LabTestMetricDeleteSchema.safeParse(input);
  if (!parsed.success) {
    throw new DfmeaLabError('INVALID_LAB_METRIC_DELETE', 400, '试验报告删除参数核验失败', {
      issues: parsed.error.issues.slice(0, 4),
    });
  }
  const { id, expected_lock_version } = parsed.data;
  const model = getLabMetricsModel(db);

  return runInTransaction(db, async (tx) => {
    const locked = await model.findOne({ where: { id }, ...buildLockTxOpts(tx) });
    if (!locked) {
      throw new DfmeaLabError('LAB_METRIC_NOT_FOUND', 404, `型式试验报告 #${id} 不存在`);
    }
    const current = mapLabMetricRow(toPlain(locked));
    if (current.lock_version !== expected_lock_version) {
      throw new DfmeaLabError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `试验报告 ${current.report_code} 已被并发修改，拒绝删除`,
      );
    }
    const deletedCount = await model.destroy({
      where: { id, lock_version: expected_lock_version },
      ...buildTxOpts(tx),
    });
    assertCasAffectedOne(deletedCount, `试验报告 ${current.report_code}`, expected_lock_version);
    return { deletedId: id };
  });
}
