// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { workbenchRegistrationSchema } from '../../workbench-shell/src/shared/registration';
import { OntologyRoute } from '../src/client/OntologyRoute';
import { browserRegistration } from '../src/client/adapters';
import { usingHost, type WorkbenchApi } from '../src/client/host-api';
import { TABLE } from '../src/server/collections';
import { OntologyService } from '../src/server/service';
import { conflict, maker, MemoryStore } from './fixtures';

afterEach(cleanup);

const entity = {
  entity_id: '550e8400-e29b-41d4-a716-446655440102', canonical_code: 'MOD-71', display_name: 'Sample drive',
  entity_type: 'product_model', owner_line: 'Line A', status: 'active', lock_version: 3,
  valid_at: '2026-01-02T00:00:00Z', created_at: '2026-01-03T00:00:00Z', expired_at: null, invalid_at: null,
  attrs_json: { color: 'Amber', extra_key: { depth: 2 } },
};
const related = '550e8400-e29b-41d4-a716-446655440103';
const path = '/platform/entities/' + entity.entity_id;

function directory() {
  const store = new MemoryStore();
  store.tables.set(TABLE.entities, [entity, { ...entity, entity_id: related, display_name: 'Sample line',
    canonical_code: 'L-2', entity_type: 'product_line', owner_line: null, status: 'draft' },
    { ...entity, expired_at: entity.created_at }]);
  store.tables.set(TABLE.crosswalk, [{ urn: conflict.candidate_a_urn, entity_id: entity.entity_id,
    is_primary: true, id: 'mapping', source_system: 'reference', native_id: 'native-key' }]);
  store.tables.set(TABLE.conflicts, [conflict, { ...conflict, state: 'ack' }, { ...conflict, state: 'assigned' },
    { ...conflict, state: 'resolved' }].map((row, index) => ({ ...row, id: String(index) })));
  store.tables.set(TABLE.relations, [{ id: 'edge', from_entity_id: entity.entity_id, to_entity_id: related,
    relation_type: 'belongs_to_line', expired_at: null }]);
  store.tables.set(TABLE.audit, [{ target_entity_id: entity.entity_id, action_name: 'upsertEntity', seq_id: '1' }]);
  store.tables.set(TABLE.syncRuns, [{ id: 'run', source_system: 'feed', status: 'completed', started_at: entity.created_at }]);
  const service = new OntologyService(store, false);
  const request = vi.fn(async (action: string, input?: object) => {
    switch (action) {
      case 'session': return { actor: maker, confirmationRequired: false };
      case 'listEntities': return service.listEntities(maker, input);
      case 'listSyncRuns': return service.listSyncRuns(maker, input);
      case 'listConflicts': return service.listConflicts(maker, input);
      case 'listCrosswalk': return service.listCrosswalk(maker, input);
      case 'listLockedNodes': return service.listLockedNodes(maker, input);
      case 'getEntity360': return service.getEntity360(maker, input);
      default: throw new Error(action);
    }
  });
  const api: WorkbenchApi = { call: async <T,>(action: string, input?: object) => await request(action, input) as T };
  return { api, request, store, service };
}

it('combines literal name or code search with all facets and counts before pagination', async () => {
  const { service } = directory();
  const page = { include_total: true, limit: 1, keyword: 'SAMPLE' };
  expect(await service.listEntities(maker, page)).toMatchObject({ total: 2, nextOffset: 1 });
  expect(await service.listEntities(maker, { ...page, offset: 1 })).toMatchObject({ total: 2, nextOffset: null });
  expect(await service.listEntities(maker, { ...page, includeAttributes: true, entity_type: 'product_model', status: 'active',
    owner_line: 'Line A', keyword: 'mod-7' })).toMatchObject({ total: 1, items: [entity] });
  expect(await service.listEntities(maker, { ...page, keyword: '%' })).toMatchObject({ total: 0 });
  expect(() => service.listEntities(maker, { keyword: ['sample'] })).toThrow('Invalid input');
});

it('filters the directory, navigates by entity ID, renders both timelines and follows the reverse edge in another locale', async () => {
  const { api, request } = directory();
  const tree = (locale: string) => <MemoryRouter initialEntries={['/platform']}><OntologyRoute api={api} locale={locale} /></MemoryRouter>;
  const view = render(tree('en-US'));
  fireEvent.click(screen.getByRole('tab', { name: 'List' }));
  await screen.findByText('Sample line');
  expect(Array.from(view.container.querySelectorAll('.sw-stat-value'), node => node.textContent))
    .toEqual(['2', '3', '1', 'Completed']);
  expect(screen.queryByRole('textbox', { name: 'Product line' })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' drive ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Product line' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Line A' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  await screen.findByText('Total 1');
  expect(request).toHaveBeenCalledWith('listEntities', { offset: 0, keyword: 'drive', owner_line: 'Line A', include_total: true });
  expect(screen.queryByText('Sample line')).toBeNull();
  fireEvent.click(screen.getByText('MOD-71'));
  await screen.findByText('Amber');
  expect(request).toHaveBeenCalledWith('getEntity360', { entity_id: entity.entity_id });
  const preview = screen.getByRole('dialog');
  expect(preview.matches('[data-slot="detail-drawer"]')).toBe(true);
  expect(within(preview).getByRole('tab', { selected: true }).textContent).toBe('Properties');
  for (const [tab, text] of [['Relations', 'L-2'], ['Mappings', 'native-key'], ['Audit', 'Save entity']] as const) {
    fireEvent.click(within(preview).getByRole('tab', { name: tab }));
    expect(within(preview).getByRole('tabpanel').textContent).toContain(text);
  }
  fireEvent.click(within(preview).getByRole('button', { name: 'View full screen' }));
  await screen.findByText('Amber');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('heading', { level: 1, name: 'Entity 360' })).toBeTruthy();
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).querySelector('[aria-current]')?.textContent).toBe('Entity 360');
  for (const date of [entity.valid_at, entity.created_at]) {
    expect(screen.getByText(new Date(date).toLocaleString('en-US')).getAttribute('datetime')).toBe(date);
  }
  for (const text of ['Primary', 'native-key', 'Save entity', 'Assigned']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  const link = screen.getByRole('button', { name: /Sample line.*L-2/ });
  expect(link.getAttribute('data-entity')).toBe(related);
  expect(link.textContent).not.toContain(related);
  fireEvent.click(link);
  await screen.findByText('Sample line');
  expect(request).toHaveBeenCalledWith('getEntity360', { entity_id: related });
  view.rerender(tree('zh-CN'));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('实体全景');
  expect(screen.getByText('上游关系')).toBeTruthy();
  expect(screen.getByRole('button', { name: /Sample drive.*MOD-71/ }).getAttribute('data-entity')).toBe(entity.entity_id);
  expect(screen.getByText('归属产线')).toBeTruthy();
  expect(screen.getByText('颜色')).toBeTruthy();
  expect(screen.getByText(new Date(entity.valid_at).toLocaleString('zh-CN'))).toBeTruthy();
  const raw = screen.getByText('查看原始字段').closest('details')!;
  expect(raw.open).toBe(false);
  expect(raw.textContent).toContain('extra_key');
  fireEvent.click(screen.getByText('查看原始字段'));
  expect(raw.open).toBe(true);
  expect(screen.queryByText('Entity 360')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '实体目录' }));
  expect(await screen.findByText('已完成')).toBeTruthy();
});

it('registers localized search and counts the three open states across pages', async () => {
  const { api, store, request } = directory();
  store.tables.get(TABLE.conflicts)!.push(...Array.from({ length: 40 }, () => ({ ...conflict })));
  const entry = workbenchRegistrationSchema.parse(browserRegistration(api, 'zh-CN'));
  expect(entry.menus.map(item => [item.label, item.icon, item.group])).toEqual([
    ['实体目录', 'database', undefined],
    ['冲突审批', 'clipboard-check', undefined],
    ['映射台账', 'git-branch', undefined],
    ['待审草稿', 'file-check', undefined],
    ['知识检索', 'book-open', undefined],
    ['认证指标', 'bar-chart-3', undefined],
  ]);
  expect(await entry.searchAdapter!('  ')).toEqual([]);
  expect(request).not.toHaveBeenCalled();
  expect(await entry.searchAdapter!('MOD')).toEqual([
    { id: 'entity:' + entity.entity_id, label: 'Sample drive · MOD-71', detail: '产品型号 · 产线 A', path },
  ]);
  expect(await entry.pendingCountAdapter!()).toEqual({
    count: 43, items: [{ count: 43, path: '/platform/conflicts', label: '待裁决冲突', id: 'conflicts' }],
  });
  store.tables.set(TABLE.conflicts, []);
  expect(await entry.pendingCountAdapter!()).toEqual({ count: 0, items: [] });
});

it('evicts all affected first pages after a decision and isolates a renewed viewer', async () => {
  const first = { offset: 0, include_total: true };
  const controller = new AbortController();
  let viewer = { viewerKey: 'fixture', signal: controller.signal, isCurrent: () => !controller.signal.aborted };
  const api = usingHost({ request: async () => ({ data: { data: { items: [entity] } } }) }, () => viewer);
  await api.call('listEntities', first);
  expect(api.peek?.('listEntities', JSON.stringify(first))).toBeTruthy();
  await api.call('applyConflictAction');
  expect(api.peek?.('listEntities', JSON.stringify(first))).toBeUndefined();
  await api.call('listEntities', first);
  controller.abort();
  viewer = { viewerKey: 'fixture', signal: new AbortController().signal, isCurrent: () => true };
  expect(api.peek?.('listEntities', JSON.stringify(first))).toBeUndefined();
});

it('labels both directions using active revisions, legacy models and localized sources', async () => {
  const { store, service, api } = directory();
  const model = '550e8400-e29b-41d4-a716-446655440104';
  store.tables.set(TABLE.models, [{ entity_id: model, model_code: 'MODEL-5', expired_at: null }]);
  store.tables.get(TABLE.entities)!.unshift({ ...entity, entity_id: related, expired_at: entity.created_at });
  store.tables.get(TABLE.relations)!.push({ id: 'legacy', from_entity_id: model, to_entity_id: entity.entity_id,
    relation_type: 'uses_module', expired_at: null });
  const sources = ['planning', 'rd', 'insights', 'Other_Source'];
  store.tables.set(TABLE.crosswalk, sources.map(source => ({ id: source, source_system: source, urn: 'urn:test:' + source,
    entity_id: entity.entity_id, native_id: 'test' })));
  const result = await service.getEntity360(maker, { entity_id: entity.entity_id });
  expect(result.outgoing_relations[0]).toMatchObject({ from_display_name: 'Sample drive', from_canonical_code: 'MOD-71',
    to_display_name: 'Sample line', to_canonical_code: 'L-2' });
  expect(result.incoming_relations[0]).toMatchObject({ from_display_name: 'MODEL-5', from_canonical_code: 'MODEL-5',
    to_display_name: 'Sample drive', to_canonical_code: 'MOD-71' });
  render(<MemoryRouter initialEntries={[path]}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
  expect(await screen.findByText('使用模块')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'MODEL-5' })).toBeTruthy();
  for (const label of ['规划', '研发', '洞察', 'Other_Source']) {
    expect(screen.getByText(label).classList.contains('whitespace-nowrap')).toBe(true);
  }
});

it.each(['listEntities', 'listConflicts', 'listCrosswalk', 'listSyncRuns'])('shares %s across wrappers only until write, logout or viewer change', async action => {
  const input = action === 'listEntities' ? { offset: 0, include_total: true } : { offset: 0 };
  const key = JSON.stringify(input);
  const controller = new AbortController();
  let viewer = { viewerKey: 'A', signal: controller.signal, isCurrent: () => !controller.signal.aborted };
  const client = { request: vi.fn(async () => ({ data: { data: { items: [viewer.viewerKey] } } })) };
  const api = usingHost(client, () => viewer);
  const other = usingHost(client, () => viewer);
  await Promise.all([api.call(action, input), other.call(action, input)]);
  expect(client.request).toHaveBeenCalledTimes(1);
  expect(other.peek?.(action, key)).toEqual({ items: ['A'] });
  expect(other.peek?.(action, JSON.stringify({ ...input, offset: 30 }))).toBeUndefined();
  const write = api.call('applyConflictAction');
  expect(other.peek?.(action, key)).toBeUndefined();
  await write;
  await other.call(action, input);
  controller.abort();
  expect(api.peek?.(action, key)).toBeUndefined();
  viewer = { viewerKey: 'B', signal: new AbortController().signal, isCurrent: () => true };
  expect(api.peek?.(action, key)).toBeUndefined();
  await api.call(action, input);
  expect(other.peek?.(action, key)).toEqual({ items: ['B'] });
});

it('projects the 540-entity directory before serialization and preserves the full opt-in and panorama', async () => {
  const { service, store } = directory();
  const rows = Array.from({ length: 540 }, (_, i) => ({
    ...entity, entity_id: entity.entity_id.slice(0, -3) + String(i).padStart(3, '0'),
    canonical_code: 'MOD-' + String(i).padStart(3, '0'),
    attrs_json: { benchmarks: Array.from({ length: 100 }, (_, j) => ({ model: 'Sample', score: j, description: 'Synthetic reference' })) },
    provenance_json: { source: 'synthetic' },
  }));
  store.tables.set(TABLE.entities, rows);
  const query = { offset: 0, include_total: true };
  const summary = await service.listEntities(maker, query);
  const complete = await service.listEntities(maker, { ...query, includeAttributes: true });
  expect(summary).toMatchObject({ total: 540, nextOffset: 30 });
  expect(summary.items).toHaveLength(30);
  expect(summary.items).toEqual(rows.slice(0, 30).map(({ entity_id, canonical_code, display_name, entity_type, owner_line, status }) =>
    ({ entity_id, canonical_code, display_name, entity_type, owner_line, status })));
  expect(complete.items).toEqual(rows.slice(0, 30));
  expect((await service.getEntity360(maker, { entity_id: rows[0]!.entity_id })).entity).toEqual(rows[0]);
  const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify({ data: value }));
  console.info('Synthetic directory (540 total, first 30), full and projected bytes:', bytes(complete), bytes(summary));
  expect(bytes(summary)).toBeLessThan(bytes(complete) / 4);
  expect(bytes(summary)).toBeLessThan(45_000);
  expect(() => service.listEntities(maker, { includeAttributes: 'true' })).toThrow('Invalid input');
});

it('keeps the filtered default response narrow and localizes downstream relation names', async () => {
  const { service, store, api } = directory();
  const filtered = await service.listEntities(maker, { include_total: true, limit: 1, entity_type: 'product_model',
    status: 'active', owner_line: 'Line A', keyword: 'mod-7' });
  expect(filtered).toEqual({ total: 1, nextOffset: null, items: [{
    entity_id: entity.entity_id, canonical_code: 'MOD-71', display_name: 'Sample drive', entity_type: 'product_model',
    owner_line: 'Line A', status: 'active',
  }] });
  store.tables.set(TABLE.relations, ['BELONGS TO LINE', 'BENCHMARKS_AGAINST', 'DEPENDS_ON', 'CONTAINS', 'CUSTOM_EDGE']
    .map((relation_type, i) => ({ id: 'edge-' + i, from_entity_id: entity.entity_id, to_entity_id: related,
      relation_type, expired_at: null })));
  render(<MemoryRouter initialEntries={[path]}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
  await screen.findByText('归属产线');
  for (const label of ['对标竞品', '依赖关系', '包含组成', '其他关系']) expect(screen.getByText(label)).toBeTruthy();
  expect(screen.queryByText(/BELONGS|BENCHMARKS|DEPENDS|CONTAINS|CUSTOM/)).toBeNull();
});


it('keeps the route, directory scroll, filter and second page while previewing and closing a row', async () => {
  const { api, store, request } = directory();
  store.tables.set(TABLE.entities, Array.from({ length: 31 }, (_, index) => ({
    ...entity, entity_id: entity.entity_id.slice(0, -3) + String(200 + index),
    canonical_code: 'MOD-' + (200 + index), display_name: 'Sample ' + (200 + index),
  })));
  function Location() { return <output aria-label="Route">{useLocation().pathname}</output>; }
  render(<MemoryRouter initialEntries={['/platform/entities']}><Location /><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
  fireEvent.click(screen.getByRole('tab', { name: '列表' }));
  await screen.findByText('MOD-200');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Sample' } });
  fireEvent.click(await screen.findByRole('button', { name: '下一页' }));
  const cell = await screen.findByText('MOD-230');
  const frame = cell.closest('.sw-table-frame')!;
  frame.scrollTop = 80;
  fireEvent.click(cell);
  const sheet = await screen.findByRole('dialog');
  await within(sheet).findByText('Amber');
  expect(within(sheet).getAllByRole('tab').map(tab => tab.textContent)).toEqual(['基础属性', '上下游关系', '映射台账', '审计']);
  expect(screen.getByLabelText('Route').textContent).toBe('/platform/entities');
  fireEvent.click(within(sheet).getByRole('button', { name: '关闭详情' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText('MOD-230').closest('.sw-table-frame')).toBe(frame);
  expect(frame.scrollTop).toBe(80);
  expect(screen.getByDisplayValue('Sample')).toBeTruthy();
  expect(request.mock.calls.filter(([name]) => name === 'listEntities').at(-1)?.[1])
    .toEqual({ offset: 30, include_total: true, keyword: 'Sample' });
  fireEvent.click(screen.getByRole('button', { name: 'Sample 230' }));
  await screen.findByText('Amber');
  expect(screen.getByRole('status', { name: 'Route' }).textContent).toBe('/platform/entities/' + entity.entity_id.slice(0, -3) + '230');
});

it('combines directory facets on the server and toggles optional columns without losing the name trigger', async () => {
  const { api, request } = directory();
  render(<MemoryRouter><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
  fireEvent.click(screen.getByRole('tab', { name: '列表' }));
  await screen.findByText('MOD-71');
  expect(screen.getByText('草稿').dataset.tone).toBe('quiet');
  for (const [title, item] of [['实体类型', '产品型号'], ['产品线', '产线 A'], ['治理状态', '启用']] as const) {
    fireEvent.click(screen.getByRole('button', { name: title }));
    fireEvent.click(await screen.findByRole('option', { name: item }));
    fireEvent.keyDown(document, { key: 'Escape' });
    await screen.findByText('MOD-71');
  }
  expect(request).toHaveBeenCalledWith('listEntities', {
    offset: 0, include_total: true, entity_type: 'product_model', owner_line: 'Line A', status: 'active',
  });
  const table = screen.getByRole('table');
  expect(within(table).getByText('启用').dataset.slot).toBe('status-pill');
  fireEvent.keyDown(screen.getByRole('button', { name: '显示列' }), { key: 'Enter' });
  const item = await screen.findByRole('menuitemcheckbox', { name: '标准码' });
  expect(screen.getByRole('menuitemcheckbox', { name: '名称' }).getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(item);
  expect(within(table).queryByText('MOD-71')).toBeNull();
  fireEvent.click(item);
  expect(within(table).getByText('MOD-71')).toBeTruthy();
});

it('switches between the 3 pure-text views, drills down from the coverage matrix, maps ownerLineLabels without bare codes, and supports graph lineage', async () => {
  const previousOrg = window.__WORKBENCH_ORG__;
  window.__WORKBENCH_ORG__ = {
    ownerLineLabels: {
      DA: '示范产线一',
      IM: '示范产线二',
      CO: '公司级',
    },
  };
  try {
    const { api, store, request } = directory();
    const secondId = '550e8400-e29b-41d4-a716-446655440199';
    store.tables.set(TABLE.entities, [
      { ...entity, owner_line: 'DA', entity_type: 'product_model' },
      { ...entity, entity_id: secondId, canonical_code: 'MOD-88', display_name: 'Module Beta', owner_line: 'IM', entity_type: 'cbb_module' },
      { ...entity, entity_id: related, canonical_code: 'MET-1', display_name: 'Corp Metric', owner_line: 'CO', entity_type: 'metric_definition' },
    ]);
    render(<MemoryRouter initialEntries={['/platform']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);

    // 1) Pure-text 3 top-level tabs (zero icons, zero numeric badges)
    const dirTabs = screen.getByRole('tablist', { name: '实体目录视图' });
    const tabButtons = within(dirTabs).getAllByRole('tab');
    expect(tabButtons.map(tab => tab.textContent)).toEqual(['总览', '列表', '图谱']);
    expect(dirTabs.querySelectorAll('svg')).toHaveLength(0);
    expect(dirTabs.querySelectorAll('.sw-page-tab-count')).toHaveLength(0);

    // 2) No duplicate exact-line text input
    expect(screen.queryByPlaceholderText('输入完整产线名')).toBeNull();

    // 3) Overview matrix resolves Chinese product line names and never exposes bare DA/IM/CO
    const grid = await screen.findByRole('grid', { name: '总览' });
    expect(within(grid).getByText('示范产线一')).toBeTruthy();
    expect(within(grid).getByText('示范产线二')).toBeTruthy();
    expect(within(grid).getByText('公司级')).toBeTruthy();
    expect(within(grid).queryByText('DA')).toBeNull();
    expect(within(grid).queryByText('IM')).toBeNull();
    expect(within(grid).queryByText('CO')).toBeNull();

    // 4) Clicking intersection cell drills down to filtered List view
    const cellBtn = within(grid).getByRole('button', { name: '示范产线一 产品型号 1' });
    fireEvent.click(cellBtn);
    await screen.findByText('MOD-71');
    expect(request).toHaveBeenCalledWith('listEntities', {
      offset: 0, include_total: true, entity_type: 'product_model', owner_line: 'DA',
    });
    expect(screen.queryByText('MOD-88')).toBeNull();

    // 5) Reset filters and verify Graph view focus list + node highlight + conflict overlay
    fireEvent.click(screen.getByRole('button', { name: '重置' }));
    await screen.findByText('MOD-88');
    fireEvent.click(screen.getByRole('tab', { name: '图谱' }));
    const graphSvg = await screen.findByRole('img', { name: '实体血缘关系图谱' });
    expect(graphSvg.querySelectorAll('.ont-graph-node').length).toBeGreaterThanOrEqual(2);
    const conflictBtn = screen.getByRole('button', { name: '叠加冲突图层' });
    expect(conflictBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(conflictBtn);
    expect(conflictBtn.getAttribute('aria-pressed')).toBe('true');
  } finally {
    window.__WORKBENCH_ORG__ = previousOrg;
  }
});
