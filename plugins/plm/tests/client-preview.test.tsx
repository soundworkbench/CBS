// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Canvas } from '../src/client/preview/Canvas';
import { parseDrawing } from '../src/client/preview/dxf';
import { Preview } from '../src/client/preview/Preview';
import { DEFAULT_OCCT_ASSET_BASE, resolveDefaultOcctAssetBase } from '../src/client/plm/occtLoader';
import {
  cleanStructure,
  dxfLimit,
  isAssemblyDrawingPdf,
  isSchematicCompanionPdf,
  isTerminalEncryptedHeader,
  previewKind,
} from '../src/shared/drawingPreview';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('fits vector geometry, zooms, toggles layers and restores the initial view', () => {
  const geometry = ['0','SECTION','2','ENTITIES','0','LINE','8','Frame','10','10','20','20','11','50','21','30',
    '0','CIRCLE','8','Holes','10','20','20','25','40','3','0','ENDSEC','0','EOF',''].join('\n');
  const drawing = parseDrawing(geometry);
  expect(drawing.layers[0].path).toBe('M10,-20 50,-30');
  expect(drawing.viewBox).toBe('8.4 -31.6 43.2 13.2');
  const { container } = render(<Canvas drawing={drawing} />);
  fireEvent.click(screen.getByLabelText('Holes'));
  expect(container.querySelectorAll('path')).toHaveLength(1);
  fireEvent.click(screen.getByLabelText('放大'));
  expect(screen.getByText('125%')).toBeTruthy();
  fireEvent.click(screen.getByText('自适应居中'));
  expect(screen.getByText('100%')).toBeTruthy();
});

it('limits DXF before requesting the file and recognizes package models and images', async () => {
  expect(previewKind('drawing.STEP')).toBe('model');
  expect(previewKind('view.JPG')).toBe('image');
  expect(previewKind('page.html')).toBeNull();
  const request = vi.fn();
  render(<Preview file={{ id: 'x', name: 'x.dxf', size: dxfLimit + 1 }} request={request} onClose={vi.fn()} />);
  expect((await screen.findByRole('alert')).textContent).toContain('10 MiB');
  expect(request).not.toHaveBeenCalled();
});

it('loads archive members by exact name, defaults DSN to companion schematic PDF and toggles to source index', async () => {
  const createObjectURL = vi.fn(() => 'blob:pdf-doc');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  const request = vi.fn(async (_id: string, params: URLSearchParams) => {
    const mode = params.get('preview');
    if (mode === 'list') {
      return new Response(JSON.stringify({
        data: ['a/design.dsn', 'a/manual.pdf', 'a/code.html'].map(name => ({ name, size: 5, directory: false })),
      }));
    }
    if (mode === 'file') {
      return new Response(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), {
        headers: { 'Content-Type': 'application/pdf' },
      });
    }
    return new Response(JSON.stringify({
      data: {
        pages: [
          { name: 'Cache/RES', refs: ['INS100'] },
          { name: 'Library/CAP', refs: ['INS200'] },
          { name: 'Sheet A', refs: ['R1', 'INS999'] },
          { name: 'Sheet B', refs: ['R2'] },
        ],
        streams: 4,
        truncated: false,
      },
    }));
  });
  const { container } = render(<Preview file={{ id: 'x', name: 'docs.zip', version: 'V1.2' }} request={request} onClose={vi.fn()} />);
  expect(container.querySelector('style[data-rd-preview-styles]')).toBeTruthy();
  expect(screen.getByText('V1.2')).toBeTruthy();
  expect(screen.getByText('← 返回图档仓')).toBeTruthy();
  expect(screen.queryByText('下载原件')).toBeNull();
  fireEvent.click(await screen.findByText('design.dsn'));
  expect(screen.queryByRole('button', { name: 'code.html' })).toBeNull();
  // Defaults to companion schematic PDF and shows top switcher
  expect(await screen.findByTitle('a/manual.pdf')).toBeTruthy();
  expect(screen.getByRole('tab', { name: '关联原理图 PDF' }).getAttribute('aria-selected')).toBe('true');
  // Switch to source index and verify Cache/Library/INS noise is stripped
  fireEvent.click(screen.getByRole('tab', { name: '源文件索引' }));
  expect(await screen.findByText('Sheet A')).toBeTruthy();
  expect(screen.queryByText('Cache/RES')).toBeNull();
  expect(screen.queryByText('Library/CAP')).toBeNull();
  expect(screen.queryByText(/INS999/)).toBeNull();
  fireEvent.change(screen.getByLabelText('检索页名或位号'), { target: { value: 'r2' } });
  expect(screen.queryByText('Sheet A')).toBeNull();
  expect(screen.getByText('Sheet B')).toBeTruthy();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
  expect(request.mock.calls.map(([id, params]) => [id, params.get('preview'), params.get('member')]))
    .toEqual([['x', 'list', null], ['x', 'file', 'a/manual.pdf'], ['x', 'structure', 'a/design.dsn']]);
  fireEvent.click(screen.getByText('← 返回压缩包'));
  expect(screen.getByText('选择文件在线预览')).toBeTruthy();
  expect(screen.queryByText('← 返回压缩包')).toBeNull();
});

it('flips the board, changes visibility and releases generated image URLs', () => {
  const createObjectURL = vi.fn(() => 'blob:board');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  const { unmount } = render(<Canvas board={{ top: '<svg/>', bottom: '<svg/>' }} />);
  fireEvent.click(screen.getByText(/翻至背面/));
  expect(screen.getByAltText('电路板背面')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('铜层'));
  expect(createObjectURL).toHaveBeenCalledTimes(3);
  unmount();
  expect(revokeObjectURL).toHaveBeenCalledTimes(3);
});

it.each([['阻焊', 'sm'], ['丝印', 'ss'], ['锡膏', 'sp']])('toggles only the %s SVG layer', async (label, code) => {
  const sources: Promise<string>[] = [];
  function createObjectURL(blob: Blob) {
    sources.push(new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    }));
    return 'blob:board-' + sources.length;
  }
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL: vi.fn() }));
  const svg = '<svg><defs><style></style></defs><rect class="rd_sm"/><use class="rd_ss"/><use class="rd_sp"/></svg>';
  render(<Canvas board={{ top: svg, bottom: svg }} />);
  const toggle = screen.getByLabelText(label);
  fireEvent.click(toggle);
  fireEvent.click(toggle);
  expect(await Promise.all(sources)).toEqual([svg, svg.replace('</style>', `.rd_${code}{display:none}</style>`), svg]);
});

it('excludes PCB assembly PDFs for standalone DSN, shows guidance card + companion Gerber jump and supports download gating', async () => {
  expect(isAssemblyDrawingPdf('MAIN_ADT.pdf')).toBe(true);
  expect(isAssemblyDrawingPdf('MAIN_ADB.pdf')).toBe(true);
  expect(isSchematicCompanionPdf('MAIN_ADT.pdf')).toBe(false);
  expect(isSchematicCompanionPdf('MAIN_SCH.pdf')).toBe(true);

  const request = vi.fn(async (id: string, params: URLSearchParams) => {
    if (id === 'dsn1' && params.get('preview') === 'structure') {
      return new Response(JSON.stringify({
        data: {
          pages: [
            { name: 'Cache/PART1', refs: ['INS101'] },
            { name: 'Views/MAIN/Pages/01_POWER', refs: ['U1', 'INS404'] },
          ],
          streams: 2,
          truncated: false,
        },
      }));
    }
    if (id === 'rar1' && params.get('preview') === 'list') {
      return new Response(JSON.stringify({ data: [{ name: 'schematic.pdf', size: 100, directory: false }] }));
    }
    return new Response(JSON.stringify({ data: [] }));
  });
  const onDownload = vi.fn();
  render(
    <Preview
      file={{ id: 'dsn1', name: 'main.dsn', version: 'R0.3' }}
      siblings={[
        { id: 'dsn1', name: 'main.dsn' },
        { id: 'adt1', name: 'main_ADT.pdf' },
        { id: 'adb1', name: 'main_ADB.pdf' },
        { id: 'rar1', name: 'gerber_pack.rar' },
      ]}
      request={request}
      onDownload={onDownload}
      onClose={vi.fn()}
    />,
  );
  // ADT/ADB assembly PDFs must NOT be treated as schematic companion PDF
  expect(await screen.findByText('同包暂无关联原理图 PDF')).toBeTruthy();
  expect(screen.queryByRole('tab', { name: '关联原理图 PDF' })).toBeNull();
  expect(screen.getByText('Views/MAIN/Pages/01_POWER')).toBeTruthy();
  expect(screen.queryByText('Cache/PART1')).toBeNull();
  expect(screen.queryByText(/INS404/)).toBeNull();
  fireEvent.click(screen.getByText(/跳转 Gerber 预览 · gerber_pack.rar/));
  expect(await screen.findByText('schematic.pdf')).toBeTruthy();
  fireEvent.click(screen.getByText('← 返回原理图'));
  expect(await screen.findByText('Views/MAIN/Pages/01_POWER')).toBeTruthy();
  // Header download button invokes onDownload
  const headerDownload = document.querySelector('[data-rd-pv-download]') as HTMLButtonElement;
  expect(headerDownload).toBeTruthy();
  fireEvent.click(headerDownload);
  expect(onDownload).toHaveBeenCalledOnce();
});

it('renders Gerber 3-section sidebar with collapsed raw layers, custom switch toggles and enable-all button', async () => {
  const createObjectURL = vi.fn(() => 'blob:gerber');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  const request = vi.fn(async (_id: string, params: URLSearchParams) => {
    if (params.get('preview') === 'list') {
      return new Response(JSON.stringify({
        data: [
          { name: 'gerber/top.art', size: 100, directory: false, layer: 'top/copper' },
          { name: 'gerber/holes.drl', size: 50, directory: false, layer: 'all/drill' },
          { name: 'gerber/board_ADT.pdf', size: 200, directory: false },
          { name: 'gerber/board_ADB.pdf', size: 200, directory: false },
          { name: 'gerber/fab_spec.xlsx', size: 80, directory: false },
          { name: 'gerber/place.txt', size: 80, directory: false },
        ],
      }));
    }
    return new Response(JSON.stringify({
      data: { top: '<svg><defs><style></style></defs></svg>', bottom: '<svg><defs><style></style></defs></svg>' },
    }));
  });
  const { container } = render(
    <Preview file={{ id: 'g1', name: 'board_gerber.zip', version: 'V2.0' }} request={request} onClose={vi.fn()} />,
  );
  // Section 1: borderless previewable views
  expect(await screen.findByText('PCB 多层合成图')).toBeTruthy();
  expect(screen.getByText('正面装配图 PDF')).toBeTruthy();
  expect(screen.getByText('背面装配图 PDF')).toBeTruthy();
  expect(screen.getByText('制板要求表')).toBeTruthy();
  expect(screen.getByText('贴片坐标表')).toBeTruthy();
  // Section 2: custom switch toggles + enable-all
  const copperToggle = await screen.findByLabelText('铜层');
  const enableAll = screen.getByRole('button', { name: '一键全开' }) as HTMLButtonElement;
  expect(enableAll.disabled).toBe(true);
  fireEvent.click(copperToggle);
  expect(enableAll.disabled).toBe(false);
  fireEvent.click(enableAll);
  expect(enableAll.disabled).toBe(true);
  // Section 3: raw layer files collapsed by default with count
  const details = container.querySelector('details.rd-pv-raw-layers') as HTMLDetailsElement;
  expect(details).toBeTruthy();
  expect(details.open).toBe(false);
  expect(screen.getByText('原始层文件 (2)')).toBeTruthy();
});

it('detects terminal-encrypted 3D STEP magic header in Preview and renders neutral guidance card', async () => {
  const encryptedBytes = new TextEncoder().encode('E-SafeNet\0\0LOCK_V3_ENCRYPTED_STEP_PAYLOAD');
  expect(isTerminalEncryptedHeader(encryptedBytes)).toBe(true);
  expect(isTerminalEncryptedHeader(new TextEncoder().encode('ISO-10303-21;\nHEADER;'))).toBe(false);
  expect(cleanStructure({
    pages: [{ name: 'Cache/A', refs: ['R1'] }, { name: 'Pages/P1', refs: ['R1', 'INS12'] }],
    streams: 2,
    truncated: false,
  }).pages).toEqual([{ name: 'Pages/P1', refs: ['R1'] }]);

  const request = vi.fn(async () => new Response(encryptedBytes, {
    headers: { 'Content-Type': 'application/octet-stream' },
  }));
  const onDownload = vi.fn();
  render(
    <Preview
      file={{ id: 'm1', name: 'housing.step', version: 'V1.0' }}
      request={request}
      onDownload={onDownload}
      onClose={vi.fn()}
    />,
  );
  expect(await screen.findByText('该文件受终端加密保护，浏览器无法直接解析')).toBeTruthy();
  expect(screen.queryByText(/无法解析三维模型/)).toBeNull();
});

it('defaults OCCT asset base to same-origin /workbench-assets/occt/ while preserving override priority and safety', () => {
  expect(resolveDefaultOcctAssetBase()).toBe(DEFAULT_OCCT_ASSET_BASE);
  expect(resolveDefaultOcctAssetBase()).toBe('/workbench-assets/occt/');
  expect(resolveDefaultOcctAssetBase('/custom/occt')).toBe('/custom/occt/');
  expect(resolveDefaultOcctAssetBase('//evil.example/occt')).toBe('');
  expect(resolveDefaultOcctAssetBase('/../occt')).toBe('');
  vi.stubGlobal('__SWB_PLM_3D_ASSET_BASE__', '/window/occt');
  expect(resolveDefaultOcctAssetBase()).toBe('/window/occt/');
  expect(resolveDefaultOcctAssetBase('/explicit/occt')).toBe('/explicit/occt/');
  vi.stubGlobal('__SWB_PLM_3D_ASSET_BASE__', '//evil.example/occt');
  expect(resolveDefaultOcctAssetBase()).toBe('');
});

it.each([
  {
    label: 'signoff required (403)',
    status: 403,
    body: { code: 'SIGNOFF_REQUIRED_BEFORE_DOWNLOAD', message: '需完成会签' },
    expected: '尚未完成会签签发',
    forbidden: [/403/, /storage\/vault/],
  },
  {
    label: 'missing vault blob (404) without leaking disk path or status code',
    status: 404,
    body: { code: 'VAULT_BLOB_MISSING', message: '受控图纸实体缺失（storage/vault/2026/secret.pdf）' },
    expected: '图档原件暂不可用',
    forbidden: [/404/, /storage\/vault/, /secret\.pdf/],
  },
  {
    label: 'integrity mismatch (409)',
    status: 409,
    body: { error: { code: 'VAULT_INTEGRITY_MISMATCH', message: 'SHA-256 mismatch at storage/private/a.pdf' } },
    expected: '图档完整性校验异常',
    forbidden: [/409/, /storage\/private/],
  },
  {
    label: 'file too large (413)',
    status: 413,
    body: { code: 'PREVIEW_SIZE', message: '文件过大' },
    expected: '文件超过在线预览大小上限',
    forbidden: [/413/],
  },
  {
    label: 'unsupported format / parse failure (422)',
    status: 422,
    body: { code: 'INVALID_PREVIEW', message: 'Error: parse failed\n    at Worker (/app/worker.js:12:3)' },
    expected: '文件格式暂不支持',
    forbidden: [/422/, /\/app\/worker\.js/, /at Worker/],
  },
  {
    label: 'gateway timeout (504)',
    status: 504,
    body: '<html>504 Gateway Time-out</html>',
    expected: '图档解析超时',
    forbidden: [/504/, /Gateway/],
  },
])('surfaces clear Chinese preview failure reason for $label without exposing internals', async ({
  status,
  body,
  expected,
  forbidden,
}) => {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  const request = vi.fn(async () => new Response(payload, { status }));
  render(<Preview file={{ id: 'err1', name: 'drawing.pdf' }} request={request} onClose={vi.fn()} />);
  const alert = await screen.findByRole('alert');
  const text = alert.textContent ?? '';
  expect(text).toContain(expected);
  for (const pattern of forbidden) {
    expect(text).not.toMatch(pattern);
  }
});
