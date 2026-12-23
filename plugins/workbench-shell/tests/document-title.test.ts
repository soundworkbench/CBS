import { normalizeDocumentTitle } from '../../../packages/workbench-kit/src/document-title';
import { afterEach, expect, it, vi } from 'vitest';
import { maintainWorkbenchTitle, workbenchTitle } from '../src/client/document-title';
import { personalWorkbench } from './legacy';
import { shellOrganization } from '../src/shared/catalog';

vi.mock('../src/shared/catalog', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/shared/catalog')>(),
  inChinese: true,
}));

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['my', '我的'], ['hub', '经营工作台'], ['rd', '产品工作台'],
  ['planning', '规划工作台'], ['insights', '洞察工作台'], ['platform', '底座工作台'],
])('uses the localized title of %s independently of the menu label', (id, label) => {
  expect(workbenchTitle({ ...personalWorkbench, id }, true)).toBe(label + ' - ' + shellOrganization.brandName);
});

it('keeps the personal title when leaving a Chinese insights page', () => {
  const location = { pathname: '/insights/news' };
  const doc = { title: '', head: {} };
  let flushInsights!: () => void;
  vi.stubGlobal('window', { location });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('MutationObserver', class {
    constructor(callback: () => void) { flushInsights ??= callback; }
    observe() {}
    disconnect() {}
  });
  const leaveInsights = maintainWorkbenchTitle({ ...personalWorkbench, id: 'insights', basePath: '/insights' });
  expect(doc.title).toBe('洞察工作台 - ' + shellOrganization.brandName);
  location.pathname = '/my';
  const leaveMy = maintainWorkbenchTitle(personalWorkbench);
  flushInsights();
  leaveInsights();
  expect(doc.title).toBe('我的 - ' + shellOrganization.brandName);
  leaveMy();
});

it('repairs late head writes, yields to the next route and disconnects without replaying a stale title', () => {
  const doc = { title: '登录 - NocoBase', head: {} };
  const location = { pathname: '/platform/audit' };
  const observe = vi.fn();
  const disconnect = vi.fn();
  let flush!: () => void;
  vi.stubGlobal('window', { location });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('MutationObserver', class {
    constructor(callback: () => void) { flush = callback; }
    observe = observe;
    disconnect = disconnect;
  });
  const domain = { ...personalWorkbench, id: 'platform', basePath: '/platform', displayTitle: 'Ontology' };
  const cleanup = maintainWorkbenchTitle(domain);
  expect(doc.title).toBe(workbenchTitle(domain));
  expect(observe).toHaveBeenCalledWith(doc.head, { childList: true, subtree: true, characterData: true });
  for (const stale of ['Loading...', '登录 - NocoBase', 'Ontology']) {
    doc.title = stale;
    flush();
    expect(doc.title).toBe(workbenchTitle(domain));
  }
  location.pathname = '/platform-admin';
  doc.title = 'Admin';
  flush();
  cleanup();
  expect(doc.title).toBe('Admin');
  expect(disconnect).toHaveBeenCalledOnce();
});

it('matches HTML title whitespace without stripping non-ASCII spaces', () => {
  expect(normalizeDocumentTitle(' \t\rA\n  B\fC  ')).toBe('A B C');
  expect(normalizeDocumentTitle('\u00a0A\u3000B\u00a0')).toBe('\u00a0A\u3000B\u00a0');
  const domain = { ...personalWorkbench, id: 'demo', shortName: 'Demo\t Team', displayTitle: ' Demo  Board ' };
  expect(workbenchTitle(domain)).toBe('Demo Board - ' + shellOrganization.brandName);
  expect(workbenchTitle({ ...domain, displayTitle: undefined })).toBe('Demo Team - ' + shellOrganization.brandName);
});

it('respects explicit runtime chinese flag in maintainWorkbenchTitle', () => {
  const doc = { title: '', head: {} };
  const location = { pathname: '/hub' };
  vi.stubGlobal('window', { location });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('MutationObserver', class {
    observe() {}
    disconnect() {}
  });
  const domain = { ...personalWorkbench, id: 'hub', basePath: '/hub', shortName: 'Hub', displayTitle: 'Business Hub' };
  const stopEn = maintainWorkbenchTitle(domain, 'Runtime Brand', false);
  expect(doc.title).toBe('Business Hub - Runtime Brand');
  stopEn();
  const stopZh = maintainWorkbenchTitle(domain, 'Runtime Brand', true);
  expect(doc.title).toBe('经营工作台 - Runtime Brand');
  stopZh();
});

it('prefers brandShortName with middle-dot separator and falls back to brandName when omitted or blank', () => {
  const rd = { ...personalWorkbench, id: 'rd', basePath: '/rd', shortName: 'R&D', displayTitle: 'Product Board' };
  expect(workbenchTitle(rd, true, 'Acme Workspace', 'ACME')).toBe('产品工作台 · ACME');
  expect(workbenchTitle(rd, false, 'Acme Workspace', ' ACME ')).toBe('Product Board · ACME');
  expect(workbenchTitle(rd, true, 'Acme Workspace', '   ')).toBe('产品工作台 - Acme Workspace');
  expect(workbenchTitle(rd, false, 'Acme Workspace', undefined)).toBe('Product Board - Acme Workspace');

  const doc = { title: '', head: {} };
  const location = { pathname: '/rd/items' };
  vi.stubGlobal('window', { location });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('MutationObserver', class {
    observe() {}
    disconnect() {}
  });
  const stop = maintainWorkbenchTitle(rd, 'Acme Workspace', true, 'ACME');
  expect(doc.title).toBe('产品工作台 · ACME');
  stop();
});
