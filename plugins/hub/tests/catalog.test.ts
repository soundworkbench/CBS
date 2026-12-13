import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import type { ActionContext } from '@nocobase/server';
import { createActions } from '../src/server/actions.js';
import { scanForPii } from '../src/server/privacy.js';
import { directory, findEntries } from '../src/shared/directory.js';

const sample = { id: 'one', name: 'Delivery', group: 'Team' };
it('normalizes catalog search and rejects duplicate ids', () => {
  expect(findEntries(directory([sample]), ' Ｔeam ')).toEqual([sample]);
  expect(() => directory([sample, sample])).toThrow();
});
it('rejects unknown progress keys and personal labels before registration', () => {
  expect(() => createActions([sample], { unknown: 'Pending' })).toThrow();
  expect(() => createActions([{ ...sample, name: 'demo@example.org' }], {})).toThrow();
});
it.each([{ employeeId: 1 }, { nested: [{ email: '' }] }, 'demo@example.org'])('detects contact data recursively', input => {
  expect(scanForPii(input).length).toBeGreaterThan(0);
});
it('denies all reads without a member and returns only catalog labels to search', async () => {
  const actions = createActions([sample], {});
  for (const read of Object.values(actions)) {
    const ctx = { state: {} } as unknown as ActionContext;
    await read(ctx, vi.fn());
    expect(ctx.status).toBe(401);
    expect(ctx.body).toBeUndefined();
  }
  const ctx = { state: { currentUser: { id: 1 } }, action: { params: { q: 'delivery' } } } as unknown as ActionContext;
  await actions.shellSearch(ctx, vi.fn());
  expect(ctx.body).toEqual([{ id: 'one', label: 'Delivery', detail: 'Team', path: '/hub?module=one' }]);
});
it('gets UI and icons from the shell through AMD', () => {
  const define = Object.assign(vi.fn(), { amd: true });
  runInNewContext(readFileSync('dist/client/index.js', 'utf8'), { define });
  expect(define).toHaveBeenCalledWith('@soundworkbench/plugin-hub-workbench',
    ['react', 'react-dom', '@nocobase/client', '@soundworkbench/workbench-kit', 'lucide-react'], expect.any(Function));
});
