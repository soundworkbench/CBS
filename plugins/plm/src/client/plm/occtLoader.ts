/**
 * Zero-CDN lazy loader for self-hosted `occt-import-js` WebAssembly CAD kernel.
 *
 * - Native assets are opt-in. Only self-hosted absolute paths are accepted.
 * - Configurable override for local tests / dev via `assetBaseUrl` param or
 *   `window.__SWB_PLM_3D_ASSET_BASE__`.
 * - Evaluates `occt-import-js.js` inside an isolated Function scope with `define = undefined`
 *   so Emscripten's UMD footer NEVER collides with NocoBase's RequireJS / AMD loader.
 * - Loaded strictly on-demand ONLY when the user opens a STEP / IGES / BREP 3D file.
 */

export interface OcctMeshData {
  name?: string;
  color?: [number, number, number];
  attributes: {
    position: { array: number[] | Float32Array };
    normal?: { array: number[] | Float32Array };
  };
  index?: { array: number[] | Uint32Array };
}

export interface OcctTreeNode {
  name?: string;
  meshes?: number[];
  children?: OcctTreeNode[];
}

export interface OcctImportResult {
  success: boolean;
  root?: OcctTreeNode;
  meshes: OcctMeshData[];
}

export interface OcctModule {
  ReadStepFile(buffer: Uint8Array, params?: Record<string, unknown> | null): OcctImportResult;
  ReadIgesFile(buffer: Uint8Array, params?: Record<string, unknown> | null): OcctImportResult;
  ReadBrepFile(buffer: Uint8Array, params?: Record<string, unknown> | null): OcctImportResult;
}

export const DEFAULT_OCCT_ASSET_BASE = '/workbench-assets/occt/';

export const OCCT_UNAVAILABLE = '未配置三维预览资源，请返回图档仓下载原文件。';

const loadMessages = {
  configuration: OCCT_UNAVAILABLE,
  script: '三维预览脚本加载失败。请重新加载，若仍未成功，请联系管理员检查预览脚本。',
  engine: '三维解析组件加载或初始化失败。请重新加载，若仍未成功，请联系管理员检查三维预览资源。',
};

export class OcctLoadError extends Error {
  constructor(stage: keyof typeof loadMessages) {
    super(loadMessages[stage]);
  }
}

const moduleCache = new Map<string, Promise<OcctModule>>();

export function resolveOcctAssetBase(overrideBase?: string): string {
  const fromWindow =
    typeof window !== 'undefined' &&
    typeof (window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__ ===
      'string'
      ? String((window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__)
      : '';
  const raw = (overrideBase || fromWindow).trim();
  if (!/^\/(?!\/)[A-Za-z0-9_./@-]+$/.test(raw) || raw.split('/').includes('..')) return '';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

export function resolveDefaultOcctAssetBase(overrideBase?: string): string {
  const explicit = resolveOcctAssetBase(overrideBase);
  if (explicit) return explicit;
  const hasWindowOverride =
    typeof window !== 'undefined' &&
    typeof (window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__ === 'string' &&
    String((window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__).trim().length > 0;
  if ((overrideBase && overrideBase.trim().length > 0) || hasWindowOverride) return '';
  return DEFAULT_OCCT_ASSET_BASE;
}

export function loadOcctEngine(overrideBase?: string): Promise<OcctModule> {
  const baseUrl = resolveOcctAssetBase(overrideBase);
  if (!baseUrl) return Promise.reject(new OcctLoadError('configuration'));
  const cached = moduleCache.get(baseUrl);
  if (cached) return cached;

  // Classify by the operation in progress, never by a vendor error string.
  let stage: 'script' | 'engine' = 'script';
  const promise = (async () => {
    const jsUrl = `${baseUrl}occt-import-js.js`;
    const res = await fetch(jsUrl, { credentials: 'same-origin' });
    if (!res.ok) {
      throw new Error(`3D 几何内核脚本加载失败 (${res.status})：${jsUrl}`);
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const scriptText = await res.text();
    const headTrimmed = scriptText.trimStart().slice(0, 32).toLowerCase();
    if (
      contentType.includes('text/html') ||
      headTrimmed.startsWith('<!doctype') ||
      headTrimmed.startsWith('<html')
    ) {
      throw new Error(
        `3D 几何内核静态资源路径不可达（返回了 HTML 回退页而非 JS 脚本）：${jsUrl}`,
      );
    }

    // Evaluate inside isolated closure so Emscripten UMD does not call global AMD define()
    const mod: { exports: unknown } = { exports: {} };
    const factoryLoader = new Function(
      'module',
      'exports',
      'define',
      `${scriptText}\nreturn module.exports || (typeof occtimportjs !== "undefined" ? occtimportjs : null);`,
    );
    const occtFactory = factoryLoader(mod, mod.exports, undefined) as
      | ((opts?: { locateFile?: (file: string) => string }) => Promise<OcctModule>)
      | null;

    if (typeof occtFactory !== 'function') {
      throw new Error('3D 几何内核初始化失败：未导出 occtimportjs 工厂函数');
    }

    stage = 'engine';
    const occtInstance = await occtFactory({
      locateFile: (file: string) => `${baseUrl}${file}`,
    });
    if (typeof occtInstance?.ReadStepFile !== 'function' ||
        typeof occtInstance.ReadIgesFile !== 'function' ||
        typeof occtInstance.ReadBrepFile !== 'function') {
      throw new Error('三维解析组件未完成初始化');
    }
    return occtInstance;
  })().catch(() => {
    moduleCache.delete(baseUrl);
    throw new OcctLoadError(stage);
  });

  moduleCache.set(baseUrl, promise);
  return promise;
}
