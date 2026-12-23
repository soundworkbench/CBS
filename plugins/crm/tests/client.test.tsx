import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { workbenchRegistry } from '../../workbench-shell/src/shared/browser-registry';
import CrmClient from '../src/client';

vi.mock('@nocobase/client', () => ({ Plugin: class {} }));
vi.mock('@crm/style', () => ({ default: '' }));

it('mounts /crm/leads and /crm/accounts workbenches and keeps the remaining three pages as placeholders with blueprint links', async () => {
  const client = new CrmClient();
  const routes = new Map<string, React.ComponentType>();
  client.app = { router: { add: (_, { path, Component }) => { routes.set(path, Component); } } };
  await client.load();
  try {
    expect(routes.size).toBe(6);
    const LeadsRoute = routes.get('/crm/leads')!;
    const leadsHtml = renderToStaticMarkup(<LeadsRoute />);
    expect(leadsHtml).toMatch(/<button[^>]*>系统蓝图<\/button>/);
    expect(leadsHtml).toContain('线索');
    expect(leadsHtml).not.toContain('尚未开放');

    const AccountsRoute = routes.get('/crm/accounts')!;
    const accountsHtml = renderToStaticMarkup(<AccountsRoute />);
    expect(accountsHtml).toMatch(/<button[^>]*>系统蓝图<\/button>/);
    expect(accountsHtml).toContain('客户');
    expect(accountsHtml).not.toContain('尚未开放');

    for (const path of ['/crm', '/crm/deals', '/crm/pool']) {
      const Page = routes.get(path)!;
      const html = renderToStaticMarkup(<Page />);
      expect(html).toMatch(/<button[^>]*>系统蓝图<\/button>/);
      expect(html).toContain('尚未开放');
    }
    const Redirect = routes.get('/crm/blueprint')!;
    expect(renderToStaticMarkup(<Redirect />)).toContain('href="/blueprint/crm"');
    expect(workbenchRegistry.getSnapshot().map(item => item.id)).toContain('crm');
  } finally {
    await client.afterDisable();
  }
  expect(workbenchRegistry.getSnapshot()).toHaveLength(0);
});
