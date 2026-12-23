import { z } from 'zod';
import {
  DRAFT_BOM_ROW_CATEGORIES,
  MAX_REFDES_INPUT_LENGTH,
  parseAndNormalizeRefDes,
  type DraftBomFrozenSnapshot,
  type DraftBomRecord,
  type DraftBomRowCategory,
  type DraftBomRowRecord,
  type DraftBomStatus,
  type DraftBomTreeNode,
} from '../../shared/draft-ebom/index';
import { scanMeegleSyncPii } from '../pii-guard';
import { DraftEbomServiceError } from './errors';

export const MAX_DRAFT_BOM_DEPTH = 10;

const DraftBomCategorySchema = z.enum(DRAFT_BOM_ROW_CATEGORIES);

export const DraftBomQtySchema = z
  .number()
  .finite()
  .refine((v) => v !== 0 && Math.abs(v) <= 1e9, {
    message: '用量必须为非零有限数值（支持正数或负用量副产品）',
  });

export const CreateDraftBomSchema = z.object({
  draftCode: z.string().trim().min(2).max(64).optional(),
  projectId: z.string().trim().max(80).nullable().optional(),
  planningModelCode: z.string().trim().max(80).nullable().optional(),
  productName: z.string().trim().min(1).max(200),
  version: z.string().trim().min(1).max(40).optional(),
  ownerName: z.string().trim().min(1).max(80).optional(),
  notes: z.string().trim().max(1000).optional(),
  dataSource: z.string().trim().max(40).optional(),
});

export const UpdateDraftBomSchema = z.object({
  projectId: z.string().trim().max(80).nullable().optional(),
  planningModelCode: z.string().trim().max(80).nullable().optional(),
  productName: z.string().trim().min(1).max(200).optional(),
  version: z.string().trim().min(1).max(40).optional(),
  ownerName: z.string().trim().min(1).max(80).optional(),
  notes: z.string().trim().max(1000).optional(),
  expectedLockVersion: z.number().int().positive().optional(),
  dataSource: z.string().trim().max(40).optional(),
});

export const FreezeDraftBomSchema = z.object({
  note: z.string().trim().max(600).optional(),
  version: z.string().trim().min(1).max(40).optional(),
  expectedLockVersion: z.number().int().positive().optional(),
});

export const CreateDraftBomRowSchema = z.object({
  parentRowId: z.number().int().positive().nullable().optional(),
  itemNo: z.string().trim().min(1).max(40).optional(),
  sapCode: z.string().trim().max(80).nullable().optional(),
  tempPartCode: z.string().trim().max(80).nullable().optional(),
  partName: z.string().trim().min(1).max(200),
  spec: z.string().trim().max(600).optional(),
  qty: DraftBomQtySchema,
  unit: z.string().trim().min(1).max(24).optional(),
  refDes: z.string().trim().max(MAX_REFDES_INPUT_LENGTH).optional(),
  category: DraftBomCategorySchema.optional(),
  notes: z.string().trim().max(600).optional(),
  sortOrder: z.number().int().min(0).max(1_000_000).optional(),
  expectedLockVersion: z.number().int().positive().optional(),
  dataSource: z.string().trim().max(40).optional(),
});

export const UpdateDraftBomRowSchema = z.object({
  parentRowId: z.number().int().positive().nullable().optional(),
  itemNo: z.string().trim().min(1).max(40).optional(),
  sapCode: z.string().trim().max(80).nullable().optional(),
  tempPartCode: z.string().trim().max(80).nullable().optional(),
  partName: z.string().trim().min(1).max(200).optional(),
  spec: z.string().trim().max(600).optional(),
  qty: DraftBomQtySchema.optional(),
  unit: z.string().trim().min(1).max(24).optional(),
  refDes: z.string().trim().max(MAX_REFDES_INPUT_LENGTH).optional(),
  category: DraftBomCategorySchema.optional(),
  notes: z.string().trim().max(600).optional(),
  sortOrder: z.number().int().min(0).max(1_000_000).optional(),
  expectedLockVersion: z.number().int().positive().optional(),
  expectedRowLockVersion: z.number().int().positive().optional(),
  dataSource: z.string().trim().max(40).optional(),
});

export const ReorderDraftBomRowsSchema = z.object({
  items: z
    .array(
      z.object({
        rowId: z.number().int().positive(),
        parentRowId: z.number().int().positive().nullable().optional(),
        sortOrder: z.number().int().min(0).max(1_000_000),
        itemNo: z.string().trim().min(1).max(40).optional(),
      }),
    )
    .min(1)
    .max(2000),
  expectedLockVersion: z.number().int().positive().optional(),
});

export const ImportCsvSchema = z.object({
  draftBomId: z.number().int().positive(),
  csvText: z.string().min(1).max(2_000_000),
  dryRun: z.boolean().optional(),
  replaceExisting: z.boolean().optional(),
  defaultParentRowId: z.number().int().positive().nullable().optional(),
  expectedLockVersion: z.number().int().positive().optional(),
  targetDataSource: z.string().trim().max(40).optional(),
});

/**
 * Hard security guardrail: Draft EBOM services must NEVER mutate any
 * `data_source="sap_live"` SAP formal BOM row or target.
 */
export function assertNotSapLiveBomMutation(
  payload: Record<string, unknown> | null | undefined,
): void {
  if (!payload || typeof payload !== 'object') return;
  const ds = String(payload.data_source ?? payload.dataSource ?? payload.targetDataSource ?? '')
    .trim()
    .toLowerCase();
  if (ds === 'sap_live') {
    throw new DraftEbomServiceError(
      'SAP_LIVE_BOM_READONLY',
      403,
      '安全红线拦截：禁止修改任何 data_source="sap_live" 的 SAP 正式 BOM 行，请在 NPI 研发草稿 BOM 内操作',
      { dataSource: 'sap_live' },
    );
  }
}

/**
 * Runtime PII input guard (P2-3): blocks accidental entry of personal phone numbers,
 * emails, Feishu open_id/union_id, or Meegle user_keys in free-text fields.
 */
export function assertNoPiiInFields(fields: Record<string, string | null | undefined>): void {
  for (const [fieldName, raw] of Object.entries(fields)) {
    if (!raw || !raw.trim()) continue;
    const violations = scanMeegleSyncPii(raw);
    if (violations.length > 0) {
      throw new DraftEbomServiceError(
        'PII_INPUT_REJECTED',
        400,
        `字段 ${fieldName} 检测到敏感个人隐私信息（${violations[0]!.detail}），请使用角色称谓或业务描述`,
        { field: fieldName, kind: violations[0]!.kind },
      );
    }
  }
}

export function toPlain(row: any): Record<string, any> {
  if (!row) return {};
  return typeof row.toJSON === 'function' ? row.toJSON() : row;
}

export function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date(0).toISOString();
}

function parseSnapshot(raw: unknown): DraftBomFrozenSnapshot | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as DraftBomFrozenSnapshot;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as DraftBomFrozenSnapshot;
    } catch {
      return null;
    }
  }
  return null;
}

export function mapDraftBomRow(raw: Record<string, any>): DraftBomRowRecord {
  const qty = Number(raw.qty ?? 1);
  const sapCode =
    typeof raw.sap_code === 'string' && raw.sap_code.trim() ? raw.sap_code.trim() : null;
  const tempPartCode =
    typeof raw.temp_part_code === 'string' && raw.temp_part_code.trim()
      ? raw.temp_part_code.trim()
      : null;
  const refParsed = parseAndNormalizeRefDes(String(raw.ref_des ?? ''), qty);
  const category = (DRAFT_BOM_ROW_CATEGORIES as readonly string[]).includes(String(raw.category))
    ? (String(raw.category) as DraftBomRowCategory)
    : '器件';

  return {
    id: Number(raw.id),
    draftBomId: Number(raw.draft_bom_id),
    parentRowId:
      raw.parent_row_id !== null && raw.parent_row_id !== undefined
        ? Number(raw.parent_row_id)
        : null,
    sortOrder: Number(raw.sort_order ?? 0),
    itemNo: String(raw.item_no ?? '0010'),
    sapCode,
    tempPartCode,
    partName: String(raw.part_name ?? ''),
    spec: String(raw.spec ?? ''),
    qty,
    unit: String(raw.unit ?? '件'),
    refDes: refParsed.normalized,
    refDesCount: refParsed.count,
    refDesWarning: refParsed.warning,
    category,
    notes: String(raw.notes ?? ''),
    lockVersion: Number(raw.lock_version ?? 1),
    isNewPart: !sapCode,
    createdAt: toIso(raw.createdAt ?? raw.created_at),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at),
  };
}

export function mapDraftBomHeader(
  raw: Record<string, any>,
  rows: DraftBomRowRecord[] = [],
): DraftBomRecord {
  const rawStatus = String(raw.status ?? 'draft');
  const status: DraftBomStatus =
    rawStatus === 'frozen' || rawStatus === 'promoted_to_sap' ? rawStatus : 'draft';

  return {
    id: Number(raw.id),
    draftCode: String(raw.draft_code ?? ''),
    projectId:
      typeof raw.project_id === 'string' && raw.project_id.trim() ? raw.project_id.trim() : null,
    planningModelCode:
      typeof raw.planning_model_code === 'string' && raw.planning_model_code.trim()
        ? raw.planning_model_code.trim()
        : null,
    productName: String(raw.product_name ?? ''),
    version: String(raw.version ?? 'EVT-0.1'),
    status,
    lockVersion: Number(raw.lock_version ?? 1),
    createdByUserId:
      typeof raw.created_by_user_id === 'string' && raw.created_by_user_id.trim()
        ? raw.created_by_user_id.trim()
        : null,
    createdByName: String(raw.created_by_name ?? '研发工程师'),
    ownerName: String(raw.owner_name ?? '研发工程师'),
    frozenAt: raw.frozen_at ? String(raw.frozen_at) : null,
    frozenByName: raw.frozen_by_name ? String(raw.frozen_by_name) : null,
    frozenNote: raw.frozen_note ? String(raw.frozen_note) : null,
    frozenSnapshot: parseSnapshot(raw.frozen_snapshot_json),
    notes: String(raw.notes ?? ''),
    rowCount: rows.length,
    newPartCount: rows.filter((r) => r.isNewPart).length,
    refDesWarningCount: rows.filter((r) => Boolean(r.refDesWarning)).length,
    createdAt: toIso(raw.createdAt ?? raw.created_at),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at),
  };
}

export function assertDraftBomEditable(header: Record<string, any>): void {
  const status = String(header.status ?? 'draft');
  if (status === 'frozen' || status === 'promoted_to_sap') {
    throw new DraftEbomServiceError(
      'DRAFT_BOM_FROZEN',
      409,
      status === 'frozen'
        ? `草稿 BOM ${header.draft_code} 已冻结为阶段基线快照，处于只读保护态，禁止继续修改`
        : `草稿 BOM ${header.draft_code} 已转入 SAP 正式基线，禁止修改`,
      { draftCode: header.draft_code, status },
    );
  }
}

export function assertNoCyclesAndDepth(
  parentMap: Map<number, number | null>,
  maxDepth = MAX_DRAFT_BOM_DEPTH,
): void {
  for (const rowId of parentMap.keys()) {
    const visited = new Set<number>([rowId]);
    let cur = parentMap.get(rowId) ?? null;
    let depth = 0;

    while (cur !== null) {
      if (visited.has(cur)) {
        throw new DraftEbomServiceError(
          'DRAFT_BOM_CYCLE_DETECTED',
          400,
          `检测到 BOM 父子循环引用（行 #${rowId} 与父行 #${cur} 形成环路），操作已拦截`,
          { rowId, parentRowId: cur },
        );
      }
      visited.add(cur);
      depth += 1;
      if (depth > maxDepth) {
        throw new DraftEbomServiceError(
          'DRAFT_BOM_MAX_DEPTH_EXCEEDED',
          400,
          `BOM 层级深度超过最大允许值 (${maxDepth})`,
          { rowId, maxDepth },
        );
      }
      if (!parentMap.has(cur)) {
        throw new DraftEbomServiceError(
          'PARENT_ROW_NOT_FOUND',
          404,
          `父行 #${cur} 不属于当前草稿 BOM`,
          { parentRowId: cur },
        );
      }
      cur = parentMap.get(cur) ?? null;
    }
  }
}

export function buildDraftBomTree(rows: DraftBomRowRecord[]): DraftBomTreeNode[] {
  const sorted = [...rows].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.itemNo.localeCompare(b.itemNo) || a.id - b.id,
  );
  const byId = new Map<number, DraftBomRowRecord>(sorted.map((r) => [r.id, r]));
  const childrenMap = new Map<number, DraftBomRowRecord[]>();
  const roots: DraftBomRowRecord[] = [];

  for (const row of sorted) {
    if (row.parentRowId !== null && byId.has(row.parentRowId) && row.parentRowId !== row.id) {
      const arr = childrenMap.get(row.parentRowId) ?? [];
      arr.push(row);
      childrenMap.set(row.parentRowId, arr);
    } else {
      roots.push(row);
    }
  }

  const buildNode = (row: DraftBomRowRecord, depth: number, seen: Set<number>): DraftBomTreeNode => {
    const nextSeen = new Set(seen);
    nextSeen.add(row.id);
    const children = (childrenMap.get(row.id) ?? [])
      .filter((c) => !nextSeen.has(c.id))
      .map((c) => buildNode(c, depth + 1, nextSeen));
    return { ...row, depth, children };
  };

  return roots.map((r) => buildNode(r, 0, new Set()));
}
