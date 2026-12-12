import { expect, it, vi } from 'vitest';
import { createViewerCache, createViewerDraftStore, isRequestCancellation } from '@soundworkbench/workbench-kit/viewer';
import { createDisplayIdentity } from '../src/client/display-identity';
import type { ShellBootstrap } from '../src/shared/registration';

function fixture() {
  const shell = createDisplayIdentity();
  const root = {};
  shell.claim(root);
  const session: ShellBootstrap = {
    viewerKey: 'one', roles: ['viewer'], defaultLandingPath: '/hub',
    domains: [{ id: 'hub', shortName: 'Hub', group: 'strategy', basePath: '/hub',
      menus: [{ key: 'review', label: 'Review', path: '/hub/review' }] }],
    preferences: { favorites: [], theme: 'system', defaultHome: null }, pending: { count: 0, items: [] },
  };
  let current = true;
  function publish(viewerKey: string) {
    current = true;
    shell.publish(root, {}, () => current, vi.fn(), { ...session, viewerKey });
    return shell.viewerV1.getSnapshot()!;
  }
  return { shell, root, session, publish, lose: () => { current = false; } };
}

it('exposes only a frozen bootstrap copy while confirmation holds', () => {
  const { shell, session, publish, lose } = fixture();
  expect(shell.viewerV1.getSnapshot()).toBeNull();
  const viewer = publish('one');
  expect(viewer.roles).toEqual(['viewer']);
  expect(viewer.permissions).toEqual(['/hub', '/hub/review']);
  expect(Object.isFrozen(viewer.bootstrap.domains[0]!.menus[0])).toBe(true);
  expect(Object.isFrozen(viewer.roles)).toBe(true);
  session.domains.length = 0;
  expect(viewer.bootstrap.domains).toHaveLength(1);
  expect(shell.viewerV1.getSnapshot()).toBe(viewer);
  lose();
  expect(shell.viewerV1.getSnapshot()).toBeNull();
  expect(viewer.signal.aborted).toBe(true);
  expect(viewer.isCurrent()).toBe(false);
});

it('serves stale data immediately while prefetch and mount share one refresh', async () => {
  const viewer = fixture().publish('one');
  const cache = createViewerCache<string>();
  await cache.refresh(viewer, 'rows', async () => 'before');
  const load = vi.fn(async () => 'after');
  const pending = cache.refresh(viewer, 'rows', load);
  expect(cache.get(viewer, 'rows')).toBe('before');
  expect(cache.refresh(viewer, 'rows', load)).toBe(pending);
  await pending;
  expect(load).toHaveBeenCalledOnce();
  expect(cache.get(viewer, 'rows')).toBe('after');
  await expect(cache.refresh(viewer, 'rows', async () => { throw Error('offline'); })).rejects.toThrow('offline');
  expect(cache.get(viewer, 'rows')).toBe('after');
});

it.each(['switch', 'logout', 'role', 'silent'])('clears every draft and rejects late cache fills after %s', async mode => {
  const { shell, root, publish, lose } = fixture();
  const first = publish('one');
  const cache = createViewerCache<string>();
  const drafts = createViewerDraftStore<string>();
  drafts.set(first, 'edit', 'unsaved');
  await cache.refresh(first, 'rows', async () => 'old');
  expect(drafts.get(shell.viewerV1.getSnapshot()!, 'edit')).toBe('unsaved');
  let release!: (value: string) => void;
  const late = cache.refresh(first, 'rows', () => new Promise<string>(done => { release = done; }));
  await Promise.resolve();
  if (mode === 'logout') shell.clear(root);
  if (mode === 'silent') {
    lose();
    expect(cache.get(first, 'rows')).toBeUndefined();
  }
  const next = publish(mode === 'switch' ? 'two' : 'one');
  expect(first.signal.aborted).toBe(true);
  expect(cache.get(next, 'rows')).toBeUndefined();
  expect(drafts.get(next, 'edit')).toBeUndefined();
  drafts.set(next, 'edit', 'new draft');
  drafts.set(first, 'edit', 'late draft');
  expect(drafts.get(first, 'edit')).toBeUndefined();
  expect(drafts.get(next, 'edit')).toBe('new draft');
  await cache.refresh(next, 'rows', async () => 'new');
  release('late');
  await expect(late).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  expect(cache.get(next, 'rows')).toBe('new');
  expect(cache.get(publish('one'), 'rows')).toBeUndefined();
});

it('discards work invalidated before dispatch and on explicit eviction', async () => {
  const viewer = fixture().publish('one');
  const cache = createViewerCache<string>();
  const load = vi.fn(async () => 'old');
  const read = cache.refresh(viewer, 'one', load);
  cache.clear(viewer);
  await expect(read).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  expect(load).not.toHaveBeenCalled();
  await cache.refresh(viewer, 'one', load);
  cache.delete(viewer, 'one');
  expect(cache.get(viewer, 'one')).toBeUndefined();
});

it('keeps HTTP failures distinct from a normal request cancellation', () => {
  for (const error of [{ name: 'AbortError' }, { code: 'ERR_CANCELED' }, new Error('canceled'), { __CANCEL__: true }]) {
    expect(isRequestCancellation(error)).toBe(true);
  }
  expect(isRequestCancellation({ response: { status: 403 }, message: 'canceled' })).toBe(false);
  expect(isRequestCancellation({ code: 'ECONNABORTED' })).toBe(false);
});
