// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ApiContext, planningApi } from '../src/client/api';
import { ProductsPanel } from '../src/client/panels/Products';

afterEach(cleanup);

it('shows CBBs found by shared search on the fallback shelf with real AG Grid filtering', async () => {
  const item = { sap: null, category: '规划基线', grade: '规划', finished: null, boms: null };
  const shelf = {
    available: false, items: [
      { ...item, id: 'CBB-1', name: '旧部件' },
      { ...item, id: 'CBB-2', name: '另一个部件' },
    ],
  };
  const api = planningApi({ request: async () => ({ data: { data: shelf } }) });
  const view = (q: string) => <ApiContext.Provider value={api}>
    <ProductsPanel path="/planning/products/catalog/cbb" params={new URLSearchParams({ q })} />
  </ApiContext.Provider>;
  const { rerender } = render(view('CBB-1'));
  expect(await screen.findByText('旧部件')).toBeTruthy();
  expect(screen.queryByText('另一个部件')).toBeNull();

  rerender(view('CBB-2'));
  expect(await screen.findByText('另一个部件')).toBeTruthy();
  expect(screen.queryByText('旧部件')).toBeNull();

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '旧部件' } });
  expect(await screen.findByText('旧部件')).toBeTruthy();
  await waitFor(() => expect(screen.queryByText('另一个部件')).toBeNull());
});
