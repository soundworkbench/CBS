import {
  type EcadComponentItem,
  type EcadDiffChangeType,
  type EcadDiffItem,
  type EcadDiffSummary,
  type EcadPlacementSnapshot,
  MAX_ECAD_DIFF_ITEMS,
  MAX_ECAD_ITEMS,
  MAX_ECAD_NETS_PER_ITEM,
  MAX_ECAD_PIN_NETS_KEYS,
  MAX_ECAD_SUMMARY_NETS_PER_ITEM,
  MAX_ECAD_TOTAL_NET_EDGES,
} from '../../shared/drawing-diff/index';
import {
  assertCombinedRequestWithinLimit,
  assertDiffPayloadWithinLimit,
  enforceSummarySerializationCap,
  splitLinesLinear,
} from './diff-limits';
import { DrawingDiffError } from './errors';

export {
  assertCombinedRequestWithinLimit,
  assertDiffPayloadWithinLimit,
  enforceSummarySerializationCap,
  splitLinesLinear,
};

function parseFiniteNum(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const num = typeof raw === 'number' ? raw : Number.parseFloat(String(raw).trim());
  return Number.isFinite(num) ? num : undefined;
}

function quantizeCoord(val: number | undefined, precision = 1000): number | null {
  if (val === undefined || !Number.isFinite(val)) return null;
  return Math.round(val * precision) / precision;
}

function extractPlacement(item: EcadComponentItem): EcadPlacementSnapshot | null {
  const layer = item.layer?.trim() ? item.layer.trim().toUpperCase().slice(0, 64) : null;
  const x = quantizeCoord(item.x, 1000);
  const y = quantizeCoord(item.y, 1000);
  const rotation = quantizeCoord(item.rotation, 100);
  if (layer === null && x === null && y === null && rotation === null) return null;
  return { layer, x, y, rotation };
}

function placementsEqual(a: EcadPlacementSnapshot | null, b: EcadPlacementSnapshot | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.layer === b.layer && a.x === b.x && a.y === b.y && a.rotation === b.rotation;
}

function formatPlacement(p: EcadPlacementSnapshot | null): string {
  if (!p) return '无坐标';
  const parts: string[] = [];
  if (p.layer) parts.push(p.layer);
  if (p.x !== null || p.y !== null) parts.push(`(${p.x ?? '?'},${p.y ?? '?'})`);
  if (p.rotation !== null) parts.push(`${p.rotation}°`);
  return parts.join(' ');
}

function normalizeNetsBounded(
  item: EcadComponentItem,
  budget: { remainingEdges: number },
): string[] {
  const set = new Set<string>();
  const addNet = (label: string) => {
    const clean = label.trim().slice(0, 120);
    if (!clean || set.has(clean)) return;
    if (set.size >= MAX_ECAD_NETS_PER_ITEM) {
      throw new DrawingDiffError(
        'PAYLOAD_TOO_LARGE',
        413,
        `器件 ${item.refdes} 网络连接数超出单器件上限（${MAX_ECAD_NETS_PER_ITEM}）`,
      );
    }
    if (budget.remainingEdges <= 0) {
      throw new DrawingDiffError(
        'PAYLOAD_TOO_LARGE',
        413,
        `ECAD 网表总连接边数超出安全上限（${MAX_ECAD_TOTAL_NET_EDGES}），已拦截放大输入`,
      );
    }
    budget.remainingEdges -= 1;
    set.add(clean);
  };

  if (Array.isArray(item.nets)) {
    for (const n of item.nets) addNet(String(n));
  }
  if (item.pin_nets && typeof item.pin_nets === 'object') {
    const entries = Object.entries(item.pin_nets);
    if (entries.length > MAX_ECAD_PIN_NETS_KEYS) {
      throw new DrawingDiffError(
        'PAYLOAD_TOO_LARGE',
        413,
        `器件 ${item.refdes} pin_nets 键数超出上限（${MAX_ECAD_PIN_NETS_KEYS}）`,
      );
    }
    for (const [pin, net] of entries) {
      const cleanNet = String(net).trim();
      if (cleanNet) addNet(`${pin.trim()}:${cleanNet}`);
    }
  }
  return Array.from(set).sort();
}

function splitDelimitedFields(line: string, delim: string): string[] {
  const out: string[] = [];
  let buf = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === delim && !inQuotes) {
      out.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  out.push(buf.trim());
  return out;
}

/**
 * Pure O(n) bounded ECAD parser supporting JSON, CSV/TSV BOM/Placement, and OrCAD/Altium netlists.
 * Enforces strict component count AND total net-edge count limits BEFORE expanding multi-refdes rows.
 */
export function parseEcadNetlistOrBom(rawContent: string): EcadComponentItem[] {
  assertDiffPayloadWithinLimit(rawContent, 'ECAD 网表/位号清单');
  const trimmed = rawContent.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.components)
          ? parsed.components
          : null;
      if (arr) {
        if (arr.length > MAX_ECAD_ITEMS) {
          throw new DrawingDiffError(
            'PAYLOAD_TOO_LARGE',
            413,
            `ECAD JSON 器件数超出安全上限（${MAX_ECAD_ITEMS}）`,
          );
        }
        return arr.flatMap((row: any) => {
          const refdes = String(row?.refdes ?? row?.designator ?? '').trim();
          if (!refdes) return [];
          return [
            {
              refdes: refdes.slice(0, 64),
              value: String(row?.value ?? '').trim().slice(0, 200),
              footprint: String(row?.footprint ?? row?.package ?? '').trim().slice(0, 200),
              part_no: row?.part_no ? String(row.part_no).trim().slice(0, 120) : undefined,
              nets: Array.isArray(row?.nets)
                ? row.nets.map((n: unknown) => String(n).trim())
                : undefined,
              pin_nets:
                row?.pin_nets && typeof row.pin_nets === 'object' ? row.pin_nets : undefined,
              layer: row?.layer ? String(row.layer).trim().slice(0, 64) : undefined,
              x: parseFiniteNum(row?.x),
              y: parseFiniteNum(row?.y),
              rotation: parseFiniteNum(row?.rotation ?? row?.rot),
            },
          ];
        });
      }
    } catch (err) {
      if (err instanceof DrawingDiffError) throw err;
    }
  }

  const { lines } = splitLinesLinear(trimmed, MAX_ECAD_ITEMS + 2000);
  const compMap = new Map<string, EcadComponentItem>();
  let totalNetEdges = 0;

  const ensureComp = (refdes: string) => {
    const key = refdes.trim().toUpperCase().slice(0, 64);
    let item = compMap.get(key);
    if (!item) {
      if (compMap.size >= MAX_ECAD_ITEMS) {
        throw new DrawingDiffError(
          'PAYLOAD_TOO_LARGE',
          413,
          `ECAD 展开器件总数超出安全上限（${MAX_ECAD_ITEMS}），已拦截输入放大`,
        );
      }
      item = { refdes: key, value: '', footprint: '', nets: [] };
      compMap.set(key, item);
    }
    return item;
  };

  const pushCompNet = (item: EcadComponentItem, netLabel: string) => {
    const clean = netLabel.trim().slice(0, 120);
    if (!clean) return;
    item.nets = item.nets ?? [];
    if (item.nets.length >= MAX_ECAD_NETS_PER_ITEM) {
      throw new DrawingDiffError(
        'PAYLOAD_TOO_LARGE',
        413,
        `器件 ${item.refdes} 网络连接数超出单器件上限（${MAX_ECAD_NETS_PER_ITEM}）`,
      );
    }
    totalNetEdges += 1;
    if (totalNetEdges > MAX_ECAD_TOTAL_NET_EDGES) {
      throw new DrawingDiffError(
        'PAYLOAD_TOO_LARGE',
        413,
        `ECAD 网表总连接边数超出安全上限（${MAX_ECAD_TOTAL_NET_EDGES}），已拦截输入放大`,
      );
    }
    item.nets.push(clean);
  };

  const firstNonEmpty = lines.find((l) => l.trim().length > 0)?.trim().toUpperCase() ?? '';
  const isTextNetlist =
    firstNonEmpty.startsWith('$PACKAGES') ||
    firstNonEmpty.startsWith('$NETS') ||
    firstNonEmpty.startsWith('COMP ') ||
    firstNonEmpty.startsWith('NET ');

  if (isTextNetlist) {
    let section: 'none' | 'packages' | 'nets' = 'none';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) continue;
      const upper = line.toUpperCase();
      if (upper === '$PACKAGES') {
        section = 'packages';
        continue;
      }
      if (upper === '$NETS') {
        section = 'nets';
        continue;
      }
      if (upper === '$END') {
        section = 'none';
        continue;
      }
      if (upper.startsWith('COMP ')) {
        const parts = line.slice(5).split(';').map((s) => s.trim());
        if (parts[0]) {
          const item = ensureComp(parts[0]);
          if (parts[1]) item.value = parts[1].slice(0, 200);
          if (parts[2]) item.footprint = parts[2].slice(0, 200);
          if (parts[3]) item.layer = parts[3].slice(0, 64);
          if (parts[4]) item.x = parseFiniteNum(parts[4]);
          if (parts[5]) item.y = parseFiniteNum(parts[5]);
          if (parts[6]) item.rotation = parseFiniteNum(parts[6]);
        }
        continue;
      }
      if (upper.startsWith('NET ')) {
        const colonIdx = line.indexOf(':');
        if (colonIdx > 4) {
          const netName = line.slice(4, colonIdx).trim();
          const nodes = line.slice(colonIdx + 1).split(/[,\s]+/).filter(Boolean);
          for (const node of nodes) {
            const dotIdx = node.indexOf('.');
            const ref = dotIdx > 0 ? node.slice(0, dotIdx) : node;
            const pin = dotIdx > 0 ? node.slice(dotIdx + 1) : '';
            const item = ensureComp(ref);
            pushCompNet(item, pin ? `${pin}:${netName}` : netName);
          }
        }
        continue;
      }
      if (section === 'packages') {
        const semiIdx = line.indexOf(';');
        if (semiIdx > 0) {
          const left = line.slice(0, semiIdx);
          const refs = line.slice(semiIdx + 1).split(/[,\s]+/).filter(Boolean);
          const bangIdx = left.indexOf('!');
          const footprint = (bangIdx >= 0 ? left.slice(0, bangIdx) : left).trim().slice(0, 200);
          const value = (bangIdx >= 0 ? left.slice(bangIdx + 1) : '').trim().slice(0, 200);
          for (const r of refs) {
            const item = ensureComp(r);
            item.footprint = footprint;
            item.value = value;
          }
        }
      } else if (section === 'nets') {
        const semiIdx = line.indexOf(';');
        if (semiIdx > 0) {
          const netName = line.slice(0, semiIdx).trim();
          const nodes = line.slice(semiIdx + 1).split(/[,\s]+/).filter(Boolean);
          for (const node of nodes) {
            const dotIdx = node.indexOf('.');
            const ref = dotIdx > 0 ? node.slice(0, dotIdx) : node;
            const pin = dotIdx > 0 ? node.slice(dotIdx + 1) : '';
            const item = ensureComp(ref);
            pushCompNet(item, pin ? `${pin}:${netName}` : netName);
          }
        }
      }
    }
    return Array.from(compMap.values());
  }

  const delim = lines[0]!.includes('\t') ? '\t' : ',';
  const headerCols = splitDelimitedFields(lines[0]!, delim).map((c) => c.toLowerCase());
  const refIdx = headerCols.findIndex((c) =>
    ['refdes', 'designator', 'reference', 'ref', '位号'].includes(c),
  );
  const valIdx = headerCols.findIndex((c) =>
    ['value', 'spec', '参数', '规格值', '值'].includes(c),
  );
  const fpIdx = headerCols.findIndex((c) =>
    ['footprint', 'package', 'pkg', '封装'].includes(c),
  );
  const netIdx = headerCols.findIndex((c) => ['nets', 'net', 'netlist', '网络'].includes(c));
  const layerIdx = headerCols.findIndex((c) => ['layer', 'side', '层', '板面'].includes(c));
  const xIdx = headerCols.findIndex((c) => ['x', 'posx', 'mid x', 'x_mm', 'x坐标'].includes(c));
  const yIdx = headerCols.findIndex((c) => ['y', 'posy', 'mid y', 'y_mm', 'y坐标'].includes(c));
  const rotIdx = headerCols.findIndex((c) => ['rotation', 'rot', 'angle', '角度'].includes(c));

  const startRow = refIdx >= 0 ? 1 : 0;
  const effectiveRefIdx = refIdx >= 0 ? refIdx : 0;
  const effectiveValIdx = valIdx >= 0 ? valIdx : 1;
  const effectiveFpIdx = fpIdx >= 0 ? fpIdx : 2;
  const effectiveNetIdx = netIdx >= 0 ? netIdx : 3;

  for (let i = startRow; i < lines.length; i += 1) {
    const rawLine = lines[i]!.trim();
    if (!rawLine) continue;
    const cols = splitDelimitedFields(rawLine, delim);
    const rawRef = cols[effectiveRefIdx] ?? '';
    if (!rawRef) continue;
    const refs = rawRef.split(/[\s;]+/).filter(Boolean);
    const val = (cols[effectiveValIdx] ?? '').slice(0, 200);
    const fp = (cols[effectiveFpIdx] ?? '').slice(0, 200);
    const rawNets = cols[effectiveNetIdx] ?? '';
    const nets = rawNets ? rawNets.split(/[;|/]+/).map((s) => s.trim()).filter(Boolean) : [];
    const layer = layerIdx >= 0 && cols[layerIdx] ? cols[layerIdx]!.slice(0, 64) : undefined;
    const x = xIdx >= 0 ? parseFiniteNum(cols[xIdx]) : undefined;
    const y = yIdx >= 0 ? parseFiniteNum(cols[yIdx]) : undefined;
    const rotation = rotIdx >= 0 ? parseFiniteNum(cols[rotIdx]) : undefined;

    for (const r of refs) {
      const item = ensureComp(r);
      item.value = val;
      item.footprint = fp;
      if (layer !== undefined) item.layer = layer;
      if (x !== undefined) item.x = x;
      if (y !== undefined) item.y = y;
      if (rotation !== undefined) item.rotation = rotation;
      for (const n of nets) pushCompNet(item, n);
    }
  }
  return Array.from(compMap.values());
}

export function analyzeEcadDiff(
  baseInput: string | readonly EcadComponentItem[],
  compareInput: string | readonly EcadComponentItem[],
): EcadDiffSummary {
  const baseList = typeof baseInput === 'string' ? parseEcadNetlistOrBom(baseInput) : [...baseInput];
  const compList =
    typeof compareInput === 'string' ? parseEcadNetlistOrBom(compareInput) : [...compareInput];

  if (baseList.length > MAX_ECAD_ITEMS || compList.length > MAX_ECAD_ITEMS) {
    throw new DrawingDiffError(
      'PAYLOAD_TOO_LARGE',
      413,
      `ECAD 器件数超出安全上限（${MAX_ECAD_ITEMS}）`,
    );
  }

  const baseMap = new Map<string, EcadComponentItem>();
  for (const item of baseList) {
    const key = item.refdes.trim().toUpperCase().slice(0, 64);
    if (key) baseMap.set(key, { ...item, refdes: key });
  }
  const compMap = new Map<string, EcadComponentItem>();
  for (const item of compList) {
    const key = item.refdes.trim().toUpperCase().slice(0, 64);
    if (key) compMap.set(key, { ...item, refdes: key });
  }

  const edgeBudget = { remainingEdges: MAX_ECAD_TOTAL_NET_EDGES };
  const allRefs = Array.from(new Set([...baseMap.keys(), ...compMap.keys()])).sort();
  let addedCount = 0;
  let removedCount = 0;
  let valueChangedCount = 0;
  let footprintChangedCount = 0;
  let netChangedCount = 0;
  let placementChangedCount = 0;
  let unchangedCount = 0;
  let placementDataPresent = false;
  let truncated = false;
  const items: EcadDiffItem[] = [];

  for (const refdes of allRefs) {
    const b = baseMap.get(refdes);
    const c = compMap.get(refdes);
    const bPlace = b ? extractPlacement(b) : null;
    const cPlace = c ? extractPlacement(c) : null;
    if (bPlace || cPlace) placementDataPresent = true;

    if (!b && c) {
      addedCount += 1;
      const cNets = normalizeNetsBounded(c, edgeBudget);
      if (items.length < MAX_ECAD_DIFF_ITEMS) {
        items.push({
          refdes,
          change_type: 'added',
          changed_fields: [],
          base_value: null,
          compare_value: c.value || null,
          base_footprint: null,
          compare_footprint: c.footprint || null,
          base_nets: [],
          compare_nets: cNets.slice(0, MAX_ECAD_SUMMARY_NETS_PER_ITEM),
          base_placement: null,
          compare_placement: cPlace,
          summary: `新增器件 ${refdes} (${c.value || '未标注'} / ${c.footprint || '未标注'})`,
        });
      } else truncated = true;
      continue;
    }

    if (b && !c) {
      removedCount += 1;
      const bNets = normalizeNetsBounded(b, edgeBudget);
      if (items.length < MAX_ECAD_DIFF_ITEMS) {
        items.push({
          refdes,
          change_type: 'removed',
          changed_fields: [],
          base_value: b.value || null,
          compare_value: null,
          base_footprint: b.footprint || null,
          compare_footprint: null,
          base_nets: bNets.slice(0, MAX_ECAD_SUMMARY_NETS_PER_ITEM),
          compare_nets: [],
          base_placement: bPlace,
          compare_placement: null,
          summary: `删除器件 ${refdes} (${b.value || '未标注'} / ${b.footprint || '未标注'})`,
        });
      } else truncated = true;
      continue;
    }

    if (!b || !c) continue;
    const bNets = normalizeNetsBounded(b, edgeBudget);
    const cNets = normalizeNetsBounded(c, edgeBudget);
    const valueDiff = b.value.trim() !== c.value.trim();
    const fpDiff = b.footprint.trim() !== c.footprint.trim();
    const netDiff =
      bNets.length !== cNets.length || bNets.some((net, idx) => net !== cNets[idx]);
    const placeDiff = !placementsEqual(bPlace, cPlace);

    if (!valueDiff && !fpDiff && !netDiff && !placeDiff) {
      unchangedCount += 1;
      continue;
    }

    const changedFields: Array<'value' | 'footprint' | 'nets' | 'placement'> = [];
    if (valueDiff) {
      changedFields.push('value');
      valueChangedCount += 1;
    }
    if (fpDiff) {
      changedFields.push('footprint');
      footprintChangedCount += 1;
    }
    if (netDiff) {
      changedFields.push('nets');
      netChangedCount += 1;
    }
    if (placeDiff) {
      changedFields.push('placement');
      placementChangedCount += 1;
    }

    const changeType: EcadDiffChangeType = netDiff
      ? 'net_changed'
      : fpDiff
        ? 'footprint_changed'
        : valueDiff
          ? 'value_changed'
          : 'placement_changed';

    const notes: string[] = [];
    if (valueDiff) notes.push(`值 ${b.value || '—'}→${c.value || '—'}`);
    if (fpDiff) notes.push(`封装 ${b.footprint || '—'}→${c.footprint || '—'}`);
    if (netDiff) {
      notes.push(
        `网络 [${bNets.slice(0, 6).join(',')}]→[${cNets.slice(0, 6).join(',')}]`,
      );
    }
    if (placeDiff) {
      notes.push(`坐标 ${formatPlacement(bPlace)}→${formatPlacement(cPlace)}`);
    }

    if (items.length < MAX_ECAD_DIFF_ITEMS) {
      items.push({
        refdes,
        change_type: changeType,
        changed_fields: changedFields,
        base_value: b.value || null,
        compare_value: c.value || null,
        base_footprint: b.footprint || null,
        compare_footprint: c.footprint || null,
        base_nets: bNets.slice(0, MAX_ECAD_SUMMARY_NETS_PER_ITEM),
        compare_nets: cNets.slice(0, MAX_ECAD_SUMMARY_NETS_PER_ITEM),
        base_placement: bPlace,
        compare_placement: cPlace,
        summary: `${refdes}: ${notes.join('；')}`,
      });
    } else truncated = true;
  }

  return {
    base_count: baseMap.size,
    compare_count: compMap.size,
    added_count: addedCount,
    removed_count: removedCount,
    value_changed_count: valueChangedCount,
    footprint_changed_count: footprintChangedCount,
    net_changed_count: netChangedCount,
    placement_changed_count: placementChangedCount,
    unchanged_count: unchangedCount,
    placement_data_present: placementDataPresent,
    analysis_scope: placementDataPresent ? 'bom_netlist_and_placement' : 'bom_netlist_only',
    items,
    truncated,
  };
}
