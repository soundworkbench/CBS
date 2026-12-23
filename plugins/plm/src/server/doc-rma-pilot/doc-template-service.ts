import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  DOC_CATEGORIES,
  DOC_PREFIX_REGEX,
  DOC_TEMPLATE_STATUSES,
  formatControlledDocNo,
  type AllocateDocNoResult,
  type DefaultDocTemplateSpec,
  type DocCategory,
  type DocNumberSequenceRecord,
  type DocTemplateListFilter,
  type DocTemplateListResponse,
  type DocTemplateRecord,
  type DocTemplateStatus,
} from '../../shared/doc-rma-pilot/index';
import { isPostgresDb } from '../sap-plm-service';
import {
  assertCasAffectedOne,
  assertDocRmaWriteAuthorized,
  assertDocTemplateAdminAuthorized,
  assertNoContactPii,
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

const TEMPLATE_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,79}$/;

/**
 * Six built-in example controlled R&D document templates.
 */
export const DEFAULT_DOC_TEMPLATES: readonly DefaultDocTemplateSpec[] = [
  {
    template_code: 'TPL-LAB-SPEC-01',
    doc_category: 'spec',
    name: '产品规格',
    prefix: 'LAB-SPEC',
    stage_code: 'PDCP',
    version: 'V1.0',
    template_outline_md: '# 1. 目的\n# 2. 范围\n# 3. 核验记录',
  },
  {
    template_code: 'TPL-LAB-HLD-01',
    doc_category: 'design',
    name: '系统设计',
    prefix: 'LAB-HLD',
    stage_code: 'TR2',
    version: 'V1.0',
    template_outline_md: '# 1. 目的\n# 2. 范围\n# 3. 核验记录',
  },
  {
    template_code: 'TPL-LAB-TEST-01',
    doc_category: 'test_plan',
    name: '测试计划',
    prefix: 'LAB-TEST',
    stage_code: 'TR4A',
    version: 'V1.0',
    template_outline_md: '# 1. 目的\n# 2. 范围\n# 3. 核验记录',
  },
  {
    template_code: 'TPL-LAB-RPT-01',
    doc_category: 'test_report',
    name: '验证报告',
    prefix: 'LAB-RPT',
    stage_code: 'TR5',
    version: 'V1.0',
    template_outline_md: '# 1. 目的\n# 2. 范围\n# 3. 核验记录',
  },
  {
    template_code: 'TPL-LAB-SOP-01',
    doc_category: 'sop',
    name: '操作规程',
    prefix: 'LAB-SOP',
    stage_code: 'TR5',
    version: 'V1.0',
    template_outline_md: '# 1. 目的\n# 2. 范围\n# 3. 核验记录',
  },
  {
    template_code: 'TPL-LAB-FMEA-01',
    doc_category: 'fmea',
    name: '失效分析',
    prefix: 'LAB-FMEA',
    stage_code: 'TR3',
    version: 'V1.0',
    template_outline_md: '# 1. 目的\n# 2. 范围\n# 3. 核验记录',
  },
];

const DocTemplateUpsertSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  template_code: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .refine((s) => TEMPLATE_CODE_RE.test(s), '模板编号须为 2-80 位大写字母、数字、下划线或短横线'),
  doc_category: z.enum(DOC_CATEGORIES),
  name: z.string().trim().min(2, '模板名称至少 2 个字符').max(180),
  prefix: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .refine((s) => DOC_PREFIX_REGEX.test(s), '编号前缀须以大写字母开头，仅含大写字母/数字/短横线（如 LAB-SPEC）'),
  stage_code: z.string().trim().min(1, '请填写适用 IPD 阶段').max(32),
  template_outline_md: z.string().max(16000).optional().default(''),
  version: z.string().trim().min(1).max(32).optional().default('V1.0'),
  status: z.enum(DOC_TEMPLATE_STATUSES).optional().default('active'),
  expected_lock_version: z.coerce.number().int().positive().optional(),
});

const AllocateDocNoSchema = z.object({
  template_id: z.coerce.number().int().positive().optional(),
  template_code: z.string().trim().min(1).max(80).optional(),
  prefix: z.string().trim().min(2).max(24).optional(),
  year_num: z.coerce.number().int().min(2020).max(2099).optional(),
});

function getTemplatesModel(db: Database) {
  const col = db.getCollection('rd_doc_templates');
  if (!col?.model) {
    throw new DocRmaPilotError('COLLECTION_MISSING', 500, 'rd_doc_templates 数据表尚未注册');
  }
  return col.model;
}

function getSequencesModel(db: Database) {
  const col = db.getCollection('rd_doc_number_sequences');
  if (!col?.model) {
    throw new DocRmaPilotError('COLLECTION_MISSING', 500, 'rd_doc_number_sequences 数据表尚未注册');
  }
  return col.model;
}

export function getDefaultDocTemplates(): DefaultDocTemplateSpec[] {
  return DEFAULT_DOC_TEMPLATES.map((t) => ({ ...t }));
}

export function mapDocTemplateRow(raw: Record<string, any>): DocTemplateRecord {
  return {
    id: Number(raw.id ?? 0),
    template_code: String(raw.template_code ?? ''),
    doc_category: (raw.doc_category || 'spec') as DocCategory,
    name: String(raw.name ?? ''),
    prefix: String(raw.prefix ?? ''),
    stage_code: String(raw.stage_code ?? 'PDCP'),
    template_outline_md: String(raw.template_outline_md ?? ''),
    version: String(raw.version ?? 'V1.0'),
    status: (raw.status || 'active') as DocTemplateStatus,
    lock_version: Number(raw.lock_version ?? 1),
    created_by_name: String(raw.created_by_name ?? '研发构建工程师'),
    created_at: toIsoString(raw.created_at ?? raw.createdAt),
    updated_at: toIsoString(raw.updated_at ?? raw.updatedAt),
  };
}

export function mapDocSequenceRow(raw: Record<string, any>): DocNumberSequenceRecord {
  return {
    id: Number(raw.id ?? 0),
    prefix: String(raw.prefix ?? ''),
    year_num: Number(raw.year_num ?? 0),
    last_seq: Number(raw.last_seq ?? 0),
    updated_at: toIsoString(raw.updated_at ?? raw.updatedAt),
  };
}

function createZeroCategoryCounts(): Record<DocCategory, number> {
  const counts = {} as Record<DocCategory, number>;
  for (const c of DOC_CATEGORIES) counts[c] = 0;
  return counts;
}

export async function listDocTemplates(
  db: Database,
  filter: DocTemplateListFilter = {},
): Promise<DocTemplateListResponse> {
  const tplModel = getTemplatesModel(db);
  const seqCol = db.getCollection('rd_doc_number_sequences');
  const [tplRows, seqRows] = await Promise.all([
    tplModel.findAll({ order: [['id', 'ASC']] }),
    seqCol?.model ? seqCol.model.findAll({ order: [['year_num', 'DESC'], ['prefix', 'ASC']] }) : [],
  ]);

  const all = tplRows.map((r: any) => mapDocTemplateRow(toPlain(r)));
  const sequences = (seqRows as any[]).map((r) => mapDocSequenceRow(toPlain(r)));

  const q = (filter.q ?? '').trim().toLowerCase();
  const status = (filter.status ?? '').trim();
  const stageCode = (filter.stage_code ?? '').trim().toUpperCase();
  const docCategory = (filter.doc_category ?? '').trim();

  const baseScoped = all.filter((tpl) => {
    if (status && status !== 'ALL' && tpl.status !== status) return false;
    if (stageCode && tpl.stage_code.toUpperCase() !== stageCode) return false;
    if (q) {
      const hit =
        tpl.template_code.toLowerCase().includes(q) ||
        tpl.name.toLowerCase().includes(q) ||
        tpl.prefix.toLowerCase().includes(q) ||
        tpl.stage_code.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  const countsByCategory = createZeroCategoryCounts();
  for (const item of baseScoped) {
    if (item.doc_category in countsByCategory) {
      countsByCategory[item.doc_category] += 1;
    }
  }

  const rows = baseScoped.filter((tpl) => {
    if (docCategory && docCategory !== 'ALL' && tpl.doc_category !== docCategory) return false;
    return true;
  });

  return {
    rows,
    total: rows.length,
    countsByCategory,
    sequences,
    defaultTemplates: getDefaultDocTemplates(),
  };
}

export async function seedDefaultDocTemplates(
  db: Database,
  actor: DocRmaPilotActor,
): Promise<{ inserted: number; skipped: number; rows: DocTemplateRecord[] }> {
  assertDocTemplateAdminAuthorized(actor, '初始化默认受控文档模板');
  const model = getTemplatesModel(db);

  return runInTransaction(db, async (tx) => {
    const existingRows = await model.findAll({ ...buildLockTxOpts(tx) });
    const existingCodes = new Set(existingRows.map((r: any) => String(toPlain(r).template_code).toUpperCase()));
    const nowIso = new Date().toISOString();
    let inserted = 0;
    let skipped = 0;
    const createdRecords: DocTemplateRecord[] = [];

    for (const spec of DEFAULT_DOC_TEMPLATES) {
      if (existingCodes.has(spec.template_code.toUpperCase())) {
        skipped += 1;
        continue;
      }
      try {
        const created = await model.create(
          {
            template_code: spec.template_code,
            doc_category: spec.doc_category,
            name: spec.name,
            prefix: spec.prefix,
            stage_code: spec.stage_code,
            template_outline_md: spec.template_outline_md,
            version: spec.version,
            status: 'active',
            lock_version: 1,
            created_by_name: actor.name,
            created_at: nowIso,
            updated_at: nowIso,
          },
          buildTxOpts(tx),
        );
        inserted += 1;
        createdRecords.push(mapDocTemplateRow(toPlain(created)));
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          skipped += 1;
          continue;
        }
        throw err;
      }
    }

    return { inserted, skipped, rows: createdRecords };
  });
}

export async function upsertDocTemplate(
  db: Database,
  input: unknown,
  actor: DocRmaPilotActor,
): Promise<DocTemplateRecord> {
  assertDocTemplateAdminAuthorized(actor, '维护受控研发文档模板');

  const parsed = DocTemplateUpsertSchema.safeParse(input);
  if (!parsed.success) {
    throw new DocRmaPilotError('INVALID_DOC_TEMPLATE', 400, '受控文档模板参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const cleanName = sanitizePlainText(data.name);
  const cleanOutline = sanitizePlainText(data.template_outline_md ?? '');
  assertNoContactPii(cleanName, '模板名称');
  assertNoContactPii(cleanOutline, '模板章节大纲');

  const model = getTemplatesModel(db);

  return runInTransaction(db, async (tx) => {
    const nowIso = new Date().toISOString();

    if (data.id === undefined) {
      const dup = await model.findOne({
        where: { template_code: data.template_code },
        ...buildLockTxOpts(tx),
      });
      if (dup) {
        throw new DocRmaPilotError(
          'DUPLICATE_TEMPLATE_CODE',
          409,
          `受控模板编号已存在：${data.template_code}`,
          { template_code: data.template_code },
        );
      }

      const created = await model.create(
        {
          template_code: data.template_code,
          doc_category: data.doc_category,
          name: cleanName,
          prefix: data.prefix,
          stage_code: data.stage_code.toUpperCase(),
          template_outline_md: cleanOutline,
          version: data.version,
          status: data.status,
          lock_version: 1,
          created_by_name: actor.name,
          created_at: nowIso,
          updated_at: nowIso,
        },
        buildTxOpts(tx),
      );
      return mapDocTemplateRow(toPlain(created));
    }

    const existingRow = await model.findOne({
      where: { id: data.id },
      ...buildLockTxOpts(tx),
    });
    if (!existingRow) {
      throw new DocRmaPilotError('DOC_TEMPLATE_NOT_FOUND', 404, `未找到受控文档模板 #${data.id}`);
    }
    const existing = toPlain(existingRow);
    const currentLock = Number(existing.lock_version ?? 1);
    if (data.expected_lock_version === undefined || data.expected_lock_version !== currentLock) {
      throw new DocRmaPilotError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `受控文档模板 ${existing.template_code} 已被并发修改，请刷新后重试`,
        { id: data.id, currentLockVersion: currentLock, expectedLockVersion: data.expected_lock_version },
      );
    }

    if (existing.template_code !== data.template_code) {
      const conflict = await model.findOne({
        where: { template_code: data.template_code },
        ...buildLockTxOpts(tx),
      });
      if (conflict && Number(toPlain(conflict).id) !== data.id) {
        throw new DocRmaPilotError(
          'DUPLICATE_TEMPLATE_CODE',
          409,
          `受控模板编号已被占用：${data.template_code}`,
        );
      }
    }

    const nextLock = currentLock + 1;
    const updateRes = await model.update(
      {
        template_code: data.template_code,
        doc_category: data.doc_category,
        name: cleanName,
        prefix: data.prefix,
        stage_code: data.stage_code.toUpperCase(),
        template_outline_md: cleanOutline,
        version: data.version,
        status: data.status,
        lock_version: nextLock,
        updated_at: nowIso,
      },
      {
        where: { id: data.id, lock_version: currentLock },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(updateRes, `受控文档模板 ${data.template_code}`, currentLock);

    const updated = await model.findOne({ where: { id: data.id }, ...buildTxOpts(tx) });
    return mapDocTemplateRow(toPlain(updated));
  });
}

/**
 * Concurrency-safe controlled document number allocator.
 * Uses PostgreSQL `pg_advisory_xact_lock` + `SELECT ... FOR UPDATE` + CAS increment
 * inside an atomic transaction so concurrent requests NEVER receive duplicate numbers.
 */
export async function allocateControlledDocNo(
  db: Database,
  input: unknown,
  actor: DocRmaPilotActor,
  nowMs = Date.now(),
): Promise<AllocateDocNoResult> {
  assertDocRmaWriteAuthorized(actor, '领取受控文档编号');

  const parsed = AllocateDocNoSchema.safeParse(input);
  if (!parsed.success) {
    throw new DocRmaPilotError('INVALID_ALLOCATE_PARAMS', 400, '受控文档领号参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const data = parsed.data;
  const yearNum = data.year_num ?? new Date(nowMs).getUTCFullYear();
  const tplModel = getTemplatesModel(db);
  const seqModel = getSequencesModel(db);
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await runInTransaction(db, async (tx) => {
        let resolvedTpl: DocTemplateRecord | null = null;
        if (data.template_id !== undefined || data.template_code) {
          const tplRow =
            data.template_id !== undefined
              ? await tplModel.findOne({ where: { id: data.template_id }, ...buildLockTxOpts(tx) })
              : await tplModel.findOne({
                  where: { template_code: data.template_code!.toUpperCase() },
                  ...buildLockTxOpts(tx),
                });
          if (!tplRow) {
            throw new DocRmaPilotError('DOC_TEMPLATE_NOT_FOUND', 404, '未找到指定的受控文档模板');
          }
          resolvedTpl = mapDocTemplateRow(toPlain(tplRow));
          if (resolvedTpl.status !== 'active') {
            throw new DocRmaPilotError(
              'TEMPLATE_DEPRECATED',
              409,
              `受控模板 ${resolvedTpl.template_code} 已废止，禁止继续领取新文档编号`,
              { template_code: resolvedTpl.template_code, status: resolvedTpl.status },
            );
          }
        } else if (data.prefix) {
          const prefixCandidate = data.prefix.trim().toUpperCase();
          if (!DOC_PREFIX_REGEX.test(prefixCandidate)) {
            throw new DocRmaPilotError(
              'INVALID_DOC_PREFIX',
              400,
              `文档编号前缀格式不合法：${prefixCandidate}（示例：LAB-SPEC）`,
            );
          }
          const matchedRows = await tplModel.findAll({
            where: { prefix: prefixCandidate },
            ...buildLockTxOpts(tx),
          });
          if (matchedRows.length === 0) {
            throw new DocRmaPilotError(
              'DOC_TEMPLATE_NOT_FOUND',
              404,
              `编号前缀 ${prefixCandidate} 未绑定受控文档模板，禁止绕过模板直接领号`,
              { prefix: prefixCandidate },
            );
          }
          const mapped = matchedRows.map((r: any) => mapDocTemplateRow(toPlain(r)));
          const activeTpl = mapped.find((t) => t.status === 'active');
          if (!activeTpl) {
            throw new DocRmaPilotError(
              'TEMPLATE_DEPRECATED',
              409,
              `编号前缀 ${prefixCandidate} 对应的受控模板均已废止，禁止继续领取新文档编号`,
              { prefix: prefixCandidate },
            );
          }
          resolvedTpl = activeTpl;
        } else {
          throw new DocRmaPilotError(
            'MISSING_PREFIX_OR_TEMPLATE',
            400,
            '请指定受控文档模板 (template_id / template_code) 或已绑定有效模板的编号前缀 (prefix)',
          );
        }

        const resolvedPrefix = resolvedTpl.prefix.toUpperCase();
        if (!DOC_PREFIX_REGEX.test(resolvedPrefix)) {
          throw new DocRmaPilotError('INVALID_DOC_PREFIX', 400, `文档编号前缀格式不合法：${resolvedPrefix}`);
        }

        if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
          const [lockKeyA, lockKeyB] = computeAdvisoryLockPair(
            'rd_doc_number_sequences',
            `${resolvedPrefix}:${yearNum}`,
          );
          await db.sequelize.query('SELECT pg_advisory_xact_lock($1, $2)', {
            bind: [lockKeyA, lockKeyB],
            transaction: tx as any,
          });
        }

        const nowIso = new Date(nowMs).toISOString();
        const seqRow = await seqModel.findOne({
          where: { prefix: resolvedPrefix, year_num: yearNum },
          ...buildLockTxOpts(tx),
        });

        let allocatedSeq = 1;
        if (!seqRow) {
          await seqModel.create(
            { prefix: resolvedPrefix, year_num: yearNum, last_seq: 1, updated_at: nowIso },
            buildTxOpts(tx),
          );
        } else {
          const plain = toPlain(seqRow);
          const prevSeq = Number(plain.last_seq ?? 0);
          allocatedSeq = prevSeq + 1;
          const updateRes = await seqModel.update(
            { last_seq: allocatedSeq, updated_at: nowIso },
            { where: { id: plain.id, last_seq: prevSeq }, ...buildTxOpts(tx) },
          );
          assertCasAffectedOne(updateRes, `编号序列 ${resolvedPrefix}-${yearNum}`, prevSeq);
        }

        return {
          doc_no: formatControlledDocNo(resolvedPrefix, yearNum, allocatedSeq),
          prefix: resolvedPrefix,
          year_num: yearNum,
          seq: allocatedSeq,
          template_id: resolvedTpl.id,
          template_code: resolvedTpl.template_code,
          template_name: resolvedTpl.name,
          allocated_by_name: actor.name,
          allocated_at: nowIso,
        };
      });
    } catch (err) {
      if (isUniqueConstraintError(err) && attempt < maxAttempts) {
        // Exit the failed/aborted PG transaction cleanly and retry in a fresh transaction
        continue;
      }
      throw err;
    }
  }
  throw new DocRmaPilotError('DOC_SEQ_CONFLICT', 409, '受控文档编号并发冲突，请重试');
}

export async function listDocNumberSequences(
  db: Database,
  filter: { prefix?: string; year_num?: number } = {},
): Promise<{ rows: DocNumberSequenceRecord[]; total: number }> {
  const model = getSequencesModel(db);
  const allRows = await model.findAll({ order: [['year_num', 'DESC'], ['prefix', 'ASC']] });
  const prefix = (filter.prefix ?? '').trim().toUpperCase();
  const rows = allRows
    .map((r: any) => mapDocSequenceRow(toPlain(r)))
    .filter((item) => {
      if (prefix && item.prefix.toUpperCase() !== prefix) return false;
      if (filter.year_num !== undefined && item.year_num !== filter.year_num) return false;
      return true;
    });
  return { rows, total: rows.length };
}
