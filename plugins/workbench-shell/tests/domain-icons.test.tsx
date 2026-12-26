// @vitest-environment jsdom
import React from 'react';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { el } from './dom';
import {
  DOMAIN_ICON_IDS,
  DomainIcon,
  hasDomainIcon,
  resolveDomainIconId,
  type DomainIconId,
} from '../src/client/domain-icons';
import { sanitizeBrandLogoUrl, WorkbenchShell, type WorkbenchShellProps } from '../src/client/WorkbenchShell';
import type { ShellBootstrap, ShellPreferences } from '../src/shared/registration';

const expectedShapeCounts: Record<DomainIconId, { rect: number; circle: number; path: number }> = {
  master: { rect: 5, circle: 0, path: 0 },
  hub: { rect: 4, circle: 0, path: 1 },
  insights: { rect: 0, circle: 1, path: 3 },
  planning: { rect: 3, circle: 1, path: 0 },
  rd: { rect: 5, circle: 0, path: 0 },
  design: { rect: 3, circle: 1, path: 1 },
  platform: { rect: 5, circle: 4, path: 0 },
  isc: { rect: 5, circle: 0, path: 0 },
  m2c: { rect: 4, circle: 0, path: 0 },
  itr: { rect: 2, circle: 0, path: 1 },
  qms: { rect: 0, circle: 0, path: 2 },
  crm: { rect: 4, circle: 0, path: 0 },
};

describe('Route C domain icons', () => {
  it.each(DOMAIN_ICON_IDS)('renders %s with strict 32x32 viewBox, fill="none", and currentColor shapes', (id) => {
    const { container } = render(<DomainIcon domain={id} size={24} />);
    const svg = container.querySelector('svg');
    expect(svg).toBeTruthy();
    expect(svg!.getAttribute('viewBox')).toBe('0 0 32 32');
    expect(svg!.getAttribute('fill')).toBe('none');
    expect(svg!.getAttribute('width')).toBe('24');
    expect(svg!.getAttribute('height')).toBe('24');
    expect(svg!.getAttribute('aria-hidden')).toBe('true');
    expect(svg!.getAttribute('data-sw-domain-icon')).toBe(id);

    const rects = svg!.querySelectorAll('rect');
    const circles = svg!.querySelectorAll('circle');
    const paths = svg!.querySelectorAll('path');
    expect({ rect: rects.length, circle: circles.length, path: paths.length }).toEqual(expectedShapeCounts[id]);

    for (const shape of [...rects, ...circles, ...paths]) {
      const fill = shape.getAttribute('fill');
      const stroke = shape.getAttribute('stroke');
      expect(fill || stroke).toBeTruthy();
      if (fill) expect(fill).toBe('currentColor');
      if (stroke) expect(stroke).toBe('currentColor');
    }
  });

  it('falls back to master when domain is omitted or unknown', () => {
    expect(hasDomainIcon('rd')).toBe(true);
    expect(hasDomainIcon('design')).toBe(true);
    expect(resolveDomainIconId('design')).toBe('design');
    expect(hasDomainIcon('itr')).toBe(true);
    expect(hasDomainIcon('qms')).toBe(true);
    expect(resolveDomainIconId('qms')).toBe('qms');
    expect(hasDomainIcon('crm')).toBe(true);
    expect(resolveDomainIconId('crm')).toBe('crm');
    expect(hasDomainIcon('ifs')).toBe(false);
    expect(hasDomainIcon(undefined)).toBe(false);
    expect(resolveDomainIconId(undefined)).toBe('master');
    expect(resolveDomainIconId('custom-domain')).toBe('master');

    const { container: qms } = render(<DomainIcon domain="qms" />);
    expect(qms.querySelector('svg')?.getAttribute('data-sw-domain-icon')).toBe('qms');
    expect(qms.querySelectorAll('path')).toHaveLength(2);

    const { container: crm } = render(<DomainIcon domain="crm" />);
    expect(crm.querySelector('svg')?.getAttribute('data-sw-domain-icon')).toBe('crm');
    expect(crm.querySelectorAll('rect')).toHaveLength(4);

    const { container: missing } = render(<DomainIcon />);
    expect(missing.querySelector('svg')?.getAttribute('data-sw-domain-icon')).toBe('master');
    expect(missing.querySelectorAll('rect')).toHaveLength(5);

    const { container: unknown } = render(<DomainIcon domain="my" />);
    expect(unknown.querySelector('svg')?.getAttribute('data-sw-domain-icon')).toBe('master');
    expect(unknown.querySelectorAll('rect')).toHaveLength(5);
  });
});

describe('WorkbenchShell domain icon integration', () => {
  const fullSession: ShellBootstrap = {
    roles: ['admin'],
    domains: [
      { id: 'hub', shortName: 'Hub', displayTitle: 'Operations Hub', layoutMode: 'inset', group: 'core-process', basePath: '/hub', menus: [] },
      { id: 'insights', shortName: 'Insights', displayTitle: 'Market Insights', layoutMode: 'inset', group: 'strategy', basePath: '/insights', menus: [] },
      { id: 'planning', shortName: 'Planning', displayTitle: 'Product Planning', layoutMode: 'inset', group: 'strategy', basePath: '/planning', menus: [] },
      { id: 'rd', shortName: 'R&D', displayTitle: 'Research Workbench', layoutMode: 'inset', group: 'core-process', basePath: '/rd', menus: [] },
      { id: 'isc', shortName: 'Supply', displayTitle: 'Supply Chain', layoutMode: 'inset', group: 'core-process', basePath: '/isc', menus: [] },
      { id: 'm2c', shortName: 'Marketing', displayTitle: 'Go To Market', layoutMode: 'inset', group: 'core-process', basePath: '/m2c', menus: [] },
      { id: 'itr', shortName: 'Quality', displayTitle: 'Issue Tracking', layoutMode: 'inset', group: 'core-process', basePath: '/itr', menus: [] },
      { id: 'ifs', shortName: 'Finance', displayTitle: 'Finance Workbench', layoutMode: 'inset', group: 'core-process', basePath: '/ifs', menus: [] },
      { id: 'custom', shortName: 'Custom', displayTitle: 'Custom Workbench', layoutMode: 'inset', group: 'core-process', basePath: '/custom', menus: [] },
      { id: 'design', shortName: 'Design', displayTitle: 'Design Workbench', layoutMode: 'inset', group: 'enabling', basePath: '/design', menus: [] },
      { id: 'platform', shortName: 'Platform', displayTitle: 'Platform Center', layoutMode: 'inset', group: 'enabling', basePath: '/platform', menus: [] },
    ],
    defaultLandingPath: '/rd',
    preferences: { defaultHome: null, favorites: ['/rd'], theme: 'light' },
    pending: { count: 0, items: [] },
  };

  function mountShell(location: string, extraProps?: Partial<WorkbenchShellProps>) {
    window.history.replaceState({}, '', location);
    const api = {
      search: vi.fn(),
      signOut: vi.fn(),
      save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...fullSession.preferences, ...changes })),
    };
    const renderAt = (path: string, overrides?: Partial<WorkbenchShellProps>) => (
      <WorkbenchShell session={fullSession} api={api} location={path} {...extraProps} {...overrides}>
        <article>Body</article>
      </WorkbenchShell>
    );
    const view = render(renderAt(location));
    return {
      view,
      user: userEvent.setup(),
      go: (path: string, overrides?: Partial<WorkbenchShellProps>) => {
        window.history.replaceState({}, '', path);
        view.rerender(renderAt(path, overrides));
      },
    };
  }

  it('keeps sw-team-mark fixed to master across domain switches while keeping per-domain icons in TeamSwitcherMenu', async () => {
    const { user, go } = mountShell('/rd');

    const assertFixedMasterMark = () => {
      const mark = el('.sw-team-mark');
      expect(mark.tagName.toLowerCase()).toBe('svg');
      expect(mark.classList.contains('text-sidebar-primary')).toBe(true);
      expect(mark.getAttribute('width')).toBe('28');
      expect(mark.getAttribute('height')).toBe('28');
      expect(mark.getAttribute('viewBox')).toBe('0 0 28 28');
      expect(mark.getAttribute('data-sw-domain')).toBe('master');
      expect(mark.getAttribute('data-sw-icon')).toBe('master');
      const bgRect = mark.querySelector(':scope > rect');
      expect(bgRect?.getAttribute('width')).toBe('28');
      expect(bgRect?.getAttribute('height')).toBe('28');
      expect(bgRect?.getAttribute('rx')).toBe('7');
      expect(bgRect?.getAttribute('fill')).toBe('currentColor');
      const markSvg = mark.querySelector('svg');
      expect(markSvg?.getAttribute('x')).toBe('4');
      expect(markSvg?.getAttribute('y')).toBe('4');
      expect(markSvg?.getAttribute('width')).toBe('20');
      expect(markSvg?.getAttribute('height')).toBe('20');
      expect(markSvg?.getAttribute('data-sw-domain-icon')).toBe('master');
      expect(markSvg?.getAttribute('viewBox')).toBe('0 0 32 32');
      expect(markSvg?.getAttribute('fill')).toBe('none');
      expect((markSvg as SVGSVGElement | null)?.style.color).toBe('var(--sw-domain-solid-fg, var(--sidebar-primary-foreground))');
    };

    assertFixedMasterMark();

    await user.click(el('.sw-team-switcher'));

    for (const id of ['hub', 'insights', 'planning', 'rd', 'isc', 'm2c', 'itr', 'design', 'platform'] as const) {
      const link = el(`#sw-workbench-switcher .sw-domain-link[href="/${id}"]`);
      const iconBox = link.querySelector('.sw-domain-icon');
      const svg = iconBox?.querySelector('svg');
      expect(iconBox?.getAttribute('data-sw-domain')).toBe(id);
      expect(svg?.getAttribute('data-sw-domain-icon')).toBe(id);
      expect(svg?.getAttribute('viewBox')).toBe('0 0 32 32');
      if (id === 'rd') {
        expect(link.getAttribute('data-active')).toBe('true');
        expect(link.getAttribute('aria-current')).toBe('page');
        expect(iconBox?.getAttribute('data-active')).toBe('true');
      } else {
        expect(link.getAttribute('data-active')).toBeNull();
        expect(link.getAttribute('aria-current')).toBeNull();
        expect(iconBox?.getAttribute('data-active')).toBe('false');
      }
    }

    const ifsIcon = el('#sw-workbench-switcher .sw-domain-link[href="/ifs"] .sw-domain-icon');
    expect(ifsIcon.getAttribute('data-active')).toBe('false');
    expect(ifsIcon.querySelector('svg')?.classList.contains('lucide-calculator')).toBe(true);

    const customIcon = el('#sw-workbench-switcher .sw-domain-link[href="/custom"] .sw-domain-icon');
    expect(customIcon.getAttribute('data-active')).toBe('false');
    expect(customIcon.querySelector('svg')?.getAttribute('data-sw-domain-icon')).toBe('master');

    for (const nextPath of ['/hub', '/planning', '/ifs', '/platform']) {
      go(nextPath);
      assertFixedMasterMark();
    }
  });

  it('renders crisp brandLogoUrl image when valid same-origin path and rejects unsafe URLs with master fallback', () => {
    expect(sanitizeBrandLogoUrl('/favicon.svg')).toBe('/favicon.svg');
    expect(sanitizeBrandLogoUrl(' /assets/brand-mark.png?v=2 ')).toBe('/assets/brand-mark.png?v=2');
    for (const unsafe of [
      '',
      '   ',
      'favicon.svg',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'https://evil.example/logo.svg',
      'http://evil.example/logo.svg',
      '//evil.example/logo.svg',
      '/\\evil.example/logo.svg',
      'data:image/svg+xml,<svg/>',
      '/logo.svg\n',
      '/bad path.svg',
    ]) {
      expect(sanitizeBrandLogoUrl(unsafe)).toBeUndefined();
    }

    const { go } = mountShell('/rd', { brandLogoUrl: '/favicon.svg' });
    const img = el('.sw-team-mark') as HTMLImageElement;
    expect(img.tagName.toLowerCase()).toBe('img');
    expect(img.getAttribute('src')).toBe('/favicon.svg');
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('width')).toBe('28');
    expect(img.getAttribute('height')).toBe('28');

    go('/hub', { brandLogoUrl: '/favicon.svg' });
    expect(el('.sw-team-mark').tagName.toLowerCase()).toBe('img');
    expect(el('.sw-team-mark').getAttribute('src')).toBe('/favicon.svg');

    for (const unsafe of ['javascript:alert(1)', 'https://evil.example/logo.svg', '//evil.example/logo.svg']) {
      go('/rd', { brandLogoUrl: unsafe });
      const fallback = el('.sw-team-mark');
      expect(fallback.tagName.toLowerCase()).toBe('svg');
      expect(fallback.querySelector('svg')?.getAttribute('data-sw-domain-icon')).toBe('master');
    }
  });

  it('applies brandShortName and brandName to switcher title, dropdown label, document title and search trigger', async () => {
    const { user, go } = mountShell('/rd', {
      brandName: 'Acme Workspace',
      brandShortName: 'ACME',
      locale: 'zh-CN',
    });

    const trigger = el('.sw-team-switcher');
    expect(trigger.classList.contains('text-[13px]')).toBe(true);
    expect(trigger.classList.contains('leading-[18px]')).toBe(true);
    expect(trigger.classList.contains('text-sm')).toBe(false);
    expect(el('.sw-team-title').classList.contains('text-[13px]')).toBe(true);
    expect(el('.sw-team-title').classList.contains('leading-[18px]')).toBe(true);
    expect(el('.sw-team-title').classList.contains('text-sm')).toBe(false);
    expect(trigger.getAttribute('aria-label')).toBe('ACME · Research Workbench');
    expect(trigger.getAttribute('title')).toBe('ACME · Research Workbench');
    expect(trigger.textContent).toContain('ACME');
    expect(trigger.textContent).toContain('Research Workbench');
    expect(el('.sw-team-title').querySelector('.sw-team-sep')).toBeNull();
    expect(el('.sw-team-brand').textContent).toBe('ACME');
    expect(el('.sw-team-current').textContent).toBe('Research Workbench');
    expect(el('.sw-team-current').classList.contains('truncate')).toBe(true);
    expect(el('.sw-team-title').textContent).not.toContain('·');
    expect(el('.sw-search-trigger').getAttribute('aria-label')).toBe('搜索 ACME');
    expect(el('.sw-search-trigger').textContent).toContain('搜索 ACME');
    expect(document.title).toBe('产品工作台 · ACME');

    await user.click(trigger);
    expect(el('#sw-workbench-switcher [data-slot="dropdown-menu-label"]').textContent).toBe('Acme Workspace');
    const domainLinks = Array.from(document.querySelectorAll('#sw-workbench-switcher .sw-domain-link'));
    expect(domainLinks.length).toBeGreaterThan(0);
    for (const link of domainLinks) {
      expect(link.classList.contains('text-[13px]')).toBe(true);
      expect(link.classList.contains('leading-[18px]')).toBe(true);
      expect(link.classList.contains('text-sm')).toBe(false);
    }
    await user.keyboard('{Escape}');

    go('/rd', { brandName: 'Acme Workspace', brandShortName: 'ACME', locale: 'en-US' });
    expect(el('.sw-search-trigger').getAttribute('aria-label')).toBe('Search ACME');
    expect(el('.sw-search-trigger').textContent).toContain('Search ACME');
    expect(document.title).toBe('Research Workbench · ACME');

    go('/rd', { brandName: undefined, brandShortName: undefined, locale: 'zh-CN' });
    expect(el('.sw-team-title').textContent).toBe('Research Workbench');
    expect(el('.sw-team-title').querySelector('.sw-team-brand')).toBeNull();
    expect(el('.sw-team-title').querySelector('.sw-team-current')).toBeNull();
    expect(el('.sw-search-trigger').getAttribute('aria-label')).toBe('全局搜索');
    await user.click(el('.sw-team-switcher'));
    expect(el('#sw-workbench-switcher [data-slot="dropdown-menu-label"]').textContent).toBe('切换工作台');
  });

  it('uses dark solid foreground token with white fallback for sw-team-mark glyph in dark mode', () => {
    const darkSession: ShellBootstrap = {
      ...fullSession,
      preferences: { ...fullSession.preferences, theme: 'dark' },
    };
    const api = {
      search: vi.fn(),
      signOut: vi.fn(),
      save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...darkSession.preferences, ...changes })),
    };
    render(
      <WorkbenchShell session={darkSession} api={api} location="/rd">
        <article>Body</article>
      </WorkbenchShell>,
    );
    const markSvg = el('.sw-team-mark').querySelector('svg') as SVGSVGElement | null;
    expect(markSvg?.style.color).toBe('var(--sw-domain-dark-solid-fg, white)');
  });
});
