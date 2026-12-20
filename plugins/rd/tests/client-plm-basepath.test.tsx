// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RD_SHELL_DOMAIN, registerRdNavigation, type RdShellRegistry } from '../src/shared/shell-domain';
import {
  legacyRdTarget,
  readInitialRoute,
  resolvePlmLegacyRedirect,
} from '../src/client/components/workbenchRoutes';
import { RdWorkbenchApp } from '../src/client/components/RdWorkbenchApp';

describe('PLM basePath switchover & legacy /rd, /rd-workbench compatibility', () => {
  afterEach(() => {
    cleanup();
    delete (window as Window & { __SW_WORKBENCH_SHELL__?: RdShellRegistry }).__SW_WORKBENCH_SHELL__;
    window.history.replaceState(null, '', '/');
  });

  it('registers domain with id "rd", basePath "/plm", legacyPaths ["/rd", "/rd-workbench"], and /plm/* menu paths', () => {
    const register = vi.fn<RdShellRegistry['register']>(() => () => {});
    const registry: RdShellRegistry = {
      register,
      getSnapshot: () => [],
    };
    registerRdNavigation(registry);
    expect(register).toHaveBeenCalledOnce();
    const registration = register.mock.calls[0]![0];
    expect(registration.id).toBe('rd');
    expect(registration.basePath).toBe('/plm');
    expect(registration.legacyPaths).toEqual(['/rd', '/rd-workbench']);
    expect(RD_SHELL_DOMAIN.id).toBe('rd');
    expect(RD_SHELL_DOMAIN.basePath).toBe('/plm');
    expect(RD_SHELL_DOMAIN.legacyPaths).toContain('/rd');
    expect(RD_SHELL_DOMAIN.legacyPaths).toContain('/rd-workbench');
    for (const group of RD_SHELL_DOMAIN.menus) {
      expect(group.path.startsWith('/plm/')).toBe(true);
      for (const child of group.children) {
        expect(child.path.startsWith('/plm/')).toBe(true);
      }
    }
    for (const setting of RD_SHELL_DOMAIN.settings) {
      expect(setting.path.startsWith('/plm/')).toBe(true);
    }
  });

  it.each([
    ['/rd', '', '', '/plm'],
    ['/rd/', '', '', '/plm'],
    ['/rd/eng/vault', '?tab=library', '', '/plm/eng/vault?tab=library'],
    ['/rd/eng/vault', '?tab=library', '#sec-1', '/plm/eng/vault?tab=library#sec-1'],
    ['/rd/biz/products/42', '?tab=bom', '#top', '/plm/biz/products/42?tab=bom#top'],
    ['/rd-workbench', '', '', '/plm'],
    ['/rd-workbench/', '', '', '/plm'],
    ['/rd-workbench/ipd/projects', '?stage=TR3', '#list', '/plm/ipd/projects?stage=TR3#list'],
    ['/rd-workbench/eng/vault', '?tab=library', '', '/plm/eng/vault?tab=library'],
  ])('maps legacy %s%s%s losslessly to %s', (pathname, search, hash, expected) => {
    expect(resolvePlmLegacyRedirect(pathname, search, hash)).toBe(expected);
    expect(legacyRdTarget(pathname, search, hash)).toBe(expected);
  });

  it('supports combined path+query argument in resolvePlmLegacyRedirect and avoids redirect loops on /plm/*', () => {
    expect(resolvePlmLegacyRedirect('/rd/eng/vault?tab=library')).toBe('/plm/eng/vault?tab=library');
    expect(resolvePlmLegacyRedirect('/plm')).toBeUndefined();
    expect(resolvePlmLegacyRedirect('/plm/biz/overview')).toBeUndefined();
    expect(resolvePlmLegacyRedirect('/plm/eng/vault?tab=library')).toBeUndefined();
    expect(legacyRdTarget('/plm')).toBeUndefined();
    expect(legacyRdTarget('/plm/biz/overview')).toBeUndefined();
    expect(legacyRdTarget('/plm/eng/vault', '?tab=library')).toBeUndefined();
    expect(legacyRdTarget('/plm/ipd/projects')).toBeUndefined();
  });

  it('parses /plm/* routes identically to legacy /rd/* routes in readInitialRoute', () => {
    expect(readInitialRoute(undefined, { pathname: '/plm/biz/overview', hash: '' }).nav).toBe('biz-overview');
    expect(readInitialRoute(undefined, { pathname: '/plm/biz/products/EL-1', hash: '' })).toMatchObject({
      nav: 'biz-products',
      productDetailId: 'EL-1',
    });
    expect(readInitialRoute(undefined, { pathname: '/plm/ipd/tasks', search: '?q=abc', hash: '' })).toMatchObject({
      nav: 'tasks',
      queryParams: { q: 'abc' },
    });
    expect(readInitialRoute(undefined, { pathname: '/plm/plm/parts', hash: '' })).toMatchObject({
      nav: 'plm',
      plmTab: 'parts',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd/ipd/tasks', search: '?q=abc', hash: '' })).toMatchObject({
      nav: 'tasks',
      queryParams: { q: 'abc' },
    });
  });

  it('smoothly redirects /rd/eng/vault?tab=library to /plm/eng/vault?tab=library on mount and renders /plm/* without redirect loops', async () => {
    window.history.replaceState(null, '', '/rd/eng/vault?tab=library');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');

    const { unmount } = render(<RdWorkbenchApp />);

    await waitFor(() => {
      expect(window.location.pathname).toBe('/plm/eng/vault');
      expect(window.location.search).toBe('?tab=library');
    });
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    unmount();

    replaceSpy.mockClear();
    window.history.replaceState(null, '', '/plm/biz/overview');
    replaceSpy.mockClear();

    render(<RdWorkbenchApp />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/plm/biz/overview');
    });
    expect(replaceSpy).not.toHaveBeenCalled();
    expect(document.querySelector('.sw-workbench-root, .rd-workbench-shell, main, [role="main"]') ?? document.body.firstElementChild).not.toBeNull();
    replaceSpy.mockRestore();
  });

  it('respects host shell basePath "/rd" on /rd and /rd/plm without redirecting to /plm, while redirecting /rd-workbench to /rd', async () => {
    const controller = new AbortController();
    const viewerSnapshot = {
      viewerKey: 'u-rd-shell',
      roles: ['root'],
      permissions: ['/rd', '/rd/plm'],
      bootstrap: {
        viewerKey: 'u-rd-shell',
        domains: [{ id: 'rd', basePath: '/rd' }],
      },
      signal: controller.signal,
      isCurrent: () => true,
    };
    const domainSnapshot = [{ id: 'rd', basePath: '/rd' }];
    (window as Window & { __SW_WORKBENCH_SHELL__?: RdShellRegistry }).__SW_WORKBENCH_SHELL__ = {
      viewerV1: {
        getSnapshot: () => viewerSnapshot,
        subscribe: () => () => {},
      },
      register: () => () => {},
      getSnapshot: () => domainSnapshot,
    };

    window.history.replaceState(null, '', '/rd');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');

    const { unmount } = render(<RdWorkbenchApp />);
    await waitFor(() => {
      expect(document.querySelector('.sw-workbench-root, .rd-workbench-shell, main, [role="main"]') ?? document.body.firstElementChild).not.toBeNull();
    });
    expect(window.location.pathname).toBe('/rd');
    expect(replaceSpy).not.toHaveBeenCalled();
    unmount();

    replaceSpy.mockClear();
    window.history.replaceState(null, '', '/rd-workbench/ipd/projects?stage=TR3');
    replaceSpy.mockClear();

    render(<RdWorkbenchApp />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/rd/ipd/projects');
      expect(window.location.search).toBe('?stage=TR3');
    });
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    replaceSpy.mockRestore();
  });

  it('redirects /rd and /rd-workbench losslessly to /plm when host shell declares basePath "/plm"', async () => {
    const controller = new AbortController();
    const viewerSnapshot = {
      viewerKey: 'u-plm-shell',
      roles: ['root'],
      permissions: ['/plm'],
      bootstrap: {
        viewerKey: 'u-plm-shell',
        domains: [{ id: 'rd', basePath: '/plm' }],
      },
      signal: controller.signal,
      isCurrent: () => true,
    };
    const domainSnapshot = [{ id: 'rd', basePath: '/plm' }];
    (window as Window & { __SW_WORKBENCH_SHELL__?: RdShellRegistry }).__SW_WORKBENCH_SHELL__ = {
      viewerV1: {
        getSnapshot: () => viewerSnapshot,
        subscribe: () => () => {},
      },
      register: () => () => {},
      getSnapshot: () => domainSnapshot,
    };

    window.history.replaceState(null, '', '/rd/eng/vault?tab=library');
    const { unmount } = render(<RdWorkbenchApp />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/plm/eng/vault');
      expect(window.location.search).toBe('?tab=library');
    });
    unmount();

    window.history.replaceState(null, '', '/rd-workbench/ipd/projects?stage=TR3#list');
    render(<RdWorkbenchApp />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/plm/ipd/projects');
      expect(window.location.search).toBe('?stage=TR3');
      expect(window.location.hash).toBe('#list');
    });
  });
});
