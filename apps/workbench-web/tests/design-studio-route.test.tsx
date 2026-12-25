import React from 'react';
import { BrowserRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { WorkbenchAppShell } from '../src/App';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import { preloadView } from '../src/view-loaders';
import { DESIGN_STUDIO_FRAME_NAME, DESIGN_STUDIO_SANDBOX } from '../src/views/DesignStudioFrame';

const STUDIO_ORIGIN = 'https://studio.example.com';
const EVIL_ORIGIN = 'https://evil.example.com';
const OTHER_ORIGIN = 'https://other.example.org';

const hubDomain: WorkbenchDomain = {
  id: 'hub',
  shortName: '总览',
  displayTitle: '业务总览',
  group: 'strategy',
  basePath: '/hub',
  menus: [{ key: 'home', label: '首页', path: '/hub' }],
};

const designDomain: WorkbenchDomain = {
  id: 'design',
  shortName: '设计',
  displayTitle: '设计工作台',
  group: 'enabling',
  layoutMode: 'inset',
  basePath: '/design',
  legacyPaths: ['/platform/design-system', '/platform/components'],
  menus: [
    { key: 'foundation', label: '基础控件', path: '/design?page=foundation' },
    { key: 'record', label: '记录详情', path: '/design?page=record' },
  ],
};

function makeSession(designStudio?: { enabled: boolean; origin: string | null }): ShellBootstrap {
  return {
    viewerKey: 'design-member',
    roles: ['member'],
    domains: [hubDomain, designDomain],
    defaultLandingPath: '/hub',
    roleLandingPath: '/hub',
    preferences: { favorites: [], defaultHome: null, theme: 'light' },
    pending: { count: 0, items: [] },
    ...(designStudio ? { designStudio } : {}),
  };
}

interface TicketCallRecord {
  url: string;
  method: string;
  body: unknown;
}

function stubFetch(options: {
  session: ShellBootstrap;
  ticketHandler?: (callIndex: number, body: unknown) => Response | Promise<Response>;
}) {
  const ticketCalls: TicketCallRecord[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('auth:check')) {
      return Response.json({ data: { id: options.session.viewerKey ?? 'design-member' } });
    }
    if (url.includes('workbenchShell:bootstrap')) {
      return Response.json({ data: options.session });
    }
    if (url.includes('workbenchShell:studioTicket')) {
      const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      const idx = ticketCalls.length;
      ticketCalls.push({
        url,
        method: (init?.method ?? 'GET').toUpperCase(),
        body: parsedBody,
      });
      if (options.ticketHandler) {
        return options.ticketHandler(idx, parsedBody);
      }
      return Response.json({
        ticket: `test-ticket-${idx + 1}`,
        exchangeUrl: `${STUDIO_ORIGIN}/session/exchange`,
        studioOrigin: STUDIO_ORIGIN,
        expiresIn: 60,
        artifactId: parsedBody?.artifactId ?? null,
      });
    }
    return Response.json({ data: { count: 0, items: [] } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, ticketCalls };
}

function renderShell(entryPath: string) {
  const client = new APIClient({ onUnauthorized: vi.fn() });
  window.history.replaceState(null, '', entryPath);
  return render(
    <APIClientProvider client={client}>
      <CurrentUserProvider>
        <BrowserRouter>
          <WorkbenchAppShell />
        </BrowserRouter>
      </CurrentUserProvider>
    </APIClientProvider>,
  );
}

beforeAll(async () => {
  await Promise.all([preloadView('design'), preloadView('components')]);
});

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Design studio integration in DesignShowcaseRoute', () => {
  it.each([
    { label: 'designStudio omitted', designStudio: undefined },
    { label: 'designStudio disabled', designStudio: { enabled: false, origin: null } },
    { label: 'designStudio enabled with null origin', designStudio: { enabled: true, origin: null } },
  ])(
    'hides switcher, never calls studioTicket, and falls back /design?page=studio to showcase when $label',
    async ({ designStudio }) => {
      const { ticketCalls } = stubFetch({ session: makeSession(designStudio) });
      const { findByRole, container, queryByRole } = renderShell('/design?page=studio');

      const nav = await findByRole('navigation', { name: /^(?:设计系统|设计组件)$/ });
      expect(within(nav).getByRole('link', { name: '基础控件' })).toBeTruthy();
      expect(container.querySelector('[data-sw-design-switcher="true"]')).toBeNull();
      expect(queryByRole('tab', { name: '活体设计工坊' })).toBeNull();
      expect(container.querySelector(`iframe[name="${DESIGN_STUDIO_FRAME_NAME}"]`)).toBeNull();
      expect(ticketCalls).toHaveLength(0);
    },
  );

  it('shows lightweight switcher on /design and exchanges ticket via hidden POST form without leaking ticket', async () => {
    const submitSpy = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    const { ticketCalls } = stubFetch({
      session: makeSession({ enabled: true, origin: STUDIO_ORIGIN }),
    });

    const { findByRole, getByRole, container } = renderShell('/design');

    const showcaseNav = await findByRole('navigation', { name: /^(?:设计系统|设计组件)$/ });
    expect(within(showcaseNav).getByRole('link', { current: 'page' }).textContent).toBe('基础控件');

    const showcaseTab = getByRole('tab', { name: '线上组件与样板' });
    const studioTab = getByRole('tab', { name: '活体设计工坊' });
    expect(showcaseTab.getAttribute('aria-selected')).toBe('true');
    expect(studioTab.getAttribute('aria-selected')).toBe('false');
    expect(ticketCalls).toHaveLength(0);

    fireEvent.click(studioTab);

    await waitFor(() => {
      expect(window.location.pathname + window.location.search).toBe('/design?page=studio');
      expect(submitSpy).toHaveBeenCalledTimes(1);
    });

    expect(ticketCalls).toEqual([
      {
        url: '/api/workbenchShell:studioTicket',
        method: 'POST',
        body: { artifactId: null },
      },
    ]);

    const form = container.querySelector('form[data-sw-studio-form="true"]') as HTMLFormElement | null;
    expect(form).toBeTruthy();
    expect(form?.getAttribute('method')?.toUpperCase()).toBe('POST');
    expect(form?.getAttribute('action')).toBe(`${STUDIO_ORIGIN}/session/exchange`);
    expect(form?.getAttribute('target')).toBe(DESIGN_STUDIO_FRAME_NAME);

    const ticketInput = form?.querySelector('input[name="ticket"]') as HTMLInputElement | null;
    expect(ticketInput?.value).toBe('test-ticket-1');
    expect(form?.querySelector('input[name="artifactId"]')).toBeNull();

    const iframe = container.querySelector(
      `iframe[name="${DESIGN_STUDIO_FRAME_NAME}"]`,
    ) as HTMLIFrameElement | null;
    expect(iframe).toBeTruthy();
    expect(iframe?.getAttribute('sandbox')).toBe(DESIGN_STUDIO_SANDBOX);
    expect(iframe?.getAttribute('sandbox')).not.toContain('allow-top-navigation');
    expect(iframe?.getAttribute('src')).toBeNull();

    // Ticket must never leak into URL, localStorage, or sessionStorage.
    expect(window.location.href).not.toContain('test-ticket-1');
    expect(JSON.stringify(window.localStorage)).not.toContain('test-ticket-1');
    expect(JSON.stringify(window.sessionStorage)).not.toContain('test-ticket-1');

    // Switch back to showcase.
    fireEvent.click(getByRole('tab', { name: '线上组件与样板' }));
    await waitFor(() => {
      expect(window.location.pathname + window.location.search).toBe('/design');
      expect(container.querySelector(`iframe[name="${DESIGN_STUDIO_FRAME_NAME}"]`)).toBeNull();
    });
    expect(await findByRole('navigation', { name: /^(?:设计系统|设计组件)$/ })).toBeTruthy();
  });

  it('forwards artifact query param to studioTicket and hidden form', async () => {
    const submitSpy = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    const { ticketCalls } = stubFetch({
      session: makeSession({ enabled: true, origin: STUDIO_ORIGIN }),
    });

    const { container } = renderShell('/design?page=studio&artifact=hero-card');

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledTimes(1);
    });

    expect(ticketCalls[0]?.body).toEqual({ artifactId: 'hero-card' });
    const artifactInput = container.querySelector(
      'form[data-sw-studio-form="true"] input[name="artifactId"]',
    ) as HTMLInputElement | null;
    expect(artifactInput?.value).toBe('hero-card');
  });

  it.each([
    {
      label: 'mismatched exchangeUrl origin',
      payload: {
        ticket: 'test-ticket-bad',
        exchangeUrl: `${EVIL_ORIGIN}/session/exchange`,
        studioOrigin: STUDIO_ORIGIN,
      },
    },
    {
      label: 'mismatched studioOrigin',
      payload: {
        ticket: 'test-ticket-bad',
        exchangeUrl: `${STUDIO_ORIGIN}/session/exchange`,
        studioOrigin: OTHER_ORIGIN,
      },
    },
  ])(
    'rejects ticket exchange and shows retryable error when response has $label',
    async ({ payload }) => {
      const submitSpy = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
      stubFetch({
        session: makeSession({ enabled: true, origin: STUDIO_ORIGIN }),
        ticketHandler: () => Response.json(payload),
      });

      const { findByRole } = renderShell('/design?page=studio');

      const alert = await findByRole('alert');
      expect(alert.textContent).toContain('校验失败');
      expect(within(alert).getByRole('button', { name: '重新连接' })).toBeTruthy();
      expect(submitSpy).not.toHaveBeenCalled();
    },
  );

  it('verifies message origin & source strictly, auto-renews once on studio:session_expired, then shows degraded retry UI', async () => {
    const submitSpy = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    const { ticketCalls } = stubFetch({
      session: makeSession({ enabled: true, origin: STUDIO_ORIGIN }),
    });

    const { container, findByRole, getByRole } = renderShell('/design?page=studio');

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledTimes(1);
    });

    const iframe = container.querySelector(
      `iframe[name="${DESIGN_STUDIO_FRAME_NAME}"]`,
    ) as HTMLIFrameElement;
    expect(iframe).toBeTruthy();

    // 1. Wrong origin must be ignored even if source matches.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: EVIL_ORIGIN,
        source: iframe.contentWindow,
        data: { type: 'studio:session_expired' },
      }),
    );
    // 2. Right origin but wrong source must be ignored.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: STUDIO_ORIGIN,
        source: window,
        data: { type: 'studio:session_expired' },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ticketCalls).toHaveLength(1);
    expect(submitSpy).toHaveBeenCalledTimes(1);

    // 3. First valid expiry triggers automatic re-exchange (max 1 auto-retry).
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: STUDIO_ORIGIN,
        source: iframe.contentWindow,
        data: { type: 'studio:session_expired' },
      }),
    );
    await waitFor(() => {
      expect(ticketCalls).toHaveLength(2);
      expect(submitSpy).toHaveBeenCalledTimes(2);
    });

    // 4. Second valid expiry does NOT auto-retry; shows degraded notice & manual retry button.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: STUDIO_ORIGIN,
        source: iframe.contentWindow,
        data: { type: 'studio:session_expired' },
      }),
    );
    const alert = await findByRole('alert');
    expect(alert.textContent).toContain('会话已过期');
    expect(ticketCalls).toHaveLength(2);
    expect(submitSpy).toHaveBeenCalledTimes(2);

    // 5. Clicking manual retry requests a new ticket and submits again.
    fireEvent.click(getByRole('button', { name: '重新连接' }));
    await waitFor(() => {
      expect(ticketCalls).toHaveLength(3);
      expect(submitSpy).toHaveBeenCalledTimes(3);
    });
  });

  it('shows degraded error state with manual retry when auto re-exchange fails', async () => {
    const submitSpy = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    const { ticketCalls } = stubFetch({
      session: makeSession({ enabled: true, origin: STUDIO_ORIGIN }),
      ticketHandler: (idx) => {
        if (idx === 1) {
          return new Response(JSON.stringify({ errors: [{ message: 'Unavailable' }] }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          });
        }
        return Response.json({
          ticket: `test-ticket-${idx + 1}`,
          exchangeUrl: `${STUDIO_ORIGIN}/session/exchange`,
          studioOrigin: STUDIO_ORIGIN,
        });
      },
    });

    const { container, findByRole } = renderShell('/design?page=studio');

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledTimes(1);
    });

    const iframe = container.querySelector(
      `iframe[name="${DESIGN_STUDIO_FRAME_NAME}"]`,
    ) as HTMLIFrameElement;

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: STUDIO_ORIGIN,
        source: iframe.contentWindow,
        data: { type: 'studio:session_expired' },
      }),
    );

    const alert = await findByRole('alert');
    expect(alert.textContent).toContain('自动续期失败');
    expect(within(alert).getByRole('button', { name: '重新连接' })).toBeTruthy();
    expect(ticketCalls).toHaveLength(2);
    expect(submitSpy).toHaveBeenCalledTimes(1);
  });
});
