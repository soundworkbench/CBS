// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiContext, planningApi } from '../src/client/api';
import { ProductsPanel } from '../src/client/panels/Products';

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
Object.defineProperties(HTMLDialogElement.prototype, {
  showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
  close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
});
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}
HTMLElement.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;

afterEach(cleanup);

function mountProducts(params: string, data: Record<string, unknown>) {
  const request = vi.fn(async ({ url }: { url: string }) => ({
    data: { data: data[url.split(':').at(-1)!] },
  }));
  const view = render(
    <ApiContext.Provider value={planningApi({ request })}>
      <ProductsPanel path="/planning/products/catalog" params={new URLSearchParams(params)} />
    </ApiContext.Provider>,
  );
  return { request, ...view };
}

async function chooseFacet(title: string, ...options: RegExp[]) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + title), expanded: false }));
  const menu = await screen.findByRole('dialog', { name: title });
  for (const name of options) fireEvent.click(within(menu).getByRole('option', { name }));
  fireEvent.keyDown(menu, { key: 'Escape' });
  await waitFor(() => expect(menu.isConnected).toBe(false));
}

async function toggleDisplayColumn(name: string) {
  fireEvent.keyDown(screen.getByRole('button', { name: /显示/ }), { key: 'Enter' });
  const item = await screen.findByRole('menuitemcheckbox', { name });
  const before = item.getAttribute('aria-checked');
  fireEvent.click(item);
  expect(item.getAttribute('aria-checked')).toBe(before === 'true' ? 'false' : 'true');
  fireEvent.keyDown(item, { key: 'Escape' });
  await waitFor(() => expect(item.isConnected).toBe(false));
}

const sampleCatalog = {
  families: [
    { code: 'FAM-A', name: '分析仪类', note: '', change: null },
    { code: 'FAM-B', name: '传感采集类', note: '', change: null },
    { code: 'FAM-EMPTY', name: '空产品类', note: '', change: null },
    { code: 'FAM-ONLY-REMOVED', name: '全移除产品类', note: '', change: null },
    { code: 'FAM-DEL', name: '已移除类', note: '', change: 'removed' },
  ],
  series: [
    { id: 'SER-1', family: 'FAM-A', name: '便携系列', note: '', change: null },
    { id: 'SER-EMPTY', family: 'FAM-A', name: '空系列', note: '', change: null },
    { id: 'SER-REMOVED-ONLY', family: 'FAM-A', name: '仅移除型号系列', note: '', change: null },
    { id: 'SER-2', family: 'FAM-B', name: '工业系列', note: '', change: null },
    { id: 'SER-DEL', family: 'FAM-B', name: '已移除系列', note: '', change: 'removed' },
  ],
  products: [
    {
      id: 'P-1', name: '便携分析仪 A1', code: 'AN-101', family: 'FAM-A', series: 'SER-1',
      status: '现售', maturity: 'M4', tags: ['旗舰'], note: '核心型号', origin: '基线', change: null,
      specs: [{ key: 'bw', label: '带宽', values: ['20kHz'] }],
      counterparts: [{ id: 'CP1', company: '对标厂商', model: 'X-9', strength: '高', position: '高端', status: '现售' }],
    },
    {
      id: 'P-2', name: '直属校准主机', code: 'AN-202', family: 'FAM-A', series: null,
      status: '研发中', maturity: 'M2', tags: [], note: '', origin: '基线', change: 'added',
    },
    {
      id: 'P-3', name: '工业阵列模块', code: 'SN-301', family: 'FAM-B', series: 'SER-2',
      status: '规划方向', maturity: 'M1', tags: [], note: '', origin: '基线', change: 'changed',
    },
    {
      id: 'P-REMOVED-1', name: '已停产型号', code: 'AN-999', family: 'FAM-A', series: 'SER-REMOVED-ONLY',
      status: '停售', maturity: 'M4', tags: [], note: '', origin: '基线', change: 'removed',
    },
    {
      id: 'P-REMOVED-2', name: '归属全移除类型号', code: 'RM-001', family: 'FAM-ONLY-REMOVED', series: null,
      status: '停售', maturity: 'M4', tags: [], note: '', origin: '基线', change: 'removed',
    },
  ],
  counts: { added: 1, changed: 1, removed: 2 },
  baseline: { families: [], series: [], products: [] },
};

const sampleRef = {
  ontologyAvailable: true,
  rdAvailable: true,
  urn: 'urn:model:an101',
  models: [{ code: 'AN-101', sap: 'SAP-101', status: '现售' }],
  rdNodes: [{ key: 'RD-1', name: '主研发树', sap: 'SAP-RD1', versions: ['V1'] }],
  cbb: [{ name: '通用采集板', sap: 'CBB-88' }],
};

describe('ProductsPanel CollectionView tree mode', () => {
  it('renders four-level hierarchy with direct models and hides empty or removed-only groups', async () => {
    mountProducts('line=L1', { catalog: sampleCatalog, productReference: sampleRef });
    const tree = within(await screen.findByRole('treegrid', { name: '产品树' }));

    expect(tree.getByText('分析仪类')).toBeTruthy();
    expect(tree.getByText('便携系列')).toBeTruthy();
    expect(tree.getByText('便携分析仪 A1')).toBeTruthy();
    expect(tree.getByText('未分系列')).toBeTruthy();
    expect(tree.getByText('直属校准主机')).toBeTruthy();
    expect(tree.getByText('传感采集类')).toBeTruthy();
    expect(tree.getByText('工业系列')).toBeTruthy();
    expect(tree.getByText('工业阵列模块')).toBeTruthy();

    // Empty and removed-only groups and removed products are hidden
    expect(tree.queryByText('空产品类')).toBeNull();
    expect(tree.queryByText('全移除产品类')).toBeNull();
    expect(tree.queryByText('已移除类')).toBeNull();
    expect(tree.queryByText('空系列')).toBeNull();
    expect(tree.queryByText('仅移除型号系列')).toBeNull();
    expect(tree.queryByText('已移除系列')).toBeNull();
    expect(tree.queryByText('已停产型号')).toBeNull();
    expect(tree.queryByText('归属全移除类型号')).toBeNull();

    // Full count summary when unfiltered
    expect(screen.getByText('共 2 个产品类 · 3 个型号')).toBeTruthy();
  });

  it('isolates group IDs from product IDs, prevents group rows from opening the drawer, and supports URL ?model=', async () => {
    // Also test a product whose raw id collides with a group id format ('family:FAM-A')
    const collidingCatalog = {
      ...sampleCatalog,
      products: [
        ...sampleCatalog.products.slice(0, 3),
        {
          id: 'family:FAM-A', name: '特殊编号型号', code: 'SP-01', family: 'FAM-A', series: 'SER-1',
          status: '现售', maturity: 'M3', tags: [], note: '', origin: '基线', change: null,
        },
      ],
    };

    const { unmount } = mountProducts('line=L1', { catalog: collidingCatalog, productReference: sampleRef });
    const tree = within(await screen.findByRole('treegrid', { name: '产品树' }));

    // Clicking line, family, series, and direct (未分系列) group rows must NOT open detail drawer
    fireEvent.click(tree.getByRole('row', { name: /产品线/ }));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(tree.getByRole('row', { name: /分析仪类/ }));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(tree.getByRole('row', { name: /便携系列/ }));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(tree.getByRole('row', { name: /未分系列/ }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // Clicking a product row opens the detail drawer with full details rendered via shared PropertyGrid
    fireEvent.click(tree.getByRole('row', { name: /便携分析仪 A1/ }));
    const drawer = await screen.findByRole('dialog', { name: '便携分析仪 A1' });
    expect(drawer.querySelectorAll('[data-slot="property-grid"]').length).toBe(2);
    expect(within(drawer).getByRole('button', { name: '复制型号编码' })).toBeTruthy();
    expect(within(drawer).getByText('分析仪类')).toBeTruthy();
    expect(within(drawer).getByText('便携系列')).toBeTruthy();
    expect(within(drawer).getByText('20kHz')).toBeTruthy();
    expect(await within(drawer).findByText('SAP-101、SAP-RD1')).toBeTruthy();
    expect(within(drawer).getByRole('link', { name: '通用采集板 · CBB-88' }).getAttribute('href')).toBe('/planning/products/catalog/cbb?q=CBB-88');
    expect(within(drawer).getByRole('link', { name: '查看产品详情' }).getAttribute('href')).toBe('/plm/biz/products/AN-101');
    expect(within(drawer).getByText('对标厂商 · X-9')).toBeTruthy();

    // Clicking a group row while drawer is open must NOT change active product selection
    fireEvent.click(tree.getByRole('row', { name: /传感采集类/, hidden: true }));
    expect(screen.getByRole('dialog', { name: '便携分析仪 A1' })).toBeTruthy();

    // Clicking the product with colliding raw id opens that product's drawer cleanly
    fireEvent.click(tree.getByRole('row', { name: /特殊编号型号/, hidden: true }));
    expect(await screen.findByRole('dialog', { name: '特殊编号型号' })).toBeTruthy();

    fireEvent.click(within(screen.getByRole('dialog', { name: '特殊编号型号' })).getByRole('button', { name: '关闭型号详情' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();

    // Initial URL ?model=P-1 opens detail drawer automatically
    mountProducts('line=L1&model=P-1', { catalog: sampleCatalog, productReference: sampleRef });
    expect(await screen.findByRole('dialog', { name: '便携分析仪 A1' })).toBeTruthy();
  });

  it('auto-expands ancestors on model or parent group search, restores expansion on clear, and distinguishes matched vs total counts', async () => {
    mountProducts('line=L1', { catalog: sampleCatalog, productReference: sampleRef });
    await screen.findByRole('treegrid', { name: '产品树' });

    // Collapse tree to level 1 (only product line visible)
    fireEvent.click(screen.getByRole('button', { name: '收至一级' }));
    expect(screen.queryByText('分析仪类')).toBeNull();
    expect(screen.queryByText('工业阵列模块')).toBeNull();

    // Search by model code -> auto-expands ancestors and shows matched vs total summary
    const searchInput = screen.getByRole('searchbox', { name: '搜索产品树' });
    fireEvent.change(searchInput, { target: { value: 'SN-301' } });
    expect(screen.getByText('传感采集类')).toBeTruthy();
    expect(screen.getByText('工业系列')).toBeTruthy();
    expect(screen.getByText('工业阵列模块')).toBeTruthy();
    expect(screen.queryByText('分析仪类')).toBeNull();
    expect(screen.getByText('已匹配 1 / 共 3 个型号 · 1 / 2 个产品类')).toBeTruthy();

    // Search by parent family name -> auto-expands all products under that family
    fireEvent.change(searchInput, { target: { value: '分析仪类' } });
    expect(screen.getByText('便携分析仪 A1')).toBeTruthy();
    expect(screen.getByText('直属校准主机')).toBeTruthy();
    expect(screen.queryByText('工业阵列模块')).toBeNull();
    expect(screen.getByText('已匹配 2 / 共 3 个型号 · 1 / 2 个产品类')).toBeTruthy();

    // Search by parent series name -> matches products in that series
    fireEvent.change(searchInput, { target: { value: '便携系列' } });
    expect(screen.getByText('便携分析仪 A1')).toBeTruthy();
    expect(screen.queryByText('直属校准主机')).toBeNull();
    expect(screen.getByText('已匹配 1 / 共 3 个型号 · 1 / 2 个产品类')).toBeTruthy();

    // Clear search -> restores previous collapsed-to-level-1 expansion state and full count
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(screen.queryByText('分析仪类')).toBeNull();
    expect(screen.queryByText('传感采集类')).toBeNull();
    expect(screen.getByText('共 2 个产品类 · 3 个型号')).toBeTruthy();
  });

  it('supports facet filters (family/status/maturity), column visibility, and single tree/list mode toggle', async () => {
    mountProducts('line=L1', { catalog: sampleCatalog, productReference: sampleRef });
    await screen.findByRole('treegrid', { name: '产品树' });

    // No duplicate HierarchyTreeTable internal mode toggle ("展示方式")
    expect(screen.queryByRole('group', { name: '展示方式' })).toBeNull();
    expect(screen.getByRole('radiogroup', { name: '视图切换' })).toBeTruthy();

    // Facet filter: 产品类
    await chooseFacet('产品类', /^传感采集类/);
    expect(screen.getByText('工业阵列模块')).toBeTruthy();
    expect(screen.queryByText('便携分析仪 A1')).toBeNull();
    expect(screen.getByText('已匹配 1 / 共 3 个型号 · 1 / 2 个产品类')).toBeTruthy();

    // Reset filters
    fireEvent.click(screen.getByRole('button', { name: '重置' }));
    expect(screen.getByText('共 2 个产品类 · 3 个型号')).toBeTruthy();

    // Facet filter: 状态
    await chooseFacet('状态', /^研发中/);
    expect(screen.getByText('直属校准主机')).toBeTruthy();
    expect(screen.queryByText('便携分析仪 A1')).toBeNull();
    expect(screen.getByText('已匹配 1 / 共 3 个型号 · 1 / 2 个产品类')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重置' }));

    // Facet filter: 成熟度
    await chooseFacet('成熟度', /^M4/);
    expect(screen.getByText('便携分析仪 A1')).toBeTruthy();
    expect(screen.queryByText('直属校准主机')).toBeNull();
    expect(screen.getByText('已匹配 1 / 共 3 个型号 · 1 / 2 个产品类')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重置' }));

    // Column visibility: 产品名称 is locked, 型号编码 can be hidden and restored
    fireEvent.keyDown(screen.getByRole('button', { name: /显示/ }), { key: 'Enter' });
    const nameCol = await screen.findByRole('menuitemcheckbox', { name: '产品名称' });
    expect(nameCol.getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(nameCol, { key: 'Escape' });
    await waitFor(() => expect(nameCol.isConnected).toBe(false));

    expect(screen.getByText('AN-101')).toBeTruthy();
    await toggleDisplayColumn('型号编码');
    expect(screen.queryByText('AN-101')).toBeNull();
    await toggleDisplayColumn('型号编码');
    expect(screen.getByText('AN-101')).toBeTruthy();

    // Switch between tree mode and list mode
    fireEvent.click(screen.getByRole('radio', { name: '列表视图' }));
    const listTable = await screen.findByRole('table', { name: '产品树' });
    expect(within(listTable).getByText('便携分析仪 A1')).toBeTruthy();
    expect(within(listTable).getByText('直属校准主机')).toBeTruthy();
    expect(within(listTable).getByText('工业阵列模块')).toBeTruthy();
    // Group rows do not appear in flat list mode
    expect(within(listTable).queryByText('便携系列')).toBeNull();

    // Opening drawer in list mode works
    fireEvent.click(within(listTable).getByRole('button', { name: '便携分析仪 A1' }));
    expect(await screen.findByRole('dialog', { name: '便携分析仪 A1' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '关闭型号详情' }));

    // Switch back to tree mode
    fireEvent.click(screen.getByRole('radio', { name: '树表视图' }));
    expect(await screen.findByRole('treegrid', { name: '产品树' })).toBeTruthy();
  });

  it('keeps .plan-catalog free of outer card chrome and .sw-table-frame border overrides while retaining min-width: 0', () => {
    const cssPath = resolve(dirname(fileURLToPath(import.meta.url)), '../src/client/styles.css');
    const css = readFileSync(cssPath, 'utf8');
    const rules = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g), ([, selector, body]) => ({
      selector: selector.trim(),
      body: body.trim(),
    }));
    const catalogRules = rules.filter(({ selector }) => /\.plan-catalog(?![\w-])/.test(selector));

    expect(catalogRules).toHaveLength(1);
    expect(catalogRules[0].selector).toBe('.plan-catalog');
    expect(catalogRules[0].body).toMatch(/\bmin-width:\s*0\b/);
    expect(catalogRules[0].body).not.toMatch(/\b(?:border|background|box-shadow|padding)\b/);
    expect(
      rules.some(
        ({ selector, body }) =>
          /\.plan-catalog(?![\w-])/.test(selector) &&
          selector.includes('.sw-table-frame') &&
          /border:\s*0\b/.test(body),
      ),
    ).toBe(false);
  });
});
