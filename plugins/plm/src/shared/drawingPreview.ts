export const MiB = 1024 * 1024;
export const dxfLimit = 10 * MiB;
export const TERMINAL_ENCRYPTED_ERROR = 'TERMINAL_ENCRYPTED_FILE';
export type PreviewMode = 'file' | 'list' | 'board' | 'structure';
export type PreviewEntry = { name: string; size: number; directory: boolean; layer?: string };
export type Board = { top: string; bottom: string };
export type Structure = { pages: { name: string; refs: string[] }[]; streams: number; truncated: boolean };

export function previewKind(name: string) {
  if (/\.(zip|rar)$/i.test(name)) return 'archive';
  if (/\.dsn$/i.test(name)) return 'structure';
  if (/\.dxf$/i.test(name)) return 'dxf';
  if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(name)) return 'image';
  if (/\.(step|stp|iges|igs|brep|obj|stl)$/i.test(name)) return 'model';
  if (/\.pdf$/i.test(name)) return 'pdf';
  return null;
}

export function isTerminalEncryptedHeader(bytes: Uint8Array | ArrayBuffer): boolean {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const len = Math.min(view.byteLength, 64);
  if (len < 8) return false;
  let ascii = '';
  for (let i = 0; i < len; i++) {
    const b = view[i]!;
    if (b === 0) continue;
    ascii += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ' ';
  }
  return ascii.includes('E-SafeNet') && ascii.includes('LOCK');
}

export function isTerminalEncryptedJsonPayload(bytes: Uint8Array | ArrayBuffer): boolean {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (view.byteLength === 0 || view.byteLength > 512 || view[0] !== 0x7b) return false;
  try {
    const text = new TextDecoder('utf-8').decode(view);
    const parsed = JSON.parse(text) as { encrypted?: unknown; format?: unknown };
    return parsed?.encrypted === true && parsed?.format === 'terminal-lock';
  } catch {
    return false;
  }
}

export function isAssemblyDrawingPdf(name: string): boolean {
  const base = (name.split('/').pop() ?? name).toLowerCase();
  if (!base.endsWith('.pdf')) return false;
  const stem = base.slice(0, -4);
  if (/(?:^|[_\-. ])ad[tb](?:[_\-. ]|$)/i.test(stem)) return true;
  if (/(?:assembly|assy|gerber|drill|fab|silk|mask|paste|装配|丝印|钢网|钻孔|制板)/i.test(stem)) return true;
  return false;
}

export function isSchematicCompanionPdf(name: string): boolean {
  return previewKind(name) === 'pdf' && !isAssemblyDrawingPdf(name);
}

export function pickSchematicCompanionPdf<T extends { name: string }>(candidates: T[], dsnName?: string): T | undefined {
  const eligible = candidates.filter(c => isSchematicCompanionPdf(c.name));
  if (eligible.length <= 1) return eligible[0];
  const dsnStem = (dsnName?.split('/').pop() ?? '').replace(/\.dsn$/i, '').toLowerCase();
  const score = (name: string) => {
    const base = (name.split('/').pop() ?? name).toLowerCase();
    const stem = base.replace(/\.pdf$/i, '');
    let s = 0;
    if (dsnStem && stem === dsnStem) s += 10;
    else if (dsnStem && (stem.includes(dsnStem) || dsnStem.includes(stem))) s += 5;
    if (/(?:^|[_\-. ])(?:sch|schematic)(?:[_\-. ]|$)|原理图/i.test(stem)) s += 4;
    return s;
  };
  return [...eligible].sort((a, b) => score(b.name) - score(a.name))[0];
}

const DSN_NOISE_SEGMENT = /^(?:cache|librar(?:y|ies)|packages?|symbols?|graphics?|cells?|types?|\$types\$|directorystruct|dsnstream|exportblocks|admindata|pagesettings|titleblocks|properties|hierarchy|netlist|erc|drc|cache_.*|lib_.*|ins\d+)$/i;
const DSN_NOISE_REF = /^(?:INS|CACHE|LIB|LIBRARY|SYM|SYMBOL|PKG|OBJ|NET|WIRE|NODE|FONT|GUID|UUID|VER|REV)\d+[A-Z]?$/i;

export function isDsnNoisePath(pathOrName: string): boolean {
  const segments = pathOrName.split('/').filter(Boolean);
  if (!segments.length) return true;
  return segments.some(seg => DSN_NOISE_SEGMENT.test(seg.trim()));
}

export function isDsnNoiseRef(ref: string): boolean {
  return DSN_NOISE_REF.test(ref.trim());
}

export function cleanStructure(data: Structure): Structure {
  const pages = data.pages
    .filter(p => !isDsnNoisePath(p.name))
    .map(p => ({ name: p.name, refs: p.refs.filter(r => !isDsnNoiseRef(r)) }))
    .filter(p => p.refs.length > 0 || /(?:page|sheet|view|schematic|页)/i.test(p.name));
  return { ...data, pages };
}

export function isRawGerberLayerFile(entry: PreviewEntry): boolean {
  if (entry.layer) return true;
  const base = (entry.name.split('/').pop() ?? entry.name).toLowerCase();
  return /\.(?:art|drl|ncd|xln|gtl|gbl|gts|gbs|gto|gbo|gtp|gbp|gko|gm\d+|g\d+|gbr|ger|rou)$/i.test(base);
}

export function classifyArchiveView(entry: PreviewEntry): { label: string; group: number; previewable: boolean } | null {
  if (entry.directory) return null;
  const base = (entry.name.split('/').pop() ?? entry.name);
  const lower = base.toLowerCase();
  const kind = previewKind(base);
  if (kind === 'pdf') {
    if (/(?:^|[_\-. ])adt(?:[_\-. ]|$)|(?:top|正面).*(?:assy|assembly|装配)|(?:assy|assembly|装配).*(?:top|正面)/i.test(lower)) {
      return { label: '正面装配图 PDF', group: 1, previewable: true };
    }
    if (/(?:^|[_\-. ])adb(?:[_\-. ]|$)|(?:bot|bottom|背面).*(?:assy|assembly|装配)|(?:assy|assembly|装配).*(?:bot|bottom|背面)/i.test(lower)) {
      return { label: '背面装配图 PDF', group: 2, previewable: true };
    }
    if (/(?:fab|spec|stackup|制板|工艺)/i.test(lower)) {
      return { label: '制板要求表', group: 3, previewable: true };
    }
    return { label: base, group: 5, previewable: true };
  }
  if (/(?:fab|stackup|制板|工艺要求)/i.test(lower) && /\.(?:xlsx?|csv|txt)$/i.test(lower)) {
    return { label: '制板要求表', group: 3, previewable: false };
  }
  if (/(?:place|cpl|pick|贴片|坐标)/i.test(lower) && /\.(?:xlsx?|csv|txt)$/i.test(lower)) {
    return { label: '贴片坐标表', group: 4, previewable: false };
  }
  if (kind && kind !== 'archive') {
    return { label: base, group: 6, previewable: true };
  }
  return null;
}
