// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { expect, it, vi } from 'vitest';
import { ShareButton } from '../src/client/components';

it('copies a redacted news excerpt and preserves the public title and deep link', async () => {
  const contact = ['alice', 'wang'].join(' ');
  const marker = ['fixture', 'credential', 'marker'].join('-');
  const mobile = ['139', '0000', '0000'].join('/');
  const basic = btoa(['fixture', 'clipboard-marker'].join(':'));
  const excerpt = `公开摘要；contact ${contact}；Bearer ${marker}；cih_${marker}；${mobile}；Authorization: Basic ${basic}；Basic ${basic}`;
  const writeText = vi.fn(async (_value: string) => {});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const target = document.body.appendChild(document.createElement('div'));
  const root = createRoot(target);
  try {
    await act(async () => root.render(<ShareButton row={{
      id: '1', section: 'news', sourceId: 'fixture-story', nodeType: null, changedAt: null, hasImage: false,
      payload: { title: '石油化工、燃气与矿业', summary: excerpt, sourceName: 'Contact ExampleLab ModelSuite Support' },
    }} />));
    await act(async () => { target.querySelector('button')!.click(); });
    expect(writeText).toHaveBeenCalledTimes(1);
    const [[copied]] = writeText.mock.calls;
    expect(copied).toContain('石油化工、燃气与矿业');
    expect(copied).toContain('Contact ExampleLab ModelSuite Support');
    expect(copied).toContain('/insights/news?sourceId=fixture-story');
    for (const value of [contact, marker, mobile, 'Bearer', 'cih_', 'Basic', basic]) expect(copied).not.toContain(value);
    expect(target.querySelector('[role=status]')?.textContent).toBe('已复制');
  } finally {
    await act(async () => root.unmount());
    target.remove();
    vi.unstubAllGlobals();
  }
});
