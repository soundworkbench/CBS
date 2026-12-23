// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { computeQmsCapabilities } from '../src/shared/roles';
import { DEFAULT_QMS_RUNTIME_SETTINGS, type QmsRuntimeSettings } from '../src/shared/runtimeSettings';
import type { QmsInspectionAnalytics } from '../src/shared/types';
import { DashboardAnalyticsPanel } from '../src/client/pages/DashboardAnalyticsPanel';
import { DocumentsPage } from '../src/client/pages/DocumentsPage';
import { InspectionsPage } from '../src/client/pages/InspectionsPage';
import { RmaDrawer } from '../src/client/pages/RmaDrawer';
import { ScarPage } from '../src/client/pages/ScarPage';

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const live: QmsRuntimeSettings = {
  productLines: [{ code: 'ultrasonic', label: '超声' }],
  rmaSla: { exSafetyHours: 1, batchFailureHours: 2, singleUnitHours: 33, generalHours: 44 },
  scarVerification: { targetPassLots: 7 },
  inspectionRules: { ...DEFAULT_QMS_RUNTIME_SETTINGS.inspectionRules, minConfidenceLots: 9 },
  versions: { productLines: 1, rmaSla: 1, scarVerification: 1, inspectionRules: 1 },
};
const stats = {
  total: 6, passed: 6, passRatePct: 100, sampleQty: 60, defectQty: 0, yieldPct: 100, trustLevel: 'empirical_estimate',
} as const;
const analytics: QmsInspectionAnalytics = {
  ...stats, byStage: [], monthlyTrend: [], pareto: [],
  byProductLine: ['ultrasonic', 'daq', 'retired_line'].map(productLine => ({ productLine, ...stats })),
};
const capabilities = computeQmsCapabilities(['qms_admin']);
const empty = async () => ({ items: [], total: 0, page: 1, pageSize: 20 });

function serve(settings: () => Promise<Response>) {
  const request = vi.fn(async (url: string) => {
    if (url === '/api/qmsWorkbench:runtimeSettings') return settings();
    throw new Error('意外请求 ' + url);
  });
  vi.stubGlobal('fetch', request);
  return request;
}

function mountAll() {
  render(<DashboardAnalyticsPanel analyticsFetcher={async () => analytics} />);
  render(<RmaDrawer target="create" capabilities={capabilities} close={() => {}} refresh={() => {}} />);
  render(<ScarPage capabilities={capabilities} api={{ listScar: empty }} />);
}

describe('live QMS settings', () => {
  it('replaces the defaults in analytics, RMA registration and SCAR once loaded', async () => {
    serve(async () => Response.json(live));
    mountAll();
    await screen.findByText('超声');
    expect(screen.getByText('数采')).toBeTruthy();
    expect(screen.getByText('retired_line')).toBeTruthy();
    expect(screen.getByText(/少于 9 批/)).toBeTruthy();
    await screen.findByText(/SLA 33h/);
    await screen.findByText(/连续 7 批来料验证闭环/);
  });

  it.each([
    ['a failed request', async () => Response.json({ error: { code: 'X', message: '失败' } }, { status: 500 })],
    ['an incomplete payload', async () => Response.json({ productLines: [] })],
  ])('keeps the defaults after %s', async (_, settings) => {
    const request = serve(settings);
    mountAll();
    await screen.findByText(/少于 5 批/);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(screen.getByText(/SLA 72h/)).toBeTruthy();
    expect(screen.getByText(/连续 3 批来料验证闭环/)).toBeTruthy();
  });

  it('submits a line of the live catalog when the initial one is not offered', async () => {
    serve(async () => Response.json(live));
    const createInspection = vi.fn(async () => { throw new Error('已捕获'); });
    render(<InspectionsPage capabilities={capabilities} api={{ listInspections: empty, createInspection }} />);
    fireEvent.click(await screen.findByRole('button', { name: '登记检验批次' }));
    await screen.findAllByText('超声');
    const part = await screen.findByLabelText('物料编码');
    fireEvent.change(part, { target: { value: 'PART-A' } });
    fireEvent.change(screen.getByLabelText('批次号'), { target: { value: 'LOT-A' } });
    fireEvent.submit(part.closest('form')!);
    await waitFor(() => expect(createInspection).toHaveBeenCalledWith(expect.objectContaining({ productLine: 'ultrasonic' })));
  });

  it.each([
    ['follows late settings while the review cycle is untouched', undefined, '180'],
    ['keeps an edited review cycle when the settings arrive', '45', '45'],
    ['keeps a cleared review cycle when the settings arrive', '', ''],
  ])('%s', async (_, edited, expected) => {
    let resolve: (response: Response) => void = () => {};
    const settings = new Promise<Response>(done => { resolve = done; });
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url === '/api/qmsWorkbench:runtimeSettings' ? settings : Response.json(await empty())));
    render(<DocumentsPage capabilities={capabilities} />);
    fireEvent.click(screen.getByRole('button', { name: '新建受控文件' }));
    const cycle = await screen.findByLabelText<HTMLInputElement>('复审周期（天）');
    expect(cycle.value).toBe('365');
    if (edited !== undefined) fireEvent.change(cycle, { target: { value: edited } });
    await act(async () => {
      resolve(Response.json({ ...live, inspectionRules: { ...live.inspectionRules, defaultDocReviewCycleDays: 180 } }));
      await new Promise(done => setTimeout(done, 50));
    });
    expect(cycle.value).toBe(expected);
  });
});
