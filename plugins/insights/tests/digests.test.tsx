// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { expect, it, vi } from 'vitest';
import { InsightsRuntime, type ApiClient } from '../src/client/api';
import { Digests } from '../src/client/digests';
import type { DigestEdition } from '../src/shared/digests';

it('lets an administrator select and save an older generated issue alongside a locked upstream issue', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const makeEdition = (day: number, origin: DigestEdition['origin']): DigestEdition => ({
    edition_key: 'daily:2026-12-0' + day, kind: 'daily', period_label: '2026-12-0' + day,
    issue_no: day, published_at: '2026-12-0' + day + 'T09:00:00+08:00', origin,
    highlights_json: [{ title: '设备快讯 ' + day }], sections_json: [], item_count: 1, source_count: 1, read_minutes: 1,
  });
  const editions = [makeEdition(3, 'generated'), makeEdition(2, 'generated'), makeEdition(1, 'upstream')];
  const request = vi.fn<ApiClient['request']>(async ({ params, method }) => {
    if (method === 'post') return { data: { data: { edition_key: editions[1].edition_key } } };
    const key = (params as { editionKey?: string }).editionKey;
    return { data: { data: {
      issues: editions, edition: key ? editions.find((edition) => edition.edition_key === key) : editions[0], canGenerate: true,
    } } };
  });
  const target = document.body.appendChild(document.createElement('div'));
  const root = createRoot(target);
  const select = (day: number) => [...target.querySelectorAll<HTMLButtonElement>('.cry-ins-issue-button')]
    .find((button) => button.textContent?.includes('设备快讯 ' + day))!;
  const save = () => target.querySelector<HTMLButtonElement>('.cry-ins-edition-stamp button');
  try {
    await act(async () => root.render(<InsightsRuntime.Provider value={{
      api: { request }, location: () => '/insights/digests', subscribe: () => () => {}, navigate: () => {},
    }}><Digests params={new URLSearchParams()} /></InsightsRuntime.Provider>));
    const toolbar = target.querySelector('[data-slot="table-toolbar"]')!;
    expect(toolbar.querySelector('[data-slot="table-toolbar-footer"]')?.textContent).toContain('共 3 期');
    const input = toolbar.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '设备快讯 1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(target.querySelectorAll('.cry-ins-issue-button')).toHaveLength(1);
    await act(async () => { select(1).click(); });
    expect(save()).toBeNull();
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('.sw-table-actions button')!.click(); });
    expect(input.value).toBe('');
    await act(async () => { select(2).click(); });
    expect(save()?.textContent).toBe('保存刊期');
    await act(async () => { save()!.click(); });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'insightsWorkbench:generateDigest', method: 'post', data: { kind: 'daily', period: '2026-12-02' },
    }));
    expect(target.querySelector('[role="status"]')?.textContent).toBe('已保存刊期');
  } finally {
    await act(async () => root.unmount());
    target.remove();
    vi.unstubAllGlobals();
  }
});
