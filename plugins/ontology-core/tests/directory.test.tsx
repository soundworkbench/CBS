// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
  attrs_json: { color: 'Amber' },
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
      case 'listEntities': return service.listEntities(maker, input);
      case 'listSyncRuns': return service.listSyncRuns(maker, input);
      case 'listConflicts': return service.listConflicts(maker, input);
      case 'listCrosswalk': return service.listCrosswalk(maker, input);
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
  expect(await service.listEntities(maker, { ...page, entity_type: 'product_model', status: 'active',
    owner_line: 'Line A', keyword: 'mod-7' })).toMatchObject({ total: 1, items: [entity] });
  expect(await service.listEntities(maker, { ...page, keyword: '%' })).toMatchObject({ total: 0 });
  expect(() => service.listEntities(maker, { keyword: ['sample'] })).toThrow('Invalid input');
});

it('filters the directory, navigates by entity ID, renders both timelines and follows the reverse edge in another locale', async () => {
  const { api, request } = directory();
  const tree = (locale: string) => <MemoryRouter initialEntries={['/platform']}><OntologyRoute api={api} locale={locale} /></MemoryRouter>;
  const view = render(tree('en-US'));
  await screen.findByText('Sample line');
  expect(Array.from(view.container.querySelectorAll('.sw-stat-value'), node => node.textContent))
    .toEqual(['2', '3', '1', 'Completed']);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' drive ' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Product line' }), { target: { value: 'Line A' } });
  await screen.findByText('Total 1');
  expect(request).toHaveBeenCalledWith('listEntities', { offset: 0, keyword: 'drive', owner_line: 'Line A', include_total: true });
  expect(screen.queryByText('Sample line')).toBeNull();
  fireEvent.click(screen.getByText('MOD-71'));
  await screen.findByText('Amber');
  expect(request).toHaveBeenCalledWith('getEntity360', { entity_id: entity.entity_id });
  expect(screen.getByRole('heading', { level: 1, name: 'Entity 360' })).toBeTruthy();
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).querySelector('[aria-current]')?.textContent).toBe('Entity 360');
  for (const text of [entity.valid_at, entity.created_at, 'Primary', 'native-key', 'Save entity', 'Assigned']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  fireEvent.click(screen.getByRole('button', { name: related }));
  await screen.findByText('Sample line');
  expect(request).toHaveBeenCalledWith('getEntity360', { entity_id: related });
  view.rerender(tree('zh-CN'));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('实体全景');
  expect(screen.getByText('上游关系')).toBeTruthy();
  expect(screen.getByRole('button', { name: entity.entity_id })).toBeTruthy();
  expect(screen.queryByText('Entity 360')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '主实体目录' }));
  expect(await screen.findByText('已完成')).toBeTruthy();
});

it('registers localized search and counts the three open states across pages', async () => {
  const { api, store, request } = directory();
  store.tables.get(TABLE.conflicts)!.push(...Array.from({ length: 40 }, () => ({ ...conflict })));
  const entry = workbenchRegistrationSchema.parse(browserRegistration(api, 'zh-CN'));
  expect(entry.menus.map(item => [item.label, item.icon, item.group])).toEqual([
    ['主实体目录', 'database', undefined], ['冲突审批队列', 'clipboard-check', undefined], ['实体映射台账', 'git-branch', undefined],
  ]);
  expect(await entry.searchAdapter!('  ')).toEqual([]);
  expect(request).not.toHaveBeenCalled();
  expect(await entry.searchAdapter!('MOD')).toEqual([
    { id: 'entity:' + entity.entity_id, label: 'Sample drive · MOD-71', detail: '产品型号 · Line A', path },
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
