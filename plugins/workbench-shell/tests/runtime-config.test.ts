import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyTrustedProxy,
  computeRuntimeConfigFingerprint,
  createDefaultRuntimeConfig,
  loadRuntimeConfig,
  WorkbenchShellPlugin,
  type HostApp,
  type HostDatabase,
} from '../src/server/index';

const tempDirs: string[] = [];

function createTempDir(prefix = 'wb-runtime-cfg-'): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
  delete process.env.WORKBENCH_TRUST_PROXY;
  delete process.env.WORKBENCH_ORG_CONFIG_DIR;
});

function createPluginHarness() {
  let middleware: ((ctx: any, next: () => Promise<unknown>) => Promise<unknown>) | undefined;
  let actions: Record<string, (ctx: any, next: () => Promise<unknown>) => Promise<unknown>> = {};
  const aclAllow = vi.fn();
  const app: HostApp = {
    resourceManager: {
      use(handler) {
        middleware = handler;
      },
      define(definition) {
        actions = definition.actions;
      },
    },
    acl: {
      allow: aclAllow,
    },
  };
  const db: HostDatabase = {
    getRepository: () => undefined,
    collection: () => ({
      model: {
        findByPk: async () => null,
        upsert: async () => undefined,
        sync: async () => undefined,
      },
    }),
    getCollection: () => ({
      model: {
        findByPk: async () => null,
        upsert: async () => undefined,
        sync: async () => undefined,
      },
    }),
    sequelize: {
      query: async () => [],
    },
  } as unknown as HostDatabase;
  const plugin = Object.assign(new WorkbenchShellPlugin(), { app, db });
  return { app, db, plugin, aclAllow, getMiddleware: () => middleware, getActions: () => actions };
}

describe('applyTrustedProxy', () => {
  it('sets app.proxy = true only when WORKBENCH_TRUST_PROXY is literally "true"', () => {
    const appA: { proxy?: boolean } = {};
    expect(applyTrustedProxy(appA, { WORKBENCH_TRUST_PROXY: 'true' })).toBe(true);
    expect(appA.proxy).toBe(true);

    for (const value of [undefined, '', 'false', '1', 'TRUE', 'yes']) {
      const appB: { proxy?: boolean } = { proxy: false };
      expect(applyTrustedProxy(appB, value === undefined ? {} : { WORKBENCH_TRUST_PROXY: value })).toBe(false);
      expect(appB.proxy).toBe(false);
    }

    const appC: { proxy?: boolean } = {};
    expect(applyTrustedProxy(appC, {})).toBe(false);
    expect('proxy' in appC).toBe(false);
  });

  it('applies WORKBENCH_TRUST_PROXY during WorkbenchShellPlugin.load()', async () => {
    process.env.WORKBENCH_TRUST_PROXY = 'true';
    const enabled = createPluginHarness();
    await enabled.plugin.load();
    expect(enabled.app.proxy).toBe(true);

    delete process.env.WORKBENCH_TRUST_PROXY;
    const disabled = createPluginHarness();
    await disabled.plugin.load();
    expect(disabled.app.proxy).toBeUndefined();
  });
});

describe('runtimeConfig loader & endpoint', () => {
  it('returns neutral default config when WORKBENCH_ORG_CONFIG_DIR is unset or missing', () => {
    const fallback = createDefaultRuntimeConfig();
    expect(fallback.schemaVersion).toBe('1.0.0');
    expect(fallback.organizationId).toBe('default');
    expect(fallback.brandName).toBe('Workbench');
    expect(fallback.shortName).toBe('Workbench');
    expect(fallback.locale).toBe('zh-CN');
    expect(fallback.versionFingerprint).toMatch(/^[0-9a-f]{16}$/);

    expect(loadRuntimeConfig({})).toEqual(fallback);
    expect(loadRuntimeConfig({ WORKBENCH_ORG_CONFIG_DIR: path.join(tmpdir(), 'nonexistent-dir-xyz') })).toEqual(fallback);
  });

  it('loads valid custom config and computes deterministic versionFingerprint', () => {
    const dirA = createTempDir();
    const dirB = createTempDir();

    const cfgA = {
      schemaVersion: '1.0.0',
      organizationId: 'acme-demo',
      brandName: 'Acme Workspace',
      shortName: 'Acme',
      locale: 'zh-CN',
      theme: {
        preset: 'brand-a',
        cssVars: {
          '--primary': '#2563eb',
          '--radius': '0.5rem',
        },
      },
      domains: {
        hub: { displayName: 'Operations Hub', shortName: 'Ops', order: 0, enabled: true },
        rd: { displayName: 'Engineering', shortName: 'Eng', order: 1, enabled: true },
      },
      landingByRole: {
        member: '/hub',
        rd_viewer: 'rd',
      },
      assets: {
        staticBaseUrl: '/static/org',
        manifest: [
          {
            id: 'logo',
            path: '/static/org/logo.svg',
            contentType: 'image/svg+xml',
            immutable: true,
            sha256: 'a'.repeat(64),
            cacheControl: 'public, max-age=31536000, immutable',
            source: 'org-assets/logo.svg',
          },
        ],
        mounts: { logo: '/static/org/logo.svg' },
      },
    };
    const cfgB = {
      assets: {
        mounts: { logo: '/static/org/logo.svg' },
        manifest: [
          {
            source: 'org-assets/logo.svg',
            cacheControl: 'public, max-age=31536000, immutable',
            sha256: 'a'.repeat(64),
            immutable: true,
            contentType: 'image/svg+xml',
            path: '/static/org/logo.svg',
            id: 'logo',
          },
        ],
        staticBaseUrl: '/static/org',
      },
      landingByRole: { rd_viewer: 'rd', member: '/hub' },
      domains: {
        rd: { enabled: true, order: 1, shortName: 'Eng', displayName: 'Engineering' },
        hub: { enabled: true, order: 0, shortName: 'Ops', displayName: 'Operations Hub' },
      },
      theme: {
        cssVars: { '--radius': '0.5rem', '--primary': '#2563eb' },
        preset: 'brand-a',
      },
      locale: 'zh-CN',
      shortName: 'Acme',
      brandName: 'Acme Workspace',
      organizationId: 'acme-demo',
      schemaVersion: '1.0.0',
    };

    writeFileSync(path.join(dirA, 'runtime-config.json'), JSON.stringify(cfgA));
    writeFileSync(path.join(dirB, 'runtime-config.json'), JSON.stringify(cfgB));

    const loadedA = loadRuntimeConfig({ WORKBENCH_ORG_CONFIG_DIR: dirA });
    const loadedB = loadRuntimeConfig({ WORKBENCH_ORG_CONFIG_DIR: dirB });

    expect(loadedA.organizationId).toBe('acme-demo');
    expect(loadedA.brandName).toBe('Acme Workspace');
    expect(loadedA.theme.cssVars['--primary']).toBe('#2563eb');
    expect(loadedA.assets.manifest[0]).toMatchObject({
      id: 'logo',
      sha256: 'a'.repeat(64),
      cacheControl: 'public, max-age=31536000, immutable',
      source: 'org-assets/logo.svg',
    });
    expect(loadedA.versionFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(loadedA.versionFingerprint).toBe(loadedB.versionFingerprint);
    const { versionFingerprint: _fp, ...bodyA } = loadedA;
    expect(loadedA.versionFingerprint).toBe(computeRuntimeConfigFingerprint(bodyA));
  });

  it('safely degrades on malformed JSON, CSS injection, envRefs/credentials, and path traversal', () => {
    const fallback = createDefaultRuntimeConfig();

    const badJsonDir = createTempDir();
    writeFileSync(path.join(badJsonDir, 'runtime-config.json'), '{not-valid-json');
    expect(loadRuntimeConfig({ WORKBENCH_ORG_CONFIG_DIR: badJsonDir })).toEqual(fallback);

    const baseValid = {
      schemaVersion: '1.0.0',
      organizationId: 'test-org',
      brandName: 'Test Org',
      shortName: 'Test',
      locale: 'zh-CN',
      theme: { preset: 'default', cssVars: {} },
      domains: {},
      landingByRole: {},
      assets: { staticBaseUrl: '', manifest: [], mounts: {} },
    };

    const maliciousCases: unknown[] = [
      { ...baseValid, theme: { preset: 'default', cssVars: { '--primary': 'red; background: url(/blocked.png)' } } },
      { ...baseValid, theme: { preset: 'default', cssVars: { '--primary': 'expression(alert(1))' } } },
      { ...baseValid, theme: { preset: 'default', cssVars: { '--primary': '</style><script>alert(1)</script>' } } },
      { ...baseValid, theme: { preset: 'default', cssVars: { 'not-a-var': '#fff' } } },
      { ...baseValid, envRefs: ['SECRET_KEY'] },
      { ...baseValid, assets: { staticBaseUrl: '/ok/../escape', manifest: [], mounts: {} } },
      { ...baseValid, assets: { staticBaseUrl: 'https://evil.example/assets', manifest: [], mounts: {} } },
      { ...baseValid, assets: { staticBaseUrl: '', manifest: [{ id: 'x', path: '//evil.example/a.js' }], mounts: {} } },
      { ...baseValid, assets: { staticBaseUrl: '', manifest: [{ id: 'x', path: '/a.js', sha256: 'not-a-sha256' }], mounts: {} } },
      { ...baseValid, assets: { staticBaseUrl: '', manifest: [{ id: 'x', path: '/a.js', cacheControl: 'public\r\nX-Injected: 1' }], mounts: {} } },
      { ...baseValid, assets: { staticBaseUrl: '', manifest: [{ id: 'x', path: '/a.js', source: 'bad\0source' }], mounts: {} } },
      { ...baseValid, assets: { staticBaseUrl: '', manifest: [{ id: 'x', path: '/a.js', unknownField: 'reject' }], mounts: {} } },
      { ...baseValid, landingByRole: { member: '../admin' } },
    ];

    for (const payload of maliciousCases) {
      const dir = createTempDir();
      writeFileSync(path.join(dir, 'runtime-config.json'), JSON.stringify(payload));
      expect(loadRuntimeConfig({ WORKBENCH_ORG_CONFIG_DIR: dir })).toEqual(fallback);
    }

    // Symlink escaping WORKBENCH_ORG_CONFIG_DIR must be rejected
    const outsideDir = createTempDir('wb-outside-');
    const outsideFile = path.join(outsideDir, 'runtime-config.json');
    writeFileSync(outsideFile, JSON.stringify(baseValid));
    const linkDir = createTempDir('wb-link-');
    symlinkSync(outsideFile, path.join(linkDir, 'runtime-config.json'));
    expect(loadRuntimeConfig({ WORKBENCH_ORG_CONFIG_DIR: linkDir })).toEqual(fallback);
  });

  it('registers public & loggedIn runtimeConfig action with Cache-Control and ETag', async () => {
    const dir = createTempDir();
    writeFileSync(
      path.join(dir, 'runtime-config.json'),
      JSON.stringify({
        schemaVersion: '1.0.0',
        organizationId: 'demo-org',
        oidc: { allowlistTable: 'custom_entries' },
        brandName: 'Demo Workspace',
        shortName: 'Demo',
        locale: 'zh-CN',
        theme: { preset: 'custom', cssVars: { '--primary': '#0f766e' } },
        domains: { hub: { shortName: 'Hub', displayName: 'Hub Home' } },
        landingByRole: {},
        assets: { staticBaseUrl: '/assets', manifest: [], mounts: {} },
      }),
    );
    process.env.WORKBENCH_ORG_CONFIG_DIR = dir;

    const { plugin, aclAllow, getMiddleware, getActions } = createPluginHarness();
    await plugin.load();

    expect(aclAllow).toHaveBeenCalledWith('workbenchShell', ['runtimeConfig'], 'public');
    expect(aclAllow).toHaveBeenCalledWith(
      'workbenchShell',
      expect.arrayContaining(['bootstrap', 'search', 'preferences']),
      'loggedIn',
    );
    const loggedInCalls = aclAllow.mock.calls.filter(([, , role]) => role === 'loggedIn');
    expect(loggedInCalls.length).toBeGreaterThan(0);
    for (const [, registeredActions] of loggedInCalls) {
      expect(registeredActions).not.toContain('runtimeConfig');
    }

    const headers = new Map<string, string>();
    const ctx: any = {
      action: { resourceName: 'workbenchShell', actionName: 'runtimeConfig' },
      request: { method: 'GET' },
      state: {},
      body: undefined,
      withoutDataWrapping: false,
      set: (k: string, v: string) => headers.set(k, v),
      throw: (status: number, message: string) => {
        const err = Object.assign(new Error(message), { status });
        throw err;
      },
    };

    // Unauthenticated request passes middleware and succeeds
    expect(loadRuntimeConfig().oidc?.allowlistTable).toBe('custom_entries');
    await getMiddleware()!(ctx, async () => getActions().runtimeConfig!(ctx, async () => undefined));
    expect(ctx.body.data).not.toHaveProperty('oidc');

    expect(ctx.withoutDataWrapping).toBe(true);
    expect(headers.get('Cache-Control')).toBe('public, max-age=60');
    expect(headers.get('ETag')).toMatch(/^"[0-9a-f]{16}"$/);
    expect(ctx.body.data.brandName).toBe('Demo Workspace');
    expect(`"${ctx.body.data.versionFingerprint}"`).toBe(headers.get('ETag'));

    // Non-GET rejected with 405
    const postCtx = { ...ctx, request: { method: 'POST' } };
    await expect(getActions().runtimeConfig!(postCtx, async () => undefined)).rejects.toMatchObject({ status: 405 });
  });

  it('validates domain overrides containing displayTitle and platform domain without degrading', () => {
    const dir = createTempDir();
    const cfg = {
      schemaVersion: '1.0.0',
      organizationId: 'demo-zh',
      brandName: 'Demo Workbench',
      shortName: 'Demo',
      locale: 'zh-CN',
      theme: { preset: 'default', cssVars: { '--primary': '#0f766e' } },
      domains: {
        hub: { displayTitle: '经营工作台', shortName: '经营', order: 0, enabled: true },
        planning: { displayTitle: '规划工作台', shortName: '规划', order: 1, enabled: true },
        insights: { displayTitle: '洞察工作台', shortName: '洞察', order: 2, enabled: true },
        rd: { displayTitle: '产品工作台', shortName: '产品', order: 3, enabled: true },
        platform: { displayTitle: '数智底座', shortName: '数智底座', order: 4, enabled: true },
      },
      landingByRole: { root: '/hub' },
      assets: { staticBaseUrl: '', manifest: [], mounts: {} },
    };
    writeFileSync(path.join(dir, 'runtime-config.json'), JSON.stringify(cfg));

    const loaded = loadRuntimeConfig({ WORKBENCH_ORG_CONFIG_DIR: dir });
    expect(loaded.organizationId).toBe('demo-zh');
    expect(loaded.domains.hub?.displayTitle).toBe('经营工作台');
    expect(loaded.domains.platform?.displayTitle).toBe('数智底座');
    expect(loaded.domains.platform?.shortName).toBe('数智底座');
  });
});
