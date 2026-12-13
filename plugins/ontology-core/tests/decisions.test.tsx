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

async function open(actor: { id: string; roles: string[] } = decider, creator = assigned.created_by_user_id, locale = 'zh-CN') {
  const store = new MemoryStore();
  store.tables.set(TABLE.conflicts, [{ ...assigned, created_by_user_id: creator }]);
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
  const view = render(<OntologyWorkbenchApp initialTab="conflicts" locale={locale} api={{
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
  const refresh = vi.fn();
  window.addEventListener('sw:workbench-refresh', refresh);
  await waitFor(() => expect((screen.getByRole('button', { name: '确认合并到已有实体' }) as HTMLButtonElement).disabled).toBe(false));
  if (action === 'create_master_entity') {
    fireEvent.change(screen.getByLabelText('标准码'), { target: { value: 'NEW-2' } });
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'New sample' } });
  }
  const button = screen.getByRole('button', { name: label });
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByText('决策已保存');
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(refresh.mock.calls[0]?.[0].detail).toEqual({ domain: 'platform' });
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
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  window.removeEventListener('sw:workbench-refresh', refresh);
});

it('lets the assigned reviewer reject a submitted conflict with a reason and undo the rejection', async () => {
  const { store, call, view } = await open(decider, conflict.created_by_user_id);
  fireEvent.click(await screen.findByRole('button', { name: '驳回' }));
  const reason = screen.getByRole('textbox', { name: '决策理由' });
  const confirm = screen.getByRole('button', { name: '确认提交' }) as HTMLButtonElement;
  fireEvent.change(reason, { target: { value: '   ' } });
  expect(confirm.disabled).toBe(true);
  expect(call).not.toHaveBeenCalledWith('issueConfirmation', expect.anything());
  fireEvent.change(reason, { target: { value: '  Evidence incomplete  ' } });
  fireEvent.click(confirm);
  await screen.findByText('已驳回 · Evidence incomplete');
  const payload = {
    id: assigned.id, lock_version: assigned.lock_version, statement_hash: assigned.statement_hash,
    transition: 'reject', resolution_payload_json: { reason: 'Evidence incomplete' },
  };
  expect(call).toHaveBeenCalledWith('issueConfirmation', { operation: 'applyConflictAction', payload });
  expect(call).toHaveBeenCalledWith('applyConflictAction', { confirmation: expect.any(String), payload });
  expect(store.tables.get(TABLE.conflicts)?.[0]).toMatchObject({
    state: 'resolved', decision_action: 'reject', decided_by_user_id: decider.id,
  });
  expect(store.tables.get(TABLE.audit)).toMatchObject([
    { action_name: 'issueConfirmation', decision_trace_json: { operation: 'applyConflictAction' } },
    { action_name: 'applyConflictAction', target_entity_id: assigned.id, actor_user_id: decider.id,
      decision_trace_json: { transition: 'reject', confirmed: true } },
  ]);
  expect(store.tables.get(TABLE.entities)).toHaveLength(1);
  expect(store.tables.get(TABLE.crosswalk)).toHaveLength(1);
  await waitFor(() => expect(Array.from(view.container.querySelectorAll('.sw-stat-value'), node => node.textContent))
    .toEqual(['0', '0', '0', '1']));
  fireEvent.click(screen.getByRole('button', { name: '撤销决议' }));
  fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
  await screen.findByRole('button', { name: '驳回' });
  expect(store.tables.get(TABLE.conflicts)?.[0]).toMatchObject({ state: 'assigned', decision_action: null });
});

it('keeps rejection separate from ignoring an automatic match and discards cancelled drafts', async () => {
  const { call } = await open(decider, assigned.created_by_user_id, 'en-US');
  fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
  fireEvent.change(screen.getByLabelText('Decision reason'), { target: { value: 'Draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('button', { name: 'Ignore false positive' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
  expect((screen.getByLabelText('Decision reason') as HTMLTextAreaElement).value).toBe('');
  expect(call).not.toHaveBeenCalledWith('issueConfirmation', expect.anything());
  expect(call).not.toHaveBeenCalledWith('applyConflictAction', expect.anything());
});

it('hides direct actions from readers and the submitter', async () => {
  for (const actor of [{ id: 'fixture-reader', roles: ['ontology_reader'] }, { ...decider, id: assigned.created_by_user_id }]) {
    const { call, view } = await open(actor);
    expect(screen.getByRole('complementary')).toBeTruthy();
    expect(screen.queryByText('直接裁决')).toBeNull();
    expect(screen.queryByRole('button', { name: '驳回' })).toBeNull();
    expect(call).not.toHaveBeenCalledWith('listCrosswalk', expect.anything());
    view.unmount();
  }
});
