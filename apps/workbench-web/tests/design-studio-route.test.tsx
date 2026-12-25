import React from 'react';
import { BrowserRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { WorkbenchAppShell } from '../src/App';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import { preloadView } from '../src/view-loaders';
import { STUDIO_IFRAME_NAME, STUDIO_IFRAME_SANDBOX } from '../src/views/DesignStudioFrame';

const STUDIO_ORIGIN = 'https://studio.example.test';
const STUDIO_EXCHANGE_URL = `${STUDIO_ORIGIN}/session/exchange`;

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
  menus: [
    { key: 'foundation', label: '基础控件', path: '/design?page=foundation' },
    { key: 'record', label: '记录详情', path: '/design?page=record' },
  ],
};

function makeSession(
  domains: WorkbenchDomain[],
  options?: {
    viewerKey?: string;
    roles?: string[];
    designStudio?: { enabled: boolean; origin: string | null };
  },
): ShellBootstrap {
  return {
    viewerKey: options?.viewerKey ?? 'design-member',
    roles: options?.roles ?? ['member'],
    designStudio: options?.designStudio,
    domains,
    defaultLandingPath: domains[0]?.basePath ?? '/hub',
    roleLandingPath: domains[0]?.basePath ?? '/hub',
    preferences: { favorites: [], defaultHome: null, theme: 'light' },
    pending: { count: 0, items: [] },
  };
}

interface RecordedTicketRequest {
  method: string;
  body: Record<string, unknown> | null;
}

function stubStudioFetch(options: {
  session: ShellBootstrap;
  ticketResponder?: (
    callIndex: number,
    req: RecordedTicketRequest,
  ) => Response | Promise<Response>;
}) {
  const { session, ticketResponder } = options;
  const ticketRequests: RecordedTicketRequest[] = [];

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('auth:check')) {
      return Response.json({ data: { id: session.viewerKey ?? 'design-member' } });
    }
    if (url.includes('workbenchShell:bootstrap')) {
      return Response.json({ data: session });
    }
    if (url.includes('workbenchShell:studioTicket')) {
      const method = (init?.method ?? 'GET').toUpperCase();
      const body =
        typeof init?.body === 'string' && init.body
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : null;
      const recorded: RecordedTicketRequest = { method, body };
      ticketRequests.push(recorded);
      if (ticketResponder) {
        return ticketResponder(ticketRequests.length, recorded);
      }
      return Response.json({
        ticket: `ticket-secret-${ticketRequests.length}`,
        exchangeUrl: STUDIO_EXCHANGE_URL,
        studioOrigin: STUDIO_ORIGIN,
        expiresIn: 60,
        artifactId: (body?.artifactId as string | null) ?? null,
      });
    }
    return Response.json({ data: { count: 0, items: [] } });
  });

  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, ticketRequests };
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
  await preloadView('design');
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

describe('DesignStudioFrame and /design?page=studio integration', () => {
  it('hides studio switcher and makes zero studioTicket calls when designStudio.enabled is false', async () => {
    const { ticketRequests } = stubStudioFetch({
      session: makeSession([hubDomain, designDomain], {
        designStudio: { enabled: false, origin: null },
      }),
    });

    const { findByRole, queryByRole, container } = renderShell('/design?page=studio');

    await findByRole('navigation', { name: /^(?:设计系统|设计组件)$/ });
    expect(container.querySelector('[data-sw-view="components"]')).toBeTruthy();
    expect(queryByRole('tab', { name: '活体设计工坊' })).toBeNull();
    expect(container.querySelector(`iframe[name="${STUDIO_IFRAME_NAME}"]`)).toBeNull();
    expect(ticketRequests).toHaveLength(0);
  });

  it('exchanges ticket via hidden POST form to sandboxed iframe without leaking ticket to URL or storage', async () => {
    const submittedPayloads: Array<{
      method: string;
      action: string;
      target: string;
      ticket: string | null;
      artifactId: string | null;
    }> = [];

    const submitSpy = vi
      .spyOn(HTMLFormElement.prototype, 'submit')
      .mockImplementation(function (this: HTMLFormElement) {
        const ticketInput = this.querySelector<HTMLInputElement>('input[name="ticket"]');
        const artifactInput = this.querySelector<HTMLInputElement>('input[name="artifactId"]');
        submittedPayloads.push({
          method: this.method.toUpperCase(),
          action: this.getAttribute('action') ?? '',
          target: this.getAttribute('target') ?? '',
          ticket: ticketInput?.value ?? null,
          artifactId: artifactInput?.value ?? null,
        });
      });

    const { ticketRequests } = stubStudioFetch({
      session: makeSession([hubDomain, designDomain], {
        designStudio: { enabled: true, origin: STUDIO_ORIGIN },
      }),
    });

    const { findByRole, container } = renderShell('/design?page=studio&artifact=hero-card');

    const studioTab = await findByRole('tab', { name: '活体设计工坊' });
    expect(studioTab.getAttribute('aria-selected')).toBe('true');

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledTimes(1);
    });

    expect(ticketRequests).toEqual([
      { method: 'POST', body: { artifactId: 'hero-card' } },
    ]);
    expect(submittedPayloads).toEqual([
      {
        method: 'POST',
        action: STUDIO_EXCHANGE_URL,
        target: STUDIO_IFRAME_NAME,
        ticket: 'ticket-secret-1',
        artifactId: 'hero-card',
      },
    ]);

    const iframe = container.querySelector<HTMLIFrameElement>(
      `iframe[name="${STUDIO_IFRAME_NAME}"]`,
    );
    expect(iframe).toBeTruthy();
    expect(iframe?.getAttribute('sandbox')).toBe(STUDIO_IFRAME_SANDBOX);
    expect(iframe?.getAttribute('sandbox')).not.toContain('allow-top-navigation');
    expect(iframe?.getAttribute('src') ?? '').not.toContain('ticket-secret-1');

    expect(window.location.href).not.toContain('ticket-secret-1');
    expect(JSON.stringify(window.localStorage)).not.toContain('ticket-secret-1');
    expect(JSON.stringify(window.sessionStorage)).not.toContain('ticket-secret-1');
  });

  it('rejects exchangeUrl whose origin does not strictly match bootstrap.designStudio.origin', async () => {
    const submitSpy = vi
      .spyOn(HTMLFormElement.prototype, 'submit')
      .mockImplementation(() => {});

    stubStudioFetch({
      session: makeSession([hubDomain, designDomain], {
        designStudio: { enabled: true, origin: STUDIO_ORIGIN },
      }),
      ticketResponder: () =>
        Response.json({
          ticket: 'evil-ticket',
          exchangeUrl: 'https://evil.example.test/session/exchange',
          studioOrigin: 'https://evil.example.test',
          expiresIn: 60,
          artifactId: null,
        }),
    });

    const { findByRole } = renderShell('/design?page=studio');

    const alert = await findByRole('alert');
    expect(alert.textContent).toContain('活体设计工坊暂不可用');
    expect(await findByRole('button', { name: '重新连接工坊' })).toBeTruthy();
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it('handles studio:session_expired only when both origin and source match, auto-retries once, then degrades with manual retry', async () => {
    const submitSpy = vi
      .spyOn(HTMLFormElement.prototype, 'submit')
      .mockImplementation(() => {});

    const { ticketRequests } = stubStudioFetch({
      session: makeSession([hubDomain, designDomain], {
        designStudio: { enabled: true, origin: STUDIO_ORIGIN },
      }),
    });

    const { findByRole, container, unmount } = renderShell('/design?page=studio');

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledTimes(1);
    });
    expect(ticketRequests).toHaveLength(1);

    const iframe = container.querySelector<HTMLIFrameElement>(
      `iframe[name="${STUDIO_IFRAME_NAME}"]`,
    )!;
    const frameWindow = iframe.contentWindow;
    expect(frameWindow).toBeTruthy();

    // 1. Mismatched origin with matching source -> ignored.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://evil.example.test',
        source: frameWindow,
        data: { type: 'studio:session_expired' },
      }),
    );

    // 2. Matching origin with mismatched source -> ignored.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: STUDIO_ORIGIN,
        source: window,
        data: { type: 'studio:session_expired' },
      }),
    );

    expect(ticketRequests).toHaveLength(1);
    expect(submitSpy).toHaveBeenCalledTimes(1);

    // 3. First valid studio:session_expired -> auto-retries once.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: STUDIO_ORIGIN,
        source: frameWindow,
        data: { type: 'studio:session_expired' },
      }),
    );

    await waitFor(() => {
      expect(ticketRequests).toHaveLength(2);
      expect(submitSpy).toHaveBeenCalledTimes(2);
    });

    // 4. Second valid studio:session_expired -> exceeds auto-retry cap, shows degraded UI.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: STUDIO_ORIGIN,
        source: frameWindow,
        data: { type: 'studio:session_expired' },
      }),
    );

    const retryButton = await findByRole('button', { name: '重新连接工坊' });
    expect(ticketRequests).toHaveLength(2);
    expect(submitSpy).toHaveBeenCalledTimes(2);

    // 5. Manual reconnect resets retry budget and requests a new ticket.
    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(ticketRequests).toHaveLength(3);
      expect(submitSpy).toHaveBeenCalledTimes(3);
    });

    // 6. Unmount cleans up message listener.
    unmount();
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: STUDIO_ORIGIN,
        source: frameWindow,
        data: { type: 'studio:session_expired' },
      }),
    );
    expect(ticketRequests).toHaveLength(3);
  });

  it('allows design_system_viewer with only design domain to open /design?page=studio and switch tabs', async () => {
    const submitSpy = vi
      .spyOn(HTMLFormElement.prototype, 'submit')
      .mockImplementation(() => {});

    const { ticketRequests } = stubStudioFetch({
      session: makeSession([designDomain], {
        viewerKey: 'design-viewer',
        roles: ['design_system_viewer'],
        designStudio: { enabled: true, origin: STUDIO_ORIGIN },
      }),
    });

    const { findByRole, container } = renderShell('/design?page=studio');

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledTimes(1);
    });
    expect(ticketRequests).toHaveLength(1);
    expect(container.querySelector('[data-sw-view="components"]')).toBeTruthy();
    expect(container.querySelector('[data-sw-view="design-studio"]')).toBeTruthy();
    expect(container.querySelector('[data-sw-view="platform"]')).toBeNull();

    const showcaseTab = await findByRole('tab', { name: '线上组件与样板' });
    fireEvent.click(showcaseTab);

    await findByRole('navigation', { name: /^(?:设计系统|设计组件)$/ });
    expect(window.location.pathname + window.location.search).toBe('/design');
    expect(container.querySelector('[data-sw-view="design-studio"]')).toBeNull();
  });
});
