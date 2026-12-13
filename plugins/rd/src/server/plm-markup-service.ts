import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type {
  PlmFileMarkup,
  PlmFileMarkupsListResponse,
  PlmFileMarkupToIssueResponse,
  PlmMarkupAnchor,
  PlmMarkupCamera,
  PlmMarkupCategory,
  PlmMarkupStatus,
} from '../shared/plm/index';
import type { WorkbenchActor } from './auth-helpers';
import { createQualityIssue } from './plm-p2p3-service';
import { PlmServiceError, toIso, toPlain } from './plm-service';
import { isPostgresDb, runPgSelect } from './sap-plm-service';

const MarkupCategorySchema = z.enum(['设计问题', '尺寸核对', '装配干涉', '工艺建议']);
const MarkupStatusSchema = z.enum(['open', 'resolved']);

const FiniteNumberSchema = z.number().finite().min(-1e6).max(1e6);

const AnchorSchema = z
  .object({
    x: FiniteNumberSchema,
    y: FiniteNumberSchema,
    z: FiniteNumberSchema,
  })
  .strict();

const Vec3TupleSchema = z.tuple([FiniteNumberSchema, FiniteNumberSchema, FiniteNumberSchema]);

const CameraSchema = z
  .object({
    pos: Vec3TupleSchema,
    target: Vec3TupleSchema,
  })
  .strict();

export const MarkupCreateSchema = z
  .object({
    fileId: z.string().trim().min(1).max(80),
    sapCode: z.string().trim().max(80).optional(),
    title: z.string().trim().min(1).max(160),
    comment: z.string().trim().max(1000).optional(),
    category: MarkupCategorySchema,
    anchor: AnchorSchema,
    camera: CameraSchema,
  })
  .strict();

export const MarkupUpdateSchema = z
  .object({
    markupNo: z.string().trim().min(1).max(64),
    status: MarkupStatusSchema.optional(),
    title: z.string().trim().min(1).max(160).optional(),
    comment: z.string().trim().max(1000).optional(),
    category: MarkupCategorySchema.optional(),
  })
  .strict();

export const MarkupToIssueSchema = z
  .object({
    markupNo: z.string().trim().min(1).max(64),
    severity: z.enum(['S0致命', 'S1严重', 'S2一般']).optional(),
    stage: z.enum(['EVT', 'DVT', 'PVT', '量产']).optional(),
  })
  .strict();

export const MarkupDeleteSchema = z
  .object({
    markupNo: z.string().trim().min(1).max(64),
  })
  .strict();

function nextSequenceNumber(existingIds: string[], prefixRegex: RegExp): number {
  let maxSeq = 0;
  for (const id of existingIds) {
    const m = prefixRegex.exec(id);
    if (m?.[1]) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return maxSeq + 1;
}

function parseJsonObject<T>(val: unknown, fallback: T): T {
  if (val && typeof val === 'object' && !Array.isArray(val)) return val as T;
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as T;
      }
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function normalizeAnchor(raw: unknown): PlmMarkupAnchor {
  const obj = parseJsonObject<Record<string, unknown>>(raw, { x: 0, y: 0, z: 0 });
  const x = Number(obj.x);
  const y = Number(obj.y);
  const z = Number(obj.z);
  return {
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
    z: Number.isFinite(z) ? z : 0,
  };
}

function normalizeCamera(raw: unknown): PlmMarkupCamera {
  const obj = parseJsonObject<Record<string, unknown>>(raw, {
    pos: [0, 0, 120],
    target: [0, 0, 0],
  });
  const toTuple = (v: unknown, def: [number, number, number]): [number, number, number] => {
    if (Array.isArray(v) && v.length === 3) {
      const nums = v.map(Number);
      if (nums.every((n) => Number.isFinite(n))) {
        return [nums[0]!, nums[1]!, nums[2]!];
      }
    }
    return def;
  };
  return {
    pos: toTuple(obj.pos, [0, 0, 120]),
    target: toTuple(obj.target, [0, 0, 0]),
  };
}

function mapFileMarkupRow(raw: Record<string, any>): PlmFileMarkup {
  return {
    id: Number(raw.id ?? 0),
    markupNo: String(raw.markup_no),
    fileId: String(raw.file_id),
    sapCode: String(raw.sap_code ?? ''),
    title: String(raw.title ?? ''),
    comment: String(raw.comment ?? ''),
    category: (raw.category || '设计问题') as PlmMarkupCategory,
    status: (raw.status === 'resolved' ? 'resolved' : 'open') as PlmMarkupStatus,
    anchor: normalizeAnchor(raw.anchor_json),
    camera: normalizeCamera(raw.camera_json),
    linkedIssueNo: raw.linked_issue_no ? String(raw.linked_issue_no) : null,
    authorUserId: raw.author_user_id ? String(raw.author_user_id) : null,
    authorName: String(raw.author_name ?? ''),
    resolvedByUserId: raw.resolved_by_user_id ? String(raw.resolved_by_user_id) : null,
    resolvedAt: raw.resolved_at ? toIso(raw.resolved_at) : null,
    createdAt: toIso(raw.createdAt ?? raw.created_at ?? new Date()),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at ?? new Date()),
  };
}

export interface ListFileMarkupsFilter {
  fileId?: string;
  sapCode?: string;
  status?: string;
  category?: string;
}

export async function listFileMarkups(
  db: Database,
  filter: ListFileMarkupsFilter = {},
): Promise<PlmFileMarkupsListResponse> {
  const fileId = (filter.fileId ?? '').trim();
  const sapCode = (filter.sapCode ?? '').trim();
  const status = (filter.status ?? '').trim();
  const category = (filter.category ?? '').trim();

  let rawRows: Record<string, any>[] = [];
  if (isPostgresDb(db)) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (fileId) {
      params.push(fileId);
      clauses.push(`file_id = $${params.length}`);
    }
    if (sapCode) {
      params.push(sapCode);
      clauses.push(`sap_code = $${params.length}`);
    }
    if (status && status !== 'ALL') {
      params.push(status);
      clauses.push(`status = $${params.length}`);
    }
    if (category && category !== 'ALL') {
      params.push(category);
      clauses.push(`category = $${params.length}`);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    rawRows = await runPgSelect(
      db,
      `SELECT * FROM rd_plm_file_markups ${whereSql} ORDER BY id ASC LIMIT 500`,
      params,
    );
  } else {
    const col = db.getCollection('rd_plm_file_markups');
    const all = col ? await col.model.findAll({ order: [['id', 'ASC']] }) : [];
    rawRows = all.map(toPlain).filter((r) => {
      if (fileId && String(r.file_id) !== fileId) return false;
      if (sapCode && String(r.sap_code) !== sapCode) return false;
      if (status && status !== 'ALL' && String(r.status) !== status) return false;
      if (category && category !== 'ALL' && String(r.category) !== category) return false;
      return true;
    });
  }

  const items = rawRows.map(mapFileMarkupRow);
  const openCount = items.filter((m) => m.status === 'open').length;
  const resolvedCount = items.filter((m) => m.status === 'resolved').length;
  return {
    total: items.length,
    openCount,
    resolvedCount,
    items,
  };
}

export async function createFileMarkup(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmFileMarkup> {
  const parsed = MarkupCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_MARKUP_INPUT', 400, '3D 批注字段校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;

  const filesCol = db.getCollection('rd_plm_files');
  const fileRow = filesCol
    ? await filesCol.model.findOne({ where: { file_id: data.fileId } })
    : null;
  if (!fileRow) {
    throw new PlmServiceError(
      'VAULT_FILE_NOT_FOUND',
      404,
      `未找到关联的受控图档：${data.fileId}`,
    );
  }
  const filePlain = toPlain(fileRow);
  const resolvedSapCode = (String(filePlain.sap_code ?? '').trim() || data.sapCode?.trim() || '').trim();
  if (!resolvedSapCode) {
    throw new PlmServiceError('INVALID_MARKUP_INPUT', 400, '缺少关联 SAP 料号');
  }

  const model = db.getCollection('rd_plm_file_markups')!.model;
  const existing = (await model.findAll()).map(toPlain);
  const year = new Date(nowMs).toISOString().slice(0, 4);
  const seq = nextSequenceNumber(
    existing.map((r) => String(r.markup_no ?? '')),
    /^MKP-\d{4}-(\d+)$/,
  );
  const markupNo = `MKP-${year}-${String(seq).padStart(3, '0')}`;

  const created = await model.create({
    markup_no: markupNo,
    file_id: data.fileId,
    sap_code: resolvedSapCode,
    title: data.title,
    comment: data.comment?.trim() || '',
    category: data.category,
    status: 'open',
    anchor_json: data.anchor,
    camera_json: data.camera,
    linked_issue_no: null,
    author_user_id: actor.userId,
    author_name: actor.name,
    resolved_by_user_id: null,
    resolved_at: null,
  });

  return mapFileMarkupRow(toPlain(created));
}

export async function updateFileMarkup(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmFileMarkup> {
  const parsed = MarkupUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_MARKUP_UPDATE', 400, '更新 3D 批注参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = db.getCollection('rd_plm_file_markups')!.model;
  const row = await model.findOne({ where: { markup_no: data.markupNo } });
  if (!row) {
    throw new PlmServiceError('MARKUP_NOT_FOUND', 404, `未找到 3D 批注：${data.markupNo}`);
  }
  const plain = toPlain(row);
  const nextStatus: PlmMarkupStatus = (data.status ?? plain.status ?? 'open') as PlmMarkupStatus;

  let resolvedByUserId = plain.resolved_by_user_id ?? null;
  let resolvedAt = plain.resolved_at ?? null;
  if (data.status === 'resolved') {
    resolvedByUserId = actor.userId;
    resolvedAt = new Date(nowMs);
  } else if (data.status === 'open') {
    resolvedByUserId = null;
    resolvedAt = null;
  }

  const updates = {
    status: nextStatus,
    title: data.title !== undefined ? data.title : plain.title,
    comment: data.comment !== undefined ? data.comment : plain.comment,
    category: data.category !== undefined ? data.category : plain.category,
    resolved_by_user_id: resolvedByUserId,
    resolved_at: resolvedAt,
  };

  await model.update(updates, { where: { markup_no: data.markupNo } });
  return mapFileMarkupRow({ ...plain, ...updates });
}

export async function convertFileMarkupToIssue(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmFileMarkupToIssueResponse> {
  const parsed = MarkupToIssueSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_MARKUP_TO_ISSUE', 400, '3D 批注转 DVT 质量缺陷参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const { markupNo, severity, stage } = parsed.data;

  return db.sequelize.transaction(async (transaction: any) => {
    const model = db.getCollection('rd_plm_file_markups')!.model;
    const row = await model.findOne({
      where: { markup_no: markupNo },
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    });
    if (!row) {
      throw new PlmServiceError('MARKUP_NOT_FOUND', 404, `未找到 3D 批注：${markupNo}`);
    }
    const plain = toPlain(row);
    const markup = mapFileMarkupRow(plain);
    if (markup.linkedIssueNo) {
      throw new PlmServiceError(
        'MARKUP_ALREADY_CONVERTED',
        409,
        `3D 批注 ${markupNo} 已关联质量缺陷 ${markup.linkedIssueNo}，禁止重复转单`,
      );
    }

    const coordLabel = `(${markup.anchor.x.toFixed(1)}, ${markup.anchor.y.toFixed(1)}, ${markup.anchor.z.toFixed(1)}) mm`;
    const issue = await createQualityIssue(
      db,
      {
        title: `[3D评审 ${markup.category}] ${markup.title}`,
        material: markup.sapCode,
        stage: stage ?? 'DVT',
        severity: severity ?? (markup.category === '装配干涉' ? 'S1严重' : 'S2一般'),
        rootCause: [
          `来源 3D 批注：${markup.markupNo}（图档 ${markup.fileId}，锚点 ${coordLabel}）`,
          markup.comment || null,
        ]
          .filter(Boolean)
          .join(' · '),
        capaAction: `请在 3D 看图中定位 ${markup.markupNo} 并完成结构修改核验`,
        ownerName: actor.name,
      },
      actor,
      nowMs,
      transaction,
    );

    await model.update(
      { linked_issue_no: issue.issueNo },
      { where: { markup_no: markupNo }, transaction },
    );

    return {
      ok: true as const,
      markup: { ...markup, linkedIssueNo: issue.issueNo },
      issue,
    };
  });
}

export async function deleteFileMarkup(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  isAdmin = false,
): Promise<{ ok: true; markupNo: string }> {
  const parsed = MarkupDeleteSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_MARKUP_DELETE', 400, '删除 3D 批注参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const { markupNo } = parsed.data;
  const model = db.getCollection('rd_plm_file_markups')!.model;
  const row = await model.findOne({ where: { markup_no: markupNo } });
  if (!row) {
    throw new PlmServiceError('MARKUP_NOT_FOUND', 404, `未找到 3D 批注：${markupNo}`);
  }
  const plain = toPlain(row);
  const authorUserId = plain.author_user_id ? String(plain.author_user_id).trim() : null;
  const isCreator = Boolean(authorUserId && actor.userId && authorUserId === actor.userId);
  if (!isCreator && !isAdmin) {
    throw new PlmServiceError(
      'MARKUP_DELETE_FORBIDDEN',
      403,
      `仅批注创建人或管理员角色可删除 3D 批注 ${markupNo}`,
    );
  }

  await model.destroy({ where: { markup_no: markupNo } });
  return { ok: true, markupNo };
}
