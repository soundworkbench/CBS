// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Conflict } from '../src/contracts';
import { OntologyWorkbenchApp } from '../src/client/OntologyWorkbenchApp';
import { refreshEvent } from '../src/client/adapters';
import type { WorkbenchApi } from '../src/client/host-api';
import { TABLE } from '../src/server/collections';
import { OntologyService } from '../src/server/service';
import { conflict, decider, MemoryStore } from './fixtures';

afterEach(cleanup);

function assigned(i: number): Conflict {
  return { ...conflict, id: conflict.id.slice(0, -3) + (100 + i), state: 'assigned', assignee_role: 'ontology_reviewer' };
}

const pageBox = () => screen.getByRole('checkbox', { name: '全选本页可裁决项' });
const button = (name: string) => screen.getByRole('button', { name });

async function queue(rows: Conflict[]) {
  const store = new MemoryStore();
  store.tables.set(TABLE.conflicts, rows.map(row => ({ ...row })));
  const service = new OntologyService(store, true);
  const call = vi.fn(async (action: string, input?: object) => {
    switch (action) {
      case 'session': return { actor: decider, confirmationRequired: true };
      case 'listConflicts': return service.listConflicts(decider, input);
      case 'issueConfirmation': return service.issue(decider, input);
      case 'applyConflictAction': return service.execute('applyConflictAction', decider, input);
      default: throw new Error(action);
    }
  });
  const invalidate = vi.fn();
  const api: WorkbenchApi = { invalidate, call: async <T,>(action: string, input?: object) => await call(action, input) as T };
  render(<OntologyWorkbenchApp initialTab="conflicts" locale="zh-CN" api={api} />);
  await screen.findByRole('table');
  return { store, call, invalidate };
}

it.each([['批量采纳', 'resolve'], ['批量驳回', 'reject']] as const)('runs %s serially for eligible rows only', async (label, transition) => {
  const rows = [assigned(1), assigned(2), { ...assigned(3), created_by_user_id: decider.id },
    { ...assigned(4), assignee_role: 'ontology_steward' }, { ...assigned(5), state: 'resolved' as const }, { ...assigned(6), state: 'new' as const }];
  const { store, call, invalidate } = await queue(rows);
  const refresh = vi.fn();
  window.addEventListener(refreshEvent, refresh, { once: true });
  const boxes = screen.getAllByRole('checkbox', { name: /^勾选/ });
  expect(boxes.map(box => box.matches(':disabled'))).toEqual([false, false, true, true, true, true]);
  fireEvent.click(boxes[0]!);
  expect(pageBox().getAttribute('aria-checked')).toBe('mixed');
  expect(screen.getByText('已选 1 项')).toBeTruthy();
  fireEvent.click(button('取消勾选'));
  expect(screen.queryByText(label)).toBeNull();
  fireEvent.click(pageBox());
  expect(screen.getByText('已选 2 项')).toBeTruthy();
  fireEvent.click(button(label));
  expect(button(label).matches(':disabled')).toBe(true);
  await screen.findByText('成功 2 项，失败 0 项');
  await screen.findByRole('table');
  expect(pageBox().matches(':disabled')).toBe(true);
  expect(call.mock.calls.map(([action]) => action)).toEqual(['session', 'listConflicts', 'issueConfirmation',
    'applyConflictAction', 'issueConfirmation', 'applyConflictAction', 'listConflicts']);
  for (const row of rows.slice(0, 2)) {
    const payload = { id: row.id, lock_version: row.lock_version, statement_hash: row.statement_hash,
      transition, resolution_payload_json: { reason: label } };
    expect(call).toHaveBeenCalledWith('issueConfirmation', { operation: 'applyConflictAction', payload });
    expect(call).toHaveBeenCalledWith('applyConflictAction', { payload, confirmation: expect.any(String) });
  }
  expect(store.tables.get(TABLE.conflicts)?.map(row => row.decision_action)).toEqual([transition, transition, null, null, null, null]);
  expect(invalidate).toHaveBeenCalled();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(refresh.mock.calls[0]?.[0].detail).toEqual({ domain: 'platform' });
});

it('continues after stale evidence, reports both counts and reloads actual row states', async () => {
  const { store } = await queue([assigned(1), assigned(2), assigned(3)]);
  fireEvent.click(pageBox());
  store.tables.get(TABLE.conflicts)![1]!.lock_version = 1;
  fireEvent.click(button('批量采纳'));
  await screen.findByText('成功 2 项，失败 1 项');
  const table = await screen.findByRole('table');
  expect(within(table).getAllByText('已决策')).toHaveLength(2);
  expect(within(table).getByText('已分派').dataset.slot).toBe('status-pill');
  expect(store.tables.get(TABLE.conflicts)?.map(row => row.decision_action)).toEqual(['resolve', null, 'resolve']);
  expect(pageBox().getAttribute('aria-checked')).toBe('false');
});

it('clears page selections on paging, search and state filtering and keeps column choices', async () => {
  const { call } = await queue(Array.from({ length: 31 }, (_, i) => assigned(i)));
  fireEvent.click(pageBox());
  expect(screen.getByText('已选 30 项')).toBeTruthy();
  fireEvent.click(button('下一页'));
  await screen.findByRole('table');
  expect(screen.queryByText('批量采纳')).toBeNull();
  fireEvent.click(pageBox());
  expect(screen.getByText('已选 1 项')).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'sample' } });
  expect(pageBox().getAttribute('aria-checked')).toBe('false');
  fireEvent.keyDown(button('显示列'), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: '匹配概率' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  // Wait for the column menu to restore focus before opening the next layer.
  await waitFor(() => expect(document.activeElement).toBe(button('显示列')));
  fireEvent.click(pageBox());
  fireEvent.click(button('审核状态'));
  const menu = await screen.findByRole('dialog', { name: '审核状态' });
  fireEvent.click(within(menu).getByRole('option', { name: '已分派' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  const table = await screen.findByRole('table');
  expect(call).toHaveBeenCalledWith('listConflicts', { state: 'assigned', offset: 0 });
  expect(within(table).queryByText('匹配概率')).toBeNull();
  expect(pageBox().getAttribute('aria-checked')).toBe('false');
  expect(screen.queryByText('批量驳回')).toBeNull();
});

it('does not submit a pending confirmation or later rows after a viewer replacement', async () => {
  const identity = () => ({ viewerKey: 'sample', signal: new AbortController().signal, isCurrent: () => true });
  let viewer = identity();
  let finish!: () => void;
  const issue = new Promise(resolve => { finish = () => resolve({ token: 'fixture' }); });
  const calls: string[] = [];
  const api: WorkbenchApi = {
    viewer: () => viewer,
    async call<T>(action: string) {
      calls.push(action);
      if (action === 'session') return { actor: decider, confirmationRequired: true } as T;
      if (action === 'issueConfirmation') return await issue as T;
      return { items: [assigned(1), assigned(2)], nextOffset: null } as T;
    },
  };
  const tree = () => <OntologyWorkbenchApp initialTab="conflicts" locale="zh-CN" api={api} />;
  const view = render(tree());
  await screen.findByRole('table');
  fireEvent.click(pageBox());
  fireEvent.click(button('批量驳回'));
  viewer = identity();
  view.rerender(tree());
  await act(async () => finish());
  expect(calls.filter(action => action === 'issueConfirmation')).toHaveLength(1);
  expect(calls).not.toContain('applyConflictAction');
  expect(screen.queryByText('批量驳回')).toBeNull();
  expect(screen.queryByText(/成功 .*项/)).toBeNull();
});
