import * as CFB from 'cfb';
import identify from 'whats-that-gerber';
import stackup from 'pcb-stackup';
import { MiB, type Board, type PreviewEntry, type Structure } from '../../shared/drawingPreview';

export function listLayers(entries: PreviewEntry[]) {
  const files = entries.filter(e => !e.directory && /\.[a-z\d]{2,10}$/i.test(e.name));
  const types = identify(files.map(f => f.name));
  for (const file of files) {
    const { type, side } = types[file.name] || {};
    if (type && side && type !== 'drawing' && side !== 'inner') file.layer = side + '/' + type;
  }
  return files.filter(f => f.layer);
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
  // pcb-stackup uses gerber-to-svg for every layer and mirrors the bottom view.
  const layers = [...files].map(([filename, data], i) => {
    const gerber = data.toString('ascii');
    if (gerber.includes('\0')) throw Error('binary');
    return { filename, gerber, options: { id: 'layer' + i } };
  });
  const result = await stackup(layers, { id: 'rd' });
  if (!(result.top.viewBox[2] > 0 && result.top.viewBox[3] > 0)) throw Error('empty');
  return { top: sanitizeBoard(result.top.svg), bottom: sanitizeBoard(result.bottom.svg) };
}

export function structure(bytes: Buffer): Structure {
  if (bytes.length > 30 * MiB || bytes.subarray(0, 8).toString('hex') !== 'd0cf11e0a1b11ae1') throw Error('cfb');
  const cfb = CFB.read(bytes, { type: 'buffer' });
  const pages = new Map<string, Set<string>>();
  let streams = 0, total = 0, count = 0, truncated = false;
  for (const [i, entry] of cfb.FileIndex.entries()) {
    const path = cfb.FullPaths[i].split('/').slice(1).filter(Boolean);
    if (!path.length || entry.name.startsWith('\x01')) continue;
    const page = path.findIndex(p => /^(?:page|sheet)[ _-]?\d/i.test(p));
    const folder = path.findIndex(p => /^(?:pages|schematics?|sheets)$/i.test(p));
    const end = page >= 0 ? page : folder >= 0 ? folder + 1 : -1;
    const label = end >= 0 && end < path.length ? path.slice(0, end + 1).join('/') : path.join('/');
    if (entry.type !== 2 && !(entry.type === 1 && end === path.length - 1)) continue;
    if (pages.size >= 500 && !pages.has(label)) { truncated = true; continue; }
    const refs = pages.get(label) ?? new Set<string>();
    pages.set(label, refs);
    if (entry.type !== 2) continue;
    streams++;
    if ((total += entry.content.length) > 30 * MiB) throw Error('size');
    const data = Buffer.from(entry.content);
    for (const text of [data.toString('latin1'), data.toString('utf16le'), data.subarray(1).toString('utf16le')]) {
      for (const [ref] of text.matchAll(/\b[A-Z]{1,4}\d{1,6}[A-Z]?\b/g)) {
        if (count >= 10000) { truncated = true; break; }
        if (!refs.has(ref)) { refs.add(ref); count++; }
      }
    }
  }
  return { pages: [...pages].map(([name, refs]) => ({ name, refs: [...refs] })), streams, truncated };
}
