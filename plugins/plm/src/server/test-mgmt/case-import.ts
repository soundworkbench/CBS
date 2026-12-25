import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { allocationCodes, projectScope } from '../project-scope';
import { IMPORT_HEADERS, parseTestCasesFile } from './excel-codec';
import {
  assertTestMgmtWriteAccess, assertTestMgmtZeroPii, auditTestWrite, nextSeqNumber,
  requireModel, runInTestTx, TestMgmtError, toPlainRow, txOpts, type TestMgmtActor,
} from './errors';
import { TestCaseCreateSchema } from './types';

const importSchema = z.object({
  filename: z.string().trim().min(1).max(255), contentBase64: z.string(),
  defaultSuiteId: z.number().int().positive().safe().nullish(),
  projectId: z.string().trim().min(1).max(128).nullish(), dryRun: z.boolean().default(true),
}).strict();
type CaseData = z.infer<typeof TestCaseCreateSchema>;

export function caseValues(data: CaseData, caseCode: string, actor: TestMgmtActor,
  source: 'manual' | 'excel_import' | 'ai_adopted') {
  const now = new Date();
  return {
    case_code: caseCode, source, deleted_at: null, project_id: data.projectId ?? null, suite_id: data.suiteId ?? null,
    title: data.title, case_type: data.caseType, priority: data.priority, status: data.status,
    preconditions: data.preconditions, steps_json: data.steps ?? data.stepsJson ?? [],
    linked_req_ids: [...new Set(data.linkedReqIds)], owner_role: data.ownerRole,
    lock_version: 1, created_by: actor.userId, created_at: now, updated_at: now,
  };
}

export async function projectRequirements(db: Database, projectId?: string | null, tx?: unknown) {
  await projectScope(db)?.requireProject(projectId);
  if (!projectId) return;
  const rows: unknown[] = await requireModel(db, 'rd_ipd_requirements').findAll({
    where: { project_id: projectId }, attributes: ['id', 'req_code'], ...txOpts(tx),
  });
  return new Set(rows.map(toPlainRow).flatMap(r => [String(r.id), String(r.req_code ?? '').toLowerCase()]));
}

export function checkLinks(ids: string[], allowed?: Set<string>) {
  if (allowed && ids.some(id => !allowed.has(id.toLowerCase()))) {
    throw new TestMgmtError('INVALID_REQUIREMENT', 400, '关联需求编号不属于所选项目');
  }
}

function parseCase(cells: string[], projectId?: string | null) {
  assertTestMgmtZeroPii(cells, '导入用例');
  const [path, title, caseType, priority, preconditions, actions, expected, links, ownerRole] = cells;
  if (cells.slice(IMPORT_HEADERS.length).some(Boolean)) throw new TestMgmtError('EXTRA_COLUMNS', 400, '存在多余列');
  for (const i of [1, 2, 3, 5, 6]) {
    if (!cells[i]) throw new TestMgmtError('REQUIRED_FIELD', 400, IMPORT_HEADERS[i] + '不能为空');
  }
  const parts = path ? path.split('/').map(v => v.trim()) : [];
  if (parts.length > 16 || parts.some(v => !v || v.length > 200 || v === '.' || v === '..')) {
    throw new TestMgmtError('INVALID_PATH', 400, '目录路径无效');
  }
  const lines = actions.split(/\r\n?|\n/);
  const results = expected.split(/\r\n?|\n/);
  const steps = lines.length === results.length
    ? lines.map((step, i) => ({ step, expected: results[i] })) : [{ step: actions, expected }];
  if (steps.some(s => !s.expected.trim())) throw new TestMgmtError('INVALID_STEP', 400, '每步必须有预期结果');
  const parsed = TestCaseCreateSchema.safeParse({
    projectId, title, caseType, priority, preconditions, steps, ownerRole: ownerRole || undefined,
    linkedReqIds: links?.split(/[,，;；\s]+/).filter(Boolean),
  });
  if (!parsed.success) {
    const field = parsed.error.issues[0].path[0];
    const label = field === 'caseType' ? '测试类型' : field === 'priority' ? '优先级' : String(field);
    throw new TestMgmtError('INVALID_TEST_CASE', 400, label + '格式或长度无效');
  }
  return { parts, data: parsed.data };
}

export async function parseAndImportTestCases(db: Database, input: unknown, actor: TestMgmtActor) {
  assertTestMgmtWriteAccess(actor, '导入用例');
  const parsed = importSchema.safeParse(input);
  if (!parsed.success) throw new TestMgmtError('INVALID_IMPORT', 400, '导入参数无效');
  const { contentBase64, filename, projectId, defaultSuiteId, dryRun } = parsed.data;
  assertTestMgmtZeroPii({ projectId, filename }, '导入用例');
  await projectScope(db)?.requireProject(projectId);
  const records = await parseTestCasesFile(filename, contentBase64);
  return runInTestTx(db, async tx => {
    const opts = txOpts(tx);
    const suites = requireModel(db, 'rd_test_suites');
    const existing: Record<string, any>[] = (await suites.findAll(opts)).map(toPlainRow);
    if (defaultSuiteId && !existing.some(r => Number(r.id) === defaultSuiteId)) {
      throw new TestMgmtError('TEST_SUITE_NOT_FOUND', 404, '默认目录不存在');
    }
    const allowed = await projectRequirements(db, projectId, tx);
    const index = new Map<string, number>();
    for (const suite of existing) {
      const key = (suite.parent_id ?? 0) + '/' + suite.name;
      index.set(key, index.has(key) ? 0 : Number(suite.id));
    }
    const pending: { id: number; parentId: number | null; name: string }[] = [];
    const valid: CaseData[] = [];
    const errors: { rowNumber: number; reason: string }[] = [];
    const rows = records.map(({ rowNumber, cells }) => {
      try {
        const { parts, data } = parseCase(cells, projectId);
        checkLinks(data.linkedReqIds, allowed);
        let suiteId = parts.length ? null : defaultSuiteId ?? null;
        for (const name of parts) {
          const key: string = (suiteId ?? 0) + '/' + name;
          const match = index.get(key);
          if (match === 0) throw new TestMgmtError('AMBIGUOUS_SUITE', 400, '存在同名目录，请先消除歧义');
          if (match === undefined) {
            const id = -pending.length - 1;
            pending.push({ id, parentId: suiteId, name });
            index.set(key, id);
            suiteId = id;
          } else suiteId = match;
        }
        valid.push({ ...data, suiteId });
        return { rowNumber, valid: true, title: data.title, path: parts.join('/'),
          suiteId: suiteId && suiteId < 0 ? null : suiteId, createSuite: (suiteId ?? 0) < 0 };
      } catch (error) {
        if (!(error instanceof TestMgmtError)) throw error;
        const detail = { rowNumber, reason: error.message };
        errors.push(detail);
        return { ...detail, valid: false };
      }
    });
    const result = { dryRun, total: rows.length, validCount: valid.length, errors, rows, importedCount: 0 };
    if (dryRun) return result;
    if (errors.length) throw new TestMgmtError('INVALID_IMPORT_ROWS', 400, '请修正导入错误后重试', { errors });
    const ids = new Map<number, number>();
    const resolve = (id?: number | null) => id && id < 0 ? ids.get(id)! : id ?? null;
    let suiteNo = nextSeqNumber(existing.map(s => s.suite_code), /^TS-(\d+)$/);
    for (const entry of pending) {
      const created = await suites.create({
        suite_code: 'TS-' + String(suiteNo++).padStart(4, '0'), parent_id: resolve(entry.parentId),
        name: entry.name, product_line: '', standard_tag: '', sort_order: 0, created_by: actor.userId,
        created_at: new Date(), updated_at: new Date(),
      }, opts);
      ids.set(entry.id, Number(toPlainRow(created).id));
    }
    const codes = await allocationCodes(db, 'rd_test_cases', 'case_code', opts);
    let caseNo = nextSeqNumber(codes, /^TC-(\d+)$/);
    const values = valid.map(data => caseValues({ ...data, suiteId: resolve(data.suiteId) },
      'TC-' + String(caseNo++).padStart(4, '0'), actor, 'excel_import'));
    const cases = requireModel(db, 'rd_test_cases');
    if (cases.bulkCreate) await cases.bulkCreate(values, opts);
    else for (const value of values) await cases.create(value, opts);
    await auditTestWrite(db, tx, actor, 'testCasesBatchImport', {
      projectId, count: values.length, suiteCount: pending.length,
    });
    return { ...result, importedCount: values.length, createdSuiteCount: pending.length };
  });
}
