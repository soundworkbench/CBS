// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InsightsRuntime, type ApiClient, type InsightsRow } from '../src/client/api';
import { Detail, detailNavigation } from '../src/client/components';

const rows: Record<'news' | 'tenders' | 'companies' | 'products' | 'exhibitions' | 'industries', InsightsRow> = {
  news: {
    id: 'n-1', section: 'news', sourceId: 'news-1', nodeType: null, changedAt: null, hasImage: false, followed: false,
    payload: { title: '声学传感器动态', summary: '测试摘要', sourceName: '行业周刊', publishedAt: '2026-12-01' },
  },
  tenders: {
    id: 't-1', section: 'tenders', sourceId: 'tender-1', nodeType: null, changedAt: null, hasImage: false, followed: false,
    payload: { title: '声学检测设备采购', buyer: '测试采购中心', status: 'open', deadline: '2026-12-31' },
  },
  companies: {
    id: 'c-1', section: 'companies', sourceId: 'comp-1', nodeType: null, changedAt: null, hasImage: false, followed: false,
    payload: { name: '示例声学公司', country: 'CN', relation: 'competitor' },
  },
  products: {
    id: 'p-1', section: 'products', sourceId: 'prod-1', nodeType: null, changedAt: null, hasImage: false, followed: false,
    payload: { model: 'AC-900', companyName: '示例声学公司', status: 'on_sale' },
  },
  exhibitions: {
    id: 'e-1', section: 'exhibitions', sourceId: 'exh-1', nodeType: null, changedAt: null, hasImage: false, followed: false,
    payload: { nameZh: '国际声学展', city: '上海', country: 'CN', startDate: '2026-12-20' },
  },
  industries: {
    id: 'i-1', section: 'industries', sourceId: 'ind-1', nodeType: null, changedAt: null, hasImage: false, followed: false,
    payload: { name: '工业无损检测', kind: 'industry', description: '超声波与声发射场景' },
  },
};

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(node: React.ReactNode, customRequest?: ApiClient['request']) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  container.className = 'cry-ins-root';
  const root = createRoot(container);
  const request = vi.fn<ApiClient['request']>(customRequest ?? (async () => ({ data: { data: { status: 'useful', currentStatus: 'useful' } } })));
  cleanups.push(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(
    <InsightsRuntime.Provider value={{
      api: { request }, location: () => '/insights', navigate: () => {}, subscribe: () => () => {},
    }}>
      {node}
    </InsightsRuntime.Provider>,
  ));
  return { container, request };
}

function setFieldValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Detail using shared DetailDrawer', () => {
  it.each([
    ['news', 'md', '行业动态', '声学传感器动态', true],
    ['tenders', 'lg', '招投标', '声学检测设备采购', true],
    ['companies', 'lg', '对标企业', '示例声学公司', true],
    ['products', 'lg', '对标机型', 'AC-900', true],
    ['exhibitions', 'md', '展会', '国际声学展', false],
    ['industries', 'md', '行业', '工业无损检测', false],
  ] as const)('renders %s inside shared DetailDrawer (size=%s) and preserves business controls', async (section, size, code, title, hasShare) => {
    const close = vi.fn();
    const { container } = await mount(<Detail row={rows[section]} close={close} />);
    const drawer = container.querySelector('[data-slot="detail-drawer"]');
    expect(drawer).toBeTruthy();
    expect(drawer?.getAttribute('data-size')).toBe(size);
    expect(container.querySelector('[data-slot="detail-drawer-code"]')?.textContent).toBe(code);
    expect(container.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe(title);
    const shareButton = [...container.querySelectorAll('button')].find((b) => b.textContent === '复制分享');
    expect(Boolean(shareButton)).toBe(hasShare);
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-slot="detail-drawer-close"]')!.click();
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('preserves writeDisabled and startAtAction scroll behavior', async () => {
    const scrollIntoView = vi.fn();
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(scrollIntoView);
    const { container } = await mount(<Detail row={rows.tenders} close={() => {}} writeDisabled startAtAction />);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    const buttons = [...container.querySelectorAll('button')];
    for (const label of ['有用', '噪音', '待观察', '关注', '转商机本体']) {
      expect(buttons.find((b) => b.textContent === label)?.disabled).toBe(true);
    }
  });

  it('wires prev/next navigation, resets form drafts on switch, and restores focus on close', async () => {
    const list: InsightsRow[] = [
      rows.tenders,
      { ...rows.tenders, id: 't-2', sourceId: 'tender-2', payload: { title: '第二条招投标', buyer: '二号采购办' } },
    ];
    function Harness() {
      const [index, setIndex] = React.useState<number | null>(null);
      const current = index === null ? undefined : list[index];
      return <>
        <button type="button" id="opener" onClick={() => setIndex(0)}>打开第一条</button>
        {current && <Detail
          row={current}
          close={() => setIndex(null)}
          {...detailNavigation(list, (item) => item.sourceId === current.sourceId, (item) => setIndex(list.indexOf(item)))}
        />}
      </>;
    }
    const { container } = await mount(<Harness />);
    const opener = container.querySelector<HTMLButtonElement>('#opener')!;
    opener.focus();
    await act(async () => opener.click());

    expect(container.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('声学检测设备采购');
    expect(container.querySelector('[data-slot="detail-drawer-steps"]')?.textContent).toContain('1 / 2');

    const nextBtn = container.querySelector<HTMLButtonElement>('button[aria-label="下一条"]')!;
    await act(async () => nextBtn.click());
    expect(container.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('第二条招投标');
    expect(container.querySelector('[data-slot="detail-drawer-steps"]')?.textContent).toContain('2 / 2');

    const prevBtn = container.querySelector<HTMLButtonElement>('button[aria-label="上一条"]')!;
    await act(async () => prevBtn.click());
    expect(container.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('声学检测设备采购');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-slot="detail-drawer-close"]')!.click();
    });
    expect(container.querySelector('[data-slot="detail-drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('intercepts Escape when triage or conversion draft is dirty and closes cleanly after saving', async () => {
    const close = vi.fn();
    const { container } = await mount(<Detail row={rows.tenders} close={close} />);
    const drawer = container.querySelector<HTMLElement>('[data-slot="detail-drawer"]')!;
    const noteField = container.querySelector<HTMLTextAreaElement>('textarea')!;

    await act(async () => setFieldValue(noteField, '待确认技术规格'));
    await act(async () => {
      drawer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(close).not.toHaveBeenCalled();
    const dirtyDialog = container.querySelector('[data-slot="detail-drawer-dirty-dialog"]');
    expect(dirtyDialog).toBeTruthy();

    // Cancel keeps drawer open and preserves draft
    const keepEditing = [...dirtyDialog!.querySelectorAll('button')].find((b) => b.textContent === '继续编辑')!;
    await act(async () => keepEditing.click());
    expect(close).not.toHaveBeenCalled();
    expect(noteField.value).toBe('待确认技术规格');

    // Saving triage clears draft so Escape closes without interception
    const usefulBtn = [...container.querySelectorAll('button')].find((b) => b.textContent === '有用')!;
    await act(async () => usefulBtn.click());
    expect(noteField.value).toBe('');

    await act(async () => {
      drawer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('prevents nested drawer-in-drawer instances', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { container } = await mount(
      <Detail row={rows.companies} close={() => {}}>
        <Detail row={rows.products} close={() => {}} />
      </Detail>,
    );
    expect(container.querySelectorAll('[data-slot="detail-drawer"]')).toHaveLength(1);
    expect(container.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('示例声学公司');
    expect(warn).toHaveBeenCalled();
  });
});
