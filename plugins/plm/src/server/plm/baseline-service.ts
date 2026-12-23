import type { Database } from '@nocobase/database';
import type {
  PlmBaselineDiffResponse,
  PlmBaselineDiffRow,
  PlmBaselineDiffStatus,
  PlmBaselineStageTag,
  PlmBaselinesListResponse,
  PlmBomBaseline,
  PlmBomBaselineSnapshotRow,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import { getBom } from './bom-service';
import { parseJsonArray, PlmServiceError, toIso, toPlain } from './common';
import { BaselineFreezeSchema, nextSequenceNumber } from './p2p3-common';

// ==================== P2-D: BOM Baseline Freeze & Two-Version Redline Diff ====================

function mapBaselineRow(raw: Record<string, any>): PlmBomBaseline {
  const snapshot = parseJsonArray<PlmBomBaselineSnapshotRow>(raw.snapshot_json);
  return {
    id: Number(raw.id ?? 0),
    baselineNo: String(raw.baseline_no),
    projectId: String(raw.project_id ?? raw.project_work_item_id ?? raw.projectId ?? '').trim() || undefined,
    productId: String(raw.product_id ?? ''),
    material: String(raw.material),
    name: String(raw.name),
    stageTag: (raw.stage_tag || 'DVT') as PlmBaselineStageTag,
    plant: String(raw.plant ?? ''),
    bomKey: String(raw.bom_key ?? ''),
    snapshot,
    rowCount: Number(raw.row_count ?? snapshot.length),
    frozenBy: String(raw.frozen_by ?? ''),
    frozenByUserId: raw.frozen_by_user_id ? String(raw.frozen_by_user_id) : null,
    frozenAt: toIso(raw.frozen_at ?? raw.createdAt ?? new Date()),
    note: String(raw.note ?? ''),
  };
}

export async function listBomBaselines(
  db: Database,
  filter: { productId?: string; material?: string; stageTag?: string; plant?: string; bomKey?: string } = {},
): Promise<PlmBaselinesListResponse> {
  const productId = (filter.productId ?? '').trim().toLowerCase();
  const material = (filter.material ?? '').trim().toLowerCase();
  const stageTag = (filter.stageTag ?? '').trim().toUpperCase();

  const col = db.getCollection('rd_plm_bom_baselines');
  const rows = col ? await col.model.findAll({ order: [['id', 'DESC']] }) : [];
  const items = rows
    .map((r) => mapBaselineRow(toPlain(r)))
    .filter((b) => {
      if (productId && b.productId.toLowerCase() !== productId && b.material.toLowerCase() !== productId) {
        return false;
      }
      if (filter.plant !== undefined && b.plant !== filter.plant) return false;
      if (filter.bomKey !== undefined && b.bomKey !== filter.bomKey) return false;
      if (material && b.material.toLowerCase() !== material) return false;
      if (stageTag && stageTag !== 'ALL' && b.stageTag !== stageTag) return false;
      return true;
    });

  return { total: items.length, items };
}

export async function freezeBomBaseline(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmBomBaseline> {
  const parsed = BaselineFreezeSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_BASELINE_INPUT', 400, 'BOM 基线冻结参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const bomRes = await getBom(db, data.productId, {
    bomKey: data.bomKey,
    plant: data.plant,
  });

  const snapshot: PlmBomBaselineSnapshotRow[] = bomRes.rows.map((r) => ({
    lvl: r.lvl,
    sap: r.sap,
    name: r.part?.name ?? r.sap,
    rev: r.part?.rev ?? 'A.1',
    qty: r.qty,
    unit: r.unit,
    parentSap: r.parentSap,
    itemNo: r.itemNo,
    note: r.note,
  }));

  const rootMaterial = bomRes.bom.material || bomRes.rows[0]?.sap || data.productId;
  const model = db.getCollection('rd_plm_bom_baselines')!.model;
  const existing = (await model.findAll()).map(toPlain);
  const dateCompact = new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '');
  const seq = nextSequenceNumber(
    existing.map((r) => String(r.baseline_no ?? '')),
    /^BL-[A-Z]+-\d{8}-(\d+)$/,
  );
  const baselineNo = `BL-${data.stageTag}-${dateCompact}-${String(seq).padStart(3, '0')}`;

  const created = await model.create({
    baseline_no: baselineNo,
    product_id: bomRes.bom.id,
    material: rootMaterial,
    name: data.name,
    stage_tag: data.stageTag,
    plant: bomRes.bom.plant ?? data.plant ?? '',
    bom_key: bomRes.bom.bomKey ?? data.bomKey ?? '',
    snapshot_json: snapshot,
    row_count: snapshot.length,
    frozen_by: actor.name,
    frozen_by_user_id: actor.userId,
    frozen_at: new Date(nowMs),
    note: data.note?.trim() || '',
  });

  return mapBaselineRow(toPlain(created));
}

type SnapshotRow = PlmBomBaselineSnapshotRow;
type SnapshotChildren = Map<SnapshotRow | null, SnapshotRow[]>;

function snapshotStructure(rows: SnapshotRow[]) {
  const children: SnapshotChildren = new Map();
  const paths = new Map<SnapshotRow, string[]>();
  const ancestors: SnapshotRow[] = [];
  for (const row of rows) {
    while (ancestors.length && ancestors[ancestors.length - 1]!.lvl >= row.lvl) ancestors.pop();
    const parent = ancestors[ancestors.length - 1] ?? null;
    const siblings = children.get(parent) ?? [];
    siblings.push(row);
    children.set(parent, siblings);
    paths.set(row, ancestors.map((entry) => entry.itemNo ? `${entry.sap} / ${entry.itemNo}` : entry.sap));
    ancestors.push(row);
  }
  return { children, paths };
}

function snapshotGroup(row: SnapshotRow) {
  return JSON.stringify([row.parentSap ?? null, row.sap]);
}

function indexSiblings(rows: SnapshotRow[]) {
  const occurrences = new Map<string, number>();
  const indexed = new Map<string, SnapshotRow>();
  for (const row of rows) {
    const identity = JSON.stringify([snapshotGroup(row), row.itemNo?.trim() || null]);
    const occurrence = (occurrences.get(identity) ?? 0) + 1;
    occurrences.set(identity, occurrence);
    indexed.set(JSON.stringify([identity, occurrence]), row);
  }
  return indexed;
}

function matchSnapshots(from: SnapshotChildren, to: SnapshotChildren) {
  const matches = new Map<SnapshotRow, SnapshotRow>();
  function visit(fromParent: SnapshotRow | null, toParent: SnapshotRow | null) {
    const fromSiblings = indexSiblings(from.get(fromParent) ?? []);
    const toSiblings = indexSiblings(to.get(toParent) ?? []);
    const unmatched = new Map<string, SnapshotRow[]>();
    for (const [key, row] of fromSiblings) {
      if (toSiblings.has(key)) continue;
      const group = snapshotGroup(row);
      const siblings = unmatched.get(group) ?? [];
      siblings.push(row);
      unmatched.set(group, siblings);
    }
    for (const [key, row] of toSiblings) {
      let matching = fromSiblings.get(key);
      // A legacy row without a line number can match the next unpaired sibling.
      if (!matching) {
        const candidates = unmatched.get(snapshotGroup(row)) ?? [];
        const index = candidates.findIndex((other) => !row.itemNo?.trim() || !other.itemNo?.trim());
        if (index >= 0) [matching] = candidates.splice(index, 1);
      }
      if (matching) {
        matches.set(row, matching);
        visit(matching, row);
      }
    }
  }
  visit(null, null);
  return matches;
}

function ensureSameBaselineScope(
  from: PlmBomBaseline,
  to: Pick<PlmBomBaseline, 'productId' | 'material' | 'plant' | 'bomKey'>,
) {
  const sameProduct = from.productId && to.productId
    ? from.productId === to.productId
    : from.material === to.material;
  if (!sameProduct || from.plant !== to.plant || from.bomKey !== to.bomKey) {
    throw new PlmServiceError('BASELINE_SCOPE_MISMATCH', 400, '请选择同一产品、工厂和 BOM 的版本');
  }
}

export async function diffBomBaselines(
  db: Database,
  fromBaselineNo: string,
  toBaselineNo: string,
): Promise<PlmBaselineDiffResponse> {
  const fromNo = fromBaselineNo.trim();
  const toNo = (toBaselineNo || 'current').trim();
  if (!fromNo) {
    throw new PlmServiceError('INVALID_BASELINE_DIFF', 400, '缺少 fromBaseline 基线编号');
  }

  const model = db.getCollection('rd_plm_bom_baselines')!.model;
  const fromRow = await model.findOne({ where: { baseline_no: fromNo } });
  if (!fromRow) {
    throw new PlmServiceError('BASELINE_NOT_FOUND', 404, `未找到基线：${fromNo}`);
  }
  const fromBase = mapBaselineRow(toPlain(fromRow));

  let toMeta: PlmBaselineDiffResponse['toBaseline'];
  let toSnapshot: PlmBomBaselineSnapshotRow[];

  if (toNo.toLowerCase() === 'current') {
    const live = await getBom(db, fromBase.productId || fromBase.material, {
      bomKey: fromBase.bomKey || undefined,
      plant: fromBase.plant || undefined,
    });
    ensureSameBaselineScope(fromBase, {
      productId: live.bom.id,
      material: live.bom.material || live.rows[0]?.sap || live.bom.id,
      plant: live.bom.plant ?? '',
      bomKey: live.bom.bomKey ?? '',
    });
    toSnapshot = live.rows.map((r) => ({
      lvl: r.lvl,
      sap: r.sap,
      name: r.part?.name ?? r.sap,
      rev: r.part?.rev ?? 'A.1',
      qty: r.qty,
      unit: r.unit,
      parentSap: r.parentSap,
      itemNo: r.itemNo,
      note: r.note,
    }));
    toMeta = {
      baselineNo: 'current',
      name: `${live.bom.productName} 当前实时 EBOM`,
      stageTag: 'LIVE',
      material: live.bom.material || fromBase.material,
      frozenAt: new Date().toISOString(),
      rowCount: toSnapshot.length,
    };
  } else {
    const toRow = await model.findOne({ where: { baseline_no: toNo } });
    if (!toRow) {
      throw new PlmServiceError('BASELINE_NOT_FOUND', 404, `未找到对比目标基线：${toNo}`);
    }
    const toBase = mapBaselineRow(toPlain(toRow));
    ensureSameBaselineScope(fromBase, toBase);
    toSnapshot = toBase.snapshot;
    toMeta = {
      baselineNo: toBase.baselineNo,
      name: toBase.name,
      stageTag: toBase.stageTag,
      material: toBase.material,
      frozenAt: toBase.frozenAt,
      rowCount: toBase.rowCount,
    };
  }

  const fromTree = snapshotStructure(fromBase.snapshot);
  const toTree = snapshotStructure(toSnapshot);
  const matches = matchSnapshots(fromTree.children, toTree.children);
  const matchedFrom = new Set(matches.values());

  const diffRows: PlmBaselineDiffRow[] = [];
  let added = 0;
  let removed = 0;
  let qtyChanged = 0;
  let revChanged = 0;
  let same = 0;

  // Preserve order of `toSnapshot` first, then append removed items from `fromBase`
  for (const toR of toSnapshot) {
    const fromR = matches.get(toR);
    if (!fromR) {
      added++;
      diffRows.push({
        sap: toR.sap,
        name: toR.name,
        parentSap: toR.parentSap,
        parentPath: toTree.paths.get(toR),
        itemNo: toR.itemNo,
        lvl: toR.lvl,
        unit: toR.unit,
        status: 'added',
        fromQty: null,
        toQty: toR.qty,
        fromRev: null,
        toRev: toR.rev,
        detail: `新增物料（用量 ${toR.qty} ${toR.unit}，版本 ${toR.rev}）`,
      });
    } else if (Number(fromR.qty) !== Number(toR.qty)) {
      qtyChanged++;
      const revSuffix = fromR.rev !== toR.rev ? ` · 版本 ${fromR.rev}→${toR.rev}` : '';
      diffRows.push({
        sap: toR.sap,
        name: toR.name,
        parentSap: toR.parentSap,
        parentPath: toTree.paths.get(toR),
        itemNo: toR.itemNo ?? fromR.itemNo,
        lvl: toR.lvl,
        unit: toR.unit,
        status: 'qty_changed',
        fromQty: fromR.qty,
        toQty: toR.qty,
        fromRev: fromR.rev,
        toRev: toR.rev,
        detail: `用量变更 ${fromR.qty} → ${toR.qty} ${toR.unit}${revSuffix}`,
      });
    } else if (fromR.rev !== toR.rev) {
      revChanged++;
      diffRows.push({
        sap: toR.sap,
        name: toR.name,
        parentSap: toR.parentSap,
        parentPath: toTree.paths.get(toR),
        itemNo: toR.itemNo ?? fromR.itemNo,
        lvl: toR.lvl,
        unit: toR.unit,
        status: 'rev_changed',
        fromQty: fromR.qty,
        toQty: toR.qty,
        fromRev: fromR.rev,
        toRev: toR.rev,
        detail: `版本升级 ${fromR.rev} → ${toR.rev}`,
      });
    } else {
      same++;
      diffRows.push({
        sap: toR.sap,
        name: toR.name,
        parentSap: toR.parentSap,
        parentPath: toTree.paths.get(toR),
        itemNo: toR.itemNo ?? fromR.itemNo,
        lvl: toR.lvl,
        unit: toR.unit,
        status: 'same',
        fromQty: fromR.qty,
        toQty: toR.qty,
        fromRev: fromR.rev,
        toRev: toR.rev,
        detail: '无变更',
      });
    }
  }

  for (const fromR of fromBase.snapshot) {
    if (!matchedFrom.has(fromR)) {
      removed++;
      const status: PlmBaselineDiffStatus = 'removed';
      diffRows.push({
        sap: fromR.sap,
        name: fromR.name,
        parentSap: fromR.parentSap,
        parentPath: fromTree.paths.get(fromR),
        itemNo: fromR.itemNo,
        lvl: fromR.lvl,
        unit: fromR.unit,
        status,
        fromQty: fromR.qty,
        toQty: null,
        fromRev: fromR.rev,
        toRev: null,
        detail: `已从 BOM 移除（原用量 ${fromR.qty} ${fromR.unit}，版本 ${fromR.rev}）`,
      });
    }
  }

  return {
    fromBaseline: {
      baselineNo: fromBase.baselineNo,
      name: fromBase.name,
      stageTag: fromBase.stageTag,
      material: fromBase.material,
      frozenAt: fromBase.frozenAt,
      rowCount: fromBase.rowCount,
    },
    toBaseline: toMeta,
    counts: {
      total: diffRows.length,
      added,
      removed,
      qtyChanged,
      revChanged,
      same,
    },
    rows: diffRows,
  };
}
