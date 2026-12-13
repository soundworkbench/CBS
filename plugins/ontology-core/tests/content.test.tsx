// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OntologyWorkbenchApp } from '../src/client/OntologyWorkbenchApp';
import { conflict, maker } from './fixtures';

afterEach(cleanup);

it('counts only the visible page and submits the reviewed version through the confirmation form', async () => {
  const saved = { ...conflict, state: 'ack' as const, lock_version: conflict.lock_version + 1 };
  const records = [conflict];
  const call = vi.fn(async (action: string, _input?: object) => {
    if (action === 'session') return { actor: maker, confirmationRequired: false };
    if (action === 'applyConflictAction') {
      records[0] = saved;
      return saved;
    }
    return { items: records.slice(), nextOffset: null };
  });
  const { container } = render(<OntologyWorkbenchApp initialTab="conflicts" api={{
    async call<T>(action: string, input?: object) { return await call(action, input) as T; },
  }} />);
  await screen.findByRole('table');
  expect(container.querySelectorAll('h1')).toHaveLength(1);
  expect(container.querySelectorAll('.sw-stat-grid [data-slot="card-header"] svg')).toHaveLength(4);
  const counts = () => Array.from(container.querySelectorAll('.sw-stat-value'), node => node.textContent);
  expect(counts()).toEqual(['1', '0', '0', '0']);
  expect(screen.queryByRole('complementary')).toBeNull();
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'unmatched' } });
  expect(counts()).toEqual(['0', '0', '0', '0']);
  expect(screen.getByRole('status').textContent).toContain('No conflicts');
  fireEvent.change(search, { target: { value: 'SAMPLE-A' } });
  fireEvent.click(screen.getByRole('button', { name: /sample-a/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Acknowledge' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() => expect(counts()).toEqual(['0', '1', '0', '0']));
  expect(call).toHaveBeenCalledWith('applyConflictAction', { payload: {
    id: conflict.id, lock_version: conflict.lock_version, statement_hash: conflict.statement_hash, transition: 'ack',
  } });
  expect(call.mock.calls.filter(([action]) => action === 'applyConflictAction')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Close details' }));
  expect(screen.queryByRole('complementary')).toBeNull();
});

it('keeps the server URN filter across pages and resets the offset on a new lookup', async () => {
  const calls: object[] = [];
  const urn = 'urn:sample:one';
  render(<OntologyWorkbenchApp initialTab="crosswalk" initialUrn={urn} api={{
    async call<T>(action: string, input?: object) {
      if (action === 'session') return { actor: maker } as T;
      calls.push(input!);
      return { items: [], nextOffset: calls.length === 1 ? 30 : null } as T;
    },
  }} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  await screen.findByRole('table');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' urn:sample:two ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('table');
  expect(calls).toEqual([{ offset: 0, urn }, { offset: 30, urn }, { offset: 0, urn: 'urn:sample:two' }]);
});
