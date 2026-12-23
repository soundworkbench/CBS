// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PlmPart } from '../src/shared/plm';
import { PartImage } from '../src/client/plm-media/frame';
import { PartSpecCleansingDrawer } from '../src/client/plm-media/PartSpecCleansingDrawer';
import { PartImageUploadModal } from '../src/client/plm-media/PartImageUploadModal';

const parts = [1,2].map(id => ({
  sap:'P' + id, name:'Item ' + id, category:'电容', specDraft:{id,expected_lock_version:1,confidence:0.98},
})) as PlmPart[];
const callbacks = () => ({ onChanged: vi.fn(), onClose: vi.fn() });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('uses a local category icon for empty galleries without contacting an image host', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch',fetch);
  render(<PartImage part={parts[0]} />);
  const frame = screen.getByRole('img',{name:'暂无物料图片'}).parentElement!;
  expect([frame.style.width,frame.style.height]).toEqual(['48px','36px']);
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps local manual editing available with no catalog credentials', async () => {
  const fetch = vi.fn(async () => Response.json({ data: { items:[], revision:0,
    statuses:[{ provider:'digikey_v4',providerStatus:'unconfigured' }] } }));
  vi.stubGlobal('fetch',fetch);
  render(<PartSpecCleansingDrawer parts={parts.slice(0,1)} {...callbacks()} />);
  const provider = await screen.findByRole('button',{name:/Digi-Key v4.*未配置/});
  expect(provider.hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'手工录入'}));
  expect(screen.getByLabelText('规格')).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('shows the batch summaries and blocks self-review', async () => {
  vi.stubGlobal('fetch',vi.fn(async () => Response.json({data:{drafts:parts.map((p,i) => ({
    sap_code:p.sap, id:i+1, lock_version:1, own:i===1, spec_normalized:'Model ' + i,
  }))}})));
  render(<PartSpecCleansingDrawer parts={parts} {...callbacks()} />);
  await screen.findByText('Model 1');
  expect(screen.getByRole('button',{name:/一键核准/}).hasAttribute('disabled')).toBe(true);
  expect(screen.getByRole('alert').textContent).toContain('本人提交');
});

it('requires confirmation before batch upload and sends each filename with the proposed part code', async () => {
  const fetch = vi.fn(async () => Response.json({data:{results:[{filename:'P1.png',status:'created'}]}}));
  vi.stubGlobal('fetch',fetch);
  const cb = callbacks();
  const { container } = render(<PartImageUploadModal part={parts[0]} batch {...cb} />);
  const file = new File(['fixture'],'P1.png',{type:'image/png'});
  fireEvent.change(container.querySelector('input[type=file]')!,{target:{files:[file]}});
  expect(screen.getByRole('cell',{name:'P1'})).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'确认料号并上传'}));
  await waitFor(() => expect(cb.onChanged).toHaveBeenCalledTimes(1));
  expect(fetch).toHaveBeenCalledWith('/api/plmWorkbench:plmPartImageBatchImport',
    expect.objectContaining({body:expect.stringContaining('"sap_code":"P1"')}));
});
