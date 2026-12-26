import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { workbenchRegistry } from '../../workbench-shell/src/shared/browser-registry';
import CrmClient from '../src/client';
import { CRM_PAGES } from '../src/shared/shell-domain';

vi.mock('@nocobase/client', () => ({ Plugin: class {} }));
vi.mock('@crm/style', () => ({ default: '' }));
vi.mock('@soundworkbench/workbench-kit/chunk-loader', () => ({
  loadPluginChunk: vi.fn(async (chunkId: string) => {
    if (chunkId === 'deals') {
      const mod = await import('../src/client/DealsPage');
      return mod;
    }
    throw new Error(`Unexpected chunk: ${chunkId}`);
  }),
}));

it('mounts /crm/leads, /crm/accounts, and lazy-loaded /crm/deals and /crm/pool workbenches while keeping remaining pages as placeholders with blueprint links', async () => {
  const client = new CrmClient();
  const routes = new Map<string, React.ComponentType>();
  client.app = { router: { add: (_, { path, Component }) => { routes.set(path, Component); } } };
  await client.load();
  try {
    expect(CRM_PAGES).toHaveLength(6);
    expect(CRM_PAGES.map(page => page.path)).toContain('/crm/quotes');
    expect(routes.size).toBe(8);
    const AccountRoute = routes.get('/crm/accounts/:accountId')!;
    expect(renderToStaticMarkup(<AccountRoute />)).not.toContain('尚未开放');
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

    const DealsRoute = routes.get('/crm/deals')!;
    const dealsHtml = renderToStaticMarkup(<DealsRoute />);
    expect(dealsHtml).not.toContain('尚未开放');
    expect(dealsHtml).toContain('正在加载商机工作台');

    const PoolRoute = routes.get('/crm/pool')!;
    const poolHtml = renderToStaticMarkup(<PoolRoute />);
    expect(poolHtml).toContain('正在加载增量公海');
    expect(poolHtml).not.toContain('尚未开放');

    const TodayRoute = routes.get('/crm')!;
    const todayHtml = renderToStaticMarkup(<TodayRoute />);
    expect(todayHtml).toContain('正在加载今日聚焦');
    expect(todayHtml).not.toContain('尚未开放');
    const QuotesRoute = routes.get('/crm/quotes')!;
    const quotesHtml = renderToStaticMarkup(<QuotesRoute />);
    expect(quotesHtml).toContain('正在加载报价与渠道报备');
    expect(quotesHtml).not.toContain('尚未开放');
    const Redirect = routes.get('/crm/blueprint')!;
    expect(renderToStaticMarkup(<Redirect />)).toContain('href="/blueprint/crm"');
    expect(workbenchRegistry.getSnapshot().map(item => item.id)).toContain('crm');
    expect(workbenchRegistry.getSnapshot()[0]?.menus.map(menu => menu.path)).toContain('/crm/quotes');
  } finally {
    await client.afterDisable();
  }
  expect(workbenchRegistry.getSnapshot()).toHaveLength(0);
});
