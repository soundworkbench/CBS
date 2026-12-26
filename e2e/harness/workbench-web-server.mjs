import crypto from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const distDir = path.join(repoRoot, 'apps/workbench-web/dist');

export const SYNTHETIC_SPA_ACCOUNTS = {
  admin: {
    token: 'spa-token-admin-001',
    role: 'root',
    user: { id: 'spa-u-admin', nickname: 'Ada Admin', username: 'ada.admin', roles: ['root'] },
    defaultLandingPath: '/hub',
    roleLandingPath: '/hub',
    domainIds: ['hub', 'planning', 'insights', 'rd', 'platform'],
  },
  member: {
    token: 'spa-token-member-002',
    role: 'member',
    user: { id: 'spa-u-member', nickname: 'Ben Member', username: 'ben.member', roles: ['member'] },
    defaultLandingPath: '/hub',
    roleLandingPath: '/hub',
    domainIds: ['hub', 'insights'],
  },
  rdLead: {
    token: 'spa-token-rd-003',
    role: 'rd_lead',
    user: { id: 'spa-u-rd', nickname: 'Cara Engineer', username: 'cara.eng', roles: ['rd_lead'] },
    defaultLandingPath: '/plm',
    roleLandingPath: '/plm',
    domainIds: ['rd', 'planning'],
  },
};

const ALL_DOMAINS = [
  {
    id: 'hub',
    shortName: 'Hub',
    displayTitle: 'Business Hub',
    layoutMode: 'inset',
    group: 'strategy',
    basePath: '/hub',
    menus: [
      { key: 'overview', label: 'Run Overview', path: '/hub' },
      { key: 'build', label: 'Build Overview', path: '/hub/build' },
    ],
  },
  {
    id: 'planning',
    shortName: 'Plan',
    displayTitle: 'Strategy Planning',
    layoutMode: 'inset',
    group: 'strategy',
    basePath: '/plan',
    menus: [
      { key: 'overview', label: 'Planning Overview', path: '/plan' },
      { key: 'annual', label: 'Annual Plan', path: '/plan/annual' },
    ],
  },
  {
    id: 'insights',
    shortName: 'Ins',
    displayTitle: 'Market Insights',
    layoutMode: 'inset',
    group: 'core-process',
    basePath: '/insights',
    menus: [
      { key: 'overview', label: 'Insights Brief', path: '/insights' },
      { key: 'news', label: 'Market News', path: '/insights/news' },
    ],
  },
  {
    id: 'rd',
    shortName: 'RD',
    displayTitle: 'R&D Delivery',
    layoutMode: 'inset',
    group: 'core-process',
    basePath: '/plm',
    legacyPaths: ['/rd', '/rd-workbench'],
    menus: [
      { key: 'flow', label: 'R&D Flow', path: '/plm' },
      { key: 'plm', label: 'PLM Center', path: '/plm/plm' },
    ],
  },
  {
    id: 'platform',
    shortName: 'Platform',
    displayTitle: 'Ontology Platform',
    layoutMode: 'inset',
    group: 'enabling',
    basePath: '/platform',
    menus: [
      { key: 'conflicts', label: 'Conflicts', path: '/platform' },
      { key: 'crosswalk', label: 'Crosswalk', path: '/platform/crosswalk' },
      { key: 'audit', label: 'Audit Log', path: '/platform/audit' },
    ],
  },
];

export const RUNTIME_CONFIG_FIXTURE = {
  schemaVersion: '1.0.0',
  organizationId: 'synthetic-org',
  brandName: 'Synthetic Studio',
  shortName: 'Synthetic',
  locale: 'zh-CN',
  versionFingerprint: '9f8e7d6c5b4a3210',
  theme: {
    preset: 'synthetic-brand',
    cssVars: {
      '--primary': '#0f766e',
      '--sw-accent': '#0f766e',
    },
  },
  domains: {
    hub: { displayTitle: 'Synthetic Operations', shortName: 'Ops', order: 0, enabled: true },
    planning: { displayTitle: 'Synthetic Planning', shortName: 'Plan', order: 1, enabled: true },
    insights: { displayTitle: 'Synthetic Insights', shortName: 'Ins', order: 2, enabled: true },
    rd: { displayTitle: 'Synthetic Engineering', shortName: 'Eng', order: 3, enabled: true },
    platform: { displayTitle: '数智底座', shortName: '数智底座', order: 4, enabled: true },
  },
  landingByRole: {
    rd_lead: 'rd',
  },
  assets: {
    staticBaseUrl: '/assets',
    manifest: [],
    mounts: {},
  },
};

function resolveAccount(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (token) {
    return Object.values(SYNTHETIC_SPA_ACCOUNTS).find((acc) => acc.token === token) ?? null;
  }
  const cookieHeader = req.headers.cookie || '';
  if (cookieHeader.includes('sw_demo_session=cookie-admin')) {
    return SYNTHETIC_SPA_ACCOUNTS.admin;
  }
  return null;
}

function contentTypeFor(filePath) {
  if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.svg')) return 'image/svg+xml';
  if (filePath.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

function buildDomainMockPayload(pathname) {
  if (pathname.includes('ontologyWorkbench:session')) {
    return {
      data: {
        actor: { id: 'spa-u-admin', roles: ['root', 'ontology_steward'] },
        confirmationRequired: false,
      },
    };
  }
  if (pathname.includes('ontologyWorkbench:listConflicts') || pathname.includes('ontologyWorkbench:listCrosswalk') || pathname.includes('ontologyWorkbench:listAudit')) {
    return {
      data: {
        items: [],
        nextOffset: null,
        counts: { new: 0, ack: 0, assigned: 0, resolved: 0 },
      },
    };
  }
  if (pathname.includes('hubWorkbench:summary')) {
    return {
      data: {
        entries: [
          {
            id: 'mod-ops',
            name: 'Operations Center',
            group: 'strategy',
          },
        ],
      },
    };
  }
  if (pathname.includes('hubWorkbench:build')) {
    return { data: { stages: { 'mod-ops': '运行中' } } };
  }
  if (pathname.includes('hubWorkbench:session')) {
    return { data: { authenticated: true } };
  }
  const planAction = /\/(?:planWorkbench|planningWorkbench):([^/]+)$/.exec(pathname)?.[1];
  if (planAction === 'units') {
    return { data: [{ id: 'BU-A', name: 'Core Line', aliases: [] }] };
  }
  if (planAction === 'overview') {
    return {
      data: {
        company: null,
        lines: [],
        support: [],
        years: [2026],
        review: null,
      },
    };
  }
  if (planAction) {
    return { data: { items: [], units: [{ id: 'BU-A', name: 'Core Line', aliases: [] }], summary: {} } };
  }
  if (pathname.includes('insightsWorkbench:overview')) {
    return {
      data: {
        counts: {
          news: 0,
          news7d: 0,
          tenders: 0,
          companies: 0,
          products: 0,
          markets: 0,
          follows: 0,
          pendingTriage: 0,
        },
        health: [],
        news: [],
        tenders: [],
        canSync: false,
        syncBusy: false,
      },
    };
  }
  if (pathname.includes('insightsWorkbench:')) {
    return { data: { items: [], total: 0, page: 1, pageSize: 20 } };
  }
  if (pathname.includes(':snapshot')) {
    return {
      data: {
        projects: [],
        roadmap: [],
        products: [],
        lines: [],
        kpis: {},
        updatedAt: '2026-01-01T00:00:00Z',
      },
    };
  }
  if (pathname.includes(':planningBundle')) {
    return {
      data: {
        lines: [],
        products: [],
        roadmap: [],
        updatedAt: '2026-01-01T00:00:00Z',
      },
    };
  }
  if (pathname.includes(':bizOverviewSummary')) {
    return {
      data: {
        financialsRestricted: false,
        productPortfolio: {
          governedProductsTotal: 2,
          formalCount: 1,
          candidateCount: 1,
          authoritativeLinesCount: 1,
          authoritativeModelsCount: 1,
        },
        deliveryHealth: {
          activeProjectsTotal: 1,
          explicitlyLinkedProjects: 1,
          unlinkedProjects: 0,
        },
        qualityHealth: { openIpdIssues: 0, rmaFeedbacksCount: 0 },
        dataMode: 'actual',
        portfolioNetRevenueK: null,
        directProductRevenueK: null,
        proLeadAssistRevenueK: null,
        avgActualGrossMarginPct: null,
        lineFinancials: [],
      },
    };
  }
  if (pathname.includes(':dataGapRegistryList')) {
    return {
      data: {
        items: [],
        total: 0,
        summary: { connected: 0, pending_verify: 0, not_connected: 0 },
        financialsRestricted: false,
      },
    };
  }
  if (pathname.includes(':productCatalogList')) {
    return {
      data: {
        items: [],
        total: 0,
        productLines: [],
        ontologyAvailable: false,
        planningAvailable: false,
        unlinkedProjects: [],
        financialsRestricted: false,
      },
    };
  }
  if (pathname.includes(':capabilities') || pathname.includes('access')) {
    return { data: { roles: ['root'], permissions: [], capabilities: {} } };
  }
  return { data: [] };
}

export async function startWorkbenchWebServer({ port = 0 } = {}) {
  if (!existsSync(path.join(distDir, 'index.html'))) {
    execFileSync(process.execPath, [path.join(repoRoot, 'apps/workbench-web/scripts/build.mjs')], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
  }

  const signOutLog = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (pathname === '/api/workbenchShell:runtimeConfig') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
        ETag: `"${RUNTIME_CONFIG_FIXTURE.versionFingerprint}"`,
      });
      res.end(JSON.stringify({ data: RUNTIME_CONFIG_FIXTURE }));
      return;
    }

    if (pathname === '/api/auth:signOut') {
      signOutLog.push({ at: Date.now(), auth: req.headers.authorization || null });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ data: { ok: true } }));
      return;
    }

    if (pathname === '/api/auth:check') {
      const account = resolveAccount(req);
      if (!account) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ data: account.user }));
      return;
    }

    if (pathname === '/api/workbenchShell:bootstrap') {
      const account = resolveAccount(req);
      if (!account) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }));
        return;
      }
      const domains = ALL_DOMAINS.filter((d) => account.domainIds.includes(d.id));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(
        JSON.stringify({
          data: {
            viewerKey: account.user.id,
            roles: account.user.roles,
            domains,
            defaultLandingPath: account.defaultLandingPath,
            roleLandingPath: account.roleLandingPath,
            preferences: { favorites: [], defaultHome: null, theme: 'light' },
            pending: { count: 0, items: [] },
          },
        }),
      );
      return;
    }

    if (pathname === '/api/workbenchShell:search') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ data: [] }));
      return;
    }

    if (pathname === '/api/workbenchShell:preferences') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ data: { favorites: [], defaultHome: null, theme: 'light' } }));
      return;
    }

    if (pathname.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(buildDomainMockPayload(pathname)));
      return;
    }

    if (pathname === '/signin' || pathname.startsWith('/signin/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('<!doctype html><html><body><main data-testid="signin-page">Sign In</main></body></html>');
      return;
    }

    if (pathname.startsWith('/wb-assets/')) {
      const safeName = path.basename(pathname);
      const assetPath = path.join(distDir, 'wb-assets', safeName);
      if (!existsSync(assetPath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const bytes = readFileSync(assetPath);
      const etag = `"${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 12)}"`;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, {
          ETag: etag,
          'Cache-Control': 'public, max-age=31536000, immutable',
        });
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': contentTypeFor(assetPath),
        'Cache-Control': 'public, max-age=31536000, immutable',
        ETag: etag,
      });
      res.end(bytes);
      return;
    }

    const indexHtml = readFileSync(path.join(distDir, 'index.html'));
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(indexHtml);
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    signOutLog,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
