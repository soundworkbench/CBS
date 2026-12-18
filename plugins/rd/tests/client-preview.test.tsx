// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Canvas } from '../src/client/preview/Canvas';
import { parseDrawing } from '../src/client/preview/dxf';
import { Preview } from '../src/client/preview/Preview';
import { DEFAULT_OCCT_ASSET_BASE, resolveDefaultOcctAssetBase } from '../src/client/plm/occtLoader';
import { dxfLimit, previewKind } from '../src/shared/drawingPreview';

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

it('loads archive members by exact name and links matching documents through the controlled route', async () => {
  const request = vi.fn(async (_id: string, params: URLSearchParams) => {
    const data = params.get('preview') === 'list'
      ? ['a/design.dsn','a/manual.pdf','a/code.html'].map(name => ({ name, size: 5, directory: false }))
      : { pages: [{ name: 'Sheet A', refs: ['R1'] }, { name: 'Sheet B', refs: ['R2'] }], streams: 2 };
    return new Response(JSON.stringify({ data }));
  });
  const { container } = render(<Preview file={{ id: 'x', name: 'docs.zip' }} request={request} onClose={vi.fn()} />);
  expect(container.querySelector('style[data-rd-preview-styles]')).toBeTruthy();
  fireEvent.click(await screen.findByText('design.dsn'));
  expect(screen.queryByRole('button', { name: 'code.html' })).toBeNull();
  fireEvent.change(await screen.findByLabelText('检索页名或位号'), { target: { value: 'r2' } });
  expect(screen.queryByText('Sheet A')).toBeNull();
  expect(screen.getByText('Sheet B')).toBeTruthy();
  fireEvent.click(screen.getByText(/打开配套 PDF/));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
  expect(request.mock.calls.map(([id, params]) => [id, params.get('preview'), params.get('member')]))
    .toEqual([['x','list',null],['x','structure','a/design.dsn'],['x','file','a/manual.pdf']]);
  fireEvent.click(screen.getByText('返回原理图'));
  expect(await screen.findByText('Sheet A')).toBeTruthy();
  fireEvent.click(screen.getByText('返回压缩包'));
  expect(screen.getByText('选择文件在线预览')).toBeTruthy();
  expect(screen.queryByText('返回压缩包')).toBeNull();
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

it('shows proprietary format note and companion archive/pdf switcher for standalone DSN preview', async () => {
  const request = vi.fn(async (id: string, params: URLSearchParams) => {
    if (id === 'dsn1' && params.get('preview') === 'structure') {
      return new Response(JSON.stringify({ data: { pages: [{ name: 'Views/MAIN/Pages/01_POWER', refs: ['U1'] }], streams: 1, truncated: false } }));
    }
    if (id === 'rar1' && params.get('preview') === 'list') {
      return new Response(JSON.stringify({ data: [{ name: 'schematic.pdf', size: 100, directory: false }] }));
    }
    return new Response(JSON.stringify({ data: [] }));
  });
  render(
    <Preview
      file={{ id: 'dsn1', name: 'main.dsn' }}
      siblings={[
        { id: 'dsn1', name: 'main.dsn' },
        { id: 'pdf1', name: 'board.pdf' },
        { id: 'rar1', name: 'schematics_pack.rar' },
      ]}
      request={request}
      onClose={vi.fn()}
    />,
  );
  expect(await screen.findByText(/专有二进制原理图格式/)).toBeTruthy();
  expect(screen.getByText(/打开配套 PDF · board.pdf/)).toBeTruthy();
  fireEvent.click(screen.getByText(/打开配套压缩包 · schematics_pack.rar/));
  expect(await screen.findByText('schematic.pdf')).toBeTruthy();
  fireEvent.click(screen.getByText('schematic.pdf'));
  fireEvent.click(screen.getByText('返回压缩包'));
  expect(screen.getByText('选择文件在线预览')).toBeTruthy();
  fireEvent.click(screen.getByText('返回原理图'));
  expect(await screen.findByText('Views/MAIN/Pages/01_POWER')).toBeTruthy();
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
