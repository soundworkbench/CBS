import { expect, it, vi } from 'vitest';
vi.mock('@nocobase/database', () => ({ defineCollection: (c: any) => c }));
import Module from 'node:module';
import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import * as CFB from 'cfb';
import { checkPath, validateEntries } from '../src/server/preview/archive';
import { sanitizeBoard, structure } from '../src/server/preview/engineering';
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

it('reads schematic page names and reference candidates from CFB streams', () => {
  const cfb = CFB.utils.cfb_new();
  CFB.utils.cfb_add(cfb, 'Pages/PAGE1/Parts', Buffer.from('R12 C4 R12'));
  const result = structure(CFB.write(cfb, { type: 'buffer' }));
  expect(result.pages).toContainEqual({ name: 'Pages/PAGE1', refs: ['R12','C4'] });
  expect(() => structure(Buffer.from('invalid'))).toThrow();
});
