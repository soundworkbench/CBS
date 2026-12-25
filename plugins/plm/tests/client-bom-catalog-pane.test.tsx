// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlmBomCatalogTree } from '../src/shared/plm/bom-catalog';
import { PlmBomCatalogPane } from '../src/client/plm/PlmBomCatalogPane';
import { PLM_EBOM_MODE_OPTIONS, PlmEbomModeBar } from '../src/client/plm/PlmEbomModeSection';
import { PLM_UI_CSS } from '../src/client/plm/plm-ui.theme';
import * as api from '../src/client/plm/plmApi';

vi.mock('../src/client/plm/plmApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/client/plm/plmApi')>(),
  fetchPlmBomCatalogTree: vi.fn(),
}));

function makeCatalog(overrides: Partial<PlmBomCatalogTree> = {}): PlmBomCatalogTree {
  return {
    shortcuts: [
      { id: 'all', key: 'all', label: '全部正式 BOM', keywords: ['9001', '9003'], count: 12, hitCount: 12 },
      { id: 'finished', key: 'finished', label: '整机成品', keywords: ['9001'], count: 5, hitCount: 5 },
      { id: 'pcba_semi', key: 'pcba_semi', label: 'PCBA 与半成品', keywords: ['9003'], count: 7, hitCount: 7 },
      { id: 'shortcut:drafts', key: 'drafts', label: '研发草稿 BOM', keywords: ['drafts'], count: 3, hitCount: 3 },
    ],
    groups: [
      {
        id: '9001',
        label: '整机成品',
        keywords: ['9001', '整机成品'],
        count: 5,
        hitCount: 5,
        children: [
          { id: 'line:9001:L1', label: '防爆通信终端', keywords: ['L1'], count: 5, hitCount: 5 },
        ],
      },
      {
        id: 'drafts',
        label: '研发草稿 BOM',
        keywords: ['drafts', '研发草稿 BOM'],
        count: 3,
        hitCount: 3,
        children: [
          { id: 'draft:101', label: 'DBOM-001 · 样机草稿', keywords: ['DBOM-001'], count: 1, hitCount: 1 },
        ],
      },
    ],
    items: [
      {
        bomKey: '5010001001-1000-01',
        productId: '5010001001',
        productName: '防爆主机 A1',
        sapCode: '5010001001',
        productType: '9001',
        plant: '1000',
        baseRev: '01',
        lineCount: 28,
        dataSource: 'sap_live',
        isDraft: false,
        draftBomId: null,
        draftStatus: null,
      },
      {
        bomKey: 'DBOM-001',
        productId: 'DBOM-001',
        productName: 'NPI 样机草稿 BOM',
        sapCode: null,
        productType: null,
        plant: null,
        baseRev: 'EVT-0.2',
        lineCount: 14,
        dataSource: 'draft',
        isDraft: true,
        draftBomId: 101,
        draftStatus: 'promoted_to_sap',
      },
    ],
    total: 25,
    page: 1,
    pageSize: 20,
    treeCounts: { all: 12, finished: 5, pcba_semi: 7, drafts: 3, '9001': 5 },
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(window, 'innerWidth', { value: 1440, writable: true, configurable: true });
});

afterEach(() => {
  cleanup();
});

describe('PlmBomCatalogPane', () => {
  it('renders CategoryTreeSidebar shortcuts, groups, BOM parent list and keeps search input strictly inside sidebar slot', async () => {
    vi.mocked(api.fetchPlmBomCatalogTree).mockResolvedValue(makeCatalog());
    const onSelectBom = vi.fn();
    const onSelectDraft = vi.fn();

    const { container } = render(
      <PlmBomCatalogPane
        bomSelection={{ productId: '5010001001', bomKey: '5010001001-1000-01' }}
        onSelectBom={onSelectBom}
        onSelectDraft={onSelectDraft}
      />,
    );

    expect(await screen.findByText('防爆主机 A1')).toBeTruthy();
    expect(screen.getByText('NPI 样机草稿 BOM')).toBeTruthy();
    expect(screen.getByText('已转 SAP 正式')).toBeTruthy();

    // Only built-in search inside [data-slot="category-tree-sidebar"], zero extra search inputs
    const allSearchInputs = Array.from(container.querySelectorAll('input[type="search"]'));
    expect(allSearchInputs).toHaveLength(1);
    expect(allSearchInputs[0]?.closest('[data-slot="category-tree-sidebar"]')).toBeTruthy();

    // Clicking formal BOM calls onSelectBom
    fireEvent.click(container.querySelector('[data-plm-bom-item="5010001001"]')!);
    expect(onSelectBom).toHaveBeenCalledWith({
      mode: 'sap',
      productId: '5010001001',
      material: '5010001001',
      plant: '1000',
      bomKey: '5010001001-1000-01',
      label: '防爆主机 A1',
    });

    // Clicking draft BOM calls onSelectDraft
    fireEvent.click(container.querySelector('[data-plm-bom-item="DBOM-001"]')!);
    expect(onSelectDraft).toHaveBeenCalledWith(
      expect.objectContaining({ isDraft: true, draftBomId: 101, draftStatus: 'promoted_to_sap' }),
    );
  });

  it('uses hitCount without fallback during search and guards stale responses via AbortController', async () => {
    const first = deferred<PlmBomCatalogTree>();
    const second = deferred<PlmBomCatalogTree>();
    const signals: Array<AbortSignal | undefined> = [];

    vi.mocked(api.fetchPlmBomCatalogTree)
      .mockResolvedValueOnce(makeCatalog())
      .mockImplementationOnce((_params, opts) => {
        signals.push(opts?.signal);
        return first.promise;
      })
      .mockImplementationOnce((_params, opts) => {
        signals.push(opts?.signal);
        return second.promise;
      });

    const { container } = render(
      <PlmBomCatalogPane
        bomSelection={{ productId: '' }}
        onSelectBom={vi.fn()}
        onSelectDraft={vi.fn()}
      />,
    );

    await screen.findByText('防爆主机 A1');

    const searchInput = container.querySelector<HTMLInputElement>(
      '[data-slot="category-tree-sidebar"] input[type="search"]',
    )!;

    // Trigger first search ("OLD")
    fireEvent.change(searchInput, { target: { value: 'OLD' } });
    await waitFor(() => expect(api.fetchPlmBomCatalogTree).toHaveBeenCalledTimes(2));

    // Trigger second search ("5010") before first resolves -> aborts first
    fireEvent.change(searchInput, { target: { value: '5010' } });
    await waitFor(() => expect(api.fetchPlmBomCatalogTree).toHaveBeenCalledTimes(3));
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    // Resolve second (latest) with hitCount distinct from count
    await act(async () => {
      second.resolve(
        makeCatalog({
          shortcuts: [
            { id: 'all', key: 'all', label: '全部正式 BOM', keywords: ['9001'], count: 12, hitCount: 1 },
            { id: 'finished', key: 'finished', label: '整机成品', keywords: ['9001'], count: 5, hitCount: 1 },
            { id: 'pcba_semi', key: 'pcba_semi', label: 'PCBA 与半成品', keywords: ['9003'], count: 7, hitCount: 0 },
            { id: 'shortcut:drafts', key: 'drafts', label: '研发草稿 BOM', keywords: ['drafts'], count: 3, hitCount: 0 },
          ],
          items: [
            {
              bomKey: '5010999999-1000-01',
              productId: '5010999999',
              productName: '最新命中整机',
              sapCode: '5010999999',
              productType: '9001',
              plant: '1000',
              baseRev: '02',
              lineCount: 9,
              dataSource: 'sap_live',
              isDraft: false,
              draftBomId: null,
              draftStatus: null,
            },
          ],
          total: 1,
        }),
      );
    });
    expect(await screen.findByText('最新命中整机')).toBeTruthy();

    // Resolving stale first request MUST NOT overwrite latest result
    await act(async () => {
      first.resolve(
        makeCatalog({
          items: [
            {
              bomKey: 'STALE-01',
              productId: 'STALE-01',
              productName: '过期旧结果',
              sapCode: 'STALE-01',
              productType: '9001',
              plant: '1000',
              baseRev: '01',
              lineCount: 1,
              dataSource: 'sap_live',
              isDraft: false,
              draftBomId: null,
              draftStatus: null,
            },
          ],
          total: 1,
        }),
      );
    });
    expect(screen.getByText('最新命中整机')).toBeTruthy();
    expect(screen.queryByText('过期旧结果')).toBeNull();
  });

  it('supports pagination and collapse/expand toggle', async () => {
    vi.mocked(api.fetchPlmBomCatalogTree).mockResolvedValue(makeCatalog({ total: 45, page: 1, pageSize: 20 }));

    const { container } = render(
      <PlmBomCatalogPane
        bomSelection={{ productId: '' }}
        onSelectBom={vi.fn()}
        onSelectDraft={vi.fn()}
      />,
    );

    await screen.findByText('防爆主机 A1');
    expect(container.querySelector('[data-plm-bom-catalog-pager="true"]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '下一页 BOM' }));
    await waitFor(() =>
      expect(api.fetchPlmBomCatalogTree).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, pageSize: 20 }),
        expect.any(Object),
      ),
    );

    // Collapse hides BOM parent list; expand brings it back
    fireEvent.click(screen.getByRole('button', { name: '收起BOM 目录' }));
    expect(container.querySelector('[data-plm-bom-catalog-list="true"]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '展开BOM 目录' }));
    expect(container.querySelector('[data-plm-bom-catalog-list="true"]')).toBeTruthy();
  });

  it('switches to draft mode when clicking 研发草稿 BOM shortcut even with zero drafts', async () => {
    const emptyDraftCatalog = makeCatalog({
      shortcuts: [
        { id: 'all', key: 'all', label: '全部正式 BOM', keywords: ['9001'], count: 1, hitCount: 1 },
        { id: 'shortcut:drafts', key: 'drafts', label: '研发草稿 BOM', keywords: ['drafts'], count: 0, hitCount: 0 },
      ],
      groups: [
        { id: '9001', label: '整机成品', keywords: ['9001'], count: 1, hitCount: 1, children: [] },
      ],
      items: [],
      total: 0,
      treeCounts: { all: 1, drafts: 0 },
    });
    vi.mocked(api.fetchPlmBomCatalogTree).mockResolvedValue(emptyDraftCatalog);
    const onSelectDraft = vi.fn();

    const { container } = render(
      <PlmBomCatalogPane
        bomSelection={{ productId: '5010001001' }}
        onSelectBom={vi.fn()}
        onSelectDraft={onSelectDraft}
      />,
    );

    const draftButtons = await screen.findAllByText('研发草稿 BOM');
    expect(draftButtons).toHaveLength(1);

    // Click shortcut:drafts -> switches to draft mode even when 0 drafts exist
    fireEvent.click(draftButtons[0]!);
    expect(onSelectDraft).toHaveBeenCalledTimes(1);

    // Empty state also exposes outline trigger to re-enter draft editor
    const openBtn = await waitFor(() => {
      const btn = container.querySelector<HTMLButtonElement>('[data-plm-open-draft-editor="true"]');
      expect(btn).toBeTruthy();
      return btn!;
    });
    fireEvent.click(openBtn);
    expect(onSelectDraft).toHaveBeenCalledTimes(2);
  });

  it('auto-collapses BOM catalog sidebar on narrow viewports (< 1360px) and uses 220px width when expanded', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, writable: true, configurable: true });
    vi.mocked(api.fetchPlmBomCatalogTree).mockResolvedValue(makeCatalog());

    const { container } = render(
      <PlmBomCatalogPane
        bomSelection={{ productId: '5010001001' }}
        onSelectBom={vi.fn()}
        onSelectDraft={vi.fn()}
      />,
    );

    const aside = container.querySelector<HTMLElement>('[data-plm-bom-catalog="true"]')!;
    expect(aside.dataset.collapsed).toBe('true');
    expect(aside.style.width).toBe('44px');

    fireEvent.click(screen.getByRole('button', { name: '展开BOM 目录' }));
    expect(aside.dataset.collapsed).toBeUndefined();
    expect(aside.style.width).toBe('220px');
  });

  it('omits isolated v when baseRev is whitespace or dash and applies semantic .plm-bom-catalog-* classes', async () => {
    vi.mocked(api.fetchPlmBomCatalogTree).mockResolvedValue(
      makeCatalog({
        items: [
          {
            bomKey: '9001000002-1101',
            productId: '9001000002',
            productName: '防爆对讲终端（空白版本）',
            sapCode: '9001000002',
            productType: '9001',
            plant: '1101',
            baseRev: ' ',
            lineCount: 120,
            dataSource: 'sap_live',
            isDraft: false,
            draftBomId: null,
            draftStatus: null,
          },
          {
            bomKey: '9001000003-1101',
            productId: '9001000003',
            productName: '防爆对讲终端（占位短横）',
            sapCode: '9001000003',
            productType: '9001',
            plant: '1101',
            baseRev: '—',
            lineCount: 42,
            dataSource: 'sap_live',
            isDraft: false,
            draftBomId: null,
            draftStatus: null,
          },
          {
            bomKey: '9001000004-1101-02',
            productId: '9001000004',
            productName: '防爆对讲终端（正式版本）',
            sapCode: '9001000004',
            productType: '9001',
            plant: '1101',
            baseRev: ' 02 ',
            lineCount: 18,
            dataSource: 'sap_live',
            isDraft: false,
            draftBomId: null,
            draftStatus: null,
          },
        ],
        total: 45,
        page: 1,
        pageSize: 20,
      }),
    );

    const { container } = render(
      <PlmBomCatalogPane
        bomSelection={{ productId: '9001000002', bomKey: '9001000002-1101' }}
        onSelectBom={vi.fn()}
        onSelectDraft={vi.fn()}
      />,
    );

    expect(await screen.findByText('防爆对讲终端（空白版本）')).toBeTruthy();

    // Semantic class names on list, items, title, meta, pager
    expect(container.querySelector('.plm-bom-catalog-list')).toBeTruthy();
    expect(container.querySelector('.plm-bom-catalog-pager')).toBeTruthy();

    const blankRevBtn = container.querySelector<HTMLButtonElement>('[data-plm-bom-item="9001000002"]')!;
    expect(blankRevBtn.classList.contains('plm-bom-catalog-item')).toBe(true);
    expect(blankRevBtn.classList.contains('plm-bom-catalog-item--active')).toBe(true);
    expect(blankRevBtn.querySelector('.plm-bom-catalog-title')?.textContent).toBe('防爆对讲终端（空白版本）');

    const blankRevMeta = blankRevBtn.querySelector('.plm-bom-catalog-meta')!;
    expect(blankRevMeta).toBeTruthy();
    expect(blankRevMeta.querySelector('.plm-bom-catalog-code')?.textContent).toBe('9001000002');
    const blankSpans = Array.from(blankRevMeta.querySelectorAll('span')).map((el) => el.textContent?.trim());
    expect(blankSpans).toEqual(['9001000002', '工厂 1101', '120 行']);
    expect(blankSpans.some((t) => t === 'v' || t?.startsWith('v'))).toBe(false);

    // Dash baseRev also omitted
    const dashRevBtn = container.querySelector<HTMLButtonElement>('[data-plm-bom-item="9001000003"]')!;
    expect(dashRevBtn.classList.contains('plm-bom-catalog-item')).toBe(true);
    expect(dashRevBtn.classList.contains('plm-bom-catalog-item--active')).toBe(false);
    const dashSpans = Array.from(dashRevBtn.querySelectorAll('.plm-bom-catalog-meta span')).map((el) =>
      el.textContent?.trim(),
    );
    expect(dashSpans).toEqual(['9001000003', '工厂 1101', '42 行']);

    // Valid baseRev is trimmed and rendered as v02
    const validRevBtn = container.querySelector<HTMLButtonElement>('[data-plm-bom-item="9001000004"]')!;
    const validSpans = Array.from(validRevBtn.querySelectorAll('.plm-bom-catalog-meta span')).map((el) =>
      el.textContent?.trim(),
    );
    expect(validSpans).toEqual(['9001000004', '工厂 1101', 'v02', '18 行']);
  });

  it('uses L0-L3 frameless 1px hairline sidebar CSS matching CollectionView without card box framing', () => {
    expect(PLM_UI_CSS).toMatch(
      /\.cry-rd-root\s+\.plm-bom-catalog-pane\s*\{[^}]*border:\s*0;[^}]*border-inline-end:\s*1px solid[^;]+;[^}]*border-radius:\s*0;[^}]*background:\s*transparent;/s,
    );
    expect(PLM_UI_CSS).toMatch(
      /\.cry-rd-root\s+\.plm-bom-catalog-header\s*\{[^}]*background:\s*transparent;/s,
    );
    expect(PLM_UI_CSS).toMatch(
      /\.cry-rd-root\s+\.plm-bom-catalog-item\s*\{[^}]*background:\s*transparent;/s,
    );
  });
});

describe('PlmEbomModeBar', () => {
  it('renders strictly 4 symmetric tabs with labels <= 5 chars', () => {
    expect(PLM_EBOM_MODE_OPTIONS).toHaveLength(4);
    expect(PLM_EBOM_MODE_OPTIONS.map((o) => o.label)).toEqual([
      '结构树',
      '替代料',
      '固件清单',
      '成本与风险',
    ]);
    for (const opt of PLM_EBOM_MODE_OPTIONS) {
      expect(opt.label.length).toBeLessThanOrEqual(5);
    }

    const onChangeMode = vi.fn();
    render(<PlmEbomModeBar ebomSourceMode="sap" onChangeMode={onChangeMode} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(4);
    fireEvent.click(screen.getByRole('tab', { name: '替代料' }));
    expect(onChangeMode).toHaveBeenCalledWith('substitutes');
  });
});
