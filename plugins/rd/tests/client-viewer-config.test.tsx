// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { loadOcctEngine, OCCT_UNAVAILABLE, resolveOcctAssetBase } from '../src/client/plm/occtLoader';
import { Plm3dViewerModal } from '../src/client/plm/viewer3d/Plm3dViewerModal';
import { PlmVaultPreviewDrawer } from '../src/client/plm/vault/VaultUploadDrawer';

vi.mock('../src/client/access-control/AccessControlContext', () => ({
  useWorkbenchCapabilities: () => ({ capabilities: { canDownloadVault: true } }),
}));

// Keep the real scene and modal. jsdom has no WebGL context.
const rendererStarted = vi.hoisted(() => vi.fn());
vi.mock('three', async (importOriginal) => ({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer: class {
    domElement = document.createElement('canvas');
    constructor() { rendererStarted(); }
    setSize() {}
    setPixelRatio() {}
    render() {}
    dispose() {}
  },
}));

vi.mock('../src/client/plm/plmApi.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/client/plm/plmApi')>(),
  fetchPlmVaultFileBlob: vi.fn(async () => { throw new Error('No inline preview'); }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  rendererStarted.mockClear();
});

it('shows the disabled state before fetching or starting WebGL and keeps the download action', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const file = { sapCode: 'PART-01', fileId: 'sample', fileName: 'grid.step', mimeType: 'application/step' };
  const close = vi.fn();
  render(<Plm3dViewerModal file={file} onClose={close} initialMarkups={[]} themeOverride="light" />);
  expect(await screen.findByText(OCCT_UNAVAILABLE)).toBeTruthy();
  await expect(loadOcctEngine()).rejects.toThrow(OCCT_UNAVAILABLE);
  expect(rendererStarted).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('返回图档仓'));
  expect(close).toHaveBeenCalledOnce();
  const download = vi.fn();
  render(<PlmVaultPreviewDrawer file={file as React.ComponentProps<typeof PlmVaultPreviewDrawer>['file']} onDownload={download} />);
  fireEvent.click(await screen.findByText('安全下载原件'));
  expect(download).toHaveBeenCalledWith(file);
  expect(request).not.toHaveBeenCalled();
});

it('resolves the explicitly hosted loader and kernel together and caches a successful module', async () => {
  expect(resolveOcctAssetBase('//assets.example/path')).toBe('');
  expect(resolveOcctAssetBase('/../assets')).toBe('');
  const request = vi.fn(async () => new Response(
    'module.exports = async ({ locateFile }) => ({ path: locateFile("occt-import-js.wasm"), ReadStepFile(){}, ReadIgesFile(){}, ReadBrepFile(){} });',
  ));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('__SWB_PLM_3D_ASSET_BASE__', '/preview/assets');
  const engine = await loadOcctEngine();
  expect(engine).toMatchObject({ path: '/preview/assets/occt-import-js.wasm' });
  expect(await loadOcctEngine('/preview/assets/')).toBe(engine);
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith('/preview/assets/occt-import-js.js', { credentials: 'same-origin' });
});

it.each(['http', 'html', 'network', 'invalid script'])('reports script failure without exposing %s details', async failure => {
  const request = vi.fn(async () => {
    if (failure === 'network') throw new Error('Unexpected network failure at /internal');
    if (failure === 'http') return new Response('', { status: 404 });
    if (failure === 'html') return new Response('<html>fallback</html>');
    return new Response('invalid script');
  });
  vi.stubGlobal('fetch', request);
  const first = loadOcctEngine('/scripts');
  expect(loadOcctEngine('/scripts/')).toBe(first);
  await expect(first).rejects.toThrow(/^三维预览脚本加载失败。请重新加载，若仍未成功，请联系管理员检查预览脚本。$/);
  expect(request).toHaveBeenCalledOnce();
});

it('separates a failed kernel from model errors, retries and keeps the initialized module', async () => {
  let available = false;
  const request = vi.fn(async (url: string) => {
    if (url === '/models/demo.step') return new Response('sample');
    if (url === '/preview/kernel/occt-import-js.wasm') return new Response('', { status: available ? 200 : 404 });
    if (url !== '/preview/kernel/occt-import-js.js') throw new Error('Unexpected request');
    return new Response(`module.exports = async ({ locateFile }) => {
      const result = await fetch(locateFile('occt-import-js.wasm'));
      if (!result.ok) throw new Error('Aborted fetching /internal/kernel');
      return {
        ReadStepFile() { throw new Error('Invalid contents of /internal/model'); },
        ReadIgesFile() {}, ReadBrepFile() {}
      };
    };`);
  });
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const close = vi.fn();
  const file = { sapCode: 'PART-01', fileId: 'demo', fileName: 'demo.step' };
  expect(request).not.toHaveBeenCalled();
  render(<Plm3dViewerModal file={file} assetBaseUrl="/preview/kernel" modelUrl="/models/demo.step"
    initialMarkups={[]} onClose={close} themeOverride="light" />);
  expect(await screen.findByText('三维解析组件加载或初始化失败。请重新加载，若仍未成功，请联系管理员检查三维预览资源。')).toBeTruthy();
  const expected = ['/models/demo.step', '/preview/kernel/occt-import-js.js', '/preview/kernel/occt-import-js.wasm'];
  expect(request.mock.calls.map(([url]) => url)).toEqual(expected);
  available = true;
  fireEvent.click(screen.getByText('重新加载'));
  expect(await screen.findByText('无法解析三维模型。请确认文件格式受支持且内容完整，或返回图档仓下载原文件。')).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/Aborted|Invalid contents|\/internal|\.wasm/);
  expect(request.mock.calls.map(([url]) => url)).toEqual([...expected, ...expected]);
  await loadOcctEngine('/preview/kernel/');
  expect(request).toHaveBeenCalledTimes(6);
  fireEvent.click(screen.getByText('返回图档仓'));
  expect(close).toHaveBeenCalledOnce();
});

it('detects terminal-encrypted STEP header in Plm3dViewerModal before invoking OCCT WASM', async () => {
  const encrypted = new TextEncoder().encode('E-SafeNet_HEADER_V2_LOCK_PAYLOAD_BINARY');
  const request = vi.fn(async (url: string) => {
    if (url === '/models/locked.step') return new Response(encrypted);
    throw new Error('OCCT script should not be fetched for encrypted STEP');
  });
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const close = vi.fn();
  const download = vi.fn();
  render(
    <Plm3dViewerModal
      file={{ sapCode: 'PART-02', fileId: 'locked', fileName: 'locked.step', version: 'V1.0' }}
      assetBaseUrl="/preview/kernel"
      modelUrl="/models/locked.step"
      initialMarkups={[]}
      onDownload={download}
      onClose={close}
      themeOverride="light"
    />,
  );
  expect(await screen.findByText('该文件受终端加密保护，浏览器无法直接解析')).toBeTruthy();
  expect(screen.queryByText(/无法解析三维模型/)).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('/models/locked.step', { credentials: 'same-origin' });
  const headerDownload = document.querySelector('[data-plm-3d-download]') as HTMLButtonElement;
  expect(headerDownload).toBeTruthy();
  fireEvent.click(headerDownload);
  expect(download).toHaveBeenCalledOnce();
});
