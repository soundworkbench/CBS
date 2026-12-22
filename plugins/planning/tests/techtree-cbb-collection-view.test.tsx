// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiContext, planningApi } from '../src/client/api';
import { TechTreePanel } from '../src/client/panels/TechTree';
import { ProductsPanel } from '../src/client/panels/Products';

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}
HTMLElement.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;

afterEach(cleanup);

async function chooseFacet(title: string, ...options: RegExp[]) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + title), expanded: false }));
  const menu = await screen.findByRole('dialog', { name: title });
  for (const name of options) fireEvent.click(within(menu).getByRole('option', { name }));
  fireEvent.keyDown(menu, { key: 'Escape' });
  await waitFor(() => expect(menu.isConnected).toBe(false));
}

describe('TechTreePanel CollectionView migration (P09-P12)', () => {
  const sampleTechTree = {
    domains: [
      {
        id: 'D1',
        name: '声学传感',
        technologies: [
          {
            id: 'D1',
            name: '阵列拾音',
            statuses: ['已成熟'],
            trl: 8,
            productCount: 5,
            subtechnologies: [
              { id: 'S1', name: '波束成形' },
              { id: 'S2', name: '回声消除' },
            ],
          },
          {
            id: 'domain:D1',
            name: '自研校准',
            statuses: ['需迭代'],
            trl: 5,
            productCount: 2,
            subtechnologies: [],
          },
        ],
      },
      {
        id: 'D2',
        name: '嵌入式平台',
        technologies: [
          {
            id: 'T3',
            name: '低功耗调度',
            statuses: [],
            trl: 4,
            productCount: 1,
            subtechnologies: [],
          },
        ],
      },
    ],
    platforms: [
      { id: 'P1', name: '统一采集平台', scope: '面向全系列传感器', technologies: ['阵列拾音', '低功耗调度'] },
    ],
  };

  function mountTechTree(data = sampleTechTree) {
    const request = vi.fn(async ({ url }: { url: string }) => ({
      data: { data: url.endsWith(':techTree') ? data : null },
    }));
    const view = render(
      <ApiContext.Provider value={planningApi({ request })}>
        <TechTreePanel />
      </ApiContext.Provider>,
    );
    return { request, ...view };
  }

  it('uses CollectionView with tree/list toggle, unified 掌握状态 column/facet, TRL column, and no legacy .plan-tech-tree card or footer CBB block', async () => {
    const { container, request } = mountTechTree();
    const tree = within(await screen.findByRole('treegrid', { name: '技术体系' }));

    // CollectionView mounted directly without .plan-tech-tree card chrome
    expect(container.querySelector('[data-slot="collection-view"]')).toBeTruthy();
    expect(container.querySelector('.plan-tech-tree')).toBeNull();

    // Single mode toggle via CollectionView, no duplicate HierarchyTreeTable mode toggle
    expect(screen.getByRole('radiogroup', { name: '视图切换' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: '展示方式' })).toBeNull();

    // Unified column & facet label: 掌握状态 (no 成熟度)
    expect(tree.getByRole('columnheader', { name: '掌握状态' })).toBeTruthy();
    expect(tree.queryByRole('columnheader', { name: '成熟度' })).toBeNull();
    expect(tree.getByRole('columnheader', { name: 'TRL' })).toBeTruthy();
    expect(tree.getByText('TRL 8')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^技术领域/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^掌握状态/ })).toBeTruthy();

    // Group & leaf IDs are strictly isolated even when raw IDs collide (D1 / domain:D1)
    expect(tree.getByText('声学传感')).toBeTruthy();
    expect(tree.getByText('阵列拾音')).toBeTruthy();
    expect(tree.getByText('自研校准')).toBeTruthy();

    // Footer CBB block removed, no cbb API request, header link & 技术平台 retained
    expect(screen.getByRole('link', { name: '查看 CBB 货架' }).getAttribute('href')).toBe('/planning/products/catalog/cbb');
    expect(screen.getByRole('heading', { name: '技术平台' })).toBeTruthy();
    expect(screen.getByText('统一采集平台')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'CBB' })).toBeNull();
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'planningWorkbench:cbb' }));

    // Switch to list mode and back to tree mode
    fireEvent.click(screen.getByRole('radio', { name: '列表视图' }));
    const listTable = await screen.findByRole('table', { name: '技术体系' });
    expect(within(listTable).getByText('阵列拾音')).toBeTruthy();
    expect(within(listTable).getByText('阵列拾音 / 波束成形')).toBeTruthy();
    expect(within(listTable).getByText('低功耗调度')).toBeTruthy();
    expect(within(listTable).getByRole('columnheader', { name: '掌握状态' })).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: '树表视图' }));
    expect(await screen.findByRole('treegrid', { name: '技术体系' })).toBeTruthy();
  });

  it('auto-expands ancestors on search/filter and restores prior collapsed state on clear without resetKey loss', async () => {
    mountTechTree();
    await screen.findByRole('treegrid', { name: '技术体系' });

    // Collapse to level 1 (only domains visible)
    fireEvent.click(screen.getByRole('button', { name: '收至一级' }));
    expect(screen.queryByText('阵列拾音')).toBeNull();
    expect(screen.queryByText('波束成形')).toBeNull();

    // Search subtechnology -> auto-expands domain & tech
    const searchInput = screen.getByRole('searchbox', { name: '搜索技术体系' });
    fireEvent.change(searchInput, { target: { value: '波束' } });
    expect(screen.getByText('声学传感')).toBeTruthy();
    expect(screen.getByText('阵列拾音')).toBeTruthy();
    expect(screen.getByText('波束成形')).toBeTruthy();
    expect(screen.queryByText('回声消除')).toBeNull();
    expect(screen.queryByText('低功耗调度')).toBeNull();

    // Clear search -> restores prior collapsed-to-level-1 state
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(screen.queryByText('阵列拾音')).toBeNull();
    expect(screen.queryByText('低功耗调度')).toBeNull();

    // Filter by pinned facets: 技术领域 & 掌握状态
    await chooseFacet('掌握状态', /^待评价/);
    expect(screen.getByText('嵌入式平台')).toBeTruthy();
    expect(screen.getByText('低功耗调度')).toBeTruthy();
    expect(screen.queryByText('阵列拾音')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '重置' }));
    // Still collapsed to level 1 after clearing facet
    expect(screen.queryByText('低功耗调度')).toBeNull();
  });
});

describe('CbbPanel and CbbTable CollectionView migration (P06-P08)', () => {
  const sampleShelf = {
    available: true,
    items: [
      { id: 'CBB-101', name: '高精度采集卡', sap: 'SAP-101', category: '硬件模块', grade: '核心通用', finished: 12, boms: 25 },
      { id: 'CBB-102', name: '低噪前置放大器', sap: 'SAP-102', category: '硬件模块', grade: '系列复用', finished: 3, boms: 7 },
      { id: 'CBB-201', name: '通用滤波算法库', sap: 'SAP-201', category: '软件算法', grade: '核心通用', finished: 18, boms: 40 },
    ],
  };

  function mountCbb(q = '', shelf = sampleShelf) {
    const request = vi.fn(async () => ({ data: { data: shelf } }));
    return render(
      <ApiContext.Provider value={planningApi({ request })}>
        <ProductsPanel path="/planning/products/catalog/cbb" params={new URLSearchParams(q ? { q } : {})} />
      </ApiContext.Provider>,
    );
  }

  it('renders CollectionView without outer Card wrapper, puts StatusPill in toolbar actions, right-aligns numeric columns and supports sorting', async () => {
    const { container } = mountCbb();
    const table = await screen.findByRole('table', { name: '核心 CBB' });

    // CollectionView mounted without duplicate outer Card ("核心 CBB 货架")
    expect(container.querySelector('[data-slot="collection-view"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="card"]')).toBeNull();
    expect(screen.queryByRole('heading', { name: '核心 CBB 货架' })).toBeNull();

    // StatusPill inside toolbar actions
    const toolbar = screen.getByRole('search', { name: '查询核心 CBB' });
    expect(within(toolbar).getByText('SAP BOM').getAttribute('data-slot')).toBe('status-pill');

    // No private Select comboboxes; pinned multi-select facets for 类别 & 复用等级
    expect(within(toolbar).queryAllByRole('combobox')).toHaveLength(0);
    expect(within(toolbar).getByRole('button', { name: /^类别/ })).toBeTruthy();
    expect(within(toolbar).getByRole('button', { name: /^复用等级/ })).toBeTruthy();

    // Right alignment on 关联成品 and 关联 BOM headers & cells
    const finishedHeader = within(table).getByRole('columnheader', { name: /关联成品/ });
    const bomsHeader = within(table).getByRole('columnheader', { name: /关联 BOM/ });
    expect(finishedHeader.getAttribute('align')).toBe('right');
    expect(bomsHeader.getAttribute('align')).toBe('right');
    expect(within(table).getByRole('cell', { name: '12' }).getAttribute('align')).toBe('right');
    expect(within(table).getByRole('cell', { name: '25' }).getAttribute('align')).toBe('right');

    // Numeric sorting on 关联成品 (asc: 3, 12, 18)
    fireEvent.click(within(finishedHeader).getByRole('button', { name: /关联成品/ }));
    const rowsAsc = within(table).getAllByRole('row').slice(1);
    expect(rowsAsc.map((row) => within(row).getAllByRole('cell')[1].textContent)).toEqual([
      '低噪前置放大器',
      '高精度采集卡',
      '通用滤波算法库',
    ]);
  });

  it('supports URL ?q= initial search, multi-word AND matching, pinned facet filtering, and fallback notice', async () => {
    const { unmount } = mountCbb('硬件模块 核心通用');
    expect(await screen.findByText('高精度采集卡')).toBeTruthy();
    expect(screen.queryByText('低噪前置放大器')).toBeNull();
    expect(screen.queryByText('通用滤波算法库')).toBeNull();
    unmount();

    mountCbb('', { ...sampleShelf, available: false });
    expect(await screen.findByText(/未能读取研发 SAP BOM/)).toBeTruthy();
    const toolbar = screen.getByRole('search', { name: '查询核心 CBB' });
    expect(within(toolbar).getByText('规划基线').getAttribute('data-slot')).toBe('status-pill');

    await chooseFacet('类别', /^硬件模块/);
    expect(screen.getByText('高精度采集卡')).toBeTruthy();
    expect(screen.getByText('低噪前置放大器')).toBeTruthy();
    expect(screen.queryByText('通用滤波算法库')).toBeNull();

    await chooseFacet('复用等级', /^系列复用/);
    expect(screen.getByText('低噪前置放大器')).toBeTruthy();
    expect(screen.queryByText('高精度采集卡')).toBeNull();
  });
});
