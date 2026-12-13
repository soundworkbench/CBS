import type { Database } from '@nocobase/database';
import {
  AnalyzeDrawingDiffInputSchema,
  type AnalyzeDrawingDiffResponse,
  type DiffAnalysisSource,
  type DrawingDiffKind,
  type DrawingDiffSummaryPayload,
  type DxfDiffSummary,
  type DxfEntityChangeItem,
  type DxfLayerDiffItem,
  type EcadDiffSummary,
} from '../../shared/drawing-diff/index';
import {
  assertCombinedRequestWithinLimit,
  assertDiffPayloadWithinLimit,
  enforceSummarySerializationCap,
  splitLinesLinear,
} from './diff-limits';
import { analyzeEcadDiff, parseEcadNetlistOrBom } from './ecad-diff-parser';
import {
  assertDrawingDiffAuthenticated,
  assertDrawingDiffWriteAuthorized,
  buildTxOpts,
  type DrawingDiffActor,
  DrawingDiffError,
  requireCollection,
  requireNumericActorId,
  runInTransaction,
  toPlain,
} from './errors';
import {
  batchAuthorizeVaultFiles,
  buildControlledPreviewUrl,
  evaluateVersionChain,
  inferDrawingKindFromFile,
  isVaultFileSignoffUnlocked,
  loadAndAuthorizeVaultFile,
  mapDiffSessionRow,
  toFileSnapshotMeta,
} from './vault-access-guard';
import {
  hasMaterializedVaultBlob,
  inspectVaultPdfPageCount,
  isVisualPreviewFile,
  loadVaultTextPairForDiff,
  resolvePreviewMimeForFile,
} from './vault-content-loader';

export {
  analyzeEcadDiff,
  assertCombinedRequestWithinLimit,
  assertDiffPayloadWithinLimit,
  batchAuthorizeVaultFiles,
  enforceSummarySerializationCap,
  inferDrawingKindFromFile,
  isVaultFileSignoffUnlocked,
  loadAndAuthorizeVaultFile,
  mapDiffSessionRow,
  parseEcadNetlistOrBom,
};

const MAX_DXF_LINES = 250_000;
const MAX_DXF_CHANGED_ENTITIES = 200;
const MAX_DXF_VERTICES_PER_ENTITY = 256;

interface ParsedDxfEntity {
  entityType: string;
  layer: string;
  label: string;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  fingerprint: string;
}

interface ParsedDxfDoc {
  layers: Record<string, number>;
  entityCounts: Record<string, number>;
  entities: ParsedDxfEntity[];
  truncated: boolean;
}

interface DraftVertex {
  x?: number;
  y?: number;
  z?: number;
  bulge?: number;
}

interface DraftDxfEntity {
  type: string;
  layer: string;
  text: string;
  block: string;
  x?: number;
  y?: number;
  z?: number;
  x2?: number;
  y2?: number;
  z2?: number;
  r?: number;
  sx?: number;
  sy?: number;
  angStart?: number;
  angEnd?: number;
  flags?: number;
  vertices: string[];
  activeVertex: DraftVertex | null;
}

function quantizeCoord(raw: string): number | undefined {
  const num = Number.parseFloat(raw);
  if (!Number.isFinite(num)) return undefined;
  return Math.round(num * 1000) / 1000;
}

function fmtOpt(val: number | undefined): string {
  return val !== undefined ? val.toFixed(3) : '';
}

function flushActiveVertex(draft: DraftDxfEntity, onTruncate: () => void): void {
  const v = draft.activeVertex;
  if (!v) return;
  draft.activeVertex = null;
  if (v.x === undefined && v.y === undefined && v.z === undefined && v.bulge === undefined) {
    return;
  }
  if (draft.x === undefined && v.x !== undefined) draft.x = v.x;
  if (draft.y === undefined && v.y !== undefined) draft.y = v.y;
  if (draft.vertices.length < MAX_DXF_VERTICES_PER_ENTITY) {
    draft.vertices.push(`${fmtOpt(v.x)},${fmtOpt(v.y)},${fmtOpt(v.z)},${fmtOpt(v.bulge)}`);
  } else {
    onTruncate();
  }
}

function finalizeDxfEntity(draft: DraftDxfEntity, onTruncate: () => void): ParsedDxfEntity {
  flushActiveVertex(draft, onTruncate);
  const layer = draft.layer || '0';
  const label = draft.text || draft.block || `${draft.type}@${layer}`;
  const vertexSig = draft.vertices.length > 0 ? draft.vertices.join(';') : '';
  const geomSig = [
    fmtOpt(draft.x),
    fmtOpt(draft.y),
    fmtOpt(draft.z),
    fmtOpt(draft.x2),
    fmtOpt(draft.y2),
    fmtOpt(draft.z2),
    fmtOpt(draft.r),
    fmtOpt(draft.sx),
    fmtOpt(draft.sy),
    fmtOpt(draft.angStart),
    fmtOpt(draft.angEnd),
    draft.flags !== undefined ? String(draft.flags) : '',
    vertexSig,
  ].join('|');

  return {
    entityType: draft.type,
    layer,
    label: label.slice(0, 120),
    x: draft.x,
    y: draft.y,
    x2: draft.x2,
    y2: draft.y2,
    fingerprint: `${draft.type}|${layer}|${geomSig}|${draft.text.slice(0, 120)}|${draft.block.slice(0, 80)}`,
  };
}

/**
 * Pure O(n) DXF ASCII entity & full geometry extractor (zero regex backtracking).
 * Captures endpoints (11/21/31), Z coords, radii/scales (40/41/42), angles/rotation (50/51),
 * per-segment LWPOLYLINE vertices & bulges (repeated 10/20/42), legacy POLYLINE + VERTEX + SEQEND
 * sequences, flags (70), text (1), and block names (2).
 */
export function parseDxfStructure(rawContent: string): ParsedDxfDoc {
  assertDiffPayloadWithinLimit(rawContent, 'DXF 图纸文本');
  const { lines, truncated: linesTruncated } = splitLinesLinear(rawContent, MAX_DXF_LINES);
  const layers: Record<string, number> = {};
  const entityCounts: Record<string, number> = {};
  const entities: ParsedDxfEntity[] = [];

  let truncated = linesTruncated;
  const markTruncated = () => {
    truncated = true;
  };

  let inEntitiesSection = false;
  let expectingSectionName = false;
  let collectingLegacyPolyline = false;
  let inLegacyVertex = false;
  let current: DraftDxfEntity | null = null;

  const commitCurrent = () => {
    if (!current) return;
    const entity = finalizeDxfEntity(current, markTruncated);
    entities.push(entity);
    layers[entity.layer] = (layers[entity.layer] ?? 0) + 1;
    entityCounts[entity.entityType] = (entityCounts[entity.entityType] ?? 0) + 1;
    current = null;
    collectingLegacyPolyline = false;
    inLegacyVertex = false;
  };

  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i]!.trim();
    const val = lines[i + 1]!.trim();

    if (code === '0') {
      const upper = val.toUpperCase();
      if (upper === 'SECTION') {
        commitCurrent();
        expectingSectionName = true;
        continue;
      }
      if (upper === 'ENDSEC' || upper === 'EOF') {
        commitCurrent();
        inEntitiesSection = false;
        expectingSectionName = false;
        if (upper === 'EOF') break;
        continue;
      }
      if (inEntitiesSection) {
        if (upper === 'VERTEX' && collectingLegacyPolyline && current) {
          flushActiveVertex(current, markTruncated);
          current.activeVertex = {};
          inLegacyVertex = true;
          continue;
        }
        if (upper === 'SEQEND') {
          if (collectingLegacyPolyline && current) {
            commitCurrent();
          }
          continue;
        }
        commitCurrent();
        if (upper && upper !== 'VERTEX') {
          current = {
            type: upper,
            layer: '0',
            text: '',
            block: '',
            vertices: [],
            activeVertex: null,
          };
          collectingLegacyPolyline = upper === 'POLYLINE';
          inLegacyVertex = false;
        }
      }
      continue;
    }

    if (expectingSectionName && code === '2') {
      inEntitiesSection = val.toUpperCase() === 'ENTITIES';
      expectingSectionName = false;
      continue;
    }

    if (!inEntitiesSection || !current) continue;

    // Legacy POLYLINE VERTEX sub-entity attributes (10/20/30/42)
    if (inLegacyVertex && current.activeVertex) {
      if (code === '10') current.activeVertex.x = quantizeCoord(val);
      else if (code === '20') current.activeVertex.y = quantizeCoord(val);
      else if (code === '30') current.activeVertex.z = quantizeCoord(val);
      else if (code === '42') current.activeVertex.bulge = quantizeCoord(val);
      continue;
    }

    if (code === '8' && val) current.layer = val.slice(0, 80);
    else if (code === '1' && val) current.text = val.slice(0, 120);
    else if (code === '2' && val && current.type === 'INSERT') current.block = val.slice(0, 80);
    else if (current.type === 'LWPOLYLINE' && (code === '10' || code === '20' || code === '42')) {
      const q = quantizeCoord(val);
      if (code === '10') {
        if (current.activeVertex && current.activeVertex.x !== undefined) {
          flushActiveVertex(current, markTruncated);
        }
        current.activeVertex = { ...(current.activeVertex ?? {}), x: q };
        if (current.x === undefined) current.x = q;
      } else if (code === '20') {
        current.activeVertex = { ...(current.activeVertex ?? {}), y: q };
        if (current.y === undefined) current.y = q;
      } else if (code === '42') {
        current.activeVertex = { ...(current.activeVertex ?? {}), bulge: q };
      }
    } else if (code === '10' && current.x === undefined) current.x = quantizeCoord(val);
    else if (code === '20' && current.y === undefined) current.y = quantizeCoord(val);
    else if (code === '30' && current.z === undefined) current.z = quantizeCoord(val);
    else if (code === '11' && current.x2 === undefined) current.x2 = quantizeCoord(val);
    else if (code === '21' && current.y2 === undefined) current.y2 = quantizeCoord(val);
    else if (code === '31' && current.z2 === undefined) current.z2 = quantizeCoord(val);
    else if (code === '40' && current.r === undefined) current.r = quantizeCoord(val);
    else if (code === '41' && current.sx === undefined) current.sx = quantizeCoord(val);
    else if (code === '42' && current.sy === undefined) current.sy = quantizeCoord(val);
    else if (code === '50' && current.angStart === undefined) current.angStart = quantizeCoord(val);
    else if (code === '51' && current.angEnd === undefined) current.angEnd = quantizeCoord(val);
    else if (code === '70' && current.flags === undefined) {
      const f = Number.parseInt(val, 10);
      if (Number.isFinite(f)) current.flags = f;
    }
  }
  commitCurrent();

  return { layers, entityCounts, entities, truncated };
}

export function analyzeDxfDiff(baseDxf: string, compareDxf: string): DxfDiffSummary {
  const baseDoc = parseDxfStructure(baseDxf);
  const compDoc = parseDxfStructure(compareDxf);

  const baseFreq = new Map<string, { count: number; sample: ParsedDxfEntity }>();
  for (const ent of baseDoc.entities) {
    const entry = baseFreq.get(ent.fingerprint);
    if (entry) entry.count += 1;
    else baseFreq.set(ent.fingerprint, { count: 1, sample: ent });
  }

  let addedCount = 0;
  let unchangedCount = 0;
  const changedEntities: DxfEntityChangeItem[] = [];
  let truncated = baseDoc.truncated || compDoc.truncated;

  for (const ent of compDoc.entities) {
    const entry = baseFreq.get(ent.fingerprint);
    if (entry && entry.count > 0) {
      entry.count -= 1;
      unchangedCount += 1;
    } else {
      addedCount += 1;
      if (changedEntities.length < MAX_DXF_CHANGED_ENTITIES) {
        changedEntities.push({
          change_type: 'added',
          entity_type: ent.entityType,
          layer: ent.layer,
          label: ent.label,
          x: ent.x,
          y: ent.y,
          x2: ent.x2,
          y2: ent.y2,
        });
      } else {
        truncated = true;
      }
    }
  }

  let removedCount = 0;
  for (const { count, sample } of baseFreq.values()) {
    if (count <= 0) continue;
    removedCount += count;
    for (let i = 0; i < count; i += 1) {
      if (changedEntities.length < MAX_DXF_CHANGED_ENTITIES) {
        changedEntities.push({
          change_type: 'removed',
          entity_type: sample.entityType,
          layer: sample.layer,
          label: sample.label,
          x: sample.x,
          y: sample.y,
          x2: sample.x2,
          y2: sample.y2,
        });
      } else {
        truncated = true;
        break;
      }
    }
  }

  const allLayers = new Set([...Object.keys(baseDoc.layers), ...Object.keys(compDoc.layers)]);
  const layerDiffs: DxfLayerDiffItem[] = Array.from(allLayers)
    .sort()
    .map((layer) => {
      const b = baseDoc.layers[layer] ?? 0;
      const c = compDoc.layers[layer] ?? 0;
      const change_type: DxfLayerDiffItem['change_type'] =
        b === 0 && c > 0
          ? 'added'
          : b > 0 && c === 0
            ? 'removed'
            : b !== c
              ? 'modified'
              : 'unchanged';
      return { layer, base_count: b, compare_count: c, delta: c - b, change_type };
    });

  const allTypes = new Set([
    ...Object.keys(baseDoc.entityCounts),
    ...Object.keys(compDoc.entityCounts),
  ]);
  const entityTypeDeltas: Record<string, { base: number; compare: number; delta: number }> = {};
  for (const t of Array.from(allTypes).sort()) {
    const b = baseDoc.entityCounts[t] ?? 0;
    const c = compDoc.entityCounts[t] ?? 0;
    entityTypeDeltas[t] = { base: b, compare: c, delta: c - b };
  }

  return {
    base_entity_total: baseDoc.entities.length,
    compare_entity_total: compDoc.entities.length,
    added_entity_count: addedCount,
    removed_entity_count: removedCount,
    unchanged_entity_count: unchangedCount,
    base_layer_count: Object.keys(baseDoc.layers).length,
    compare_layer_count: Object.keys(compDoc.layers).length,
    entity_type_deltas: entityTypeDeltas,
    layer_diffs: layerDiffs,
    changed_entities: changedEntities,
    truncated,
  };
}

export async function analyzeDrawingDiff(
  db: Database,
  rawInput: unknown,
  actor: DrawingDiffActor,
): Promise<AnalyzeDrawingDiffResponse> {
  assertDrawingDiffAuthenticated(actor);
  assertCombinedRequestWithinLimit(rawInput);

  const parsed = AnalyzeDrawingDiffInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DrawingDiffError(
      'INVALID_INPUT',
      400,
      `两版比对参数校验失败：${parsed.error.issues.map((i) => i.message).join('；')}`,
    );
  }
  const input = parsed.data;
  if (input.save_session !== false) {
    assertDrawingDiffWriteAuthorized(actor, '创建两版比对会话');
  }
  const actorNumericId = requireNumericActorId(actor);

  const baseRaw = await loadAndAuthorizeVaultFile(db, input.base_file_id, actor);
  const compRaw = await loadAndAuthorizeVaultFile(db, input.compare_file_id, actor);

  const kind: DrawingDiffKind = input.drawing_kind ?? inferDrawingKindFromFile(baseRaw);
  const baseMeta = toFileSnapshotMeta(baseRaw);
  const compMeta = toFileSnapshotMeta(compRaw);

  const baseHasBlob = hasMaterializedVaultBlob(baseRaw);
  const compHasBlob = hasMaterializedVaultBlob(compRaw);
  const basePreviewMime = isVisualPreviewFile(baseRaw) ? resolvePreviewMimeForFile(baseRaw) : null;
  const compPreviewMime = isVisualPreviewFile(compRaw) ? resolvePreviewMimeForFile(compRaw) : null;
  const basePreviewUrl = basePreviewMime && baseHasBlob ? buildControlledPreviewUrl(baseMeta.id) : null;
  const compPreviewUrl = compPreviewMime && compHasBlob ? buildControlledPreviewUrl(compMeta.id) : null;

  const basePageCount = kind === 'pdf_2d' ? await inspectVaultPdfPageCount(baseRaw) : null;
  const compPageCount = kind === 'pdf_2d' ? await inspectVaultPdfPageCount(compRaw) : null;

  const { chain, warnings } = evaluateVersionChain(
    baseMeta,
    compMeta,
    String(baseRaw.sha256 ?? ''),
    String(compRaw.sha256 ?? ''),
    basePageCount,
    compPageCount,
  );

  let dxf: DxfDiffSummary | undefined;
  let ecad: EcadDiffSummary | undefined;
  let analysisSource: DiffAnalysisSource = 'metadata_only';

  if (kind === 'dxf_2d') {
    if (input.base_content !== undefined || input.compare_content !== undefined) {
      dxf = analyzeDxfDiff(input.base_content ?? '', input.compare_content ?? '');
      analysisSource = 'inline';
    } else {
      const { baseText, compText } = loadVaultTextPairForDiff(baseRaw, compRaw);
      if (baseText !== null && compText !== null) {
        dxf = analyzeDxfDiff(baseText, compText);
        analysisSource = 'vault_file';
      } else {
        warnings.push('受控电子仓尚未落盘两版 DXF 文本正文，本次仅完成元信息与版本链核验');
      }
    }
  } else if (kind === 'ecad_sch' || kind === 'ecad_pcb') {
    if (input.base_ecad_items || input.compare_ecad_items) {
      ecad = analyzeEcadDiff(input.base_ecad_items ?? [], input.compare_ecad_items ?? []);
      analysisSource = 'inline';
    } else if (input.base_content !== undefined || input.compare_content !== undefined) {
      ecad = analyzeEcadDiff(input.base_content ?? '', input.compare_content ?? '');
      analysisSource = 'inline';
    } else {
      const { baseText, compText } = loadVaultTextPairForDiff(baseRaw, compRaw);
      if (baseText !== null && compText !== null) {
        ecad = analyzeEcadDiff(baseText, compText);
        analysisSource = 'vault_file';
      } else {
        warnings.push('受控电子仓尚未落盘两版 ECAD 网表/位号文件，本次仅完成元信息与版本链核验');
      }
    }
    if (ecad && !ecad.placement_data_present && kind === 'ecad_pcb') {
      warnings.push('当前 PCB 输入仅含 BOM/网表摘要，无器件坐标数据，未执行布局坐标比对');
    }
  } else if (kind === 'pdf_2d') {
    if (basePreviewUrl && compPreviewUrl) {
      analysisSource = 'vault_file';
    } else {
      warnings.push('受控电子仓尚未落盘两版 PDF 可视化文件，当前仅展示元信息与版本链核验');
    }
  }

  const nowIso = new Date().toISOString();
  const rawSummary: DrawingDiffSummaryPayload = {
    kind,
    analysis_source: analysisSource,
    has_visual_preview: Boolean(basePreviewUrl && compPreviewUrl),
    base_preview_url: basePreviewUrl,
    compare_preview_url: compPreviewUrl,
    base_preview_mime: basePreviewUrl ? basePreviewMime : null,
    compare_preview_mime: compPreviewUrl ? compPreviewMime : null,
    analyzed_at: nowIso,
    base_file: baseMeta,
    compare_file: compMeta,
    version_chain: chain,
    ...(dxf ? { dxf } : {}),
    ...(ecad ? { ecad } : {}),
    warnings,
  };
  const summary = enforceSummarySerializationCap(rawSummary);

  if (input.save_session === false) {
    return { session: null, summary };
  }

  const sessCol = requireCollection(db, 'rd_plm_diff_sessions');
  const created = await runInTransaction(db, async (tx) => {
    const row = await sessCol.model.create(
      {
        base_file_id: baseMeta.id,
        compare_file_id: compMeta.id,
        drawing_kind: kind,
        diff_summary_json: summary,
        created_by_user_id: actorNumericId,
        created_by_name: actor.name,
        created_at: nowIso,
      },
      buildTxOpts(tx),
    );
    return mapDiffSessionRow(toPlain(row));
  });

  return { session: created, summary };
}
