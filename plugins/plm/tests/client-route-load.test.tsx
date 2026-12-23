// @vitest-environment jsdom
import React from 'react';
import * as ReactDOM from 'react-dom';
import { deployment, shellProviders } from './amd-host';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';

const pkg = '@soundworkbench/plugin-plm';
const entry = 'dist/client/index.js';
const meta = JSON.parse(readFileSync('.client-meta.json', 'utf8'));
function response(url: string) {
  const bom = { id: 'A', productId: 'A', productName: '装配件 A', plant: '1000', bomKey: 'A', baseRev: 'A', draftRev: 'A' };
  const rows = [{ sap: 'CHILD-A', lvl: 1, qty: 1, unit: 'PCS', diff: 'same', part: null, hasChildren: false, parentSap: 'A' }];
  const roles = ['rd_engineer'];
  switch (url.split(':').pop()) {
    case 'check': return { id: '1', roles };
    case 'accessProfileMe': return { userId: '1', roles, ...computeWorkbenchCapabilities(roles) };
    case 'snapshot': return { projects: [], workflows: {}, today: '2026-01-01', roadmap: [] };
    case 'planningBundle': return { products: [], lines: [] };
    case 'plmOverview': return { bomSummaries: [bom], totalBomHeaders: 1, defaultSapBom: bom, counters: { totalBomHeaders: 1 } };
    case 'plmBom': return { bom: { ...bom, rows }, rows, diffSummary: { ...bom, counts: { total: 1, same: 1 }, rows } };
    case 'bizOverviewSummary': return {
      financialsRestricted: true,
      productPortfolio: { governedProductsTotal: 1, formalCount: 1, candidateCount: 0, authoritativeLinesCount: 1, authoritativeModelsCount: 1 },
      deliveryHealth: { activeProjectsTotal: 1, explicitlyLinkedProjects: 1, unlinkedProjects: 0 },
      qualityHealth: { openIpdIssues: 0, rmaFeedbacksCount: 0 },
    };
    case 'dataGapRegistryList': return { items: [], total: 0, summary: { connected: 0, pending_verify: 0, not_connected: 0 }, financialsRestricted: true };
    case 'productCatalogList': return { items: [], total: 0, productLines: [], ontologyAvailable: false, planningAvailable: false, unlinkedProjects: [], financialsRestricted: true };
    default: return { items: [], total: 0, summary: { openP0P1: 0 } };
  }
}

function makeHost() {
  const client = { request: async ({ url }: { url: string }) => ({ data: { data: response(url) } }) };
  const providersFromShell = shellProviders();
  const missing = new Set<string>();
  // Observe unresolved names without supplying replacement icons.
  const icons = new Proxy(providersFromShell['lucide-react'], {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof key === 'string' && /^[A-Z]/.test(key) && !value) missing.add(key);
      return value;
    },
  });
  const host: Record<string, unknown> = {
    react: React, 'react-dom': ReactDOM, ...providersFromShell, 'lucide-react': icons, antd: {},
    '@nocobase/client': { Plugin: class {}, useAPIClient: () => client, useCurrentUserContext: () => ({ data: { data: { id: 1 } } }) },
  };
  const { root, paths } = deployment();
  const loaded = new Map<string, any>();
  const requested: string[] = [];
  const providers = new Set<string>();
  const pathOf = (id: string) => id === pkg ? entry : id.slice(pkg.length + 1) + '.js';
  const load = (id: string): any => {
    if (Object.hasOwn(host, id)) { providers.add(id); return host[id]; }
    if (id === 'require') return (ids: string[], done: (...args: any[]) => void, fail: (error: unknown) => void) => {
      requested.push(...ids.map(pathOf));
      try { done(...ids.map(load)); } catch (error) { fail(error); }
    };
    const file = pathOf(id);
    if (!meta.files[file]) throw Error('Unregistered dependency ' + id);
    if (id !== pkg && !paths[id]) throw Error('Missing AMD path ' + id);
    if (!loaded.has(file)) {
      const define = Object.assign((key: string, deps: string[], factory: (...args: any[]) => any) => {
        expect(key).toBe(id);
        loaded.set(file, factory(...deps.map(load)));
      }, { amd: true });
      vm.runInNewContext(readFileSync(file, 'utf8'), {
        define, performance, window, self: root, document, console, navigator, URL, URLSearchParams, TextEncoder, TextDecoder,
        setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame, cancelAnimationFrame, ResizeObserver, Blob,
        Event, Element, HTMLElement, HTMLInputElement, MutationObserver, AbortController, fetch, location, history,
        sessionStorage, localStorage, getComputedStyle, CustomEvent, PopStateEvent, Node, queueMicrotask,
      }, { filename: file });
    }
    return loaded.get(file);
  };
  const App = load(pkg).RdWorkbenchApp;
  const initial = [...loaded.keys()];
  const bytes = (files: string[]) => files.reduce((total, file) => total + meta.files[file].bytes, 0);
  return { App, log: () => {
    const files = [...loaded.keys()];
    const extra = files.filter(f => !initial.includes(f));
    console.log('AMD_ROUTE', JSON.stringify({ entry: meta.files[entry].bytes, initial, staticBytes: bytes(initial),
      requested, extra, unresolvedIcons: [...missing], extraBytes: bytes(extra), providers: [...providers], total: bytes(files) }));
    return files;
  } };
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it.each(['overview', 'list', 'bom'])('mounts the compiled %s route with a cold AMD cache', async route => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json({ data: response(String(url).split('?')[0]!) })));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.history.replaceState(
    null,
    '',
    route === 'bom'
      ? '/plm/plm?oidc_complete=1#plm/bom?productId=A'
      : route === 'list'
        ? '/plm/ipd/projects?oidc_complete=1'
        : '/plm?oidc_complete=1',
  );
  const { App, log } = makeHost();
  const { container } = render(<App />);
  await waitFor(() => {
    if (route === 'bom') expect(container.textContent).toContain('CHILD-A');
    else if (route === 'list') expect(container.querySelector('[data-slot="collection-view"][data-mode="list"]')).toBeTruthy();
    else expect(container.querySelector('[data-testid="rd-biz-overview-view"]')).toBeTruthy();
  }).catch(error => {
    console.log('RD_ROUTE_INCOMPLETE', route);
    log();
    throw error;
  });
  const files = log();
  expect(files.join()).not.toMatch(/export-bom-csv|\/(?:viewer|core|renderer|addons)\.js|drawer|project-gantt|editor|drawing-diff|timesheet-view/);
  if (route === 'overview') {
    expect(files.sort()).toEqual([...meta.initial].sort());
  } else if (route === 'list') {
    await act(async () => { fireEvent.click(container.querySelector('[role="radio"][aria-label="看板视图"]')!); });
    expect(container.querySelector('[data-slot="collection-view"][data-mode="board"]')).toBeTruthy();
  } else {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL() { return 'blob:demo'; }
      static revokeObjectURL() {}
    });
    await act(async () => { fireEvent.click(container.querySelector('#btnPlmExportCsv')!); });
    expect(log().some(file => file.includes('export-bom-csv'))).toBe(true);
    expect(click).toHaveBeenCalledOnce();
    expect(files.join()).not.toMatch(/projects-view|plm-quality|plm-ecn-board|plm-cad-vault|plm-sap-boundary/);
  }
});
