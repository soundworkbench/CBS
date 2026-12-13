import type { Database } from '@nocobase/database';
import type {
  Drawing2dMarkupRecord,
  DrawingCandidateFile,
  DrawingCompareCandidatesResponse,
  DrawingDiffKind,
  DrawingDiffLayer,
  DrawingDiffSessionListResponse,
  DrawingDiffSessionRecord,
  DrawingMarkupListResponse,
  DrawingMarkupSeverity,
  DrawingMarkupStatus,
  LinkedDefectTable,
  ListDrawingMarkupsFilter,
} from '../../shared/drawing-diff/index';
import { tryListCandidatesPostgresPushdown } from './candidate-pg-query';
import {
  assertDrawingDiffAuthenticated,
  type DrawingDiffActor,
  requireCollection,
  toIsoString,
  toPlain,
} from './errors';
import {
  batchAuthorizeVaultFiles,
  buildControlledPreviewUrl,
  inferDrawingKindFromFile,
  loadAndAuthorizeVaultFile,
  mapDiffSessionRow,
} from './vault-access-guard';
import { resolvePreviewMimeForFile } from './vault-content-loader';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
const MAX_DB_SCAN_ROWS = 2000;

/**
 * Explicit column projection for `rd_plm_files` candidate queries:
 * excludes `storage_key`, `stamped_storage_path`, `sha256`, and `note` at DB level (P2-3).
 */
export const CANDIDATE_FILE_ATTRIBUTES = [
  'id',
  'file_id',
  'file_name',
  'sap_code',
  'doc_master_id',
  'drawing_no',
  'cad_format',
  'file_category',
  'mime_type',
  'version',
  'major_rev',
  'minor_iter',
  'lifecycle',
  'size_bytes',
  'drawing_package_id',
  'signoff_locked',
  'uploaded_at',
  'createdAt',
] as const;

const FILE_AUTH_ATTRIBUTES = ['id', 'drawing_package_id', 'signoff_locked'] as const;

function normalizePage(
  page?: number,
  pageSize?: number,
  cursor?: number,
): { page: number; pageSize: number; cursor: number | undefined } {
  const safePage = Number.isFinite(page) && (page ?? 1) >= 1 ? Math.floor(page!) : 1;
  const safeSize =
    Number.isFinite(pageSize) && (pageSize ?? DEFAULT_PAGE_SIZE) >= 1
      ? Math.min(MAX_PAGE_SIZE, Math.floor(pageSize!))
      : DEFAULT_PAGE_SIZE;
  const safeCursor =
    Number.isFinite(cursor) && (cursor ?? -1) >= 0 ? Math.floor(cursor!) : undefined;
  return { page: safePage, pageSize: safeSize, cursor: safeCursor };
}

export function mapMarkupRow(raw: Record<string, any>): Drawing2dMarkupRecord {
  const rawDefectTable = raw.linked_defect_table;
  const linkedDefectTable: LinkedDefectTable | null =
    rawDefectTable === 'rd_ipd_issues' || rawDefectTable === 'rd_plm_quality_issues'
      ? rawDefectTable
      : null;

  return {
    id: Number(raw.id),
    base_file_id: Number(raw.base_file_id),
    compare_file_id:
      raw.compare_file_id !== null && raw.compare_file_id !== undefined
        ? Number(raw.compare_file_id)
        : null,
    drawing_kind: String(raw.drawing_kind ?? 'pdf_2d') as DrawingDiffKind,
    page_number: Math.max(1, Number(raw.page_number ?? 1)),
    x_ratio: Number(raw.x_ratio ?? 0),
    y_ratio: Number(raw.y_ratio ?? 0),
    width_ratio:
      raw.width_ratio !== null && raw.width_ratio !== undefined ? Number(raw.width_ratio) : null,
    height_ratio:
      raw.height_ratio !== null && raw.height_ratio !== undefined
        ? Number(raw.height_ratio)
        : null,
    diff_layer: String(raw.diff_layer ?? 'overlay') as DrawingDiffLayer,
    severity: String(raw.severity ?? 'minor') as DrawingMarkupSeverity,
    title: String(raw.title ?? ''),
    comment_text: String(raw.comment_text ?? ''),
    status: String(raw.status ?? 'open') as DrawingMarkupStatus,
    linked_defect_id:
      raw.linked_defect_id !== null && raw.linked_defect_id !== undefined
        ? Number(raw.linked_defect_id)
        : null,
    linked_defect_table: linkedDefectTable,
    linked_ecr_id:
      raw.linked_ecr_id !== null && raw.linked_ecr_id !== undefined
        ? Number(raw.linked_ecr_id)
        : null,
    author_user_id: Number(raw.author_user_id ?? 0),
    author_name: String(raw.author_name ?? '研发工程师'),
    lock_version: Math.max(1, Number(raw.lock_version ?? 1)),
    created_at: toIsoString(raw.created_at ?? raw.createdAt),
    updated_at: toIsoString(raw.updated_at ?? raw.updatedAt),
  };
}

async function batchCheckFileIdsAccessible(
  db: Database,
  fileIds: readonly number[],
  actor: DrawingDiffActor,
): Promise<Map<number, boolean>> {
  const result = new Map<number, boolean>();
  const uniqueIds = Array.from(new Set(fileIds.filter((id) => Number.isInteger(id) && id > 0)));
  if (uniqueIds.length === 0) return result;

  const filesCol = db.getCollection('rd_plm_files');
  if (!filesCol?.model) return result;

  const rawFiles = await filesCol.model.findAll({
    attributes: [...FILE_AUTH_ATTRIBUTES],
    where: { id: uniqueIds },
  });
  const plainFiles = rawFiles.map((r: unknown) => toPlain(r));
  const decisions = await batchAuthorizeVaultFiles(db, plainFiles, actor);
  for (const [id, dec] of decisions.entries()) {
    result.set(id, dec.allowed);
  }
  return result;
}

function buildRedactedCandidate(file: Record<string, any>, allowed: boolean): DrawingCandidateFile {
  const id = Number(file.id);
  const kind = inferDrawingKindFromFile(file);
  if (!allowed) {
    return {
      id,
      file_id: `LOCKED-${id}`,
      file_name: `[会签锁定图档 #${id}]`,
      sap_code: '',
      doc_master_id: null,
      drawing_no: null,
      version: '受控锁定',
      major_rev: '',
      minor_iter: 0,
      lifecycle: '受控锁定',
      drawing_kind: kind,
      size_bytes: 0,
      drawing_package_id: null,
      signoff_locked: true,
      accessible: false,
      uploaded_at: null,
      preview_url: null,
      preview_mime: null,
    };
  }
  const previewMime = resolvePreviewMimeForFile(file);
  return {
    id,
    file_id: String(file.file_id ?? ''),
    file_name: String(file.file_name ?? ''),
    sap_code: String(file.sap_code ?? ''),
    doc_master_id: file.doc_master_id != null ? String(file.doc_master_id) : null,
    drawing_no: file.drawing_no != null ? String(file.drawing_no) : null,
    version: String(file.version ?? 'A.1'),
    major_rev: String(file.major_rev ?? 'A'),
    minor_iter: Number(file.minor_iter ?? 1),
    lifecycle: String(file.lifecycle ?? 'WIP'),
    drawing_kind: kind,
    size_bytes: Number(file.size_bytes ?? 0),
    drawing_package_id:
      file.drawing_package_id != null ? String(file.drawing_package_id) : null,
    signoff_locked: file.signoff_locked === true,
    accessible: true,
    uploaded_at: toIsoString(file.uploaded_at ?? file.createdAt, '') || null,
    preview_url: previewMime ? buildControlledPreviewUrl(id) : null,
    preview_mime: previewMime,
  };
}

/**
 * Bounded DB-level continuation scanner with true cursor/offset resumption (P2-3):
 * - Preserves per-request `MAX_DB_SCAN_ROWS` (2,000) budget to protect DB latency.
 * - Resumes directly from `cursor` (when provided) or `(page - 1) * pageSize` (never repeating
 *   offset 0 across pages!) and emits exact `nextCursor` so callers can seamlessly scan beyond
 *   2,001+ rows without overlapping or skipping rows.
 */
async function scanBoundedAuthorizedPage<T>(options: {
  model: any;
  attributes?: readonly string[];
  where?: Record<string, unknown>;
  page: number;
  pageSize: number;
  cursor?: number;
  processBatch: (
    rawBatch: Record<string, any>[],
    batchStartOffset: number,
  ) => Promise<Array<{ item: T; nextOffset: number }>>;
}): Promise<{ rows: T[]; total: number; hasMore: boolean; nextCursor: number | null }> {
  const { page, pageSize, cursor } = options;
  const startDbOffset = cursor !== undefined ? cursor : (page - 1) * pageSize;
  const targetNeed = pageSize + 1;
  const chunkSize = Math.min(MAX_PAGE_SIZE, Math.max(pageSize * 2, 50));

  const collected: Array<{ item: T; nextOffset: number }> = [];
  let dbOffset = startDbOffset;
  let scanned = 0;
  let dbExhausted = false;

  while (collected.length < targetNeed && scanned < MAX_DB_SCAN_ROWS) {
    const remainingBudget = MAX_DB_SCAN_ROWS - scanned;
    const fetchLimit = Math.min(chunkSize, remainingBudget);
    const rawRows = await options.model.findAll({
      ...(options.attributes ? { attributes: [...options.attributes] } : {}),
      ...(options.where && Object.keys(options.where).length > 0 ? { where: options.where } : {}),
      order: [['id', 'DESC']],
      limit: fetchLimit,
      offset: dbOffset,
    });
    const plainBatch = rawRows.map((r: unknown) => toPlain(r));
    if (plainBatch.length === 0) {
      dbExhausted = true;
      break;
    }

    // Compatibility guard for simple mocks that ignore `limit`/`offset`
    const mockIgnoredLimit = dbOffset === startDbOffset && plainBatch.length > fetchLimit;
    const effectiveBatch = mockIgnoredLimit ? plainBatch.slice(startDbOffset) : plainBatch;
    if (effectiveBatch.length === 0) {
      dbExhausted = true;
      break;
    }

    const processed = await options.processBatch(effectiveBatch, dbOffset);
    collected.push(...processed);
    scanned += effectiveBatch.length;
    dbOffset += effectiveBatch.length;

    if (mockIgnoredLimit || plainBatch.length < fetchLimit) {
      dbExhausted = true;
      break;
    }
  }

  const pageSlice = collected.slice(0, pageSize);
  const rows = pageSlice.map((entry) => entry.item);
  const hasMore = collected.length > pageSize || !dbExhausted;
  const nextCursor = !hasMore
    ? null
    : collected.length > pageSize && pageSlice.length > 0
      ? pageSlice[pageSlice.length - 1]!.nextOffset
      : dbOffset;
  const baseCount = startDbOffset > 0 && cursor === undefined ? startDbOffset : 0;
  const total = hasMore ? baseCount + rows.length + 1 : baseCount + rows.length;
  return { rows, total, hasMore, nextCursor };
}

export async function listDrawingCompareCandidates(
  db: Database,
  filter: {
    q?: string;
    drawing_kind?: DrawingDiffKind | 'ALL';
    sap_code?: string;
    page?: number;
    pageSize?: number;
    cursor?: number;
  } = {},
  actor: DrawingDiffActor,
): Promise<DrawingCompareCandidatesResponse> {
  assertDrawingDiffAuthenticated(actor);
  const filesCol = requireCollection(db, 'rd_plm_files');

  const q = (filter.q ?? '').trim().toLowerCase();
  const sapFilter = (filter.sap_code ?? '').trim().toLowerCase();
  const kindFilter =
    filter.drawing_kind && filter.drawing_kind !== 'ALL' ? filter.drawing_kind : null;
  const { page, pageSize, cursor } = normalizePage(filter.page, filter.pageSize, filter.cursor);

  const pgResult = await tryListCandidatesPostgresPushdown(
    db,
    { q, sapFilter, kindFilter, page, pageSize, cursor },
    actor,
    CANDIDATE_FILE_ATTRIBUTES,
    buildRedactedCandidate,
  );
  if (pgResult) return pgResult;

  const scanned = await scanBoundedAuthorizedPage<DrawingCandidateFile>({
    model: filesCol.model,
    attributes: CANDIDATE_FILE_ATTRIBUTES,
    page,
    pageSize,
    cursor,
    processBatch: async (plainFiles, batchStartOffset) => {
      const authDecisions = await batchAuthorizeVaultFiles(db, plainFiles, actor);
      const batchMatched: Array<{ item: DrawingCandidateFile; nextOffset: number }> = [];

      for (let i = 0; i < plainFiles.length; i += 1) {
        const file = plainFiles[i]!;
        const id = Number(file.id);
        const kind = inferDrawingKindFromFile(file);
        if (kindFilter && kind !== kindFilter) continue;

        const allowed = authDecisions.get(id)?.allowed === true;
        const candidate = buildRedactedCandidate(file, allowed);

        if (sapFilter && !candidate.sap_code.toLowerCase().includes(sapFilter)) continue;
        if (q) {
          const hit =
            candidate.file_name.toLowerCase().includes(q) ||
            candidate.sap_code.toLowerCase().includes(q) ||
            candidate.file_id.toLowerCase().includes(q) ||
            (candidate.drawing_no ?? '').toLowerCase().includes(q);
          if (!hit) continue;
        }
        batchMatched.push({ item: candidate, nextOffset: batchStartOffset + i + 1 });
      }
      return batchMatched;
    },
  });

  return {
    rows: scanned.rows,
    total: scanned.total,
    page,
    pageSize,
    hasMore: scanned.hasMore,
    nextCursor: scanned.nextCursor,
  };
}

export async function listDrawingDiffSessions(
  db: Database,
  filter: {
    base_file_id?: number;
    compare_file_id?: number;
    drawing_kind?: DrawingDiffKind | 'ALL';
    page?: number;
    pageSize?: number;
    cursor?: number;
  } = {},
  actor: DrawingDiffActor,
): Promise<DrawingDiffSessionListResponse> {
  assertDrawingDiffAuthenticated(actor);
  if (filter.base_file_id !== undefined) {
    await loadAndAuthorizeVaultFile(db, filter.base_file_id, actor);
  }
  if (filter.compare_file_id !== undefined) {
    await loadAndAuthorizeVaultFile(db, filter.compare_file_id, actor);
  }

  const sessCol = requireCollection(db, 'rd_plm_diff_sessions');
  const where: Record<string, unknown> = {};
  if (filter.base_file_id !== undefined) where.base_file_id = filter.base_file_id;
  if (filter.compare_file_id !== undefined) where.compare_file_id = filter.compare_file_id;
  if (filter.drawing_kind && filter.drawing_kind !== 'ALL') {
    where.drawing_kind = filter.drawing_kind;
  }
  const { page, pageSize, cursor } = normalizePage(filter.page, filter.pageSize, filter.cursor);

  const scanned = await scanBoundedAuthorizedPage<DrawingDiffSessionRecord>({
    model: sessCol.model,
    where,
    page,
    pageSize,
    cursor,
    processBatch: async (batch, batchStartOffset) => {
      const sessions = batch.map((r) => mapDiffSessionRow(r));
      const fileIds = sessions.flatMap((s) => [s.base_file_id, s.compare_file_id]);
      const accessMap = await batchCheckFileIdsAccessible(db, fileIds, actor);
      const out: Array<{ item: DrawingDiffSessionRecord; nextOffset: number }> = [];
      for (let i = 0; i < sessions.length; i += 1) {
        const s = sessions[i]!;
        if (accessMap.get(s.base_file_id) === true && accessMap.get(s.compare_file_id) === true) {
          out.push({ item: s, nextOffset: batchStartOffset + i + 1 });
        }
      }
      return out;
    },
  });

  return {
    rows: scanned.rows,
    total: scanned.total,
    page,
    pageSize,
    hasMore: scanned.hasMore,
    nextCursor: scanned.nextCursor,
  };
}

export async function listDrawingMarkups(
  db: Database,
  filter: ListDrawingMarkupsFilter = {},
  actor: DrawingDiffActor,
): Promise<DrawingMarkupListResponse> {
  assertDrawingDiffAuthenticated(actor);
  if (filter.base_file_id !== undefined) {
    await loadAndAuthorizeVaultFile(db, filter.base_file_id, actor);
  }
  if (filter.compare_file_id !== undefined) {
    await loadAndAuthorizeVaultFile(db, filter.compare_file_id, actor);
  }

  const col = requireCollection(db, 'rd_plm_2d_markups');
  const where: Record<string, unknown> = {};
  if (filter.base_file_id !== undefined) where.base_file_id = filter.base_file_id;
  if (filter.compare_file_id !== undefined) where.compare_file_id = filter.compare_file_id;
  if (filter.drawing_kind && filter.drawing_kind !== 'ALL') {
    where.drawing_kind = filter.drawing_kind;
  }
  if (filter.page_number !== undefined) where.page_number = filter.page_number;
  if (filter.diff_layer && filter.diff_layer !== 'ALL') where.diff_layer = filter.diff_layer;
  if (filter.severity && filter.severity !== 'ALL') where.severity = filter.severity;
  if (filter.status && filter.status !== 'ALL') where.status = filter.status;
  const { page, pageSize, cursor } = normalizePage(filter.page, filter.pageSize, filter.cursor);

  const scanned = await scanBoundedAuthorizedPage<Drawing2dMarkupRecord>({
    model: col.model,
    where,
    page,
    pageSize,
    cursor,
    processBatch: async (batch, batchStartOffset) => {
      const mapped = batch.map((r) => mapMarkupRow(r));
      const fileIds = mapped.flatMap((m) =>
        m.compare_file_id !== null ? [m.base_file_id, m.compare_file_id] : [m.base_file_id],
      );
      const accessMap = await batchCheckFileIdsAccessible(db, fileIds, actor);
      const out: Array<{ item: Drawing2dMarkupRecord; nextOffset: number }> = [];
      for (let i = 0; i < mapped.length; i += 1) {
        const m = mapped[i]!;
        if (
          accessMap.get(m.base_file_id) === true &&
          (m.compare_file_id === null || accessMap.get(m.compare_file_id) === true)
        ) {
          out.push({ item: m, nextOffset: batchStartOffset + i + 1 });
        }
      }
      return out;
    },
  });

  const countsByStatus: Record<DrawingMarkupStatus, number> = {
    open: 0,
    resolved: 0,
    converted_defect: 0,
    converted_ecr: 0,
  };
  const countsBySeverity: Record<DrawingMarkupSeverity, number> = {
    info: 0,
    minor: 0,
    major: 0,
    critical: 0,
  };
  for (const m of scanned.rows) {
    countsByStatus[m.status] = (countsByStatus[m.status] ?? 0) + 1;
    countsBySeverity[m.severity] = (countsBySeverity[m.severity] ?? 0) + 1;
  }

  return {
    rows: scanned.rows,
    total: scanned.total,
    page,
    pageSize,
    hasMore: scanned.hasMore,
    nextCursor: scanned.nextCursor,
    countsByStatus,
    countsBySeverity,
  };
}
