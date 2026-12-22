import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { WorkspaceState } from '../src/client/Workspace';

it('renders all four shared states and only shows the link after access is confirmed', () => {
  for (const state of ['loading', 'forbidden', 'error', 'empty'] as const) {
    const html = renderToStaticMarkup(<WorkspaceState state={state} title="今日聚焦" retry={() => {}} />);
    expect(html).toContain('sw-' + state);
    expect(html.includes('/blueprint/crm')).toBe(state === 'empty');
  }
});
