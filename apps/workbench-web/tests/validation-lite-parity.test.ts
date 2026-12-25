// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  invokePrefetch as zodInvokePrefetch,
  menuLinks as zodMenuLinks,
  pathWithin as zodPathWithin,
  workbenchDomainSchema as zodWorkbenchDomainSchema,
  type WorkbenchDomain,
} from '../../../plugins/workbench-shell/src/shared/registration';
import {
  invokePrefetch as liteInvokePrefetch,
  menuLinks as liteMenuLinks,
  pathWithin as litePathWithin,
  workbenchDomainSchema as liteWorkbenchDomainSchema,
} from '../../../plugins/workbench-shell/src/shared/validation-lite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (/\.(?:ts|tsx)$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

describe('validation-lite parity with registration (4 web-entry symbols)', () => {
  it('pathWithin matches registration across exact, nested, query/hash, trailing slash and sibling paths', () => {
    const cases: Array<[string, string]> = [
      ['/plm', '/plm'],
      ['/plm/', '/plm'],
      ['/plm/ipd/projects', '/plm'],
      ['/plm/ipd/projects?tab=1#top', '/plm'],
      ['/plm-other', '/plm'],
      ['/plm2/items', '/plm'],
      ['/', '/plm'],
      ['/', '/'],
      ['/hub', '/'],
      ['/qms/dashboard#alerts', '/qms'],
    ];
    for (const [candidate, base] of cases) {
      expect(litePathWithin(candidate, base), `pathWithin(${candidate}, ${base})`).toBe(
        zodPathWithin(candidate, base),
      );
    }
  });

  it('menuLinks matches registration for flat, nested, and empty menus', () => {
    const fixtures: Array<WorkbenchDomain['menus']> = [
      [],
      [{ key: 'home', label: 'Home', path: '/hub' }],
      [
        {
          key: 'ipd',
          label: 'IPD',
          path: '/plm/ipd',
          children: [
            { key: 'projects', label: 'Projects', path: '/plm/ipd/projects' },
            { key: 'gates', label: 'Gates', path: '/plm/ipd/gates' },
          ],
        },
        { key: 'overview', label: 'Overview', path: '/plm/overview' },
      ],
    ];
    for (const menus of fixtures) {
      expect(liteMenuLinks(menus)).toEqual(zodMenuLinks(menus));
    }
  });

  it('workbenchDomainSchema accepts and rejects the same domain payloads as registration', () => {
    const validDomains: unknown[] = [
      {
        id: 'plm',
        shortName: '研发',
        displayTitle: '研发管理',
        layoutMode: 'inset',
        group: 'core-process',
        basePath: '/plm',
        legacyPaths: ['/rd', '/rd-workbench'],
        systemBlueprint: { route: '/blueprint/plm', label: '系统蓝图' },
        menus: [
          {
            key: 'overview',
            label: '概览',
            path: '/plm/overview',
            icon: 'layout-dashboard',
            children: [
              { key: 'projects', label: '项目', path: '/plm/overview/projects', badge: 3, alert: 'orange' },
            ],
          },
        ],
        settings: [
          {
            key: 'plm-settings',
            label: '研发配置',
            path: '/plm/settings',
            scope: 'workbench',
            section: 'admin',
            requiredRoles: ['admin'],
          },
        ],
        requiredRoles: ['member', 'rd_engineer'],
      },
      {
        id: 'hub',
        shortName: 'Hub',
        group: 'strategy',
        basePath: '/hub',
        menus: [],
      },
    ];

    for (const payload of validDomains) {
      const zodRes = zodWorkbenchDomainSchema.safeParse(payload);
      const liteRes = liteWorkbenchDomainSchema.safeParse(payload);
      expect(liteRes.success).toBe(zodRes.success);
      expect(liteRes.success).toBe(true);
      if (zodRes.success && liteRes.success) {
        expect(liteRes.data).toEqual(zodRes.data);
      }
    }

    const invalidDomains: unknown[] = [
      null,
      {},
      { id: 'BAD_ID', shortName: 'Hub', group: 'strategy', basePath: '/hub', menus: [] },
      { id: 'hub', shortName: '研发工作台', group: 'strategy', basePath: '/hub', menus: [] },
      { id: 'hub', shortName: 'Hub', group: 'strategy', basePath: '/', menus: [] },
      {
        id: 'hub',
        shortName: 'Hub',
        group: 'strategy',
        basePath: '/hub',
        menus: [{ key: 'outside', label: 'Outside', path: '/other/page' }],
      },
      {
        id: 'hub',
        shortName: 'Hub',
        group: 'strategy',
        basePath: '/hub',
        menus: [
          { key: 'dup', label: 'One', path: '/hub/one' },
          { key: 'dup', label: 'Two', path: '/hub/two' },
        ],
      },
      {
        id: 'hub',
        shortName: 'Hub',
        group: 'strategy',
        basePath: '/hub',
        menus: [
          { key: 'one', label: 'One', path: '/hub/same' },
          { key: 'two', label: 'Two', path: '/hub/same' },
        ],
      },
      {
        id: 'hub',
        shortName: 'Hub',
        group: 'strategy',
        basePath: '/hub',
        menus: [],
        unexpectedKey: true,
      },
    ];

    for (const payload of invalidDomains) {
      const zodRes = zodWorkbenchDomainSchema.safeParse(payload);
      const liteRes = liteWorkbenchDomainSchema.safeParse(payload);
      expect(zodRes.success).toBe(false);
      expect(liteRes.success).toBe(false);
    }
  });

  it('invokePrefetch matches registration on valid paths, expired adapters, invalid paths, and non-void returns', async () => {
    const owner = { id: 'hub' };

    const zodCb = vi.fn(async (_path: string) => {});
    const liteCb = vi.fn(async (_path: string) => {});
    await expect(zodInvokePrefetch(owner, zodCb, () => true, '/hub/one')).resolves.toBeUndefined();
    await expect(liteInvokePrefetch(owner, liteCb, () => true, '/hub/one')).resolves.toBeUndefined();
    expect(liteCb).toHaveBeenCalledExactlyOnceWith('/hub/one');
    expect(zodCb).toHaveBeenCalledExactlyOnceWith('/hub/one');

    await expect(zodInvokePrefetch(owner, zodCb, () => false, '/hub/one')).rejects.toThrow('Expired workbench adapter');
    await expect(liteInvokePrefetch(owner, liteCb, () => false, '/hub/one')).rejects.toThrow('Expired workbench adapter');

    await expect(zodInvokePrefetch(owner, zodCb, () => true, 'https://evil.example/hub')).rejects.toThrow();
    await expect(liteInvokePrefetch(owner, liteCb, () => true, 'https://evil.example/hub')).rejects.toThrow();

    const nonVoid = (async () => 'unexpected') as unknown as (path: string) => Promise<void>;
    await expect(zodInvokePrefetch(owner, nonVoid, () => true, '/hub/one')).rejects.toThrow();
    await expect(liteInvokePrefetch(owner, nonVoid, () => true, '/hub/one')).rejects.toThrow();
  });

  it('prevents apps/workbench-web/src from importing zod or runtime symbols from shared/registration', () => {
    const srcFiles = collectTsFiles(path.join(appRoot, 'src'));
    expect(srcFiles.length).toBeGreaterThan(0);

    const runtimeRegistrationImport = /^\s*import\s+(?!type\b)[^;\n]*from\s+['"][^'"]*shared\/registration(?:\.ts)?['"]/m;
    const directZodImport = /^\s*import\s+(?!type\b)[^;\n]*from\s+['"]zod(?:\/[^'"]*)?['"]/m;

    for (const file of srcFiles) {
      const source = readFileSync(file, 'utf8');
      const rel = path.relative(appRoot, file);
      expect(runtimeRegistrationImport.test(source), `${rel} must not runtime-import shared/registration`).toBe(false);
      expect(directZodImport.test(source), `${rel} must not runtime-import zod`).toBe(false);
    }
  });
});
