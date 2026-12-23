// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LEAD_GRADES, LEAD_STAGES, STAGE_TRANSITIONS } from '../src/shared/lead-domain';
import type { CrmRole } from '../src/shared/roles';
import type { LeadRecord } from '../src/client/api';
import { LeadsPage } from '../src/client/LeadsPage';

type Body = Record<string, unknown>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const makeLead = (id: string, change: Partial<LeadRecord> = {}): LeadRecord => ({
  id, leadCode: 'LD-' + id, company: '示例公司' + id, contactName: null, phone: null, source: '展会', proxyPurchase: false,
  designatedBrand: null, terminalCompany: null, region: 'east', productLine: 'alpha', department: 'sales', team: 'A',
  ownerId: '4', leaderId: '3', createdBy: '4', status: 'assigned', intent: null, nextFollowAt: null, needsConfirmation: [],
  registryStatus: 'unverified', score: 40, grade: 'B', factors: [], dealId: null, version: 3,
  statusChangedAt: '2026-12-20T08:00:00.000Z', createdAt: '2026-12-20T08:00:00.000Z', updatedAt: '2026-12-20T08:00:00.000Z', ...change,
});

let writes: { action: string; body: Body }[];

function open(roles: CrmRole[], leads: LeadRecord[], respond: (action: string, body: Body) => Response | undefined = () => undefined) {
  writes = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const action = url.match(/crmWorkbench:(\w+)/)?.[1] ?? '';
    if (action === 'leadMetadata') {
      return json({
        productLines: ['alpha'], region: 'east', roles, views: ['personal'], stages: LEAD_STAGES, transitions: STAGE_TRANSITIONS,
        grades: LEAD_GRADES, capabilities: { registryVerify: false, convertToDeal: false, dedupSources: ['leads'] },
      });
    }
    if (action === 'access') return json({ roles, productLines: ['alpha'], readOnly: false });
    if (action === 'leadList') return json({ view: 'personal', page: 1, pageSize: 50, total: leads.length, emptyReason: null, items: leads });
    if (action === 'leadGet') {
      const id = new URL(url, 'http://localhost').searchParams.get('leadId');
      return json({ lead: leads.find(lead => lead.id === id), events: [] });
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as Body;
    writes.push({ action, body });
    const lead = leads.find(item => item.id === body.leadId);
    return respond(action, body) ?? json({ replayed: false, lead: { ...lead, status: body.toStatus, version: 4 } });
  }));
  render(<LeadsPage onOpenBlueprint={vi.fn()} />);
}

async function openMenu(name: string) {
  const trigger = await screen.findByRole('button', { name });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return screen.findByRole('menu');
}
const labels = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map(item => item.textContent);

async function choose(name: string) {
  fireEvent.keyDown(await screen.findByRole('combobox', { name: '处置原因' }), { key: 'ArrowDown' });
  fireEvent.click(await screen.findByRole('option', { name }));
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= vi.fn();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
});

it('keeps dispositions out of the rows and asks for a reason in the drawer menu', async () => {
  open(['crm_sales'], [makeLead('11')]);
  const table = await screen.findByRole('table', { name: '销售线索列表' });
  await within(table).findByText('示例公司11');
  expect(within(table).queryByRole('button', { name: /作废|无效|删除|更多/ })).toBeNull();
  const statusMenu = await openMenu('修改 LD-11 状态');
  const options = within(statusMenu).getAllByRole('menuitemradio').map(option => option.textContent);
  expect(options).toContain('跟进中');
  expect(options.some(text => /暂缓|无效|作废/.test(text ?? ''))).toBe(false);
  fireEvent.keyDown(statusMenu, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

  fireEvent.click(within(table).getByText('示例公司11'));
  const menu = await openMenu('更多操作');
  expect(labels(menu)).toEqual(['暂缓跟进', '标为无效', '作废']);
  fireEvent.click(within(menu).getByRole('menuitem', { name: '标为无效' }));

  const dialog = await screen.findByRole('alertdialog');
  expect(dialog.getAttribute('data-slot')).toBe('confirm-danger-dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /确认标为无效/ }));
  expect(await within(dialog).findByText('请先选择或填写原因')).toBeTruthy();
  expect(writes).toEqual([]);
  await choose('空号错号');
  fireEvent.click(screen.getByRole('button', { name: /确认标为无效/ }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ action: 'advanceStage', body: { leadId: '11', version: 3, toStatus: 'invalid', reason: '空号错号' } });
  expect(await screen.findByText(/线索状态已更新为「无效线索」/)).toBeTruthy();
});

it('opens the lead of a direct link and lets an administrator delete it after a confirmation', async () => {
  window.history.replaceState({}, '', '/crm/leads?leadId=12');
  let refuse = true;
  open(['crm_admin'], [makeLead('12')], action => action !== 'softDeleteLead' ? undefined
    : refuse ? json({ errors: [{ message: 'AUDIT_UNAVAILABLE' }] }, 503) : json({ replayed: false, leadId: '12' }));
  const drawer = await screen.findByRole('dialog');
  await within(drawer).findByRole('region', { name: '头部身份' });
  for (const attempt of [1, 2]) {
    const menu = await openMenu('更多操作');
    expect(labels(menu)).toEqual(['暂缓跟进', '标为无效', '作废', '软删除']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: '软删除' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/将影响 1 条线索（LD-12 示例公司12）/)).toBeTruthy();
    expect(writes).toHaveLength(attempt - 1);
    fireEvent.click(within(dialog).getByRole('button', { name: /确认删除/ }));
    if (attempt === 1) {
      expect(await screen.findByText(/审计服务暂不可用，本次操作未生效/)).toBeTruthy();
      refuse = false;
    }
  }
  expect(await screen.findByText(/已删除线索 LD-12/)).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(window.location.search).not.toContain('leadId');
});

it('applies a disposition to several leads and shows deletion to administrators only', async () => {
  const leads = [makeLead('21'), makeLead('22', { status: 'following' })];
  open(['crm_sales'], leads);
  await screen.findByText('示例公司21');
  fireEvent.click(screen.getByRole('checkbox', { name: '全选本页线索' }));
  let menu = await openMenu('更多批量操作');
  expect(labels(menu)).toEqual(['暂缓跟进', '标为无效', '作废']);
  fireEvent.click(within(menu).getByRole('menuitem', { name: '作废' }));
  await choose('重复线索');
  expect(screen.getByText(/将影响 2 条线索/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /确认作废/ }));
  await waitFor(() => expect(writes.map(write => [write.body.leadId, write.body.toStatus, write.body.reason])).toEqual([
    ['21', 'voided', '重复线索'], ['22', 'voided', '重复线索'],
  ]));
  cleanup();

  open(['crm_admin'], leads, action => action === 'softDeleteLeads'
    ? json({ deleted: ['21'], failed: [{ leadId: '22', code: 'VERSION_CONFLICT' }] }) : undefined);
  await screen.findByText('示例公司21');
  fireEvent.click(screen.getByRole('checkbox', { name: '全选本页线索' }));
  menu = await openMenu('更多批量操作');
  fireEvent.click(within(menu).getByRole('menuitem', { name: '软删除' }));
  fireEvent.click(await screen.findByRole('button', { name: /确认删除/ }));
  expect(await screen.findByText(/成功 1 项，失败 1 项/)).toBeTruthy();
  expect(writes).toMatchObject([{ action: 'softDeleteLeads', body: { leads: [{ leadId: '21', version: 3 }, { leadId: '22', version: 3 }] } }]);
});
