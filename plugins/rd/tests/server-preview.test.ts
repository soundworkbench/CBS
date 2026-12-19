import { expect, it, vi } from 'vitest';
vi.mock('@nocobase/database', () => ({ defineCollection: (c: any) => c }));
import Module from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import * as CFB from 'cfb';
import { checkPath, validateEntries } from '../src/server/preview/archive';
import { classifyLayer, listLayers, sanitizeBoard, structure } from '../src/server/preview/engineering';
import { processPreview, previewMime } from '../src/server/preview/process';
import { MiB } from '../src/shared/drawingPreview';

// Synthetic RAR5, stored page.pdf, eight bytes.
const rar = Buffer.from('UmFyIRoHAQDFGjMyAwEAAPzmOJcVAgIIBAggorpZ6QAACHBhZ2UucGRmJVBERi0xLjQZsjo1AwUAAA==', 'base64');

function builtActions() {
  const loader = Module as any;
  const original = loader._load;
  loader._load = (id: string, ...args: unknown[]) => {
    if (id === '@nocobase/database') return { defineCollection: (c: unknown) => c };
    if (id === '@nocobase/server') return { Plugin: class {} };
    return original.call(loader, id, ...args);
  };
  try {
    return require('../server.js').createDrawingPkgActions;
  } finally {
    loader._load = original;
  }
}

it('uses the packaged WASM reader after role, package lock and digest checks on every request', async () => {
  const pkg = { package_code: 'PKG', sign_before_download: true, status: 'draft' };
  const file = { file_id: 'DOC', drawing_package_id: 'PKG', file_name: 'docs.rar',
    storage_key: 'files/docs.rar', sha256: '' };
  const db = { getCollection: (name: string) => ({ model: {
    findOne: async () => name === 'rd_plm_files' ? file : pkg,
    findAll: async () => [],
  } }) };
  const storageAdapter = { getObject: vi.fn(async () => rar) };
  const action = builtActions()(db, { storageAdapter }).drawingPkgDownload;
  async function invoke(role: string, preview: string, member?: string) {
    const ctx: any = {
      state: { currentUser: { id: 7, roles: ['member'] }, currentRole: role },
      request: { method: 'GET', query: { package_code: 'PKG', file_id: 'DOC', preview, member } },
    };
    await action(ctx, async () => {});
    return ctx;
  }
  expect((await invoke('member', 'list')).status).toBe(403);
  pkg.sign_before_download = false;
  expect((await invoke('other', 'list')).status).toBe(403);
  expect(storageAdapter.getObject).not.toHaveBeenCalled();
  expect((await invoke('member', 'list')).status).toBe(409);
  file.sha256 = createHash('sha256').update(rar).digest('hex');
  expect((await invoke('member', 'list')).body.data).toEqual([{ name: 'page.pdf', directory: false, size: 8 }]);
  const item = await invoke('member', 'file', 'page.pdf');
  expect(item.responseHeaders).toMatchObject({
    'X-Content-Type-Options': 'nosniff', 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store',
  });
  expect(item.body.toString()).toBe('%PDF-1.4');
  file.sha256 = 'f'.repeat(64);
  expect((await invoke('member', 'file', 'page.pdf')).status).toBe(409);
});

it('returns a fixed 400 for invalid requested or stored archive paths and keeps malformed archives at 422', async () => {
  const pkg = { package_code: 'PKG', sign_before_download: false, status: 'released' };
  const file = { file_id: 'DOC', drawing_package_id: 'PKG', file_name: 'docs.zip',
    storage_key: 'files/docs.zip', sha256: '' };
  const db = { getCollection: (name: string) => ({ model: {
    findOne: async () => name === 'rd_plm_files' ? file : pkg,
    findAll: async () => [],
  } }) };
  const actions = builtActions();
  async function invoke(bytes: Buffer, member?: string) {
    file.sha256 = createHash('sha256').update(bytes).digest('hex');
    const action = actions(db, { storageAdapter: { getObject: async () => bytes } }).drawingPkgDownload;
    const ctx: any = {
      state: { currentUser: { id: 7, roles: ['member'] }, currentRole: 'member' },
      request: { method: 'GET', query: { package_code: 'PKG', file_id: 'DOC', preview: member ? 'file' : 'list', member } },
    };
    await action(ctx, async () => {});
    return ctx;
  }
  const archive = (name: string) => new JSZip().file(name, '%PDF-1.4', { createFolders: false })
    .generateAsync({ type: 'nodebuffer' });
  const valid = await archive('page.pdf');
  const error = { code: 'ECAD_PREVIEW_INVALID_ENTRY', message: '压缩包条目名称无效' };
  for (const name of ['../private.pdf', '/private.pdf', 'private\0.pdf']) {
    for (const ctx of [await invoke(valid, name), await invoke(await archive(name))]) {
      expect(ctx.status).toBe(400);
      expect(ctx.body).toEqual({ ...error, error });
    }
  }
  expect((await invoke(Buffer.from('invalid zip'))).status).toBe(422);
});

it('limits member paths and both individual and aggregate sizes', () => {
  for (const name of ['../a','/a','a//b','a/../b','C:/a','a\\b','a\0b']) expect(() => checkPath(name)).toThrow();
  const list = (count: number, size: number) => Array.from({ length: count }, (_, i) => ({
    name: 'x/' + i, directory: false, size,
  }));
  expect(() => validateEntries(list(201, 1))).toThrow('count');
  expect(() => validateEntries(list(1, 30 * MiB + 1))).toThrow('size');
  expect(() => validateEntries(list(3, 27 * MiB))).toThrow('size');
  expect(() => validateEntries(list(4, 20 * MiB))).not.toThrow();
});

it('rejects normalized traversal, false sizes and active content', async () => {
  const generate = (name: string) => new JSZip().file(name, 'x'.repeat(512))
    .generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  await expect(processPreview({ name: 'x.zip', bytes: await generate('../a.pdf'), mode: 'list' })).rejects.toThrow();
  const bytes = await generate('a.dxf');
  bytes.writeUInt32LE(2, bytes.indexOf('PK\x01\x02') + 24);
  await expect(processPreview({ name: 'x.zip', bytes, mode: 'file', member: 'a.dxf' })).rejects.toThrow();
  const unsupported = await generate('a.dxf');
  unsupported.writeUInt16LE(12, unsupported.indexOf('PK\x03\x04') + 8);
  unsupported.writeUInt16LE(12, unsupported.indexOf('PK\x01\x02') + 10);
  await expect(processPreview({ name: 'x.zip', bytes: unsupported, mode: 'list' })).rejects.toThrow('compression');
  for (const name of ['a.html','a.svg','a.pdf','a.png']) expect(() => previewMime(name, Buffer.from('<html>'))).toThrow();
  for (const part of ['<script/>','<foreignObject/>','<use href="javascript:x"/>','<path onload="x"/>']) {
    expect(() => sanitizeBoard('<svg version="1.1">' + part + '</svg>')).toThrow();
  }
});

it('renders both board sides and opens an individual deflated file', async () => {
  const gerber = '%FSLAX24Y24*%\n%MOMM*%\n%ADD10C,0.1*%\nD10*X0Y0D02*X10000Y10000D01*M02*';
  const bytes = await new JSZip().file('pcb/x.gtl', gerber).file('pcb/x.gbl', gerber).file('pcb/x.pdf', '%PDF-1.4')
    .generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const source = { name: 'design.zip', bytes };
  const result = await processPreview({ ...source, mode: 'board' });
  expect(result.data).toMatchObject({ top: expect.stringContaining('rd_top_copper'),
    bottom: expect.stringContaining('scale(-1,1)') });
  expect((await processPreview({ ...source, mode: 'file', member: 'pcb/x.pdf' })).bytes?.toString()).toBe('%PDF-1.4');
});

it('reads schematic page names and reference candidates from CFB streams while filtering Cache, Library and INS noise', () => {
  const cfb = CFB.utils.cfb_new();
  CFB.utils.cfb_add(cfb, 'Pages/PAGE1/Parts', Buffer.from('R12 C4 R12 INS1024 INS99'));
  CFB.utils.cfb_add(cfb, 'Cache/RESISTOR/Parts', Buffer.from('R999 INS1'));
  CFB.utils.cfb_add(cfb, 'Library/CAP/Parts', Buffer.from('C999 INS2'));
  const result = structure(CFB.write(cfb, { type: 'buffer' }));
  expect(result.pages).toContainEqual({ name: 'Pages/PAGE1', refs: ['R12', 'C4'] });
  expect(result.pages.some(p => /Cache|Library/i.test(p.name))).toBe(false);
  expect(() => structure(Buffer.from('invalid'))).toThrow();
});

it('handles OrCAD DSN CFB with empty directory/zero-byte streams without throwing 422', async () => {
  const cfb = CFB.utils.cfb_new();
  CFB.utils.cfb_add(cfb, 'Views/SCHEMATIC1/Pages/01_POWER/EmptyStream', Buffer.alloc(0));
  CFB.utils.cfb_add(cfb, 'Views/SCHEMATIC1/Pages/01_POWER/Parts', Buffer.from('U1 R101 C22'));
  CFB.utils.cfb_add(cfb, 'Views/SCHEMATIC1/Pages/02_MCU/Parts', Buffer.from('U2 R205'));
  // Simulate an entry whose content is undefined (real OrCAD OLE2 directory/empty stream)
  const raw = CFB.write(cfb, { type: 'buffer' });
  const parsed = CFB.read(raw, { type: 'buffer' });
  expect(parsed.FileIndex.some(e => e.content === undefined || e.content.length === 0)).toBe(true);

  const result = await processPreview({ name: 'main_board.DSN', bytes: raw, mode: 'structure' });
  expect(result.data).toMatchObject({
    truncated: false,
    pages: expect.arrayContaining([
      { name: 'Views/SCHEMATIC1/Pages/01_POWER', refs: ['U1', 'R101', 'C22'] },
      { name: 'Views/SCHEMATIC1/Pages/02_MCU', refs: ['U2', 'R205'] },
    ]),
  });

  const pkg = { package_code: 'PKG2', sign_before_download: false, status: 'released' };
  const file = {
    file_id: 'DSN1', drawing_package_id: 'PKG2', file_name: 'main_board.DSN',
    storage_key: 'files/main_board.DSN', sha256: createHash('sha256').update(raw).digest('hex'),
  };
  const db = { getCollection: (name: string) => ({ model: {
    findOne: async () => name === 'rd_plm_files' ? file : pkg,
    findAll: async () => [],
  } }) };
  const action = builtActions()(db, { storageAdapter: { getObject: vi.fn(async () => raw) } }).drawingPkgDownload;
  const ctx: any = {
    state: { currentUser: { id: 8, roles: ['member'] }, currentRole: 'member' },
    request: { method: 'GET', query: { package_code: 'PKG2', file_id: 'DSN1', preview: 'structure' } },
  };
  await action(ctx, async () => {});
  expect(ctx.status ?? 200).toBe(200);
  expect(ctx.body.data.pages).toContainEqual({ name: 'Views/SCHEMATIC1/Pages/01_POWER', refs: ['U1', 'R101', 'C22'] });
});

it('maps Cadence Allegro .art layers, excludes place.txt and renders sanitized multi-layer SVG', async () => {
  expect(classifyLayer('gerber/TOP.ART')).toEqual({ type: 'copper', side: 'top' });
  expect(classifyLayer('gerber/L1_TOP.ART')).toEqual({ type: 'copper', side: 'top' });
  expect(classifyLayer('gerber/BOT.ART')).toEqual({ type: 'copper', side: 'bottom' });
  expect(classifyLayer('gerber/L4_BOTTOM.ART')).toEqual({ type: 'copper', side: 'bottom' });
  expect(classifyLayer('gerber/art02.art')).toEqual({ type: 'copper', side: 'inner' });
  expect(classifyLayer('gerber/gnd01.art')).toEqual({ type: 'copper', side: 'inner' });
  expect(classifyLayer('gerber/pwr_3v3.art')).toEqual({ type: 'copper', side: 'inner' });
  expect(classifyLayer('gerber/board_outline.art')).toEqual({ type: 'outline', side: 'all' });
  expect(classifyLayer('gerber/soldermask_top.art')).toEqual({ type: 'soldermask', side: 'top' });
  expect(classifyLayer('gerber/sm_bottom.art')).toEqual({ type: 'soldermask', side: 'bottom' });
  expect(classifyLayer('gerber/silk_top.art')).toEqual({ type: 'silkscreen', side: 'top' });
  expect(classifyLayer('gerber/ssb.art')).toEqual({ type: 'silkscreen', side: 'bottom' });
  expect(classifyLayer('gerber/pastemask_top.art')).toEqual({ type: 'solderpaste', side: 'top' });
  expect(classifyLayer('gerber/spb.art')).toEqual({ type: 'solderpaste', side: 'bottom' });
  expect(classifyLayer('gerber/drill_pth.art')).toBeNull();
  for (const excluded of ['place.txt', 'smt_place_top.txt', 'bom_rev1.txt', 'notes.txt', 'a.rep', 'a.lst', 'a.log', 'a.pdf', 'adb.art', 'adt.art']) {
    expect(classifyLayer('gerber/' + excluded)).toBeNull();
  }

  const gerber = '%FSLAX24Y24*%\n%MOMM*%\n%ADD10C,0.2*%\nD10*X0Y0D02*X10000Y0D01*X10000Y10000D01*X0Y10000D01*X0Y0D01*M02*';
  const drill = 'M48\nMETRIC,TZ\nT1C0.8\n%\nT1\nX5000Y5000\nM30\n';
  const zip = new JSZip()
    .file('gerber/top.art', gerber)
    .file('gerber/bottom.art', gerber)
    .file('gerber/art02.art', gerber)
    .file('gerber/outline.art', gerber)
    .file('gerber/smt.art', gerber)
    .file('gerber/smb.art', gerber)
    .file('gerber/sst.art', gerber)
    .file('gerber/ssb.art', gerber)
    .file('gerber/spt.art', gerber)
    .file('gerber/spb.art', gerber)
    .file('gerber/holes.txt', drill)
    .file('gerber/drill.TXT', '')
    .file('gerber/empty.txt', '')
    .file('gerber/notes.txt', Buffer.from('Assembly notes', 'utf16le'))
    .file('gerber/data.txt', Buffer.from([0xff, 0, 0x8a, 0]))
    .file('gerber/place.txt', 'REFDES X Y ROTATION\nR1 10.0 20.0 0\n')
    .file('gerber/adb.art', gerber)
    .file('gerber/adt.art', gerber)
    .file('gerber/report.rep', 'ok')
    .file('gerber/bom.txt', 'R1 10k');
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });

  const entries = (await processPreview({ name: 'board_gerber.zip', bytes, mode: 'list' })).data as any[];
  const listed = listLayers(entries.map(e => ({ ...e })));
  expect(listed.map(e => e.name)).toContain('gerber/top.art');
  expect(listed.map(e => e.name)).not.toContain('gerber/place.txt');
  expect(listed.map(e => e.name)).not.toContain('gerber/adb.art');
  expect(listed.map(e => e.name)).not.toContain('gerber/adt.art');

  const board = (await processPreview({ name: 'board_gerber.zip', bytes, mode: 'board' })).data as { top: string; bottom: string };
  for (const token of ['rd_top_copper', 'rd_top_soldermask', 'rd_top_silkscreen', 'rd_top_solderpaste', 'rd_top_outline', 'rd_top_drill']) {
    expect(board.top).toContain(token);
  }
  for (const token of ['rd_bottom_copper', 'rd_bottom_soldermask', 'rd_bottom_silkscreen', 'rd_bottom_solderpaste', 'rd_bottom_outline', 'rd_bottom_drill']) {
    expect(board.bottom).toContain(token);
  }
  for (const svg of [board.top, board.bottom]) {
    expect(svg).not.toMatch(/<script|<foreignObject|\son[a-z]+\s*=/i);
  }
});

it('fast-probes first 64 bytes of encrypted STEP on preview=file and returns lightweight JSON (< 512 B) without reading full ciphertext', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rd-enc-preview-'));
  try {
    const encryptedPath = path.join(dir, 'housing.step');
    const payload = Buffer.alloc(2 * MiB, 0x5a);
    Buffer.from('E-SafeNet\0\0LOCK\0v4', 'ascii').copy(payload, 0);
    writeFileSync(encryptedPath, payload);

    const pkg = { package_code: 'PKG-ENC', sign_before_download: false, status: 'released' };
    const file = {
      file_id: 'STEP-ENC',
      drawing_package_id: 'PKG-ENC',
      file_name: 'housing.step',
      storage_key: 'files/housing.step',
      sha256: createHash('sha256').update(payload).digest('hex'),
    };
    const db = {
      getCollection: (name: string) => ({
        model: {
          findOne: async () => (name === 'rd_plm_files' ? file : pkg),
          findAll: async () => [],
        },
      }),
    };
    const getObject = vi.fn(async () => payload);
    const action = builtActions()(db, {
      storageAdapter: {
        resolveLocalPath: () => encryptedPath,
        getObject,
      },
    }).drawingPkgDownload;

    const ctx: any = {
      state: { currentUser: { id: 9, roles: ['member'] }, currentRole: 'member' },
      request: {
        method: 'GET',
        query: { package_code: 'PKG-ENC', file_id: 'STEP-ENC', preview: 'file' },
      },
    };
    await action(ctx, async () => {});

    expect(ctx.status).toBe(200);
    expect(ctx.responseHeaders['X-RD-Preview-Encrypted']).toBe('terminal-lock');
    expect(ctx.responseHeaders['Content-Type']).toBe('application/json; charset=utf-8');
    const bodyBuf = Buffer.isBuffer(ctx.body) ? ctx.body : Buffer.from(String(ctx.body), 'utf8');
    expect(bodyBuf.byteLength).toBeLessThan(512);
    expect(JSON.parse(bodyBuf.toString('utf8'))).toEqual({
      encrypted: true,
      format: 'terminal-lock',
      sizeBytes: payload.byteLength,
    });
    expect(getObject).not.toHaveBeenCalled();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
