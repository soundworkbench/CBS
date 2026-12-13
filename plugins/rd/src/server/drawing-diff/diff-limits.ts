import {
  type DrawingDiffSummaryPayload,
  MAX_DIFF_SUMMARY_JSON_BYTES,
  MAX_DRAWING_DIFF_INPUT_BYTES,
  MAX_ECAD_ITEMS,
} from '../../shared/drawing-diff/index';
import { DrawingDiffError } from './errors';

const SUMMARY_TRUNCATION_WARNING =
  '差异明细序列化体积超出 512KB 上限，已自动截断明细列表（计数统计保持完整）';

export function assertDiffPayloadWithinLimit(content: string, label: string): void {
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > MAX_DRAWING_DIFF_INPUT_BYTES) {
    throw new DrawingDiffError(
      'PAYLOAD_TOO_LARGE',
      413,
      `${label} 超出 5MB 安全上限（当前 ${(bytes / (1024 * 1024)).toFixed(2)} MB），已拒绝解析`,
      { maxBytes: MAX_DRAWING_DIFF_INPUT_BYTES, actualBytes: bytes },
    );
  }
}

/**
 * Enforces a unified 5 MiB combined byte budget when loading two files from the vault.
 */
export function assertCombinedVaultBytesWithinLimit(baseBytes: number, compBytes: number): void {
  const totalBytes = Math.max(0, baseBytes) + Math.max(0, compBytes);
  if (totalBytes > MAX_DRAWING_DIFF_INPUT_BYTES) {
    throw new DrawingDiffError(
      'PAYLOAD_TOO_LARGE',
      413,
      `受控电子仓两版图档合并体积 ${(totalBytes / (1024 * 1024)).toFixed(2)} MB 超出 5MB 在线比对上限，已拒绝解析`,
      { maxBytes: MAX_DRAWING_DIFF_INPUT_BYTES, actualBytes: totalBytes },
    );
  }
}

/**
 * Enforces a single combined request byte budget (5 MiB) across ALL raw and structured
 * input fields BEFORE parsing, blocking mixed text + JSON amplification attacks.
 */
export function assertCombinedRequestWithinLimit(rawInput: unknown): void {
  if (!rawInput || typeof rawInput !== 'object') return;
  const obj = rawInput as Record<string, unknown>;
  let totalBytes = 0;

  const addText = (val: unknown) => {
    if (typeof val === 'string') totalBytes += Buffer.byteLength(val, 'utf8');
  };
  addText(obj.base_content);
  addText(obj.compare_content);

  const addStructured = (val: unknown) => {
    if (val === undefined || val === null) return;
    if (Array.isArray(val) && val.length > MAX_ECAD_ITEMS) {
      throw new DrawingDiffError(
        'PAYLOAD_TOO_LARGE',
        413,
        `ECAD 器件列表超过单次比对上限（${MAX_ECAD_ITEMS} 项），已拒绝解析`,
        { maxItems: MAX_ECAD_ITEMS, actualItems: val.length },
      );
    }
    try {
      totalBytes += Buffer.byteLength(JSON.stringify(val), 'utf8');
    } catch {
      throw new DrawingDiffError('INVALID_INPUT', 400, '结构化比对数据无法序列化');
    }
  };

  addStructured(obj.base_ecad_items);
  addStructured(obj.compare_ecad_items);

  if (totalBytes > MAX_DRAWING_DIFF_INPUT_BYTES) {
    throw new DrawingDiffError(
      'PAYLOAD_TOO_LARGE',
      413,
      `两版比对请求总输入超出 5MB 安全上限（当前 ${(totalBytes / (1024 * 1024)).toFixed(2)} MB），已拒绝解析`,
      { maxBytes: MAX_DRAWING_DIFF_INPUT_BYTES, actualBytes: totalBytes },
    );
  }
}

/**
 * Pure O(n) linear line splitter without backtracking regexes (ReDoS-immune).
 */
export function splitLinesLinear(
  text: string,
  maxLines: number,
): { lines: string[]; truncated: boolean } {
  const lines: string[] = [];
  let start = 0;
  const len = text.length;
  while (start <= len) {
    if (lines.length >= maxLines) {
      return { lines, truncated: true };
    }
    const idx = text.indexOf('\n', start);
    if (idx === -1) {
      let piece = text.slice(start);
      if (piece.endsWith('\r')) piece = piece.slice(0, -1);
      lines.push(piece);
      break;
    }
    let piece = text.slice(start, idx);
    if (piece.endsWith('\r')) piece = piece.slice(0, -1);
    lines.push(piece);
    start = idx + 1;
  }
  return { lines, truncated: false };
}

/**
 * Enforces a hard serialized UTF-8 JSON byte cap (default 512 KiB) on `diff_summary_json`
 * before DB JSONB persistence and HTTP response serialization.
 * Appends the truncation notice BEFORE trimming, progressively shrinks ECAD items,
 * DXF changed entities, DXF layer diffs, DXF entity type deltas, and warnings, and
 * strictly rejects (413) if even the minimal shell cannot fit within `maxBytes`.
 */
export function enforceSummarySerializationCap(
  summary: DrawingDiffSummaryPayload,
  maxBytes: number = MAX_DIFF_SUMMARY_JSON_BYTES,
): DrawingDiffSummaryPayload {
  const measure = (obj: DrawingDiffSummaryPayload) =>
    Buffer.byteLength(JSON.stringify(obj), 'utf8');
  if (measure(summary) <= maxBytes) return summary;

  const warnings = summary.warnings.includes(SUMMARY_TRUNCATION_WARNING)
    ? [...summary.warnings]
    : [...summary.warnings, SUMMARY_TRUNCATION_WARNING];

  const trimmed: DrawingDiffSummaryPayload = {
    ...summary,
    warnings,
    summary_truncated: true,
    ...(summary.ecad
      ? { ecad: { ...summary.ecad, items: [...summary.ecad.items], truncated: true } }
      : {}),
    ...(summary.dxf
      ? {
          dxf: {
            ...summary.dxf,
            changed_entities: [...summary.dxf.changed_entities],
            layer_diffs: [...summary.dxf.layer_diffs],
            entity_type_deltas: { ...summary.dxf.entity_type_deltas },
            truncated: true,
          },
        }
      : {}),
  };

  // Phase 1: shrink detail arrays (ecad.items & dxf.changed_entities)
  while (measure(trimmed) > maxBytes) {
    let shrank = false;
    if (trimmed.ecad && trimmed.ecad.items.length > 0) {
      trimmed.ecad.items.length = Math.floor(trimmed.ecad.items.length / 2);
      shrank = true;
    }
    if (trimmed.dxf && trimmed.dxf.changed_entities.length > 0) {
      trimmed.dxf.changed_entities.length = Math.floor(trimmed.dxf.changed_entities.length / 2);
      shrank = true;
    }
    if (!shrank) break;
  }

  // Phase 2: shrink dxf.layer_diffs
  while (measure(trimmed) > maxBytes && trimmed.dxf && trimmed.dxf.layer_diffs.length > 0) {
    trimmed.dxf.layer_diffs.length = Math.floor(trimmed.dxf.layer_diffs.length / 2);
  }

  // Phase 3: shrink dxf.entity_type_deltas map
  if (measure(trimmed) > maxBytes && trimmed.dxf) {
    const keys = Object.keys(trimmed.dxf.entity_type_deltas);
    let keep = keys.length;
    while (measure(trimmed) > maxBytes && keep > 0) {
      keep = Math.floor(keep / 2);
      const nextMap: Record<string, { base: number; compare: number; delta: number }> = {};
      for (let i = 0; i < keep; i += 1) {
        const k = keys[i]!;
        nextMap[k] = trimmed.dxf.entity_type_deltas[k]!;
      }
      trimmed.dxf.entity_type_deltas = nextMap;
    }
  }

  // Phase 4: compact warnings to just the truncation notice
  if (measure(trimmed) > maxBytes && trimmed.warnings.length > 1) {
    trimmed.warnings = [SUMMARY_TRUNCATION_WARNING];
  }

  const finalBytes = measure(trimmed);
  if (finalBytes > maxBytes) {
    throw new DrawingDiffError(
      'SUMMARY_SIZE_LIMIT_EXCEEDED',
      413,
      `差异摘要序列化体积（${finalBytes} B）仍超出上限（${maxBytes} B），已拒绝持久化`,
      { maxBytes, actualBytes: finalBytes },
    );
  }

  return trimmed;
}
