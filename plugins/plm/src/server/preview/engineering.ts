import * as CFB from 'cfb';
import identify from 'whats-that-gerber';
import stackup from 'pcb-stackup';
import { isDsnNoisePath, isDsnNoiseRef, MiB, type Board, type PreviewEntry, type Structure } from '../../shared/drawingPreview';

export function isExcludedGerber(filename: string): boolean {
  const base = (filename.split('/').pop() ?? '').toLowerCase();
  if (!base) return true;
  if (/place.*\.txt$/i.test(base)) return true;
  if (base.includes('bom')) return true;
  if (/\.(?:rep|lst|log|ipc|xlsx|pdf)$/.test(base)) return true;
  if (/(?:^|[_.-])ad[tb]\.art$/.test(base)) return true;
  return false;
}

export function isExcellonDrill(text: string): boolean {
  const head = text.slice(0, 2048);
  if (!/^\s*(?:;[^\n]*\r?\n\s*)*(?:M48\b|%\s*\r?\n|FMAT,\d|INCH|METRIC)/i.test(head)) return false;
  return /(?:^|\n)\s*(?:M48\b|T0?\d+C[\d.]+|X[+-]?\d+Y[+-]?\d+)/i.test(head);
}

function classifyAllegroLayer(stem: string): { type: string; side: string } | null {
  // Allegro drill drawings contain symbols and legends, not drilled holes.
  if (/(?:^|[_.-])drill/.test(stem)) return null;
  // Match the full layer suffix before the side alone can be mistaken for copper.
  if (/(?:^|[_.-])(?:(?:soldermask|sm)[_.-]top|smt)$/.test(stem)) {
    return { type: 'soldermask', side: 'top' };
  }
  if (/(?:^|[_.-])(?:(?:soldermask|sm)[_.-]bottom|smb)$/.test(stem)) {
    return { type: 'soldermask', side: 'bottom' };
  }
  if (/(?:^|[_.-])(?:(?:silkscreen|silk)[_.-]top|sst)$/.test(stem)) {
    return { type: 'silkscreen', side: 'top' };
  }
  if (/(?:^|[_.-])(?:(?:silkscreen|silk)[_.-]bottom|ssb)$/.test(stem)) {
    return { type: 'silkscreen', side: 'bottom' };
  }
  if (/(?:^|[_.-])(?:(?:pastemask|pm)[_.-]top|spt)$/.test(stem)) {
    return { type: 'solderpaste', side: 'top' };
  }
  if (/(?:^|[_.-])(?:(?:pastemask|pm)[_.-]bottom|spb)$/.test(stem)) {
    return { type: 'solderpaste', side: 'bottom' };
  }
  if (/(?:^|[_.-])(?:boardoutline|outline|edge|profile).*$/.test(stem)) {
    return { type: 'outline', side: 'all' };
  }
  if (/(?:^|[_.-])(?:art(?:0?[2-9]|1[0-6])|in\d+|(?:gnd|pwr|vcc|inner)\d*)(?:[_.-].*)?$/.test(stem)) {
    return { type: 'copper', side: 'inner' };
  }
  if (/(?:^|[_.-])top$/.test(stem)) return { type: 'copper', side: 'top' };
  if (/(?:^|[_.-])(?:bottom|bot)$/.test(stem)) return { type: 'copper', side: 'bottom' };
  return null;
}

export function classifyLayer(
  filename: string,
  identified?: Record<string, { type?: string | null; side?: string | null }>,
): { type: string; side: string } | null {
  const base = (filename.split('/').pop() ?? '').toLowerCase();
  if (!base || isExcludedGerber(base)) return null;
  if (base.endsWith('.art')) return classifyAllegroLayer(base.slice(0, -4));
  if (base.endsWith('.rou')) return null;
  if (/\.(?:drl|ncd|xln)$/.test(base)) return { type: 'drill', side: 'all' };
  if (/\.txt$/i.test(base)) {
    return /(?:drill|drl|nc|excellon|pth|npth)/i.test(base) && !/(?:readme|note|info|spec|change|history)/i.test(base)
      ? { type: 'drill', side: 'all' }
      : null;
  }
  const info = identified ? identified[filename] : identify([filename])[filename];
  if (info?.type && info?.side && info.type !== 'drawing') {
    return { type: info.type, side: info.side };
  }
  return null;
}

export function listLayers(entries: PreviewEntry[]) {
  const files = entries.filter(e => !e.directory && /\.[a-z\d]{2,10}$/i.test(e.name));
  const types = identify(files.map(f => f.name));
  for (const file of files) {
    const layer = classifyLayer(file.name, types);
    if (layer) file.layer = layer.side + '/' + layer.type;
  }
  return files.filter(f => f.layer);
}

const outlineGapMm = 0.05;
type Point = [number, number];
type Segment = { kind: string; from: Point; to: Point; args: number[] };
type Subpath = { raw: string; start: Point; end: Point; closed: boolean; segments: Segment[] };
const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, A: 7, C: 6, Q: 4 };

function parseOutline(d: string) {
  const paths: Subpath[] = [];
  const number = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
  const flag = /[01]/y;
  const separator = /[\s,]*/y;
  let point: Point = [0, 0];
  for (const raw of d.trim().split(/(?=[Mm])/)) {
    if (!/^[Mm]/.test(raw)) return;
    const path: Subpath = { raw: raw.trimEnd(), start: point, end: point, closed: false, segments: [] };
    let command = '', i = 0;
    function skip() {
      separator.lastIndex = i;
      separator.exec(raw);
      i = separator.lastIndex;
    }
    while (i < raw.length) {
      if (/[a-z]/i.test(raw[i])) {
        command = raw[i++];
        skip();
      }
      const kind = command.toUpperCase();
      if (kind === 'Z') {
        if (i !== raw.length) return;
        path.closed = true;
        point = path.start;
        break;
      }
      if (!arity[kind]) return;
      const args: number[] = [];
      for (let k = 0; k < arity[kind]; k++) {
        const token = kind === 'A' && (k === 3 || k === 4) ? flag : number;
        token.lastIndex = i;
        const value = token.exec(raw);
        if (!value || !Number.isFinite(+value[0])) return;
        args.push(+value[0]);
        i = token.lastIndex;
        skip();
      }
      const relative = command !== kind;
      if (relative) {
        // Arc radii, rotation and flags are independent of the current point.
        const start = kind === 'A' ? 5 : 0;
        for (let k = start; k < args.length; k++) {
          args[k] += point[kind === 'V' ? 1 : (k - start) % 2];
        }
        if (!args.every(Number.isFinite)) return;
      }
      if (kind === 'H') args.push(point[1]);
      if (kind === 'V') args.unshift(point[0]);
      const to = args.splice(-2) as Point;
      if (kind === 'M') {
        path.start = to;
        command = relative ? 'l' : 'L';
      } else {
        path.segments.push({ kind: kind === 'H' || kind === 'V' ? 'L' : kind, from: point, to, args });
      }
      point = to;
    }
    path.end = point;
    paths.push(path);
  }
  return paths;
}

function drawSegments(path: Subpath, reverse: boolean) {
  const segments = reverse ? path.segments.slice().reverse() : path.segments;
  return segments.map(({ kind, from, to, args }) => {
    if (reverse && kind === 'A') args = [...args.slice(0, 4), 1 - args[4]];
    if (reverse && kind === 'C') args = [...args.slice(2), ...args.slice(0, 2)];
    // A quadratic's single control point is unchanged on reversal.
    return [kind, ...args, ...(reverse ? from : to)].join(' ');
  }).join(' ');
}

function distance(a: Point, b: Point) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function stitchOutline(d: string, tolerance: number) {
  if (!/[Mm][^Mm]*[Mm]/.test(d)) return d;
  const paths = parseOutline(d);
  if (!paths) return d;

  // Index both ends so a board with many disjoint fragments needs no all-pairs scan.
  type Endpoint = { path: Subpath; reverse: boolean; point: Point };
  const buckets = new Map<string, Set<Endpoint>>();
  const cell = (v: number) => Math.floor(v / tolerance);
  const available = new Set<Subpath>();
  for (const path of paths) {
    if (path.closed || distance(path.start, path.end) <= tolerance) continue;
    available.add(path);
    for (const reverse of [false, true]) {
      const point = reverse ? path.end : path.start;
      const key = cell(point[0]) + ',' + cell(point[1]);
      if (!buckets.has(key)) buckets.set(key, new Set());
      buckets.get(key)!.add({ path, reverse, point });
    }
  }
  function nearest(point: Point) {
    const [x, y] = point;
    let best: Endpoint | undefined;
    let gap = tolerance;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = buckets.get((cell(x) + dx) + ',' + (cell(y) + dy));
        if (!bucket) continue;
        for (const end of bucket) {
          if (!available.has(end.path)) {
            bucket.delete(end);
            continue;
          }
          const delta = distance(end.point, point);
          if (!delta) return end;
          if (delta <= gap) {
            best = end;
            gap = delta;
          }
        }
      }
    }
    return best;
  }

  const replacements = new Map<Subpath, string>();
  for (const first of available) {
    available.delete(first);
    const chain: Endpoint[] = [];
    let tail = first.end;
    while (distance(tail, first.start) > tolerance) {
      const next = nearest(tail);
      if (!next) break;
      chain.push(next);
      available.delete(next.path);
      tail = next.reverse ? next.path.start : next.path.end;
    }
    // Never invent a closing diagonal across an unresolved gap.
    if (distance(tail, first.start) > tolerance) continue;
    const ring = ['M', ...first.start, drawSegments(first, false)];
    tail = first.end;
    for (const { path, reverse, point } of chain) {
      if (distance(tail, point)) ring.push('L', ...point);
      ring.push(drawSegments(path, reverse));
      replacements.set(path, '');
      tail = reverse ? path.start : path.end;
    }
    replacements.set(first, ring.join(' ') + ' Z');
  }
  if (!replacements.size) return d;
  let cursor: Point = [0, 0];
  return paths.map((path, index) => {
    const replacement = replacements.get(path);
    if (replacement !== undefined) {
      if (replacement) cursor = path.start;
      return replacement;
    }
    const moved = index > 0 && distance(cursor, paths[index - 1].end) > 0;
    cursor = path.end;
    if (!moved || path.raw.startsWith('M')) return path.raw;
    // A preceding splice may have changed the origin of a relative moveto.
    return ['M', ...path.start, drawSegments(path, false), path.closed ? 'Z' : ''].join(' ').trim();
  }).filter(Boolean).join(' ');
}

export function stitchOutlineClipPaths(svg: string) {
  if (svg.length > 16 * MiB) throw Error('svg');
  // gerber-to-svg emits 1000 coordinates per input unit. Mixed-unit stacks
  // put the conversion scale on the clipPath itself.
  const metric = /^<svg\b[^>]*\swidth="[^"]*mm"/.test(svg);
  return svg.replace(/<clipPath\b[^>]*>[\s\S]*?<\/clipPath>/g, clip => {
    const scale = Number(/^<clipPath\b[^>]*\btransform="scale\(([\d.]+)/.exec(clip)?.[1] ?? 1);
    const tolerance = (metric ? outlineGapMm * 1000 : 2) / scale;
    return clip.replace(/<path\b[^>]*>/g, tag =>
      tag.replace(/(\sd=")([^"]*)"/, (_, attr, d) => attr + stitchOutline(d, tolerance) + '"'));
  });
}

// Accept only static geometry and fragment-local references produced by pcb-stackup.
export function sanitizeBoard(svg: string) {
  if (svg.length > 16 * MiB || !svg.startsWith('<svg ') || !svg.endsWith('</svg>')) throw Error('svg');
  const raw = svg.replace(/<style>[^<]*<\/style>/g, '');
  const tags = new Set(['svg','g','defs','circle','rect','use','mask','path','clipPath','polygon','line','ellipse','polyline']);
  const attrs = new Set(('version xmlns xmlns:xlink stroke-linecap stroke-linejoin stroke-width fill-rule clip-rule ' +
    'id viewBox width height x y x1 y1 x2 y2 cx cy rx ry r points d transform stroke fill mask clip-path ' +
    'class xlink:href href maskUnits opacity stroke-miterlimit').split(' '));
  const rest = raw.replace(/<(\/?)(\w+)([^<>]*)>/g, (_, close, tag, text: string) => {
    if (!tags.has(tag) || (close && text)) throw Error('tag');
    const extra = text.replace(/\s+([\w:-]+)="([^"]*)"/g, (match, key, value: string) => {
      if (!attrs.has(key) || /[<>&'\\]|javascript:|data:/i.test(value)) throw Error('attribute');
      if (key === 'href' || key === 'xlink:href') {
        if (!/^#[\w.-]+$/.test(value)) throw Error('link');
      } else if (key.startsWith('xmlns')) {
        if (!/^http:\/\/www\.w3\.org\/(2000\/svg|1999\/xlink)$/.test(value)) throw Error('namespace');
      } else if (!/^[\w#., ()+-]*$/.test(value) || (/url/i.test(value) && !/^url\(#[\w.-]+\)$/.test(value))) {
        throw Error('value');
      }
      return '';
    });
    if (extra.trim() && extra.trim() !== '/') throw Error('markup');
    return '';
  });
  if (rest.trim()) throw Error('content');
  const colors = '.rd_fr4{color:rgb(86,101,116)}.rd_cu{color:rgb(196,120,66)}.rd_cf{color:rgb(227,174,76)}' +
    '.rd_sm{color:rgb(8,118,85);opacity:.72}.rd_ss{color:white}.rd_sp{color:rgb(170,185,206)}.rd_out{color:rgb(37,56,70)}';
  return raw.replace('<defs>', '<defs><style>' + colors + '</style>');
}

export async function renderBoard(files: Map<string, Buffer>): Promise<Board> {
  if (!files.size) throw Error('layers');
  const identified = identify([...files.keys()]);
  // pcb-stackup uses gerber-to-svg for every layer and mirrors the bottom view.
  const layers: Array<{ filename: string; gerber: string; type: string; side: string; options: { id: string } }> = [];
  let index = 0;
  for (const [filename, data] of files) {
    const base = (filename.split('/').pop() ?? '').toLowerCase();
    if (!base || isExcludedGerber(base)) continue;
    const layer = base.endsWith('.txt') ? { type: 'drill', side: 'all' } : classifyLayer(filename, identified);
    if (!layer) continue;
    const gerber = data.toString('ascii');
    if (layer.type === 'drill' && (!isExcellonDrill(gerber) || /%(?:FS|MO)/i.test(gerber))) continue;
    if (gerber.includes('\0')) throw Error('binary');
    layers.push({ filename, gerber, type: layer.type, side: layer.side, options: { id: 'layer' + index++ } });
  }
  if (!layers.length) throw Error('layers');
  const result = await stackup(layers, { id: 'rd', outlineGapFill: outlineGapMm });
  if (!(result.top.viewBox[2] > 0 && result.top.viewBox[3] > 0)) throw Error('empty');
  return {
    top: sanitizeBoard(stitchOutlineClipPaths(result.top.svg)),
    bottom: sanitizeBoard(stitchOutlineClipPaths(result.bottom.svg)),
  };
}

export function structure(bytes: Buffer): Structure {
  if (bytes.length > 30 * MiB || bytes.subarray(0, 8).toString('hex') !== 'd0cf11e0a1b11ae1') throw Error('cfb');
  const cfb = CFB.read(bytes, { type: 'buffer' });
  const pages = new Map<string, Set<string>>();
  let streams = 0, total = 0, count = 0, truncated = false;
  for (const [i, entry] of cfb.FileIndex.entries()) {
    if (!entry || typeof entry.name !== 'string') continue;
    const fullPath = cfb.FullPaths[i];
    if (typeof fullPath !== 'string') continue;
    const path = fullPath.split('/').slice(1).filter(Boolean);
    if (!path.length || entry.name.startsWith('\x01')) continue;
    if (isDsnNoisePath(path.join('/'))) continue;
    const page = path.findIndex(p => /^(?:page|sheet)[ _-]?\d/i.test(p));
    const pageFolder = path.findIndex(p => /^(?:pages|sheets)$/i.test(p));
    const viewFolder = path.findIndex(p => /^(?:schematics?|views)$/i.test(p));
    const folder = pageFolder >= 0 ? pageFolder : viewFolder;
    const end = page >= 0 ? page : folder >= 0 ? folder + 1 : -1;
    const label = end >= 0 && end < path.length ? path.slice(0, end + 1).join('/') : path.join('/');
    if (isDsnNoisePath(label)) continue;
    if (entry.type !== 2 && !(entry.type === 1 && end === path.length - 1)) continue;
    if (pages.size >= 500 && !pages.has(label)) { truncated = true; continue; }
    const refs = pages.get(label) ?? new Set<string>();
    pages.set(label, refs);
    if (entry.type !== 2) continue;
    const content = entry.content;
    if (!content || typeof content.length !== 'number') continue;
    streams++;
    if ((total += content.length) > 30 * MiB) throw Error('size');
    if (content.length === 0) continue;
    const data = Buffer.from(content);
    for (const text of [data.toString('latin1'), data.toString('utf16le'), data.subarray(1).toString('utf16le')]) {
      for (const [ref] of text.matchAll(/\b[A-Z]{1,4}\d{1,6}[A-Z]?\b/g)) {
        if (isDsnNoiseRef(ref)) continue;
        if (count >= 10000) { truncated = true; break; }
        if (!refs.has(ref)) { refs.add(ref); count++; }
      }
    }
  }
  return { pages: [...pages].map(([name, refs]) => ({ name, refs: [...refs] })), streams, truncated };
}
