import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { attachmentBindings } from '../../workbench-shell/src/shared/server-registry';
import { MAX_ATTACHMENT_BYTES } from '../../workbench-shell/src/shared/attachments';
import { LOGGED_IN_ACTIONS, PLM_POLICY_ACTIONS } from '../src/server/plugin-access';
import { forProjectViewer } from '../src/server/project-scope';
import { CACHED_READ_ACTION_SPECS, isReadOnlyAction, WRITE_INVALIDATION_NAMESPACES } from '../src/server/read-cache';
import { extendedDomainTools } from '../src/server/mcp/tools/extended-domain-tools';
import {
  ALL_TEST_MGMT_ACTION_NAMES, createTestMgmtActions, TEST_MGMT_EXTENDED_WRITE_ACTION_NAMES,
  TEST_MGMT_LIVE_READ_ACTION_NAMES, type TestMgmtActionName,
} from '../src/server/test-mgmt/actions';
import { runTestCaseAiReview, adoptTestCaseAiFindings } from '../src/server/test-mgmt/ai-review-service';
import { registerTestEvidence, listTestEvidence, uploadTestEvidence } from '../src/server/test-mgmt/evidence';
import { buildTestCasesImportTemplate, IMPORT_HEADERS, MAX_IMPORT_BYTES, parseTestCasesFile } from '../src/server/test-mgmt/excel-codec';
import {
  parseAndImportTestCases, createTestCase, updateTestCase, listTestCases, getTestPlanFullReport,
  recordTestPlanRun, createIssueFromTestPlanRun,
} from '../src/server/test-mgmt/service';
import { createWiringMockDb } from './fixtures/serverWiring';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const actor = { userId: '71', roleLabel: '测试工程师', rolesVerifiedFromDb: true, effectiveRoles: ['rd_engineer'] };
const evidenceId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const header = IMPORT_HEADERS.join(',');
const line = '产品/回归,重启,firmware_regression,P1,已开机,重启设备,版本不变,R1,测试工程师';
const encode = (s: string) => Buffer.from(s).toString('base64');
const csv = (...lines: string[]) => ({
  projectId: 'A', filename: 'cases.csv', contentBase64: encode('\uFEFF' + [header, ...lines].join('\r\n')),
});
const sample = { step: '读取电压', expected: '在范围内', minValue: 3, maxValue: 5, unit: 'V' };

function setup() {
  const db: any = createWiringMockDb();
  const rows = (table: string): Record<string, any>[] => db._tables.get(table);
  for (const name of ['rd_projects', 'rd_test_plans', 'rd_test_cases', 'rd_test_suites', 'rd_test_plan_runs',
    'rd_test_plan_rounds', 'rd_ipd_issues', 'rd_ipd_requirements', 'sw_attachments', 'rd_workbox_audit_logs',
    'rd_mcp_audit_logs']) db.collection({ name });
  rows('rd_projects').push({ id: 1, work_item_id: 'A', owner_user_id: '71' }, { id: 2, work_item_id: 'B' });
  rows('rd_ipd_requirements').push({ id: 11, req_code: 'R1', project_id: 'A', title: '固件升级' },
    { id: 12, req_code: 'R2', project_id: 'B', title: '其他项目' });
  const scoped = forProjectViewer(db, { userId: '71', roles: ['rd_member'] });
  function seedRun() {
    rows('rd_test_plans').push({ id: 1, project_id: 'A', plan_code: 'TP-A', name: '系统验证', stage: 'DVT',
      hw_version: 'H2', fw_version: 'F3', sw_version: 'S4', current_round: 1, status: 'running' });
    rows('rd_test_cases').push({ id: 5, case_code: 'TC-A', title: '电压', project_id: 'A', deleted_at: null,
      steps_json: [sample, { step: '复位', expected: '重启完成' }], linked_req_ids: ['R1'] });
    rows('rd_test_plan_runs').push({ id: 9, plan_id: 1, round_no: 1, case_id: 5, case_code: 'TC-A',
      case_title: '电压', result: 'untested', linked_issue_id: null, lock_version: 1 });
    rows('sw_attachments').push({ id: evidenceId, domain: 'rd_test_evidence', visibility: 'domain',
      entity_type: 'test_run', entity_id: '9', deleted_at: null });
  }
  return { db, scoped, rows, seedRun };
}

describe('test case imports', () => {
  it('round trips the xlsx example and reuses its directory without writes during preview', async () => {
    const { db, rows } = setup();
    const input = { filename: 'cases.xlsx', contentBase64: (await buildTestCasesImportTemplate()).toString('base64') };
    expect(await parseAndImportTestCases(db, input, actor)).toMatchObject({
      dryRun: true, validCount: 1, rows: [{ rowNumber: 2, createSuite: true }],
    });
    expect(rows('rd_test_suites')).toHaveLength(0);
    const save = () => parseAndImportTestCases(db, { ...input, dryRun: false }, actor);
    expect(await save()).toMatchObject({ importedCount: 1, createdSuiteCount: 2 });
    expect(await save()).toMatchObject({ importedCount: 1, createdSuiteCount: 0 });
    expect(rows('rd_test_cases')[0]).toMatchObject({ case_type: 'firmware_regression', source: 'excel_import',
      suite_id: rows('rd_test_suites')[1].id, steps_json: [{ step: '重启设备' }, { expected: '版本与目标一致' }] });
    expect(rows('rd_test_suites')[1].parent_id).toBe(rows('rd_test_suites')[0].id);
  });

  it('reads sparse cells, shared strings and escaped rich text from xlsx', async () => {
    const zip = await JSZip.loadAsync(await buildTestCasesImportTemplate());
    const sheet = 'xl/worksheets/sheet1.xml';
    const xml = await zip.file(sheet)!.async('string');
    zip.file('xl/sharedStrings.xml', '<sst><si><r><t>A&amp;</t></r><r><t>B</t></r></si></sst>');
    zip.file(sheet, xml.replace(/<row><c [^>]*><is><t [^>]*>系统[^<]+<\/t><\/is><\/c><c [^>]*><is><t [^>]*>重启后版本校验<\/t><\/is><\/c>/,
      '<row r="7"><c r="B7" t="s"><v>0</v></c>'));
    const [row] = await parseTestCasesFile('a.xlsx', await zip.generateAsync({ type: 'base64' }));
    expect(row.rowNumber).toBe(7);
    expect(row.cells.slice(0, 3)).toEqual(['', 'A&B', 'firmware_regression']);
  });

  it('parses quoted CSV, matches requirement codes and uses the fallback suite', async () => {
    const { db, rows } = setup();
    rows('rd_test_suites').push({ id: 12, name: '测试' });
    const input = csv(line.replace('产品/回归,重启', ',"测试, ""启动"""').replace('已开机', '"准备\r\n完成"'), line, line);
    expect(await parseAndImportTestCases(db, { ...input, defaultSuiteId: 12, dryRun: false }, actor))
      .toMatchObject({ importedCount: 3, createdSuiteCount: 2 });
    expect(rows('rd_test_cases')[0]).toMatchObject({ title: '测试, "启动"', project_id: 'A',
      suite_id: 12, preconditions: '准备\r\n完成', linked_req_ids: ['R1'] });
    expect(rows('rd_workbox_audit_logs')).toHaveLength(1);
  });

  it('reports row-specific errors and rolls back both case and suite writes on audit failure', async () => {
    const { db, rows } = setup();
    const input = csv(line, line.replace('P1', 'P5'), line.replace('firmware_regression', 'wrong'),
      line.replace('R1', 'R2'), line.replace('重启,', ','), line.replace('已开机', ['fixture', 'invalid.test'].join('@')));
    const preview = await parseAndImportTestCases(db, input, actor);
    expect(preview.validCount).toBe(1);
    expect(preview.errors.map(r => r.rowNumber)).toEqual([3, 4, 5, 6, 7]);
    expect(preview.errors.every(r => r.reason.length)).toBe(true);
    await expect(parseAndImportTestCases(db, { ...input, dryRun: false }, actor)).rejects.toMatchObject({ code: 'INVALID_IMPORT_ROWS' });
    expect(rows('rd_test_cases')).toHaveLength(0);
    vi.spyOn(db.getCollection('rd_workbox_audit_logs').model, 'create').mockRejectedValueOnce(new Error('audit'));
    await expect(parseAndImportTestCases(db, { ...csv(line), dryRun: false }, actor)).rejects.toThrow('audit');
    expect(rows('rd_test_suites')).toHaveLength(0);
    expect(rows('rd_test_cases')).toHaveLength(0);
  });

  it('enforces file, row and expansion limits and rejects malformed input', async () => {
    const parse = (n: number) => parseTestCasesFile('x.csv', csv(...Array(n).fill(line)).contentBase64);
    expect(await parse(500)).toHaveLength(500);
    await expect(parse(501)).rejects.toThrow('500');
    await expect(parseTestCasesFile('x.csv', Buffer.alloc(MAX_IMPORT_BYTES + 1).toString('base64'))).rejects.toThrow();
    await expect(parseTestCasesFile('x.csv', encode('"unclosed'))).rejects.toThrow('引号');
    await expect(parseTestCasesFile('x.csv', '%%%')).rejects.toThrow();
    await expect(parseTestCasesFile('x.xls', encode(line))).rejects.toThrow();
    const zip = new JSZip().file('xl/worksheets/sheet1.xml', 'x'.repeat(100000));
    await expect(parseTestCasesFile('x.xlsx', await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' })))
      .rejects.toThrow('膨胀比');
  });

  it('persists project and step limits across edits and rejects cross-project links', async () => {
    const { db } = setup();
    const { testCase } = await createTestCase(db, { projectId: 'A', title: '电压', steps: [sample], linkedReqIds: [11] }, actor);
    expect(testCase).toMatchObject({ projectId: 'A', steps: [sample] });
    await expect(updateTestCase(db, testCase.id, { projectId: 'B', lockVersion: 1 }, actor))
      .rejects.toMatchObject({ code: 'INVALID_REQUIREMENT' });
    const updated = await updateTestCase(db, testCase.id, { projectId: 'B', linkedReqIds: ['R2'], lockVersion: 1 }, actor);
    expect(updated.testCase).toMatchObject({ projectId: 'B', steps: [sample], linkedReqIds: ['R2'] });
    expect((await listTestCases(db, { projectId: 'A' })).total).toBe(0);
    await expect(createTestCase(db, { title: '反向范围', steps: [{ ...sample, minValue: 6 }] }, actor)).rejects.toThrow();
  });
});

describe('measurements and evidence', () => {
  it('uses stored limits over submitted limits, selects evidence and transfers it to the issue', async () => {
    const { db, rows, seedRun } = setup();
    seedRun();
    const { run } = await recordTestPlanRun(db, { runId: 9, result: 'pass', stepResults: [
      { stepIndex: 0, measuredValue: 6, maxValue: 7, note: '升高' }, { stepIndex: 1, measuredValue: 4 },
    ], evidenceAttachmentIds: [evidenceId] }, actor);
    expect(run).toMatchObject({ result: 'fail', evidenceAttachmentIds: [evidenceId], stepResultsJson: [
      { autoVerdict: 'fail', maxValue: 5, deviation: 1, unit: 'V' }, { autoVerdict: 'na', deviation: null },
    ] });
    const { issue } = await createIssueFromTestPlanRun(db, { runId: 9 }, actor);
    expect(issue.attachmentIds).toEqual([evidenceId]);
    expect(rows('rd_ipd_issues')[0].attachment_ids).toEqual([evidenceId]);
    for (const part of ['H2', 'F3', 'S4', '第 1 轮', '步骤 1', '偏差 1V']) expect(issue.reproSteps).toContain(part);
    expect(await getTestPlanFullReport(db, 1)).toMatchObject({ deviations: [{ deviation: 1 }], openIssues: [{ id: issue.id }] });
  });

  it('handles closed bounds, signed deviations, invalid indices and stale updates', async () => {
    const { db, seedRun } = setup();
    seedRun();
    const record = (measuredValue: number) => recordTestPlanRun(db, { runId: 9, result: 'pass',
      stepResults: [{ stepIndex: 0, measuredValue }] }, actor);
    for (const v of [3, 5]) expect((await record(v)).run.stepResultsJson[0]).toMatchObject({ autoVerdict: 'pass', deviation: 0 });
    expect((await record(2)).run.stepResultsJson[0]).toMatchObject({ autoVerdict: 'fail', deviation: -1 });
    for (const stepResults of [[{ stepIndex: 2 }], [{ stepIndex: 0 }, { stepIndex: 0 }],
      [{ stepIndex: 0, unit: 'mV' }], [{ stepIndex: 0, autoVerdict: 'pass' }]]) {
      await expect(recordTestPlanRun(db, { runId: 9, result: 'pass', stepResults }, actor)).rejects.toThrow();
    }
    await expect(recordTestPlanRun(db, { runId: 9, result: 'pass', lockVersion: 1 }, actor))
      .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  });

  it('rejects foreign, private, deleted and malformed evidence for both paths', async () => {
    const { db, rows, seedRun } = setup();
    seedRun();
    const original = rows('sw_attachments')[0];
    for (const patch of [{ entity_id: '10' }, { visibility: 'private' }, { deleted_at: new Date() }, { id: 'bad' }]) {
      const file = { ...original, ...patch };
      rows('sw_attachments')[0] = file;
      const data = { runId: 9, evidenceAttachmentIds: [file.id] };
      await expect(recordTestPlanRun(db, { ...data, result: 'fail' }, actor)).rejects.toThrow();
      await expect(createIssueFromTestPlanRun(db, data, actor)).rejects.toThrow();
    }
    expect(rows('rd_ipd_issues')).toHaveLength(0);
    expect(rows('rd_test_plan_runs')[0].lock_version).toBe(1);
  });

  it('routes file operations through shell policies with extension, size, role and project checks', async () => {
    const { db, seedRun } = setup();
    seedRun();
    const resourceManager = {};
    const unregister = registerTestEvidence(resourceManager, db);
    const bindings = attachmentBindings({ resourceManager });
    const register = vi.fn(), list = vi.fn();
    bindings.service = { register, list, get: vi.fn(), thumbnail: vi.fn(), delete: vi.fn() };
    const ctx: any = { state: { currentUser: { id: '71' } } };
    const input = { runId: 9, filename: 'trace.log', contentBase64: encode('read OK') };
    await uploadTestEvidence(ctx, resourceManager, input);
    await listTestEvidence(ctx, resourceManager, 9, 0);
    const scope = { domain: 'rd_test_evidence', entityType: 'test_run', entityId: '9' };
    expect(register).toHaveBeenCalledWith(ctx, expect.objectContaining({ ...scope, mimeType: 'text/plain', visibility: 'domain' }));
    expect(list).toHaveBeenCalledWith(ctx, expect.objectContaining(scope));
    for (const patch of [{ filename: 'trace.exe' }, { contentBase64: Buffer.alloc(MAX_ATTACHMENT_BYTES + 1).toString('base64') }]) {
      await expect(uploadTestEvidence(ctx, resourceManager, { ...input, ...patch })).rejects.toThrow();
    }
    const policy = bindings.domains.get(scope.domain)!;
    const auth = { userId: '71', roles: ['rd_engineer'], source: 'session', action: 'register' } as const;
    const file = { ...scope, filename: 'a.log', sizeBytes: 3, mimeType: 'text/plain', visibility: 'domain' } as const;
    expect(await policy.canAccess(auth, file)).toBe(true);
    expect(await policy.canAccess({ ...auth, roles: ['viewer'] }, file)).toBe(false);
    expect(await policy.canAccess({ ...auth, source: 'mcp' }, file)).toBe(false);
    await expect(policy.canAccess({ ...auth, userId: '72', roles: ['rd_member'] }, file))
      .rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN' });
    unregister();
    expect(bindings.domains.has(scope.domain)).toBe(false);
  });

  it('records step results using the existing MCP write transaction', async () => {
    const { db, rows, seedRun } = setup();
    seedRun();
    const tool = extendedDomainTools.find(t => t.name === 'test_run_record')!;
    const result = await tool.execute(db, { runId: 9, result: 'fail', expectedLockVersion: 1,
      stepResults: [{ stepIndex: 0, measuredValue: 2 }] }, {
      keyId: 'fixture', keyPrefix: '', keyName: '', userId: '71', numericUserId: 71, displayName: '测试成员',
      roles: ['rd_engineer'], canRead: true, canWrite: true, canWriteProduct: false, canViewFinancials: false, canManageTeam: false,
    }, new AbortController().signal);
    expect(result.data).toMatchObject({ run: { stepResultsJson: [{ deviation: -1 }] } });
    expect(rows('rd_mcp_audit_logs')).toHaveLength(1);
    expect(db._getTxCount()).toBe(1);
  });
});

describe('report and rule-based review', () => {
  it('compares rounds and considers severe issues from earlier rounds at the exact release threshold', async () => {
    const { db, rows, seedRun } = setup();
    seedRun();
    rows('rd_test_plans')[0].current_round = 2;
    rows('rd_test_plan_rounds').push({ plan_id: 1, round_no: 1, fw_version: 'F2' },
      { plan_id: 1, round_no: 2, fw_version: 'F3' });
    Object.assign(rows('rd_test_plan_runs')[0], { result: 'fail', linked_issue_id: 3 });
    rows('rd_ipd_issues').push({ id: 3, project_id: 'A', severity: 'S0', status: 'open' });
    for (let i = 0; i < 20; i++) {
      rows('rd_test_cases').push({ id: 20 + i, deleted_at: null, project_id: 'A' });
      rows('rd_test_plan_runs').push({ plan_id: 1, round_no: 2, case_id: 20 + i, result: i ? 'pass' : 'blocked' });
    }
    const report = () => getTestPlanFullReport(db, 1);
    expect(await report()).toMatchObject({ plan: { passRate: 95, fwVersion: 'F3' },
      rounds: [{ fwVersion: 'F2', summary: { passRate: 0 } }, { passRateDelta: 95 }],
      releaseRecommendation: { eligible: false, blockingCount: 1 } });
    rows('rd_ipd_issues')[0].severity = 'S2';
    expect((await report()).releaseRecommendation.eligible).toBe(true);
    Object.assign(rows('rd_ipd_issues')[0], { severity: 'S1', status: 'closed' });
    expect((await report()).openIssues).toEqual([]);
    rows('rd_test_plan_runs')[2].result = 'fail';
    expect((await report()).releaseRecommendation.eligible).toBe(false);
    expect((await report()).signOff).toHaveLength(3);
  });

  it('scopes report, import, review and adoption to visible projects', async () => {
    const { rows, seedRun, scoped } = setup();
    seedRun();
    rows('rd_test_plans').push({ id: 2, project_id: 'B' });
    expect((await getTestPlanFullReport(scoped, 1)).plan.projectId).toBe('A');
    expect((await runTestCaseAiReview(scoped, {})).summary.requirements).toBe(1);
    await expect(getTestPlanFullReport(scoped, 2)).rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN' });
    await expect(runTestCaseAiReview(scoped, { projectId: 'B' })).rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN' });
    await expect(parseAndImportTestCases(scoped, { ...csv(line), projectId: 'B' }, actor))
      .rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN' });
    await expect(adoptTestCaseAiFindings(scoped, { projectId: 'B', items: [{ title: '测试', steps: [sample] }] }, actor))
      .rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN' });
  });

  it('detects missing scenarios and vague expectations, supports idempotent single and batch adoption', async () => {
    const { db, rows, seedRun } = setup();
    seedRun();
    rows('rd_test_cases')[0].steps_json = [{ step: '读取', expected: '正常' }];
    rows('rd_ipd_requirements').push({ id: 13, req_code: 'R3', project_id: 'A', title: '上电' });
    const review = await runTestCaseAiReview(db, { planId: 1 });
    expect(review.coverageRate).toBe(50);
    expect(review.score).toBeLessThan(100);
    expect(review.findings.map(f => f.kind)).toEqual(expect.arrayContaining([
      'coverage', 'boundary', 'recovery', 'firmware', 'preconditions', 'expected',
    ]));
    expect((await runTestCaseAiReview(db, { projectId: 'A', suiteId: 99 })).coverageRate).toBe(0);
    const adopt = (items: unknown[]) => adoptTestCaseAiFindings(db, { projectId: 'A', items }, actor);
    expect((await adopt([review.findings[0]])).createdCount).toBe(1);
    expect((await adopt(review.findings.map(f => f.draft))).createdCount).toBe(review.findings.length - 1);
    expect((await adopt(review.findings)).createdCount).toBe(0);
    expect(rows('rd_test_cases').slice(1).every(c => c.source === 'ai_adopted' && c.project_id === 'A')).toBe(true);
    expect((await runTestCaseAiReview(db, { projectId: 'A' })).coverageRate).toBe(100);
    await expect(adopt([{ ...review.findings[0].draft, title: ['fixture', 'invalid.test'].join('@') }]))
      .rejects.toMatchObject({ code: 'PII_REJECTED' });
  });

  it('requires a session for all routes and verified writer roles for the new mutations', async () => {
    const { db } = setup();
    db._rolesUsers.push({ userId: '72', roleName: 'rd_viewer' }, { userId: '73', roleName: 'mcp_readonly' });
    const handlers = createTestMgmtActions(db);
    async function invoke(name: TestMgmtActionName, currentUser?: object) {
      const ctx: any = { db, state: { currentUser }, action: { params: {} }, headers: { 'x-role': 'admin' },
        request: { method: 'POST', query: {}, body: {} } };
      await handlers[name](ctx, async () => {});
      return ctx.status;
    }
    expect(Object.keys(handlers).sort()).toEqual([...ALL_TEST_MGMT_ACTION_NAMES].sort());
    expect(new Set(ALL_TEST_MGMT_ACTION_NAMES).size).toBe(28);
    for (const name of ALL_TEST_MGMT_ACTION_NAMES) {
      expect(await invoke(name)).toBe(401);
      expect(await invoke(name, { id: 'guest', isGuest: true })).toBe(401);
      if (name !== 'testCasesBatchDelete') expect(name).not.toMatch(/delete|remove|destroy/i);
    }
    for (const name of TEST_MGMT_EXTENDED_WRITE_ACTION_NAMES) {
      for (const id of ['72', '73']) expect(await invoke(name, { id, roles: ['admin'] })).toBe(403);
    }
  });

  it('mounts all actions under login and policy checks with live reads and targeted invalidations', () => {
    const { db } = setup();
    const handlers = createTestMgmtActions(db);
    const writes = ['testCasesBatchImport', 'testCaseAiReviewAdopt', 'testPlanRunEvidenceUpload'] as const;
    expect(TEST_MGMT_EXTENDED_WRITE_ACTION_NAMES).toEqual(writes);
    for (const name of [...TEST_MGMT_LIVE_READ_ACTION_NAMES, ...writes]) {
      expect(LOGGED_IN_ACTIONS).toContain(name);
      expect(PLM_POLICY_ACTIONS.has(name)).toBe(true);
      expect(handlers[name]).toBeTypeOf('function');
    }
    for (const name of TEST_MGMT_LIVE_READ_ACTION_NAMES) {
      expect(isReadOnlyAction(name)).toBe(true);
      expect(CACHED_READ_ACTION_SPECS[name]).toBeUndefined();
    }
    for (const name of writes) expect(WRITE_INVALIDATION_NAMESPACES[name]).toContain('tests');
  });
});
