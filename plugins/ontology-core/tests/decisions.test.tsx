// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OntologyWorkbenchApp } from '../src/client/OntologyWorkbenchApp';
import { TABLE } from '../src/server/collections';
import { OntologyService } from '../src/server/service';
import { conflict, decider, MemoryStore } from './fixtures';

afterEach(cleanup);
const assigned = { ...conflict, state: 'assigned', assignee_role: 'ontology_reviewer', created_by_user_id: 'system:feed' };
const target = '550e8400-e29b-41d4-a716-446655440105';

async function open(actor: { id: string; roles: string[] } = decider) {
  const store = new MemoryStore();
  store.tables.set(TABLE.conflicts, [assigned]);
  store.tables.set(TABLE.entities, [{ entity_id: target, entity_type: assigned.entity_type, expired_at: null }]);
  store.tables.set(TABLE.crosswalk, [{ entity_id: target, entity_type: assigned.entity_type, urn: assigned.candidate_b_urn }]);
  const service = new OntologyService(store, true);
  const call = vi.fn(async (action: string, input?: object) => {
    switch (action) {
      case 'session': return { actor, confirmationRequired: true };
      case 'listConflicts': return service.listConflicts(actor, input);
      case 'listCrosswalk': return service.listCrosswalk(actor, input);
      case 'issueConfirmation': return service.issue(actor, input);
      case 'applyConflictAction': return service.execute('applyConflictAction', actor, input);
      default: throw new Error(action);
    }
  });
  const view = render(<OntologyWorkbenchApp initialTab="conflicts" locale="zh-CN" api={{
    async call<T>(action: string, input?: object) { return await call(action, input) as T; },
  }} />);
  fireEvent.click(await screen.findByRole('button', { name: /sample-a/ }));
  return { store, call, view };
}

it.each([
  ['确认合并到已有实体', 'merge_into_entity'],
  ['确认新建独立主实体', 'create_master_entity'],
  ['忽略误报', 'ignore_false_positive'],
])('applies %s through the same confirmation payload and refreshes the queue', async (label, action) => {
  const { store, call, view } = await open();
  await waitFor(() => expect((screen.getByRole('button', { name: '确认合并到已有实体' }) as HTMLButtonElement).disabled).toBe(false));
  if (action === 'create_master_entity') {
    fireEvent.change(screen.getByLabelText('标准码'), { target: { value: 'NEW-2' } });
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'New sample' } });
  }
  const button = screen.getByRole('button', { name: label });
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByText('决策已保存');
  const payload = {
    id: assigned.id, lock_version: assigned.lock_version, statement_hash: assigned.statement_hash, transition: 'resolve',
    resolution_payload_json: {
      action, reason: label,
      ...(action === 'merge_into_entity' && { target_entity_id: target, urn: assigned.candidate_a_urn, entity_type: assigned.entity_type }),
      ...(action === 'create_master_entity' && { urn: assigned.candidate_a_urn,
        entity: { entity_type: assigned.entity_type, canonical_code: 'NEW-2', display_name: 'New sample' } }),
    },
  };
  expect(call).toHaveBeenCalledWith('issueConfirmation', { operation: 'applyConflictAction', payload });
  expect(call).toHaveBeenCalledWith('applyConflictAction', { confirmation: expect.any(String), payload });
  expect(call.mock.calls.filter(([name]) => name === 'applyConflictAction')).toHaveLength(1);
  expect(store.tables.get(TABLE.crosswalk)).toHaveLength(action === 'ignore_false_positive' ? 1 : 2);
  expect(store.tables.get(TABLE.entities)).toHaveLength(action === 'create_master_entity' ? 2 : 1);
  await waitFor(() => expect(Array.from(view.container.querySelectorAll('.sw-stat-value'), node => node.textContent))
    .toEqual(['0', '0', '0', '1']));
  fireEvent.click(screen.getByRole('button', { name: '撤销决议' }));
  fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
  await waitFor(() => expect(store.tables.get(TABLE.conflicts)?.[0]?.state).toBe('assigned'));
});

it('hides direct actions from readers and the submitter', async () => {
  for (const actor of [{ id: 'fixture-reader', roles: ['ontology_reader'] }, { ...decider, id: assigned.created_by_user_id }]) {
    const { call, view } = await open(actor);
    expect(screen.getByRole('complementary')).toBeTruthy();
    expect(screen.queryByText('直接裁决')).toBeNull();
    expect(call).not.toHaveBeenCalledWith('listCrosswalk', expect.anything());
    view.unmount();
  }
});
