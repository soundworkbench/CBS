// @vitest-environment jsdom
import { chooseOption } from './rd-select';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  IntelSignalListResponse,
  IntelSignalRecord,
} from '../src/shared/intel-intake/index';
import {
  createIntelIntakeApi,
  IntelIntakeApiError,
  IntelIntakePanel,
  type IntelIntakeApiClient,
} from '../src/client/intel-intake/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

function setNativeValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  act(() => {
    const proto =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    descriptor?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function makeFixtureList(): IntelSignalListResponse {
  const highSignal: IntelSignalRecord = {
    id: 10,
    signal_code: 'INT-010',
    external_uid: 'IC-010',
    source_channel: 'insight_center_mcp',
    product_line: 'IM',
    category: 'competitor_move',
    title: '竞品发布 128 通道防护光学成像仪',
    summary: '主打 200 米远距检漏与 ATEX 防护认证',
    source_url: 'https://insight.example.com/items/10',
    score_strategic: 5,
    score_revenue: 4,
    score_urgency: 4,
    score_effort: 2,
    weighted_score: 87,
    status: 'shortlisted',
    linked_requirement_id: null,
    linked_project_id: null,
    lock_version: 2,
    created_by_name: 'PDT经理',
    created_at: '2026-12-10T01:00:00.000Z',
    updated_at: '2026-12-10T02:00:00.000Z',
  };

  const convertedSignal: IntelSignalRecord = {
    id: 11,
    signal_code: 'INT-011',
    external_uid: null,
    source_channel: 'customer_voc',
    product_line: 'EL',
    category: 'customer_pain',
    title: '基础验证探头低温漂移优化',
    summary: '北方矿区 -30C 启动灵敏度衰减',
    source_url: null,
    score_strategic: 3,
    score_revenue: 4,
    score_urgency: 3,
    score_effort: 3,
    weighted_score: 67,
    status: 'converted_req',
    linked_requirement_id: 501,
    linked_project_id: null,
    lock_version: 3,
    created_by_name: '研发工程师',
    created_at: '2026-12-09T01:00:00.000Z',
    updated_at: '2026-12-10T03:00:00.000Z',
  };

  return {
    rows: [highSignal, convertedSignal],
    total: 2,
    page: 1,
    pageSize: 50,
    avgWeightedScore: 77,
    countsByStatus: {
      new: 0,
      triaging: 0,
      shortlisted: 1,
      converted_req: 1,
      converted_project: 0,
      parked: 0,
    },
    countsByProductLine: { EL: 1, IM: 1, DA: 0, SHARED: 0 },
  };
}

describe('Wave 4 Lane L: IntelIntakePanel & API Client (JSDOM)', () => {
  it('enforces zero antd imports, <550 lines per .tsx, and zero colored border-left stripes', async () => {
    const clientDir = path.resolve(__dirname, '../src/client/intel-intake');
    const files = fs.readdirSync(clientDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    for (const f of files) {
      const content = fs.readFileSync(path.join(clientDir, f), 'utf8');
      expect(content, `${f} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      if (f.endsWith('.tsx')) {
        const lineCount = content.split(/\r?\n/).length;
        expect(lineCount, `${f} must be strictly < 550 lines`).toBeLessThan(550);
      }
    }

    const fixture = makeFixtureList();
    const api: IntelIntakeApiClient = {
      listSignals: vi.fn(async () => fixture),
      upsertSignal: vi.fn(),
      scoreSignal: vi.fn(),
      convertSignal: vi.fn(),
      syncFromInsightCenter: vi.fn(),
    };

    await act(async () => {
      root.render(<IntelIntakePanel api={api} />);
    });

    const allNodes = container.querySelectorAll<HTMLElement>('*');
    for (const node of allNodes) {
      const inlineStyle = node.getAttribute('style') ?? '';
      expect(inlineStyle).not.toMatch(/border-left\s*:/i);
    }

    // Single deep-purple primary CTA (Plus icon + label, never duplicate "+ +")
    const createBtn = container.querySelector<HTMLButtonElement>('[data-testid="btn-create-intel"]');
    expect(createBtn).toBeTruthy();
    expect(createBtn?.querySelector('svg')).toBeTruthy();
    expect(createBtn?.textContent?.trim()).toBe('录入情报/创意');
    expect(createBtn?.textContent).not.toContain('+ +');
    expect(createBtn?.textContent).not.toMatch(/^\s*\+/);
    expect(createBtn?.getAttribute('style')).toContain('--cs-brand');
  });

  it('supports filtering, honest sync degradation notice, inline slider scoring, and one-click requirement conversion', async () => {
    const fixture = makeFixtureList();
    const toasts: string[] = [];

    const api: IntelIntakeApiClient = {
      listSignals: vi.fn(async () => fixture),
      upsertSignal: vi.fn(async (input) => ({
        ...fixture.rows[0]!,
        id: 12,
        signal_code: 'INT-012',
        title: input.title,
      })),
      scoreSignal: vi.fn(async (input) => ({
        ...fixture.rows[0]!,
        score_strategic: input.score_strategic,
        score_revenue: input.score_revenue,
        score_urgency: input.score_urgency,
        score_effort: input.score_effort,
        weighted_score: 100,
        lock_version: 3,
      })),
      convertSignal: vi.fn(async (input) => ({
        signal: {
          ...fixture.rows[0]!,
          status: 'converted_req' as const,
          linked_requirement_id: 777,
          lock_version: 3,
        },
        target_type: input.target_type,
        requirement: {
          id: 777,
          req_no: 'RTM-009',
          title: fixture.rows[0]!.title,
          product_id: 'IM',
          status: 'in_progress',
        },
        project_pool_marked: false,
      })),
      syncFromInsightCenter: vi.fn(async () => ({
        configured: false,
        mode: 'remote' as const,
        synced: 0,
        created: 0,
        updated: 0,
        skipped: 0,
        endpoint_host: null,
        message: '未配置上游洞察中心只读端点（INSIGHT_CENTER_ENDPOINT），未拉取外部数据',
        signals: [],
      })),
    };

    await act(async () => {
      root.render(<IntelIntakePanel api={api} onToast={(m) => toasts.push(m)} />);
    });

    // Verify rendered descending score order
    await waitFor(() => {
      expect(container.querySelector('[data-testid="intel-score-10"]')?.textContent).toBe('87.0');
      expect(container.querySelector('[data-testid="intel-score-11"]')?.textContent).toBe('67.0');
    });

    // Filter by product_line triggers API call
    const lineSelect = container.querySelector<HTMLButtonElement>('[data-testid="filter-product-line"]')!;
    await chooseOption(lineSelect, 'IM');
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.listSignals).toHaveBeenLastCalledWith(
      expect.objectContaining({ product_line: 'IM' }),
    );

    // Click sync -> honest unconfigured notice rendered
    const syncBtn = container.querySelector<HTMLButtonElement>('[data-testid="btn-sync-insight-center"]')!;
    await act(async () => {
      syncBtn.click();
    });
    expect(container.querySelector('[data-testid="intel-sync-notice"]')?.textContent).toContain(
      '未配置上游洞察中心只读端点',
    );

    // Expand row 10 -> adjust inline sliders -> live score updates -> save score
    const expandBtn = container.querySelector<HTMLButtonElement>('[data-testid="btn-expand-10"]')!;
    await act(async () => {
      expandBtn.click();
    });
    const revSlider = container.querySelector<HTMLInputElement>('[data-testid="slider-revenue-10"]')!;
    const urgSlider = container.querySelector<HTMLInputElement>('[data-testid="slider-urgency-10"]')!;
    const effSlider = container.querySelector<HTMLInputElement>('[data-testid="slider-effort-10"]')!;
    setNativeValue(revSlider, '5');
    setNativeValue(urgSlider, '5');
    setNativeValue(effSlider, '1');
    expect(container.querySelector('[data-testid="live-score-10"]')?.textContent).toBe('100.0');

    const saveScoreBtn = container.querySelector<HTMLButtonElement>('[data-testid="btn-save-score-10"]')!;
    await act(async () => {
      saveScoreBtn.click();
    });
    expect(api.scoreSignal).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 10,
        score_strategic: 5,
        score_revenue: 5,
        score_urgency: 5,
        score_effort: 1,
        expected_lock_version: 2,
      }),
    );

    // Click one-click convert to PLM requirement
    const convertBtn = container.querySelector<HTMLButtonElement>('[data-testid="btn-convert-req-10"]')!;
    await act(async () => {
      convertBtn.click();
    });
    expect(api.convertSignal).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 10,
        target_type: 'requirement',
        expected_lock_version: 2,
      }),
    );
    expect(toasts.some((t) => t.includes('RTM-009'))).toBe(true);

    // Already converted row 11 has disabled convert button
    const expand11 = container.querySelector<HTMLButtonElement>('[data-testid="btn-expand-11"]')!;
    await act(async () => {
      expand11.click();
    });
    const convertBtn11 = container.querySelector<HTMLButtonElement>('[data-testid="btn-convert-req-11"]')!;
    expect(convertBtn11.disabled).toBe(true);
  });

  it('opens create modal and submits new intel signal', async () => {
    const fixture = makeFixtureList();
    const api: IntelIntakeApiClient = {
      listSignals: vi.fn(async () => fixture),
      upsertSignal: vi.fn(async (input) => ({
        ...fixture.rows[0]!,
        id: 99,
        signal_code: 'INT-099',
        title: input.title,
      })),
      scoreSignal: vi.fn(),
      convertSignal: vi.fn(),
      syncFromInsightCenter: vi.fn(),
    };

    await act(async () => {
      root.render(<IntelIntakePanel api={api} />);
    });

    const createBtn = container.querySelector<HTMLButtonElement>('[data-testid="btn-create-intel"]')!;
    await act(async () => {
      createBtn.click();
    });

    const titleInput = container.querySelector<HTMLInputElement>('#intel-title')!;
    setNativeValue(titleInput, '新光学相机快拆电池创意');

    const submitBtn = container.querySelector<HTMLButtonElement>('form button[type="submit"]')!;
    await act(async () => {
      submitBtn.click();
    });

    expect(api.upsertSignal).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '新光学相机快拆电池创意',
      }),
    );
  });

  it('createIntelIntakeApi handles APIClientLike requests and structured errors', async () => {
    const requestMock = vi
      .fn()
      .mockResolvedValueOnce({ data: { data: makeFixtureList() } })
      .mockRejectedValueOnce({
        response: { status: 409, data: { error: { code: 'INTEL_ALREADY_CONVERTED', message: '已转化' } } },
      });
    const api = createIntelIntakeApi({ request: requestMock } as any);

    const list = await api.listSignals({ product_line: 'IM' });
    expect(list.total).toBe(2);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'plmWorkbench:intelSignalsList', method: 'get' }),
    );

    await expect(
      api.convertSignal({ id: 10, target_type: 'requirement', expected_lock_version: 1 }),
    ).rejects.toBeInstanceOf(IntelIntakeApiError);
  });
});
