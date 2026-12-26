import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  QmsAudit, QmsAuditFinding, QmsCapaRecord, QmsInspectionRecord, QmsMrbReviewRecord,
  QmsNcrRecord, QmsRmaCase,
} from '../src/shared/types';
import { createHost } from './helpers/real-plm-bridge';

const host = createHost();
const { pg, plm, call, invoke } = host;
const daytime = '2026-12-28T10:00:00+08:00';
const beforeMidnight = '2026-12-27T23:59:59+08:00';
const afterMidnight = '2026-12-28T00:00:01+08:00';
const partCode = ['090071', '992547', '409931'].join('');
const otherPart = ['900719', '925474', '099301'].join('');
const sample = { partCode, stage: 'iqc', sampleQty: 10, exProof: false };
type Item<T> = { item: T };
type Review = { ncr: QmsNcrRecord; review: QmsMrbReviewRecord };

beforeAll(async () => {
  await host.start();
  for (const sap_code of [partCode, otherPart]) host.parts.push({ sap_code, name: '防爆端盖' });
}, 20_000);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(daytime));
});
afterEach(() => { vi.useRealTimers(); });
afterAll(host.close);

async function inspect(lotNo: string, values = {}) {
  return (await call<Item<QmsInspectionRecord>>('createInspection', { ...sample, lotNo, ...values }, 201)).item;
}

async function createNcr(key: string, code = 'PART-NORMAL') {
  return (await call<Item<QmsNcrRecord>>('createNcr', {
    ncrCode: 'NCR-' + key, title: '尺寸偏差', partCode: code, lotNo: 'LOT-' + key, quarantineLocation: '隔离区甲',
  }, 201)).item;
}

describe('L0-Q01 / P0-R14 检验与首批追踪', () => {
  it.each([partCode, otherPart])('纯数字长料号与防爆标记原样保留，样本 %#', async code => {
    expect(code).toMatch(/^\d{18}$/);
    expect(BigInt(code)).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));
    expect(BigInt(Number(code))).not.toBe(BigInt(code));
    const item = await inspect('LOT-PRECISION', { partCode: code });
    expect(item).toMatchObject({ partCode: code, exProof: true, stage: 'iqc' });
    expect((await pg.query('SELECT part_code,ex_proof FROM qms_inspections WHERE id=$1', [item.id])).rows)
      .toEqual([{ part_code: code, ex_proof: true }]);
    expect(await call('getDecisionProof', { id: item.proofId })).toMatchObject({
      item: { inputSnapshotJson: { partCode: code, exProof: true }, checksJson: { plmEx: true } },
    });
  });

  it('防爆件不允许客户端取消标记后降检', async () => {
    expect(await call('createInspection', { ...sample, lotNo: 'LOT-REDUCED', ruleMode: 'reduced' }, 400))
      .toMatchObject({ error: { code: 'EX_PROOF_NO_REDUCED' } });
    expect(await call('listInspections', { lotNo: 'LOT-REDUCED' })).toMatchObject({ total: 0 });
  });

  it('不合格 IQC 转 NCR 保留料号、批号和防爆锁', async () => {
    const item = await inspect('LOT-FAIL', { defectQty: 2 });
    expect(item.verdict).toBe('fail');
    const input = { inspectionId: item.id, expectedVersion: item.rowVersion };
    const { ncr } = await call<{ ncr: QmsNcrRecord }>('escalateInspectionToNcr', input, 201);
    expect(ncr).toMatchObject({
      sourceStage: 'iqc', partCode, lotNo: item.lotNo, defectQty: 2, isExplosionProof: true, plmExLocked: true,
    });
    expect(await call('getInspection', input)).toMatchObject({
      item: { linkedNcrId: ncr.id, linkedNcrCode: ncr.ncrCode, rowVersion: 2 },
    });
    expect(await call('escalateInspectionToNcr', input, 409)).toMatchObject({ error: { code: 'ALREADY_ESCALATED' } });
  });

  it('同料同批保留三个检验阶段，首批追踪绑定指定检验', async () => {
    const lotNo = 'LOT-FIRST';
    const stages = ['iqc', 'ipqc', 'oqc'];
    const inspections = [];
    for (const stage of stages) inspections.push(await inspect(lotNo, { stage, defectQty: stage === 'ipqc' ? 1 : 0 }));
    const { items } = await call<{ items: QmsInspectionRecord[] }>('listInspections', { partCode, lotNo });
    expect(items.map(row => row.stage).sort()).toEqual([...stages].sort());
    const inspectionId = inspections[1].id;
    const { item } = await call<Item<{ id: number }>>('createFirstLotTrack', {
      ecnCode: 'ECN-FIRST', partCode, lotNo, inspectionId,
    }, 201);
    const trackId = item.id;
    await call('verifyFirstLotTrack', { trackId, inspectionId: inspections[0].id }, 400);
    expect(await call('verifyFirstLotTrack', { trackId, inspectionId })).toMatchObject({
      item: { inspectionId, partCode, lotNo, verdict: 'failed', passRatePct: 90, rowVersion: 2 },
    });
  });
});

describe('L0-Q02 / P0-R14 隔离和 MRB', () => {
  it.each([
    ['return', 'closed'], ['rework', 'rework_verify'], ['sort', 'rework_verify'],
    ['scrap', 'closed'], ['concession', 'closed'],
  ])('隔离后处置 %s 转入 %s', async (decision, status) => {
    const { id } = await createNcr(decision);
    expect(await call('updateNcr', { id, expectedVersion: 1, status: 'containment', quarantineLocation: '隔离区乙' }))
      .toMatchObject({ item: { status: 'containment', rowVersion: 2, quarantineLocation: '隔离区乙' } });
    await call('submitMrbReview', { ncrId: id, expectedVersion: 2, decision, summary: '完成隔离复核' });
    expect(await call('getNcr', { id })).toMatchObject({
      item: { id, status, rowVersion: 3, quarantineLocation: '隔离区乙' },
      reviews: [{ ncrId: id, decision, exDualSigned: false }],
    });
  });

  it('已作废 NCR 不再升级', async () => {
    const { id: ncrId } = await createNcr('VOID');
    await call('voidNcr', { ncrId, expectedVersion: 1, reason: '重复登记' });
    expect(await call('escalateNcrToCapa', { ncrId }, 409)).toMatchObject({ error: { code: 'INVALID_STATE' } });
    expect(await call('getNcr', { id: ncrId })).toMatchObject({ item: { status: 'voided', linkedCapaId: null } });
  });

  it('两个评审同时提交相同 expectedVersion，只落一份评审', async () => {
    const { id: ncrId } = await createNcr('RACE');
    const submit = (decision: string, user: number) => invoke('submitMrbReview', {
      ncrId, expectedVersion: 1, decision, summary: '隔离后评审',
    }, user);
    const results = await Promise.all([submit('sort', 1), submit('rework', 2)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect(results.find(r => r.status === 409)?.body).toMatchObject({ error: { code: 'VERSION_CONFLICT' } });
    const winner = results.find(r => r.status === 200)!.body as Review;
    expect(await call('getNcr', { id: ncrId })).toMatchObject({
      item: { rowVersion: 2, status: 'rework_verify' }, reviews: [winner.review],
    });
  });

  it('撤销让步授权后拒绝旧会话，有效防爆双签与审计及凭证保持一致', async () => {
    const ncr = await createNcr('DUAL', partCode);
    expect(ncr.isExplosionProof).toBe(true);
    const dualSignReason = '工艺与质量共同复核合格';
    const input = { ncrId: ncr.id, expectedVersion: 1, decision: 'concession', summary: '安全复核', dualSignReason };
    expect(await call('submitMrbReview', input, 400, 3))
      .toMatchObject({ error: { code: 'EX_DUAL_SIGN_REQUIRED' } });
    host.grants[3] = 'qms_qe';
    try {
      expect(await call('submitMrbReview', { ...input, exDualSigned: true }, 403, 3))
        .toMatchObject({ error: { code: 'EX_CONCESSION_FORBIDDEN' } });
    } finally {
      host.grants[3] = 'qms_admin';
    }
    const { review } = await call<Review>('submitMrbReview', { ...input, exDualSigned: true }, 200, 3);
    const signed = { decision: 'concession', exDualSigned: true, dualSignReason, reviewerUserId: '3' };
    expect(review).toMatchObject(signed);
    expect((await pg.query(`SELECT actor_user_id,after_json FROM qms_audit_logs
      WHERE entity_type='qms_mrb_reviews' AND entity_id=$1`, [ncr.ncrCode])).rows)
      .toMatchObject([{ actor_user_id: 3, after_json: signed }]);
    expect(await call('listDecisionProofs', { subjectCode: ncr.ncrCode, decisionType: 'mrb_ex_release' }))
      .toMatchObject({ total: 1, items: [{
        verdict: 'pass', issuedBy: '操作员3', inputSnapshotJson: { reviewId: review.id, dualSignReason, partCode },
        checksJson: { exProof: true, exDualSigned: true, canApprove: true },
      }] });
  });
});

describe('L0-Q03 / Q04 结案', () => {
  it('CAPA 缺少要素或 ECN 未生效时不能结案', async () => {
    const { item } = await call<Item<QmsCapaRecord>>('createCapa', {
      capaCode: 'CAPA-INCOMPLETE', title: '尺寸整改', occurrenceCause: '定位偏差', permanentActions: '更换工装',
    }, 201);
    const capaId = item.id;
    expect(await call('closeCapa', { capaId, expectedVersion: 1, effectivenessNote: '临时填写' }, 400))
      .toMatchObject({ error: { code: 'CAPA_INCOMPLETE' } });
    host.ecns.push({ ecn_no: 'ECN-PENDING', status: '审批中' });
    await call('updateCapa', {
      id: capaId, expectedVersion: 1, effectivenessNote: '检验合格', requiresEcn: true,
      linkedEcnCode: 'ECN-PENDING', linkedEcnStatus: 'released',
    });
    expect(await call('closeCapa', { capaId, expectedVersion: 2 }, 409))
      .toMatchObject({ error: { code: 'ECN_NOT_RELEASED' } });
  });

  it('SCAR 跨北京时间午夜仍按批号去重，三批连续合格才可结案', async () => {
    vi.setSystemTime(new Date(beforeMidnight));
    const { item } = await call<Item<{ id: number }>>('createScar', {
      partCode, supplierName: '供应商甲', problemDescription: '尺寸超差',
    }, 201);
    const scarId = item.id;
    await call('issueScar', { scarId });
    await call('recordSupplierReply', {
      scarId, containmentAction: '批次隔离', rootCause: '夹具磨损', correctiveAction: '更换夹具', preventiveAction: '定期点检',
    });
    await call('reviewScar', { scarId, decision: 'approve' });
    const pass = (lotNo: string, status = 200) => call('recordLotResult', { scarId, lotNo, passed: true }, status);
    expect(await pass('LOT-A')).toMatchObject({ item: { consecutivePassLots: 1, updatedAt: new Date(beforeMidnight).toISOString() } });
    vi.setSystemTime(new Date(afterMidnight));
    expect(await pass(' lot-a ', 409)).toMatchObject({ error: { code: 'DUPLICATE_LOT' } });
    expect(await pass('LOT-B')).toMatchObject({ item: { consecutivePassLots: 2 } });
    expect(await call('closeScar', { scarId }, 409)).toMatchObject({ error: { code: 'INSUFFICIENT_PASS_LOTS' } });
    await pass('LOT-C');
    expect(await call('closeScar', { scarId })).toMatchObject({
      item: { status: 'closed', closedAt: new Date(afterMidnight).toISOString(), consecutivePassLots: 3 },
    });
  });
});

it('L0-Q06 文控不能代签已发布规程，本人签收记录身份与北京时间', async () => {
  await call('upsertTrainingSubscription', {
    docPattern: 'DOC-*', targetGroup: '检验岗', assigneeUserIds: ['5'],
  }, 200, 4);
  const { item } = await call<Item<{ id: number }>>('createControlledDoc', {
    docCode: 'DOC-L0', revision: 'A', title: '首批检验规程', docLevel: 'procedure',
  }, 201);
  const published = await call<{ training: { tasks: { id: number }[] } }>('publishControlledDoc', {
    id: item.id, rowVersion: 1, triggerTraining: true,
  });
  expect(published).toMatchObject({ item: { status: 'effective' }, training: { dispatchedCount: 1 } });
  const taskId = published.training.tasks[0].id;
  expect(host.grants[4]).toBe('qms_doc_ctrl');
  expect(await call('signTrainingTask', { taskId }, 403, 4)).toMatchObject({ error: { code: 'FORBIDDEN' } });
  expect(await call('signTrainingTask', { taskId, expectedVersion: 1 }, 200, 5)).toMatchObject({
    item: { id: taskId, assigneeUserId: '5', status: 'signed', signedByUserId: '5',
      signedByName: '操作员5', signedAt: new Date(daytime).toISOString(), rowVersion: 2 },
  });
});

it('L0-Q07 / P0-R14 四源升级独立引用，拦截重复 RMA 和跨来源重复的 PLM 问题', async () => {
  const ncr = await createNcr('SOURCE', partCode);
  const fromNcr = await call<{ ncr: QmsNcrRecord; capa: QmsCapaRecord }>(
    'escalateNcrToCapa', { ncrId: ncr.id }, 201);
  expect(fromNcr.capa).toMatchObject({ sourceNcrId: ncr.id, sourceNcrCode: ncr.ncrCode, partCode });
  expect(fromNcr.ncr).toMatchObject({ linkedCapaId: fromNcr.capa.id, linkedCapaCode: fromNcr.capa.capaCode });

  const { item: audit } = await call<Item<QmsAudit>>('createAudit', {
    title: '体系审核', auditType: 'external_surveillance', standardSet: 'combined', plannedDate: '2026-12-28',
  }, 201);
  const clauseCode = audit.checklistJson[0].clauseCode;
  const description = '首批点检记录缺失';
  const { item: finding } = await call<Item<QmsAuditFinding>>('createAuditFinding', {
    auditId: audit.id, clauseCode, description, severity: 'major_nc',
  }, 201);
  const fromAudit = await call<Item<QmsAuditFinding> & { capa: QmsCapaRecord }>(
    'escalateFindingToCapa', { findingId: finding.id, rowVersion: 1 }, 201);
  expect(fromAudit.item).toMatchObject({ id: finding.id, linkedCapaId: fromAudit.capa.id, linkedCapaCode: fromAudit.capa.capaCode });
  expect(fromAudit.capa).toMatchObject({
    title: expect.stringContaining(audit.auditCode + ' ' + clauseCode), occurrenceCause: description,
    sourceNcrId: null, linkedPlmIssueCode: null,
  });

  const register = async (serialNo: string, linkedPlmIssueCode?: string) => (await call<Item<QmsRmaCase>>('createRmaCase', {
    title: '现场故障', sourceChannel: 'field_failure', severity: 'single_unit', partCode: otherPart,
    serialNo, lotNo: 'LOT-RMA', linkedPlmIssueCode,
  }, 201)).item;
  const rma = await register('SN-A');
  const input = { id: rma.id, rowVersion: 1 };
  const fromRma = await call<Item<QmsRmaCase> & { capa: QmsCapaRecord }>('escalateRmaToCapa', input, 201);
  expect(fromRma.item).toMatchObject({ id: rma.id, linkedCapaId: fromRma.capa.id, linkedCapaCode: fromRma.capa.capaCode });
  expect(fromRma.capa).toMatchObject({
    title: expect.stringContaining(rma.rmaCode), partCode: otherPart, serialNo: 'SN-A', lotNo: 'LOT-RMA',
    sourceNcrId: null, linkedPlmIssueCode: null,
  });
  expect(await call('escalateRmaToCapa', { id: rma.id, rowVersion: fromRma.item.rowVersion }, 409))
    .toMatchObject({ error: { code: 'ALREADY_ESCALATED' } });

  const issue = 'QI-L0';
  await plm.query(`INSERT INTO rd_qms_escalation_events
    (escalation_key,issue_id,issue_code,source,severity,target_flow,reason,created_by)
    VALUES ('ESC-L0',1,$1,'rd_test','high','8d','结构偏差','2')`, [issue]);
  expect(await call('syncPlmEscalatedIssues', {})).toEqual({ createdCount: 1, deferred: false });
  const duplicate = await register('SN-B', issue);
  expect(await call('escalateRmaToCapa', { id: duplicate.id, rowVersion: 1 }, 409))
    .toMatchObject({ error: { code: 'ALREADY_ESCALATED' } });
  expect((await pg.query('SELECT linked_capa_id,row_version FROM qms_rma_cases WHERE id=$1', [duplicate.id])).rows)
    .toEqual([{ linked_capa_id: null, row_version: 1 }]);
  expect((await pg.query(`SELECT indexdef FROM pg_indexes WHERE indexname='uq_qms_capa_plm_issue'`)).rows)
    .toMatchObject([{ indexdef: expect.stringContaining('UNIQUE INDEX') }]);
  const { rows } = await pg.query<{ capa_code: string }>(`SELECT id,capa_code,source_ncr_id,linked_plm_issue_code,occurrence_cause
    FROM qms_capa WHERE id >= $1 ORDER BY id`, [fromNcr.capa.id]);
  expect(rows).toMatchObject([
    { id: fromNcr.capa.id, source_ncr_id: ncr.id, linked_plm_issue_code: null },
    { id: fromAudit.capa.id, source_ncr_id: null, linked_plm_issue_code: null, occurrence_cause: description },
    { id: fromRma.capa.id, source_ncr_id: null, linked_plm_issue_code: null },
    { source_ncr_id: null, linked_plm_issue_code: issue, occurrence_cause: '结构偏差' },
  ]);
  expect(new Set(rows.map(row => row.capa_code)).size).toBe(4);
});
